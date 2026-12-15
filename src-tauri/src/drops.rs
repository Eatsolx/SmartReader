//! Only native drop events can supply paths. The webview decides whether
//! this short-lived batch belongs to the reader or to the chat composer.
use std::{fs, io::Read, path::PathBuf, sync::Mutex};
use tauri::{Emitter, Manager};

#[derive(Default)]
pub struct Drops(Mutex<(u64, Vec<PathBuf>)>);

pub fn receive(window: &tauri::Window, paths: &[PathBuf], x: f64, y: f64) {
    let state = window.state::<Drops>();
    let Ok(mut batch) = state.0.lock() else {
        return;
    };
    batch.0 += 1;
    batch.1 = paths.iter().take(9).cloned().collect();
    let scale = window.scale_factor().unwrap_or(1.);
    let _ = window.emit("reader-drop", (batch.0, x / scale, y / scale));
}

#[tauri::command]
pub fn route_drop(app: tauri::AppHandle, id: u64, chat: bool) -> Result<Vec<String>, String> {
    let state = app.state::<Drops>();
    let mut batch = state.0.lock().map_err(|_| "无法处理拖放。")?;
    if batch.0 != id {
        return Ok(vec![]);
    }
    if !chat {
        if let Some(path) = batch.1.first() {
            super::queue_file(&app, path);
        }
        batch.1.clear();
        return Ok(vec![]);
    }
    if batch.1.len() > 8 {
        return Err("最多添加 8 个附件。".into());
    }
    Ok(batch
        .1
        .iter()
        .map(|path| {
            path.file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned()
        })
        .collect())
}

#[tauri::command]
pub async fn drop_bytes(
    app: tauri::AppHandle,
    id: u64,
    index: usize,
) -> Result<tauri::ipc::Response, String> {
    let path = {
        let state = app.state::<Drops>();
        let mut batch = state.0.lock().map_err(|_| "无法处理拖放。")?;
        if batch.0 != id {
            return Err("拖放已过期。".into());
        }
        std::mem::take(batch.1.get_mut(index).ok_or("缺少附件。")?)
    };
    tauri::async_runtime::spawn_blocking(move || {
        const LIMIT: u64 = 10 * 1024 * 1024;
        if !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && m.len() <= LIMIT) {
            return Err("请拖入不超过 10 MiB 的普通文件。".to_string());
        }
        let mut bytes = Vec::new();
        fs::File::open(path)
            .and_then(|f| f.take(LIMIT + 1).read_to_end(&mut bytes))
            .map_err(|_| "无法读取附件。")?;
        if bytes.len() as u64 > LIMIT {
            return Err("附件过大。".into());
        }
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}
