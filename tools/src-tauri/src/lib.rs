mod toolbox_lifecycle;
mod toolbox_update;
mod toolbox_menu;
mod toolbox;
mod toolbox_identity;
mod drawing_exchange;
mod cos;
#[path = "../../MathDraw/native/drawing.rs"]
mod drawing;
#[path = "../../MathSlides/native/slides.rs"]
mod slides;
mod recognition;
mod sync;
mod vault;
use cos::{CosClient, CosConfig};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

struct AppState {
    root: Mutex<Option<PathBuf>>,
    selection: Arc<Mutex<Option<PathBuf>>>,
    config_dir: PathBuf,
    watcher: Mutex<Option<RecommendedWatcher>>,
    sync_gate: Arc<Mutex<()>>,
    device: String,
    frontend_ready: AtomicBool,
    exit_allowed: AtomicBool,
}
fn root(state: &AppState) -> Result<PathBuf, String> {
    state
        .root
        .lock()
        .map_err(vault::err)?
        .clone()
        .ok_or("请先选择本地笔记库".into())
}
fn config_path(state: &AppState) -> Result<PathBuf, String> {
    let path = root(state)?;
    Ok(state.config_dir.join("connections").join(format!(
        "{}.json",
        vault::hash(path.to_string_lossy().as_bytes())
    )))
}
fn config(state: &AppState) -> Result<Option<CosConfig>, String> {
    if state.root.lock().map_err(vault::err)?.is_none() {
        return Ok(None);
    }
    let p = config_path(state)?;
    if !p.exists() {
        return Ok(None);
    }
    serde_json::from_slice(&fs::read(p).map_err(vault::err)?)
        .map(Some)
        .map_err(vault::err)
}
fn watch(app: &tauri::AppHandle, state: &AppState, path: &std::path::Path) -> Result<(), String> {
    let handle = app.clone();
    let watched = path.to_path_buf();
    let mut watcher =
        notify::recommended_watcher(move |result: notify::Result<notify::Event>| match result {
            Ok(event) => {
                if event.kind.is_access() {
                    return;
                }
                if event.paths.iter().any(|p| {
                    p.strip_prefix(&watched).ok().is_some_and(|r| {
                        !r.components()
                            .any(|c| c.as_os_str().to_string_lossy().starts_with('.'))
                    })
                }) {
                    let _ = handle.emit("vault-changed", ());
                }
            }
            Err(_) => {
                let _ = handle.emit("vault-watch-error", "文件监视暂不可用，可手动刷新笔记库");
            }
        })
        .map_err(vault::err)?;
    watcher
        .watch(path, RecursiveMode::Recursive)
        .map_err(vault::err)?;
    *state.watcher.lock().map_err(vault::err)? = Some(watcher);
    Ok(())
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Bootstrap {
    vault_path: Option<String>,
    entries: Vec<vault::Entry>,
    connection: Option<CosConfig>,
    secret_stored: bool,
    device: String,
}
#[tauri::command]
fn bootstrap(state: State<'_, AppState>) -> Result<Bootstrap, String> {
    let path = state.root.lock().map_err(vault::err)?.clone();
    let cfg = config(&state)?;
    let secret_stored = cfg.as_ref().is_some_and(|c| c.get_secret().is_ok());
    Ok(Bootstrap {
        vault_path: path.as_ref().map(|p| p.to_string_lossy().to_string()),
        entries: path
            .as_ref()
            .map(|p| vault::entries(p))
            .transpose()?
            .unwrap_or_default(),
        connection: cfg,
        secret_stored,
        device: state.device.clone(),
    })
}
#[tauri::command]
async fn choose_vault(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let selection = state.selection.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app
            .dialog()
            .file()
            .set_title("选择本地笔记库文件夹")
            .blocking_pick_folder();
        let Some(picked) = picked else {
            return Ok(None);
        };
        let path = picked
            .into_path()
            .map_err(vault::err)?
            .canonicalize()
            .map_err(vault::err)?;
        *selection.lock().map_err(vault::err)? = Some(path.clone());
        Ok(Some(path.to_string_lossy().to_string()))
    })
    .await
    .map_err(vault::err)?
}
#[tauri::command]
fn open_vault(
    path: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<vault::Entry>, String> {
    let _guard = state
        .sync_gate
        .try_lock()
        .map_err(|_| "同步期间不能切换笔记库")?;
    let p = PathBuf::from(path).canonicalize().map_err(vault::err)?;
    if state.selection.lock().map_err(vault::err)?.take().as_ref() != Some(&p) {
        return Err("请通过系统文件夹选择器打开笔记库".into());
    }
    if !p.is_dir() {
        return Err("请选择文件夹".into());
    }
    let entries = vault::entries(&p)?;
    fs::create_dir_all(vault::metadata(&p, "")?).map_err(vault::err)?;
    watch(&app, &state, &p)?;
    vault::atomic_write(
        &state.config_dir.join("vault.json"),
        &serde_json::to_vec(&p.to_string_lossy()).map_err(vault::err)?,
    )?;
    *state.root.lock().map_err(vault::err)? = Some(p);
    Ok(entries)
}
#[tauri::command]
fn close_vault(state: State<'_, AppState>) -> Result<(), String> {
    let _guard = state
        .sync_gate
        .try_lock()
        .map_err(|_| "同步期间不能关闭笔记库")?;
    *state.watcher.lock().map_err(vault::err)? = None;
    *state.root.lock().map_err(vault::err)? = None;
    *state.selection.lock().map_err(vault::err)? = None;
    let p = state.config_dir.join("vault.json");
    if p.exists() {
        fs::remove_file(p).map_err(vault::err)?;
    }
    Ok(())
}
#[tauri::command]
async fn list_entries(
    query: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<vault::Entry>, String> {
    let p = root(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut entries = vault::entries(&p)?;
        if let Some(q) = query.filter(|s| !s.trim().is_empty()) {
            let q = q.to_lowercase();
            entries.retain(|e| {
                e.name.to_lowercase().contains(&q)
                    || (e.kind != "folder"
                        && vault::read(&p, &e.path)
                            .is_ok_and(|n| n.content.to_lowercase().contains(&q)))
            });
        }
        Ok(entries)
    })
    .await
    .map_err(vault::err)?
}
#[tauri::command]
async fn read_note(path: String, state: State<'_, AppState>) -> Result<vault::NoteRecord, String> {
    let p = root(&state)?;
    tauri::async_runtime::spawn_blocking(move || vault::read(&p, &path))
        .await
        .map_err(vault::err)?
}
#[tauri::command]
async fn write_note(
    path: String,
    content: String,
    expected_hash: String,
    state: State<'_, AppState>,
) -> Result<vault::NoteRecord, String> {
    let p = root(&state)?;
    tauri::async_runtime::spawn_blocking(move || vault::write(&p, &path, &content, &expected_hash))
        .await
        .map_err(vault::err)?
}
#[tauri::command]
fn create_entry(
    dir: String,
    name: String,
    format: String,
    content: Option<String>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    vault::create(&root(&state)?, &dir, &name, &format, content.as_deref())
}
#[tauri::command]
fn relocate_entry(
    path: String,
    destination: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    vault::relocate(&root(&state)?, &path, &destination)
}
#[tauri::command]
fn trash_entry(path: String, state: State<'_, AppState>) -> Result<(), String> {
    vault::trash(&root(&state)?, &path)
}
#[tauri::command]
fn list_trash(state: State<'_, AppState>) -> Result<Vec<vault::TrashEntry>, String> {
    vault::list_trash(&root(&state)?)
}
#[tauri::command]
fn restore_trash(id: String, state: State<'_, AppState>) -> Result<(), String> {
    vault::restore(&root(&state)?, &id)
}
#[tauri::command]
fn save_connection(
    connection: CosConfig,
    secret: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let path = config_path(&state)?;
    connection.validate()?;
    if let Some(s) = secret.filter(|s| !s.is_empty()) {
        connection.set_secret(&s)?;
    } else {
        connection.get_secret()?;
    }
    vault::atomic_write(&path, &serde_json::to_vec(&connection).map_err(vault::err)?)
}
#[tauri::command]
fn forget_connection(state: State<'_, AppState>) -> Result<(), String> {
    if let Some(c) = config(&state)? {
        c.forget_secret()?;
    }
    let p = config_path(&state)?;
    if p.exists() {
        fs::remove_file(p).map_err(vault::err)?;
    }
    Ok(())
}
#[tauri::command]
async fn test_connection(state: State<'_, AppState>) -> Result<usize, String> {
    let cfg = config(&state)?.ok_or("请先保存同步设置")?;
    tauri::async_runtime::spawn_blocking(move || CosClient::new(cfg)?.list().map(|v| v.len()))
        .await
        .map_err(vault::err)?
}
#[tauri::command]
async fn sync_vault(state: State<'_, AppState>) -> Result<sync::SyncReport, String> {
    let p = root(&state)?;
    let cfg = config(&state)?.ok_or("请先配置 COS 同步")?;
    let gate = state.sync_gate.clone();
    let device = state.device.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = gate.try_lock().map_err(|_| "同步正在进行")?;
        let client = CosClient::new(cfg.clone())?;
        sync::run(&p, &client, &cfg.profile(), &device)
    })
    .await
    .map_err(vault::err)?
}
#[tauri::command]
fn reveal_vault(state: State<'_, AppState>) -> Result<(), String> {
    let p = root(&state)?;
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(p).spawn();
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("explorer").arg(p).spawn();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let result = std::process::Command::new("xdg-open").arg(p).spawn();
    result.map(|_| ()).map_err(vault::err)
}
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let parsed = url::Url::parse(&url).map_err(vault::err)?;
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
    result.map(|_| ()).map_err(vault::err)
}
#[tauri::command]
fn frontend_ready(state: State<'_, AppState>) {
    state.frontend_ready.store(true, Ordering::SeqCst);
}
#[tauri::command]
fn confirm_exit(app: tauri::AppHandle, state: State<'_, AppState>) {
    if app.get_webview_window("drawing").is_some() {
        let _ = app.emit_to("drawing", "drawing-close-request", true);
        if let Some(w) = app.get_webview_window("drawing") {
            let _ = w.set_focus();
        }
        return;
    }
    state.exit_allowed.store(true, Ordering::SeqCst);
    app.exit(0);
}
fn desktop_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem as Native, Submenu};
    let quit = MenuItem::with_id(
        app,
        "save-and-quit",
        if drawing_standalone(app) {
            "退出 Mathdraw"
        } else {
            "退出 Mindgrove"
        },
        true,
        Some("CmdOrCtrl+Q"),
    )?;
    let close = MenuItem::with_id(app, "save-and-close", "关闭窗口", true, Some("CmdOrCtrl+W"))?;
    let standalone=drawing_standalone(app);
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
            &toolbox_menu::group(app, "设置", &[
                ("toolbox-rename", "修改工具箱名称…", None),
                ("toolbox-quote-interval", "设置句子更换间隔…", None),
            ])?,
            &toolbox_menu::group(app, "更新", &[("toolbox-check-update", "检查更新…", None)])?,
        ]);
    }
    if standalone {
        use toolbox_menu::{build, edit, group};
        return build(app, &[
            &group(app, "文件", &[
                ("drawing-new", "新建绘图", Some("CmdOrCtrl+N")),
                ("drawing-open", "打开绘图…", Some("CmdOrCtrl+O")),
                ("drawing-save", "保存绘图", Some("CmdOrCtrl+S")),
                ("drawing-save-as", "另存为…", Some("CmdOrCtrl+Shift+S")),
                ("drawing-svg", "导出 SVG 矢量图…", None),
                ("drawing-png", "导出 PNG 图片…", None),
            ])?,
            &edit(app, &[("drawing-copy-image", "复制图面为图片", None)])?,
            &group(app, "模式", &[
                ("drawing-new2d", "平面几何", None),
                ("drawing-new3d", "立体几何", None),
            ])?,
        ]);
    }
    let new_drawing=MenuItem::with_id(app,"drawing-new","新建绘图",true,if standalone {Some("CmdOrCtrl+N")}else{None})?;
    let open_drawing=MenuItem::with_id(app,"drawing-open","打开绘图…",true,if standalone {Some("CmdOrCtrl+O")}else{None})?;
    let save_drawing=MenuItem::with_id(app,"drawing-save","保存绘图",true,if standalone {Some("CmdOrCtrl+S")}else{None})?;
    let save_as=MenuItem::with_id(app,"drawing-save-as","绘图另存为…",true,if standalone {Some("CmdOrCtrl+Shift+S")}else{None})?;
    Menu::with_items(
        app,
        &[
            #[cfg(target_os = "macos")]
            &Submenu::with_items(
                app,
                "Mindgrove",
                true,
                &[
                    &Native::about(app, None, None)?,
                    &Native::separator(app)?,
                    &Native::services(app, None)?,
                    &Native::hide(app, None)?,
                    &Native::hide_others(app, None)?,
                    &Native::separator(app)?,
                    &quit,
                ],
            )?,
            &Submenu::with_items(
                app,
                "文件",
                true,
                &[
                    &new_drawing,&open_drawing,&save_drawing,&save_as,&Native::separator(app)?,
                    &close,
                    #[cfg(not(target_os = "macos"))]
                    &quit,
                ],
            )?,
            &Submenu::with_items(
                app,
                "编辑",
                true,
                &[
                    &Native::undo(app, None)?,
                    &Native::redo(app, None)?,
                    &Native::separator(app)?,
                    &Native::cut(app, None)?,
                    &Native::copy(app, None)?,
                    &Native::paste(app, None)?,
                    &Native::select_all(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "视图",
                true,
                &[
                    &MenuItem::with_id(
                        app,
                        "toggle-sidebar",
                        "显示/隐藏目录侧栏",
                        true,
                        None::<&str>,
                    )?,
                    &MenuItem::with_id(
                        app,
                        "toggle-list",
                        "显示/隐藏笔记列表",
                        true,
                        None::<&str>,
                    )?,
                    &Native::separator(app)?,
                    &MenuItem::with_id(
                        app,
                        "restore-layout",
                        "恢复默认布局",
                        true,
                        Some("CmdOrCtrl+Shift+0"),
                    )?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "工具",
                true,
                &[
                    &MenuItem::with_id(app, "math-drawing", "数学绘图", true, Some("CmdOrCtrl+Shift+D"))?,
                    &toolbox_menu::recognition_item(app)?,
                ],
            )?,
        ],
    )
}
fn drawing_standalone(app: &tauri::AppHandle) -> bool {
    matches!(app.config().identifier.as_str(), toolbox::DRAW_ID | toolbox::DRAW_TOOL_ID)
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
            let action=match event.id().as_ref(){"drawing-new"=>Some("new"),"drawing-open"=>Some("open"),"drawing-save"=>Some("save"),"drawing-save-as"=>Some("saveAs"),
                "drawing-new2d"=>Some("new2d"),"drawing-new3d"=>Some("new3d"),
                "drawing-copy-image"=>Some("clipboard"),"drawing-svg"=>Some("svg"),
                "drawing-png"=>Some("png"),_=>None};
            if let Some(action)=action {
                if let Err(e)=drawing::request_action(app,action){let _=app.emit("drawing-open-error",e);}
                return;
            }
            if event.id().as_ref() == "math-drawing" {
                if let Err(e) = drawing::show(app) {
                    let _ = app.emit("drawing-open-error", e);
                }
                return;
            }
            if event.id().as_ref() == "save-and-close"
                && app
                    .get_webview_window("drawing")
                    .is_some_and(|w| w.is_focused().unwrap_or(false))
            {
                let _ = app.emit_to("drawing", "drawing-close-request", false);
                return;
            }
            if matches!(
                event.id().as_ref(),
                "toggle-sidebar" | "toggle-list" | "restore-layout"
            ) {
                let _ = app.emit("workspace-action", event.id().as_ref());
            }
            if matches!(event.id().as_ref(), "save-and-quit" | "save-and-close") {
                if drawing_standalone(app) {
                    let _ = app.emit_to("drawing", "drawing-close-request", true);
                    return;
                }
                let state = app.state::<AppState>();
                if state.frontend_ready.load(Ordering::SeqCst) {
                    let _ = app.emit("app-exit-requested", ());
                } else {
                    app.exit(0);
                }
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
            let dir = app.path().app_config_dir()?;
            fs::create_dir_all(&dir)?;
            let remembered = if drawing_standalone(app.handle()) {
                None
            } else {
                fs::read(dir.join("vault.json"))
                    .ok()
                    .and_then(|b| serde_json::from_slice::<String>(&b).ok())
                    .and_then(|s| PathBuf::from(s).canonicalize().ok())
                    .filter(|p| p.is_dir())
            };
            let device_path = dir.join("device-id");
            let device = fs::read_to_string(&device_path)
                .unwrap_or_else(|_| uuid::Uuid::new_v4().to_string());
            vault::atomic_write(&device_path, device.as_bytes())?;
            let state = AppState {
                root: Mutex::new(remembered.clone()),
                selection: Arc::new(Mutex::new(None)),
                config_dir: dir,
                watcher: Mutex::new(None),
                sync_gate: Arc::new(Mutex::new(())),
                device,
                frontend_ready: AtomicBool::new(false),
                exit_allowed: AtomicBool::new(false),
            };
            if let Some(p) = remembered {
                let _ = watch(app.handle(), &state, &p);
            }
            app.manage(state);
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
            tool_window::destroy_tool_window,
            tool_window::focus_tool_window,
            tool_window::resize_tool_window,
            bootstrap,
            frontend_ready,
            confirm_exit,
            choose_vault,
            open_vault,
            close_vault,
            list_entries,
            read_note,
            write_note,
            create_entry,
            relocate_entry,
            trash_entry,
            list_trash,
            restore_trash,
            save_connection,
            forget_connection,
            test_connection,
            sync_vault,
            reveal_vault,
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
        .expect("无法启动 Mindgrove")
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
                let state = app.state::<AppState>();
                if drawing_standalone(app)
                    && !state.exit_allowed.load(Ordering::SeqCst)
                    && app.get_webview_window("drawing").is_some()
                {
                    api.prevent_exit();
                    let _ = app.emit_to("drawing", "drawing-close-request", true);
                    return;
                }
                if state.frontend_ready.load(Ordering::SeqCst)
                    && !state.exit_allowed.load(Ordering::SeqCst)
                    && app.get_webview_window("main").is_some()
                {
                    api.prevent_exit();
                    let _ = app.emit("app-exit-requested", ());
                }
            }
        });
}
