use tauri::{
    webview::NewWindowResponse, App, Context, LogicalSize, Manager, Size, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry,
};

pub fn defer_configured_windows(
    context: &mut Context<Wry>,
) -> Vec<tauri::utils::config::WindowConfig> {
    context
        .config_mut()
        .app
        .windows
        .iter_mut()
        .filter_map(|window| {
            if !window.create {
                return None;
            }
            window.create = false;
            Some(window.clone())
        })
        .collect()
}

pub fn create_configured_windows(
    app: &App<Wry>,
    windows: &[tauri::utils::config::WindowConfig],
) -> tauri::Result<()> {
    for config in windows {
        let handle = app.handle().clone();
        let owner_label = config.label.clone();
        let root = WebviewWindowBuilder::from_config(app, config)?
            .on_new_window(move |url, features| {
                let Some(id) = url.fragment().and_then(|fragment| fragment.strip_prefix("tool-window=")) else {
                    return NewWindowResponse::Deny;
                };
                if url.scheme() != "about" || url.path() != "blank" || !valid_id(id) {
                    return NewWindowResponse::Deny;
                }
                let Some(owner) = handle.get_webview_window(&owner_label) else {
                    return NewWindowResponse::Deny;
                };
                let label = format!("tool-window-{owner_label}-{id}");
                let Ok(window) = WebviewWindowBuilder::new(&handle, label, WebviewUrl::External(url.clone()))
                    .window_features(features)
                    .title("工具窗口")
                    .min_inner_size(320., 160.)
                    .decorations(true)
                    .resizable(true)
                    .disable_drag_drop_handler()
                    .on_navigation(|url| url.scheme() == "about" && url.path() == "blank")
                    .on_document_title_changed(|window, title| { let _ = window.set_title(&title); })
                    .build() else {
                        return NewWindowResponse::Deny;
                    };
                let close_event = format!(
                    "window.dispatchEvent(new CustomEvent('tool-window-close', {{ detail: '{id}' }}))"
                );
                window.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = owner.eval(&close_event);
                    }
                });
                NewWindowResponse::Create { window }
            })
            .build()?;
        let handle = app.handle().clone();
        let prefix = format!("tool-window-{}-", config.label);
        root.on_window_event(move |event| {
            if matches!(event, WindowEvent::Destroyed) {
                for (label, window) in handle.webview_windows() {
                    if label.starts_with(&prefix) {
                        let _ = window.destroy();
                    }
                }
            }
        });
    }
    Ok(())
}

fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|byte| byte.is_ascii_hexdigit())
}

#[tauri::command]
pub fn destroy_tool_window(owner: WebviewWindow, id: String) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("窗口编号无效".into());
    }
    let label = format!("tool-window-{}-{id}", owner.label());
    if let Some(window) = owner.app_handle().get_webview_window(&label) {
        window.destroy().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn focus_tool_window(owner: WebviewWindow, id: String) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("窗口编号无效".into());
    }
    let label = format!("tool-window-{}-{id}", owner.label());
    if let Some(window) = owner.app_handle().get_webview_window(&label) {
        window.set_focus().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn resize_tool_window(
    owner: WebviewWindow,
    id: String,
    width: Option<u32>,
    height: u32,
) -> Result<(), String> {
    if !valid_id(&id)
        || !(160..=1200).contains(&height)
        || width.is_some_and(|value| !(320..=1800).contains(&value))
    {
        return Err("窗口尺寸无效".into());
    }
    let label = format!("tool-window-{}-{id}", owner.label());
    let Some(window) = owner.app_handle().get_webview_window(&label) else {
        return Ok(());
    };
    let width = match width {
        Some(width) => f64::from(width),
        None => {
            let scale = window.scale_factor().map_err(|error| error.to_string())?;
            window
                .inner_size()
                .map_err(|error| error.to_string())?
                .to_logical::<f64>(scale)
                .width
        }
    };
    window
        .set_size(Size::Logical(LogicalSize::new(width, f64::from(height))))
        .map_err(|error| error.to_string())
}
