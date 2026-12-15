// Keep identity across moves without hashing the contents of a large PDF.
#[cfg(unix)]
pub fn file_key(path: &std::path::Path) -> String {
    use std::os::unix::fs::MetadataExt;
    path.metadata()
        .map(|m| format!("{}:{}", m.dev(), m.ino()))
        .unwrap_or_default()
}

#[cfg(windows)]
pub fn file_key(path: &std::path::Path) -> String {
    use std::os::windows::fs::OpenOptionsExt;
    // Metadata-only access also works for files on demand.
    std::fs::File::options()
        .access_mode(0)
        .open(path)
        .and_then(winapi_util::file::information)
        .ok()
        .filter(|info| info.file_index() != 0)
        .map(|info| format!("win:{}:{}", info.volume_serial_number(), info.file_index()))
        .unwrap_or_default()
}

#[cfg(target_os = "macos")]
pub fn install_chrome(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    use std::ffi::c_void;
    use tauri::{Emitter, Manager};
    static APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();
    unsafe extern "C" {
        fn sr_install_chrome(window: *mut c_void);
        fn sr_install_shortcuts(
            window: *mut c_void,
            action: extern "C" fn(*const std::ffi::c_char),
        );
    }
    extern "C" fn action(value: *const std::ffi::c_char) {
        let value = unsafe { std::ffi::CStr::from_ptr(value) }.to_string_lossy();
        if let Some(app) = APP.get() {
            let _ = app.emit("reader-action", value.as_ref());
        }
    }
    let _ = APP.set(window.app_handle().clone());
    // Called from Tauri setup on the AppKit main thread, before the window shows.
    window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)))?;
    unsafe { sr_install_chrome(window.ns_window()?) };
    unsafe { sr_install_shortcuts(window.ns_window()?, action) };
    Ok(())
}

#[cfg(not(target_os = "macos"))]
pub fn install_chrome(_window: &tauri::WebviewWindow) -> tauri::Result<()> {
    // Keep each platform's native decorations until its own adapter is tested.
    Ok(())
}

#[cfg(target_os = "macos")]
pub fn set_appearance(window: &tauri::WebviewWindow, dark: bool) -> tauri::Result<()> {
    unsafe extern "C" {
        fn sr_set_appearance(window: *mut std::ffi::c_void, dark: bool);
    }
    let parent = window.clone();
    window.run_on_main_thread(move || {
        if let Ok(pointer) = parent.ns_window() {
            unsafe { sr_set_appearance(pointer, dark) };
        }
    })
}

#[cfg(not(target_os = "macos"))]
pub fn set_appearance(window: &tauri::WebviewWindow, dark: bool) -> tauri::Result<()> {
    let color = if dark {
        tauri::window::Color(28, 28, 30, 255)
    } else {
        tauri::window::Color(255, 255, 255, 255)
    };
    window.set_background_color(Some(color))
}

#[cfg(target_os = "macos")]
pub async fn pick_pdf(window: &tauri::WebviewWindow) -> Result<Option<std::path::PathBuf>, String> {
    pick_native(window, false, false).await
}

pub async fn pick_document(
    window: &tauri::WebviewWindow,
) -> Result<Option<std::path::PathBuf>, String> {
    #[cfg(target_os = "macos")]
    {
        pick_native(window, false, true).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(rfd::AsyncFileDialog::new()
            .set_parent(window)
            .add_filter("PDF / Markdown", &["pdf", "md", "markdown"])
            .pick_file()
            .await
            .map(|file| file.path().to_path_buf()))
    }
}

#[cfg(target_os = "macos")]
pub async fn pick_folder(
    window: &tauri::WebviewWindow,
) -> Result<Option<std::path::PathBuf>, String> {
    pick_native(window, true, false).await
}

#[cfg(target_os = "macos")]
async fn pick_native(
    window: &tauri::WebviewWindow,
    folder: bool,
    markdown: bool,
) -> Result<Option<std::path::PathBuf>, String> {
    use std::{
        ffi::{c_char, c_void, CStr, OsStr},
        os::unix::ffi::OsStrExt,
        path::PathBuf,
    };
    type Selection = Result<Option<PathBuf>, String>;
    type Sender = tauri::async_runtime::Sender<Selection>;
    unsafe extern "C" {
        fn sr_pick_pdf(
            window: *mut c_void,
            context: *mut c_void,
            completion: extern "C" fn(*mut c_void, *const c_char, *const c_char),
            markdown: bool,
        );
        fn sr_pick_folder(
            window: *mut c_void,
            context: *mut c_void,
            completion: extern "C" fn(*mut c_void, *const c_char, *const c_char),
        );
    }
    extern "C" fn complete(context: *mut c_void, path: *const c_char, error: *const c_char) {
        // AppKit calls once, and these strings are valid only during this callback.
        let sender = unsafe { Box::from_raw(context.cast::<Sender>()) };
        let selection = if !error.is_null() {
            Err(unsafe { CStr::from_ptr(error) }
                .to_string_lossy()
                .into_owned())
        } else if path.is_null() {
            Ok(None)
        } else {
            Ok(Some(PathBuf::from(OsStr::from_bytes(
                unsafe { CStr::from_ptr(path) }.to_bytes(),
            ))))
        };
        let _ = sender.try_send(selection);
    }
    let (sender, mut receiver) = tauri::async_runtime::channel::<Selection>(1);
    let parent = window.clone();
    window
        .run_on_main_thread(move || match parent.ns_window() {
            Ok(pointer) => unsafe {
                let context = Box::into_raw(Box::new(sender)).cast();
                if folder {
                    sr_pick_folder(pointer, context, complete);
                } else {
                    sr_pick_pdf(pointer, context, complete, markdown);
                }
            },
            Err(error) => {
                let _ = sender.try_send(Err(error.to_string()));
            }
        })
        .map_err(|error| error.to_string())?;
    receiver
        .recv()
        .await
        .ok_or_else(|| "文件选择连接已关闭，请重试。".to_string())?
}

#[cfg(target_os = "macos")]
pub fn cancel_preparation(id: &str) {
    unsafe extern "C" {
        fn sr_cancel_preparation(id: *const std::ffi::c_char);
    }
    if let Ok(id) = std::ffi::CString::new(id) {
        unsafe { sr_cancel_preparation(id.as_ptr()) };
    }
}

#[cfg(not(target_os = "macos"))]
pub fn cancel_preparation(_id: &str) {}

#[cfg(target_os = "macos")]
pub fn request_metadata_download(path: &std::path::Path) {
    use std::os::unix::ffi::OsStrExt;
    unsafe extern "C" {
        fn sr_request_metadata_download(path: *const std::ffi::c_char);
    }
    if let Ok(path) = std::ffi::CString::new(path.as_os_str().as_bytes()) {
        unsafe { sr_request_metadata_download(path.as_ptr()) };
    }
}

#[cfg(not(target_os = "macos"))]
pub fn request_metadata_download(_path: &std::path::Path) {}

#[cfg(target_os = "macos")]
pub fn prepare_document(
    path: &std::path::Path,
    app: &tauri::AppHandle,
    request: &crate::preparation::Request,
) -> Result<std::path::PathBuf, String> {
    use std::{
        ffi::{c_char, c_void, CStr, CString, OsStr},
        os::unix::ffi::OsStrExt,
        sync::atomic::Ordering,
    };
    struct Context<'a> {
        app: &'a tauri::AppHandle,
        request: &'a crate::preparation::Request,
    }
    unsafe extern "C" {
        fn sr_prepare_pdf(
            path: *const c_char,
            id: *const c_char,
            context: *mut c_void,
            progress: extern "C" fn(*mut c_void),
            cancelled: extern "C" fn(*mut c_void) -> bool,
            failure: *mut *mut c_char,
        ) -> *mut c_char;
        fn sr_free_prepared_string(value: *mut c_char);
    }
    extern "C" fn downloading(pointer: *mut c_void) {
        let context = unsafe { &*pointer.cast::<Context<'_>>() };
        crate::preparation::progress(context.app, context.request, "downloading");
    }
    extern "C" fn cancelled(pointer: *mut c_void) -> bool {
        unsafe { &*pointer.cast::<Context<'_>>() }
            .request
            .cancelled
            .load(Ordering::Relaxed)
    }
    let path = CString::new(path.as_os_str().as_bytes()).map_err(|_| "文件路径不合法。")?;
    let id = CString::new(request.id.as_str()).map_err(|_| "文件请求不合法。")?;
    let mut context = Context { app, request };
    let mut failure = std::ptr::null_mut();
    let result = unsafe {
        sr_prepare_pdf(
            path.as_ptr(),
            id.as_ptr(),
            (&mut context as *mut Context<'_>).cast(),
            downloading,
            cancelled,
            &mut failure,
        )
    };
    if result.is_null() {
        let message = if failure.is_null() {
            "无法准备文件。".into()
        } else {
            unsafe { CStr::from_ptr(failure) }
                .to_string_lossy()
                .into_owned()
        };
        if !failure.is_null() {
            unsafe { sr_free_prepared_string(failure) };
        }
        Err(message)
    } else {
        let prepared = std::path::PathBuf::from(OsStr::from_bytes(
            unsafe { CStr::from_ptr(result) }.to_bytes(),
        ));
        unsafe { sr_free_prepared_string(result) };
        Ok(prepared)
    }
}

#[cfg(not(target_os = "macos"))]
pub fn prepare_document(
    path: &std::path::Path,
    _app: &tauri::AppHandle,
    request: &crate::preparation::Request,
) -> Result<std::path::PathBuf, String> {
    if request.cancelled.load(std::sync::atomic::Ordering::Relaxed) {
        return Err(crate::preparation::CANCELLED.into());
    }
    Ok(path.to_path_buf())
}

#[cfg(not(target_os = "macos"))]
pub async fn pick_pdf(window: &tauri::WebviewWindow) -> Result<Option<std::path::PathBuf>, String> {
    Ok(rfd::AsyncFileDialog::new()
        .set_parent(window)
        .add_filter("PDF", &["pdf"])
        .pick_file()
        .await
        .map(|file| file.path().to_path_buf()))
}

#[cfg(not(target_os = "macos"))]
pub async fn pick_folder(
    window: &tauri::WebviewWindow,
) -> Result<Option<std::path::PathBuf>, String> {
    Ok(rfd::AsyncFileDialog::new()
        .set_parent(window)
        .pick_folder()
        .await
        .map(|file| file.path().to_path_buf()))
}
