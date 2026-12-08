use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs::{self, File, OpenOptions},
    io::Write,
    path::{Component, Path, PathBuf},
    sync::{LazyLock, Mutex},
};
use tauri::{Manager, State};

pub type Result<T> = std::result::Result<T, String>;

pub fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub fn id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

pub fn today() -> String {
    chrono::Local::now().date_naive().to_string()
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Question {
    pub id: String,
    pub question_type: String,
    pub difficulty: f64,
    pub source: String,
    pub created_at: String,
    pub image_path: String,
    pub image_paths: Vec<String>,
    pub analysis_image_paths: Vec<String>,
    pub image_widths: BTreeMap<String, u32>,
    pub stem: String,
    pub options: Vec<String>,
    pub answer: String,
    pub analysis: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub analysis_incomplete: bool,
    pub note: String,
    pub knowledge_tags: Vec<String>,
    pub method_tags: Vec<String>,
    pub learning_tags: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub book_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chapter_id: Option<String>,
    #[serde(flatten)]
    pub(crate) extra: BTreeMap<String, Value>,
}

impl Question {
    pub fn images(&self) -> impl Iterator<Item = &String> {
        self.image_paths.iter().chain(&self.analysis_image_paths)
    }

    fn normalize(&mut self) {
        if self.id.is_empty() {
            self.id = id();
        }
        if self.question_type.is_empty() {
            self.question_type = "单选题".into();
        }
        self.difficulty = (self.difficulty * 2.0).round_ties_even().clamp(1.0, 10.0) / 2.0;
        if self.created_at.is_empty() {
            self.created_at = today();
        }
        self.options.resize(6, String::new());
        if self.image_paths.is_empty() && !self.image_path.is_empty() {
            self.image_paths.push(self.image_path.clone());
        }
        self.image_path = self.image_paths.first().cloned().unwrap_or_default();
        for width in self.image_widths.values_mut() {
            *width = (*width).clamp(10, 100);
        }
    }
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Basket {
    pub id: String,
    pub name: String,
    pub question_ids: Vec<String>,
    #[serde(flatten)]
    pub(crate) extra: BTreeMap<String, Value>,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Chapter {
    pub id: String,
    pub title: String,
    pub parent_id: Option<String>,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Book {
    pub id: String,
    pub title: String,
    pub chapters: Vec<Chapter>,
    pub baskets: Vec<Basket>,
    pub active_basket_id: String,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Library {
    pub questions: Vec<Question>,
    pub baskets: Vec<Basket>,
    pub active_basket_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub local_knowledge_paths: Option<Vec<String>>,
    pub method_tag_library: Vec<String>,
    pub learning_tag_library: Vec<String>,
    pub vmware_profile: Value,
    pub books: Vec<Book>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

static DEFAULT_KNOWLEDGE_PATHS: LazyLock<Vec<String>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../src/default-knowledge.json"))
        .expect("有效的内置知识点树")
});

pub fn default_knowledge_paths() -> &'static [String] {
    &DEFAULT_KNOWLEDGE_PATHS
}

impl Library {
    pub fn parse(bytes: &[u8]) -> Result<Self> {
        Self::parse_with_knowledge_cleanup(bytes).map(|(library, _)| library)
    }

    fn parse_with_knowledge_cleanup(bytes: &[u8]) -> Result<(Self, bool)> {
        let mut value: Value = serde_json::from_slice(bytes).map_err(error)?;
        if value.is_array() {
            value = serde_json::json!({"questions":value});
        }
        let object = value.as_object_mut().ok_or("题库格式无效")?;
        let had_legacy_tree = object.remove("knowledge_paths").is_some();
        if !object.contains_key("method_tag_library") {
            let catalog: Value =
                serde_json::from_str(include_str!("../../src/catalog.json")).map_err(error)?;
            object.insert("method_tag_library".into(), catalog["methods"].clone());
        }
        // Older files accepted string difficulties and widths.
        if let Some(rows) = object.get_mut("questions").and_then(Value::as_array_mut) {
            for row in rows {
                let Some(fields) = row.as_object_mut() else {
                    continue;
                };
                let difficulty = fields
                    .get("difficulty")
                    .and_then(|v| {
                        v.as_f64()
                            .or_else(|| v.as_str()?.parse::<f64>().ok())
                            .filter(|n| n.is_finite())
                    })
                    .unwrap_or(3.0);
                fields.insert("difficulty".into(), Value::from(difficulty));
                if fields.get("created_at").is_some_and(Value::is_null) {
                    fields.remove("created_at");
                }
                if fields.get("id").is_some_and(Value::is_null) {
                    fields.remove("id");
                }
                if let Some(widths) = fields
                    .get_mut("image_widths")
                    .and_then(Value::as_object_mut)
                {
                    for width in widths.values_mut() {
                        let n = width
                            .as_i64()
                            .or_else(|| width.as_str()?.parse().ok())
                            .unwrap_or(68);
                        *width = Value::from(n.clamp(10, 100));
                    }
                }
            }
        }
        let mut library: Self = serde_json::from_value(value).map_err(error)?;
        library.normalize();
        let removed_tags = library.clean_knowledge_tags();
        Ok((library, had_legacy_tree || removed_tags))
    }

    pub(crate) fn clean_knowledge_tags(&mut self) -> bool {
        let paths = self.local_knowledge_paths.as_deref().unwrap_or(default_knowledge_paths());
        let allowed: HashSet<&str> = paths.iter().map(String::as_str).collect();
        let mut changed = false;
        for question in &mut self.questions {
            let count = question.knowledge_tags.len();
            question.knowledge_tags.retain(|tag| allowed.contains(tag.as_str()));
            changed |= question.knowledge_tags.len() != count;
        }
        changed
    }

    pub fn normalize(&mut self) {
        let mut book_ids = HashSet::new();
        self.books
            .retain(|book| !book.id.is_empty() && book_ids.insert(book.id.clone()));
        for book in &mut self.books {
            book.title = book.title.trim().to_string();
            if book.title.is_empty() {
                book.title = "未命名书籍".into();
            }
            let mut chapters = HashSet::new();
            book.chapters
                .retain(|chapter| !chapter.id.is_empty() && chapters.insert(chapter.id.clone()));
            let parents: HashMap<_, _> = book
                .chapters
                .iter()
                .map(|chapter| (chapter.id.clone(), chapter.parent_id.clone()))
                .collect();
            for chapter in &mut book.chapters {
                chapter.title = chapter.title.trim().to_string();
                if chapter.title.is_empty() {
                    chapter.title = "未命名目录".into();
                }
                let mut visited = HashSet::from([&chapter.id]);
                let mut parent = chapter.parent_id.as_ref();
                while let Some(id) = parent {
                    if !visited.insert(id) || !parents.contains_key(id) {
                        chapter.parent_id = None;
                        break;
                    }
                    parent = parents[id].as_ref();
                }
            }
        }
        for question in &mut self.questions {
            question.normalize();
            let book = self
                .books
                .iter()
                .find(|book| Some(&book.id) == question.book_id.as_ref());
            if book.is_none() {
                question.book_id = None;
            }
            if !book.is_some_and(|book| {
                book.chapters
                    .iter()
                    .any(|chapter| Some(&chapter.id) == question.chapter_id.as_ref())
            }) {
                question.chapter_id = None;
            }
        }
        unique(&mut self.method_tag_library);
        for tag in &mut self.learning_tag_library {
            *tag = tag.trim().to_string();
        }
        unique(&mut self.learning_tag_library);
        if self.baskets.is_empty() {
            self.baskets.push(Basket {
                id: id(),
                name: "默认试题篮".into(),
                question_ids: self
                    .extra
                    .remove("basket_question_ids")
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default(),
                ..Default::default()
            });
        }
        let mut question_ids = HashMap::<_, HashSet<_>>::new();
        for question in &self.questions {
            question_ids
                .entry(question.book_id.as_deref())
                .or_default()
                .insert(&question.id);
        }
        let empty = HashSet::new();
        normalize_baskets(
            &mut self.baskets,
            &mut self.active_basket_id,
            question_ids.get(&None).unwrap_or(&empty),
        );
        for book in &mut self.books {
            normalize_baskets(
                &mut book.baskets,
                &mut book.active_basket_id,
                question_ids.get(&Some(book.id.as_str())).unwrap_or(&empty),
            );
        }
        if self.vmware_profile.is_null() {
            self.vmware_profile = serde_json::json!({});
        }
    }
}

fn normalize_baskets(
    baskets: &mut Vec<Basket>,
    active_id: &mut String,
    question_ids: &HashSet<&String>,
) {
    if baskets.is_empty() {
        baskets.push(Basket {
            id: id(),
            name: "默认试题篮".into(),
            ..Default::default()
        });
    }
    let mut basket_ids = HashSet::new();
    let mut names = HashSet::new();
    for (index, basket) in baskets.iter_mut().enumerate() {
        if basket.id.is_empty() || basket_ids.contains(&basket.id) {
            basket.id = id();
        }
        basket_ids.insert(basket.id.clone());
        basket.name = basket.name.trim().to_string();
        if basket.name.is_empty() {
            basket.name = "未命名试题篮".into();
        }
        if names.contains(&basket.name) {
            basket.name = format!("{}（{}）", basket.name, index + 1);
        }
        names.insert(basket.name.clone());
        basket.question_ids.retain(|id| question_ids.contains(id));
        unique(&mut basket.question_ids);
    }
    if !basket_ids.contains(active_id) {
        active_id.clone_from(&baskets[0].id);
    }
}

pub fn unique(items: &mut Vec<String>) {
    let mut seen = HashSet::new();
    items.retain(|v| !v.is_empty() && seen.insert(v.clone()));
}

pub fn basename(path: &str) -> &str {
    path.rsplit(['/', '\\']).next().unwrap_or(path)
}

pub fn image_key(path: &str) -> String {
    format!("{:x}", Sha256::digest(basename(path).as_bytes()))[..12].to_string()
}

pub fn marker(path: &str) -> String {
    format!("[[image:{}]]", image_key(path))
}

pub fn local_image(root: &Path, path: &str) -> Option<PathBuf> {
    let relative = Path::new(path);
    if relative
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        return None;
    }
    let root = root.canonicalize().ok()?;
    let target = root.join(relative).canonicalize().ok()?;
    (target.starts_with(&root) && target.is_file()).then_some(target)
}

pub fn atomic_write(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path.parent().ok_or("无效的保存路径")?;
    fs::create_dir_all(parent).map_err(error)?;
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(error)?;
    file.write_all(bytes).map_err(error)?;
    file.as_file().sync_all().map_err(error)?;
    file.persist(path).map_err(error)?;
    Ok(())
}

pub struct Store {
    pub root: PathBuf,
    pub source: PathBuf,
    cached: Mutex<Option<Snapshot>>,
}

#[derive(Clone, Serialize)]
pub struct Snapshot {
    pub revision: String,
    pub library: Library,
    pub image_keys: BTreeMap<String, String>,
    pub location: String,
}

fn image_keys(library: &Library) -> BTreeMap<String, String> {
    library
        .questions
        .iter()
        .flat_map(Question::images)
        .map(|path| (path.clone(), image_key(path)))
        .collect()
}

impl Store {
    pub fn open(app: &tauri::AppHandle) -> Result<Self> {
        let source = std::env::var_os("PM_PREVIEW_SOURCE")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                let local = Path::new(env!("CARGO_MANIFEST_DIR")).join("../data");
                if local.is_dir() {
                    return local;
                }
                Path::new(env!("CARGO_MANIFEST_DIR")).ancestors()
                    .map(|directory| directory.join("problem-manager/data"))
                    .find(|directory| directory.is_dir())
                    .unwrap_or(local)
            });
        let root = match std::env::var_os("PM_PREVIEW_DATA") {
            Some(path) => PathBuf::from(path),
            None => app
                .path()
                .local_data_dir()
                .map_err(error)?
                .join("lab.chuan.problemmanager.preview"),
        };
        Self::open_paths(root, &source)
    }

    pub fn open_paths(root: PathBuf, source: &Path) -> Result<Self> {
        fs::create_dir_all(&root).map_err(error)?;
        let root = root.canonicalize().map_err(error)?;
        if let Ok(source) = source.canonicalize() {
            if root == source || source.starts_with(&root) {
                return Err("新版题库目录必须与原题库分开".into());
            }
        }
        let store = Self {
            root,
            source: source.to_path_buf(),
            cached: Mutex::new(None),
        };
        let file = store.root.join("questions.json");
        if !file.is_file() {
            let _lock = store.lock()?;
            if !file.is_file() {
                initialize(&store.root, source, &file)?;
            }
        }
        store.persist_knowledge_cleanup(&file)?;
        store.snapshot()?;
        Ok(store)
    }

    fn persist_knowledge_cleanup(&self, file: &Path) -> Result<()> {
        let (_, changed) = Library::parse_with_knowledge_cleanup(&fs::read(file).map_err(error)?)?;
        if changed {
            let _lock = self.lock()?;
            let (library, changed) = Library::parse_with_knowledge_cleanup(&fs::read(file).map_err(error)?)?;
            if changed {
                atomic_write(file, &serde_json::to_vec_pretty(&library).map_err(error)?)?;
            }
        }
        Ok(())
    }

    pub fn lock_file(&self, name: &str) -> Result<File> {
        let file = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.root.join(name))
            .map_err(error)?;
        file.try_lock()
            .map_err(|_| "数据正由另一个进程保存，请稍后重试。若旧版题库仍在运行，请先关闭它。")?;
        Ok(file)
    }

    pub fn lock(&self) -> Result<File> {
        self.lock_file(".lock")
    }

    pub fn snapshot(&self) -> Result<Snapshot> {
        let mut cached = self.cached.lock().map_err(error)?;
        let bytes = fs::read(self.root.join("questions.json")).map_err(error)?;
        let revision = format!("{:x}", Sha256::digest(&bytes));
        if let Some(snapshot) = cached
            .as_ref()
            .filter(|snapshot| snapshot.revision == revision)
        {
            return Ok(snapshot.clone());
        }
        let mut library = Library::parse(&bytes)?;
        let blanks = regex::Regex::new(r"\\+underline\{(?:\\+quad\s*)+\}|\\+blank\b|_{3,}|＿{2,}")
            .map_err(error)?;
        for q in &mut library.questions {
            if q.question_type == "填空题" {
                q.stem = blanks.replace_all(&q.stem, "@").into_owned();
            }
        }
        let snapshot = Snapshot {
            revision,
            image_keys: image_keys(&library),
            library,
            location: self.root.display().to_string(),
        };
        *cached = Some(snapshot.clone());
        Ok(snapshot)
    }

    pub fn commit(
        &self,
        revision: &str,
        mut library: Library,
        files: HashMap<String, String>,
    ) -> Result<Snapshot> {
        let _lock = self.lock()?;
        let snapshot = self.snapshot()?;
        if snapshot.revision != revision {
            return Err("题库已有更新，请重新载入后再保存".into());
        }
        library.normalize();
        library.clean_knowledge_tags();
        let retained: HashSet<_> = library
            .questions
            .iter()
            .flat_map(Question::images)
            .cloned()
            .collect();
        let previous: HashSet<_> = snapshot
            .library
            .questions
            .iter()
            .flat_map(Question::images)
            .cloned()
            .collect();
        let mut created = Vec::new();
        let result = (|| {
            for (name, data) in files {
                if !retained.contains(&name) {
                    continue;
                }
                let filename = name.strip_prefix("images/").ok_or("配图路径无效")?;
                if !filename.ends_with(".png")
                    || !filename
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
                {
                    return Err("配图文件名无效".into());
                }
                let payload = data
                    .strip_prefix("data:image/png;base64,")
                    .ok_or("配图格式无效")?;
                if payload.len() > 24 * 1024 * 1024 {
                    return Err("配图过大".into());
                }
                let bytes = STANDARD.decode(payload).map_err(error)?;
                if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
                    return Err("配图格式无效".into());
                }
                let target = self.root.join(name);
                if target.exists() {
                    return Err("配图名称冲突".into());
                }
                atomic_write(&target, &bytes)?;
                created.push(target);
            }
            atomic_write(
                &self.root.join("questions.json"),
                &serde_json::to_vec_pretty(&library).map_err(error)?,
            )
        })();
        if let Err(e) = result {
            for path in created {
                let _ = fs::remove_file(path);
            }
            return Err(e);
        }
        for path in previous
            .difference(&retained)
            .filter(|p| p.starts_with("images/"))
        {
            if let Some(target) = local_image(&self.root, path) {
                if target.parent() == Some(self.root.join("images").as_path()) {
                    let _ = fs::remove_file(target);
                }
            }
        }
        self.snapshot()
    }
}

fn initialize(root: &Path, source: &Path, file: &Path) -> Result<()> {
    if !source.join("questions.json").is_file() {
        let library = Library::parse(include_bytes!("../../src/sample.json"))?;
        let bytes = serde_json::to_vec_pretty(&library).map_err(error)?;
        atomic_write(&root.join(".cloud-sample"), format!("{:x}", Sha256::digest(&bytes)).as_bytes())?;
        return atomic_write(file, &bytes);
    }
    let source = source.canonicalize().map_err(error)?;
    let original = fs::read(source.join("questions.json")).map_err(error)?;
    let mut library = Library::parse(&original)?;
    let mut remapped = false;
    for q in &mut library.questions {
        for path in q.image_paths.iter_mut().chain(&mut q.analysis_image_paths) {
            let raw_path = Path::new(path);
            if !raw_path.is_absolute() {
                if let Some(input) = local_image(&source, path) {
                    atomic_write(&root.join(&*path), &fs::read(input).map_err(error)?)?;
                }
                continue;
            }
            if !raw_path.is_file() {
                continue;
            }
            let output = format!("images/legacy-{}/{}", image_key(path), basename(path));
            atomic_write(&root.join(&output), &fs::read(raw_path).map_err(error)?)?;
            *path = output;
            remapped = true;
        }
        q.image_path = q.image_paths.first().cloned().unwrap_or_default();
    }
    let bytes = if remapped {
        serde_json::to_vec_pretty(&library).map_err(error)?
    } else {
        original
    };
    atomic_write(file, &bytes)
}

#[tauri::command]
pub fn load_library(store: State<'_, Store>) -> Result<Snapshot> {
    store.snapshot()
}

#[tauri::command]
pub fn save_library(
    store: State<'_, Store>,
    revision: String,
    library: Library,
    images: HashMap<String, String>,
) -> Result<Snapshot> {
    store.commit(&revision, library, images)
}

pub fn image_data(path: &Path) -> Result<String> {
    let bytes = fs::read(path).map_err(error)?;
    let mime = match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "tif" | "tiff" => "image/tiff",
        _ => "image/png",
    };
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

#[tauri::command]
pub fn read_image(store: State<'_, Store>, path: String) -> Result<String> {
    if !store.snapshot()?.image_keys.contains_key(&path) {
        return Err("配图不在当前题库".into());
    }
    image_data(&local_image(&store.root, &path).ok_or("找不到配图")?)
}

#[cfg(test)]
mod knowledge_tests {
    use super::*;

    #[test]
    fn replaces_the_old_tree_and_keeps_customizations_local() {
        let workspace = tempfile::tempdir().unwrap();
        let root = workspace.path().join("live");
        fs::create_dir(&root).unwrap();
        fs::write(
            root.join("questions.json"),
            serde_json::to_vec(&serde_json::json!({
                "knowledge_paths": ["必修第一册", "集合"],
                "questions": [{
                    "id": "test",
                    "knowledge_tags": ["必修第一册", "集合", "不存在的标签"],
                    "method_tags": ["分类讨论"]
                }]
            }))
            .unwrap(),
        )
        .unwrap();
        let source = workspace.path().join("seed");
        let store = Store::open_paths(root.clone(), &source).unwrap();
        let snapshot = store.snapshot().unwrap();
        assert_eq!(snapshot.library.questions[0].knowledge_tags, ["集合"]);
        assert_eq!(snapshot.library.questions[0].method_tags, ["分类讨论"]);
        let disk: Value = serde_json::from_slice(&fs::read(root.join("questions.json")).unwrap()).unwrap();
        assert!(disk.get("knowledge_paths").is_none());
        assert!(disk.get("local_knowledge_paths").is_none());
        assert_eq!(disk["questions"][0]["knowledge_tags"], serde_json::json!(["集合"]));

        let mut customized = snapshot.library;
        customized.local_knowledge_paths = Some(vec!["我的分类".into()]);
        customized.questions[0].knowledge_tags.push("我的分类".into());
        store.commit(&snapshot.revision, customized, Default::default()).unwrap();
        let reopened = Store::open_paths(root, &source).unwrap().snapshot().unwrap();
        assert_eq!(reopened.library.local_knowledge_paths.unwrap(), ["我的分类"]);
        assert_eq!(reopened.library.questions[0].knowledge_tags, ["我的分类"]);
        assert!(default_knowledge_paths().iter().any(|path| path == "集合"));
        assert!(!default_knowledge_paths().iter().any(|path| path == "我的分类"));
    }
}
