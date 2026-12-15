use super::model::*;
use crate::platform::file_key;
use serde::{de::DeserializeOwned, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

type Result<T> = std::result::Result<T, String>;
const MAX_ITEMS: usize = 10_000;
const MAX_RECORDS: usize = 50_000;
const MAX_PDF: u64 = 8 * 1024 * 1024 * 1024;
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
pub fn id() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let source = format!(
        "{}-{}-{}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos(),
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    );
    hex(&Sha256::digest(source.as_bytes()))[..24].into()
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
}
fn io(error: std::io::Error) -> String {
    format!("文件操作失败：{error}")
}

// Opening a File Provider placeholder can block until the network returns.
// stat works without materializing either the PDF or its metadata.
pub(super) fn cloud_only(metadata: &fs::Metadata) -> bool {
    #[cfg(target_os = "macos")]
    {
        use std::os::macos::fs::MetadataExt;
        const SF_DATALESS: u32 = 0x40000000;
        metadata.st_flags() & SF_DATALESS != 0
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = metadata;
        false
    }
}

const WAIT_FOR_SYNC: &str = "部分资料还在 iCloud 中，请下载后重试。";

pub fn safe_path(root: &Path, relative: &str, must_exist: bool) -> Result<PathBuf> {
    if relative.is_empty() || relative.contains('\\') || relative.contains('\0') {
        return Err("库内路径不合法。".into());
    }
    #[cfg(windows)]
    if relative.contains(':') {
        return Err("库内路径不合法。".into());
    }
    let path = Path::new(relative);
    if path
        .components()
        .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err("拒绝库外路径或路径穿越。".into());
    }
    let mut result = root.to_path_buf();
    for part in path.components() {
        result.push(part.as_os_str());
        match fs::symlink_metadata(&result) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                return Err("文档库不跟随符号链接。".into())
            }
            Ok(_) => (),
            Err(e) if !must_exist && e.kind() == std::io::ErrorKind::NotFound => (),
            Err(e) => return Err(io(e)),
        }
    }
    if must_exist && !result.canonicalize().map_err(io)?.starts_with(root) {
        return Err("文件已移到库外，请重新定位。".into());
    }
    Ok(result)
}

fn read_json<T: DeserializeOwned>(path: &Path, limit: u64) -> Result<T> {
    let file = File::open(path).map_err(io)?;
    if file.metadata().map_err(io)?.len() > limit {
        return Err("元数据文件过大。".into());
    }
    serde_json::from_reader(file.take(limit + 1)).map_err(|_| {
        format!(
            "元数据损坏或格式不支持：{}",
            path.file_name().unwrap_or_default().to_string_lossy()
        )
    })
}
fn write_new(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(io)?;
    if let Err(error) = file.write_all(bytes).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(path);
        return Err(io(error));
    }
    Ok(())
}
fn json_bytes<T: Serialize>(value: &T) -> Result<Vec<u8>> {
    serde_json::to_vec_pretty(value).map_err(|_| "无法编码元数据。".into())
}

pub fn pdf_hash(path: &Path) -> Result<(String, u64)> {
    let mut file = File::open(path).map_err(io)?;
    let size = file.metadata().map_err(io)?.len();
    if size == 0 || size > MAX_PDF {
        return Err("PDF 为空或超过 8 GiB 限制。".into());
    }
    let mut buffer = [0; 64 * 1024];
    let mut hash = Sha256::new();
    let mut total = 0;
    loop {
        let n = file.read(&mut buffer).map_err(io)?;
        if n == 0 {
            break;
        }
        if total == 0 && !buffer[..n.min(1024)].windows(5).any(|v| v == b"%PDF-") {
            return Err("原件不是可识别的 PDF。".into());
        }
        total += n as u64;
        if total > MAX_PDF {
            return Err("PDF 超过大小限制。".into());
        }
        hash.update(&buffer[..n]);
    }
    if total != size {
        return Err("文件读取期间发生变化，请重试。".into());
    }
    Ok((hex(&hash.finalize()), size))
}
fn validate_item(item: &Item) -> Result<()> {
    if item.title.trim().is_empty()
        || item.title.len() > 2048
        || item.authors.len() > 8192
        || item.year.len() > 32
        || item.doi.len() > 2048
        || item.notes.len() > 256 * 1024
        || item.tags.len() > 128
        || item.collections.len() > 128
        || item.tags.iter().any(|t| t.len() > 256)
        || item.collections.iter().any(|c| !valid_id(c))
        || !matches!(item.status.as_str(), "" | "unread" | "reading" | "done")
    {
        return Err("资料过长或阅读状态不合法。".into());
    }
    Ok(())
}
fn heads<T>(versions: &[Version<T>]) -> Vec<&Version<T>> {
    let parents: HashSet<_> = versions.iter().flat_map(|v| v.parents.iter()).collect();
    let mut result: Vec<_> = versions
        .iter()
        .filter(|v| !parents.contains(&v.revision))
        .collect();
    result.sort_by(|a, b| (b.updated, &b.revision).cmp(&(a.updated, &a.revision)));
    result
}

#[derive(Clone)]
pub struct Vault {
    pub root: PathBuf,
}
impl Vault {
    // Only convert paths discovered on disk. Never normalize an untrusted manifest.
    fn relative(&self, path: &Path) -> Result<String> {
        let path = path
            .strip_prefix(&self.root)
            .map_err(|_| "请选择当前文档库文件夹内的原件。")?;
        let relative = path.to_str().ok_or("文件名无法表示，请先改名。")?;
        Ok(relative.replace(std::path::MAIN_SEPARATOR, "/"))
    }

    pub fn attach(root: &Path) -> Result<Self> {
        let root = root.canonicalize().map_err(io)?;
        if !root.is_dir() {
            return Err("请选择文档库文件夹。".into());
        }
        let vault = Self { root };
        for name in [
            ".smartreader",
            ".smartreader/items",
            ".smartreader/collections",
        ] {
            let path = safe_path(&vault.root, name, false)?;
            if !path.exists() {
                fs::create_dir(&path).map_err(io)?;
            }
            if !path.is_dir() {
                return Err("文档库元数据位置不是文件夹。".into());
            }
        }
        Ok(vault)
    }
    fn versions<T: DeserializeOwned>(
        &self,
        kind: &str,
    ) -> Result<BTreeMap<String, Vec<Version<T>>>> {
        let mut pending = Vec::new();
        let records = self.local_versions(kind, None, &mut pending, &|_, m| cloud_only(m))?;
        if !pending.is_empty() {
            return Err(WAIT_FOR_SYNC.into());
        }
        Ok(records)
    }

    fn local_versions<T: DeserializeOwned>(
        &self,
        kind: &str,
        only: Option<&str>,
        pending: &mut Vec<PathBuf>,
        offline: &impl Fn(&Path, &fs::Metadata) -> bool,
    ) -> Result<BTreeMap<String, Vec<Version<T>>>> {
        let base = safe_path(&self.root, &format!(".smartreader/{kind}"), true)?;
        let mut result: BTreeMap<String, Vec<Version<T>>> = BTreeMap::new();
        let mut count = 0;
        for directory in fs::read_dir(base).map_err(io)? {
            let directory = directory.map_err(io)?;
            let name = directory.file_name().to_string_lossy().into_owned();
            if only.is_some_and(|id| id != name) {
                continue;
            }
            if !valid_id(&name) || !directory.file_type().map_err(io)?.is_dir() {
                return Err("库中存在未知的元数据目录，请检查文档库文件夹。".into());
            }
            let before = pending.len();
            let mut versions = Vec::new();
            for file in fs::read_dir(directory.path()).map_err(io)? {
                let file = file.map_err(io)?;
                if !file.file_type().map_err(io)?.is_file() {
                    return Err("元数据中包含不允许的链接或目录。".into());
                }
                if file.path().extension().and_then(|v| v.to_str()) != Some("json") {
                    return Err("发现未知元数据文件，请检查同步冲突。".into());
                }
                count += 1;
                if count > MAX_RECORDS {
                    return Err("元数据版本过多，请先导出并整理文档库。".into());
                }
                if offline(&file.path(), &file.metadata().map_err(io)?) {
                    pending.push(file.path());
                    continue;
                }
                let record: Version<T> = read_json(&file.path(), 1024 * 1024)?;
                if record.id != name
                    || !valid_id(&record.revision)
                    || file.file_name().to_string_lossy() != format!("{}.json", record.revision)
                    || record
                        .parents
                        .iter()
                        .any(|p| !valid_id(p) || p == &record.revision)
                {
                    return Err("元数据版本或同步冲突文件名不合法；原件未修改。".into());
                }
                versions.push(record);
            }
            // A newer revision may contain a deletion, rename or conflict.
            // Never expose an older revision as current while one is missing.
            if before == pending.len() && !versions.is_empty() {
                result.insert(name, versions);
            }
        }
        for versions in result.values() {
            if heads(versions).is_empty() {
                return Err("元数据版本关系损坏。".into());
            }
        }
        Ok(result)
    }
    fn append<T: Serialize>(
        &self,
        kind: &str,
        id: &str,
        parents: Vec<String>,
        value: T,
    ) -> Result<Version<T>> {
        if !valid_id(id) {
            return Err("条目标识不合法。".into());
        }
        let directory = safe_path(&self.root, &format!(".smartreader/{kind}/{id}"), false)?;
        if !directory.exists() {
            fs::create_dir(&directory).map_err(io)?;
        }
        let record = Version {
            id: id.into(),
            revision: super::vault::id(),
            parents,
            updated: now(),
            value,
        };
        write_new(
            &directory.join(format!("{}.json", record.revision)),
            &json_bytes(&record)?,
        )?;
        Ok(record)
    }
    fn scan_files(&self, directory: &Path, depth: usize, files: &mut Vec<String>) -> Result<()> {
        if depth > 32 {
            return Err("文档库目录超过 32 层。".into());
        }
        for entry in fs::read_dir(directory).map_err(io)? {
            let entry = entry.map_err(io)?;
            let name = entry.file_name();
            if name.to_string_lossy().starts_with('.') {
                continue;
            }
            let kind = entry.file_type().map_err(io)?;
            if kind.is_symlink() {
                continue;
            }
            if kind.is_dir() {
                self.scan_files(&entry.path(), depth + 1, files)?;
            } else if kind.is_file()
                && entry
                    .path()
                    .extension()
                    .is_some_and(|s| s.eq_ignore_ascii_case("pdf"))
            {
                let path = self.relative(&entry.path())?;
                safe_path(&self.root, &path, true)?;
                files.push(path);
                if files.len() > MAX_ITEMS {
                    return Err("文档库超过 10000 个 PDF 的当前限制。".into());
                }
            }
        }
        Ok(())
    }
    pub fn snapshot(&self, scan: bool) -> Result<Snapshot> {
        let (snapshot, pending) = self.browse(scan, |_, m| cloud_only(m))?;
        if !pending.is_empty() {
            return Err(WAIT_FOR_SYNC.into());
        }
        Ok(snapshot)
    }

    pub(super) fn browse(
        &self,
        scan: bool,
        offline: impl Fn(&Path, &fs::Metadata) -> bool,
    ) -> Result<(Snapshot, Vec<PathBuf>)> {
        let mut pending = Vec::new();
        let mut records = self.local_versions::<Item>("items", None, &mut pending, &offline)?;
        let collections =
            self.local_versions::<Collection>("collections", None, &mut pending, &offline)?;
        // Discovery writes new IDs. With an incomplete index that could duplicate
        // an existing PDF or bring a trashed item back into the list.
        if scan && pending.is_empty() {
            let mut files = Vec::new();
            self.scan_files(&self.root, 0, &mut files)?;
            let known: HashSet<_> = records
                .values()
                .filter_map(|v| heads(v).first().map(|r| r.value.path.clone()))
                .collect();
            let mut missing: BTreeMap<_, _> = records
                .iter()
                .filter_map(|(id, v)| {
                    let h = heads(v);
                    let current = *h.first()?;
                    (!current.value.file_key.is_empty()
                        && !self.root.join(&current.value.path).exists())
                    .then(|| {
                        (
                            current.value.file_key.clone(),
                            (id.clone(), h.len(), current.clone()),
                        )
                    })
                })
                .collect();
            for path in files.into_iter().filter(|p| !known.contains(p)) {
                let absolute = safe_path(&self.root, &path, true)?;
                let key = file_key(&absolute);
                if let Some((id, count, previous)) = missing.remove(&key) {
                    if count == 1 {
                        let mut item = previous.value.clone();
                        item.path = path;
                        let record =
                            self.append("items", &id, vec![previous.revision.clone()], item)?;
                        records.get_mut(&id).unwrap().push(record);
                    }
                } else {
                    let title = absolute
                        .file_stem()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned();
                    let record = self.append(
                        "items",
                        &id(),
                        vec![],
                        Item {
                            path,
                            title,
                            file_key: key,
                            status: "unread".into(),
                            ..Default::default()
                        },
                    )?;
                    records.insert(record.id.clone(), vec![record]);
                }
            }
        }
        let mut snapshot = Snapshot {
            root: Some(self.root.to_string_lossy().into_owned()),
            pending: pending.len(),
            ..Default::default()
        };
        for versions in records.values() {
            let h = heads(versions);
            let current = *h.first().ok_or("资料版本缺失。")?;
            validate_item(&current.value)?;
            let path = safe_path(&self.root, &current.value.path, false)?;
            let metadata = fs::metadata(&path).ok();
            let cloud_only = metadata.as_ref().is_some_and(|m| offline(&path, m));
            let missing = !metadata.as_ref().is_some_and(|m| m.is_file());
            if h.len() > 1 {
                snapshot.warnings.push(format!(
                    "“{}”存在 {} 个并发版本，请在历史版本中选择保留。",
                    current.value.title,
                    h.len()
                ));
            }
            snapshot.items.push(LibraryItem {
                record: current.clone(),
                missing,
                cloud_only,
                size: metadata.map_or(0, |m| m.len()),
                conflicts: h.len().saturating_sub(1),
            });
        }
        for versions in collections.values() {
            let h = heads(versions);
            if h.len() > 1 {
                snapshot
                    .warnings
                    .push("集合存在同步冲突，历史文件均已保留。".into());
            }
            if let Some(record) = h.first() {
                snapshot.collections.push((*record).clone());
            }
        }
        snapshot
            .items
            .sort_by_key(|item| std::cmp::Reverse(item.record.updated));
        Ok((snapshot, pending))
    }
    pub fn history(&self, id: &str) -> Result<Vec<Version<Item>>> {
        let mut pending = Vec::new();
        let mut records =
            self.local_versions::<Item>("items", Some(id), &mut pending, &|_, m| cloud_only(m))?;
        if !pending.is_empty() {
            return Err(WAIT_FOR_SYNC.into());
        }
        let mut versions = records.remove(id).ok_or("条目不存在。")?;
        versions.sort_by(|a, b| (b.updated, &b.revision).cmp(&(a.updated, &a.revision)));
        Ok(versions)
    }
    pub fn update(&self, id: &str, expected: &str, mut value: Item) -> Result<()> {
        validate_item(&value)?;
        let versions = self.history(id)?;
        let h = heads(&versions);
        if h.len() != 1 || h[0].revision != expected {
            return Err("资料已在外部修改或存在同步冲突，请刷新并查看历史版本。".into());
        }
        // File locations and identities cannot be supplied by JavaScript.
        value.path.clone_from(&h[0].value.path);
        value.file_key.clone_from(&h[0].value.file_key);
        if !value.collections.is_empty() {
            let collections = self.versions::<Collection>("collections")?;
            if value
                .collections
                .iter()
                .any(|id| !collections.contains_key(id))
            {
                return Err("所选集合不存在，请刷新。".into());
            }
        }
        self.append("items", id, vec![expected.into()], value)?;
        Ok(())
    }
    pub fn restore_version(&self, id: &str, revision: &str) -> Result<()> {
        let versions = self.history(id)?;
        let mut value = versions
            .iter()
            .find(|r| r.revision == revision)
            .ok_or("历史版本不存在。")?
            .value
            .clone();
        let current = heads(&versions);
        value.path.clone_from(&current[0].value.path);
        value.file_key.clone_from(&current[0].value.file_key);
        self.append(
            "items",
            id,
            current.iter().map(|v| v.revision.clone()).collect(),
            value,
        )?;
        Ok(())
    }
    #[cfg(test)]
    pub fn collection(&self, name: &str, remove: Option<&str>) -> Result<()> {
        self.folder(name, remove, None)
    }
    pub fn folder(&self, name: &str, remove: Option<&str>, parent: Option<&str>) -> Result<()> {
        if name.trim().is_empty() || name.len() > 256 {
            return Err("集合名称为空或过长。".into());
        }
        let snapshot = self.snapshot(false)?;
        if let Some(parent) = parent {
            if !snapshot
                .collections
                .iter()
                .any(|c| c.id == parent && !c.value.removed)
            {
                return Err("上级文件夹不存在。".into());
            }
        }
        let (key, parents) = if let Some(key) = remove {
            let records = self.versions::<Collection>("collections")?;
            let versions = records.get(key).ok_or("集合不存在。")?;
            (
                key.into(),
                heads(versions).iter().map(|v| v.revision.clone()).collect(),
            )
        } else {
            (id(), vec![])
        };
        let parent = if let Some(remove) = remove {
            snapshot
                .collections
                .iter()
                .find(|c| c.id == remove)
                .and_then(|c| c.value.parent.clone())
        } else {
            parent.map(String::from)
        };
        self.append(
            "collections",
            &key,
            parents,
            Collection {
                name: name.trim().into(),
                removed: remove.is_some(),
                parent,
            },
        )?;
        Ok(())
    }
    pub fn item_path(&self, id: &str) -> Result<PathBuf> {
        let versions = self.history(id)?;
        safe_path(&self.root, &heads(&versions)[0].value.path, true)
    }
    pub fn relink(&self, id: &str, path: &Path) -> Result<()> {
        let absolute = path.canonicalize().map_err(io)?;
        let relative = self.relative(&absolute)?;
        safe_path(&self.root, &relative, true)?;
        pdf_hash(&absolute)?;
        let snapshot = self.snapshot(false)?;
        if snapshot
            .items
            .iter()
            .any(|r| r.record.id != id && r.record.value.path == relative)
        {
            return Err("该原件已属于另一条目。".into());
        }
        let versions = self.history(id)?;
        let h = heads(&versions);
        if h.len() != 1 {
            return Err("请先解决资料的同步冲突。".into());
        }
        let mut value = h[0].value.clone();
        value.path = relative;
        value.file_key = file_key(&absolute);
        self.append("items", id, vec![h[0].revision.clone()], value)?;
        Ok(())
    }
    fn copy_verified(&self, source: &Path, target: &Path, expected: &(String, u64)) -> Result<()> {
        let mut input = File::open(source).map_err(io)?;
        let mut output = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(target)
            .map_err(io)?;
        let result = std::io::copy(&mut input, &mut output)
            .and_then(|_| output.sync_all())
            .map_err(io)
            .and_then(|_| {
                if &pdf_hash(target)? == expected {
                    Ok(())
                } else {
                    Err("文件复制期间发生变化，已取消。".into())
                }
            });
        drop(output);
        if result.is_err() {
            let _ = fs::remove_file(target);
        }
        result
    }
    fn duplicate(&self, hash: &(String, u64)) -> Result<bool> {
        for row in self
            .snapshot(false)?
            .items
            .iter()
            .filter(|r| !r.missing && r.size == hash.1)
        {
            if pdf_hash(&self.item_path(&row.record.id)?)? == *hash {
                return Ok(true);
            }
        }
        Ok(false)
    }
    pub fn import_pdf(&self, source: &Path) -> Result<ImportResult> {
        let hash = pdf_hash(source)?;
        if self.duplicate(&hash)? {
            return Ok(ImportResult {
                imported: 0,
                duplicates: 1,
            });
        }
        let original = source
            .file_name()
            .and_then(|v| v.to_str())
            .ok_or("文件名无法表示，请先改名。")?;
        let stem = source
            .file_stem()
            .and_then(|v| v.to_str())
            .unwrap_or("文档");
        let mut relative = original.to_string();
        let mut suffix = 1;
        while self.root.join(&relative).exists() {
            relative = format!("{stem} ({suffix}).pdf");
            suffix += 1;
        }
        let target = safe_path(&self.root, &relative, false)?;
        self.copy_verified(source, &target, &hash)?;
        let result = self.append(
            "items",
            &id(),
            vec![],
            Item {
                path: relative,
                title: stem.into(),
                status: "unread".into(),
                file_key: file_key(&target),
                ..Default::default()
            },
        );
        if let Err(error) = result {
            let _ = fs::remove_file(target);
            return Err(error);
        }
        Ok(ImportResult {
            imported: 1,
            duplicates: 0,
        })
    }
    pub fn export(&self, parent: &Path, selected: &[String]) -> Result<PathBuf> {
        let parent = parent.canonicalize().map_err(io)?;
        if parent.starts_with(&self.root) {
            return Err("请选择文档库外的导出位置，避免把备份再次收入库。".into());
        }
        let snapshot = self.snapshot(false)?;
        let rows: Vec<_> = snapshot
            .items
            .iter()
            .filter(|r| selected.is_empty() || selected.contains(&r.record.id))
            .collect();
        if rows.is_empty()
            || (!selected.is_empty() && rows.len() != selected.iter().collect::<HashSet<_>>().len())
        {
            return Err("没有可导出的条目，或选择已失效。".into());
        }
        if rows.iter().any(|r| r.missing || r.conflicts > 0) {
            return Err("存在缺失原件或同步冲突，已取消备份；请先恢复原件或选择资料版本。".into());
        }
        let key = id();
        let stage = parent.join(format!(".SmartReader-{key}.partial"));
        fs::create_dir(&stage).map_err(io)?;
        let mut created = Vec::new();
        let result = (|| {
            fs::create_dir(stage.join("files")).map_err(io)?;
            let mut items = Vec::new();
            for row in rows {
                let path = self.item_path(&row.record.id)?;
                let hash = pdf_hash(&path)?;
                let relative = format!("files/{}.pdf", row.record.id);
                let destination = stage.join(&relative);
                self.copy_verified(&path, &destination, &hash)?;
                created.push(destination);
                let mut value = row.record.value.clone();
                value.path = relative;
                value.file_key.clear();
                items.push(PortableItem {
                    id: row.record.id.clone(),
                    value,
                    sha256: hash.0,
                    size: hash.1,
                });
            }
            let package = Package {
                format: "smartreader-library".into(),
                version: 1,
                items,
                collections: snapshot.collections,
            };
            let manifest = stage.join("library.json");
            write_new(&manifest, &json_bytes(&package)?)?;
            created.push(manifest);
            let destination = parent.join(format!("SmartReader-library-{key}"));
            if destination.exists() {
                return Err("导出目标已存在，未覆盖。".into());
            }
            fs::rename(&stage, &destination).map_err(io)?;
            Ok(destination)
        })();
        if result.is_err() {
            for file in created.into_iter().rev() {
                let _ = fs::remove_file(file);
            }
            let _ = fs::remove_dir(stage.join("files"));
            let _ = fs::remove_dir(stage);
        }
        result
    }
    pub fn package_paths(root: &Path) -> Result<Vec<PathBuf>> {
        let root = root.canonicalize().map_err(io)?;
        let package: Package =
            read_json(&safe_path(&root, "library.json", true)?, 16 * 1024 * 1024)?;
        if package.format != "smartreader-library"
            || package.version != 1
            || package.items.len() > MAX_ITEMS
        {
            return Err("不支持的文档库包。".into());
        }
        package
            .items
            .iter()
            .map(|r| safe_path(&root, &r.value.path, true))
            .collect()
    }
    pub fn inspect_package(root: &Path) -> Result<Package> {
        let root = root.canonicalize().map_err(io)?;
        let package: Package =
            read_json(&safe_path(&root, "library.json", true)?, 16 * 1024 * 1024)?;
        if package.format != "smartreader-library"
            || package.version != 1
            || package.items.len() > MAX_ITEMS
            || package.collections.len() > 1000
        {
            return Err("不支持的文档库包或条目过多。".into());
        }
        let collections: HashSet<_> = package.collections.iter().map(|c| &c.id).collect();
        if collections.len() != package.collections.len()
            || package.collections.iter().any(|c| {
                !valid_id(&c.id) || c.value.name.len() > 256 || c.value.name.trim().is_empty()
            })
        {
            return Err("导入包的集合资料不合法。".into());
        }
        for folder in &package.collections {
            let mut seen = HashSet::new();
            let mut next = Some(folder.id.as_str());
            while let Some(id) = next {
                if !seen.insert(id) {
                    return Err("导入包的文件夹包含循环。".into());
                }
                next = package
                    .collections
                    .iter()
                    .find(|c| c.id == id)
                    .ok_or("导入包的上级文件夹不存在。")?
                    .value
                    .parent
                    .as_deref();
            }
        }
        let mut ids = HashSet::new();
        let mut paths = HashSet::new();
        let mut total = 0_u64;
        for row in &package.items {
            validate_item(&row.value)?;
            if !valid_id(&row.id)
                || !ids.insert(&row.id)
                || !paths.insert(row.value.path.to_lowercase())
                || row.value.path.starts_with('.')
                || !row.value.path.to_ascii_lowercase().ends_with(".pdf")
                || row
                    .value
                    .collections
                    .iter()
                    .any(|c| !collections.contains(c))
            {
                return Err("导入包含重复标识、重复路径或未知集合。".into());
            }
            total = total.checked_add(row.size).ok_or("导入包过大。")?;
            if total > 64 * 1024 * 1024 * 1024 {
                return Err("导入包超过 64 GiB 限制。".into());
            }
            if pdf_hash(&safe_path(&root, &row.value.path, true)?)?
                != (row.sha256.clone(), row.size)
            {
                return Err("导入包原件的 SHA-256 或大小校验失败；没有写入任何文件。".into());
            }
        }
        Ok(package)
    }
    pub fn import_package(&self, source: &Path) -> Result<ImportResult> {
        let source = source.canonicalize().map_err(io)?;
        let package = Self::inspect_package(&source)?;
        let mut report = ImportResult::default();
        let mut incoming = Vec::new();
        let mut hashes = HashSet::new();
        for row in package.items {
            let hash = (row.sha256.clone(), row.size);
            if !hashes.insert(hash.clone()) || self.duplicate(&hash)? {
                report.duplicates += 1;
            } else {
                incoming.push(row);
            }
        }
        if incoming.is_empty() {
            return Ok(report);
        }
        let mut created = Vec::new();
        let mut directories = Vec::new();
        let result = (|| {
            let collection_ids: BTreeMap<_, _> = package
                .collections
                .iter()
                .map(|c| (c.id.clone(), id()))
                .collect();
            for collection in package.collections {
                let key = collection_ids[&collection.id].clone();
                let mut value = collection.value;
                value.parent = value.parent.map(|p| collection_ids[&p].clone());
                let record = self.append("collections", &key, vec![], value)?;
                let directory = self.root.join(".smartreader/collections").join(&key);
                created.push(directory.join(format!("{}.json", record.revision)));
                directories.push(directory);
            }
            for row in incoming {
                let key = id();
                let filename = format!("import-{key}.pdf");
                let destination = safe_path(&self.root, &filename, false)?;
                self.copy_verified(
                    &safe_path(&source, &row.value.path, true)?,
                    &destination,
                    &(row.sha256, row.size),
                )?;
                created.push(destination.clone());
                let mut value = row.value;
                value.path = filename;
                value.file_key = file_key(&destination);
                value.collections = value
                    .collections
                    .iter()
                    .map(|c| collection_ids[c].clone())
                    .collect();
                let record = self.append("items", &key, vec![], value)?;
                let directory = self.root.join(".smartreader/items").join(&key);
                created.push(directory.join(format!("{}.json", record.revision)));
                directories.push(directory);
                report.imported += 1;
            }
            Ok(())
        })();
        if let Err(error) = result {
            for file in created.into_iter().rev() {
                let _ = fs::remove_file(file);
            }
            for directory in directories.into_iter().rev() {
                let _ = fs::remove_dir(directory);
            }
            return Err(error);
        }
        Ok(report)
    }
}
