use std::process::Command;
use tauri::Manager;

pub const LAUNCHER_ID: &str = "lab.chuan.mathtoolbox";
pub const DRAW_ID: &str = "lab.chuan.mathdraw";
pub const DRAW_TOOL_ID: &str = "lab.chuan.mathtoolbox.mathdraw";
pub const SLIDES_ID: &str = "lab.chuan.mathslides";

#[tauri::command]
pub fn toolbox_launch(window: tauri::WebviewWindow, tool: &str) -> Result<(), String> {
    ensure_launcher(&window)?;
    let _launch_guard = crate::toolbox_lifecycle::tool_guard(window.app_handle())?;
    let (name, binary) = match tool {
        "draw" => ("MathDraw", "mathdraw"),
        "slides" => ("MathSlides", "mathslides"),
        "problems" => ("ProblemManager", "problemmanager"),
        "papers" => ("PaperManager", "papermanager"),
        _ => return Err("未知工具".into()),
    };
    let resources = window
        .app_handle()
        .path()
        .resource_dir()
        .map_err(crate::vault::err)?;
    #[cfg(target_os = "macos")]
    let mut command = {
        let _ = binary;
        let bundle = resources
            .join("..")
            .join("Helpers")
            .join(format!("{name}.app"));
        if !bundle.is_dir() {
            return Err(format!("找不到 {name}，请重新安装数学工具箱"));
        }
        let mut command = Command::new("/usr/bin/open");
        command.arg("-a").arg(bundle);
        command
    };
    #[cfg(not(target_os = "macos"))]
    let mut command = {
        let executable = resources
            .join("tools")
            .join(format!("{binary}{}", std::env::consts::EXE_SUFFIX));
        if !executable.is_file() {
            return Err(format!("找不到 {name}，请重新安装数学工具箱"));
        }
        Command::new(executable)
    };
    command.spawn().map_err(crate::vault::err)?;
    Ok(())
}

pub fn drawing_settings(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .config_dir()
        .map(|dir| dir.join(DRAW_ID))
        .map_err(crate::vault::err)
}

const DEFAULT_NAME: &str = "数学工具箱";

#[derive(serde::Deserialize, serde::Serialize)]
struct LauncherPreferences {
    name: String,
}

fn preferences_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|path| path.join("launcher-preferences.json"))
        .map_err(crate::vault::err)
}

fn checked_name(input: &str) -> Result<&str, String> {
    let name = input.trim();
    if name.is_empty() {
        return Err("请输入工具箱名称。".into());
    }
    if name.chars().count() > 48 || name.chars().any(char::is_control) {
        return Err("工具箱名称最多 48 个字符，请输入单行文字。".into());
    }
    Ok(name)
}

fn read_name(path: &std::path::Path) -> Result<String, String> {
    match std::fs::read(path) {
        Ok(bytes) => {
            let data: LauncherPreferences =
                serde_json::from_slice(&bytes).map_err(crate::vault::err)?;
            checked_name(&data.name).map(str::to_owned)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(DEFAULT_NAME.into()),
        Err(error) => Err(crate::vault::err(error)),
    }
}

fn write_name(path: &std::path::Path, name: &str) -> Result<String, String> {
    let name = checked_name(name)?.to_owned();
    let data = LauncherPreferences { name };
    let bytes = serde_json::to_vec_pretty(&data).map_err(crate::vault::err)?;
    crate::vault::atomic_write(path, &bytes)?;
    Ok(data.name)
}

fn ensure_launcher(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "launcher" || window.app_handle().config().identifier != LAUNCHER_ID {
        return Err("请在数学工具箱启动器中操作。".into());
    }
    Ok(())
}

pub fn restore_launcher_title(app: &tauri::AppHandle) -> Result<(), String> {
    let name = read_name(&preferences_path(app)?)?;
    if let Some(window) = app.get_webview_window("launcher") {
        window.set_title(&name).map_err(crate::vault::err)?;
    }
    Ok(())
}

#[tauri::command]
pub fn toolbox_get_name(window: tauri::WebviewWindow) -> Result<String, String> {
    ensure_launcher(&window)?;
    read_name(&preferences_path(window.app_handle())?)
}

#[tauri::command]
pub fn toolbox_set_name(window: tauri::WebviewWindow, name: String) -> Result<String, String> {
    ensure_launcher(&window)?;
    let name = write_name(&preferences_path(window.app_handle())?, &name)?;
    window.set_title(&name).map_err(crate::vault::err)?;
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_each_installation_name_in_its_user_config() {
        let root = tempfile::tempdir().unwrap();
        let first = root.path().join("first/launcher-preferences.json");
        let second = root.path().join("second/launcher-preferences.json");
        assert_eq!(read_name(&first).unwrap(), DEFAULT_NAME);
        assert_eq!(
            write_name(&first, "  川 · 数学工作台  ").unwrap(),
            "川 · 数学工作台"
        );
        assert_eq!(read_name(&first).unwrap(), "川 · 数学工作台");
        assert_eq!(read_name(&second).unwrap(), DEFAULT_NAME);
        assert!(write_name(&first, "　").is_err());
        assert_eq!(read_name(&first).unwrap(), "川 · 数学工作台");
    }
}
