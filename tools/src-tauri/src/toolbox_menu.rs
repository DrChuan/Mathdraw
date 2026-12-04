use std::{fs, io, path::PathBuf};
use tauri_plugin_dialog::DialogExt;

use tauri::{
    menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem as Native, Submenu},
    AppHandle, Emitter, Manager, Wry,
};

const THEMES: [(&str, &str); 9] = [
    ("green", "松绿"),
    ("blue", "深蓝"),
    ("violet", "暮紫"),
    ("rust", "赭红"),
    ("teal", "青黛"),
    ("ocean", "海蓝"),
    ("rose", "玫瑰"),
    ("amber", "琥珀"),
    ("slate", "石墨"),
];

pub type Entry = (&'static str, &'static str, Option<&'static str>);

pub fn group(app: &AppHandle, title: &str, entries: &[Entry]) -> tauri::Result<Submenu<Wry>> {
    let menu = Submenu::new(app, title, true)?;
    for (id, title, shortcut) in entries {
        menu.append(&MenuItem::with_id(app, *id, *title, true, *shortcut)?)?;
    }
    Ok(menu)
}

pub fn edit(app: &AppHandle, entries: &[Entry]) -> tauri::Result<Submenu<Wry>> {
    let menu = group(app, "编辑", entries)?;
    if !entries.is_empty() {
        menu.append(&Native::separator(app)?)?;
    }
    menu.append_items(&[
        &Native::undo(app, Some("撤销"))?,
        &Native::redo(app, Some("重做"))?,
        &Native::separator(app)?,
        &Native::cut(app, Some("剪切"))?,
        &Native::copy(app, Some("复制"))?,
        &Native::paste(app, Some("粘贴"))?,
        &Native::select_all(app, Some("全选"))?,
    ])?;
    Ok(menu)
}

const RECOGNITION_EVENT: &str = "toolbox-recognition";

pub fn recognition_item(app: &AppHandle) -> tauri::Result<MenuItem<Wry>> {
    MenuItem::with_id(app, RECOGNITION_EVENT, "识别题目图片…", true, Some("Ctrl+R"))
}

pub fn handle_recognition(app: &AppHandle, id: &str) -> bool {
    if id != RECOGNITION_EVENT {
        return false;
    }
    let labels = ["main", "drawing", "slides"];
    let focused = app.webview_windows().into_values()
        .find(|window| window.is_focused().unwrap_or(false));
    let owner = focused.as_ref().and_then(|window| {
        let label = window.label();
        labels.into_iter().find(|owner| label == *owner || label.starts_with(&format!("tool-window-{owner}-")))
    }).and_then(|label| app.get_webview_window(label));
    if let Some(window) = owner.or_else(|| labels.into_iter().find_map(|label| app.get_webview_window(label))) {
        let _ = window.emit(RECOGNITION_EVENT, ());
    }
    true
}

fn appearance(app: &AppHandle) -> tauri::Result<Submenu<Wry>> {
    let appearance = Submenu::with_id(app, "toolbox-appearance", "外观", true)?;
    let colors = Submenu::with_id(app, "toolbox-themes", "主题色", true)?;
    let checked = toolbox_theme(app.clone()).ok().flatten();
    for (color, title) in THEMES {
        colors.append(&CheckMenuItem::with_id(
            app,
            format!("theme-{color}"),
            title,
            true,
            checked.as_deref().unwrap_or("green") == color,
            None::<&str>,
        )?)?;
    }
    appearance.append(&colors)?;
    Ok(appearance)
}

pub fn build(app: &AppHandle, groups: &[&dyn IsMenuItem<Wry>]) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::new(app)?;
    let name = &app.package_info().name;
    let quit = MenuItem::with_id(
        app,
        "save-and-quit",
        format!("退出 {name}"),
        true,
        Some("CmdOrCtrl+Q"),
    )?;
    let close = MenuItem::with_id(app, "save-and-close", "关闭窗口", true, Some("CmdOrCtrl+W"))?;
    #[cfg(target_os = "macos")]
    menu.append(&Submenu::with_items(
        app,
        name,
        true,
        &[
            &Native::about(app, Some(&format!("关于 {name}")), None)?,
            &Native::separator(app)?,
            &Native::hide(app, Some(&format!("隐藏 {name}")))?,
            &Native::hide_others(app, Some("隐藏其他应用"))?,
            &Native::show_all(app, Some("显示全部"))?,
            &Native::separator(app)?,
            &quit,
        ],
    )?)?;
    #[cfg(not(target_os = "macos"))]
    let _ = name;
    menu.append_items(groups)?;
    if app.config().identifier != "lab.chuan.mathtoolbox" {
        menu.append(&Submenu::with_items(app, "工具", true, &[&recognition_item(app)?])?)?;
        menu.append(&appearance(app)?)?;
    }
    let window = Submenu::with_items(
        app,
        "窗口",
        true,
        &[
            &Native::minimize(app, Some("最小化"))?,
            &Native::maximize(app, Some("缩放"))?,
            &close,
            #[cfg(not(target_os = "macos"))]
            &quit,
        ],
    )?;
    #[cfg(target_os = "macos")]
    window.set_as_windows_menu_for_nsapp()?;
    menu.append(&window)?;
    Ok(menu)
}

fn theme_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|root| root.join("toolbox-theme"))
        .map_err(|error| error.to_string())
}

fn is_theme(value: &str) -> bool {
    THEMES.iter().any(|(color, _)| *color == value)
}

#[tauri::command]
pub fn toolbox_theme(app: AppHandle) -> Result<Option<String>, String> {
    match fs::read_to_string(theme_path(&app)?) {
        Ok(value) => Ok(is_theme(&value).then_some(value)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
pub fn toolbox_theme_seed(app: AppHandle, color: String) -> Result<(), String> {
    // The legacy question studio stored this choice in its webview. A legacy
    // preference may initialize this tool’s theme, but must not overwrite it.
    if is_theme(&color) && !theme_path(&app)?.exists() {
        save_theme(&app, &color, false).map_err(|error| error.to_string())?;
        if let Some(current) = toolbox_theme(app.clone())? {
            sync_theme_menu(&app, &current);
        }
    }
    Ok(())
}

fn sync_theme_menu(app: &AppHandle, selected: &str) {
    let colors = app
        .menu()
        .and_then(|menu| menu.get("toolbox-appearance"))
        .and_then(|appearance| appearance.as_submenu()?.get("toolbox-themes"));
    if let Some(colors) = colors.as_ref().and_then(|item| item.as_submenu()) {
        for (color, _) in THEMES {
            if let Some(item) = colors.get(&format!("theme-{color}")) {
                if let Some(check) = item.as_check_menuitem() {
                    let _ = check.set_checked(color == selected);
                }
            }
        }
    }
}

fn save_theme(app: &AppHandle, color: &str, replace: bool) -> io::Result<()> {
    let path = theme_path(app).map_err(io::Error::other)?;
    let dir = path
        .parent()
        .ok_or_else(|| io::Error::other("无效的主题配置目录"))?;
    fs::create_dir_all(dir)?;
    let temporary = dir.join(format!("theme-{}.tmp", uuid::Uuid::new_v4()));
    let result = fs::write(&temporary, color).and_then(|()| {
        if replace {
            fs::rename(&temporary, &path)
        } else {
            match fs::hard_link(&temporary, &path) {
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => Ok(()),
                result => result,
            }
        }
    });
    if temporary.exists() {
        let _ = fs::remove_file(temporary);
    }
    result
}

pub fn handle_theme(app: &AppHandle, id: &str) -> bool {
    let Some(color) = id.strip_prefix("theme-").filter(|color| is_theme(color)) else {
        return false;
    };
    match save_theme(app, color, true) {
        Ok(()) => {
            sync_theme_menu(app, color);
            let _ = app.emit("toolbox-theme-changed", color);
        }
        Err(error) => {
            let current = toolbox_theme(app.clone()).ok().flatten();
            sync_theme_menu(app, current.as_deref().unwrap_or("green"));
            app.dialog()
                .message(error.to_string())
                .title("无法保存主题色")
                .show(|_| {});
        }
    }
    true
}
