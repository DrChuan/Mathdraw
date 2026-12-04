use sha2::{Digest, Sha256};
use std::{fs, path::Path};
use uuid::Uuid;

pub fn hash(data: &[u8]) -> String {
    hex::encode(Sha256::digest(data))
}
pub fn err(error: impl std::fmt::Display) -> String {
    error.to_string()
}

pub fn atomic_write(path: &Path, data: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("缺少父目录")?;
    fs::create_dir_all(parent).map_err(err)?;
    let temp = parent.join(format!(".mathtool-write-{}", Uuid::new_v4()));
    let result = (|| {
        use std::io::Write;
        let mut f = fs::File::create(&temp).map_err(err)?;
        f.write_all(data).map_err(err)?;
        f.sync_all().map_err(err)?;
        fs::rename(&temp, path).map_err(err)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}
