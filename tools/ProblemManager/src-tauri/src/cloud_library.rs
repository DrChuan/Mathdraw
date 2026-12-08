use crate::{
    cloud::{self, CloudList, ListedVersion, Session, Version},
    images::replace_code,
    library::{atomic_write, error, local_image, marker, Library, Question, Store},
    papers,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::Read,
    path::Path,
};
use tauri::Manager;

const DOCUMENT: &str = "library";
const MAX_IMAGE: u64 = 32 * 1024 * 1024;
const MAX_IMAGES: usize = 170 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
struct Archive<T> {
    schema: u32,
    data: T,
    images: BTreeMap<String, String>,
}

pub(crate) fn image_name(name: &str) -> Option<&str> {
    let leaf = name.strip_prefix("images/cloud/")?;
    let (digest, extension) = leaf.split_once('.')?;
    (digest.len() == 64
        && digest
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
        && matches!(extension, "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp"))
    .then_some(digest)
}

pub fn pack<T: Serialize>(
    root: &Path,
    mut data: T,
    questions: impl FnOnce(&mut T) -> Vec<&mut Question>,
) -> Result<Vec<u8>, String> {
    let mut images = BTreeMap::new();
    let mut mapped = BTreeMap::<String, String>::new();
    let mut total = 0;
    for question in questions(&mut data) {
        for (paths, analysis) in [
            (&mut question.image_paths, false),
            (&mut question.analysis_image_paths, true),
        ] {
            for previous in paths {
                let next = if let Some(next) = mapped.get(previous) {
                    next.clone()
                } else {
                    let source = local_image(root, previous)
                        .ok_or_else(|| format!("缺少引用的配图：{previous}"))?;
                    let extension = source
                        .extension()
                        .and_then(|value| value.to_str())
                        .unwrap_or("png")
                        .to_ascii_lowercase();
                    let mut bytes = Vec::new();
                    fs::File::open(source)
                        .map_err(error)?
                        .take(MAX_IMAGE + 1)
                        .read_to_end(&mut bytes)
                        .map_err(error)?;
                    if bytes.len() as u64 > MAX_IMAGE {
                        return Err("单张同步配图超过 32 MiB".into());
                    }
                    let next = format!("images/cloud/{}.{extension}", cloud::hash(&bytes));
                    if image_name(&next).is_none() {
                        return Err("此配图格式无法同步".into());
                    }
                    if !images.contains_key(&next) {
                        total += bytes.len();
                        if total > MAX_IMAGES {
                            return Err("配图库超过单次同步容量".into());
                        }
                        images.insert(next.clone(), STANDARD.encode(bytes));
                    }
                    mapped.insert(previous.clone(), next.clone());
                    next
                };
                if let Some(width) = question.image_widths.remove(&marker(previous)) {
                    question.image_widths.insert(marker(&next), width);
                }
                if analysis {
                    question.analysis = replace_code(&question.analysis, previous, &next);
                } else {
                    question.stem = replace_code(&question.stem, previous, &next);
                    for option in &mut question.options {
                        *option = replace_code(option, previous, &next);
                    }
                }
                *previous = next;
            }
        }
        question.image_path = question.image_paths.first().cloned().unwrap_or_default();
    }
    serde_json::to_vec(&Archive {
        schema: 1,
        data,
        images,
    })
    .map_err(error)
}

pub fn unpack<T: DeserializeOwned>(
    root: &Path,
    bytes: &[u8],
    questions: impl FnOnce(&T) -> Vec<&Question>,
) -> Result<T, String> {
    let archive: Archive<T> = serde_json::from_slice(bytes).map_err(error)?;
    if archive.schema != 1 {
        return Err("不支持此云端资料版本".into());
    }
    let referenced: HashSet<_> = questions(&archive.data)
        .into_iter()
        .flat_map(Question::images)
        .collect();
    if referenced.len() != archive.images.len()
        || referenced
            .iter()
            .any(|path| !archive.images.contains_key(*path))
    {
        return Err("云端资料的配图索引不完整".into());
    }
    let mut files = Vec::new();
    let mut total = 0;
    for (name, encoded) in archive.images {
        let expected = image_name(&name).ok_or("云端配图路径无效")?;
        if encoded.len() as u64 > MAX_IMAGE * 4 / 3 + 4 {
            return Err("云端配图过大".into());
        }
        let bytes = STANDARD.decode(encoded).map_err(error)?;
        total += bytes.len();
        if bytes.len() as u64 > MAX_IMAGE || total > MAX_IMAGES || cloud::hash(&bytes) != expected {
            return Err("云端配图校验失败".into());
        }
        files.push((name, bytes));
    }
    if !files.is_empty() {
        let directory = root.join("images/cloud");
        fs::create_dir_all(&directory).map_err(error)?;
        if !directory
            .canonicalize()
            .map_err(error)?
            .starts_with(root.canonicalize().map_err(error)?)
        {
            return Err("本机配图目录指向资料目录之外".into());
        }
        for (name, bytes) in files {
            let target = root.join(name);
            if target
                .symlink_metadata()
                .is_ok_and(|meta| meta.file_type().is_symlink())
            {
                return Err("本机配图路径是符号链接".into());
            }
            match fs::read(&target) {
                Ok(existing) if existing == bytes => (),
                Ok(_) => return Err("本机存在同名云端配图，请保留资料并检查文件".into()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    atomic_write(&target, &bytes)?
                }
                Err(cause) => return Err(error(cause)),
            }
        }
    }
    Ok(archive.data)
}

#[derive(Serialize, Deserialize)]
struct Baseline {
    version: Version,
    digest: String,
}

fn load_base(path: &Path) -> Result<Option<Baseline>, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map(Some).map_err(error),
        Err(cause) if cause.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(cause) => Err(error(cause)),
    }
}

fn save_base(
    session: &Session,
    path: &Path,
    version: Version,
    digest: String,
) -> Result<(), String> {
    session.write_base(
        path,
        &serde_json::to_vec(&Baseline { version, digest }).map_err(error)?,
    )
}

fn first_lineage(rows: &[&ListedVersion]) -> HashSet<String> {
    let Some(first) = rows
        .iter()
        .filter(|row| row.version.parents.is_empty())
        .min_by(|a, b| (a.version.time, &a.version.id).cmp(&(b.version.time, &b.version.id)))
    else {
        return HashSet::new();
    };
    let mut children = BTreeMap::<&str, Vec<&str>>::new();
    for row in rows {
        for parent in &row.version.parents {
            children.entry(parent).or_default().push(&row.version.id);
        }
    }
    let mut pending = vec![first.version.id.as_str()];
    let mut lineage = HashSet::new();
    while let Some(id) = pending.pop() {
        if lineage.insert(id.to_owned()) {
            pending.extend(children.get(id).into_iter().flatten().copied());
        }
    }
    lineage
}

fn same_archive(first: &[u8], second: &[u8]) -> Result<bool, String> {
    if first == second {
        return Ok(true);
    }
    let first: serde_json::Value = serde_json::from_slice(first).map_err(error)?;
    let second: serde_json::Value = serde_json::from_slice(second).map_err(error)?;
    Ok(first == second)
}

fn keep_before_join(session: &Session, digest: &str, bytes: &[u8]) -> Result<(), String> {
    let path = session.state_path(&format!("before-cloud-join-{digest}"));
    if !path.exists() {
        session.write_base(&path, bytes)?;
    }
    Ok(())
}

fn sync(
    session: &Session,
    root: &Path,
    title: &str,
    id: Option<String>,
    local: Vec<u8>,
    empty: bool,
    apply: impl FnOnce(&[u8]) -> Result<Vec<u8>, String>,
) -> Result<String, String> {
    let path = session.state_path(&cloud::hash(root.to_string_lossy().as_bytes()));
    let base = load_base(&path)?;
    let local_hash = cloud::hash(&local);
    let list = session.list()?;
    let rows: Vec<_> = list
        .items
        .iter()
        .filter(|row| row.version.document == DOCUMENT)
        .collect();
    let heads: Vec<_> = rows.iter().copied().filter(|row| row.head).collect();
    let unchanged = if let Some(base) = &base {
        if base.digest == local_hash {
            true
        } else if let Ok((_, previous)) = session.read(&base.version.id) {
            same_archive(&previous, &local)?
        } else {
            false
        }
    } else {
        false
    };
    if let Some(id) = id {
        if let Some(warning) = list.warning {
            return Err(warning);
        }
        let (remote, bytes) = session.read(&id)?;
        if remote.document != DOCUMENT {
            return Err("此版本不属于资料库".into());
        }
        let mut parents: Vec<_> = heads.iter().map(|row| row.version.clone()).collect();
        if !empty
            && local_hash != remote.digest
            && !unchanged
            && !parents.iter().any(|version| version.digest == local_hash)
        {
            let saved = session.write(
                Some(DOCUMENT),
                title,
                base.as_ref().map(|base| &base.version),
                local,
            )?;
            if let Some(warning) = saved.warning {
                return Err(format!("已在本机排队保存当前版本，原资料未替换。{warning}"));
            }
            if !parents.iter().any(|parent| parent.id == saved.version.id) {
                parents.push(saved.version);
            }
        }
        let digest = if local_hash != remote.digest {
            cloud::hash(&apply(&bytes)?)
        } else {
            local_hash
        };
        let (selected, warning) = if parents.len() == 1 && parents[0].id == remote.id {
            (remote, None)
        } else {
            let result = session.publish(DOCUMENT, title, parents.iter().collect(), bytes)?;
            (result.version, result.warning)
        };
        save_base(session, &path, selected, digest)?;
        return Ok(warning.map_or_else(
            || "已采用所选云端版本，其他版本保留在历史中".into(),
            |warning| format!("已载入本机，所选版本待同步。{warning}"),
        ));
    }

    if base.is_none() {
        if let Some(warning) = &list.warning {
            return Err(warning.clone());
        }
        if empty && heads.is_empty() {
            return Ok("本机和云端都没有可同步的资料".into());
        }
    }
    if list.warning.is_none() && !heads.is_empty() {
        let lineage = first_lineage(&rows);
        let primary: Vec<_> = heads
            .iter()
            .copied()
            .filter(|row| lineage.contains(&row.version.id))
            .collect();
        let separate_initial_uploads = heads.len() > primary.len();
        let matching_primary_heads = primary.len() > 1
            && primary
                .iter()
                .all(|row| row.version.digest == primary[0].version.digest);
        if let Some(target) = primary
            .first()
            .filter(|_| primary.len() == 1 || matching_primary_heads)
        {
            let consolidate = separate_initial_uploads || matching_primary_heads;
            if base.is_none() || consolidate {
                let target = &target.version;
                let (_, cloud_bytes) = session.read(&target.id)?;
                let same = same_archive(&cloud_bytes, &local)?;
                let primary_device = base
                    .as_ref()
                    .is_some_and(|base| lineage.contains(&base.version.id));
                if !same
                    && primary_device
                    && !unchanged
                    && base
                        .as_ref()
                        .is_some_and(|base| base.version.id != target.id)
                {
                    return Ok("本机和首个云端资料库都有新改动，请打开要采用的版本。".into());
                }
                let (chosen, digest) = if !same && primary_device && !unchanged {
                    (local, local_hash)
                } else if same {
                    (cloud_bytes, local_hash)
                } else {
                    if !empty {
                        keep_before_join(session, &local_hash, &local)?;
                    }
                    let applied = apply(&cloud_bytes)?;
                    (cloud_bytes, cloud::hash(&applied))
                };
                let (version, warning) = if consolidate {
                    let outcome = session.publish(
                        DOCUMENT,
                        title,
                        heads.iter().map(|row| &row.version).collect(),
                        chosen,
                    )?;
                    (outcome.version, outcome.warning)
                } else {
                    (target.clone(), None)
                };
                save_base(session, &path, version, digest)?;
                return Ok(warning.map_or_else(
                    || "已下载云端资料库并建立同步".into(),
                    |warning| format!("已载入本机，所选版本待同步。{warning}"),
                ));
            }
        }
        if base.is_none() {
            return Ok("首个云端资料库有并行版本，请打开要采用的版本。".into());
        }
    }
    if list.warning.is_none() {
        if heads.len() > 1 {
            if !unchanged && !heads.iter().any(|row| row.version.digest == local_hash) {
                let saved = session.write(
                    Some(DOCUMENT),
                    title,
                    base.as_ref().map(|base| &base.version),
                    local,
                )?;
                save_base(session, &path, saved.version, local_hash)?;
                if let Some(warning) = saved.warning {
                    return Ok(format!("本机版本已排队。{warning}"));
                }
            }
            return Ok("本机与云端有并行版本，请从列表打开要采用的版本。".into());
        }
        if let Some(remote) = heads.first().map(|row| &row.version) {
            if remote.digest == local_hash
                || (unchanged
                    && base
                        .as_ref()
                        .is_some_and(|base| base.version.id == remote.id))
            {
                save_base(session, &path, remote.clone(), local_hash)?;
                return Ok("本机与云端已同步".into());
            }
            if base
                .as_ref()
                .is_some_and(|base| base.version.id != remote.id)
                && unchanged
            {
                let (_, bytes) = session.read(&remote.id)?;
                let applied = apply(&bytes)?;
                save_base(session, &path, remote.clone(), cloud::hash(&applied))?;
                return Ok("已下载云端更新".into());
            }
            if base
                .as_ref()
                .is_none_or(|base| base.version.id != remote.id)
            {
                let saved = session.write(
                    Some(DOCUMENT),
                    title,
                    base.as_ref().map(|base| &base.version),
                    local,
                )?;
                save_base(session, &path, saved.version, local_hash)?;
                if let Some(warning) = saved.warning {
                    return Ok(format!("本机版本已排队。{warning}"));
                }
                return Ok("本机与云端内容不同，两份均已保留，请打开要采用的版本。".into());
            }
        }
    } else if unchanged {
        return Ok(list.warning.unwrap_or_default());
    }
    let saved = session.write(
        Some(DOCUMENT),
        title,
        base.as_ref().map(|base| &base.version),
        local,
    )?;
    save_base(session, &path, saved.version, local_hash)?;
    Ok(saved.warning.map_or_else(
        || "已同步到云端".into(),
        |warning| format!("已保存在本机，待上传。{warning}"),
    ))
}

fn window_area(window: &tauri::WebviewWindow) -> Result<&'static str, String> {
    if window.label() != "main" {
        return Err("此窗口没有资料库".into());
    }
    Ok(
        if window.app_handle().config().identifier == "lab.chuan.mathtoolbox.papermanager" {
            "papers"
        } else {
            "problems"
        },
    )
}

#[tauri::command]
pub fn cloud_library_stamp(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    let area = window_area(&window)?;
    let app = window.app_handle();
    let store = app.state::<Store>();
    let path = if area == "papers" {
        store.root.join("papers/catalog.json")
    } else {
        store.root.join("questions.json")
    };
    let stamp = |path: &Path| -> Result<String, String> {
        match fs::metadata(path) {
            Ok(metadata) => Ok(format!(
                "{:?}:{}",
                metadata.modified().map_err(error)?,
                metadata.len()
            )),
            Err(cause) if cause.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
            Err(cause) => Err(error(cause)),
        }
    };
    let local = stamp(&path)?;
    let seed = if area == "papers" {
        stamp(&store.source.join("papers/catalog.json"))?
    } else {
        String::new()
    };
    if local.is_empty() && seed.is_empty() {
        Ok(None)
    } else {
        Ok(Some(format!("{local}/{seed}")))
    }
}

#[derive(Serialize)]
pub struct LibraryProbe {
    signature: String,
    changed: bool,
    pending: bool,
}

#[tauri::command]
pub async fn cloud_library_probe(window: tauri::WebviewWindow) -> Result<LibraryProbe, String> {
    let area = window_area(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let store = app.state::<Store>();
        let session = Session::open(&app, area)?;
        let root = if area == "papers" {
            store.root.join("papers")
        } else {
            store.root.clone()
        };
        let base = load_base(&session.state_path(&cloud::hash(root.to_string_lossy().as_bytes())))?;
        let (signature, new, pending) = session.version_probe()?;
        let changed = new
            || session
                .cached()?
                .items
                .iter()
                .filter(|row| row.head && row.version.document == DOCUMENT)
                .any(|row| {
                    base.as_ref()
                        .is_none_or(|base| base.version.id != row.version.id)
                });
        Ok(LibraryProbe {
            signature,
            changed,
            pending,
        })
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub async fn cloud_library_versions(
    window: tauri::WebviewWindow,
    refresh: Option<bool>,
) -> Result<CloudList, String> {
    let area = window_area(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let session = Session::open(&app, area)?;
        if refresh == Some(false) {
            session.cached()
        } else {
            session.list()
        }
    })
    .await
    .map_err(error)?
}

fn pack_library(root: &Path, mut library: Library) -> Result<Vec<u8>, String> {
    library.vmware_profile = serde_json::Value::Null;
    pack(root, library, |library| {
        library.questions.iter_mut().collect()
    })
}

#[tauri::command]
pub async fn cloud_sync_library(
    window: tauri::WebviewWindow,
    version: Option<String>,
) -> Result<String, String> {
    let area = window_area(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let store = app.state::<Store>();
        let session = Session::open(&app, area)?;
        if area == "papers" {
            let root = store.root.join("papers");
            let (local, expected, empty) = {
                let _lock = store.lock_file(".papers.lock")?;
                let empty = !root.join("catalog.json").is_file()
                    && !store.source.join("papers/catalog.json").is_file();
                let local = papers::pack_cloud_catalog(&store)?;
                let expected = cloud::hash(&local);
                (local, expected, empty)
            };
            sync(
                &session,
                &root,
                "套卷资料和做题记录",
                version,
                local,
                empty,
                |bytes| {
                    let _lock = store.lock_file(".papers.lock")?;
                    if cloud::hash(&papers::pack_cloud_catalog(&store)?) != expected {
                        return Err("试卷资料在同步期间发生修改，请重新同步".into());
                    }
                    papers::apply_cloud_catalog(&store, bytes)
                },
            )
        } else {
            let (current, local, empty) = {
                let _lock = store.lock()?;
                let current = store.snapshot()?;
                let empty = fs::read_to_string(store.root.join(".cloud-sample"))
                    .is_ok_and(|revision| revision == current.revision);
                let local = pack_library(&store.root, current.library.clone())?;
                (current, local, empty)
            };
            sync(
                &session,
                &store.root,
                "数学题库",
                version,
                local,
                empty,
                |bytes| {
                    let _lock = store.lock()?;
                    if store.snapshot()?.revision != current.revision {
                        return Err("题库在同步期间发生修改，请重新同步".into());
                    }
                    let mut next: Library = unpack(&store.root, bytes, |library: &Library| {
                        library.questions.iter().collect()
                    })?;
                    next.vmware_profile = current.library.vmware_profile;
                    next.normalize();
                    next.clean_knowledge_tags();
                    let packed = pack_library(&store.root, next.clone())?;
                    atomic_write(
                        &store.root.join("questions.json"),
                        &serde_json::to_vec_pretty(&next).map_err(error)?,
                    )?;
                    Ok(packed)
                },
            )
        }
    })
    .await
    .map_err(error)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_upload_wins_over_a_new_devices_independent_history() {
        let revision = |id: &str, time, parents: Vec<&str>, head| ListedVersion {
            version: Version {
                profile: String::new(),
                document: DOCUMENT.into(),
                id: id.into(),
                parents: parents.into_iter().map(str::to_owned).collect(),
                title: String::new(),
                time,
                digest: String::new(),
            },
            head,
            pending: false,
        };
        let first = revision("first", 1, vec![], false);
        let first_latest = revision("first-latest", 3, vec!["first"], true);
        let second = revision("second", 2, vec![], false);
        let second_latest = revision("second-latest", 4, vec!["second"], true);
        let rows = [&second_latest, &first_latest, &second, &first];
        assert_eq!(
            first_lineage(&rows),
            HashSet::from(["first".into(), "first-latest".into()])
        );

        let merged = revision("merged", 5, vec!["first-latest", "second-latest"], true);
        let rows = [&merged, &second_latest, &first_latest, &second, &first];
        assert!(first_lineage(&rows).contains("merged"));
        assert!(!first_lineage(&rows).contains("second-latest"));
    }

    #[test]
    fn legacy_snapshot_field_order_does_not_count_as_a_local_change() {
        assert!(same_archive(
            br#"{"questions":{"1":{"note":"a"},"2":{"note":"b"}}}"#,
            br#"{"questions":{"2":{"note":"b"},"1":{"note":"a"}}}"#
        )
        .unwrap());
        assert!(!same_archive(
            br#"{"questions":{"1":{"note":"a"}}}"#,
            br#"{"questions":{"1":{"note":"b"}}}"#
        )
        .unwrap());
    }

    #[test]
    fn transfers_referenced_images_without_carrying_local_paths() {
        let source = tempfile::tempdir().unwrap();
        let target = tempfile::tempdir().unwrap();
        let mut library = Library::parse(include_bytes!("../../src/sample.json")).unwrap();
        let question = &mut library.questions[0];
        let original = "images/example.png";
        let contents = b"test image bytes";
        atomic_write(&source.path().join(original), contents).unwrap();
        question.image_paths = vec![original.into()];
        question.analysis_image_paths.clear();
        question.image_path = original.into();
        question.image_widths.insert(marker(original), 62);
        let payload = pack_library(source.path(), library).unwrap();
        assert!(!String::from_utf8_lossy(&payload).contains(original));
        let restored: Library = unpack(target.path(), &payload, |library: &Library| {
            library.questions.iter().collect()
        })
        .unwrap();
        let path = &restored.questions[0].image_path;
        assert_eq!(fs::read(target.path().join(path)).unwrap(), contents);
        assert_eq!(restored.questions[0].image_widths[&marker(path)], 62);
        assert!(image_name("images/cloud/../../other.png").is_none());
        assert_eq!(pack_library(target.path(), restored).unwrap(), payload);
    }
}
