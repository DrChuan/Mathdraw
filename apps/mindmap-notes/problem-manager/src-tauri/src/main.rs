#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backup;
mod export;
mod images;
mod library;
mod papers;
mod recognition;
#[path = "../../../src-tauri/src/toolbox_identity.rs"]
mod toolbox_identity;

use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

fn main() {
    let context = tauri::generate_context!();
    toolbox_identity::set_application_identity(&context.config().identifier);
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(export::ExportCache::default())
        .setup(|app| {
            match library::Store::open(app.handle()) {
                Ok(store) => {
                    app.manage(store);
                }
                Err(error) => {
                    let handle = app.handle().clone();
                    app.dialog()
                        .message(error)
                        .title("无法打开题库")
                        .show(move |_| handle.exit(1));
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            library::load_library,
            library::save_library,
            library::read_image,
            papers::load_papers,
            papers::save_paper_question,
            papers::save_paper_review,
            papers::read_paper_image,
            backup::backup_library,
            backup::restore_library,
            export::render_export,
            export::save_export,
            export::clear_export,
            recognition::recognition_settings,
            recognition::recognition_save_settings,
            recognition::recognition_choose_image,
            recognition::recognition_paste_image,
            recognition::recognition_call,
        ])
        .run(context)
        .expect("无法启动题库");
}
