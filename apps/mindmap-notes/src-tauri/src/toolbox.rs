use std::process::Command;
use tauri::Manager;

pub const LAUNCHER_ID: &str = "lab.chuan.mathtoolbox";
pub const DRAW_ID: &str = "lab.chuan.mathdraw";
pub const DRAW_TOOL_ID: &str = "lab.chuan.mathtoolbox.mathdraw";
pub const SLIDES_ID: &str = "lab.chuan.mathslides";

#[tauri::command]
pub fn toolbox_launch(window: tauri::WebviewWindow, tool: &str) -> Result<(), String> {
    if window.label() != "launcher" || window.app_handle().config().identifier != LAUNCHER_ID {
        return Err("请从数学工具箱启动工具".into());
    }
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
