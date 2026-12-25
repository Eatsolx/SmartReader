use super::{
    model::*,
    vault::{self, Vault},
    Library,
};
use std::{
    fs,
    path::{Path, PathBuf},
};

struct Sandbox(PathBuf);
impl Sandbox {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("smartreader-library-test-{}", vault::id()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
    fn directory(&self, name: &str) -> PathBuf {
        let path = self.0.join(name);
        fs::create_dir_all(&path).unwrap();
        path
    }
    fn pdf(&self, directory: &str, name: &str, content: &[u8]) -> PathBuf {
        let path = self.directory(directory).join(name);
        fs::write(&path, content).unwrap();
        path
    }
    fn vault(&self, name: &str) -> Vault {
        Vault::attach(&self.directory(name)).unwrap()
    }
}
// Only removes this test's freshly created, uniquely named sandbox.
impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn first(vault: &Vault) -> LibraryItem {
    vault.snapshot(false).unwrap().items.remove(0)
}
fn manifest(path: &Path) -> Package {
    serde_json::from_slice(&fs::read(path.join("library.json")).unwrap()).unwrap()
}
fn write_manifest(path: &Path, package: &Package) {
    fs::write(
        path.join("library.json"),
        serde_json::to_vec_pretty(package).unwrap(),
    )
    .unwrap();
}

#[test]
fn partial_browse_skips_entire_pending_history_and_defers_discovery() {
    let s = Sandbox::new();
    let vault = s.vault("library");
    s.pdf("library", "pending.pdf", b"%PDF-a");
    let original = vault.snapshot(true).unwrap().items.remove(0).record;
    let mut value = original.value.clone();
    value.trashed = true;
    vault
        .update(&original.id, &original.revision, value)
        .unwrap();
    let revision = first(&vault).record.revision;
    let sidecar = vault
        .root
        .join(".smartreader/items")
        .join(&original.id)
        .join(format!("{revision}.json"));
    let available = s
        .pdf("library", "available.pdf", b"%PDF-b")
        .canonicalize()
        .unwrap();
    vault.snapshot(true).unwrap();
    s.pdf("library", "new.pdf", b"%PDF-c");
    let (partial, pending) = vault
        .browse(true, |path, _| path == sidecar || path == available)
        .unwrap();
    assert_eq!(pending, [sidecar]);
    assert_eq!(partial.pending, 1);
    assert_eq!(partial.items.len(), 1);
    assert!(partial.items[0].cloud_only);
    assert_eq!(partial.items[0].record.value.path, "available.pdf");
    assert_eq!(vault.snapshot(false).unwrap().items.len(), 2);
    let full = vault.snapshot(true).unwrap();
    assert_eq!(full.items.len(), 3);
    assert!(full
        .items
        .iter()
        .any(|i| i.record.id == original.id && i.record.value.trashed));
}

#[test]
fn portable_round_trip_preserves_bytes_metadata_collections_and_trash() {
    let s = Sandbox::new();
    let a = s.vault("original");
    let b = s.vault("restored");
    let bytes = b"%PDF-1.7\noriginal binary bytes\0\xff\x80";
    let source = s.pdf("source", "论文 中文.pdf", bytes);
    assert_eq!(a.import_pdf(&source).unwrap().imported, 1);
    a.collection("机器学习", None).unwrap();
    let collection = a.snapshot(false).unwrap().collections.remove(0).id;
    let row = first(&a);
    let mut value = row.record.value.clone();
    value.title = "阅读 <资料>".into();
    value.authors = "甲；乙".into();
    value.year = "2026".into();
    value.doi = "10.1000/example".into();
    value.tags = vec!["重要".into(), "多模态".into()];
    value.collections = vec![collection];
    value.notes = "# 笔记\n原样保留 ✓".into();
    value.status = "done".into();
    value.favorite = true;
    value.trashed = true;
    a.update(&row.record.id, &row.record.revision, value.clone())
        .unwrap();
    let package = a.export(&s.directory("exports"), &[]).unwrap();
    assert_eq!(b.import_package(&package).unwrap().imported, 1);
    let restored = first(&b);
    assert_eq!(
        fs::read(b.item_path(&restored.record.id).unwrap()).unwrap(),
        bytes
    );
    assert_eq!(restored.record.value.title, value.title);
    assert_eq!(restored.record.value.notes, value.notes);
    assert_eq!(restored.record.value.tags, value.tags);
    assert_eq!(restored.record.value.authors, value.authors);
    assert_eq!(restored.record.value.year, value.year);
    assert_eq!(restored.record.value.doi, value.doi);
    assert_eq!(restored.record.value.status, "done");
    assert!(restored.record.value.favorite && restored.record.value.trashed);
    let collections = b.snapshot(false).unwrap().collections;
    assert_eq!(collections[0].value.name, "机器学习");
    assert_eq!(
        restored.record.value.collections,
        vec![collections[0].id.clone()]
    );
    assert_eq!(b.import_package(&package).unwrap().duplicates, 1);
    assert_eq!(
        b.snapshot(false).unwrap().collections.len(),
        1,
        "duplicate import must not create empty duplicate collections"
    );
    assert_eq!(
        fs::read(source).unwrap(),
        bytes,
        "source is never moved or modified"
    );
}

#[test]
fn same_names_never_overwrite_and_identical_content_is_not_duplicated() {
    let s = Sandbox::new();
    let vault = s.vault("vault");
    let a = s.pdf("a", "same.pdf", b"%PDF-1.7\none");
    let b = s.pdf("b", "same.pdf", b"%PDF-1.7\ntwo");
    vault.import_pdf(&a).unwrap();
    vault.import_pdf(&b).unwrap();
    assert_eq!(
        fs::read(vault.root.join("same.pdf")).unwrap(),
        fs::read(a).unwrap()
    );
    assert_eq!(
        fs::read(vault.root.join("same (1).pdf")).unwrap(),
        fs::read(&b).unwrap()
    );
    assert_eq!(vault.import_pdf(&b).unwrap().duplicates, 1);
    assert_eq!(vault.snapshot(true).unwrap().items.len(), 2);
}

#[test]
fn finder_rename_is_tracked_without_reading_or_reimporting_pdf() {
    let s = Sandbox::new();
    let vault = s.vault("vault");
    let path = vault.root.join("before.pdf");
    fs::write(&path, b"%PDF-1.7\nname").unwrap();
    let before = vault.snapshot(true).unwrap().items.remove(0);
    fs::create_dir(vault.root.join("subfolder")).unwrap();
    fs::rename(&path, vault.root.join("subfolder/after.pdf")).unwrap();
    let after = vault.snapshot(true).unwrap();
    assert_eq!(after.items.len(), 1);
    assert_eq!(after.items[0].record.id, before.record.id);
    assert_eq!(after.items[0].record.value.path, "subfolder/after.pdf");
    assert!(!after.items[0].missing);
    assert_eq!(vault.history(&before.record.id).unwrap().len(), 2);
}

#[test]
fn restoring_metadata_after_finder_rename_keeps_the_current_original_location() {
    let s = Sandbox::new();
    let vault = s.vault("vault");
    fs::write(vault.root.join("old.pdf"), b"%PDF-1.7\nunchanged original").unwrap();
    let before = vault.snapshot(true).unwrap().items.remove(0).record;
    let mut changed = before.value.clone();
    changed.notes = "new metadata".into();
    vault.update(&before.id, &before.revision, changed).unwrap();
    fs::rename(vault.root.join("old.pdf"), vault.root.join("renamed.pdf")).unwrap();
    vault.snapshot(true).unwrap();
    vault.restore_version(&before.id, &before.revision).unwrap();
    let restored = first(&vault);
    assert_eq!(restored.record.value.path, "renamed.pdf");
    assert_eq!(restored.record.value.notes, before.value.notes);
    assert!(!restored.missing);
    assert_eq!(
        fs::read(vault.item_path(&before.id).unwrap()).unwrap(),
        b"%PDF-1.7\nunchanged original"
    );
}

#[test]
fn missing_original_blocks_backup_and_relink_and_trash_are_reversible() {
    let s = Sandbox::new();
    let vault = s.vault("vault");
    let source = s.pdf("source", "test.pdf", b"%PDF-1.7\noriginal");
    vault.import_pdf(&source).unwrap();
    let row = first(&vault);
    let path = vault.item_path(&row.record.id).unwrap();
    fs::remove_file(&path).unwrap();
    assert!(first(&vault).missing);
    let exports = s.directory("exports");
    assert!(vault.export(&exports, &[]).is_err());
    assert_eq!(fs::read_dir(&exports).unwrap().count(), 0);
    assert!(
        vault.relink(&row.record.id, &source).is_err(),
        "cannot link outside the chosen vault"
    );
    let restored = vault.root.join("restored.pdf");
    fs::copy(&source, &restored).unwrap();
    vault.relink(&row.record.id, &restored).unwrap();
    let row = first(&vault);
    let mut value = row.record.value.clone();
    value.trashed = true;
    vault
        .update(&row.record.id, &row.record.revision, value)
        .unwrap();
    assert!(restored.exists());
    let row = first(&vault);
    let mut value = row.record.value.clone();
    value.trashed = false;
    vault
        .update(&row.record.id, &row.record.revision, value)
        .unwrap();
    assert!(restored.exists());
    assert_eq!(vault.snapshot(true).unwrap().items.len(), 1);
}

#[test]
fn metadata_is_append_only_stale_edits_fail_and_conflicting_versions_survive() {
    let s = Sandbox::new();
    let vault = s.vault("vault");
    vault
        .import_pdf(&s.pdf("source", "test.pdf", b"%PDF-1.7\nbody"))
        .unwrap();
    let base = first(&vault).record;
    let mut changed = base.value.clone();
    changed.notes = "设备 A".into();
    vault.update(&base.id, &base.revision, changed).unwrap();
    assert!(vault
        .update(&base.id, &base.revision, base.value.clone())
        .is_err());
    let mut branch = base.clone();
    branch.revision = vault::id();
    branch.parents = vec![base.revision.clone()];
    branch.updated += 1;
    branch.value.notes = "设备 B".into();
    let branch_file = vault.root.join(format!(
        ".smartreader/items/{}/{}.json",
        branch.id, branch.revision
    ));
    fs::write(&branch_file, serde_json::to_vec(&branch).unwrap()).unwrap();
    let conflicted = first(&vault);
    assert_eq!(conflicted.conflicts, 1);
    assert!(vault
        .update(&base.id, &conflicted.record.revision, base.value.clone())
        .is_err());
    vault.restore_version(&base.id, &branch.revision).unwrap();
    assert_eq!(first(&vault).conflicts, 0);
    assert_eq!(first(&vault).record.value.notes, "设备 B");
    assert_eq!(vault.history(&base.id).unwrap().len(), 4);
    assert!(branch_file.exists());
}

#[test]
fn damaged_bundle_is_rejected_before_any_import_write() {
    let s = Sandbox::new();
    let a = s.vault("a");
    let b = s.vault("b");
    a.import_pdf(&s.pdf("source1", "one.pdf", b"%PDF-1.7\none"))
        .unwrap();
    a.import_pdf(&s.pdf("source2", "two.pdf", b"%PDF-1.7\ntwo"))
        .unwrap();
    let package = a.export(&s.directory("exports"), &[]).unwrap();
    let data = manifest(&package);
    fs::write(
        package.join(&data.items[1].value.path),
        b"%PDF-1.7\nCORRUPT",
    )
    .unwrap();
    assert!(b.import_package(&package).unwrap_err().contains("校验"));
    assert!(b.snapshot(true).unwrap().items.is_empty());
    assert_eq!(
        fs::read_dir(b.root.join(".smartreader/items"))
            .unwrap()
            .count(),
        0
    );
}

#[test]
fn package_paths_versions_and_collection_references_are_untrusted() {
    let s = Sandbox::new();
    let a = s.vault("a");
    let b = s.vault("b");
    a.import_pdf(&s.pdf("source", "test.pdf", b"%PDF-1.7\nbody"))
        .unwrap();
    let package = a.export(&s.directory("exports"), &[]).unwrap();
    let mut data = manifest(&package);
    let original = data.items[0].value.path.clone();
    for evil in [
        "../outside.pdf",
        "/etc/passwd",
        "files/../../outside.pdf",
        "files\\..\\outside.pdf",
        ".smartreader/item.pdf",
    ] {
        data.items[0].value.path = evil.into();
        write_manifest(&package, &data);
        assert!(b.import_package(&package).is_err(), "{evil}");
        assert!(b.snapshot(false).unwrap().items.is_empty());
    }
    data.items[0].value.path = original;
    data.version = 99;
    write_manifest(&package, &data);
    assert!(b.import_package(&package).is_err());
    data.version = 1;
    data.items[0].value.collections = vec!["unknown".into()];
    write_manifest(&package, &data);
    assert!(b.import_package(&package).is_err());
}

#[cfg(unix)]
#[test]
fn scanner_and_bundle_never_follow_symbolic_links() {
    use std::os::unix::fs::symlink;
    let s = Sandbox::new();
    let a = s.vault("a");
    let b = s.vault("b");
    let source = s.pdf("outside", "secret.pdf", b"%PDF-1.7\nprivate");
    symlink(&source, a.root.join("linked.pdf")).unwrap();
    assert!(a.snapshot(true).unwrap().items.is_empty());
    a.import_pdf(&source).unwrap();
    let package = a.export(&s.directory("exports"), &[]).unwrap();
    let data = manifest(&package);
    let path = package.join(&data.items[0].value.path);
    fs::remove_file(&path).unwrap();
    symlink(&source, &path).unwrap();
    assert!(b.import_package(&package).is_err());
    let c = s.directory("c");
    symlink(s.directory("foreign-metadata"), c.join(".smartreader")).unwrap();
    assert!(Vault::attach(&c).is_err());
}

#[test]
fn recent_libraries_migrate_reorder_and_forget_without_touching_originals() {
    let s = Sandbox::new();
    let config = s.0.join("library-root.json");
    let a = s.vault("论文 A").root;
    let b = s.vault("论文 B").root;
    let pdf = s.pdf("论文 A", "test.pdf", b"%PDF-1.7\noriginal");
    super::write_config(&config, &a).unwrap();
    let service = Library::new(config.clone());
    let mut state = service.state.lock().unwrap();
    assert_eq!(state.recent, [a.clone()]);
    assert!(state.reopen(&b).is_err());
    state.attach(&b).unwrap();
    state.reopen(&a).unwrap();
    assert_eq!(state.recent, [a.clone(), b.clone()]);
    state.forget(&a).unwrap();
    assert_eq!(state.vault().unwrap().root, a);
    assert_eq!(fs::read(pdf).unwrap(), b"%PDF-1.7\noriginal");
    let restarted = Library::new(config);
    let mut state = restarted.state.lock().unwrap();
    assert_eq!(state.recent, [b.clone()]);
    assert!(state.reopen(&a).is_err());
    state.reopen(&b).unwrap();
}

#[test]
fn unavailable_recent_library_keeps_current_root_and_unwritable_list_falls_back() {
    let s = Sandbox::new();
    let config = s.0.join("library-root.json");
    let service = Library::new(config.clone());
    let mut state = service.state.lock().unwrap();
    state.recent_file = s.0.join("nonexistent/recent-libraries.json");
    let a = s.vault("a").root;
    let b = s.vault("b").root;
    state.attach(&a).unwrap();
    state.attach(&b).unwrap();
    assert!(s.0.join("recent-libraries.json").is_file());
    fs::rename(&a, s.0.join("moved")).unwrap();
    assert!(state.reopen(&a).is_err());
    assert_eq!(state.vault().unwrap().root, b);
    assert_eq!(Library::new(config).state.lock().unwrap().root, Some(b));
    assert!(!a.exists());
}

#[test]
fn library_root_and_ordinary_sidecars_survive_restart_and_whole_folder_move() {
    let s = Sandbox::new();
    let root = s.directory("vault");
    let config = s.0.join("library-root.json");
    let service = Library::new(config.clone());
    service.state.lock().unwrap().attach(&root).unwrap();
    let vault = service.state.lock().unwrap().vault().unwrap();
    vault
        .import_pdf(&s.pdf("source", "a.pdf", b"%PDF-1.7\nbody"))
        .unwrap();
    let id = first(&vault).record.id;
    drop(service);
    let service = Library::new(config);
    assert_eq!(
        first(&service.state.lock().unwrap().vault().unwrap())
            .record
            .id,
        id
    );
    let moved = s.0.join("iCloud-like-move");
    fs::rename(root, &moved).unwrap();
    assert!(service.state.lock().unwrap().vault().is_err());
    service.state.lock().unwrap().attach(&moved).unwrap();
    let restored = service.state.lock().unwrap().vault().unwrap();
    assert_eq!(first(&restored).record.id, id);
    assert!(!first(&restored).missing);
}

#[test]
fn javascript_cannot_change_original_paths_and_backup_cannot_recurse_into_vault() {
    let s = Sandbox::new();
    let vault = s.vault("vault");
    vault
        .import_pdf(&s.pdf("source", "a.pdf", b"%PDF-1.7\nbody"))
        .unwrap();
    let row = first(&vault);
    let mut value = row.record.value.clone();
    value.path = "../../secret.pdf".into();
    value.file_key = "forged".into();
    vault
        .update(&row.record.id, &row.record.revision, value)
        .unwrap();
    assert_eq!(first(&vault).record.value.path, "a.pdf");
    assert_eq!(
        first(&vault).record.value.file_key,
        row.record.value.file_key
    );
    assert!(vault.export(&vault.root, &[]).is_err());
}

#[test]
fn logical_folder_hierarchy_roundtrips_without_creating_or_moving_disk_folders() {
    let s = Sandbox::new();
    let a = s.vault("a");
    let b = s.vault("b");
    let bytes = b"%PDF-1.7\noriginal bytes";
    a.import_pdf(&s.pdf("source", "original.pdf", bytes))
        .unwrap();
    a.folder("Research", None, None).unwrap();
    let parent = a.snapshot(false).unwrap().collections[0].id.clone();
    a.folder("Reading", None, Some(&parent)).unwrap();
    let child = a
        .snapshot(false)
        .unwrap()
        .collections
        .into_iter()
        .find(|c| c.value.parent.is_some())
        .unwrap();
    assert!(!a.root.join("Research").exists());
    assert!(!a.root.join("Reading").exists());
    let row = first(&a);
    let mut value = row.record.value.clone();
    value.collections = vec![child.id.clone()];
    a.update(&row.record.id, &row.record.revision, value)
        .unwrap();
    let package = a.export(&s.directory("exports"), &[]).unwrap();
    b.import_package(&package).unwrap();
    let folders = b.snapshot(false).unwrap().collections;
    let restored_child = folders.iter().find(|c| c.value.name == "Reading").unwrap();
    let restored_parent = folders.iter().find(|c| c.value.name == "Research").unwrap();
    assert_eq!(
        restored_child.value.parent.as_deref(),
        Some(restored_parent.id.as_str())
    );
    assert_ne!(restored_parent.id, parent);
    assert_eq!(
        first(&b).record.value.collections,
        vec![restored_child.id.clone()]
    );
    a.folder("Research", Some(&parent), None).unwrap();
    assert!(!first(&a).record.value.trashed);
    assert_eq!(fs::read(a.root.join("original.pdf")).unwrap(), bytes);
    let legacy: Collection = serde_json::from_str(r#"{"name":"Legacy","removed":false}"#).unwrap();
    assert!(legacy.parent.is_none());
}

#[test]
fn index_only_trash_survives_refresh_and_never_touches_original_bytes() {
    let s = Sandbox::new();
    let a = s.vault("a");
    let bytes = b"%PDF-1.7\nkeep this original";
    a.import_pdf(&s.pdf("source", "paper.pdf", bytes)).unwrap();
    let row = first(&a).record;
    let mut value = row.value;
    value.trashed = true;
    a.update(&row.id, &row.revision, value).unwrap();
    for _ in 0..3 {
        let snapshot = a.snapshot(true).unwrap();
        assert_eq!(snapshot.items.len(), 1);
        assert!(snapshot.items[0].record.value.trashed);
        assert_eq!(fs::read(a.root.join("paper.pdf")).unwrap(), bytes);
    }
    assert_eq!(
        fs::read_dir(&a.root)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name() != ".smartreader")
            .count(),
        1
    );
}

#[test]
fn malformed_folder_hierarchies_are_rejected_before_any_import_write() {
    let s = Sandbox::new();
    let a = s.vault("a");
    let b = s.vault("b");
    a.import_pdf(&s.pdf("source", "p.pdf", b"%PDF-1.7\nbody"))
        .unwrap();
    a.folder("One", None, None).unwrap();
    assert!(a.folder("Invalid", None, Some("unknown")).is_err());
    let package = a.export(&s.directory("exports"), &[]).unwrap();
    let mut data = manifest(&package);
    let id = data.collections[0].id.clone();
    for parent in [id, "unknown".into()] {
        data.collections[0].value.parent = Some(parent);
        write_manifest(&package, &data);
        assert!(b.import_package(&package).is_err());
        assert!(b.snapshot(false).unwrap().items.is_empty());
        assert!(b.snapshot(false).unwrap().collections.is_empty());
    }
}
