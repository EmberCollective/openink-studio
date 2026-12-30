//! Rebuildable directory summaries. The managed package and its revision remain
//! authoritative. The SQLite cache is disposable and shared with glyph pages.
use super::{
    draft_path, meta_path, path_at, read_managed_package, summary, InkPackage, InkSummary,
    ManagedMeta,
};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path, time::SystemTime};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct Stamp {
    draft: bool,
    bytes: u64,
    modified: SystemTime,
    created: Option<SystemTime>,
    // Also catch replacement/restoration tools that preserve length and mtime.
    #[cfg(unix)]
    changed: (i64, i64),
    revision: Option<u64>,
}

pub(super) fn metadata_revision(dir: &Path, id: &str) -> Result<Option<u64>, String> {
    let bytes = match fs::read(meta_path(dir, id)?) {
        Ok(data) => data,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let meta: ManagedMeta = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    Ok(Some(meta.revision))
}

pub(super) fn stamp(dir: &Path, id: &str) -> Result<Stamp, String> {
    let (draft, meta) = match fs::metadata(path_at(dir, id)?) {
        Ok(meta) => (false, meta),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let meta = fs::metadata(draft_path(dir, id)?).map_err(|_| "字包不存在")?;
            (true, meta)
        }
        Err(e) => return Err(e.to_string()),
    };
    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt;
    Ok(Stamp {
        draft,
        bytes: meta.len(),
        modified: meta.modified().map_err(|e| e.to_string())?,
        created: meta.created().ok(),
        #[cfg(unix)]
        changed: (meta.ctime(), meta.ctime_nsec()),
        revision: metadata_revision(dir, id)?,
    })
}

pub(super) fn remember(dir: &Path, path: &Path, package: &InkPackage) {
    // A missing or unwritable cache must never make a successful save fail.
    if let Ok(current) = stamp(dir, &package.id) {
        if current.draft == package.variants.is_empty()
            && current.revision == Some(package.revision)
        {
            super::pages::store(dir, &current, package, &summary(package, path));
        }
    }
}

pub(super) fn entry(dir: &Path, id: &str) -> Result<InkSummary, String> {
    let current = stamp(dir, id)?;
    if let Some(item) = super::pages::summary(dir, id, &current) {
        return Ok(item);
    }
    let package = read_managed_package(dir, id)?;
    let item = summary(&package, &path_at(dir, id)?);
    // Never associate the summary with a newer file if it changed during validation.
    if stamp(dir, id)? != current {
        return Err("字包已改变，请重新打开字库后重试".into());
    }
    super::pages::store(dir, &current, &package, &item);
    Ok(item)
}

#[cfg(test)]
mod tests {
    use super::super::{
        fresh_id, list_at, pages, save_at, write_legacy_openink_package, write_managed_revision,
        write_package,
    };
    use super::*;

    fn package() -> InkPackage {
        let variants = ["永", "A", "永"]
            .into_iter()
            .enumerate()
            .map(|(i, character)| {
                serde_json::json!({
                    "id": format!("v{i}"), "character": character,
                    "width_mm": 10, "height_mm": 10, "advance_mm": 10,
                    "strokes": [[{"x": 1, "y": 2}, {"x": 3, "y": 4}]]
                })
            })
            .collect::<Vec<_>>();
        serde_json::from_value(serde_json::json!({
            "format": "openink-font", "version": 1, "id": "test",
            "name": "测试", "revision": 0, "variants": variants
        }))
        .unwrap()
    }

    #[test]
    fn save_tracks_order_counts_revision_and_draft_transitions() {
        let dir = std::env::temp_dir().join(fresh_id());
        let mut saved = save_at(&dir, package()).unwrap();
        let id = saved.id.clone();
        let first = stamp(&dir, &id).unwrap();
        let cached = pages::summary(&dir, &id, &first).unwrap();
        assert_eq!(cached.characters, ["永", "A"]);
        assert_eq!(cached.variant_counts, [2, 1]);
        assert_eq!(cached.variant_count, 3);
        assert_eq!(cached.revision, 1);
        let variants = std::mem::take(&mut saved.variants);
        let mut draft = save_at(&dir, saved).unwrap();
        let current = stamp(&dir, &id).unwrap();
        assert!(current.draft);
        assert_ne!(current, first);
        let cached = pages::summary(&dir, &id, &current).unwrap();
        assert_eq!(cached.path, path_at(&dir, &id).unwrap().to_string_lossy());
        assert_eq!(cached.variant_count, 0);
        assert_eq!(cached.revision, 2);
        draft.variants = variants;
        save_at(&dir, draft).unwrap();
        assert!(!stamp(&dir, &id).unwrap().draft);
        let items = list_at(&dir).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].revision, 3);
        assert_eq!(items[0].variant_counts, [2, 1]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn cold_legacy_rebuild_respects_source_and_metadata_changes() {
        let dir = std::env::temp_dir().join(fresh_id());
        fs::create_dir_all(&dir).unwrap();
        let id = "copy";
        let path = path_at(&dir, id).unwrap();
        let mut input = package();
        input.revision = 17;
        write_legacy_openink_package(&path, &input).unwrap();
        let first = list_at(&dir).unwrap().pop().unwrap();
        assert_eq!(first.id, id);
        assert_eq!(first.revision, 17);
        assert_eq!(first.characters, ["永", "A"]);
        assert_eq!(first.variant_counts, [2, 1]);
        assert!(pages::summary(&dir, id, &stamp(&dir, id).unwrap()).is_some());
        write_managed_revision(&dir, id, 18).unwrap();
        let changed = stamp(&dir, id).unwrap();
        assert!(pages::summary(&dir, id, &changed).is_none());
        assert_eq!(entry(&dir, id).unwrap().revision, 18);
        input.name = "重新导入的字包".into();
        input.variants.pop();
        write_package(&path, &input).unwrap();
        assert_ne!(stamp(&dir, id).unwrap(), changed);
        let replacement = entry(&dir, id).unwrap();
        assert_eq!(replacement.name, input.name);
        assert_eq!(replacement.variant_counts, [1, 1]);
        fs::write(&path, b"invalid").unwrap();
        assert!(entry(&dir, id).is_err());
        fs::remove_file(path).unwrap();
        assert!(list_at(&dir).unwrap().is_empty());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn cache_write_failure_keeps_save_and_zip_priority() {
        let dir = std::env::temp_dir().join(fresh_id());
        fs::create_dir_all(&dir).unwrap();
        // A regular file blocks cache creation even when tests run with elevated privileges.
        fs::write(dir.join("_catalog"), b"occupied").unwrap();
        let saved = save_at(&dir, package()).unwrap();
        fs::create_dir_all(dir.join("_drafts")).unwrap();
        fs::write(draft_path(&dir, &saved.id).unwrap(), b"stale draft").unwrap();
        let items = list_at(&dir).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].variant_counts, [2, 1]);
        let rows = pages::read(&dir, &saved.id, saved.revision, &[("永".into(), 1)]).unwrap();
        assert_eq!(rows[0].id, "v2");
        assert_eq!(fs::read(dir.join("_catalog")).unwrap(), b"occupied");
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn read_only_index_directory_allows_uncached_page_reads() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(fresh_id());
        let saved = save_at(&dir, package()).unwrap();
        let cache = pages::path(&dir, &saved.id);
        fs::remove_file(&cache).unwrap();
        let folder = cache.parent().unwrap();
        let permissions = fs::metadata(folder).unwrap().permissions();
        fs::set_permissions(folder, fs::Permissions::from_mode(0o555)).unwrap();
        let page = pages::read(&dir, &saved.id, saved.revision, &[("永".into(), 1)]);
        fs::set_permissions(folder, permissions).unwrap();
        assert_eq!(page.unwrap()[0].id, "v2");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn invalid_v1_preserves_strict_validation_error_and_is_never_indexed() {
        use std::io::Write;
        use zip::{write::SimpleFileOptions, ZipWriter};
        let dir = std::env::temp_dir().join(fresh_id());
        fs::create_dir_all(&dir).unwrap();
        let path = path_at(&dir, "test").unwrap();
        let manifest = serde_json::json!({
            "format": "inkfont", "format_version": 1, "name": "测试",
            "font_id": "00000000-0000-4000-8000-000000000001",
            "members": { "index.json": { "bytes": 2, "sha256": "0".repeat(64) } }
        });
        let mut zip = ZipWriter::new(fs::File::create(&path).unwrap());
        zip.start_file("manifest.json", SimpleFileOptions::default())
            .unwrap();
        serde_json::to_writer(&mut zip, &manifest).unwrap();
        zip.start_file("index.json", SimpleFileOptions::default())
            .unwrap();
        zip.write_all(b"{}").unwrap();
        zip.finish().unwrap();
        assert!(entry(&dir, "test").unwrap_err().contains("SHA-256"));
        assert!(!pages::path(&dir, "test").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn missing_and_damaged_cache_rebuild_from_verified_archive() {
        let dir = std::env::temp_dir().join(fresh_id());
        let saved = save_at(&dir, package()).unwrap();
        let cache = pages::path(&dir, &saved.id);
        fs::remove_file(&cache).unwrap();
        let current = stamp(&dir, &saved.id).unwrap();
        assert_eq!(entry(&dir, &saved.id).unwrap().variant_count, 3);
        assert!(pages::summary(&dir, &saved.id, &current).is_some());
        fs::write(cache, b"invalid cache").unwrap();
        assert_eq!(entry(&dir, &saved.id).unwrap().variant_counts, [2, 1]);
        assert!(pages::summary(&dir, &saved.id, &current).is_some());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn damaged_single_writing_rebuilds_without_mixing_variants() {
        let dir = std::env::temp_dir().join(fresh_id());
        let saved = save_at(&dir, package()).unwrap();
        let id = &saved.id;
        let cache = pages::path(&dir, id);
        let archive = path_at(&dir, id).unwrap();
        let original = fs::read(&archive).unwrap();

        // A plausible writing for the same character must still fail its row checksum.
        let db = rusqlite::Connection::open(&cache).unwrap();
        let wrong = serde_json::to_vec(&saved.variants[0]).unwrap();
        assert_eq!(
            db.execute(
                "UPDATE glyphs SET data=? WHERE ch='永' AND ordinal=1",
                [wrong]
            )
            .unwrap(),
            1
        );
        drop(db);
        let requests = [
            ("A".into(), 0),
            ("永".into(), 1),
            ("永".into(), 0),
            ("永".into(), 1),
        ];
        let rows = pages::read(&dir, id, saved.revision, &requests).unwrap();
        assert_eq!(
            rows.iter().map(|v| v.id.as_str()).collect::<Vec<_>>(),
            ["v1", "v2", "v0", "v2"]
        );
        let db = rusqlite::Connection::open(&cache).unwrap();
        let repaired: Vec<u8> = db
            .query_row(
                "SELECT data FROM glyphs WHERE ch='永' AND ordinal=1",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&repaired).unwrap()["id"],
            "v2"
        );
        drop(db);
        assert_eq!(fs::read(archive).unwrap(), original);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn relocated_row_with_matching_digest_cannot_select_another_writing() {
        let dir = std::env::temp_dir().join(fresh_id());
        let saved = save_at(&dir, package()).unwrap();
        let db = rusqlite::Connection::open(pages::path(&dir, &saved.id)).unwrap();
        db.execute_batch(
            "UPDATE glyphs SET (data,digest) =
                (SELECT data,digest FROM glyphs WHERE ch='永' AND ordinal=0)
             WHERE ch='永' AND ordinal=1;",
        )
        .unwrap();
        drop(db);
        let rows = pages::read(&dir, &saved.id, saved.revision, &[("永".into(), 1)]).unwrap();
        assert_eq!(rows[0].id, "v2");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn undo_never_overwrites_an_external_replacement_with_the_same_revision() {
        use super::super::changes::{apply, Change};
        let dir = std::env::temp_dir().join(fresh_id());
        let saved = save_at(&dir, package()).unwrap();
        let mut undo = None;
        let removed = apply(
            &dir,
            &saved.id,
            saved.revision,
            Change::Remove {
                character: "A".into(),
                variant_id: None,
            },
            &mut undo,
        )
        .unwrap();
        let path = path_at(&dir, &saved.id).unwrap();
        let mut replacement = saved;
        replacement.name = "从备份恢复".into();
        write_package(&path, &replacement).unwrap();
        let bytes = fs::read(&path).unwrap();
        assert!(apply(&dir, &removed.id, removed.revision, Change::Undo, &mut undo).is_err());
        assert_eq!(fs::read(path).unwrap(), bytes);
        assert_eq!(
            metadata_revision(&dir, &removed.id).unwrap(),
            Some(removed.revision)
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn external_replacement_with_same_revision_invalidates_cached_writings() {
        let dir = std::env::temp_dir().join(fresh_id());
        let mut saved = save_at(&dir, package()).unwrap();
        let id = &saved.id;
        let requests = [("永".into(), 0)];
        let first = pages::read(&dir, id, saved.revision, &requests).unwrap();
        assert_eq!(first[0].id, "v0");
        saved.variants.remove(0);
        write_package(&path_at(&dir, id).unwrap(), &saved).unwrap();
        let replaced = pages::read(&dir, id, saved.revision, &requests).unwrap();
        assert_eq!(replaced[0].id, "v2");
        assert!(pages::read(&dir, id, saved.revision, &[("永".into(), 1)]).is_err());
        super::super::delete_at(&dir, id, saved.revision).unwrap();
        assert!(!pages::path(&dir, id).exists());
        assert!(pages::read(&dir, id, saved.revision, &requests).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
}
