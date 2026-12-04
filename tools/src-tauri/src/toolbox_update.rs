use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use tauri::{ipc::Channel, Manager, ResourceId, State, Webview};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::{toolbox, toolbox_lifecycle, file_io::err};

#[derive(Default)]
pub struct UpdateState(AtomicBool);

impl UpdateState {
    pub fn busy(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }

    fn begin(&self) -> Result<Busy<'_>, String> {
        self.0
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| Busy(&self.0))
            .map_err(|_| "工具箱正在更新".into())
    }
}

struct Busy<'a>(&'a AtomicBool);

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn ensure_launcher(webview: &Webview) -> Result<(), String> {
    if webview.label() != "launcher"
        || webview.app_handle().config().identifier != toolbox::LAUNCHER_ID
    {
        return Err("请在数学工具箱的启动器中更新".into());
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    rid: ResourceId,
    current_version: String,
    version: String,
    body: Option<String>,
}

fn validate_package(update: &Update) -> Result<(), String> {
    // Tauri authenticates this comment against the downloaded bytes. Check the
    // product here so an older standalone package signed by this key is refused.
    let signature = STANDARD.decode(update.signature.trim()).map_err(err)?;
    let signature = std::str::from_utf8(&signature).map_err(err)?;
    let comment = signature
        .lines()
        .nth(2)
        .and_then(|line| line.strip_prefix("trusted comment: "))
        .ok_or("更新签名缺少安装包名称")?;
    let expected_version = format!("version:{}", update.version);
    let file = comment
        .split('\t')
        .find_map(|field| field.strip_prefix("file:"));
    #[cfg(target_os = "windows")]
    let is_toolbox = file.is_some_and(|file| {
        let prefix = format!("MathToolbox_{}_", update.version);
        file.strip_prefix(&prefix).is_some_and(|suffix| {
            matches!(
                suffix,
                "x64-setup.exe" | "arm64-setup.exe" | "x86-setup.exe"
            )
        })
    });
    #[cfg(not(target_os = "windows"))]
    let is_toolbox = file == Some("MathToolbox.app.tar.gz");
    if !is_toolbox || !comment.split('\t').any(|field| field == expected_version) {
        return Err("更新签名的安装包名称或版本与数学工具箱不匹配".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn toolbox_check_update(
    webview: Webview,
    source: String,
) -> Result<Option<Offer>, String> {
    ensure_launcher(&webview)?;
    let (endpoint, seconds) = match source.as_str() {
        "gitee" => (
            "https://gitee.com/liu_chuanning/mathdraw/raw/master/latest-toolbox.json",
            4,
        ),
        "github" => (
            "https://github.com/DrChuan/Mathdraw/releases/latest/download/latest-toolbox.json",
            8,
        ),
        _ => return Err("更新来源无效".into()),
    };
    let updater = webview
        .updater_builder()
        .endpoints(vec![endpoint.parse().map_err(err)?])
        .map_err(err)?
        .timeout(Duration::from_secs(seconds))
        .build()
        .map_err(err)?;
    let Some(update) = updater.check().await.map_err(err)? else {
        return Ok(None);
    };
    validate_package(&update)?;
    let current_version = update.current_version.clone();
    let version = update.version.clone();
    let body = update.body.clone();
    let rid = webview.resources_table().add(update);
    Ok(Some(Offer {
        rid,
        current_version,
        version,
        body,
    }))
}

#[tauri::command]
pub fn toolbox_dismiss_update(webview: Webview, rid: ResourceId) -> Result<(), String> {
    ensure_launcher(&webview)?;
    webview.resources_table().take::<Update>(rid).map_err(err)?;
    Ok(())
}

#[derive(Clone, Serialize)]
#[serde(tag = "event", rename_all = "camelCase")]
pub enum Progress {
    #[serde(rename_all = "camelCase")]
    Download {
        received: usize,
        total: Option<u64>,
    },
    Install,
}

#[tauri::command]
pub async fn toolbox_install_update(
    webview: Webview,
    state: State<'_, UpdateState>,
    rid: ResourceId,
    progress: Channel<Progress>,
) -> Result<(), String> {
    ensure_launcher(&webview)?;
    let _busy = state.begin()?;
    let app = webview.app_handle();
    // Download only after checking for open tools. The lock stays held through
    // signed download and installation; tools can start again on failure/exit.
    let _install_guard = toolbox_lifecycle::install_guard(app)?;
    let mut update = (*webview.resources_table().get::<Update>(rid).map_err(err)?).clone();
    update.timeout = Some(Duration::from_secs(180));
    let mut received: usize = 0;
    let bytes = update
        .download(
            |chunk, total| {
                received = received.saturating_add(chunk);
                let _ = progress.send(Progress::Download { received, total });
            },
            || {},
        )
        .await
        .map_err(err)?;
    let _ = progress.send(Progress::Install);
    tauri::async_runtime::spawn_blocking(move || update.install(&bytes))
        .await
        .map_err(err)?
        .map_err(err)?;
    // The Windows installer restarts the launcher itself. On macOS install()
    // returns after replacing the full bundle, including its Helpers folder.
    app.restart()
}
