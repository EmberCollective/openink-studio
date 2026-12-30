//! Run with `cargo test --release large_font_first_page -- --ignored --nocapture`.
use super::*;
use crate::model::Point;
use std::time::{Duration, Instant};

const ID: &str = "bench-10000";

// 10,000 characters, two variants for every fifth character, 7 × 12 points per variant.
fn fixture() -> InkPackage {
    let mut variants = Vec::with_capacity(12_000);
    for i in 0..10_000u32 {
        let character = char::from_u32(0x4e00 + i).unwrap().to_string();
        for variant in 0..=u32::from(i % 5 == 0) {
            let strokes = (0..7u32)
                .map(|stroke| {
                    let hash = i * 137 + stroke * 123 + variant * 53;
                    let ax = 1. + (hash % 357) as f64 / 67.;
                    let bx = 13. + (hash % 113) as f64 / 21.;
                    let ay = 2. + 2. * stroke as f64 + (hash % 83) as f64 / 70.;
                    let by = ay + (hash % 49) as f64 / 50. - 0.45;
                    (0..12)
                        .map(|k| {
                            let t = k as f64 / 11.;
                            let x = ax * (1. - t) + bx * t;
                            let y =
                                ay * (1. - t) + by * t + 0.35 * (t * 4. + (hash % 4) as f64).sin();
                            let (x, y) = if hash % 3 == 1 { (y, x) } else { (x, y) };
                            Point {
                                x: (x * 1000.).round() / 1000.,
                                y: (y * 1000.).round() / 1000.,
                            }
                        })
                        .collect()
                })
                .collect();
            variants.push(InkVariant {
                id: format!("g{i:05}-{variant}"),
                character: character.clone(),
                width_mm: 20.,
                height_mm: 20.,
                advance_mm: 20.,
                strokes,
                canvas: None,
            });
        }
    }
    InkPackage {
        format: "inkfont".into(),
        version: 1,
        id: ID.into(),
        name: "万字性能样本".into(),
        revision: 0,
        variants,
        font_id: None,
        v1_state: None,
    }
}

#[test]
#[ignore = "builds and indexes a 1,008,000-point font"]
fn large_font_first_page() {
    let dir = std::env::temp_dir().join(format!("inkfont-bench-{}", fresh_id()));
    let pack = fixture();
    let start = Instant::now();
    drop(save_at(&dir, pack).unwrap());
    let saved = start.elapsed();

    // As on reopen, keep only the persisted indexes and query through the production paths.
    let open = Instant::now();
    let list = list_at(&dir).unwrap();
    let listed = open.elapsed();
    let list_bytes = serde_json::to_vec(&list).unwrap().len();
    let item = &list[0];
    assert_eq!(item.characters.len(), 10_000);
    assert_eq!(item.variant_count, 12_000);
    let requests: Vec<_> = item.characters[..120]
        .iter()
        .map(|c| (c.clone(), 0))
        .collect();
    let read = Instant::now();
    let page = pages::read(&dir, ID, item.revision, &requests).unwrap();
    let fetched = read.elapsed();
    let encode = Instant::now();
    let page_bytes = serde_json::to_vec(&page).unwrap().len();
    let serialized = encode.elapsed();
    let first_page = open.elapsed();

    let last = item.characters.last().unwrap();
    let lookup = Instant::now();
    let tail = pages::read(&dir, ID, item.revision, &[(last.clone(), 0)]).unwrap();
    let last_lookup = lookup.elapsed();
    fs::remove_dir_all(dir).unwrap();
    assert_eq!(page.len(), requests.len());
    assert!(page
        .iter()
        .zip(&requests)
        .all(|(v, (c, _))| &v.character == c && v.id.ends_with("-0")));
    assert_eq!(tail[0].character, *last);
    println!("save + index {saved:?}, catalog {listed:?}, 120 glyphs {fetched:?}, page JSON {serialized:?}, last glyph {last_lookup:?}");
    println!(
        "first page {first_page:?}, catalog {list_bytes} B + glyphs {page_bytes} B = {} B",
        list_bytes + page_bytes
    );
    if !cfg!(debug_assertions) {
        assert!(
            first_page < Duration::from_millis(200),
            "first page took {first_page:?}"
        );
    }
}
