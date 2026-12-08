use crate::cloud::{Session, Version, WriteResult};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use tauri::Manager;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    id: String,
    parent: Option<String>,
    name: String,
    folder: bool,
    #[serde(default)]
    deleted: bool,
    #[serde(default)]
    thumbnail: String,
}

#[derive(Serialize)]
pub struct Entry {
    #[serde(flatten)]
    node: Node,
    version: Option<Version>,
}

#[derive(Serialize)]
pub struct Tree {
    items: Vec<Entry>,
    warning: Option<String>,
}

fn draw_app(window: &tauri::WebviewWindow) -> Result<tauri::AppHandle, String> {
    if window.label() != "drawing" {
        return Err("请在数学绘图中打开云端目录".into());
    }
    Ok(window.app_handle().clone())
}

fn catalog(
    session: &Session,
    refresh: bool,
) -> Result<(BTreeMap<String, (Node, Version)>, Option<String>), String> {
    let list = if refresh {
        session.list()?
    } else {
        session.cached()?
    };
    let mut nodes = BTreeMap::new();
    for row in list.items.into_iter().filter(|row| row.head) {
        let version = row.version;
        if nodes.contains_key(&version.document) {
            continue;
        }
        let (_, data) = session.read(&version.id)?;
        let node: Node = serde_json::from_slice(&data).map_err(|e| e.to_string())?;
        if node.id != version.document {
            return Err("云端目录记录无效".into());
        }
        nodes.insert(node.id.clone(), (node, version));
    }
    Ok((nodes, list.warning))
}

fn visible(id: &str, nodes: &BTreeMap<String, (Node, Version)>) -> bool {
    let mut id = Some(id);
    let mut seen = HashSet::new();
    while let Some(next) = id {
        if !seen.insert(next) {
            return false;
        }
        let Some((node, _)) = nodes.get(next) else {
            return false;
        };
        if node.deleted {
            return false;
        }
        id = node.parent.as_deref();
    }
    true
}

fn update(
    session: &Session,
    mut node: Node,
    nodes: &BTreeMap<String, (Node, Version)>,
) -> Result<WriteResult, String> {
    node.name = node.name.trim().into();
    if node.name.is_empty()
        || node.name.chars().count() > 100
        || node.name.contains(['/', '\\'])
        || node.name.chars().any(char::is_control)
    {
        return Err("请输入不含斜杠的名称，最长 100 字".into());
    }
    if node.thumbnail.len() > 200_000
        || (!node.thumbnail.is_empty() && !node.thumbnail.starts_with("data:image/png;base64,"))
    {
        return Err("绘图缩略图格式无效".into());
    }
    if let Some(parent) = &node.parent {
        if !visible(parent, nodes) || !nodes.get(parent).is_some_and(|(parent, _)| parent.folder) {
            return Err("目标文件夹不存在".into());
        }
        let mut current = Some(parent.as_str());
        while let Some(id) = current {
            if id == node.id {
                return Err("不能把文件夹移动到自身或子文件夹里".into());
            }
            current = nodes.get(id).and_then(|(entry, _)| entry.parent.as_deref());
        }
    }
    if !node.deleted
        && nodes.values().any(|(item, _)| {
            !item.deleted
                && item.id != node.id
                && item.parent == node.parent
                && item.name == node.name
        })
    {
        return Err("该文件夹已有同名项目".into());
    }
    let old = nodes.get(&node.id).map(|(_, version)| version);
    session.write(
        Some(&node.id),
        &node.name,
        old,
        serde_json::to_vec(&node).map_err(|e| e.to_string())?,
    )
}

#[tauri::command]
pub async fn cloud_draw_tree(window: tauri::WebviewWindow, refresh: bool) -> Result<Tree, String> {
    let app = draw_app(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let tree = Session::open(&app, "draw-tree")?;
        let drawings = Session::open(&app, "draw")?;
        let (nodes, warning) = catalog(&tree, refresh)?;
        let list = if refresh {
            drawings.list()?
        } else {
            drawings.cached()?
        };
        let mut items = Vec::new();
        let mut files = BTreeMap::new();
        for row in list.items.into_iter().filter(|row| row.head) {
            let version = row.version;
            files
                .entry(version.document.clone())
                .or_insert_with(Vec::new)
                .push(version);
        }
        for (id, (node, _)) in &nodes {
            if node.folder && visible(id, &nodes) {
                items.push(Entry {
                    node: node.clone(),
                    version: None,
                });
            }
        }
        for (id, versions) in files {
            let node = match nodes.get(&id) {
                Some((node, _)) if visible(&id, &nodes) => node.clone(),
                Some(_) => continue,
                None => Node {
                    id,
                    parent: None,
                    name: versions[0].title.clone(),
                    folder: false,
                    deleted: false,
                    thumbnail: String::new(),
                },
            };
            let conflict = versions.len() > 1;
            for version in versions {
                let mut node = node.clone();
                if conflict {
                    node.name.push_str(" · 并行版本");
                }
                items.push(Entry {
                    node,
                    version: Some(version),
                });
            }
        }
        items.sort_by(|a, b| (!a.node.folder, &a.node.name).cmp(&(!b.node.folder, &b.node.name)));
        Ok(Tree {
            items,
            warning: warning.or(list.warning),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn cloud_draw_change(
    window: tauri::WebviewWindow,
    id: Option<String>,
    parent: Option<String>,
    name: String,
    deleted: bool,
) -> Result<Option<String>, String> {
    let app = draw_app(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let tree = Session::open(&app, "draw-tree")?;
        let (nodes, _) = catalog(&tree, true)?;
        let node = if let Some(id) = id {
            let (folder, thumbnail) = if let Some((node, _)) = nodes.get(&id) {
                (node.folder, node.thumbnail.clone())
            } else {
                let drawings = Session::open(&app, "draw")?;
                if !drawings
                    .cached()?
                    .items
                    .iter()
                    .any(|row| row.version.document == id)
                {
                    return Err("找不到这个绘图".into());
                }
                (false, String::new())
            };
            Node {
                id,
                parent,
                name,
                folder,
                deleted,
                thumbnail,
            }
        } else {
            Node {
                id: uuid::Uuid::new_v4().simple().to_string(),
                parent,
                name,
                folder: true,
                deleted: false,
                thumbnail: String::new(),
            }
        };
        Ok(update(&tree, node, &nodes)?.warning)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDrawing {
    parent: Option<String>,
    name: String,
    content: String,
    thumbnail: String,
    base: Option<Version>,
}

#[tauri::command]
pub async fn cloud_draw_save(
    window: tauri::WebviewWindow,
    file: SaveDrawing,
) -> Result<WriteResult, String> {
    let app = draw_app(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        crate::drawing::check_json(&file.content)?;
        let tree = Session::open(&app, "draw-tree")?;
        let drawings = Session::open(&app, "draw")?;
        let (nodes, _) = catalog(&tree, true)?;
        let id = file
            .base
            .as_ref()
            .map(|base| base.document.clone())
            .unwrap_or_else(|| uuid::Uuid::new_v4().simple().to_string());
        if file
            .base
            .as_ref()
            .is_some_and(|base| !drawings.accepts(base))
        {
            return Err("此绘图属于另一个账户，请以新文件保存".into());
        }
        let node = Node {
            id: id.clone(),
            parent: file.parent,
            name: file.name.clone(),
            folder: false,
            deleted: false,
            thumbnail: file.thumbnail,
        };
        let metadata = update(&tree, node, &nodes)?;
        let mut result = drawings.write(
            Some(&id),
            &file.name,
            file.base.as_ref(),
            file.content.into_bytes(),
        )?;
        result.warning = result.warning.or(metadata.warning);
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Deserialize)]
pub struct ImportItem {
    path: Vec<String>,
    content: Option<String>,
    #[serde(default)]
    thumbnail: String,
}

fn validate_import(items: &[ImportItem]) -> Result<(), String> {
    if items.is_empty() || items.len() > 1000 {
        return Err("分享目录为空或项目过多".into());
    }
    let mut seen = HashSet::new();
    let mut folders = HashSet::new();
    let mut total = 0usize;
    for item in items {
        if item.path.is_empty()
            || item.path.len() > 40
            || item.path.iter().any(|name| {
                name.is_empty()
                    || name.len() > 200
                    || matches!(name.as_str(), "." | "..")
                    || name
                        .chars()
                        .any(|c| c.is_control() || "/\\:*?\"<>|".contains(c))
            })
        {
            return Err("分享包含无效文件名".into());
        }
        if !seen.insert(&item.path)
            || (item.path.len() > 1 && !folders.contains(&item.path[..item.path.len() - 1]))
        {
            return Err("分享目录层级无效".into());
        }
        if let Some(content) = &item.content {
            total += content.len();
            if total > 240 * 1024 * 1024 {
                return Err("分享目录过大".into());
            }
            crate::drawing::check_json(content)?;
        } else {
            folders.insert(item.path.as_slice());
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn cloud_draw_receive(
    window: tauri::WebviewWindow,
    id: String,
    content: String,
    local: bool,
) -> Result<bool, String> {
    let app = draw_app(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_dialog::DialogExt;
        let items: Vec<ImportItem> = serde_json::from_str(&content).map_err(|e| e.to_string())?;
        validate_import(&items)?;
        if local {
            let Some(destination) = app.dialog().file().blocking_pick_folder() else {
                return Ok(false);
            };
            let root = destination.into_path().map_err(|e| e.to_string())?;
            let dir = root.join(format!(
                "云端分享-{}",
                &crate::cloud::hash(id.as_bytes())[..8]
            ));
            std::fs::create_dir(&dir).map_err(|e| format!("无法创建分享文件夹：{e}"))?;
            let written = (|| {
                for item in items {
                    let path = item
                        .path
                        .iter()
                        .fold(dir.clone(), |path, name| path.join(name));
                    if let Some(content) = item.content {
                        let mut file = path.into_os_string();
                        file.push(".mathdraw.json");
                        crate::file_io::atomic_write(
                            std::path::Path::new(&file),
                            content.as_bytes(),
                        )?;
                    } else {
                        std::fs::create_dir(path).map_err(|e| e.to_string())?;
                    }
                }
                Ok::<(), String>(())
            })();
            if written.is_err() {
                let _ = std::fs::remove_dir_all(&dir);
            }
            written?;
            return Ok(true);
        }

        let tree = Session::open(&app, "draw-tree")?;
        let drawings = Session::open(&app, "draw")?;
        let (mut nodes, _) = catalog(&tree, true)?;
        let current = drawings.list()?;
        let mut ids = BTreeMap::<Vec<String>, String>::new();
        for item in items {
            let parent = ids.get(&item.path[..item.path.len() - 1]).cloned();
            let node_id = crate::cloud::hash(
                serde_json::to_string(&(&id, &item.path))
                    .map_err(|e| e.to_string())?
                    .as_bytes(),
            )[..32]
                .to_owned();
            let original = item.path.last().unwrap();
            let mut name = original.clone();
            let mut suffix = 2;
            while nodes.values().any(|(node, _)| {
                !node.deleted && node.id != node_id && node.parent == parent && node.name == name
            }) {
                name = format!("{original}（{suffix}）");
                suffix += 1;
            }
            let node = Node {
                id: node_id.clone(),
                parent,
                name: name.clone(),
                folder: item.content.is_none(),
                deleted: false,
                thumbnail: item.thumbnail,
            };
            let stored = update(&tree, node.clone(), &nodes)?;
            nodes.insert(node_id.clone(), (node, stored.version));
            if let Some(content) = item.content {
                let old = current
                    .items
                    .iter()
                    .find(|row| row.head && row.version.document == node_id)
                    .map(|row| &row.version);
                drawings.write(Some(&node_id), &name, old, content.into_bytes())?;
            }
            ids.insert(item.path, node_id);
        }
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_shared_paths_that_escape_or_miss_their_parent() {
        for path in [
            vec!["..".into()],
            vec!["missing".into(), "file".into()],
            vec!["a/b".into()],
        ] {
            let item = ImportItem {
                path,
                content: None,
                thumbnail: String::new(),
            };
            assert!(validate_import(&[item]).is_err());
        }
        let folder = ImportItem {
            path: vec!["课程".into()],
            content: None,
            thumbnail: String::new(),
        };
        let child = ImportItem {
            path: vec!["课程".into(), "第1课".into()],
            content: None,
            thumbnail: String::new(),
        };
        assert!(validate_import(&[folder, child]).is_ok());
    }
}
