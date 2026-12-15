use crate::documents::Documents;
use serde::Serialize;
use std::{fs, io::Write, path::Path, sync::Mutex};

pub const MAX_BYTES: u64 = 8 * 1024 * 1024;
static WRITER: Mutex<()> = Mutex::new(());

pub fn markdown(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
}

#[derive(Serialize)]
pub struct Saved {
    key: String,
    name: String,
}

// A write capability is either a native save dialog or a previously opened
// Markdown file. Re-read just before replacing to detect external edits.
fn write(path: &Path, text: &str, expected: Option<&str>) -> Result<(), String> {
    let _lock = WRITER.lock().map_err(|_| "保存队列不可用。")?;
    if !markdown(path) || text.len() as u64 > MAX_BYTES || text.contains('\0') {
        return Err("仅支持 8 MiB 以内的 Markdown 文件。".into());
    }
    let conflict = "原文件已在其他位置更改或移走，请另存为以保留两个版本。";
    let meta = fs::symlink_metadata(path).ok();
    if meta
        .as_ref()
        .is_some_and(|m| !m.is_file() || m.permissions().readonly() || m.len() > MAX_BYTES)
    {
        return Err("请选择可写入的普通 Markdown 文件。".into());
    }
    let tmp = path.with_extension(format!(
        "{}.{}.tmp",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    ));
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&tmp).map_err(|e| e.to_string())?;
    let result = (|| {
        if let Some(m) = meta {
            file.set_permissions(m.permissions())
                .map_err(|e| e.to_string())?;
        }
        file.write_all(text.as_bytes())
            .and_then(|_| file.sync_all())
            .map_err(|e| e.to_string())?;
        if let Some(old) = expected {
            if fs::read_to_string(path).as_deref().ok() != Some(old) {
                return Err(conflict.to_string());
            }
        }
        fs::rename(&tmp, path).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}

#[tauri::command]
pub async fn save_markdown(
    window: tauri::WebviewWindow,
    docs: tauri::State<'_, Documents>,
    key: Option<String>,
    name: String,
    text: String,
    expected: String,
) -> Result<Option<Saved>, String> {
    let path = if let Some(id) = &key {
        docs.registered_path(id)?
    } else {
        let filename = Path::new(&name)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("笔记.md");
        let Some(file) = rfd::AsyncFileDialog::new()
            .set_parent(&window)
            .add_filter("Markdown", &["md", "markdown"])
            .set_file_name(filename)
            .save_file()
            .await
        else {
            return Ok(None);
        };
        file.path().to_path_buf()
    };
    let target = path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        write(&target, &text, key.map(|_| expected).as_deref())
    })
    .await
    .map_err(|e| e.to_string())??;
    let key = docs.register(&path)?;
    Ok(Some(Saved {
        key,
        name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn autosave_rejects_external_changes_and_non_markdown() {
        let p = std::env::temp_dir().join(format!("sr-note-{}.md", std::process::id()));
        write(&p, "第一版", None).unwrap();
        write(&p, "第二版", Some("第一版")).unwrap();
        assert!(write(&p, "过期", Some("第一版")).is_err());
        assert_eq!(fs::read_to_string(&p).unwrap(), "第二版");
        assert!(write(&p.with_extension("pdf"), "x", None).is_err());
        fs::remove_file(p).unwrap();
    }
}
