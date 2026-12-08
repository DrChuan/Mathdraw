use reqwest::{blocking::Client, Method};
use ring::{digest, hmac};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    fs::{self, File, OpenOptions},
    io::Read,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

const SERVICE: &str = "lab.chuan.mathtoolbox.cos";
const MAX_DATA: usize = 256 * 1024 * 1024;
const MAX_RECORD: usize = 64 * 1024;
const MAX_LIST: usize = 20_000;

fn error(value: impl std::fmt::Display) -> String {
    value.to_string()
}

pub fn hash(data: &[u8]) -> String {
    digest::digest(&digest::SHA256, data)
        .as_ref()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn atomic(path: &Path, data: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let parent = path.parent().ok_or("同步目录无效")?;
    fs::create_dir_all(parent).map_err(error)?;
    let mut output = tempfile::NamedTempFile::new_in(parent).map_err(error)?;
    output.write_all(data).map_err(error)?;
    output.as_file().sync_all().map_err(error)?;
    output.persist(path).map_err(error)?;
    Ok(())
}

fn clock() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    secret_id: String,
    bucket: String,
    region: String,
    prefix: String,
}

fn token(value: &str, max: usize) -> bool {
    !value.is_empty()
        && value.len() <= max
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

fn verify_area(area: &str) -> Result<(), String> {
    if matches!(
        area,
        "draw" | "draw-tree" | "slides" | "problems" | "papers"
    ) {
        Ok(())
    } else {
        Err("未知同步模块".into())
    }
}

impl Config {
    fn validate(&self) -> Result<(), String> {
        let valid_host = |value: &str| {
            token(value, 100)
                && value
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
                && !value.starts_with('-')
                && !value.ends_with('-')
        };
        if !token(&self.secret_id, 128) || !valid_host(&self.bucket) || !valid_host(&self.region) {
            return Err("请检查 SecretId、存储桶全名和地域".into());
        }
        if !contact(&self.prefix) {
            return Err("请填写专用账户前缀，例如 mathtool/my-account".into());
        }
        Ok(())
    }

    fn profile(&self) -> String {
        hash(format!("{}/{}/{}", self.region, self.bucket, self.prefix).as_bytes())
    }

    fn keyring(&self) -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, &format!("{}/{}", self.profile(), self.secret_id))
            .map_err(error)
    }
}

fn config_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .config_dir()
        .map(|path| path.join(SERVICE))
        .map_err(error)
}

fn config_at(dir: &Path) -> Result<Option<Config>, String> {
    match fs::read(dir.join("connection.json")) {
        Ok(bytes) => serde_json::from_slice(&bytes).map(Some).map_err(error),
        Err(cause) if cause.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(cause) => Err(error(cause)),
    }
}

#[tauri::command]
pub fn cloud_account(app: tauri::AppHandle) -> Result<Option<String>, String> {
    Ok(config_at(&config_dir(&app)?)?.map(|config| config.prefix))
}

#[tauri::command]
pub fn cloud_settings(app: tauri::AppHandle) -> Result<Option<Config>, String> {
    config_at(&config_dir(&app)?)
}

#[tauri::command]
pub async fn cloud_configure(
    app: tauri::AppHandle,
    config: Config,
    secret: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        config.validate()?;
        let key = config.keyring()?;
        let supplied = secret.filter(|value| !value.trim().is_empty());
        let password = match supplied.as_ref() {
            Some(value) => value.trim().to_owned(),
            None => key.get_password().map_err(|_| "请填写 SecretKey")?,
        };
        let remote = Remote::new(&config, password)?;
        let query = BTreeMap::from([
            ("max-keys", "1".into()),
            ("prefix", format!("{}/mathtool-v1/", config.prefix)),
        ]);
        remote.request(Method::GET, "", &query, None, MAX_RECORD)?;
        if let Some(value) = supplied {
            key.set_password(value.trim()).map_err(error)?;
        }
        atomic(
            &config_dir(&app)?.join("connection.json"),
            &serde_json::to_vec(&config).map_err(error)?,
        )
    })
    .await
    .map_err(error)?
}

fn encode(value: &str, slashes: bool) -> String {
    let mut result = String::new();
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte) || (slashes && byte == b'/') {
            result.push(byte as char);
        } else {
            result.push_str(&format!("%{byte:02X}"));
        }
    }
    result
}

fn signature(secret: &str, time: &str, http: &str) -> String {
    let sign = |key: &[u8], message: &[u8]| {
        hmac::sign(
            &hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, key),
            message,
        )
        .as_ref()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>()
    };
    let digest: String = digest::digest(&digest::SHA1_FOR_LEGACY_USE_ONLY, http.as_bytes())
        .as_ref()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    sign(
        sign(secret.as_bytes(), time.as_bytes()).as_bytes(),
        format!("sha1\n{time}\n{digest}\n").as_bytes(),
    )
}

struct Remote<'a> {
    config: &'a Config,
    secret: String,
    http: Client,
}

trait ObjectStore {
    fn list(&self, prefix: &str) -> Result<Vec<String>, String>;
    fn get(&self, key: &str, limit: usize) -> Result<Vec<u8>, String>;
    fn put(&self, key: &str, bytes: Vec<u8>) -> Result<(), String>;
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Listing {
    #[serde(default)]
    contents: Vec<Object>,
    #[serde(default)]
    is_truncated: bool,
    next_marker: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Object {
    key: String,
}

impl<'a> Remote<'a> {
    fn new(config: &'a Config, secret: String) -> Result<Self, String> {
        let http = Client::builder()
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(180))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(error)?;
        Ok(Self {
            config,
            secret,
            http,
        })
    }

    fn request(
        &self,
        method: Method,
        key: &str,
        query: &BTreeMap<&str, String>,
        body: Option<Vec<u8>>,
        limit: usize,
    ) -> Result<Vec<u8>, String> {
        let host = format!(
            "{}.cos.{}.myqcloud.com",
            self.config.bucket, self.config.region
        );
        let path = format!("/{key}");
        let query_string = query
            .iter()
            .map(|(name, value)| format!("{name}={}", encode(value, false)))
            .collect::<Vec<_>>()
            .join("&");
        let keys = query.keys().copied().collect::<Vec<_>>().join(";");
        let now = clock();
        let time = format!("{};{}", now.saturating_sub(60), now + 600);
        let http = format!(
            "{}\n{path}\n{query_string}\nhost={host}\n",
            method.as_str().to_ascii_lowercase()
        );
        let sig = signature(&self.secret, &time, &http);
        let auth = format!("q-sign-algorithm=sha1&q-ak={}&q-sign-time={time}&q-key-time={time}&q-header-list=host&q-url-param-list={keys}&q-signature={sig}", self.config.secret_id);
        let url = format!(
            "https://{host}{}{}",
            encode(&path, true),
            if query.is_empty() {
                String::new()
            } else {
                format!("?{query_string}")
            }
        );
        let mut request = self
            .http
            .request(method, url)
            .header("Authorization", auth)
            .header("Host", host);
        if let Some(bytes) = body {
            request = request.body(bytes);
        }
        let response = request.send().map_err(|cause| {
            if cause.is_timeout() {
                "连接 COS 超时，请稍后重试"
            } else {
                "无法连接 COS，请检查网络、存储桶和地域"
            }
            .to_string()
        })?;
        if !response.status().is_success() {
            return Err(format!(
                "COS 返回 HTTP {}，请检查存储桶、密钥与前缀权限",
                response.status().as_u16()
            ));
        }
        let mut bytes = Vec::new();
        response
            .take(limit as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(error)?;
        if bytes.len() > limit {
            return Err("云端对象超过大小限制".into());
        }
        Ok(bytes)
    }
}

impl ObjectStore for Remote<'_> {
    fn list(&self, prefix: &str) -> Result<Vec<String>, String> {
        let mut keys = Vec::new();
        let mut query = BTreeMap::from([("max-keys", "1000".into()), ("prefix", prefix.into())]);
        loop {
            let bytes = self.request(Method::GET, "", &query, None, 4 * 1024 * 1024)?;
            let page: Listing = quick_xml::de::from_reader(bytes.as_slice()).map_err(error)?;
            keys.extend(page.contents.into_iter().map(|object| object.key));
            if keys.len() > MAX_LIST {
                return Err("云端版本过多，请整理同步空间".into());
            }
            if !page.is_truncated {
                return Ok(keys);
            }
            let next = page
                .next_marker
                .filter(|value| !value.is_empty())
                .or_else(|| keys.last().cloned())
                .ok_or("COS 列表缺少下一页标记")?;
            if query
                .get("marker")
                .is_some_and(|previous| previous >= &next)
            {
                return Err("COS 列表分页未推进".into());
            }
            query.insert("marker", next);
        }
    }

    fn get(&self, key: &str, limit: usize) -> Result<Vec<u8>, String> {
        self.request(Method::GET, key, &BTreeMap::new(), None, limit)
    }

    fn put(&self, key: &str, bytes: Vec<u8>) -> Result<(), String> {
        self.request(Method::PUT, key, &BTreeMap::new(), Some(bytes), 4096)
            .map(|_| ())
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub profile: String,
    pub document: String,
    pub id: String,
    pub parents: Vec<String>,
    pub title: String,
    pub time: u64,
    pub digest: String,
}

fn valid_hash(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
}

fn valid_id(value: &str) -> bool {
    value.len() == 32
        && value
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListedVersion {
    #[serde(flatten)]
    pub version: Version,
    pub head: bool,
    pub pending: bool,
}

#[derive(Serialize)]
pub struct CloudList {
    pub items: Vec<ListedVersion>,
    pub warning: Option<String>,
}

pub struct Session {
    config: Config,
    directory: PathBuf,
    prefix: String,
    profile: String,
    _lock: File,
}

impl Session {
    pub fn open(app: &tauri::AppHandle, area: &str) -> Result<Self, String> {
        verify_area(area)?;
        let base = config_dir(app)?;
        let config = config_at(&base)?.ok_or("请先在工具箱的「云同步」中连接 COS")?;
        config.validate()?;
        let profile = config.profile();
        let directory = base.join("data").join(&profile).join(area);
        fs::create_dir_all(&directory).map_err(error)?;
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(directory.join(".lock"))
            .map_err(error)?;
        lock.try_lock().map_err(|_| "此模块正在同步，请稍后重试")?;
        let prefix = format!("{}/mathtool-v1/{area}", config.prefix);
        Ok(Self {
            config,
            directory,
            prefix,
            profile,
            _lock: lock,
        })
    }

    fn remote(&self) -> Result<Remote<'_>, String> {
        let secret = self
            .config
            .keyring()?
            .get_password()
            .map_err(|_| "系统凭据不可用，请在工具箱重新保存 SecretKey")?;
        Remote::new(&self.config, secret)
    }

    pub fn accepts(&self, version: &Version) -> bool {
        self.valid(version)
    }

    fn valid(&self, version: &Version) -> bool {
        version.profile == self.profile
            && token(&version.document, 32)
            && valid_id(&version.id)
            && version.parents.len() <= 256
            && version
                .parents
                .iter()
                .all(|parent| valid_id(parent) && parent != &version.id)
            && valid_hash(&version.digest)
            && version.title.chars().count() <= 160
    }

    fn record_path(&self, folder: &str, id: &str) -> PathBuf {
        self.directory.join(folder).join(format!("{id}.json"))
    }

    fn versions(&self, folder: &str) -> Result<Vec<Version>, String> {
        let path = self.directory.join(folder);
        if !path.is_dir() {
            return Ok(Vec::new());
        }
        let mut versions = Vec::new();
        for entry in fs::read_dir(path).map_err(error)? {
            let entry = entry.map_err(error)?;
            let name = entry.file_name();
            let Some(id) = name
                .to_str()
                .and_then(|name| name.strip_suffix(".json"))
                .filter(|id| valid_id(id))
            else {
                continue;
            };
            let version: Version =
                serde_json::from_slice(&fs::read(entry.path()).map_err(error)?).map_err(error)?;
            if !self.valid(&version) || version.id != id {
                return Err("本地版本索引损坏".into());
            }
            versions.push(version);
        }
        Ok(versions)
    }

    fn refresh_online(&self) -> Result<(), String> {
        self.refresh(&self.remote()?)
    }

    fn refresh(&self, remote: &impl ObjectStore) -> Result<(), String> {
        self.flush(remote)?;
        let prefix = format!("{}/versions/", self.prefix);
        for key in remote.list(&prefix)? {
            let Some(id) = key
                .strip_prefix(&prefix)
                .and_then(|tail| tail.strip_suffix(".json"))
                .filter(|id| valid_id(id))
            else {
                continue;
            };
            let local = self.record_path("versions", id);
            if local.is_file() {
                continue;
            }
            let bytes = remote.get(&key, MAX_RECORD)?;
            let version: Version = serde_json::from_slice(&bytes).map_err(error)?;
            if !self.valid(&version) || version.id != id {
                return Err("云端版本索引无效".into());
            }
            atomic(&local, &bytes)?;
        }
        Ok(())
    }

    pub fn list(&self) -> Result<CloudList, String> {
        let warning = self.refresh_online().err();
        Ok(CloudList {
            items: self.index()?,
            warning,
        })
    }

    pub fn version_probe(&self) -> Result<(String, bool, bool), String> {
        self.probe_versions(&self.remote()?)
    }

    fn probe_versions(&self, remote: &impl ObjectStore) -> Result<(String, bool, bool), String> {
        let prefix = format!("{}/versions/", self.prefix);
        let mut keys = remote.list(&prefix)?;
        keys.sort();
        let new = keys.iter().any(|key| {
            key.strip_prefix(&prefix)
                .and_then(|name| name.strip_suffix(".json"))
                .filter(|id| valid_id(id))
                .is_some_and(|id| !self.record_path("versions", id).is_file())
        });
        let pending = !self.versions("pending")?.is_empty();
        Ok((hash(keys.join("\n").as_bytes()), new, pending))
    }

    pub fn cached(&self) -> Result<CloudList, String> {
        Ok(CloudList {
            items: self.index()?,
            warning: None,
        })
    }

    fn index(&self) -> Result<Vec<ListedVersion>, String> {
        let pending = self.versions("pending")?;
        let pending_ids: HashSet<_> = pending.iter().map(|version| version.id.clone()).collect();
        let mut versions = self.versions("versions")?;
        versions.retain(|version| !pending_ids.contains(&version.id));
        versions.extend(pending);
        let parents: HashSet<_> = versions
            .iter()
            .flat_map(|version| {
                version
                    .parents
                    .iter()
                    .map(|parent| (version.document.clone(), parent.clone()))
            })
            .collect();
        versions.sort_by(|a, b| (b.time, &b.id).cmp(&(a.time, &a.id)));
        let items = versions
            .into_iter()
            .map(|version| ListedVersion {
                head: !parents.contains(&(version.document.clone(), version.id.clone())),
                pending: pending_ids.contains(&version.id),
                version,
            })
            .collect();
        Ok(items)
    }

    fn blob_path(&self, digest: &str) -> PathBuf {
        self.directory.join("objects").join(digest)
    }

    fn flush(&self, remote: &impl ObjectStore) -> Result<(), String> {
        let mut pending = self.versions("pending")?;
        while !pending.is_empty() {
            let ids: HashSet<_> = pending.iter().map(|version| &version.id).collect();
            let next = pending
                .iter()
                .position(|version| version.parents.iter().all(|parent| !ids.contains(parent)))
                .ok_or("待上传版本的顺序无效")?;
            self.upload(remote, &pending.swap_remove(next))?;
        }
        Ok(())
    }

    fn upload(&self, remote: &impl ObjectStore, version: &Version) -> Result<(), String> {
        let bytes = fs::read(self.blob_path(&version.digest)).map_err(error)?;
        if bytes.len() > MAX_DATA || hash(&bytes) != version.digest {
            return Err("待上传文件校验失败".into());
        }
        remote.put(
            &format!("{}/objects/{}", self.prefix, version.digest),
            bytes,
        )?;
        let record = serde_json::to_vec(version).map_err(error)?;
        remote.put(
            &format!("{}/versions/{}.json", self.prefix, version.id),
            record.clone(),
        )?;
        atomic(&self.record_path("versions", &version.id), &record)?;
        fs::remove_file(self.record_path("pending", &version.id)).map_err(error)
    }

    pub fn read(&self, id: &str) -> Result<(Version, Vec<u8>), String> {
        if !valid_id(id) {
            return Err("版本编号无效".into());
        }
        let path = self.record_path("versions", id);
        let path = if path.is_file() {
            path
        } else {
            self.record_path("pending", id)
        };
        let record = fs::read(path).map_err(|_| "找不到此版本，请先刷新云端列表")?;
        let version: Version = serde_json::from_slice(&record).map_err(error)?;
        if !self.valid(&version) || version.id != id {
            return Err("版本校验失败".into());
        }
        let path = self.blob_path(&version.digest);
        let cached = path.is_file();
        let bytes = if cached {
            fs::read(&path).map_err(error)?
        } else {
            self.remote()?.get(
                &format!("{}/objects/{}", self.prefix, version.digest),
                MAX_DATA,
            )?
        };
        if bytes.len() > MAX_DATA || hash(&bytes) != version.digest {
            return Err("云端文件校验失败".into());
        }
        if !cached {
            atomic(&path, &bytes)?;
        }
        Ok((version, bytes))
    }

    pub fn write(
        &self,
        document: Option<&str>,
        title: &str,
        base: Option<&Version>,
        bytes: Vec<u8>,
    ) -> Result<WriteResult, String> {
        let document = document
            .map(str::to_owned)
            .unwrap_or_else(|| uuid::Uuid::new_v4().simple().to_string());
        self.publish(&document, title, base.into_iter().collect(), bytes)
    }

    pub fn publish(
        &self,
        document: &str,
        title: &str,
        parents: Vec<&Version>,
        bytes: Vec<u8>,
    ) -> Result<WriteResult, String> {
        if bytes.len() > MAX_DATA {
            return Err("单个云端文件不能超过 256 MiB".into());
        }
        if !token(document, 32)
            || parents.len() > 256
            || parents
                .iter()
                .any(|base| !self.valid(base) || base.document != document)
        {
            return Err("此文件属于另一个云端账户或版本无效，请另存云端副本".into());
        }
        let digest = hash(&bytes);
        let title: String = title
            .trim()
            .chars()
            .filter(|c| !c.is_control())
            .take(160)
            .collect();
        if let [base] = parents.as_slice() {
            if base.digest == digest && base.title == title {
                let warning = if self.record_path("pending", &base.id).is_file() {
                    self.remote().and_then(|remote| self.flush(&remote)).err()
                } else {
                    None
                };
                return Ok(WriteResult {
                    version: (*base).clone(),
                    warning,
                });
            }
        }
        let version = Version {
            profile: self.profile.clone(),
            document: document.into(),
            id: uuid::Uuid::new_v4().simple().to_string(),
            parents: parents.iter().map(|v| v.id.clone()).collect(),
            title,
            time: clock(),
            digest,
        };
        self.stage(&version, &bytes)?;
        let warning = self.remote().and_then(|remote| self.flush(&remote)).err();
        Ok(WriteResult { version, warning })
    }

    fn stage(&self, version: &Version, bytes: &[u8]) -> Result<(), String> {
        atomic(&self.blob_path(&version.digest), bytes)?;
        atomic(
            &self.record_path("pending", &version.id),
            &serde_json::to_vec(version).map_err(error)?,
        )
    }

    pub fn state_path(&self, key: &str) -> PathBuf {
        self.directory.join(format!("local-base-{key}.json"))
    }

    pub fn write_base(&self, path: &Path, bytes: &[u8]) -> Result<(), String> {
        atomic(path, bytes)
    }
}

#[derive(Serialize)]
pub struct WriteResult {
    pub version: Version,
    pub warning: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opaque_content_and_query_signing_are_stable() {
        assert_eq!(
            encode("个人/课件 1", true),
            "%E4%B8%AA%E4%BA%BA/%E8%AF%BE%E4%BB%B6%201"
        );
        assert_eq!(encode("a/b c", false), "a%2Fb%20c");
        assert_eq!(
            hash(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            signature(
                "secret",
                "10;20",
                "get\n/\nmax-keys=1000&prefix=a%2Fb%2F\nhost=test.cos.ap-beijing.myqcloud.com\n"
            ),
            "6e45ba1ea2f7ee1dbb190f216bb4b923df63ac01",
        );
    }

    #[derive(Default)]
    struct MemoryBucket {
        files: std::cell::RefCell<BTreeMap<String, Vec<u8>>>,
        unavailable: std::cell::Cell<bool>,
    }

    impl ObjectStore for MemoryBucket {
        fn list(&self, prefix: &str) -> Result<Vec<String>, String> {
            Ok(self
                .files
                .borrow()
                .keys()
                .filter(|key| key.starts_with(prefix))
                .cloned()
                .collect())
        }

        fn get(&self, key: &str, _: usize) -> Result<Vec<u8>, String> {
            self.files
                .borrow()
                .get(key)
                .cloned()
                .ok_or("missing".into())
        }

        fn put(&self, key: &str, bytes: Vec<u8>) -> Result<(), String> {
            if self.unavailable.get() {
                return Err("offline".into());
            }
            self.files.borrow_mut().insert(key.into(), bytes);
            Ok(())
        }
    }

    fn test_session(root: &Path) -> Session {
        fs::create_dir_all(root).unwrap();
        let config = Config {
            secret_id: "unused".into(),
            bucket: "test-1234".into(),
            region: "ap-guangzhou".into(),
            prefix: "mathtool/testing".into(),
        };
        Session {
            profile: config.profile(),
            directory: root.to_owned(),
            prefix: "mathtool/testing/mathtool-v1/draw".into(),
            config,
            _lock: File::create(root.join(".lock")).unwrap(),
        }
    }

    #[test]
    fn members_are_discovered_from_the_same_bucket_without_listing_private_data() {
        let remote = MemoryBucket::default();
        register_member(&remote, "mathtool/chuan").unwrap();
        register_member(&remote, "mathtool/friend").unwrap();
        register_member(&remote, "mathtool/friend").unwrap();
        remote
            .put("private/mathtool-v1/problems/record.json", vec![])
            .unwrap();
        remote
            .put(&format!("{MEMBERS}../invalid.json"), vec![])
            .unwrap();
        assert_eq!(
            members(&remote, "mathtool/chuan").unwrap(),
            ["mathtool/friend"]
        );
        assert_eq!(
            members(&remote, "mathtool/friend").unwrap(),
            ["mathtool/chuan"]
        );
    }

    #[test]
    fn version_probe_is_read_only_and_detects_an_unseen_revision() {
        let workspace = tempfile::tempdir().unwrap();
        let first = test_session(&workspace.path().join("first"));
        let second = test_session(&workspace.path().join("second"));
        let remote = MemoryBucket::default();
        let (empty, changed, pending) = second.probe_versions(&remote).unwrap();
        assert!(!changed && !pending);
        let bytes = b"library";
        let version = Version {
            profile: first.profile.clone(),
            document: "library".into(),
            id: format!("{:032x}", 1),
            parents: Vec::new(),
            title: "试卷".into(),
            time: 1,
            digest: hash(bytes),
        };
        first.stage(&version, bytes).unwrap();
        assert!(first.probe_versions(&remote).unwrap().2);
        assert!(remote.files.borrow().is_empty());
        first.refresh(&remote).unwrap();
        let (published, changed, pending) = second.probe_versions(&remote).unwrap();
        assert_ne!(published, empty);
        assert!(changed && !pending);
        assert!(second.index().unwrap().is_empty());
        second.refresh(&remote).unwrap();
        assert_eq!(
            second.probe_versions(&remote).unwrap(),
            (published, false, false)
        );
    }

    #[test]
    fn retries_pending_and_preserves_divergent_heads() {
        let workspace = tempfile::tempdir().unwrap();
        let a = test_session(&workspace.path().join("a"));
        let b = test_session(&workspace.path().join("b"));
        let remote = MemoryBucket::default();
        let revision = |id, parents, content| Version {
            id: format!("{id:032x}"),
            profile: a.profile.clone(),
            document: "drawing".into(),
            parents,
            title: "图形".into(),
            time: id,
            digest: hash(content),
        };
        let root = revision(1, Vec::new(), b"original");
        a.stage(&root, b"original").unwrap();
        remote.unavailable.set(true);
        assert!(a.refresh(&remote).is_err());
        assert!(a.index().unwrap()[0].pending);
        assert_eq!(a.read(&root.id).unwrap().1, b"original");
        remote.unavailable.set(false);
        a.refresh(&remote).unwrap();
        b.refresh(&remote).unwrap();
        assert!(!a.index().unwrap()[0].pending);
        assert_eq!(b.index().unwrap()[0].version.id, root.id);
        let left = revision(2, vec![root.id.clone()], b"left");
        let right = revision(3, vec![root.id.clone()], b"right");
        a.stage(&left, b"left").unwrap();
        b.stage(&right, b"right").unwrap();
        a.refresh(&remote).unwrap();
        b.refresh(&remote).unwrap();
        assert_eq!(b.index().unwrap().iter().filter(|row| row.head).count(), 2);
        let selected = revision(4, vec![left.id.clone(), right.id.clone()], b"right");
        b.stage(&selected, b"right").unwrap();
        b.refresh(&remote).unwrap();
        a.refresh(&remote).unwrap();
        let heads = a
            .index()
            .unwrap()
            .into_iter()
            .filter(|row| row.head)
            .collect::<Vec<_>>();
        assert_eq!(heads.len(), 1);
        assert_eq!(heads[0].version.id, selected.id);
        assert_eq!(a.read(&left.id).unwrap().1, b"left");
    }

    #[test]
    fn rejects_host_and_prefix_escape() {
        let mut config = Config {
            secret_id: "AKIDSample".into(),
            bucket: "notes-123".into(),
            region: "ap-guangzhou".into(),
            prefix: "mathtool/alex".into(),
        };
        assert!(config.validate().is_ok());
        config.prefix = "mathtool/../other".into();
        assert!(config.validate().is_err());
        config.prefix = "mathtool/alex".into();
        config.bucket = "example.com".into();
        assert!(config.validate().is_err());
    }
}

#[derive(Clone, Deserialize, Serialize)]
pub struct ShareNote {
    pub id: String,
    pub from: String,
    pub title: String,
    pub time: u64,
    pub digest: String,
}

fn tool_area(window: &tauri::WebviewWindow) -> Result<&'static str, String> {
    match (
        window.label(),
        window.app_handle().config().identifier.as_str(),
    ) {
        ("drawing", _) => Ok("draw"),
        ("slides", _) => Ok("slides"),
        ("main", "lab.chuan.mathtoolbox.papermanager") => Ok("papers"),
        ("main", "lab.chuan.mathtoolbox.problemmanager" | "lab.chuan.problemmanager.preview") => {
            Ok("problems")
        }
        _ => Err("请在对应的工具内使用分享".into()),
    }
}

fn share_path(prefix: &str, area: &str) -> String {
    format!("{prefix}/mathtool-v1/incoming/{area}/")
}

const MEMBER_ROOT: &str = "_mathtool-members";
const MEMBERS: &str = "_mathtool-members/v1/";

fn contact(prefix: &str) -> bool {
    prefix.len() <= 140
        && prefix.split('/').all(|part| token(part, 64))
        && prefix.split('/').next() != Some(MEMBER_ROOT)
}

fn register_member(remote: &impl ObjectStore, prefix: &str) -> Result<(), String> {
    remote
        .put(&format!("{MEMBERS}{prefix}.json"), b"{}".to_vec())
        .map_err(|cause| format!("无法登记分享账户，请检查自己的登记文件写入权限。{cause}"))
}

fn members(remote: &impl ObjectStore, own_prefix: &str) -> Result<Vec<String>, String> {
    let keys = remote
        .list(MEMBERS)
        .map_err(|cause| format!("无法读取分享用户，请检查共享目录的列举权限。{cause}"))?;
    let mut users: Vec<_> = keys
        .into_iter()
        .filter_map(|key| {
            let name = key.strip_prefix(MEMBERS)?.strip_suffix(".json")?;
            (name != own_prefix && contact(name)).then(|| name.to_owned())
        })
        .collect();
    users.sort();
    users.dedup();
    Ok(users)
}

fn sharing(app: &tauri::AppHandle) -> Result<(Config, PathBuf), String> {
    let dir = config_dir(app)?;
    let config = config_at(&dir)?.ok_or("请先在工具箱连接 COS")?;
    config.validate()?;
    Ok((config, dir))
}

#[tauri::command]
pub async fn cloud_share_register(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (config, _) = sharing(&app)?;
        let remote = Remote::new(&config, config.keyring()?.get_password().map_err(error)?)?;
        register_member(&remote, &config.prefix)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub async fn cloud_share_contacts(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (config, _) = sharing(&app)?;
        let remote = Remote::new(&config, config.keyring()?.get_password().map_err(error)?)?;
        register_member(&remote, &config.prefix)?;
        members(&remote, &config.prefix)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub async fn cloud_share_send(
    window: tauri::WebviewWindow,
    recipient: String,
    title: String,
    content: String,
) -> Result<(), String> {
    let area = tool_area(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (config, _) = sharing(&app)?;
        if !contact(&recipient) || recipient == config.prefix {
            return Err("请选择分享用户列表中的其他账户".into());
        }
        let content = content.into_bytes();
        if content.len() > MAX_DATA {
            return Err("分享内容超过 256 MiB".into());
        }
        let remote = Remote::new(&config, config.keyring()?.get_password().map_err(error)?)?;
        if !members(&remote, &config.prefix)?.contains(&recipient) {
            return Err("该账户尚未加入共享目录，请刷新用户列表".into());
        }
        let note = ShareNote {
            id: uuid::Uuid::new_v4().simple().to_string(),
            from: config.prefix.clone(),
            title: title
                .chars()
                .filter(|c| !c.is_control())
                .take(160)
                .collect(),
            time: clock(),
            digest: hash(&content),
        };
        let prefix = format!("{}{}/", share_path(&recipient, area), config.prefix);
        remote.put(&format!("{prefix}{}.data", note.id), content)?;
        remote.put(
            &format!("{prefix}{}.json", note.id),
            serde_json::to_vec(&note).map_err(error)?,
        )
    })
    .await
    .map_err(error)?
}

fn share_key(
    config: &Config,
    area: &str,
    note: &ShareNote,
    extension: &str,
) -> Result<String, String> {
    if !contact(&note.from) || !valid_id(&note.id) || !valid_hash(&note.digest) {
        return Err("分享记录无效".into());
    }
    Ok(format!(
        "{}{}/{}.{extension}",
        share_path(&config.prefix, area),
        note.from,
        note.id
    ))
}

#[tauri::command]
pub async fn cloud_share_inbox(window: tauri::WebviewWindow) -> Result<Vec<ShareNote>, String> {
    let area = tool_area(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (config, dir) = sharing(&app)?;
        let remote = Remote::new(&config, config.keyring()?.get_password().map_err(error)?)?;
        let accepted = remote.list(&format!("{}/mathtool-v1/received/{area}/", config.prefix))?;
        let accepted: HashSet<_> = accepted
            .iter()
            .filter_map(|key| key.rsplit('/').next())
            .collect();
        let cache = dir.join("inbox").join(config.profile()).join(area);
        let mut notes = Vec::new();
        for key in remote.list(&share_path(&config.prefix, area))? {
            let Some(id) = key
                .rsplit('/')
                .next()
                .and_then(|name| name.strip_suffix(".json"))
                .filter(|id| valid_id(id))
            else {
                continue;
            };
            if accepted.contains(id) || cache.join(format!("{id}.accepted")).is_file() {
                continue;
            }
            let local = cache.join(format!("{id}.json"));
            let bytes = if local.is_file() {
                fs::read(&local).map_err(error)?
            } else {
                remote.get(&key, MAX_RECORD)?
            };
            let note: ShareNote = serde_json::from_slice(&bytes).map_err(error)?;
            if share_key(&config, area, &note, "json")? != key {
                continue;
            }
            if !local.is_file() {
                atomic(&local, &bytes)?;
            }
            notes.push(note);
        }
        notes.sort_by_key(|note| std::cmp::Reverse(note.time));
        Ok(notes)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub async fn cloud_share_read(
    window: tauri::WebviewWindow,
    note: ShareNote,
) -> Result<String, String> {
    let area = tool_area(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (config, _) = sharing(&app)?;
        let remote = Remote::new(&config, config.keyring()?.get_password().map_err(error)?)?;
        let bytes = remote.get(&share_key(&config, area, &note, "data")?, MAX_DATA)?;
        if hash(&bytes) != note.digest {
            return Err("分享内容校验失败".into());
        }
        String::from_utf8(bytes).map_err(error)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub async fn cloud_share_accept(window: tauri::WebviewWindow, id: String) -> Result<(), String> {
    let area = tool_area(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !valid_id(&id) {
            return Err("分享编号无效".into());
        }
        let (config, dir) = sharing(&app)?;
        let cache = dir.join("inbox").join(config.profile()).join(area);
        atomic(&cache.join(format!("{id}.accepted")), b"{}")?;
        let remote = Remote::new(&config, config.keyring()?.get_password().map_err(error)?)?;
        remote.put(
            &format!("{}/mathtool-v1/received/{area}/{id}", config.prefix),
            b"{}".to_vec(),
        )
    })
    .await
    .map_err(error)?
}
