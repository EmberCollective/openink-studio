//! Disposable per-package index. Only the manager reads these rows. Mutations,
//! layout and export always use the authoritative, validated package.
use super::{
    catalog::{self, Stamp},
    fresh_id, path_at, read_managed_package, InkPackage, InkSummary, InkVariant, MAX_VARIANTS,
};
use rusqlite::{params, Connection, OpenFlags};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};

pub(super) fn path(dir: &Path, id: &str) -> PathBuf {
    dir.join("_catalog").join(format!("{id}.sqlite3"))
}

// Bind each checksum to the source and position, not just the JSON bytes.
// Moving a row with its checksum to a different writing must be a cache miss.
// Glyph JSON also contains the character, checked against the request in lookup.
fn row_digest(stamp: &[u8], id: &str, ordinal: Option<usize>, data: &[u8]) -> String {
    let mut hash = Sha256::new();
    hash.update(stamp);
    hash.update(id);
    // Package IDs contain no NUL. Reserve zero for the catalog, one and up for glyphs.
    hash.update([0]);
    hash.update(ordinal.map_or(0, |n| n as u64 + 1).to_le_bytes());
    hash.update(data);
    format!("{:x}", hash.finalize())
}

fn build(
    file: &Path,
    stamp: &Stamp,
    pack: &InkPackage,
    item: &InkSummary,
) -> Result<(), Box<dyn std::error::Error>> {
    let mut db = Connection::open(file)?;
    // Only a fully committed, closed temporary database is ever published.
    db.execute_batch("PRAGMA page_size=16384; PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;")?;
    let tx = db.transaction()?;
    tx.execute_batch(
        "CREATE TABLE catalog(stamp BLOB, revision TEXT, data BLOB, digest TEXT);
        CREATE TABLE glyphs(ch TEXT, ordinal INTEGER, data BLOB, digest TEXT,
            PRIMARY KEY(ch, ordinal)) WITHOUT ROWID;",
    )?;
    let data = serde_json::to_vec(item)?;
    let stamp = serde_json::to_vec(stamp)?;
    tx.execute(
        "INSERT INTO catalog VALUES(?,?,?,?)",
        params![
            stamp,
            pack.revision.to_string(),
            data,
            row_digest(&stamp, &pack.id, None, &data)
        ],
    )?;
    {
        let mut insert = tx.prepare("INSERT INTO glyphs VALUES(?,?,?,?)")?;
        let mut counts = HashMap::new();
        for v in &pack.variants {
            let n = counts.entry(&v.character).or_insert(0usize);
            let bytes = serde_json::to_vec(v)?;
            let digest = row_digest(&stamp, &pack.id, Some(*n), &bytes);
            insert.execute(params![v.character, *n as i64, bytes, digest])?;
            *n += 1;
        }
    }
    tx.commit()?;
    Ok(())
}

pub(super) fn store(dir: &Path, stamp: &Stamp, pack: &InkPackage, item: &InkSummary) {
    if fs::create_dir_all(dir.join("_catalog")).is_err() {
        return;
    }
    let target = path(dir, &pack.id);
    let tmp = target.with_extension(format!("{}.tmp", fresh_id()));
    if build(&tmp, stamp, pack, item).is_err() || fs::rename(&tmp, target).is_err() {
        let _ = fs::remove_file(tmp);
    }
}

fn open(dir: &Path, id: &str) -> Option<Connection> {
    Connection::open_with_flags(path(dir, id), OpenFlags::SQLITE_OPEN_READ_ONLY).ok()
}

fn checked<T: serde::de::DeserializeOwned>(
    row: &rusqlite::Row<'_>,
    stamp: &[u8],
    id: &str,
    ordinal: Option<usize>,
) -> rusqlite::Result<Option<T>> {
    let data = row.get_ref(0)?.as_blob()?;
    let digest: String = row.get(1)?;
    Ok(if row_digest(stamp, id, ordinal, data) == digest {
        serde_json::from_slice(data).ok()
    } else {
        None
    })
}

pub(super) fn summary(dir: &Path, id: &str, stamp: &Stamp) -> Option<InkSummary> {
    let db = open(dir, id)?;
    let stamp = serde_json::to_vec(stamp).ok()?;
    let mut item: InkSummary = db
        .query_row(
            "SELECT data,digest FROM catalog WHERE stamp=? AND length(data)<=524288",
            [&stamp],
            |row| checked(row, &stamp, id, None),
        )
        .ok()??;
    if item.id != id
        || item.characters.len() != item.variant_counts.len()
        || item.variant_count > MAX_VARIANTS
        || item.variant_counts.contains(&0)
        || item
            .variant_counts
            .iter()
            .try_fold(0usize, |a, n| a.checked_add(*n))?
            != item.variant_count
    {
        return None;
    }
    item.path = path_at(dir, id).ok()?.to_string_lossy().into_owned();
    Some(item)
}

fn lookup(
    dir: &Path,
    id: &str,
    stamp: &Stamp,
    revision: u64,
    requests: &[(String, usize)],
) -> Option<Vec<InkVariant>> {
    let db = open(dir, id)?;
    let stamp = serde_json::to_vec(stamp).ok()?;
    db.query_row(
        "SELECT 1 FROM catalog WHERE stamp=? AND revision=?",
        params![stamp, revision.to_string()],
        |_| Ok(()),
    )
    .ok()?;
    let mut find = db
        .prepare(
            "SELECT data,digest FROM glyphs WHERE ch=? AND ordinal=? AND length(data)<=16777216",
        )
        .ok()?;
    requests
        .iter()
        .map(|(ch, n)| {
            let v: InkVariant = find
                .query_row(params![ch, *n as i64], |row| {
                    checked(row, &stamp, id, Some(*n))
                })
                .ok()??;
            (v.character == *ch).then_some(v)
        })
        .collect()
}

pub(super) fn read(
    dir: &Path,
    id: &str,
    revision: u64,
    requests: &[(String, usize)],
) -> Result<Vec<InkVariant>, String> {
    if requests.len() > 120
        || requests
            .iter()
            .any(|(c, n)| c.chars().count() != 1 || *n >= MAX_VARIANTS)
    {
        return Err("字形请求超出范围".into());
    }
    let stamp = catalog::stamp(dir, id)?;
    if let Some(page) = lookup(dir, id, &stamp, revision, requests) {
        return Ok(page);
    }
    // Corruption, missing cache or read-only storage: fall back to verified source.
    let pack = read_managed_package(dir, id)?;
    if pack.revision != revision || catalog::stamp(dir, id)? != stamp {
        return Err("字包已改变，请重新打开字库后重试".into());
    }
    let mut groups = HashMap::<_, Vec<_>>::new();
    for v in &pack.variants {
        groups.entry(&v.character).or_default().push(v);
    }
    let result = requests
        .iter()
        .map(|(c, n)| {
            groups
                .get(c)
                .and_then(|vs| vs.get(*n))
                .map(|v| (*v).clone())
                .ok_or_else(|| "字形不存在，请重新打开字库后重试".to_owned())
        })
        .collect::<Result<_, _>>()?;
    store(
        dir,
        &stamp,
        &pack,
        &super::summary(&pack, &path_at(dir, id)?),
    );
    Ok(result)
}
