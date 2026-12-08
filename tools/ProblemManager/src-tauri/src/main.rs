#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#[path = "../../../src-tauri/src/tool_window.rs"]
mod tool_window;

#[path = "../../../src-tauri/src/cloud.rs"]
mod cloud;
mod cloud_library;
mod library_share;
mod backup;
mod export;
mod images;
mod library;
#[path = "../../../PaperManager/native/papers.rs"]
mod papers;
mod recognition;
#[path = "../../../src-tauri/src/toolbox_identity.rs"]
mod toolbox_identity;

#[path = "../../../src-tauri/src/toolbox_menu.rs"]
mod toolbox_menu;

#[path = "../../../src-tauri/src/toolbox_lifecycle.rs"]
mod toolbox_lifecycle;

use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

fn desktop_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use toolbox_menu::{build, edit, group};
    if app.config().identifier == "lab.chuan.mathtoolbox.papermanager" {
        return build(
            app,
            &[
                &group(
                    app,
                    "套卷",
                    &[
                        ("paper-training", "定时训练…", None),
                        ("paper-statistics", "完成情况统计", None),
                        ("paper-compose", "组卷", None),
                    ],
                )?,
                &edit(app, &[])?,
            ],
        );
    }
    build(
        app,
        &[
            &group(
                app,
                "题库",
                &[
                    ("question-new", "新建题目", Some("CmdOrCtrl+N")),
                    ("question-search", "搜索题目", Some("CmdOrCtrl+F")),
                    ("question-backup", "备份题库…", None),
                    ("question-restore", "恢复题库…", None),
                ],
            )?,
            &edit(app, &[])?,
        ],
    )
}

fn main() {
    let mut context = tauri::generate_context!();
    let windows = tool_window::defer_configured_windows(&mut context);
    toolbox_identity::set_application_identity(&context.config().identifier);
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(export::ExportCache::default())
        .menu(desktop_menu)
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if toolbox_menu::handle_recognition(app, id) || toolbox_menu::handle_theme(app, id) {
                return;
            }
            if let Some(window) = app.get_webview_window("main") {
                if matches!(id, "save-and-close" | "save-and-quit") {
                    let _ = window.close();
                } else if let Some(action) = id.strip_prefix("question-") {
                    let _ = window.emit("question-menu-action", action);
                } else if let Some(action) = id.strip_prefix("paper-") {
                    let _ = window.emit("paper-menu-action", action);
                }
            }
        })
        .setup(move |app| {
            app.manage(toolbox_lifecycle::tool_guard(app.handle()).map_err(std::io::Error::other)?);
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
            tool_window::create_configured_windows(app, &windows)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            cloud::cloud_account,
            cloud::cloud_share_register,
            cloud::cloud_share_contacts,
            cloud::cloud_share_send,
            cloud::cloud_share_inbox,
            cloud::cloud_share_read,
            cloud::cloud_share_accept,
            tool_window::destroy_tool_window,
            tool_window::focus_tool_window,
            tool_window::resize_tool_window,
            toolbox_menu::toolbox_theme,
            toolbox_menu::toolbox_theme_seed,
            library::load_library,
            library::save_library,
            library::read_image,
            papers::load_papers,
            papers::load_training_draft,
            papers::save_training_draft,
            papers::save_paper_question,
            papers::save_paper_review,
            papers::bind_free_training,
            papers::change_paper_trash,
            papers::read_paper_image,
            cloud_library::cloud_library_versions,
            cloud_library::cloud_library_stamp,
            cloud_library::cloud_library_probe,
            library_share::cloud_library_share_payload,
            library_share::cloud_library_receive,
            cloud_library::cloud_sync_library,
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
