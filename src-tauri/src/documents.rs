use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};

const MAX_READ: usize = 4 * 1024 * 1024;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentInfo {
    pub id: u64,
    pub name: String,
    pub size: u64,
    pub key: String,
}

#[derive(Default)]
pub struct Documents {
    next: AtomicU64,
    files: Mutex<HashMap<u64, (File, PathBuf)>>,
    pub pending: Mutex<Option<DocumentInfo>>,
    registry: Mutex<Registry>,
}

#[derive(Default)]
struct Registry {
    path: Option<PathBuf>,
    entries: Vec<Registered>,
}
#[derive(Clone, Deserialize, Serialize)]
struct Registered {
    key: String,
    path: PathBuf,
    file_key: String,
}

impl Documents {
    pub fn configure(&self, path: PathBuf) -> Result<(), String> {
        let entries: Vec<Registered> = if path.exists() {
            let bytes = std::fs::read(&path).map_err(|_| "无法读取最近文档记录。")?;
            if bytes.len() > 2 * 1024 * 1024 {
                return Err("最近文档记录过大。".into());
            }
            serde_json::from_slice(&bytes).map_err(|_| "最近文档记录损坏；原文件未受影响。")?
        } else {
            vec![]
        };
        *self.registry.lock().map_err(|_| "文档记录不可用。")? = Registry {
            path: Some(path),
            entries,
        };
        Ok(())
    }

    pub(crate) fn register(&self, path: &Path) -> Result<String, String> {
        use sha2::{Digest, Sha256};
        let path = path.canonicalize().map_err(|_| "无法定位原件。")?;
        let file_key = crate::platform::file_key(&path);
        let mut registry = self.registry.lock().map_err(|_| "文档记录不可用。")?;
        let index = registry
            .entries
            .iter()
            .position(|r| r.path == path || (!file_key.is_empty() && r.file_key == file_key));
        let key = index
            .map(|i| registry.entries[i].key.clone())
            .unwrap_or_else(|| {
                let digest = Sha256::digest(path.to_string_lossy().as_bytes());
                format!(
                    "native:{}",
                    digest
                        .iter()
                        .map(|b| format!("{b:02x}"))
                        .collect::<String>()
                )
            });
        if let Some(index) = index {
            registry.entries.remove(index);
        }
        registry.entries.push(Registered {
            key: key.clone(),
            path,
            file_key,
        });
        if registry.entries.len() > 500 {
            registry.entries.remove(0);
        }
        if let Some(destination) = &registry.path {
            let pending = destination.with_extension("pending");
            let bytes = serde_json::to_vec(&registry.entries).map_err(|_| "无法保存最近文档。")?;
            use std::io::Write;
            let mut options = std::fs::OpenOptions::new();
            options.write(true).create(true).truncate(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            let mut file = options.open(&pending).map_err(|_| "无法保存最近文档。")?;
            file.write_all(&bytes)
                .and_then(|_| file.sync_all())
                .map_err(|_| "无法保存最近文档。")?;
            std::fs::rename(&pending, destination).map_err(|_| "无法保存最近文档。")?;
        }
        Ok(key)
    }

    pub fn registered_path(&self, key: &str) -> Result<PathBuf, String> {
        self.registry
            .lock()
            .map_err(|_| "文档记录不可用。")?
            .entries
            .iter()
            .find(|r| r.key == key)
            .map(|r| r.path.clone())
            .ok_or_else(|| "原件位置不可用，请重新选择文件。".into())
    }
    // Paths only enter here from a native picker, a native drop or an OS open
    // event. No JavaScript command accepts an arbitrary filesystem path.
    pub fn open(&self, path: &Path) -> Result<DocumentInfo, String> {
        let mut file = File::open(path).map_err(|_| "无法读取这个文件，请检查访问权限。")?;
        let metadata = file.metadata().map_err(|_| "无法读取文件信息。")?;
        if !metadata.is_file() {
            return Err("请选择 PDF 文件。".into());
        }
        let mut header = [0; 1024];
        let length = file.read(&mut header).map_err(|_| "无法读取 PDF 文件。")?;
        if crate::notes::markdown(path) {
            if metadata.len() > crate::notes::MAX_BYTES || header[..length].contains(&0) {
                return Err("请打开 8 MiB 以内的 UTF-8 Markdown 文档。".into());
            }
        } else if !header[..length].windows(5).any(|bytes| bytes == b"%PDF-") {
            return Err("这个文件不是可识别的 PDF。".into());
        }
        file.seek(SeekFrom::Start(0))
            .map_err(|_| "无法读取 PDF 文件。")?;
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let info = DocumentInfo {
            id,
            name: path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            size: metadata.len(),
            key: self.register(path)?,
        };
        self.files
            .lock()
            .map_err(|_| "文件服务不可用。")?
            .insert(id, (file, path.to_path_buf()));
        Ok(info)
    }

    fn read(&self, id: u64, offset: u64, length: usize) -> Result<Vec<u8>, String> {
        if length == 0 || length > MAX_READ {
            return Err("读取范围超过限制。".into());
        }
        let mut files = self.files.lock().map_err(|_| "文件服务不可用。")?;
        let (file, _) = files.get_mut(&id).ok_or("文档已关闭，请重新打开。")?;
        let size = file.metadata().map_err(|_| "无法读取文件信息。")?.len();
        if offset > size {
            return Err("读取位置超过文件末尾。".into());
        }
        let available = (size - offset).min(length as u64) as usize;
        file.seek(SeekFrom::Start(offset))
            .map_err(|_| "无法定位文件内容。")?;
        let mut bytes = vec![0; available];
        file.read_exact(&mut bytes)
            .map_err(|_| "文件读取失败，文件可能已在外部更改。")?;
        Ok(bytes)
    }

    pub fn close(&self, id: u64) {
        if let Ok(mut files) = self.files.lock() {
            files.remove(&id);
        }
    }

    pub fn source_path(&self, id: u64) -> Result<PathBuf, String> {
        self.files
            .lock()
            .map_err(|_| "文件服务不可用。")?
            .get(&id)
            .map(|(_, path)| path.clone())
            .ok_or_else(|| "文档已关闭，请重新打开。".into())
    }
}

#[tauri::command]
pub async fn reopen_document(
    app: tauri::AppHandle,
    key: String,
    request_id: String,
) -> Result<DocumentInfo, String> {
    use tauri::Manager;
    let path = app.state::<Documents>().registered_path(&key)?;
    crate::preparation::open(app, path, request_id).await
}

#[tauri::command]
pub async fn pick_document(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    request_id: String,
) -> Result<Option<DocumentInfo>, String> {
    let selection = crate::platform::pick_document(&window).await?;
    match selection {
        Some(path) => crate::preparation::open(app, path, request_id)
            .await
            .map(Some),
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn read_document_range(
    id: u64,
    offset: u64,
    length: usize,
    state: tauri::State<'_, Documents>,
) -> Result<tauri::ipc::Response, String> {
    state
        .read(id, offset, length)
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub fn close_document(id: u64, state: tauri::State<'_, Documents>) {
    state.close(id);
}

#[tauri::command]
pub fn take_pending_document(state: tauri::State<'_, Documents>) -> Option<DocumentInfo> {
    state.pending.lock().ok()?.take()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_untrusted_and_closed_handles() {
        let docs = Documents::default();
        assert!(docs.read(99, 0, 16).is_err());
        assert!(docs.read(1, 0, MAX_READ + 1).is_err());
        assert!(docs.read(1, 0, 0).is_err());
    }
    #[test]
    fn validates_header_and_bounds() {
        let path =
            std::env::temp_dir().join(format!("smartreader-test-{}.pdf", std::process::id()));
        std::fs::write(&path, b"%PDF-1.7\nfixture").unwrap();
        let docs = Documents::default();
        let info = docs.open(&path).unwrap();
        assert_eq!(docs.read(info.id, 0, 5).unwrap(), b"%PDF-");
        assert!(docs.read(info.id, info.size + 1, 1).is_err());
        assert!(docs.read(info.id, info.size, 1).unwrap().is_empty());
        docs.close(info.id);
        assert!(docs.read(info.id, 0, 5).is_err());
        std::fs::write(&path, b"not a pdf").unwrap();
        assert!(docs.open(&path).is_err());
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn trusted_reopen_survives_restart_and_updates_native_rename() {
        let root =
            std::env::temp_dir().join(format!("smartreader-registry-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("Original.pdf");
        let renamed = root.join("Renamed.pdf");
        let registry = root.join("recent.json");
        std::fs::write(&path, b"%PDF-1.7\nfixture").unwrap();
        let docs = Documents::default();
        docs.configure(registry.clone()).unwrap();
        let first = docs.open(&path).unwrap();
        docs.close(first.id);
        assert!(docs.registered_path("/etc/passwd").is_err());
        std::fs::rename(&path, &renamed).unwrap();
        let second = docs.open(&renamed).unwrap();
        assert_eq!(first.key, second.key);
        docs.close(second.id);
        let restarted = Documents::default();
        restarted.configure(registry.clone()).unwrap();
        assert_eq!(
            restarted.registered_path(&first.key).unwrap(),
            renamed.canonicalize().unwrap()
        );
        std::fs::write(&registry, b"broken json").unwrap();
        assert!(Documents::default().configure(registry.clone()).is_err());
        assert_eq!(std::fs::read(&registry).unwrap(), b"broken json");
        std::fs::remove_file(renamed).unwrap();
        std::fs::remove_file(registry).unwrap();
        std::fs::remove_dir(root).unwrap();
    }
}
