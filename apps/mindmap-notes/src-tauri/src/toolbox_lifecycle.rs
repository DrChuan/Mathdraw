//! Shared by all five processes. Tools hold a read lock until they exit.
use std::fs::{self, File, OpenOptions};
use tauri::{AppHandle, Manager};

fn open(app: &AppHandle) -> Result<File, String> {
    let root = app
        .path()
        .config_dir()
        .map_err(|error| error.to_string())?
        .join("lab.chuan.mathtoolbox");
    fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(root.join("tools-in-use.lock"))
        .map_err(|error| error.to_string())
}

pub fn tool_guard(app: &AppHandle) -> Result<File, String> {
    let file = open(app)?;
    file.try_lock_shared()
        .map_err(|_| "数学工具箱正在更新，请稍后再打开工具。")?;
    Ok(file)
}

pub fn install_guard(app: &AppHandle) -> Result<File, String> {
    let file = open(app)?;
    file.try_lock().map_err(|_| {
        "请先保存工作并退出四个子工具，再点击更新。若另一个工具箱窗口正在更新，请等待更新完成。"
    })?;
    Ok(file)
}
