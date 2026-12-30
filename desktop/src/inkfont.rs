//! Portable, bounded `.inkfont` stroke packages conforming to INKFONT.md v1,
//! with backward-compatible reading and conversion for legacy `openink-font` v1
//! and `inkstruct_font` 1.0 archives.
use crate::commands::blocking;
use crate::{
    glyphs::{Glyph, GlyphFont},
    inkfont_v1::{
        self, ConversionReport, DetectedFormat, OpenInkEditorCanvas, OpenInkEditorEntry,
        OpenInkEditorExtension, OriginalGlyphSnapshot, PackageV1, RoundtripState,
        WriteCandidateInput, WriteOptions, WritePackageInput, DEFAULT_FACE_HEIGHT_MM,
        OPENINK_EDITOR_EXT_PATH,
    },
    model::{Document, Stroke},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs::{self, File},
    hash::{BuildHasher, Hasher},
    io::Read,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};
#[cfg(test)]
use std::{collections::BTreeSet, fs::OpenOptions, io::Write};
use zip::ZipArchive;
#[cfg(test)]
use zip::{write::SimpleFileOptions, ZipWriter};

const LEGACY_MAX_BYTES: u64 = 100_000_000;
const LEGACY_MAX_POINTS: usize = 2_000_000;
const MAX_VARIANTS: usize = inkfont_v1::MAX_CANDIDATES;
static LOCK: Mutex<()> = Mutex::new(());
static NONCE: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct InkCanvas {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct InkVariant {
    pub id: String,
    pub character: String,
    pub width_mm: f64,
    pub height_mm: f64,
    pub advance_mm: f64,
    pub strokes: Vec<Stroke>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub canvas: Option<InkCanvas>,
}
impl InkVariant {
    fn glyph(&self) -> Glyph {
        Glyph {
            width_mm: self.width_mm,
            height_mm: self.height_mm,
            advance_mm: self.advance_mm,
            strokes: self.strokes.clone(),
        }
    }
    fn svg(&self) -> String {
        let mut glyph = self.glyph();
        if let Some(canvas) = &self.canvas {
            glyph.width_mm = canvas.width;
            glyph.height_mm = canvas.height;
            for p in glyph.strokes.iter_mut().flatten() {
                p.x -= canvas.x;
                p.y -= canvas.y;
            }
        }
        crate::import::svg_string(&Document {
            name: self.character.clone(),
            width_mm: glyph.width_mm.max(0.001),
            height_mm: glyph.height_mm,
            strokes: glyph.strokes,
        })
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct InkPackage {
    pub format: String,
    pub version: u32,
    pub id: String,
    pub name: String,
    pub revision: u64,
    pub variants: Vec<InkVariant>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub v1_state: Option<RoundtripState>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct InkSummary {
    pub id: String,
    pub name: String,
    pub path: String,
    pub characters: Vec<String>,
    pub variant_counts: Vec<usize>,
    pub variant_count: usize,
    pub revision: u64,
}
#[derive(Serialize, Deserialize)]
struct ManagedMeta {
    revision: u64,
}
fn directory() -> Result<PathBuf, String> {
    Ok(
        PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("LOCALAPPDATA unavailable")?)
            .join("OpenInkStudio/inkfonts"),
    )
}
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 100
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
fn fresh_id() -> String {
    format!(
        "{:x}-{:x}-{:x}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos(),
        std::process::id(),
        NONCE.fetch_add(1, Ordering::Relaxed)
    )
}
fn path_at(dir: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("字包 ID 无效".into());
    }
    Ok(dir.join(format!("{id}.inkfont")))
}
fn meta_path(dir: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("字包 ID 无效".into());
    }
    Ok(dir.join("_meta").join(format!("{id}.json")))
}
fn draft_path(dir: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("字包 ID 无效".into());
    }
    Ok(dir.join("_drafts").join(format!("{id}.json")))
}
fn validate(package: &InkPackage) -> Result<(), String> {
    let is_v1 = package.format == inkfont_v1::FORMAT_V1 && package.version == 1;
    let is_legacy = package.format == "openink-font" && package.version == 1;
    if !is_v1 && !is_legacy {
        return Err("不支持的 OpenInk 字包版本".into());
    }
    if !valid_id(&package.id) || package.name.trim().is_empty() {
        return Err("字包名称或 ID 无效".into());
    }
    if is_v1 && package.name.chars().count() > inkfont_v1::MAX_NAME_SCALARS {
        return Err("字包名称超过 128 个字符".into());
    }
    if is_legacy && package.name.len() > 300 {
        return Err("字包名称或 ID 无效".into());
    }
    if let Some(fid) = &package.font_id {
        if !inkfont_v1::is_lowercase_uuid(fid) {
            return Err("字包 font_id 必须是标准小写 UUID".into());
        }
    }
    if package.variants.len() > MAX_VARIANTS {
        return Err("字包超过 30000 个字形".into());
    }
    let mut ids = HashSet::new();
    let mut total = 0usize;
    let max_total_points = if is_v1 {
        inkfont_v1::MAX_TOTAL_PRIMARY_POINTS
    } else {
        LEGACY_MAX_POINTS
    };
    for v in &package.variants {
        let id_ok = if is_v1 {
            inkfont_v1::is_valid_candidate_id(&v.id)
        } else {
            valid_id(&v.id)
        };
        let char_ok = v.character.chars().count() == 1
            && (is_v1
                || !v
                    .character
                    .chars()
                    .any(|c| c.is_whitespace() || c.is_control()));
        if !id_ok || !ids.insert(&v.id) || !char_ok {
            return Err("字形 ID 重复或对应字符无效".into());
        }
        if !v.height_mm.is_finite() || v.height_mm <= 0. {
            return Err("字形高度无效".into());
        }
        if v.strokes.is_empty() {
            return Err("字形缺少笔迹".into());
        }
        let variant_points: usize = v.strokes.iter().map(Vec::len).sum();
        if is_v1 && variant_points > inkfont_v1::MAX_POINTS_PER_CANDIDATE {
            return Err("单字形超过 100000 个轨迹点".into());
        }
        if let Some(canvas) = &v.canvas {
            if ![
                v.width_mm,
                v.height_mm,
                v.advance_mm,
                canvas.x,
                canvas.y,
                canvas.width,
                canvas.height,
                canvas.x + canvas.width,
                canvas.y + canvas.height,
            ]
            .iter()
            .all(|n| n.is_finite())
                || v.width_mm < 0.
                || v.height_mm <= 0.
                || v.advance_mm <= 0.
                || canvas.width <= 0.
                || canvas.height <= 0.
            {
                return Err("字形书写尺寸或编辑画布范围无效".into());
            }
            for stroke in &v.strokes {
                if stroke.is_empty() || (is_legacy && stroke.len() < 2) {
                    return Err("字形包含空笔段或无效笔段".into());
                }
                for p in stroke {
                    if !p.x.is_finite()
                        || !p.y.is_finite()
                        || p.x < canvas.x - 1e-8
                        || p.y < canvas.y - 1e-8
                        || p.x > canvas.x + canvas.width + 1e-8
                        || p.y > canvas.y + canvas.height + 1e-8
                    {
                        return Err("字形坐标超出编辑画布范围".into());
                    }
                }
            }
        } else if is_v1 {
            for stroke in &v.strokes {
                if stroke.is_empty() {
                    return Err("字形包含空笔段".into());
                }
            }
        } else {
            crate::glyphs::validate_glyph(&v.glyph())?;
        }
        if is_v1 {
            let _ = inkfont_v1::openink_strokes_to_em(&v.strokes, v.height_mm)?;
        }
        total += variant_points;
        if total > max_total_points {
            return Err("字包超过轨迹点数上限".into());
        }
    }
    Ok(())
}
fn summary(p: &InkPackage, path: &Path) -> InkSummary {
    // The manager and its pages use first-occurrence order, including legacy archives.
    let mut positions = HashMap::new();
    let mut characters = Vec::new();
    let mut variant_counts = Vec::new();
    for v in &p.variants {
        let position = positions.entry(v.character.as_str()).or_insert_with(|| {
            characters.push(v.character.clone());
            variant_counts.push(0);
            characters.len() - 1
        });
        variant_counts[*position] += 1;
    }
    InkSummary {
        id: p.id.clone(),
        name: p.name.clone(),
        path: path.to_string_lossy().into_owned(),
        characters,
        variant_counts,
        variant_count: p.variants.len(),
        revision: p.revision,
    }
}
fn valid_editor_entry(ed: &OpenInkEditorEntry) -> bool {
    if !ed.height_mm.is_finite()
        || ed.height_mm <= 0.
        || !ed.width_mm.is_finite()
        || ed.width_mm < 0.
        || !ed.advance_mm.is_finite()
        || ed.advance_mm <= 0.
    {
        return false;
    }
    if let Some(c) = &ed.canvas {
        if ![c.x, c.y, c.width, c.height, c.x + c.width, c.y + c.height]
            .iter()
            .all(|n| n.is_finite())
            || c.width <= 0.
            || c.height <= 0.
        {
            return false;
        }
    }
    true
}

fn package_from_v1(
    v1: PackageV1,
    id: String,
    revision: u64,
    preserved_export_ids: Option<&HashSet<String>>,
) -> InkPackage {
    let editor_entries: BTreeMap<String, OpenInkEditorEntry> = v1
        .extensions
        .get(OPENINK_EDITOR_EXT_PATH)
        .and_then(|bytes| inkfont_v1::parse_json_strict::<OpenInkEditorExtension>(bytes).ok())
        .filter(|ext| ext.schema_version == 1)
        .map(|ext| ext.entries)
        .unwrap_or_default();

    let mut variants = Vec::with_capacity(v1.candidates.len());
    let mut original_glyphs = BTreeMap::new();

    for cand in v1.candidates {
        let glyph_path = format!("glyphs/{}.json", cand.id);
        let glyph_sha = v1.members.get(&glyph_path).map(|m| m.sha256.as_str());
        let editor = editor_entries
            .get(&cand.id)
            .filter(|e| Some(e.trajectory_digest.as_str()) == glyph_sha && valid_editor_entry(e));

        let (width_mm, height_mm, advance_mm, canvas, strokes) = if let Some(ed) = editor {
            let strokes = inkfont_v1::em_strokes_to_openink(&cand.strokes, ed.height_mm);
            let canvas = ed.canvas.as_ref().map(|c| InkCanvas {
                x: c.x,
                y: c.y,
                width: c.width,
                height: c.height,
            });
            (ed.width_mm, ed.height_mm, ed.advance_mm, canvas, strokes)
        } else {
            let height_mm = DEFAULT_FACE_HEIGHT_MM;
            let strokes = inkfont_v1::em_strokes_to_openink(&cand.strokes, height_mm);
            let (mut minx, mut maxx) = (f64::INFINITY, f64::NEG_INFINITY);
            for p in strokes.iter().flatten() {
                minx = minx.min(p.x);
                maxx = maxx.max(p.x);
            }
            let ink_width = if minx.is_finite() && maxx.is_finite() {
                (maxx - minx).max(0.)
            } else {
                0.
            };
            let advance_mm = if ink_width > 0. {
                ink_width
            } else {
                height_mm * 0.1
            };
            (height_mm, height_mm, advance_mm, None, strokes)
        };

        let preserve_on_export = preserved_export_ids
            .map_or(true, |set| set.contains(&cand.id));
        if let Ok(raw_str) = String::from_utf8(cand.raw_json) {
            original_glyphs.insert(
                cand.id.clone(),
                OriginalGlyphSnapshot {
                    height_mm,
                    strokes: strokes.clone(),
                    raw_json: raw_str,
                    preserve_on_export,
                },
            );
        }
        variants.push(InkVariant {
            id: cand.id,
            character: cand.character,
            width_mm,
            height_mm,
            advance_mm,
            strokes,
            canvas,
        });
    }

    let raw_index_json = v1
        .raw_index_json
        .and_then(|b| String::from_utf8(b).ok());

    InkPackage {
        format: inkfont_v1::FORMAT_V1.into(),
        version: inkfont_v1::FORMAT_VERSION_V1,
        id,
        name: v1.name,
        revision,
        variants,
        font_id: Some(v1.font_id),
        v1_state: Some(RoundtripState {
            raw_index_json,
            index_order: v1.index_order,
            original_glyphs,
            extensions: v1.extensions,
            previews: v1.previews,
        }),
    }
}

fn resolve_font_id(package: &InkPackage) -> String {
    if let Some(fid) = &package.font_id {
        if inkfont_v1::is_lowercase_uuid(fid) {
            return fid.clone();
        }
    }
    if inkfont_v1::is_lowercase_uuid(&package.id) {
        return package.id.clone();
    }
    if !package.id.is_empty() {
        return inkfont_v1::openink_legacy_font_id(&package.id);
    }
    inkfont_v1::fresh_uuid_v4()
}

fn package_to_v1_input(
    package: &InkPackage,
    quantize: bool,
    include_editor_ext: bool,
) -> Result<WritePackageInput, String> {
    let font_id = resolve_font_id(package);
    let name: String = package.name.chars().take(inkfont_v1::MAX_NAME_SCALARS).collect();
    if name.trim().is_empty() {
        return Err("字包名称不能为空".into());
    }
    let state = package.v1_state.as_ref();
    let mut candidates = Vec::with_capacity(package.variants.len());
    let mut new_glyph_digests = BTreeMap::new();
    let mut old_glyph_raws = BTreeMap::new();
    let mut editor_entries = BTreeMap::new();

    if let Some(s) = state {
        for (cid, orig) in &s.original_glyphs {
            old_glyph_raws.insert(cid.clone(), orig.raw_json.as_bytes().to_vec());
        }
    }

    for variant in &package.variants {
        let cid = if inkfont_v1::is_valid_candidate_id(&variant.id) {
            variant.id.clone()
        } else {
            inkfont_v1::openink_legacy_candidate_id(&font_id, &variant.id)?
        };
        let strokes_em = inkfont_v1::openink_strokes_to_em(&variant.strokes, variant.height_mm)?;
        let unchanged_raw = state
            .and_then(|s| s.original_glyphs.get(&cid))
            .filter(|orig| {
                (orig.height_mm - variant.height_mm).abs() <= 1e-12
                    && orig.strokes == variant.strokes
            })
            .filter(|orig| {
                if !quantize || orig.preserve_on_export {
                    return true;
                }
                // Check quantization against the original stored JSON coordinates
                // directly, never against mm-roundtripped floats.
                if let Ok(parsed) =
                    inkfont_v1::parse_json_strict::<inkfont_v1::TrajectoryV1>(orig.raw_json.as_bytes())
                {
                    let already_quantized = parsed.strokes.iter().flatten().all(|&[x, y]| {
                        inkfont_v1::quantize_em(x).is_ok_and(|qx| qx == x)
                            && inkfont_v1::quantize_em(y).is_ok_and(|qy| qy == y)
                    });
                    if already_quantized {
                        return true;
                    }
                }
                let raw_sha = inkfont_v1::sha256_hex(orig.raw_json.as_bytes());
                state.is_some_and(|s| {
                    s.extensions
                        .iter()
                        .filter(|(k, _)| k.as_str() != OPENINK_EDITOR_EXT_PATH)
                        .any(|(_, b)| {
                            std::str::from_utf8(b).is_ok_and(|txt| txt.contains(&raw_sha))
                        })
                })
            })
            .map(|orig| orig.raw_json.as_bytes().to_vec());

        let raw_bytes = match &unchanged_raw {
            Some(raw) => raw.clone(),
            None => inkfont_v1::encode_trajectory_json(&strokes_em, quantize)?,
        };
        let digest = inkfont_v1::sha256_hex(&raw_bytes);
        new_glyph_digests.insert(cid.clone(), digest.clone());

        let needs_editor_entry = include_editor_ext
            && (variant.canvas.is_some()
                || (variant.height_mm - DEFAULT_FACE_HEIGHT_MM).abs() > 1e-12);
        if needs_editor_entry {
            editor_entries.insert(
                cid.clone(),
                OpenInkEditorEntry {
                    trajectory_digest: digest,
                    width_mm: variant.width_mm,
                    height_mm: variant.height_mm,
                    advance_mm: variant.advance_mm,
                    canvas: variant.canvas.as_ref().map(|c| OpenInkEditorCanvas {
                        x: c.x,
                        y: c.y,
                        width: c.width,
                        height: c.height,
                    }),
                },
            );
        }

        candidates.push(WriteCandidateInput {
            id: cid,
            character: variant.character.clone(),
            strokes_em,
            preserved_raw_json: Some(raw_bytes),
        });
    }

    let editor_ext = if editor_entries.is_empty() {
        None
    } else {
        Some(OpenInkEditorExtension {
            schema_version: 1,
            entries: editor_entries,
        })
    };
    let prev_exts = state.map(|s| &s.extensions);
    let empty_exts = BTreeMap::new();
    let extensions = inkfont_v1::reconcile_extensions(
        prev_exts.unwrap_or(&empty_exts),
        &old_glyph_raws,
        &new_glyph_digests,
        editor_ext.as_ref(),
    )?;

    Ok(WritePackageInput {
        font_id,
        name,
        candidates,
        preserved_index_order: state.map(|s| s.index_order.clone()),
        preserved_raw_index_json: state
            .and_then(|s| s.raw_index_json.as_ref())
            .map(|s| s.as_bytes().to_vec()),
        extensions,
        previews: state.map(|s| s.previews.clone()).unwrap_or_default(),
    })
}

fn read_legacy_openink_package(path: &Path) -> Result<InkPackage, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    if file.metadata().map_err(|e| e.to_string())?.len() > LEGACY_MAX_BYTES {
        return Err("字包超过 100 MB".into());
    }
    let mut zip = ZipArchive::new(file).map_err(|e| format!("无效 .inkfont 压缩包：{e}"))?;
    if zip.len() > MAX_VARIANTS + 1 {
        return Err("字包文件数量过多".into());
    }
    let mut names = HashSet::new();
    let mut total = 0u64;
    for i in 0..zip.len() {
        let f = zip.by_index(i).map_err(|e| e.to_string())?;
        if f.enclosed_name().is_none()
            || f.name().contains(['\\', ':'])
            || f.is_dir()
            || !names.insert(f.name().to_owned())
            || f.unix_mode().is_some_and(|m| m & 0o170000 == 0o120000)
        {
            return Err("字包含非法或重复路径".into());
        }
        total = total.checked_add(f.size()).ok_or("字包大小溢出")?;
        if total > LEGACY_MAX_BYTES {
            return Err("字包解压内容超过 100 MB".into());
        }
    }
    let mut bytes = vec![];
    zip.by_name("manifest.json")
        .map_err(|_| "字包缺少 manifest.json")?
        .take(LEGACY_MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > LEGACY_MAX_BYTES {
        return Err("字包清单过大".into());
    }
    let package: InkPackage =
        serde_json::from_slice(&bytes).map_err(|e| format!("字包清单无效：{e}"))?;
    if package.format != "openink-font" || package.version != 1 {
        return Err("不支持的 OpenInk 字包版本".into());
    }
    validate(&package)?;
    let expected: HashSet<String> = std::iter::once("manifest.json".into())
        .chain(
            package
                .variants
                .iter()
                .map(|v| format!("glyphs/{}.svg", v.id)),
        )
        .collect();
    if names != expected {
        return Err("字包 SVG 文件与清单不匹配".into());
    }
    // Never render untrusted SVG markup. Exact companions prevent ambiguous geometry.
    for v in &package.variants {
        let expected = v.svg();
        let mut svg = Vec::new();
        zip.by_name(&format!("glyphs/{}.svg", v.id))
            .map_err(|e| e.to_string())?
            .take(expected.len() as u64 + 1)
            .read_to_end(&mut svg)
            .map_err(|e| e.to_string())?;
        if svg != expected.as_bytes() {
            return Err("SVG 与清单轨迹不一致，请通过字形编辑器修改后重新保存".into());
        }
    }
    Ok(package)
}

#[cfg(test)]
fn write_legacy_openink_package(path: &Path, package: &InkPackage) -> Result<(), String> {
    validate(package)?;
    if fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err("拒绝写入符号链接".into());
    }
    let temporary = path.with_extension(format!("{}.tmp", fresh_id()));
    let result = (|| {
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(|e| e.to_string())?;
        let mut zip = ZipWriter::new(file);
        let options =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let bytes = serde_json::to_vec(package).map_err(|e| e.to_string())?;
        let canonical: InkPackage = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        let mut total = bytes.len() as u64;
        if total > LEGACY_MAX_BYTES {
            return Err("字包清单超过 100 MB".into());
        }
        zip.start_file("manifest.json", options)
            .map_err(|e| e.to_string())?;
        zip.write_all(&bytes).map_err(|e| e.to_string())?;
        for v in &canonical.variants {
            let svg = v.svg();
            total += svg.len() as u64;
            if total > LEGACY_MAX_BYTES {
                return Err("字包内容超过 100 MB".into());
            }
            zip.start_file(format!("glyphs/{}.svg", v.id), options)
                .map_err(|e| e.to_string())?;
            zip.write_all(svg.as_bytes()).map_err(|e| e.to_string())?;
        }
        let file = zip.finish().map_err(|e| e.to_string())?;
        if file.metadata().map_err(|e| e.to_string())?.len() > LEGACY_MAX_BYTES {
            return Err("字包压缩文件超过 100 MB".into());
        }
        file.sync_all().map_err(|e| e.to_string())?;
        drop(file);
        fs::rename(&temporary, path).map_err(|e| format!("无法保存字包，原文件保留：{e}"))
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}

fn read_package(path: &Path) -> Result<InkPackage, String> {
    // Managed packages are normally v1. Its strict reader already checks the
    // manifest, so avoid opening the ZIP and decoding every member digest twice.
    let v1 = match inkfont_v1::read_v1_archive(path) {
        Ok(v1) => v1,
        Err(error) => {
            return match inkfont_v1::detect_format(path)? {
                DetectedFormat::V1 => Err(error),
                DetectedFormat::LegacyOpenInkV1 => read_legacy_openink_package(path),
                DetectedFormat::LegacyInkStructV1 => {
                    Err("该文件为 InkStruct 1.0 旧格式，请通过导入或转换器转换为 v1 .inkfont".into())
                }
            };
        }
    };
    let id = path
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| valid_id(s))
        .map(str::to_owned)
        .unwrap_or_else(|| v1.font_id.clone());
    Ok(package_from_v1(v1, id, 0, None))
}

fn write_v1_package_with_options(
    path: &Path,
    package: &InkPackage,
    options: WriteOptions,
    include_editor_ext: bool,
) -> Result<PackageV1, String> {
    validate(package)?;
    let input = package_to_v1_input(package, options.quantize, include_editor_ext)?;
    inkfont_v1::write_v1_archive(path, &input, options)
}

#[cfg(test)]
fn write_package(path: &Path, package: &InkPackage) -> Result<(), String> {
    write_v1_package_with_options(
        path,
        package,
        WriteOptions {
            quantize: false,
            overwrite: true,
        },
        true,
    )
    .map(|_| ())
}

fn read_managed_revision(dir: &Path, id: &str) -> Result<Option<u64>, String> {
    if let Some(rev) = catalog::metadata_revision(dir, id)? {
        return Ok(Some(rev));
    }
    let path = path_at(dir, id)?;
    if path.exists() {
        let existing = read_package(&path)?;
        return Ok(Some(existing.revision));
    }
    let dp = draft_path(dir, id)?;
    if dp.exists() {
        let data = fs::read(&dp).map_err(|e| e.to_string())?;
        let draft: InkPackage = serde_json::from_slice(&data).map_err(|e| e.to_string())?;
        return Ok(Some(draft.revision));
    }
    Ok(None)
}

fn write_managed_revision(dir: &Path, id: &str, revision: u64) -> Result<(), String> {
    let mp = meta_path(dir, id)?;
    if let Some(parent) = mp.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let bytes = serde_json::to_vec(&ManagedMeta { revision }).map_err(|e| e.to_string())?;
    let tmp = mp.with_extension(format!("{}.tmp", fresh_id()));
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    if let Err(e) = fs::rename(&tmp, &mp) {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    Ok(())
}

fn read_managed_package(dir: &Path, id: &str) -> Result<InkPackage, String> {
    let path = path_at(dir, id)?;
    let rev = catalog::metadata_revision(dir, id)?;
    if path.exists() {
        let mut p = read_package(&path)?;
        p.id = id.to_owned();
        if let Some(r) = rev {
            p.revision = r;
        }
        return Ok(p);
    }
    let dp = draft_path(dir, id)?;
    if dp.exists() {
        let data = fs::read(&dp).map_err(|e| e.to_string())?;
        let mut p: InkPackage = serde_json::from_slice(&data).map_err(|e| e.to_string())?;
        p.id = id.to_owned();
        if let Some(r) = rev {
            p.revision = r;
        }
        validate(&p)?;
        return Ok(p);
    }
    Err("字包不存在".into())
}

fn save_at(dir: &Path, mut package: InkPackage) -> Result<InkPackage, String> {
    if package.id.is_empty() {
        package.id = inkfont_v1::fresh_uuid_v4();
    }
    let font_id = resolve_font_id(&package);
    package.font_id = Some(font_id.clone());
    if package.format == "openink-font" {
        // Normalize legacy package into v1 before validating so single-point edits succeed.
        package.format = inkfont_v1::FORMAT_V1.into();
        for v in &mut package.variants {
            if !inkfont_v1::is_valid_candidate_id(&v.id) {
                v.id = inkfont_v1::openink_legacy_candidate_id(&font_id, &v.id)?;
            }
        }
    }
    let path = path_at(dir, &package.id)?;
    let dp = draft_path(dir, &package.id)?;
    if let Some(old_rev) = read_managed_revision(dir, &package.id)? {
        if package.revision != old_rev {
            return Err("字包已被其他操作修改，请重新打开后再保存".into());
        }
    } else if package.revision != 0 {
        return Err("字包已不存在，请重新打开".into());
    }
    package.revision = package.revision.checked_add(1).ok_or("字包版本计数溢出")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;

    if package.variants.is_empty() {
        validate(&package)?;
        // v1 spec forbids empty index.json; keep empty managed packages as local drafts
        // until at least one glyph is added.
        if let Some(parent) = dp.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        package.format = inkfont_v1::FORMAT_V1.into();
        let bytes = serde_json::to_vec(&package).map_err(|e| e.to_string())?;
        let tmp = dp.with_extension(format!("{}.tmp", fresh_id()));
        fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
        if let Err(e) = fs::rename(&tmp, &dp) {
            let _ = fs::remove_file(&tmp);
            return Err(e.to_string());
        }
        write_managed_revision(dir, &package.id, package.revision)?;
        if path.exists() {
            let _ = fs::remove_file(&path);
        }
        catalog::remember(dir, &path, &package);
        return Ok(package);
    }

    // Track which candidates remain untouched from an imported v1 package so export
    // preserves their raw bytes while newly authored/edited glyphs quantize to 0.001 em.
    let preserved_export_ids: HashSet<String> = package
        .v1_state
        .as_ref()
        .map(|s| {
            package
                .variants
                .iter()
                .filter(|v| {
                    s.original_glyphs.get(&v.id).is_some_and(|orig| {
                        orig.preserve_on_export
                            && (orig.height_mm - v.height_mm).abs() <= 1e-12
                            && orig.strokes == v.strokes
                    })
                })
                .map(|v| v.id.clone())
                .collect()
        })
        .unwrap_or_default();

    let verified = write_v1_package_with_options(
        &path,
        &package,
        WriteOptions {
            quantize: false,
            overwrite: true,
        },
        true,
    )?;
    write_managed_revision(dir, &package.id, package.revision)?;
    if dp.exists() {
        let _ = fs::remove_file(&dp);
    }
    let saved = package_from_v1(
        verified,
        package.id,
        package.revision,
        Some(&preserved_export_ids),
    );
    catalog::remember(dir, &path, &saved);
    Ok(saved)
}

/// Standalone converter from legacy `openink-font` v1 or `inkstruct_font` 1.0 to unified v1 `.inkfont`.
/// Never overwrites `dst` if it exists and never modifies `src`.
pub fn convert_legacy_to_v1(
    src: &Path,
    dst: &Path,
    quantize: bool,
) -> Result<ConversionReport, String> {
    match inkfont_v1::detect_format(src)? {
        DetectedFormat::V1 => Err("源文件已是 v1 .inkfont 格式，无需旧包转换".into()),
        DetectedFormat::LegacyOpenInkV1 => {
            let legacy = read_legacy_openink_package(src)?;
            if legacy.variants.is_empty() {
                return Err("旧 OpenInk 字包不含任何字形，无法转换为 v1 .inkfont".into());
            }
            let font_id = inkfont_v1::openink_legacy_font_id(&legacy.id);
            let name: String = legacy
                .name
                .chars()
                .take(inkfont_v1::MAX_NAME_SCALARS)
                .collect();
            let mut candidates = Vec::with_capacity(legacy.variants.len());
            let mut had_canvas = false;
            for v in &legacy.variants {
                if v.canvas.is_some() {
                    had_canvas = true;
                }
                let cid = inkfont_v1::openink_legacy_candidate_id(&font_id, &v.id)?;
                let strokes_em = inkfont_v1::openink_strokes_to_em(&v.strokes, v.height_mm)?;
                candidates.push(WriteCandidateInput {
                    id: cid,
                    character: v.character.clone(),
                    strokes_em,
                    preserved_raw_json: None,
                });
            }
            let converted_candidates = candidates.len();
            let input = WritePackageInput {
                font_id: font_id.clone(),
                name,
                candidates,
                preserved_index_order: None,
                preserved_raw_index_json: None,
                extensions: BTreeMap::new(),
                previews: BTreeMap::new(),
            };
            let verified = inkfont_v1::write_v1_archive(
                dst,
                &input,
                WriteOptions {
                    quantize,
                    overwrite: false,
                },
            )?;
            let mut unpreserved_fields = vec![
                "advance_mm".into(),
                "width_mm".into(),
                "height_mm".into(),
                "revision".into(),
                "glyphs/*.svg".into(),
            ];
            if had_canvas {
                unpreserved_fields.push("canvas".into());
            }
            Ok(ConversionReport {
                source_format: "openink-font-1".into(),
                font_id,
                core_sha256: verified.core_sha256,
                converted_candidates,
                excluded_candidates: vec![],
                unpreserved_fields,
                behavior_notes: vec![
                    "坐标已按原字面高度 H 归一：x_new = x / H，y_new = y / H - 0.75".into(),
                    "font_id 与 candidate_id 已按规范使用确定性 UUIDv5 派生".into(),
                    "旧 advance_mm 留在源包，新格式按实际墨迹范围计算字距".into(),
                    if quantize {
                        "主轨迹坐标已按 0.001 em 网格（半值远离零）量化".into()
                    } else {
                        "主轨迹坐标保持全精度导出".into()
                    },
                ],
            })
        }
        DetectedFormat::LegacyInkStructV1 => {
            let (input, mut report) = inkfont_v1::convert_inkstruct_to_input(src, quantize)?;
            let verified = inkfont_v1::write_v1_archive(
                dst,
                &input,
                WriteOptions {
                    quantize,
                    overwrite: false,
                },
            )?;
            report.core_sha256 = verified.core_sha256;
            Ok(report)
        }
    }
}

/// 排版时最多保留的正向左留白；超出部分视为编辑器画布留白，不参与字距。
const MAX_LEFT_BEARING: f64 = 0.5;

mod catalog;
mod changes;
mod pages;
#[cfg(test)]
mod benchmark;

fn list_at(dir: &Path) -> Result<Vec<InkSummary>, String> {
    let mut seen = HashSet::new();
    let mut result = vec![];
    // Enumerate actual sources, never the cache. A managed ZIP supersedes its draft.
    let drafts = dir.join("_drafts");
    for (root, extension) in [(dir, "inkfont"), (drafts.as_path(), "json")] {
        if !root.exists() {
            continue;
        }
        for entry in fs::read_dir(root).map_err(|e| e.to_string())? {
            let path = entry.map_err(|e| e.to_string())?.path();
            if path.extension().and_then(|s| s.to_str()) != Some(extension) {
                continue;
            }
            let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if seen.insert(id.to_owned()) {
                result.push(catalog::entry(dir, id)?);
            }
        }
    }
    result.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(result)
}

// Serialize rebuilds with mutations, including startup and manager lists racing
// to index the same library. All callers run on the blocking worker pool.
pub(crate) fn list_managed() -> Result<Vec<InkSummary>, String> {
    let _guard = LOCK.lock().map_err(|_| "字包写入锁不可用")?;
    list_at(&directory()?)
}

#[tauri::command]
pub async fn inkfont_list() -> Result<Vec<InkSummary>, String> {
    blocking(list_managed).await
}

#[tauri::command]
pub async fn inkfont_variants(id: String, revision: u64, requests: Vec<(String, usize)>) -> Result<Vec<InkVariant>, String> {
    blocking(move || {
        let _guard = LOCK.lock().map_err(|_| "字包写入锁不可用")?;
        pages::read(&directory()?, &id, revision, &requests)
    }).await
}

#[tauri::command]
pub async fn inkfont_change(id: String, revision: u64, change: changes::Change) -> Result<InkSummary, String> {
    blocking(move || {
        let _guard = LOCK.lock().map_err(|_| "字包写入锁不可用")?;
        let mut undo = changes::UNDO.lock().map_err(|_| "字包撤销状态不可用")?;
        changes::apply(&directory()?, &id, revision, change, &mut undo)
    }).await
}

#[tauri::command]
pub async fn inkfont_forget_undo(id: String, revision: u64) -> Result<(), String> {
    blocking(move || changes::forget(&directory()?, &id, revision)).await
}

#[tauri::command]
pub async fn inkfont_load(id: String) -> Result<InkPackage, String> {
    blocking(move || {
        let _guard = LOCK.lock().map_err(|_| "字包写入锁不可用")?;
        read_managed_package(&directory()?, &id)
    }).await
}

#[tauri::command]
pub async fn inkfont_save(package: InkPackage) -> Result<InkPackage, String> {
    blocking(move || {
        let _guard = LOCK.lock().map_err(|_| "字包写入锁不可用")?;
        save_at(&directory()?, package)
    }).await
}
fn vertical_bounds(strokes: &[Stroke]) -> (f64, f64) {
    strokes.iter().flatten().fold((f64::INFINITY, f64::NEG_INFINITY),
        |(lo, hi), p| (lo.min(p.y), hi.max(p.y)))
}

/// 把字形底部对齐到基准线（字面高度的 75%）所需的垂直位移。
/// 笔画坐标 y 向下。为保住手写特征，小符号、下伸字母与偏旁部首（位移过大）保持原位。
fn baseline_shift(strokes: &[Stroke], character: &str, height_mm: f64, max_shift: f64) -> f64 {
    let (min, max) = vertical_bounds(strokes);
    if max - min < 4. { return 0.; }
    if matches!(character.chars().next(), Some('g' | 'p' | 'q' | 'y' | 'j')) { return 0.; }
    let delta = height_mm * crate::model::FONT_BASELINE_RATIO - max;
    if delta.abs() > max_shift { return 0.; }
    delta
}
/// 一次性把整个字包统一到基准线；先备份原文件，再用软件自身接口重写。
/// max_shift_mm 限制单次平移幅度，避免把偏旁部首硬拉到基线；缺省 3mm。
#[tauri::command(rename_all = "snake_case")]
pub async fn inkfont_normalize_baseline(id: String, max_shift_mm: Option<f64>) -> Result<serde_json::Value, String> {
    blocking(move || {
        let limit = max_shift_mm.filter(|v| v.is_finite() && *v > 0. && *v <= 10.).unwrap_or(3.);
        let _guard = LOCK.lock().map_err(|_| "字包写入锁不可用")?;
        let dir = directory()?;
        let path = path_at(&dir, &id)?;
        let backup_dir = dir.join("_baseline_backup");
        fs::create_dir_all(&backup_dir).map_err(|e| format!("无法建立备份目录：{e}"))?;
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default().as_millis();
        let backup = backup_dir.join(format!("{id}-{stamp}.inkfont"));
        fs::copy(&path, &backup).map_err(|e| format!("备份原字包失败，未修改：{e}"))?;
        let mut package = read_managed_package(&dir, &id)?;
        let (mut adjusted, mut skipped, mut max_shift, mut total_shift) = (0usize, 0usize, 0f64, 0f64);
        for variant in &mut package.variants {
            let shift = baseline_shift(&variant.strokes, &variant.character, variant.height_mm, limit);
            let (canvas_y, canvas_h) = variant.canvas.as_ref()
                .map(|c| (c.y, c.height)).unwrap_or((0., variant.height_mm));
            let (lo, hi) = vertical_bounds(&variant.strokes);
            if shift.abs() <= 1e-6 || lo + shift - canvas_y < -1e-8 || hi + shift - canvas_y > canvas_h + 1e-8 {
                skipped += 1; continue;
            }
            for point in variant.strokes.iter_mut().flatten() { point.y += shift; }
            adjusted += 1;
            total_shift += shift.abs();
            max_shift = max_shift.max(shift.abs());
        }
        let saved = save_at(&dir, package)?;
        Ok(serde_json::json!({
            "revision": saved.revision,
            "adjusted": adjusted,
            "skipped": skipped,
            "total": saved.variants.len(),
            "limit_mm": limit,
            "max_shift_mm": max_shift,
            "mean_shift_mm": if adjusted > 0 { total_shift / adjusted as f64 } else { 0. },
            "backup": backup.to_string_lossy().into_owned(),
        }))
    })
    .await
}
#[tauri::command]
pub async fn inkfont_import(path: String) -> Result<InkPackage, String> {
    blocking(move || {
        let mut p = read_import(Path::new(&path))?;
        p.id = String::new();
        p.revision = 0;
        let _guard = LOCK.lock().map_err(|_| "字包写入锁不可用")?;
        save_at(&directory()?, p)
    })
    .await
}

#[tauri::command]
pub async fn inkfont_import_summary(path: String) -> Result<InkSummary, String> {
    let imported = inkfont_import(path).await?;
    Ok(summary(&imported, &path_at(&directory()?, &imported.id)?))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn inkfont_convert_legacy(
    src: String,
    dst: String,
    full_precision: Option<bool>,
) -> Result<ConversionReport, String> {
    blocking(move || {
        let _guard = LOCK.lock().map_err(|_| "字包写入锁不可用")?;
        convert_legacy_to_v1(Path::new(&src), Path::new(&dst), !full_precision.unwrap_or(false))
    })
    .await
}

fn read_import(path: &Path) -> Result<InkPackage, String> {
    if path.extension().and_then(|s| s.to_str()).is_some_and(|s| s.eq_ignore_ascii_case("gfont")) {
        #[cfg(feature = "private-gfont")]
        return convert_gfont(path);
        #[cfg(not(feature = "private-gfont"))]
        return Err("此版本不支持 gfont 转换，请导入 .inkfont 字包".into());
    }
    match inkfont_v1::detect_format(path)? {
        DetectedFormat::V1 => read_package(path),
        DetectedFormat::LegacyOpenInkV1 => {
            let mut legacy = read_legacy_openink_package(path)?;
            let font_id = inkfont_v1::openink_legacy_font_id(&legacy.id);
            legacy.format = inkfont_v1::FORMAT_V1.into();
            legacy.font_id = Some(font_id.clone());
            for v in &mut legacy.variants {
                v.id = inkfont_v1::openink_legacy_candidate_id(&font_id, &v.id)?;
            }
            Ok(legacy)
        }
        DetectedFormat::LegacyInkStructV1 => {
            let (input, _) = inkfont_v1::convert_inkstruct_to_input(path, false)?;
            let tmp = std::env::temp_dir().join(format!("{}.inkfont", inkfont_v1::fresh_uuid_v4()));
            let result = (|| {
                let verified = inkfont_v1::write_v1_archive(
                    &tmp,
                    &input,
                    WriteOptions {
                        quantize: false,
                        overwrite: true,
                    },
                )?;
                Ok(package_from_v1(verified, String::new(), 0, None))
            })();
            let _ = fs::remove_file(&tmp);
            result
        }
    }
}

#[cfg(feature = "private-gfont")]
fn convert_gfont(path: &Path) -> Result<InkPackage, String> {
    let font = crate::legacy_font::load(path)?;
    let mut variants = Vec::new();
    let mut height = font.summary.size as f64;
    let baseline = crate::model::FONT_BASELINE_RATIO;
    for (&code, glyph) in &font.glyphs {
        let Some(character) = char::from_u32(code as u32) else { continue };
        if character.is_whitespace() || character.is_control() { continue; }
        let mut strokes = glyph.strokes();
        strokes.retain(|s| !s.is_empty());
        if strokes.is_empty() { continue; }
        for stroke in &mut strokes {
            // A repeated point preserves a dot without inventing a line segment.
            if stroke.len() == 1 { stroke.push(stroke[0]); }
            for point in stroke {
                if !point.x.is_finite() || !point.y.is_finite() {
                    return Err(format!("字形「{character}」包含无效坐标"));
                }
                height = height.max(-point.y / baseline).max(point.y / (1. - baseline));
            }
        }
        let metrics = crate::model::font_horizontal_metrics(&strokes, 1.);
        for point in strokes.iter_mut().flatten() { point.x += metrics.left_shift; }
        variants.push(InkVariant {
            id: format!("u{code:04x}"), character: character.to_string(),
            width_mm: metrics.advance, height_mm: 0., advance_mm: 0., strokes, canvas: None,
        });
    }
    if variants.is_empty() { return Err("gfont 中没有可导入的字符笔迹".into()); }
    // One shared em keeps punctuation and letters proportional, including overshoots.
    let scale = 20. / height;
    for variant in &mut variants {
        variant.width_mm = (variant.width_mm * scale).max(0.001);
        variant.height_mm = 20.;
        variant.advance_mm = variant.width_mm.max(2.);
        for point in variant.strokes.iter_mut().flatten() {
            point.x *= scale;
            point.y = ((point.y + height * baseline) * scale).clamp(0., 20.);
        }
    }
    let id = inkfont_v1::fresh_uuid_v4();
    let package = InkPackage {
        format: inkfont_v1::FORMAT_V1.into(), version: 1, id: id.clone(),
        name: if font.summary.display.trim().is_empty() {
            path.file_stem().unwrap_or_default().to_string_lossy().into_owned()
        } else { font.summary.display },
        revision: 0, variants,
        font_id: Some(id),
        v1_state: None,
    };
    validate(&package)?;
    Ok(package)
}
#[tauri::command]
pub async fn inkfont_export(id: String, path: String) -> Result<(), String> {
    blocking(move || {
        let _guard = LOCK.lock().map_err(|_| "字包写入锁不可用")?;
        let p = read_managed_package(&directory()?, &id)?;
        if p.variants.is_empty() {
            return Err("空字包不包含字形，请先添加至少一个字形后再导出 .inkfont".into());
        }
        write_v1_package_with_options(
            Path::new(&path),
            &p,
            WriteOptions {
                quantize: true,
                overwrite: true,
            },
            true,
        )
        .map(|_| ())
    })
    .await
}
#[tauri::command]
pub async fn inkfont_delete(id: String, revision: u64) -> Result<(), String> {
    blocking(move || delete_at(&directory()?, &id, revision)).await
}

fn delete_at(dir: &Path, id: &str, revision: u64) -> Result<(), String> {
    let _guard = LOCK.lock().map_err(|_| "字包写入锁不可用")?;
    let Some(current_rev) = read_managed_revision(dir, id)? else {
        return Err("字包不存在".into());
    };
    if current_rev != revision {
        return Err("字包已改变，请重新打开字库后重试".into());
    }
    let path = path_at(dir, id)?;
    let dp = draft_path(dir, id)?;
    let mp = meta_path(dir, id)?;
    if path.exists() {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    if dp.exists() {
        fs::remove_file(&dp).map_err(|e| e.to_string())?;
    }
    if mp.exists() {
        let _ = fs::remove_file(&mp);
    }
    let _ = fs::remove_file(pages::path(dir, id));
    changes::forget(dir, id, revision)
}
pub(crate) fn load_font(path: &Path) -> Result<GlyphFont, String> {
    let p = read_package(path)?;
    let mut glyphs = BTreeMap::new();
    let mut variants: BTreeMap<String, Vec<Glyph>> = BTreeMap::new();
    for v in p.variants {
        // Tighten only the layout copy; archives/editor coordinates and vertical metrics stay intact.
        let mut glyph = Glyph {
            width_mm: v.width_mm, height_mm: v.height_mm,
            advance_mm: v.advance_mm, strokes: v.strokes,
        };
        // 编辑器里靠右书写的字形带着很大的正向左留白；排版时最多保留 0.5mm，
        // 否则该字与前后字之间会出现明显空隙（老字 minX=0，行为不变）。
        let (mut minx, mut maxx) = (f64::INFINITY, f64::NEG_INFINITY);
        for point in glyph.strokes.iter().flatten() {
            minx = minx.min(point.x);
            maxx = maxx.max(point.x);
        }
        let (ink_width, bearing) = if minx.is_finite() && maxx.is_finite() {
            (maxx - minx, minx.max(0.).min(MAX_LEFT_BEARING))
        } else {
            (0., 0.)
        };
        // 只对字形编辑器写出的带 canvas 字形纠偏：这类字常被画在画布中段
        // （如 x=6.6~13.85），排版时若不左移，字在字位里左右都留白。
        // 老格式字形（无 canvas，坐标 0–1000）依赖绝对坐标，保持原样。
        let left_shift = if v.canvas.is_some() { bearing - minx } else { 0. };
        glyph.width_mm = ink_width + bearing;
        // Zero-width strokes still need a cursor step; this never enlarges their geometry.
        let zero_width_advance = glyph.height_mm * 0.1;
        glyph.advance_mm = if glyph.width_mm > 0. { glyph.width_mm }
            else if zero_width_advance > 0. { zero_width_advance } else { glyph.height_mm };
        for point in glyph.strokes.iter_mut().flatten() { point.x += left_shift; }
        glyphs
            .entry(v.character.clone())
            .or_insert_with(|| glyph.clone());
        variants
            .entry(v.character)
            .or_default()
            .push(glyph);
    }
    Ok(GlyphFont {
        format: "openink-stroke-font".into(),
        version: 1,
        name: p.name,
        glyphs,
        variants,
        baseline_ratio: Some(crate::model::FONT_BASELINE_RATIO),
    })
}
pub(crate) struct Random {
    state: u64,
}
impl Random {
    pub(crate) fn new() -> Self {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write(fresh_id().as_bytes());
        Self {
            state: h.finish().max(1),
        }
    }
    pub(crate) fn index(&mut self, len: usize) -> usize {
        let bound = len as u64;
        let limit = u64::MAX - u64::MAX % bound;
        loop {
            self.state ^= self.state << 13;
            self.state ^= self.state >> 7;
            self.state ^= self.state << 17;
            let value = self.state - 1;
            if value < limit {
                return (value % bound) as usize;
            }
        }
    }
    /// [0, 1) 之间的随机数，供笔画级扰动等几何采样复用。
    pub(crate) fn unit(&mut self) -> f64 {
        self.index(1_000_000) as f64 / 1_000_000.
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Point;
    #[test]
    fn right_drawn_glyph_is_shifted_back_into_its_cell() {
        // 字形编辑器里把字写在画布中段（x=6.6~13.85）时，排版副本必须把墨迹
        // 左移到字位起点附近，否则字在画布上左右都留白、与前后字重叠。
        let dir = std::env::temp_dir().join(fresh_id());
        let mut p = package();
        p.variants[0].canvas = Some(InkCanvas { x: 0., y: 0., width: 20., height: 20. });
        p.variants[0].width_mm = 20.;
        p.variants[0].height_mm = 20.;
        p.variants[0].advance_mm = 7.74;
        p.variants[0].strokes = vec![vec![Point { x: 6.6, y: 8. }, Point { x: 13.85, y: 15. }]];
        let saved = save_at(&dir, p).unwrap();
        let font = load_font(&path_at(&dir, &saved.id).unwrap()).unwrap();
        let g = &font.glyphs["永"];
        let minx = g.strokes.iter().flatten().map(|p| p.x).fold(f64::INFINITY, f64::min);
        assert!(minx >= 0. && minx <= MAX_LEFT_BEARING + 1e-9, "墨迹应左移到 0–{MAX_LEFT_BEARING}mm，实际 {minx}");
        assert!((g.advance_mm - (13.85 - 6.6 + minx)).abs() < 1e-6, "推进宽度应与收紧后的墨迹对齐");
        // 老格式（无 canvas）字形的绝对坐标保持不变
        let old_dir = std::env::temp_dir().join(fresh_id());
        let mut old = package();
        old.variants[0].strokes = vec![vec![Point { x: 3., y: 1. }, Point { x: 7., y: 9. }]];
        let saved = save_at(&old_dir, old).unwrap();
        let old_font = load_font(&path_at(&old_dir, &saved.id).unwrap()).unwrap();
        assert_eq!(old_font.glyphs["永"].strokes[0][0].x, 3.);
        let _ = fs::remove_dir_all(&old_dir);
        let _ = fs::remove_dir_all(&dir);
    }
    #[test]
    fn expanded_canvas_roundtrips_negative_ink_without_changing_writing_metrics() {
        let dir = std::env::temp_dir().join(fresh_id());
        let mut p = package();
        let original_font_height = p.variants[0].height_mm;
        p.variants[0].canvas = Some(InkCanvas { x: -5., y: -5., width: 20., height: 20. });
        let before = p.variants[0].strokes.clone();
        let saved = save_at(&dir, p.clone()).unwrap();
        let path = path_at(&dir, &saved.id).unwrap();
        let font = load_font(&path).unwrap();
        assert_eq!(font.glyphs["永"].height_mm, original_font_height);
        assert_eq!(font.glyphs["永"].strokes, before);
        assert_eq!(font.glyphs["永"].advance_mm, 10.);
        p.id = fresh_id();
        p.variants[0].strokes.push(vec![Point{x:-5.,y:-5.}, Point{x:15.,y:15.}]);
        let saved = save_at(&dir, p.clone()).unwrap();
        let path = path_at(&dir, &saved.id).unwrap();
        let reopened = read_package(&path).unwrap();
        assert_eq!(reopened.variants[0].strokes, p.variants[0].strokes);
        assert_eq!(reopened.variants[0].canvas.as_ref().unwrap().x, -5.);
        assert_eq!(reopened.variants[0].height_mm, original_font_height);
        let svg = reopened.variants[0].svg();
        assert!(svg.contains("20"));
        let font = load_font(&path).unwrap();
        assert_eq!(font.glyphs["永"].height_mm, original_font_height);
        assert_eq!(font.glyphs["永"].advance_mm, 20.);
        p.variants[0].strokes[1][0].x = -5.1;
        assert!(validate(&p).is_err());
        p.variants[0].strokes[1][0].x = -5.;
        p.variants[0].canvas.as_mut().unwrap().width = f64::NAN;
        assert!(validate(&p).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    #[cfg(not(feature = "private-gfont"))]
    fn gfont_import_requires_private_build() {
        assert!(read_import(Path::new("missing.GFONT")).unwrap_err().contains("此版本不支持"));
    }
    #[test]
    #[cfg(feature = "private-gfont")]
    fn gfont_import_preserves_geometry_and_roundtrips() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let dir = std::env::temp_dir().join(fresh_id());
        for relative in ["tests/data/legacy-v1.gfont", "tests/data/legacy-v2.gfont", "tests/data/legacy-v3.gfont", "tests/data/legacy-v4.gfont", "../fonts/Apollo_kvenjoy_Zl.gfont", "../fonts/zy01.gfont"] {
            let source = root.join(relative);
            let original = fs::read(&source).unwrap();
            let font = crate::legacy_font::load(&source).unwrap();
            let converted = read_import(&source).unwrap();
            assert!(!converted.variants.is_empty());
            let mut scale = None;
            for variant in &converted.variants {
                let code = variant.character.chars().next().unwrap() as u16;
                let strokes = font.glyphs[&code].strokes();
                assert_eq!(variant.strokes.len(), strokes.len());
                let metrics = crate::model::font_horizontal_metrics(&strokes, 1.);
                for (before, after) in strokes.iter().zip(&variant.strokes) {
                    assert_eq!(after.len(), before.len().max(2));
                    for (a, b) in before.iter().zip(after) {
                        if a.y.abs() > 1e-8 {
                            let current = (b.y - 15.) / a.y;
                            let expected = *scale.get_or_insert(current);
                            assert!((current - expected).abs() < 1e-8, "All glyphs share scale and baseline");
                        }
                        if let Some(scale) = scale {
                            assert!((b.x - (a.x + metrics.left_shift) * scale).abs() < 1e-8);
                        }
                    }
                }
            }
            let saved = save_at(&dir, converted).unwrap();
            let target = path_at(&dir, &saved.id).unwrap();
            let reopened = read_package(&target).unwrap();
            assert_eq!(reopened.variants.len(), saved.variants.len());
            for (before, after) in saved.variants.iter().zip(&reopened.variants) {
                assert_eq!((&before.id, &before.character), (&after.id, &after.character));
                assert_eq!(before.strokes.iter().map(Vec::len).collect::<Vec<_>>(), after.strokes.iter().map(Vec::len).collect::<Vec<_>>());
                for (a, b) in before.strokes.iter().flatten().zip(after.strokes.iter().flatten()) {
                    assert!((a.x - b.x).abs() < 1e-12 && (a.y - b.y).abs() < 1e-12);
                }
            }
            println!("Converted {relative}: {} glyphs", saved.variants.len());
            assert_eq!(fs::read(source).unwrap(), original);
        }
        assert!(read_import(&dir.join("missing.gfont")).is_err());
        fs::write(dir.join("invalid.gfont"), b"invalid font").unwrap();
        assert!(read_import(&dir.join("invalid.gfont")).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
    fn package() -> InkPackage {
        InkPackage {
            format: "openink-font".into(),
            version: 1,
            id: "test".into(),
            name: "测试".into(),
            revision: 0,
            variants: vec![InkVariant { canvas: None,
                id: "v1".into(),
                character: "永".into(),
                width_mm: 10.,
                height_mm: 10.,
                advance_mm: 10.,
                strokes: vec![vec![Point { x: 0., y: 0. }, Point { x: 10., y: 10. }]],
            }],
            font_id: None,
            v1_state: None,
        }
    }
    #[test]
    fn layout_reuses_bearings_and_baseline_without_resizing_or_rewriting_old_packages() {
        let dir = std::env::temp_dir().join(fresh_id());
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("old.inkfont");
        let mut p = package();
        p.variants = [
            ("han", "永", 1000., 300., 700., 100., 900.),
            ("short", "一", 1000., 200., 800., 550., 550.),
            ("punctuation", "。", 1000., 600., 650., 800., 850.),
            ("different-em", "高", 2000., 500., 700., 600., 1800.),
        ].into_iter().map(|(id, character, height_mm, x0, x1, y0, y1)| InkVariant { canvas: None,
            id:id.into(), character:character.into(), width_mm:1000., height_mm,
            advance_mm:1700., strokes:vec![vec![Point{x:x0,y:y0}, Point{x:x1,y:y1}]],
        }).collect();
        // Write an unchanged old-format archive, bypassing any future save-time conveniences.
        write_legacy_openink_package(&path, &p).unwrap();
        let original_bytes = fs::read(&path).unwrap();
        let font = load_font(&path).unwrap();
        for original in &p.variants {
            let glyph = &font.glyphs[&original.character];
            // 排版推进 = 墨迹宽度 + 最多 0.5mm 左留白，且不小于 10% 字高。
            let ink = original.strokes[0][1].x - original.strokes[0][0].x;
            let bearing = original.strokes[0][0].x.max(0.).min(0.5);
            let width = ink + bearing;
            assert_eq!((glyph.width_mm, glyph.advance_mm), (width, width), "{}", original.character);
            assert_eq!(glyph.height_mm, original.height_mm);
            assert_eq!(glyph.strokes[0][0].x, original.strokes[0][0].x);
            assert_eq!(glyph.strokes[0][1].x, original.strokes[0][1].x);
            assert_eq!(glyph.strokes[0][0].y, original.strokes[0][0].y);
            assert_eq!(glyph.strokes[0][1].y, original.strokes[0][1].y);
        }
        let document = crate::glyphs::compose(&path, "永一。高", 10., 2., 1, 210., 297.).unwrap();
        // 新规则：推进 = 墨迹宽 + 最多 0.5mm 左留白，所以「一」「。」这类窄字的间距不再被画布留白撑开。
        let expected = [
            [(3., 1.), (7., 9.)],
            [(8.005, 5.5), (14.005, 5.5)],
            [(20.01, 8.), (20.51, 8.5)],
            [(19.015, 3.), (20.015, 9.)],
        ];
        for (stroke, want) in document.strokes.iter().zip(expected) {
            for (point, (x, y)) in stroke.iter().zip(want) {
                assert!((point.x - x).abs() < 1e-6 && (point.y - y).abs() < 1e-6, "{} {:?}", point.x, point.y);
            }
        }
        let lined = crate::lined_text::compose(&crate::lined_text::TextOptions {
            font_mode:"glyph".into(), path:path.to_string_lossy().into_owned(), selections:vec![],
            text:"永一。高".into(), size_mm:10., spacing_mm:2.,
            guide_lines:vec![crate::lined_text::GuideLine{id:"line".into(),start:[10.,20.],end:[200.,20.]}],
            start_line:0, baseline_offset_mm:0., legacy_baseline:1., legacy_percent:100., legacy_seed:1,
            centerline:true, options:Default::default(), width_mm:210., height_mm:297., space_mm:None,
            auto_baseline:false, stroke_variation:None, stroke_tip:None,
            jitter:Default::default(), rules:None, paragraph:Default::default(),
        }).unwrap();
        // 沿横线排版复用同一批字形，逐字向右推进。
        assert_eq!(lined.strokes.len(), 4);
        assert!(lined.strokes.windows(2).all(|w| w[1][0].x >= w[0][0].x));
        assert_eq!(fs::read(&path).unwrap(), original_bytes);
        assert_eq!(serde_json::to_value(read_package(&path).unwrap()).unwrap(), serde_json::to_value(&p).unwrap());
        let legacy_path = dir.join("unchanged.json");
        let legacy = GlyphFont{format:"openink-stroke-font".into(),version:1,name:"old JSON".into(),
            glyphs:BTreeMap::from([("永".into(), p.variants[0].glyph())]), variants:BTreeMap::new(),baseline_ratio:None};
        fs::write(&legacy_path, serde_json::to_vec(&legacy).unwrap()).unwrap();
        let legacy = crate::glyphs::load(&legacy_path).unwrap();
        assert_eq!(legacy.glyphs["永"].advance_mm, 1700.);
        assert_eq!(legacy.glyphs["永"].strokes[0][0].x, 300.);
        assert_eq!(legacy.baseline_ratio, None);
        assert_eq!(font.baseline_ratio, Some(0.75));
        assert!(serde_json::to_value(&font).unwrap().get("baseline_ratio").is_none());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn zero_width_ink_advances_without_enlarging_or_clamping_positive_widths() {
        let dir = std::env::temp_dir().join(fresh_id());
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("lines.inkfont");
        let mut p = package();
        p.variants = [
            ("vertical", "丨", 0., 0., 200., 800.),
            ("point", "·", 0., 0., 600., 600.),
            ("narrow", "窄", 0., 0.001, 200., 800.),
        ].into_iter().map(|(id, character, x0, x1, y0, y1)| InkVariant { canvas: None,
            id:id.into(), character:character.into(), width_mm:1000., height_mm:1000., advance_mm:1000.,
            strokes:vec![vec![Point{x:x0,y:y0}, Point{x:x1,y:y1}]],
        }).collect();
        write_package(&path, &p).unwrap();
        let font = load_font(&path).unwrap();
        for ch in ["丨", "·"] {
            let glyph = &font.glyphs[ch];
            assert_eq!(glyph.width_mm, 0.);
            assert_eq!(glyph.advance_mm, 100.);
            assert!(glyph.strokes.iter().flatten().all(|point| point.x == 0.));
            crate::glyphs::validate_glyph(glyph).unwrap();
        }
        assert_eq!(font.glyphs["·"].strokes[0][0].y, 600.);
        assert!(font.glyphs["窄"].advance_mm > 0. && font.glyphs["窄"].advance_mm < 0.01);
        let document = crate::glyphs::compose(&path, "丨丨", 10., 0.5, 1, 210., 297.).unwrap();
        assert_eq!(document.strokes[0], vec![Point{x:0.,y:2.}, Point{x:0.,y:8.}]);
        assert_eq!(document.strokes[1], vec![Point{x:1.5,y:2.}, Point{x:1.5,y:8.}]);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn archive_roundtrip_conflict_and_random_variants() {
        let dir = std::env::temp_dir().join(fresh_id());
        let mut p = package();
        let mut second = p.variants[0].clone();
        second.id = "v2".into();
        second.strokes[0][1].x = 5.;
        p.variants.push(second);
        let saved = save_at(&dir, p).unwrap();
        let path = path_at(&dir, "test").unwrap();
        assert_eq!(read_package(&path).unwrap().variants.len(), 2);
        let next = save_at(&dir, saved.clone()).unwrap();
        assert_eq!(next.revision, 2);
        assert!(save_at(&dir, saved).is_err());
        let f = load_font(&path).unwrap();
        let mut rng = Random { state: 1 };
        let mut seen = BTreeSet::new();
        for _ in 0..40 {
            seen.insert(f.choose('永', &mut rng).unwrap().strokes[0][1].x as u32);
        }
        assert_eq!(seen.len(), 2);
        assert!(f.choose('无', &mut rng).is_none());
        let doc = crate::glyphs::compose(&path, "永永永", 10., 0., 1, 100., 100.).unwrap();
        assert_eq!(doc.strokes.len(), 3);
        assert!(
            crate::glyphs::compose(&path, "永无", 10., 0., 1, 100., 100.)
                .unwrap_err()
                .contains("lacks character")
        );
        let options = crate::lined_text::TextOptions {
            font_mode: "glyph".into(),
            path: path.to_string_lossy().into_owned(),
            selections: vec![],
            text: "永".repeat(64),
            size_mm: 1.,
            spacing_mm: 0.,
            guide_lines: vec![crate::lined_text::GuideLine {
                id: "line".into(),
                start: [0., 10.],
                end: [200., 10.],
            }],
            start_line: 0,
            baseline_offset_mm: 0.,
            legacy_baseline: 1.,
            legacy_percent: 100.,
            legacy_seed: 1,
            centerline: true,
            options: Default::default(),
            width_mm: 210.,
            height_mm: 297.,
            space_mm: None,
            auto_baseline: false, stroke_variation: None, stroke_tip: None,
            jitter: Default::default(),
            rules: None, paragraph:Default::default(),
        };
        let lined = crate::lined_text::compose(&options).unwrap();
        let widths: BTreeSet<_> = lined
            .strokes
            .iter()
            .map(|s| ((s[1].x - s[0].x) * 100.).round() as i32)
            .collect();
        assert_eq!(
            widths,
            BTreeSet::from([50, 100]),
            "Per-character caching must not freeze every occurrence to one variant"
        );
        let mut missing = options;
        missing.text = "永无".into();
        assert!(crate::lined_text::compose(&missing)
            .unwrap_err()
            .contains('无'));
        let _ = fs::remove_dir_all(dir);
    }
    #[test]
    fn validation_rejects_bad_geometry_and_ids() {
        let mut p = package();
        p.id = "../bad".into();
        assert!(validate(&p).is_err());
        p.id = "ok".into();
        p.variants[0].strokes[0][0].x = f64::INFINITY;
        assert!(validate(&p).is_err());
        let mut p = package();
        p.variants.push(p.variants[0].clone());
        assert!(validate(&p).is_err());
    }
    #[test]
    fn floating_point_svg_companions_survive_roundtrip() {
        let dir = std::env::temp_dir().join(fresh_id());
        let mut p = package();
        p.variants[0].strokes[0][0].x = 0.12345678901234568;
        p.variants[0].strokes[0][0].y = 0.84551240822557006;
        let p = save_at(&dir, p).unwrap();
        let loaded = read_package(&path_at(&dir, &p.id).unwrap()).unwrap();
        assert!((p.variants[0].strokes[0][0].x - loaded.variants[0].strokes[0][0].x).abs() < 1e-14);
        let _ = fs::remove_dir_all(dir);
    }
    #[test]
    fn rejects_extra_or_traversal_archive_entries() {
        let path = std::env::temp_dir().join(format!("{}.inkfont", fresh_id()));
        let p = package();
        write_package(&path, &p).unwrap();
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .open(&path)
            .unwrap();
        let mut zip = ZipWriter::new_append(file).unwrap();
        zip.start_file("../unexpected", SimpleFileOptions::default())
            .unwrap();
        zip.write_all(b"bad").unwrap();
        zip.finish().unwrap();
        assert!(read_package(&path).is_err());
        let _ = fs::remove_file(path);
    }
    #[test]
    fn rejects_declared_zip_bomb_before_decompression() {
        let path = std::env::temp_dir().join(format!("{}.inkfont", fresh_id()));
        write_package(&path, &package()).unwrap();
        let mut bytes = fs::read(&path).unwrap();
        let central = bytes.windows(4).position(|w| w == b"PK\x01\x02").unwrap();
        bytes[central + 24..central + 28]
            .copy_from_slice(&((inkfont_v1::MAX_MEMBER_BYTES + 1) as u32).to_le_bytes());
        fs::write(&path, bytes).unwrap();
        assert!(read_package(&path).is_err());
        let _ = fs::remove_file(path);

        let legacy_path = std::env::temp_dir().join(format!("{}.inkfont", fresh_id()));
        write_legacy_openink_package(&legacy_path, &package()).unwrap();
        let mut bytes = fs::read(&legacy_path).unwrap();
        let central = bytes.windows(4).position(|w| w == b"PK\x01\x02").unwrap();
        bytes[central + 24..central + 28]
            .copy_from_slice(&((LEGACY_MAX_BYTES + 1) as u32).to_le_bytes());
        fs::write(&legacy_path, bytes).unwrap();
        assert!(read_package(&legacy_path).is_err());
        let _ = fs::remove_file(legacy_path);
    }

    #[test]
    fn glyph_free_layout_moves_an_english_word_to_the_next_line() {
        let dir = std::env::temp_dir().join(fresh_id());
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("words.inkfont");
        let mut p = package();
        p.variants = ['a', 'b', 'c', 'd', 'e', 'f'].into_iter().map(|ch| InkVariant { canvas: None,
            id: format!("u{:04x}", ch as u32), character: ch.to_string(),
            width_mm: 6., height_mm: 20., advance_mm: 6.,
            strokes: vec![vec![Point { x: 0., y: 0. }, Point { x: 6., y: 4. }]],
        }).collect();
        write_package(&path, &p).unwrap();
        // 每字 3mm + 1mm 字距；20mm 宽的行放不下 "def"，整词应搬走。
        let doc = crate::glyphs::compose(&path, "abc def", 10., 1., 3, 20., 60.).unwrap();
        assert_eq!(doc.strokes.len(), 6, "空格不产生笔迹");
        assert_eq!(doc.strokes.iter().filter(|s| s[0].y < 10.).count(), 3, "第一行只剩 abc");
        assert_eq!(doc.strokes.iter().filter(|s| s[0].y >= 10.).count(), 3, "def 整体在下一行");
        assert!((doc.strokes[3][0].x).abs() < 1e-8, "单词从新行行首开始");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn stroke_variation_makes_repeated_characters_distinct_but_keeps_structure() {
        let dir = std::env::temp_dir().join(fresh_id());
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("variation.inkfont");
        let mut p = package();
        p.variants = vec![InkVariant { canvas: None,
            id: "u6c38".into(), character: "永".into(),
            width_mm: 10., height_mm: 20., advance_mm: 10.,
            strokes: vec![
                vec![Point { x: 0., y: 4. }, Point { x: 10., y: 4. }],
                vec![Point { x: 5., y: 2. }, Point { x: 5., y: 15. }],
            ],
        }];
        write_package(&path, &p).unwrap();
        let options = |variation: Option<f64>| crate::lined_text::TextOptions {
            font_mode: "glyph".into(), path: path.to_string_lossy().into_owned(), selections: vec![],
            text: "永永永".into(), size_mm: 10., spacing_mm: 1.,
            guide_lines: vec![crate::lined_text::GuideLine { id: "l".into(), start: [10., 20.], end: [200., 20.] }],
            start_line: 0, baseline_offset_mm: 0., legacy_baseline: 1., legacy_percent: 100., legacy_seed: 1,
            centerline: false, options: Default::default(), width_mm: 210., height_mm: 297., space_mm: None,
            auto_baseline: false, stroke_variation: variation, stroke_tip: None,
            jitter: Default::default(), rules: None, paragraph: Default::default(),
        };
        let shape = |d: &crate::model::Document| -> Vec<(f64, f64, f64, f64)> {
            d.strokes.iter().map(|s| {
                let xs = s.iter().map(|p| p.x).collect::<Vec<_>>();
                let ys = s.iter().map(|p| p.y).collect::<Vec<_>>();
                let (x0, x1) = (xs.iter().cloned().fold(f64::INFINITY, f64::min), xs.iter().cloned().fold(f64::NEG_INFINITY, f64::max));
                let (y0, y1) = (ys.iter().cloned().fold(f64::INFINITY, f64::min), ys.iter().cloned().fold(f64::NEG_INFINITY, f64::max));
                ((x0 + x1) / 2., (y0 + y1) / 2., x1 - x0, y1 - y0)
            }).collect()
        };
        let (off, off_groups) = crate::lined_text::compose_with_groups(&options(None)).unwrap();
        let (on, on_groups) = crate::lined_text::compose_with_groups(&options(Some(10.))).unwrap();
        assert_eq!(off_groups, on_groups, "分组不受影响");
        assert_eq!(off.strokes.len(), 6);
        let (off_shape, on_shape) = (shape(&off), shape(&on));
        // 关闭时三个「永」应完全一致。
        for i in 0..2 {
            assert_eq!(off_shape[i].2, off_shape[i + 2].2);
            assert_eq!(off_shape[i].3, off_shape[i + 2].3);
        }
        // 现在整字会有轻微缩放/倾斜、每笔落点也会错开，所以判据是「相对位置变化很小」，
        // 而不是完全不动——骨架仍在，字不会散。
        for i in (0..6).step_by(2) {
            let (dx0, dy0) = (off_shape[i + 1].0 - off_shape[i].0, off_shape[i + 1].1 - off_shape[i].1);
            let (dx1, dy1) = (on_shape[i + 1].0 - on_shape[i].0, on_shape[i + 1].1 - on_shape[i].1);
            assert!((dx0 - dx1).abs() < 1.5 && (dy0 - dy1).abs() < 1.5, "字内笔画相对位置只能轻微变化");
        }
        // 开启后同一个字的几次出现形状不同，且变化幅度受控。
        assert_ne!(on_shape[0].2, on_shape[2].2, "同字应有可见差异");
        for (a, b) in off_shape.iter().zip(on_shape.iter()) {
            if a.2 > 1e-9 { assert!(((b.2 / a.2) - 1.).abs() <= 0.35, "宽度变化应受强度约束"); }
            if a.3 > 1e-9 { assert!(((b.3 / a.3) - 1.).abs() <= 0.35, "高度变化应受强度约束"); }
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn stroke_tip_keeps_one_stroke_per_input_and_preserves_groups() {
        let dir = std::env::temp_dir().join(fresh_id());
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("tip.inkfont");
        let mut p = package();
        p.variants = vec![InkVariant { canvas: None,
            id: "u6c38".into(), character: "永".into(),
            width_mm: 10., height_mm: 20., advance_mm: 10.,
            strokes: vec![
                vec![Point { x: 0., y: 4. }, Point { x: 10., y: 4. }],
                vec![Point { x: 5., y: 2. }, Point { x: 5., y: 15. }],
            ],
        }];
        write_package(&path, &p).unwrap();
        let options = |tip: Option<crate::stroke_tip::TipSettings>| crate::lined_text::TextOptions {
            font_mode: "glyph".into(), path: path.to_string_lossy().into_owned(), selections: vec![],
            text: "永永永".into(), size_mm: 10., spacing_mm: 1.,
            guide_lines: vec![crate::lined_text::GuideLine { id: "l".into(), start: [10., 20.], end: [200., 20.] }],
            start_line: 0, baseline_offset_mm: 0., legacy_baseline: 1., legacy_percent: 100., legacy_seed: 1,
            centerline: false, options: Default::default(), width_mm: 210., height_mm: 297., space_mm: None,
            auto_baseline: false, stroke_variation: None, stroke_tip: tip,
            jitter: Default::default(), rules: None, paragraph: Default::default(),
        };
        let (plain, plain_groups) = crate::lined_text::compose_with_groups(&options(None)).unwrap();
        let outline_tip = crate::stroke_tip::TipSettings { style: "outline".into(), width_mm: 0.6, start: 0.2, end: 0.25 };
        let (outlined, outlined_groups) = crate::lined_text::compose_with_groups(&options(Some(outline_tip))).unwrap();
        assert_eq!(plain.strokes.len(), 6);
        assert_eq!(outlined.strokes.len(), 6, "笔锋必须保持 1 条输入 → 1 条输出");
        assert_eq!(plain_groups, outlined_groups, "分组与已书写追踪不受影响");
        assert!(outlined.strokes.iter().all(|s| s.first() == s.last()), "轮廓笔锋是闭合折线");
        assert!(outlined.strokes.iter().all(|s| s.iter().all(|p| p.x.is_finite() && p.y.is_finite())));
        let taper_tip = crate::stroke_tip::TipSettings { style: "taper".into(), width_mm: 0.6, start: 0.2, end: 0.25 };
        let (tapered, tapered_groups) = crate::lined_text::compose_with_groups(&options(Some(taper_tip))).unwrap();
        assert_eq!(tapered.strokes.len(), 6);
        assert_eq!(tapered_groups, plain_groups);
        assert!(tapered.strokes.iter().all(|s| s.len() == 4), "单线尖锋只加首尾两点");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn baseline_shift_aligns_body_bottom_but_keeps_small_symbols_and_descenders() {
        let glyph = |ys: &[f64]| -> Vec<Stroke> { vec![ys.iter().map(|&y| Point { x: 1., y }).collect()] };
        assert!(baseline_shift(&glyph(&[5., 8., 11., 14., 15.3]), "中", 20., 3.).abs() <= 1.01);
        assert!(baseline_shift(&glyph(&[3., 6., 9., 12.]), "中", 20., 3.) > 2., "偏高的字应下移");
        assert_eq!(baseline_shift(&glyph(&[4.3, 5.1, 7.6]), "\"", 20., 3.), 0., "高位标点保持原位");
        assert_eq!(baseline_shift(&glyph(&[10.6, 12., 14., 15., 16., 18.]), "g", 20., 3.), 0., "下伸部保留");
    }
    #[test]
    fn normalized_coordinates_still_pass_exact_svg_validation() {
        let dir = std::env::temp_dir().join(fresh_id());
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("normalize.inkfont");
        let mut p = package();
        p.variants[0].width_mm = 20.;
        p.variants[0].height_mm = 20.;
        p.variants[0].advance_mm = 20.;
        let ys = [4., 5., 6., 7., 8., 9., 10., 11., 12., 13., 13.5];
        p.variants[0].strokes = vec![ys.iter().map(|&y| Point { x: 2., y }).collect()];
        write_package(&path, &p).unwrap();
        let mut loaded = read_package(&path).unwrap();
        let shift = baseline_shift(&loaded.variants[0].strokes, "永", loaded.variants[0].height_mm, 3.);
        assert!(shift.abs() > 0.);
        for point in loaded.variants[0].strokes.iter_mut().flatten() { point.y += shift; }
        write_package(&path, &loaded).unwrap();
        assert!(read_package(&path).is_ok(), "平移后 SVG 伴随文件仍与清单一致");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn lined_text_auto_baseline_snaps_glyph_bottom_to_the_guide() {
        let dir = std::env::temp_dir().join(fresh_id());
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("snap.inkfont");
        let mut p = package();
        p.variants = vec![InkVariant { canvas: None, id: "a".into(), character: "A".into(),
            width_mm: 20., height_mm: 20., advance_mm: 10.,
            strokes: vec![vec![Point { x: 0., y: 4. }, Point { x: 6., y: 18. }]] }];
        write_package(&path, &p).unwrap();
        let options = |auto: bool| crate::lined_text::TextOptions {
            font_mode: "glyph".into(), path: path.to_string_lossy().into_owned(), selections: vec![],
            text: "A".into(), size_mm: 10., spacing_mm: 1.,
            guide_lines: vec![crate::lined_text::GuideLine { id: "l".into(), start: [10., 20.], end: [200., 20.] }],
            start_line: 0, baseline_offset_mm: 0., legacy_baseline: 1., legacy_percent: 100., legacy_seed: 1,
            centerline: false, options: Default::default(), width_mm: 210., height_mm: 297., space_mm: None,
            auto_baseline: auto, stroke_variation: None, stroke_tip: None, jitter: Default::default(), rules: None, paragraph: Default::default(),
        };
        let bottom = |d: &crate::model::Document| d.strokes[0].iter().map(|p| p.y).fold(f64::NEG_INFINITY, f64::max) - 20.;
        let off = crate::lined_text::compose(&options(false)).unwrap();
        assert!((bottom(&off) - 1.5).abs() < 1e-6, "关闭时按 75% 基准线，底部落在横线下 1.5mm");
        let on = crate::lined_text::compose(&options(true)).unwrap();
        assert!(bottom(&on).abs() < 1e-6, "开启后墨迹底部正好贴到横线");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn v1_exchange_bidirectional_roundtrip_preserves_identity_single_point_descender_and_extensions() {
        let dir = std::env::temp_dir().join(fresh_id());
        fs::create_dir_all(&dir).unwrap();
        let demo_path = dir.join("exchange-demo.inkfont");
        // Build exact INKFONT.md Appendix exchange-demo.inkfont.
        let index_bytes = "{\"A\":[\"a-01\",\"a-02\"],\"。\":[\"stop-01\"]}".as_bytes();
        let a01 = br#"{"strokes":[[[0.1,-0.02],[0.35,-0.7],[0.6,-0.02]],[[0.22,-0.3],[0.48,-0.3]]]}"#;
        let a02 = br#"{"strokes":[[[0.08,0],[0.3,-0.64],[0.62,0]],[[0.2,-0.27],[0.46,-0.27]]]}"#;
        let stop01 = br#"{"strokes":[[[0.1,-0.04]]]}"#;
        let pressure = format!(
            "{{\"schema_version\":1,\"entries\":{{\"a-01\":{{\"trajectory_digest\":\"{}\",\"values\":[[0.4,0.6,0.2],[null,0.5]],\"origin\":[\"measured\",\"inherited\"]}}}}}}",
            inkfont_v1::sha256_hex(a01)
        )
        .into_bytes();

        let input = WritePackageInput {
            font_id: "00000000-0000-4000-8000-000000000001".into(),
            name: "交换样例".into(),
            candidates: vec![
                WriteCandidateInput { id: "a-01".into(), character: "A".into(), strokes_em: vec![], preserved_raw_json: Some(a01.to_vec()) },
                WriteCandidateInput { id: "a-02".into(), character: "A".into(), strokes_em: vec![], preserved_raw_json: Some(a02.to_vec()) },
                WriteCandidateInput { id: "stop-01".into(), character: "。".into(), strokes_em: vec![], preserved_raw_json: Some(stop01.to_vec()) },
            ],
            preserved_index_order: Some(vec![
                ("A".into(), vec!["a-01".into(), "a-02".into()]),
                ("。".into(), vec!["stop-01".into()]),
            ]),
            preserved_raw_index_json: Some(index_bytes.to_vec()),
            extensions: BTreeMap::from([("extensions/pressure-v1.json".into(), pressure.clone())]),
            previews: BTreeMap::new(),
        };
        let created = inkfont_v1::write_v1_archive(&demo_path, &input, WriteOptions::default()).unwrap();
        assert_eq!(
            created.core_sha256,
            "31b1ecf657a829dc43255839f97364b9551ecb82a44038387853faa4e641eeec"
        );

        // Import -> save -> export -> reopen without modifying trajectories preserves exact core_sha256.
        let mut imported = read_import(&demo_path).unwrap();
        imported.id = String::new();
        imported.revision = 0;
        let saved = save_at(&dir, imported).unwrap();
        let exported_path = dir.join("exported.inkfont");
        write_v1_package_with_options(
            &exported_path,
            &saved,
            WriteOptions { quantize: true, overwrite: false },
            true,
        )
        .unwrap();
        let verified = inkfont_v1::verify_v1_archive(&exported_path).unwrap();
        assert_eq!(
            verified.core_sha256,
            "31b1ecf657a829dc43255839f97364b9551ecb82a44038387853faa4e641eeec"
        );
        assert_eq!(verified.font_id, "00000000-0000-4000-8000-000000000001");
        assert_eq!(
            verified.index_order,
            vec![
                ("A".into(), vec!["a-01".into(), "a-02".into()]),
                ("。".into(), vec!["stop-01".into()]),
            ]
        );
        assert_eq!(verified.extensions.get("extensions/pressure-v1.json").unwrap(), &pressure);
        assert!(!verified.extensions.contains_key(OPENINK_EDITOR_EXT_PATH));

        // Single-point glyph places at exact baseline_y + y_em * size_mm in lined_text.
        let lined = crate::lined_text::compose(&crate::lined_text::TextOptions {
            font_mode: "glyph".into(),
            path: exported_path.to_string_lossy().into_owned(),
            selections: vec![],
            text: "A。".into(),
            size_mm: 10.,
            spacing_mm: 1.,
            guide_lines: vec![crate::lined_text::GuideLine { id: "l".into(), start: [10., 20.], end: [200., 20.] }],
            start_line: 0,
            baseline_offset_mm: 0.,
            legacy_baseline: 1.,
            legacy_percent: 100.,
            legacy_seed: 1,
            centerline: false,
            options: Default::default(),
            width_mm: 210.,
            height_mm: 297.,
            space_mm: None,
            auto_baseline: false,
            stroke_variation: None,
            stroke_tip: None,
            jitter: Default::default(),
            rules: None,
            paragraph: Default::default(),
        })
        .unwrap();
        let dot = lined.strokes.last().unwrap();
        assert_eq!(dot.len(), 1);
        assert!((dot[0].y - (20.0 + (-0.04) * 10.0)).abs() < 1e-6);

        // Editing a-01 preserves historical pressure via snapshot ref; deleting a-01 drops dangling entry.
        let mut edited = read_managed_package(&dir, &saved.id).unwrap();
        edited.variants[0].strokes[0][0].x += 0.5;
        let saved_edited = save_at(&dir, edited).unwrap();
        let edited_v1 = inkfont_v1::verify_v1_archive(&path_at(&dir, &saved_edited.id).unwrap()).unwrap();
        let p_json: serde_json::Value =
            serde_json::from_slice(edited_v1.extensions.get("extensions/pressure-v1.json").unwrap()).unwrap();
        let snap_ref = p_json["entries"]["a-01"]["source_trajectory_ref"].as_str().unwrap();
        assert!(snap_ref.starts_with("extensions/snapshots/"));
        assert!(edited_v1.extensions.contains_key(snap_ref));

        let mut deleted = saved_edited;
        deleted.variants.retain(|v| v.id != "a-01");
        let saved_deleted = save_at(&dir, deleted).unwrap();
        let deleted_v1 = inkfont_v1::verify_v1_archive(&path_at(&dir, &saved_deleted.id).unwrap()).unwrap();
        assert!(!deleted_v1.extensions.contains_key("extensions/pressure-v1.json"));

        // Descender + negative X + unknown extension roundtrip cleanly.
        let rich_path = dir.join("rich.inkfont");
        let unknown_bytes = br#"{"schema_version":1,"entries":{},"note":"keep-me"}"#;
        let rich_input = WritePackageInput {
            font_id: "00000000-0000-4000-8000-000000000009".into(),
            name: "负坐标与下伸部".into(),
            candidates: vec![WriteCandidateInput {
                id: "g-01".into(),
                character: "g".into(),
                strokes_em: vec![vec![[-0.15, -0.4], [0.45, 0.35]]],
                preserved_raw_json: None,
            }],
            preserved_index_order: None,
            preserved_raw_index_json: None,
            extensions: BTreeMap::from([("extensions/custom-v1.json".into(), unknown_bytes.to_vec())]),
            previews: BTreeMap::new(),
        };
        inkfont_v1::write_v1_archive(&rich_path, &rich_input, WriteOptions::default()).unwrap();
        let mut rich_imp = read_import(&rich_path).unwrap();
        rich_imp.id = String::new();
        rich_imp.revision = 0;
        let rich_saved = save_at(&dir, rich_imp).unwrap();
        let rich_out = dir.join("rich-out.inkfont");
        write_v1_package_with_options(
            &rich_out,
            &rich_saved,
            WriteOptions { quantize: true, overwrite: false },
            true,
        )
        .unwrap();
        let rich_v1 = inkfont_v1::verify_v1_archive(&rich_out).unwrap();
        assert_eq!(rich_v1.candidates[0].strokes, vec![vec![[-0.15, -0.4], [0.45, 0.35]]]);
        assert_eq!(rich_v1.extensions.get("extensions/custom-v1.json").unwrap(), unknown_bytes);

        let lined_g = crate::lined_text::compose(&crate::lined_text::TextOptions {
            font_mode: "glyph".into(),
            path: rich_out.to_string_lossy().into_owned(),
            selections: vec![],
            text: "g".into(),
            size_mm: 10.,
            spacing_mm: 1.,
            guide_lines: vec![crate::lined_text::GuideLine { id: "l".into(), start: [10., 20.], end: [200., 20.] }],
            start_line: 0,
            baseline_offset_mm: 0.,
            legacy_baseline: 1.,
            legacy_percent: 100.,
            legacy_seed: 1,
            centerline: false,
            options: Default::default(),
            width_mm: 210.,
            height_mm: 297.,
            space_mm: None,
            auto_baseline: false,
            stroke_variation: None,
            stroke_tip: None,
            jitter: Default::default(),
            rules: None,
            paragraph: Default::default(),
        })
        .unwrap();
        assert!((lined_g.strokes[0][1].y - (20.0 + 0.35 * 10.0)).abs() < 1e-6);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn converts_legacy_openink_deterministically_without_touching_source() {
        let dir = std::env::temp_dir().join(fresh_id());
        fs::create_dir_all(&dir).unwrap();
        let src = dir.join("legacy-openink.inkfont");
        let dst1 = dir.join("converted-1.inkfont");
        let dst2 = dir.join("converted-2.inkfont");

        let mut old = package();
        old.id = "legacy-pack-1".into();
        old.name = "旧OpenInk字包".into();
        old.variants = vec![
            InkVariant {
                id: "Var_Upper".into(),
                character: "A".into(),
                width_mm: 20.,
                height_mm: 20.,
                advance_mm: 12.,
                strokes: vec![vec![Point { x: 4., y: 11. }, Point { x: 12., y: 15. }]],
                canvas: None,
            },
            InkVariant {
                id: "v2".into(),
                character: "A".into(),
                width_mm: 20.,
                height_mm: 20.,
                advance_mm: 12.,
                strokes: vec![vec![Point { x: 2., y: 5. }, Point { x: 10., y: 15. }]],
                canvas: None,
            },
        ];
        write_legacy_openink_package(&src, &old).unwrap();
        let src_bytes = fs::read(&src).unwrap();

        // Strict v1 reader MUST reject legacy openink-font.
        assert!(inkfont_v1::read_v1_archive(&src).is_err());
        // App read_package & load_font MUST still work transparently.
        assert_eq!(read_package(&src).unwrap().variants.len(), 2);
        assert!(load_font(&src).is_ok());

        let r1 = convert_legacy_to_v1(&src, &dst1, true).unwrap();
        let r2 = convert_legacy_to_v1(&src, &dst2, true).unwrap();
        assert_eq!(fs::read(&src).unwrap(), src_bytes, "source file must remain untouched");
        assert_eq!(r1.font_id, "db6ddf0e-dcc2-56d3-8d84-336d166ab2a1");
        assert_eq!(r1.font_id, r2.font_id);
        assert_eq!(r1.core_sha256, r2.core_sha256);
        assert_eq!(r1.converted_candidates, 2);
        assert!(r1.excluded_candidates.is_empty());
        assert!(r1.unpreserved_fields.contains(&"advance_mm".to_string()));

        // Existing destination must not be overwritten.
        assert!(convert_legacy_to_v1(&src, &dst1, true).is_err());

        let v1 = inkfont_v1::verify_v1_archive(&dst1).unwrap();
        assert_eq!(v1.candidates[0].id, "89396774-126c-5746-a9f9-e5ce8012355b");
        assert_eq!(v1.candidates[0].strokes, vec![vec![[0.2, -0.2], [0.6, 0.0]]]);
        assert_eq!(v1.index_order[0].1.len(), 2);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn converts_legacy_inkstruct_with_exclusions_math_axis_and_extensions() {
        let dir = std::env::temp_dir().join(fresh_id());
        fs::create_dir_all(&dir).unwrap();
        let src = dir.join("legacy-inkstruct.inkfont");
        let dst = dir.join("converted-inkstruct.inkfont");

        let traj_ok = br#"{"character":"A","coordinate_space":"em-y-down-baseline-0.88","schema_version":"inkfont_trajectory_v1","strokes":[{"order":1,"dynamic_origin":{"pressure":"measured","time":"measured","pen_state":"measured"},"points":[{"x":0.2,"y":0.68,"pressure":0.5,"t_ms":100,"pen_state":"down"},{"x":0.6,"y":0.88,"pressure":0.8,"t_ms":150,"pen_state":"up"}]}]}"#;
        let cid_ok = "5043aacf-f1cb-533c-9622-79ac94c02712";
        let cid_disabled = "11111111-1111-4111-8111-111111111111";
        let cid_rejected = "22222222-2222-4222-8222-222222222222";
        let cid_pending = "33333333-3333-4333-8333-333333333333";

        let index = serde_json::to_vec(&serde_json::json!({
            "selection_policy": "style-priority-uniform-v1",
            "candidates": [
                { "candidate_id": cid_ok, "character": "A", "enabled": true, "file": "glyphs/t1.json", "letter_style": "italic" },
                { "candidate_id": cid_disabled, "character": "A", "enabled": false, "file": "glyphs/t1.json" },
                { "candidate_id": cid_rejected, "character": "A", "enabled": true, "file": "glyphs/t1.json" },
                { "candidate_id": cid_pending, "character": "A", "enabled": true, "file": "glyphs/t1.json" }
            ]
        }))
        .unwrap();
        let metrics = serde_json::to_vec(&serde_json::json!({
            cid_ok: { "advance": 0.7, "ascent": 0.88, "baseline": 0.88, "descent": 0.25, "math_axis": 0.25 }
        }))
        .unwrap();
        let provenance = serde_json::to_vec(&serde_json::json!({
            cid_ok: { "source_kind": "recorded", "review_status": "unreviewed" },
            cid_rejected: { "source_kind": "recorded", "review_status": "rejected" },
            cid_pending: { "source_kind": "recorded", "review_status": "pending_review" }
        }))
        .unwrap();

        let files: Vec<(&str, &[u8])> = vec![
            ("index.json", &index),
            ("metrics.json", &metrics),
            ("provenance.json", &provenance),
            ("glyphs/t1.json", traj_ok),
        ];
        let mut members = serde_json::Map::new();
        for (p, b) in &files {
            members.insert(
                (*p).into(),
                serde_json::json!({ "bytes": b.len(), "sha256": inkfont_v1::sha256_hex(b) }),
            );
        }
        let manifest = serde_json::to_vec(&serde_json::json!({
            "format": "inkstruct_font",
            "format_version": "1.0",
            "font_id": "db8bc56c-5864-52c4-95c9-fed05f8ccc52",
            "name": "InkStruct Old",
            "members": members
        }))
        .unwrap();
        {
            let file = File::create(&src).unwrap();
            let mut zip = ZipWriter::new(file);
            let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
            zip.start_file("manifest.json", opts).unwrap();
            zip.write_all(&manifest).unwrap();
            for (p, b) in &files {
                zip.start_file(*p, opts).unwrap();
                zip.write_all(b).unwrap();
            }
            zip.finish().unwrap();
        }

        // Strict v1 reader MUST reject legacy inkstruct_font.
        assert!(inkfont_v1::read_v1_archive(&src).is_err());

        let report = convert_legacy_to_v1(&src, &dst, true).unwrap();
        assert_eq!(report.font_id, "db8bc56c-5864-52c4-95c9-fed05f8ccc52");
        assert_eq!(report.converted_candidates, 1);
        assert_eq!(report.excluded_candidates.len(), 3);
        assert_eq!(report.excluded_candidates[0].reason, "disabled");
        assert_eq!(report.excluded_candidates[1].reason, "review_status:rejected");
        assert_eq!(report.excluded_candidates[2].reason, "review_status:pending_review");

        let v1 = inkfont_v1::verify_v1_archive(&dst).unwrap();
        assert_eq!(v1.candidates[0].id, cid_ok);
        assert_eq!(v1.candidates[0].strokes, vec![vec![[0.2, -0.2], [0.6, 0.0]]]);
        let math: serde_json::Value =
            serde_json::from_slice(v1.extensions.get("extensions/math-metrics-v1.json").unwrap()).unwrap();
        assert_eq!(math["entries"][cid_ok]["math_axis_em"], -0.25);
        let timing: serde_json::Value =
            serde_json::from_slice(v1.extensions.get("extensions/timing-v1.json").unwrap()).unwrap();
        assert_eq!(timing["entries"][cid_ok]["t_ms"], serde_json::json!([[0.0, 50.0]]));
        let prov: serde_json::Value =
            serde_json::from_slice(v1.extensions.get("extensions/provenance-v1.json").unwrap()).unwrap();
        assert_eq!(prov["entries"][cid_ok]["letter_style"], "italic");

        // Direct import via read_import also succeeds and produces a valid v1 managed package.
        let mut imp = read_import(&src).unwrap();
        imp.id = String::new();
        imp.revision = 0;
        let saved = save_at(&dir, imp).unwrap();
        assert_eq!(saved.variants.len(), 1);
        assert!(inkfont_v1::verify_v1_archive(&path_at(&dir, &saved.id).unwrap()).is_ok());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn empty_managed_package_uses_draft_until_first_glyph_so_no_invalid_v1_zip_is_written() {
        let dir = std::env::temp_dir().join(fresh_id());
        let empty = InkPackage {
            format: "inkfont".into(),
            version: 1,
            id: String::new(),
            name: "空字包".into(),
            revision: 0,
            variants: vec![],
            font_id: None,
            v1_state: None,
        };
        let created = save_at(&dir, empty).unwrap();
        assert_eq!(created.revision, 1);
        assert!(!path_at(&dir, &created.id).unwrap().exists());
        assert_eq!(list_at(&dir).unwrap().len(), 1);
        let loaded = read_managed_package(&dir, &created.id).unwrap();
        assert_eq!(loaded.variants.len(), 0);

        let mut filled = loaded;
        filled.variants.push(InkVariant {
            id: "dot-01".into(),
            character: "。".into(),
            width_mm: 20.,
            height_mm: 20.,
            advance_mm: 2.,
            strokes: vec![vec![Point { x: 2., y: 14.2 }]],
            canvas: None,
        });
        let saved = save_at(&dir, filled).unwrap();
        assert_eq!(saved.revision, 2);
        let zip_path = path_at(&dir, &saved.id).unwrap();
        assert!(zip_path.exists());
        assert!(!draft_path(&dir, &saved.id).unwrap().exists());
        let v1 = inkfont_v1::verify_v1_archive(&zip_path).unwrap();
        let pt = v1.candidates[0].strokes[0][0];
        assert!((pt[0] - 0.1).abs() < 1e-12 && (pt[1] - (-0.04)).abs() < 1e-12);

        let exported = dir.join("dot-exported.inkfont");
        write_v1_package_with_options(
            &exported,
            &saved,
            WriteOptions { quantize: true, overwrite: false },
            true,
        )
        .unwrap();
        let exported_v1 = inkfont_v1::verify_v1_archive(&exported).unwrap();
        assert_eq!(exported_v1.candidates[0].strokes, vec![vec![[0.1, -0.04]]]);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn external_spec_and_inkstruct_fixtures_cross_verify_when_provided() {
        let Ok(fixtures) = std::env::var("OPENINK_INKFONT_EXTERNAL_FIXTURES") else {
            return;
        };
        let fixtures = PathBuf::from(fixtures);
        // 1. Exact Python-generated exchange-demo.inkfont from INKFONT.md Appendix.
        let demo = fixtures.join("exchange-demo.inkfont");
        if demo.exists() {
            let v1 = inkfont_v1::verify_v1_archive(&demo).unwrap();
            assert_eq!(
                v1.core_sha256,
                "31b1ecf657a829dc43255839f97364b9551ecb82a44038387853faa4e641eeec"
            );
            assert_eq!(v1.index_order.len(), 2);
            assert_eq!(v1.candidates.len(), 3);
            let pkg = read_package(&demo).unwrap();
            let dir = std::env::temp_dir().join(fresh_id());
            let mut imp = pkg;
            imp.id = String::new();
            imp.revision = 0;
            let saved = save_at(&dir, imp).unwrap();
            let out = dir.join("roundtrip-demo.inkfont");
            write_v1_package_with_options(
                &out,
                &saved,
                WriteOptions { quantize: true, overwrite: false },
                true,
            )
            .unwrap();
            let rt = inkfont_v1::verify_v1_archive(&out).unwrap();
            assert_eq!(rt.core_sha256, v1.core_sha256);
            let _ = fs::remove_dir_all(&dir);
        }
        // 2. Real InkStruct legacy two-shapes.inkfont & reference two-shapes-v1.inkfont.
        let old_two = fixtures.join("two-shapes.inkfont");
        let ref_two = fixtures.join("two-shapes-v1.inkfont");
        if old_two.exists() && ref_two.exists() {
            let ref_v1 = inkfont_v1::verify_v1_archive(&ref_two).unwrap();
            assert!(inkfont_v1::read_v1_archive(&old_two).is_err());
            let dir = std::env::temp_dir().join(fresh_id());
            fs::create_dir_all(&dir).unwrap();
            let converted_path = dir.join("converted-two-shapes.inkfont");
            let report = convert_legacy_to_v1(&old_two, &converted_path, true).unwrap();
            let conv_v1 = inkfont_v1::verify_v1_archive(&converted_path).unwrap();
            assert_eq!(report.font_id, ref_v1.font_id);
            assert_eq!(conv_v1.index_order, ref_v1.index_order);
            assert_eq!(conv_v1.candidates.len(), ref_v1.candidates.len());
            for (got, want) in conv_v1.candidates.iter().zip(&ref_v1.candidates) {
                assert_eq!(got.id, want.id);
                assert_eq!(got.character, want.character);
                assert_eq!(got.strokes, want.strokes);
            }
            assert_eq!(
                conv_v1.core_sha256, ref_v1.core_sha256,
                "Converted InkStruct two-shapes.inkfont must match InkStruct's reference two-shapes-v1.inkfont core_sha256"
            );
            let _ = fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn review_regressions_preserve_alt_serializer_bytes_guard_editor_ext_and_legacy_compat() {
        let dir = std::env::temp_dir().join(fresh_id());
        fs::create_dir_all(&dir).unwrap();

        // 1. Alternative JSON serializer (spaces + 0.0 + full-precision) must keep exact raw bytes & core_sha256
        //    across import -> save -> reload from disk -> quantized export.
        let alt_path = dir.join("alt-serializer.inkfont");
        let g1_raw = br#"{ "strokes": [ [ [0.08, 0.0], [0.3, -0.64], [0.62, 0.0] ] ] }"#;
        let g2_raw = br#"{ "strokes": [ [ [0.1, -0.04] ] ] }"#;
        let alt_in = WritePackageInput {
            font_id: "00000000-0000-4000-8000-000000000077".into(),
            name: "另类序列化器".into(),
            candidates: vec![
                WriteCandidateInput { id: "g1".into(), character: "A".into(), strokes_em: vec![], preserved_raw_json: Some(g1_raw.to_vec()) },
                WriteCandidateInput { id: "g2".into(), character: "。".into(), strokes_em: vec![], preserved_raw_json: Some(g2_raw.to_vec()) },
            ],
            preserved_index_order: None,
            preserved_raw_index_json: None,
            extensions: BTreeMap::new(),
            previews: BTreeMap::new(),
        };
        let orig_v1 = inkfont_v1::write_v1_archive(&alt_path, &alt_in, WriteOptions::default()).unwrap();
        let mut imp = read_import(&alt_path).unwrap();
        imp.id = String::new();
        imp.revision = 0;
        let saved = save_at(&dir, imp).unwrap();
        // Simulate app restart by reading back from managed disk storage.
        let reloaded = read_managed_package(&dir, &saved.id).unwrap();
        let out_path = dir.join("alt-exported.inkfont");
        write_v1_package_with_options(
            &out_path,
            &reloaded,
            WriteOptions { quantize: true, overwrite: false },
            true,
        )
        .unwrap();
        let exported_v1 = inkfont_v1::verify_v1_archive(&out_path).unwrap();
        assert_eq!(exported_v1.candidates[0].raw_json, g1_raw);
        assert_eq!(exported_v1.candidates[1].raw_json, g2_raw);
        assert_eq!(exported_v1.core_sha256, orig_v1.core_sha256);

        // 2. Malformed openink-editor-v1.json (negative height / zero canvas) must be ignored safely.
        let poisoned_path = dir.join("poisoned-editor.inkfont");
        let g_raw = br#"{"strokes":[[[0.1,-0.2],[0.5,-0.2]]]}"#;
        let bad_editor = serde_json::to_vec(&serde_json::json!({
            "schema_version": 1,
            "entries": {
                "g1": {
                    "trajectory_digest": inkfont_v1::sha256_hex(g_raw),
                    "width_mm": -10.0,
                    "height_mm": -5.0,
                    "advance_mm": 0.0,
                    "canvas": { "x": 0.0, "y": 0.0, "width": 0.0, "height": 0.0 }
                }
            }
        }))
        .unwrap();
        let poison_in = WritePackageInput {
            font_id: "00000000-0000-4000-8000-000000000088".into(),
            name: "异常编辑器扩展".into(),
            candidates: vec![WriteCandidateInput { id: "g1".into(), character: "A".into(), strokes_em: vec![], preserved_raw_json: Some(g_raw.to_vec()) }],
            preserved_index_order: None,
            preserved_raw_index_json: None,
            extensions: BTreeMap::from([(OPENINK_EDITOR_EXT_PATH.into(), bad_editor)]),
            previews: BTreeMap::new(),
        };
        inkfont_v1::write_v1_archive(&poisoned_path, &poison_in, WriteOptions::default()).unwrap();
        let safe_font = load_font(&poisoned_path).unwrap();
        assert_eq!(safe_font.glyphs["A"].height_mm, DEFAULT_FACE_HEIGHT_MM);
        assert!(safe_font.glyphs["A"].advance_mm > 0.0 && safe_font.glyphs["A"].advance_mm.is_finite());

        // 3. Legacy openink-font with coordinates > 10 em still reads & loads cleanly without regression.
        let wide_legacy_path = dir.join("wide-legacy.inkfont");
        let mut wide = package();
        wide.id = "wide-legacy".into();
        wide.variants[0].height_mm = 10.;
        wide.variants[0].width_mm = 150.;
        wide.variants[0].advance_mm = 150.;
        wide.variants[0].strokes = vec![vec![Point { x: 0., y: 0. }, Point { x: 150., y: 10. }]];
        write_legacy_openink_package(&wide_legacy_path, &wide).unwrap();
        assert_eq!(read_package(&wide_legacy_path).unwrap().variants[0].strokes[0][1].x, 150.);
        assert!(load_font(&wide_legacy_path).is_ok());

        // 4. Legacy openink-font read_import uses exact UUIDv5 candidate IDs matching convert_legacy_to_v1,
        //    and upgrading a managed legacy package with a single-point stroke succeeds in save_at.
        let legacy_managed = dir.join("legacy-managed.inkfont");
        let mut lm = package();
        lm.id = "legacy-managed".into();
        lm.revision = 1;
        write_legacy_openink_package(&legacy_managed, &lm).unwrap();
        let conv_dst = dir.join("legacy-managed-conv.inkfont");
        let conv_report = convert_legacy_to_v1(&legacy_managed, &conv_dst, true).unwrap();
        let conv_v1 = inkfont_v1::verify_v1_archive(&conv_dst).unwrap();
        let imp_legacy = read_import(&legacy_managed).unwrap();
        assert_eq!(imp_legacy.font_id.as_deref(), Some(conv_report.font_id.as_str()));
        assert_eq!(imp_legacy.variants[0].id, conv_v1.candidates[0].id);

        let mut loaded_legacy = read_managed_package(&dir, "legacy-managed").unwrap();
        loaded_legacy.variants.push(InkVariant {
            id: "dot-01".into(),
            character: "。".into(),
            width_mm: 20.,
            height_mm: 20.,
            advance_mm: 2.,
            strokes: vec![vec![Point { x: 2., y: 14.2 }]],
            canvas: None,
        });
        let upgraded = save_at(&dir, loaded_legacy).unwrap();
        assert_eq!(upgraded.revision, 2);
        assert!(inkfont_v1::verify_v1_archive(&legacy_managed).is_ok());

        let _ = fs::remove_dir_all(&dir);
    }
}
