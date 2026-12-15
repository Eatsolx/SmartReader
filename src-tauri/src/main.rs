#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Without a render device, WebKitGTK can emulate GPU composition on the CPU.
    // Set this before Tauri starts threads; respect explicit WebKit overrides.
    #[cfg(target_os = "linux")]
    if !std::path::Path::new("/dev/dri").exists()
        && std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none()
    {
        std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
    }
    smartreader_next_lib::run();
}
