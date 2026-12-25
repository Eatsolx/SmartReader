mod ai;
mod documents;
mod drops;
mod library;
mod metadata;
mod notes;
mod opencode;
mod platform;
mod preparation;
mod workspace;

use documents::Documents;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(target_os = "macos")]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{Emitter, Manager};

fn queue_file(app: &tauri::AppHandle, path: &Path) {
    let request_id = app.state::<preparation::Preparations>().next_id();
    let app = app.clone();
    let path = path.to_path_buf();
    tauri::async_runtime::spawn(async move {
        match preparation::open(app.clone(), path, request_id).await {
            Ok(info) => {
                let state = app.state::<Documents>();
                if let Ok(mut pending) = state.pending.lock() {
                    if let Some(old) = pending.replace(info.clone()) {
                        state.close(old.id);
                    }
                }
                let _ = app.emit("reader-document", &info);
                // On cold start, frontend_ready shows the window after the
                // document and quit listeners have been installed.
                if !app.state::<FrontendReady>().0.load(Ordering::Acquire) {
                    return;
                }
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            Err(error) => {
                if error != preparation::CANCELLED {
                    let _ = app.emit("reader-error", error);
                }
            }
        }
    });
}

#[cfg(target_os = "macos")]
fn menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let item = |id: &str, text: &str, shortcut: &str| {
        MenuItem::with_id(app, id, text, true, Some(shortcut))
    };
    let application = {
        use tauri::menu::IsMenuItem;
        let mut items: Vec<Box<dyn IsMenuItem<tauri::Wry>>> = vec![
            Box::new(PredefinedMenuItem::about(
                app,
                Some("关于 SmartReader"),
                None,
            )?),
            Box::new(item("settings", "设置…", "CmdOrCtrl+,")?),
            Box::new(PredefinedMenuItem::separator(app)?),
        ];
        items.push(Box::new(PredefinedMenuItem::services(app, None)?));
        items.push(Box::new(PredefinedMenuItem::hide(app, None)?));
        items.push(Box::new(PredefinedMenuItem::hide_others(app, None)?));
        items.push(Box::new(PredefinedMenuItem::show_all(app, None)?));
        items.push(Box::new(PredefinedMenuItem::separator(app)?));
        items.push(Box::new(PredefinedMenuItem::quit(app, None)?));
        let refs: Vec<&dyn IsMenuItem<tauri::Wry>> =
            items.iter().map(|item| item.as_ref()).collect();
        Submenu::with_items(app, "SmartReader", true, &refs)?
    };
    let file = Submenu::with_items(
        app,
        "文件",
        true,
        &[
            &item("new-note", "新建 Markdown", "CmdOrCtrl+N")?,
            &item("open", "打开 PDF 或 Markdown…", "CmdOrCtrl+O")?,
            &item("save-note", "保存", "CmdOrCtrl+S")?,
            &item("save-note-as", "另存为…", "CmdOrCtrl+Shift+S")?,
            &item("library", "文档库", "CmdOrCtrl+Shift+O")?,
            &item("close-document", "关闭文档", "CmdOrCtrl+Shift+W")?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "编辑",
        true,
        &[
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &item("search", "查找…", "CmdOrCtrl+F")?,
            &item("find-next", "查找下一个", "CmdOrCtrl+G")?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        "显示",
        true,
        &[
            &item("zoom-in", "放大", "CmdOrCtrl+=")?,
            &item("zoom-out", "缩小", "CmdOrCtrl+-")?,
            &item("actual-size", "实际大小", "CmdOrCtrl+1")?,
            &item("fit-width", "适应宽度", "CmdOrCtrl+0")?,
            &item("fit-page", "适应页面", "CmdOrCtrl+9")?,
            &PredefinedMenuItem::separator(app)?,
            &item("sidebar", "缩略图与目录", "CmdOrCtrl+Shift+D")?,
            &item("rotate", "向右旋转", "CmdOrCtrl+R")?,
            &item("toggle-theme", "切换浅色／深色模式", "CmdOrCtrl+Shift+L")?,
            &item("chat", "AI 对话", "CmdOrCtrl+J")?,
            &item("quote", "选中文字加入对话", "CmdOrCtrl+Shift+A")?,
            &item("region", "框选页面加入对话", "CmdOrCtrl+Shift+X")?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;
    let window = Submenu::with_id_and_items(
        app,
        tauri::menu::WINDOW_SUBMENU_ID,
        "窗口",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;
    Menu::with_items(app, &[&application, &file, &edit, &view, &window])
}

#[tauri::command]
fn open_external(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let parsed = tauri::Url::parse(&url).map_err(|_| "链接格式不正确。")?;
    if !matches!(parsed.scheme(), "https" | "http" | "mailto") {
        return Err("为安全起见，不打开这个类型的链接。".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| "无法打开外部链接。".into())
}

#[tauri::command]
fn show_library_chrome(window: tauri::WebviewWindow, visible: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        unsafe extern "C" {
            fn sr_show_library_chrome(window: *mut std::ffi::c_void, visible: bool);
        }
        let pointer = window.ns_window().map_err(|error| error.to_string())?;
        // Synchronous Tauri commands run on the main thread.
        unsafe { sr_show_library_chrome(pointer, visible) };
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (window, visible);
    Ok(())
}

#[tauri::command]
fn update_glass(window: tauri::WebviewWindow, scene: String) -> bool {
    #[cfg(swift_glass)]
    {
        unsafe extern "C" {
            fn sr_update_glass(
                window: *mut std::ffi::c_void,
                bytes: *const u8,
                count: usize,
            ) -> bool;
        }
        // Synchronous commands run on the main thread, and Swift copies the
        // descriptor before returning. No documents or bitmaps go through IPC.
        window
            .ns_window()
            .is_ok_and(|pointer| unsafe { sr_update_glass(pointer, scene.as_ptr(), scene.len()) })
    }
    #[cfg(not(swift_glass))]
    {
        let _ = (window, scene);
        false
    }
}

#[tauri::command]
fn set_appearance(window: tauri::WebviewWindow, dark: bool) -> Result<(), String> {
    window
        .set_theme(Some(if dark {
            tauri::Theme::Dark
        } else {
            tauri::Theme::Light
        }))
        .map_err(|error| error.to_string())?;
    platform::set_appearance(&window, dark).map_err(|error| error.to_string())
}

#[tauri::command]
fn frontend_ready(window: tauri::WebviewWindow) -> Result<(), String> {
    window
        .state::<FrontendReady>()
        .0
        .store(true, Ordering::Release);
    window.show().map_err(|error| error.to_string())
}

#[derive(Default)]
struct FrontendReady(AtomicBool);

// Wait for the webview to checkpoint pending edits before destroying it.
#[tauri::command]
fn finish_quit(app: tauri::AppHandle) {
    app.state::<FrontendReady>()
        .0
        .store(false, Ordering::Release);
    app.exit(0);
}

pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(all(debug_assertions, feature = "desktop-smoke"))]
    let context = {
        let mut context = context;
        if let Some(data) = std::env::var_os("SMARTREADER_SMOKE_DATA") {
            use sha2::{Digest, Sha256};
            let digest = Sha256::digest(data.to_string_lossy().as_bytes());
            let mut identifier = [0u8; 16];
            identifier.copy_from_slice(&digest[..16]);
            for window in &mut context.config_mut().app.windows {
                window.data_store_identifier = Some(identifier);
            }
        }
        context
    };
    tauri::Builder::default()
        .manage(FrontendReady::default())
        .manage(Documents::default())
        .manage(preparation::Preparations::default())
        .manage(workspace::Workspace::default())
        .plugin(tauri_plugin_opener::init())
        .manage(drops::Drops::default())
        .invoke_handler(tauri::generate_handler![
            finish_quit,
            drops::route_drop,
            drops::drop_bytes,
            documents::pick_document,
            documents::read_document_range,
            documents::close_document,
            documents::take_pending_document,
            documents::reopen_document,
            preparation::cancel_preparation,
            preparation::pending_preparation,
            open_external,
            frontend_ready,
            set_appearance,
            update_glass,
            show_library_chrome,
            workspace::workspace_panels,
            metadata::metadata_lookup,
            ai::ai_list,
            ai::ai_put,
            ai::ai_delete,
            ai::ai_save_provider,
            ai::ai_models,
            ai::ai_stream,
            ai::ai_cancel,
            opencode::opencode,
            notes::save_markdown,
            library::library_snapshot,
            library::library_choose,
            library::library_recent,
            library::library_forget,
            library::library_update,
            library::library_history,
            library::library_restore_version,
            library::library_collection,
            library::library_open,
            library::library_reveal,
            library::library_import_current,
            library::library_import_pdf,
            library::library_relink,
            library::library_export,
            library::library_import_package,
        ])
        .setup(|app| {
            let data = app.path().app_data_dir()?;
            #[cfg(all(debug_assertions, feature = "desktop-smoke"))]
            let data = std::env::var_os("SMARTREADER_SMOKE_DATA")
                .map(std::path::PathBuf::from)
                .unwrap_or(data);
            std::fs::create_dir_all(&data)?;
            if let Err(error) = app
                .state::<Documents>()
                .configure(data.join("recent-documents.json"))
            {
                eprintln!("Recent documents unavailable: {error}");
            }
            app.manage(
                ai::Ai::new(&data.join("conversations.sqlite3")).map_err(std::io::Error::other)?,
            );
            app.manage(library::Library::new(data.join("library-root.json")));
            // On Windows and Linux the webview owns Ctrl shortcuts, including Ctrl+W (tab).
            #[cfg(target_os = "macos")]
            app.set_menu(menu(app.handle())?)?;
            let window = app
                .get_webview_window("main")
                .expect("main window configured");
            platform::install_chrome(&window)?;
            #[cfg(all(debug_assertions, feature = "desktop-smoke", target_os = "macos"))]
            window.with_webview(|view| {
                unsafe extern "C" {
                    fn sr_desktop_smoke(view: *mut std::ffi::c_void);
                }
                unsafe { sr_desktop_smoke(view.inner().cast()) };
            })?;
            // CLI-open is convenient for development and platform smoke tests.
            for argument in std::env::args_os().skip(1) {
                let path = Path::new(&argument);
                if path.is_file() {
                    queue_file(app.handle(), path);
                    break;
                }
            }
            Ok(())
        })
        .on_menu_event(|app, event| {
            let _ = app.emit("reader-action", event.id().as_ref());
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.state::<FrontendReady>().0.load(Ordering::Acquire)
                    && window.emit("reader-quit", ()).is_ok()
                {
                    api.prevent_close();
                }
            }
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, position }) =
                event
            {
                drops::receive(window, paths, position.x, position.y);
            }
        })
        .build(context)
        .expect("could not build SmartReader")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested {
                ref api,
                code: None,
                ..
            } = event
            {
                if app.state::<FrontendReady>().0.load(Ordering::Acquire)
                    && app.emit("reader-quit", ()).is_ok()
                {
                    api.prevent_exit();
                }
            }
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = event {
                if let Some(path) = urls.first().and_then(|url| url.to_file_path().ok()) {
                    queue_file(app, &path);
                }
            }
            #[cfg(not(any(target_os = "macos", target_os = "ios")))]
            let _ = (app, event);
        });
}
