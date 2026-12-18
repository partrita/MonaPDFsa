pub mod commands;
pub mod session;
pub use monapdfsa_core::pdf;

use std::sync::Mutex;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Mutex::new(session::SessionStore::new()))
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            commands::doc_open,
            commands::doc_unlock,
            commands::doc_repair,
            commands::doc_get_bytes,
            commands::doc_close,
            commands::export_pdf,
            commands::export_split_pdfs,
            commands::write_jpg_page,
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            // Safety fallback: reveal main window after 2000ms if frontend reveal did not run.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(2000));
                if let Some(win) = handle.get_webview_window("main") {
                    if matches!(win.is_visible(), Ok(false)) {
                        let _ = win.show();
                    }
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Failed to run Tauri application");
}
