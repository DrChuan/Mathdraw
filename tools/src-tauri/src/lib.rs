mod toolbox_lifecycle;
mod toolbox_update;
mod toolbox_menu;
mod toolbox;
mod toolbox_identity;
mod drawing_exchange;
#[path = "../../MathDraw/native/drawing.rs"]
mod drawing;
#[path = "../../MathSlides/native/slides.rs"]
mod slides;
mod recognition;
mod file_io;
mod cloud;
mod cloud_documents;
mod cloud_draw;
use std::{path::PathBuf, sync::atomic::Ordering};
use tauri::{Emitter, Manager};

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let parsed = url::Url::parse(&url).map_err(file_io::err)?;
    if !["https", "http"].contains(&parsed.scheme()) {
        return Err("仅可打开 http/https 链接".into());
    }
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open")
        .arg("--")
        .arg(parsed.as_str())
        .spawn();
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("rundll32")
        .arg("url.dll,FileProtocolHandler")
        .arg(parsed.as_str())
        .spawn();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let result = std::process::Command::new("xdg-open")
        .arg(parsed.as_str())
        .spawn();
    result.map(|_| ()).map_err(file_io::err)
}
fn desktop_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    if app.config().identifier == toolbox::SLIDES_ID {
        use toolbox_menu::{build, edit, group};
        return build(app, &[
            &group(app, "文件", &[
                ("slides-new", "新建课件", Some("CmdOrCtrl+N")),
                ("slides-open", "打开课件…", Some("CmdOrCtrl+O")),
                ("slides-save", "保存课件", Some("CmdOrCtrl+S")),
                ("slides-save-as", "另存为…", Some("CmdOrCtrl+Shift+S")),
                ("slides-import-pptx", "导入 PPTX…", None),
                ("slides-export-html", "导出离线演示…", None),
            ])?,
            &edit(app, &[])?,
            &group(app, "插入", &[
                ("slides-text", "文本框", None), ("slides-table", "表格", None),
                ("slides-image", "图片…", None), ("slides-rectangle", "矩形", None),
                ("slides-ellipse", "椭圆", None), ("slides-line", "直线", None),
                ("slides-board", "新建数学画板", None), ("slides-import-board", "导入画板…", None),
                ("slides-current-board", "插入当前 MathDraw 画板", None),
            ])?,
            &group(app, "放映", &[("slides-play", "开始放映 / PDF…", Some("F5"))])?,
        ]);
    }
    if app.config().identifier == toolbox::LAUNCHER_ID {
        return toolbox_menu::build(app, &[
            &toolbox_menu::edit(app, &[])?,
            &toolbox_menu::group(app, "设置", &[
                ("toolbox-rename", "修改工具箱名称…", None),
                ("toolbox-quote-interval", "设置句子更换间隔…", None),
            ])?,
            &toolbox_menu::group(app, "更新", &[("toolbox-check-update", "检查更新…", None)])?,
        ]);
    }
    {
        use toolbox_menu::{build, edit, group};
        build(app, &[
            &group(app, "文件", &[
                ("drawing-new", "新建绘图", Some("CmdOrCtrl+N")),
                ("drawing-open", "打开绘图…", Some("CmdOrCtrl+O")),
                ("drawing-save", "保存到本地", Some("CmdOrCtrl+S")),
                ("drawing-cloud-save", "保存到云端…", None),
                ("drawing-cloud-open", "查看云端绘图…", None),
                ("drawing-save-as", "另存为…", Some("CmdOrCtrl+Shift+S")),
                ("drawing-svg", "导出 SVG 矢量图…", None),
                ("drawing-png", "导出 PNG 图片…", None),
            ])?,
            &edit(app, &[("drawing-copy-image", "复制图面为图片", None)])?,
            &group(app, "模式", &[
                ("drawing-new2d", "平面几何", None),
                ("drawing-new3d", "立体几何", None),
            ])?,
        ])
    }
}
mod tool_window;
pub fn run() {
    let mut context = tauri::generate_context!();
    let windows = tool_window::defer_configured_windows(&mut context);
    toolbox_identity::set_application_identity(&context.config().identifier);
    let updater = tauri_plugin_updater::Builder::new();
    #[cfg(target_os = "windows")]
    let updater = {
        let executable = std::env::current_exe().expect("无法定位当前程序，不能确定更新目录");
        let directory = executable.parent().expect("当前程序没有有效的所在目录");
        // NSIS /D= consumes the remainder of its command line: keep it last
        // and unquoted, including directories containing spaces or Chinese.
        let mut destination = std::ffi::OsString::from("/D=");
        destination.push(directory);
        updater.installer_arg(destination)
    };
    let mut builder = tauri::Builder::default();
    if context.config().plugins.0.contains_key("updater") {
        builder = builder.plugin(updater.build());
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(toolbox_update::UpdateState::default())
        .manage(drawing::DrawingState::default())
        .manage(slides::SlidesState::default())
        .manage(recognition::RecognitionState::default())
        .on_window_event(|window,event| {
            if window.label() == "launcher" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    if window.state::<toolbox_update::UpdateState>().busy() {
                        api.prevent_close();
                    }
                }
                return;
            }
            if window.label() != "slides" { return; }
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. })=event {
                for path in paths {if path.extension().is_some_and(|e|e.eq_ignore_ascii_case("tms")){if let Err(e)=slides::receive(window.app_handle(),path.clone()){let _=window.emit("slides-error",e);}}}
            }
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if toolbox_menu::handle_recognition(app, id) || toolbox_menu::handle_theme(app, id) {
                return;
            }
            if app.config().identifier == toolbox::LAUNCHER_ID {
                if matches!(id, "toolbox-rename" | "toolbox-quote-interval")
                    && !app.state::<toolbox_update::UpdateState>().busy()
                {
                    let _ = app.emit_to("launcher", id, ());
                }
                if id == "toolbox-check-update" {
                    let _ = app.emit_to("launcher", "toolbox-check-update", ());
                }
                if !app.state::<toolbox_update::UpdateState>().busy() && matches!(id, "save-and-close" | "save-and-quit") {
                    if let Some(window) = app.get_webview_window("launcher") { let _ = window.close(); }
                }
                return;
            }
            if app.config().identifier == toolbox::SLIDES_ID {
                if matches!(id, "save-and-close" | "save-and-quit") {
                    if let Some(window) = app.get_webview_window("slides") { let _ = window.close(); }
                } else if let Some(action) = id.strip_prefix("slides-") {
                    let _ = app.emit_to("slides", "slides-action", action);
                }
                return;
            }
            let action=match event.id().as_ref(){"drawing-new"=>Some("new"),"drawing-open"=>Some("open"),"drawing-save"=>Some("save"),"drawing-save-as"=>Some("saveAs"),"drawing-cloud-save"=>Some("cloudSave"),"drawing-cloud-open"=>Some("cloudOpen"),
                "drawing-new2d"=>Some("new2d"),"drawing-new3d"=>Some("new3d"),
                "drawing-copy-image"=>Some("clipboard"),"drawing-svg"=>Some("svg"),
                "drawing-png"=>Some("png"),_=>None};
            if let Some(action)=action {
                if let Err(e)=drawing::request_action(app,action){let _=app.emit("drawing-open-error",e);}
                return;
            }
            if matches!(id, "save-and-quit" | "save-and-close") {
                let _ = app.emit_to("drawing", "drawing-close-request", true);
            }
        })
        .setup(move |app| {
            if app.config().identifier == toolbox::LAUNCHER_ID {
                app.set_menu(desktop_menu(app.handle())?)?;
                tool_window::create_configured_windows(app, &windows)?;
                if let Err(error) = toolbox::restore_launcher_title(app.handle()) {
                    eprintln!("无法恢复工具箱名称：{error}");
                }
                return Ok(());
            }
            if matches!(app.config().identifier.as_str(), toolbox::DRAW_TOOL_ID | toolbox::SLIDES_ID) {
                app.manage(toolbox_lifecycle::tool_guard(app.handle()).map_err(std::io::Error::other)?);
            }
            app.set_menu(desktop_menu(app.handle())?)?;
            tool_window::create_configured_windows(app, &windows)?;
            if app.config().identifier == toolbox::SLIDES_ID {
                for arg in std::env::args_os().skip(1) {
                    let path = PathBuf::from(arg);
                    if path.extension().is_some_and(|s| s.eq_ignore_ascii_case("tms")) {
                        if let Err(error) = slides::receive(app.handle(), path) {
                            let _ = app.emit_to("slides", "slides-error", error);
                        }
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            cloud::cloud_settings,
            cloud::cloud_configure,
            cloud_draw::cloud_draw_tree,
            cloud_draw::cloud_draw_change,
            cloud_draw::cloud_draw_save,
            cloud_draw::cloud_draw_receive,
            cloud_documents::cloud_documents,
            cloud_documents::cloud_open_document,
            cloud_documents::cloud_save_document,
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
            open_external,
            slides::slides_ready,
            slides::slides_open,
            slides::slides_pick_asset,
            slides::slides_save,
            slides::slides_outline,
            slides::slides_fonts,
            slides::slides_recover,
            slides::slides_recover_save,
            slides::slides_preview,
            drawing_exchange::slides_request_drawing,
            drawing_exchange::drawing_slide_request,
            drawing_exchange::drawing_slide_response,
            toolbox::toolbox_launch,
            toolbox::toolbox_get_name,
            toolbox::toolbox_set_name,
            toolbox::toolbox_get_quote_interval,
            toolbox::toolbox_set_quote_interval,
            toolbox_menu::toolbox_theme,
            drawing::drawing_recover,
            drawing::drawing_menu_ready,
            drawing::drawing_recover_save,
            drawing::drawing_open,
            drawing::drawing_save,
            drawing::drawing_fonts,
            drawing::drawing_choose_fonts,
            drawing::drawing_export,
            drawing::drawing_finish_close,
            drawing::drawing_check_text,
            drawing::drawing_conditions_open,
            drawing::drawing_conditions_save,
            toolbox_update::toolbox_check_update,
            toolbox_update::toolbox_dismiss_update,
            toolbox_update::toolbox_install_update,
            recognition::recognition_settings,
            recognition::recognition_choose_image,
            recognition::recognition_paste_image,
            recognition::recognition_save_settings,
            recognition::recognition_call,
            recognition::recognition_cancel
        ])
        .build(context)
        .expect("无法启动数学工具箱")
        .run(|app, event| {
            if app.config().identifier == toolbox::LAUNCHER_ID {
                if let tauri::RunEvent::ExitRequested { api, code, .. } = &event {
                    if code.is_none() && app.state::<toolbox_update::UpdateState>().busy() {
                        api.prevent_exit();
                    }
                }
                return;
            }
            #[cfg(any(target_os="macos",target_os="ios"))]
            if let tauri::RunEvent::Opened { urls } = &event {
                if app.config().identifier == toolbox::SLIDES_ID {
                    for path in urls.iter().filter_map(|url| url.to_file_path().ok()) {
                        if let Err(error) = slides::receive(app, path) {
                            let _ = app.emit_to("slides", "slides-error", error);
                        }
                    }
                }
            }
            if let tauri::RunEvent::ExitRequested { api, .. } = event {
                if let Some(slides) = app.get_webview_window("slides") {
                    api.prevent_exit();
                    let _ = slides.close();
                    return;
                }
                if let Some(drawing) = app.get_webview_window("drawing") {
                    if !app.state::<drawing::DrawingState>().exit_allowed.load(Ordering::SeqCst) {
                        api.prevent_exit();
                        let _ = drawing.emit("drawing-close-request", true);
                    }
                }
            }
        });
}
