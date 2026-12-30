//! Apply deltas to the verified source under the same lock as whole-package saves.
//! Never accept a stale revision or reconstruct an archive from display data.
use super::*;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Change {
    Put {
        variant: InkVariant,
    },
    Append {
        variants: Vec<InkVariant>,
    },
    Remove {
        character: String,
        variant_id: Option<String>,
    },
    Undo,
}

// One deletion can be undone in the current manager. Retain the original archive
// state as well as the strokes so undo also restores opaque v1 extensions.
pub(super) struct Undo {
    source: PathBuf,
    revision: u64,
    // Restoring a backup in place does not necessarily change _meta/revision.
    after: catalog::Stamp,
    original: InkPackage,
}
pub(super) static UNDO: Mutex<Option<Undo>> = Mutex::new(None);

pub(super) fn forget(dir: &Path, id: &str, revision: u64) -> Result<(), String> {
    let source = path_at(dir, id)?;
    let mut undo = UNDO.lock().map_err(|_| "字包撤销状态不可用")?;
    if undo
        .as_ref()
        .is_some_and(|u| u.source == source && u.revision == revision)
    {
        *undo = None;
    }
    Ok(())
}

pub(super) fn apply(
    dir: &Path,
    id: &str,
    revision: u64,
    change: Change,
    undo: &mut Option<Undo>,
) -> Result<InkSummary, String> {
    let source = path_at(dir, id)?;
    let current = catalog::stamp(dir, id)?;
    let mut pack = read_managed_package(dir, id)?;
    if pack.revision != revision {
        return Err("字包已改变，请重新打开字库后重试".into());
    }
    let mut before = None;
    match change {
        Change::Put { variant } => {
            if let Some(old) = pack.variants.iter_mut().find(|v| v.id == variant.id) {
                *old = variant;
            } else {
                pack.variants.push(variant);
            }
        }
        Change::Append { variants } => pack.variants.extend(variants),
        Change::Remove {
            character,
            variant_id,
        } => {
            let matches = |v: &InkVariant| {
                v.character == character && variant_id.as_ref().is_none_or(|id| id == &v.id)
            };
            if !pack.variants.iter().any(matches) {
                return Err("字形不存在，请重新打开字库后重试".into());
            }
            before = Some(pack.clone());
            pack.variants.retain(|v| !matches(v));
        }
        Change::Undo => {
            let prior = undo
                .as_ref()
                .filter(|u| u.source == source && u.revision == revision)
                .ok_or("没有可撤销的删除操作")?;
            if prior.after != current {
                return Err("字包已改变，请重新打开字库后重试".into());
            }
            pack = prior.original.clone();
            pack.revision = revision;
        }
    }
    if catalog::stamp(dir, id)? != current {
        return Err("字包已改变，请重新打开字库后重试".into());
    }
    let saved = save_at(dir, pack)?;
    let item = summary(&saved, &source);
    // The write has succeeded. If the source disappeared immediately afterwards,
    // do not report a failed save or allow undo against an unverified replacement.
    *undo = before.and_then(|original| {
        Some(Undo {
            source,
            revision: saved.revision,
            after: catalog::stamp(dir, id).ok()?,
            original,
        })
    });
    Ok(item)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Point;
    #[test]
    fn patch_preserves_other_writings_and_rejects_stale_updates() {
        let dir = std::env::temp_dir().join(fresh_id());
        let mut p = InkPackage {
            format: "inkfont".into(),
            version: 1,
            id: "test".into(),
            name: "字包".into(),
            revision: 0,
            variants: vec![],
            font_id: None,
            v1_state: None,
        };
        let mut undo = None;
        let mut v = InkVariant {
            id: "first".into(),
            character: "永".into(),
            width_mm: 20.,
            height_mm: 20.,
            advance_mm: 20.,
            canvas: None,
            strokes: vec![vec![Point { x: 1., y: 2. }]],
        };
        p.variants.push(v.clone());
        let saved = save_at(&dir, p).unwrap();
        let id = &saved.id;
        v.id = "second".into();
        let two = apply(
            &dir,
            id,
            1,
            Change::Append {
                variants: vec![v.clone()],
            },
            &mut undo,
        )
        .unwrap();
        assert_eq!(two.variant_counts, [2]);
        v.character = "字".into();
        assert!(apply(&dir, id, 1, Change::Put { variant: v.clone() }, &mut undo).is_err());
        let edited = apply(&dir, id, 2, Change::Put { variant: v }, &mut undo).unwrap();
        assert_eq!(edited.characters, ["永", "字"]);
        let one = apply(
            &dir,
            id,
            3,
            Change::Remove {
                character: "永".into(),
                variant_id: Some("first".into()),
            },
            &mut undo,
        )
        .unwrap();
        assert_eq!(one.characters, ["字"]);
        assert!(apply(&dir, id, 3, Change::Undo, &mut undo).is_err());
        let restored = apply(&dir, id, 4, Change::Undo, &mut undo).unwrap();
        assert_eq!(restored.characters, edited.characters);
        assert!(apply(&dir, id, 5, Change::Undo, &mut undo).is_err());
        let request = [("字".into(), 0), ("永".into(), 0)];
        let page = pages::read(&dir, id, 5, &request).unwrap();
        assert_eq!(page[0].id, "second");
        assert_eq!(page[1].id, "first");
        assert!(pages::read(&dir, id, 3, &request).is_err());
        assert!(pages::read(&dir, id, 5, &[("字".into(), 1)]).is_err());
        assert!(pages::read(&dir, id, 5, &vec![("字".into(), 0); 121]).is_err());
        assert!(pages::read(&dir, "../test", 5, &request).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
}
