mod model;
#[cfg(test)]
mod tests;
mod vault;

use model::*;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::Manager;
use vault::Vault;

pub struct Library {
    state: Mutex<State>,
}
struct State {
    config: PathBuf,
    root: Option<PathBuf>,
    load_error: Option<String>,
}
impl Library {
    pub fn new(config: PathBuf) -> Self {
        let (root, load_error) = match fs::read(&config) {
            Ok(bytes) => match serde_json::from_slice::<String>(&bytes) {
                Ok(path) => (Some(PathBuf::from(path)), None),
                Err(_) => (
                    None,
                    Some("文档库位置配置损坏，请重新选择文件夹；原件未修改。".into()),
                ),
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (None, None),
            Err(e) => (None, Some(format!("无法读取文档库位置：{e}"))),
        };
        Self {
            state: Mutex::new(State {
                config,
                root,
                load_error,
            }),
        }
    }
}
impl State {
    fn vault(&self) -> Result<Vault, String> {
        Vault::attach(self.root.as_ref().ok_or("请先选择文档库文件夹。")?)
    }
    fn attach(&mut self, root: &Path) -> Result<(), String> {
        let vault = Vault::attach(root)?;
        let temporary = self.config.with_extension(format!("{}.tmp", vault::id()));
        let bytes = serde_json::to_vec(&vault.root.to_string_lossy()).map_err(|e| e.to_string())?;
        fs::write(&temporary, bytes).map_err(|e| e.to_string())?;
        if let Err(e) = fs::rename(&temporary, &self.config) {
            let _ = fs::remove_file(temporary);
            return Err(e.to_string());
        }
        self.root = Some(vault.root);
        self.load_error = None;
        Ok(())
    }
}
async fn work<T: Send + 'static>(
    app: tauri::AppHandle,
    action: impl FnOnce(&mut State) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let library = app.state::<Library>();
        let mut state = library.state.lock().map_err(|_| "文档库服务不可用。")?;
        action(&mut state)
    })
    .await
    .map_err(|_| "文档库任务中断，请重试。".to_string())?
}

#[tauri::command]
pub async fn library_snapshot(app: tauri::AppHandle, scan: bool) -> Result<Snapshot, String> {
    let (snapshot, pending) = work(app, move |state| {
        if let Some(error) = &state.load_error {
            return Err(error.clone());
        }
        if state.root.is_none() {
            return Ok((Snapshot::default(), Vec::new()));
        }
        state
            .vault()?
            .browse(scan, |_, metadata| vault::cloud_only(metadata))
    })
    .await?;
    // Explicit scans start downloads. Status checks only observe local files.
    if scan && !pending.is_empty() {
        tauri::async_runtime::spawn_blocking(move || {
            for path in pending {
                crate::platform::request_metadata_download(&path);
            }
        });
    }
    Ok(snapshot)
}
#[tauri::command]
pub async fn library_choose(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<bool, String> {
    let Some(path) = crate::platform::pick_folder(&window).await? else {
        return Ok(false);
    };
    work(app, move |state| state.attach(&path)).await?;
    Ok(true)
}
#[tauri::command]
pub async fn library_update(
    app: tauri::AppHandle,
    id: String,
    revision: String,
    value: Item,
) -> Result<(), String> {
    work(app, move |state| {
        state.vault()?.update(&id, &revision, value)
    })
    .await
}
#[tauri::command]
pub async fn library_history(
    app: tauri::AppHandle,
    id: String,
) -> Result<Vec<Version<Item>>, String> {
    work(app, move |state| state.vault()?.history(&id)).await
}
#[tauri::command]
pub async fn library_restore_version(
    app: tauri::AppHandle,
    id: String,
    revision: String,
) -> Result<(), String> {
    work(app, move |state| {
        state.vault()?.restore_version(&id, &revision)
    })
    .await
}
#[tauri::command]
pub async fn library_collection(
    app: tauri::AppHandle,
    name: String,
    remove: Option<String>,
    parent: Option<String>,
) -> Result<(), String> {
    work(app, move |state| {
        state
            .vault()?
            .folder(&name, remove.as_deref(), parent.as_deref())
    })
    .await
}
#[tauri::command]
pub async fn library_open(
    app: tauri::AppHandle,
    id: String,
    request_id: String,
) -> Result<crate::documents::DocumentInfo, String> {
    let path = work(app.clone(), move |state| state.vault()?.item_path(&id)).await?;
    crate::preparation::open(app, path, request_id).await
}
#[tauri::command]
pub async fn library_reveal(app: tauri::AppHandle, id: Option<String>) -> Result<(), String> {
    let path = work(app.clone(), move |state| {
        let vault = state.vault()?;
        if let Some(id) = id {
            vault.item_path(&id)
        } else {
            Ok(vault.root)
        }
    })
    .await?;
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn library_import_current(
    app: tauri::AppHandle,
    document_id: u64,
) -> Result<ImportResult, String> {
    let path = app
        .state::<crate::documents::Documents>()
        .source_path(document_id)?;
    let path = crate::preparation::prepare_path(app.clone(), path).await?;
    work(app, move |state| {
        let vault = state.vault()?;
        vault.snapshot(true)?;
        vault.import_pdf(&path)
    })
    .await
}
#[tauri::command]
pub async fn library_import_pdf(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<ImportResult>, String> {
    let Some(path) = crate::platform::pick_pdf(&window).await? else {
        return Ok(None);
    };
    let path = crate::preparation::prepare_path(app.clone(), path).await?;
    work(app, move |state| {
        let vault = state.vault()?;
        vault.snapshot(true)?;
        vault.import_pdf(&path).map(Some)
    })
    .await
}
#[tauri::command]
pub async fn library_relink(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
) -> Result<bool, String> {
    let Some(path) = crate::platform::pick_pdf(&window).await? else {
        return Ok(false);
    };
    let path = crate::preparation::prepare_path(app.clone(), path).await?;
    work(app, move |state| state.vault()?.relink(&id, &path)).await?;
    Ok(true)
}
#[tauri::command]
pub async fn library_export(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    selected: Vec<String>,
) -> Result<Option<String>, String> {
    let Some(parent) = crate::platform::pick_folder(&window).await? else {
        return Ok(None);
    };
    let (vault, paths) = work(app.clone(), {
        let selected = selected.clone();
        move |state| {
            let vault = state.vault()?;
            let snapshot = vault.snapshot(true)?;
            let paths = snapshot
                .items
                .iter()
                .filter(|r| selected.is_empty() || selected.contains(&r.record.id))
                .map(|r| vault.item_path(&r.record.id))
                .collect::<Result<Vec<_>, _>>()?;
            Ok((vault, paths))
        }
    })
    .await?;
    for path in paths {
        crate::preparation::prepare_path(app.clone(), path).await?;
    }
    work(app, move |_| {
        vault
            .export(&parent, &selected)
            .map(|p| Some(p.to_string_lossy().into_owned()))
    })
    .await
}
#[tauri::command]
pub async fn library_import_package(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<ImportResult>, String> {
    let Some(source) = crate::platform::pick_folder(&window).await? else {
        return Ok(None);
    };
    let paths = work(app.clone(), {
        let source = source.clone();
        move |_| Vault::package_paths(&source)
    })
    .await?;
    for path in paths {
        crate::preparation::prepare_path(app.clone(), path).await?;
    }
    work(app, move |state| {
        state.vault()?.import_package(&source).map(Some)
    })
    .await
}
