use crate::cloud::{CloudList, Session, Version, WriteResult};
use serde::Serialize;
use tauri::Manager;

fn area(window: &tauri::WebviewWindow) -> Result<&'static str, String> {
    match window.label() {
        "drawing" => Ok("draw"),
        "slides" => Ok("slides"),
        _ => Err("此窗口没有云端文稿".into()),
    }
}

fn validate(kind: &str, content: &str) -> Result<(), String> {
    if kind == "draw" {
        crate::drawing::check_json(content)
    } else {
        crate::slides::validate(content)
    }
}

#[tauri::command]
pub async fn cloud_documents(
    window: tauri::WebviewWindow,
    refresh: Option<bool>,
) -> Result<CloudList, String> {
    let kind = area(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let session = Session::open(&app, kind)?;
        if refresh == Some(false) {
            session.cached()
        } else {
            session.list()
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Serialize)]
pub struct Document {
    version: Version,
    content: String,
}

#[tauri::command]
pub async fn cloud_open_document(
    window: tauri::WebviewWindow,
    id: String,
) -> Result<Document, String> {
    let kind = area(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (version, bytes) = Session::open(&app, kind)?.read(&id)?;
        let content = String::from_utf8(bytes).map_err(|_| "云端文稿编码无效")?;
        validate(kind, &content)?;
        Ok(Document { version, content })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn cloud_save_document(
    window: tauri::WebviewWindow,
    title: String,
    content: String,
    base: Option<Version>,
) -> Result<WriteResult, String> {
    let kind = area(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        validate(kind, &content)?;
        let session = Session::open(&app, kind)?;
        session.write(
            base.as_ref().map(|parent| parent.document.as_str()),
            &title,
            base.as_ref(),
            content.into_bytes(),
        )
    })
    .await
    .map_err(|error| error.to_string())?
}
