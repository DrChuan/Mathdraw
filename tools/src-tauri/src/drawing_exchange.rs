use std::{fs, io, path::PathBuf, time::Duration};
use tauri::Manager;

use crate::{toolbox, file_io};

const MAX_DRAWING: u64 = 32 * 1024 * 1024;

fn exchange_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(toolbox::drawing_settings(app)?.join("slide-insertion"))
}

struct RequestFiles {
    request: PathBuf,
    response: PathBuf,
}

impl Drop for RequestFiles {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.request);
        let _ = fs::remove_file(&self.response);
    }
}

#[tauri::command]
pub async fn slides_request_drawing(
    window: tauri::WebviewWindow,
) -> Result<serde_json::Value, String> {
    if window.label() != "slides" {
        return Err("请在 MathSlides 中插入画板".into());
    }
    let dir = exchange_dir(window.app_handle())?;
    tauri::async_runtime::spawn_blocking(move || {
        fs::create_dir_all(&dir).map_err(file_io::err)?;
        let lock = fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(dir.join("request.lock"))
            .map_err(file_io::err)?;
        lock.try_lock().map_err(|_| "正在读取另一个画板请求")?;
        let token = uuid::Uuid::new_v4().to_string();
        let files = RequestFiles {
            request: dir.join("request"),
            response: dir.join(&token),
        };
        file_io::atomic_write(&files.request, token.as_bytes())?;
        for _ in 0..60 {
            match fs::metadata(&files.response) {
                Ok(info) if info.len() > MAX_DRAWING => return Err("画板文件过大".into()),
                Ok(_) => {
                    return serde_json::from_slice(&fs::read(&files.response).map_err(file_io::err)?)
                        .map_err(file_io::err)
                }
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(e) => return Err(file_io::err(e)),
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        Err("请先打开 MathDraw 绘图窗口，或使用「导入画板」选择已保存的图稿".into())
    })
    .await
    .map_err(file_io::err)?
}

#[tauri::command]
pub fn drawing_slide_request(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    if window.label() != "drawing" {
        return Ok(None);
    }
    let dir = exchange_dir(window.app_handle())?;
    let request = dir.join("request");
    let token = match fs::read_to_string(request) {
        Ok(token) if uuid::Uuid::parse_str(&token).is_ok_and(|id| id.to_string() == token) => token,
        Ok(_) => return Ok(None),
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(file_io::err(e)),
    };
    Ok((!dir.join(&token).exists()).then_some(token))
}

#[tauri::command]
pub fn drawing_slide_response(
    window: tauri::WebviewWindow,
    token: String,
    drawing: serde_json::Value,
) -> Result<(), String> {
    if window.label() != "drawing"
        || !drawing["objects"].is_array()
        || !uuid::Uuid::parse_str(&token).is_ok_and(|id| id.to_string() == token)
    {
        return Err("画板数据无效".into());
    }
    let dir = exchange_dir(window.app_handle())?;
    if fs::read_to_string(dir.join("request")).ok().as_deref() != Some(&token) {
        return Ok(());
    }
    let bytes = serde_json::to_vec(&drawing).map_err(file_io::err)?;
    if bytes.len() as u64 > MAX_DRAWING {
        return Err("画板文件过大".into());
    }
    let response = dir.join(&token);
    file_io::atomic_write(&response, &bytes)?;
    if fs::read_to_string(dir.join("request")).ok().as_deref() != Some(&token) {
        let _ = fs::remove_file(response);
    }
    Ok(())
}
