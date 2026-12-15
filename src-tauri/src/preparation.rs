use crate::documents::{DocumentInfo, Documents};
use serde::Serialize;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tauri::{Emitter, Manager};

pub const CANCELLED: &str = "已取消打开。";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub request_id: String,
    pub phase: String,
}

pub struct Request {
    pub id: String,
    pub cancelled: AtomicBool,
    phase: Mutex<String>,
}

#[derive(Default)]
pub struct Preparations {
    current: Mutex<Option<Arc<Request>>>,
    next: AtomicU64,
}

impl Preparations {
    pub fn next_id(&self) -> String {
        format!("native-{}", self.next.fetch_add(1, Ordering::Relaxed))
    }
    fn begin(&self, id: String) -> Result<Arc<Request>, String> {
        let request = Arc::new(Request {
            id,
            cancelled: AtomicBool::new(false),
            phase: Mutex::new("preparing".into()),
        });
        let mut current = self.current.lock().map_err(|_| "文件服务不可用。")?;
        if let Some(previous) = current.replace(request.clone()) {
            previous.cancelled.store(true, Ordering::Relaxed);
            crate::platform::cancel_preparation(&previous.id);
        }
        Ok(request)
    }
    fn finish(&self, id: &str) {
        if let Ok(mut current) = self.current.lock() {
            if current.as_ref().is_some_and(|request| request.id == id) {
                *current = None;
            }
        }
    }
    fn cancel(&self, id: &str) {
        if let Ok(current) = self.current.lock() {
            if let Some(request) = current.as_ref().filter(|request| request.id == id) {
                request.cancelled.store(true, Ordering::Relaxed);
                crate::platform::cancel_preparation(id);
            }
        }
    }
    fn status(&self) -> Option<Status> {
        let current = self.current.lock().ok()?;
        let request = current.as_ref()?;
        if request.cancelled.load(Ordering::Relaxed) {
            return None;
        }
        let phase = request.phase.lock().ok()?.clone();
        Some(Status {
            request_id: request.id.clone(),
            phase,
        })
    }
}

pub fn progress(app: &tauri::AppHandle, request: &Request, phase: &str) {
    if request.cancelled.load(Ordering::Relaxed) {
        return;
    }
    if let Ok(mut current) = request.phase.lock() {
        *current = phase.into();
    }
    let _ = app.emit(
        "reader-preparation",
        Status {
            request_id: request.id.clone(),
            phase: phase.into(),
        },
    );
}

pub async fn open(
    app: tauri::AppHandle,
    path: PathBuf,
    request_id: String,
) -> Result<DocumentInfo, String> {
    let request = app.state::<Preparations>().begin(request_id.clone())?;
    progress(&app, &request, "preparing");
    let worker_app = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let prepared = crate::platform::prepare_document(&path, &worker_app, &request)?;
        if request.cancelled.load(Ordering::Relaxed) {
            return Err(CANCELLED.into());
        }
        progress(&worker_app, &request, "opening");
        let documents = worker_app.state::<Documents>();
        let info = documents.open(&prepared)?;
        if request.cancelled.load(Ordering::Relaxed) {
            documents.close(info.id);
            return Err(CANCELLED.into());
        }
        Ok(info)
    })
    .await
    .map_err(|_| "文件准备进程中断，请重试。".to_string())
    .and_then(|result| result);
    app.state::<Preparations>().finish(&request_id);
    let _ = app.emit("reader-preparation-finished", &request_id);
    result
}

#[tauri::command]
pub fn cancel_preparation(request_id: String, state: tauri::State<'_, Preparations>) {
    state.cancel(&request_id);
}

// Library copies/exports need the same coordinated cloud hydration, without
// allocating a reader handle or replacing the currently displayed PDF.
pub async fn prepare_path(app: tauri::AppHandle, path: PathBuf) -> Result<PathBuf, String> {
    let id = app.state::<Preparations>().next_id();
    let request = app.state::<Preparations>().begin(id.clone())?;
    progress(&app, &request, "preparing");
    let worker = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let path = crate::platform::prepare_document(&path, &worker, &request)?;
        if request.cancelled.load(Ordering::Relaxed) {
            return Err(CANCELLED.into());
        }
        progress(&worker, &request, "opening");
        Ok(path)
    })
    .await
    .map_err(|_| "文件准备进程中断。".to_string())
    .and_then(|r| r);
    app.state::<Preparations>().finish(&id);
    let _ = app.emit("reader-preparation-finished", &id);
    result
}

#[tauri::command]
pub fn pending_preparation(state: tauri::State<'_, Preparations>) -> Option<Status> {
    state.status()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancels_old_requests_and_ignores_stale_completion() {
        let service = Preparations::default();
        let first = service.begin("a".into()).unwrap();
        let second = service.begin("b".into()).unwrap();
        assert!(first.cancelled.load(Ordering::Relaxed));
        service.finish("a");
        assert_eq!(service.status().unwrap().request_id, "b");
        service.cancel("a");
        assert!(!second.cancelled.load(Ordering::Relaxed));
        service.cancel("b");
        assert!(second.cancelled.load(Ordering::Relaxed));
        assert!(service.status().is_none());
        service.finish("b");
        assert!(service.current.lock().unwrap().is_none());
    }
}
