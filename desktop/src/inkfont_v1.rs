//! Unified `.inkfont` v1 exchange codec, strict validator, and legacy converters
//! implementing INKFONT.md v1.
use crate::model::{Point, Stroke};
use serde::{
    de::{MapAccess, Visitor},
    Deserialize, Deserializer, Serialize,
};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    fmt,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::Path,
};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

pub const FORMAT_V1: &str = "inkfont";
pub const FORMAT_VERSION_V1: u32 = 1;
pub const MAX_ARCHIVE_BYTES: u64 = 256 * 1024 * 1024;
pub const MAX_TOTAL_UNCOMPRESSED_BYTES: u64 = 1024 * 1024 * 1024;
pub const MAX_MEMBER_BYTES: u64 = 384 * 1024 * 1024;
pub const MAX_ZIP_MEMBERS: usize = 60_000;
pub const MAX_CANDIDATES: usize = 30_000;
pub const MAX_POINTS_PER_CANDIDATE: usize = 100_000;
pub const MAX_TOTAL_PRIMARY_POINTS: usize = 30_000_000;
pub const MAX_COORD_EM: f64 = 10.0;
pub const MAX_NAME_SCALARS: usize = 128;
pub const DEFAULT_FACE_HEIGHT_MM: f64 = 20.0;
pub const OPENINK_BASELINE_RATIO: f64 = 0.75;
pub const OPENINK_EDITOR_EXT_PATH: &str = "extensions/openink-editor-v1.json";

/// RFC 4122 `NAMESPACE_URL` (`6ba7b811-9dad-11d1-80b4-00c04fd430c8`).
pub const NAMESPACE_URL: [u8; 16] = [
    0x6b, 0xa7, 0xb8, 0x11, 0x9d, 0xad, 0x11, 0xd1, 0x80, 0xb4, 0x00, 0xc0, 0x4f, 0xd4, 0x30,
    0xc8,
];

const VALID_ORIGINS: [&str; 6] = [
    "measured",
    "inherited",
    "inherited_retimed",
    "synthesized",
    "absent",
    "unknown",
];
const VALID_PEN_STATES: [&str; 3] = ["down", "up", "end"];
const VALID_SOURCE_KINDS: [&str; 5] = ["recorded", "generated", "reused", "composed", "unknown"];
const VALID_LETTER_STYLES: [&str; 3] = ["upright", "italic", "unspecified"];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DetectedFormat {
    V1,
    LegacyOpenInkV1,
    LegacyInkStructV1,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MemberDigest {
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ManifestV1 {
    pub format: String,
    pub format_version: u32,
    pub font_id: String,
    pub name: String,
    pub members: BTreeMap<String, MemberDigest>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TrajectoryV1 {
    pub strokes: Vec<Vec<[f64; 2]>>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CandidateV1 {
    pub id: String,
    pub character: String,
    pub strokes: Vec<Vec<[f64; 2]>>,
    pub raw_json: Vec<u8>,
}

#[derive(Clone, Debug)]
pub struct PackageV1 {
    pub font_id: String,
    pub name: String,
    pub index_order: Vec<(String, Vec<String>)>,
    pub raw_index_json: Option<Vec<u8>>,
    pub candidates: Vec<CandidateV1>,
    pub extensions: BTreeMap<String, Vec<u8>>,
    pub previews: BTreeMap<String, Vec<u8>>,
    pub members: BTreeMap<String, MemberDigest>,
    pub core_sha256: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct OpenInkEditorCanvas {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct OpenInkEditorEntry {
    pub trajectory_digest: String,
    pub width_mm: f64,
    pub height_mm: f64,
    pub advance_mm: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub canvas: Option<OpenInkEditorCanvas>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct OpenInkEditorExtension {
    pub schema_version: u32,
    pub entries: BTreeMap<String, OpenInkEditorEntry>,
}

/// Carried optionally on `InkPackage` across UI/IPC save cycles so unchanged
/// v1 trajectories and extensions (including unknown ones) survive roundtrip.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct RoundtripState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_index_json: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub index_order: Vec<(String, Vec<String>)>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub original_glyphs: BTreeMap<String, OriginalGlyphSnapshot>,
    /// Preserved extension files (path -> UTF-8 JSON or raw bytes base64-free via Vec<u8>).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub extensions: BTreeMap<String, Vec<u8>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub previews: BTreeMap<String, Vec<u8>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct OriginalGlyphSnapshot {
    pub height_mm: f64,
    pub strokes: Vec<Stroke>,
    pub raw_json: String,
    #[serde(default)]
    pub preserve_on_export: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct ExcludedCandidate {
    pub candidate_id: String,
    pub character: String,
    pub reason: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ConversionReport {
    pub source_format: String,
    pub font_id: String,
    pub core_sha256: String,
    pub converted_candidates: usize,
    pub excluded_candidates: Vec<ExcludedCandidate>,
    pub unpreserved_fields: Vec<String>,
    pub behavior_notes: Vec<String>,
}

#[derive(Clone, Copy, Debug)]
pub struct WriteOptions {
    pub quantize: bool,
    pub overwrite: bool,
}

impl Default for WriteOptions {
    fn default() -> Self {
        Self {
            quantize: true,
            overwrite: false,
        }
    }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub fn fresh_uuid_v4() -> String {
    uuid::Uuid::new_v4().to_string()
}

pub fn is_lowercase_uuid(s: &str) -> bool {
    parse_lowercase_uuid(s).is_some()
}

pub fn parse_lowercase_uuid(s: &str) -> Option<[u8; 16]> {
    let bytes = s.as_bytes();
    if bytes.len() != 36 {
        return None;
    }
    for &idx in &[8usize, 13, 18, 23] {
        if bytes[idx] != b'-' {
            return None;
        }
    }
    let hex_val = |b: u8| -> Option<u8> {
        match b {
            b'0'..=b'9' => Some(b - b'0'),
            b'a'..=b'f' => Some(b - b'a' + 10),
            _ => None,
        }
    };
    let mut out = [0u8; 16];
    let mut pos = 0usize;
    for byte in &mut out {
        if matches!(pos, 8 | 13 | 18 | 23) {
            pos += 1;
        }
        let hi = hex_val(bytes[pos])?;
        let lo = hex_val(bytes[pos + 1])?;
        *byte = (hi << 4) | lo;
        pos += 2;
    }
    Some(out)
}

pub fn format_uuid(bytes: &[u8; 16]) -> String {
    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0], bytes[1], bytes[2], bytes[3],
        bytes[4], bytes[5],
        bytes[6], bytes[7],
        bytes[8], bytes[9],
        bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]
    )
}

/// Pure-Rust FIPS 180-4 SHA-1 used exclusively for RFC 4122 UUIDv5 derivation
/// mandated by INKFONT.md for OpenInk legacy migration.
fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [
        0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0,
    ];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = data.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[4 * i],
                chunk[4 * i + 1],
                chunk[4 * i + 2],
                chunk[4 * i + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let [mut a, mut b, mut c, mut d, mut e] = h;
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDCu32),
                _ => (b ^ c ^ d, 0xCA62C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
    }
    let mut out = [0u8; 20];
    for (i, word) in h.iter().enumerate() {
        out[4 * i..4 * i + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

pub fn uuid5_bytes(namespace: &[u8; 16], name: &str) -> [u8; 16] {
    let mut input = Vec::with_capacity(16 + name.len());
    input.extend_from_slice(namespace);
    input.extend_from_slice(name.as_bytes());
    let digest = sha1(&input);
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    bytes[6] = (bytes[6] & 0x0f) | 0x50;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    bytes
}

pub fn uuid5(namespace: &[u8; 16], name: &str) -> String {
    format_uuid(&uuid5_bytes(namespace, name))
}

pub fn openink_legacy_font_id(old_package_id: &str) -> String {
    uuid5(&NAMESPACE_URL, &format!("urn:inkfont:openink-v1:{old_package_id}"))
}

pub fn openink_legacy_candidate_id(font_id: &str, old_variant_id: &str) -> Result<String, String> {
    let ns = parse_lowercase_uuid(font_id).ok_or("无效的 font_id UUID")?;
    Ok(uuid5(&ns, old_variant_id))
}

pub fn is_valid_candidate_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    if bytes.is_empty() || bytes.len() > 64 {
        return false;
    }
    let is_lower_alnum = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    if !is_lower_alnum(bytes[0]) {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|&b| is_lower_alnum(b) || b == b'_' || b == b'-')
}

pub fn is_lowercase_sha256(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn validate_member_path(path: &str) -> Result<(), String> {
    if path.is_empty() || path.starts_with('/') || path.ends_with('/') {
        return Err(format!("成员路径非法：{path}"));
    }
    if path.contains(['\\', ':']) || path.chars().any(char::is_control) {
        return Err(format!("成员路径包含禁止字符：{path}"));
    }
    for segment in path.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(format!("成员路径包含非法段：{path}"));
        }
    }
    Ok(())
}

/// Exact decimal half-away-from-zero quantization to 0.001 em grid (`milli` = units of 0.001).
pub fn quantize_em_milli(value: f64) -> Result<i64, String> {
    if !value.is_finite() || value.abs() > MAX_COORD_EM {
        return Err(format!("轨迹坐标超出 [-{MAX_COORD_EM}, {MAX_COORD_EM}] em：{value}"));
    }
    if value == 0.0 || value.abs() < 0.0005 {
        return Ok(0);
    }
    let neg = value.is_sign_negative();
    let abs = value.abs();
    // Use Rust's shortest round-trip decimal representation (Ryū) so exact decimal
    // midpoints like 0.2555 never lose half-way rounding to IEEE-754 *1000 noise.
    let s = abs.to_string();
    let (int_part, frac_part) = if let Some((mantissa, exp)) = s.split_once(['e', 'E']) {
        let exp: i32 = exp.parse().map_err(|_| "坐标数值格式无效")?;
        let mut digits = String::new();
        let mut frac_len = 0i32;
        if let Some((a, b)) = mantissa.split_once('.') {
            digits.push_str(a);
            digits.push_str(b);
            frac_len = b.len() as i32;
        } else {
            digits.push_str(mantissa);
        }
        let shift = exp - frac_len;
        if shift >= 0 {
            let mut full = digits;
            for _ in 0..shift {
                full.push('0');
            }
            (full, String::new())
        } else {
            let neg_shift = (-shift) as usize;
            if digits.len() <= neg_shift {
                let mut frac = "0".repeat(neg_shift - digits.len());
                frac.push_str(&digits);
                ("0".to_string(), frac)
            } else {
                let split = digits.len() - neg_shift;
                (digits[..split].to_string(), digits[split..].to_string())
            }
        }
    } else if let Some((a, b)) = s.split_once('.') {
        (a.to_string(), b.to_string())
    } else {
        (s, String::new())
    };

    let int_val: i64 = int_part.parse().map_err(|_| "坐标整数部分无效")?;
    let fb = frac_part.as_bytes();
    let d1 = fb.first().map_or(0, |&b| (b - b'0') as i64);
    let d2 = fb.get(1).map_or(0, |&b| (b - b'0') as i64);
    let d3 = fb.get(2).map_or(0, |&b| (b - b'0') as i64);
    let round_up = fb.get(3).is_some_and(|&b| b >= b'5');
    let mut milli = int_val * 1000 + d1 * 100 + d2 * 10 + d3;
    if round_up {
        milli += 1;
    }
    if milli > (MAX_COORD_EM as i64) * 1000 {
        return Err(format!("量化后坐标超出 {MAX_COORD_EM} em"));
    }
    if milli == 0 {
        Ok(0)
    } else if neg {
        Ok(-milli)
    } else {
        Ok(milli)
    }
}

pub fn quantize_em(value: f64) -> Result<f64, String> {
    let m = quantize_em_milli(value)?;
    Ok(if m == 0 { 0.0 } else { m as f64 / 1000.0 })
}

fn push_milli_json(out: &mut String, milli: i64) {
    if milli == 0 {
        out.push('0');
        return;
    }
    let neg = milli < 0;
    let abs = milli.unsigned_abs();
    let whole = abs / 1000;
    let frac = abs % 1000;
    if neg {
        out.push('-');
    }
    out.push_str(&whole.to_string());
    if frac != 0 {
        out.push('.');
        let s = format!("{frac:03}");
        out.push_str(s.trim_end_matches('0'));
    }
}

fn push_f64_json(out: &mut String, value: f64) -> Result<(), String> {
    if !value.is_finite() || value.abs() > MAX_COORD_EM {
        return Err(format!("轨迹坐标非法或超限：{value}"));
    }
    if value == 0.0 {
        out.push('0');
        return Ok(());
    }
    if value.fract() == 0.0 && value.abs() <= 1e12 {
        out.push_str(&(value as i64).to_string());
    } else {
        out.push_str(&value.to_string());
    }
    Ok(())
}

pub fn encode_trajectory_json(strokes: &[Vec<[f64; 2]>], quantize: bool) -> Result<Vec<u8>, String> {
    if strokes.is_empty() {
        return Err("轨迹至少需要一条笔段".into());
    }
    let mut out = String::from("{\"strokes\":[");
    let mut pts = 0usize;
    for (si, stroke) in strokes.iter().enumerate() {
        if stroke.is_empty() {
            return Err("轨迹包含空笔段".into());
        }
        pts += stroke.len();
        if pts > MAX_POINTS_PER_CANDIDATE {
            return Err("单候选轨迹超过 100,000 点".into());
        }
        if si > 0 {
            out.push(',');
        }
        out.push('[');
        for (pi, &[x, y]) in stroke.iter().enumerate() {
            if pi > 0 {
                out.push(',');
            }
            out.push('[');
            if quantize {
                push_milli_json(&mut out, quantize_em_milli(x)?);
                out.push(',');
                push_milli_json(&mut out, quantize_em_milli(y)?);
            } else {
                push_f64_json(&mut out, x)?;
                out.push(',');
                push_f64_json(&mut out, y)?;
            }
            out.push(']');
        }
        out.push(']');
    }
    out.push_str("]}");
    Ok(out.into_bytes())
}

pub fn encode_index_json(index_order: &[(String, Vec<String>)]) -> Result<Vec<u8>, String> {
    if index_order.is_empty() {
        return Err("index.json 不能为空对象".into());
    }
    let mut out = String::from("{");
    for (i, (ch, ids)) in index_order.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&serde_json::to_string(ch).map_err(|e| e.to_string())?);
        out.push(':');
        out.push_str(&serde_json::to_string(ids).map_err(|e| e.to_string())?);
    }
    out.push('}');
    Ok(out.into_bytes())
}

pub fn compute_core_sha256(
    font_id: &str,
    members: &BTreeMap<String, MemberDigest>,
    candidate_ids: &[String],
) -> Result<String, String> {
    let mut core_paths = Vec::with_capacity(1 + candidate_ids.len());
    core_paths.push("index.json".to_string());
    for cid in candidate_ids {
        core_paths.push(format!("glyphs/{cid}.json"));
    }
    core_paths.sort();
    let mut payload = format!("inkfont/1\n{font_id}\n");
    for path in &core_paths {
        let digest = members
            .get(path)
            .ok_or_else(|| format!("缺少核心成员摘要：{path}"))?;
        payload.push_str(path);
        payload.push('\t');
        payload.push_str(&digest.sha256);
        payload.push('\n');
    }
    Ok(sha256_hex(payload.as_bytes()))
}

// ---------------------------------------------------------------------------
// Strict JSON duplicate-key validator (rejects duplicates at every nesting level)
// ---------------------------------------------------------------------------

struct JsonChecker<'a> {
    src: &'a str,
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> JsonChecker<'a> {
    fn new(s: &'a str) -> Self {
        Self {
            src: s,
            bytes: s.as_bytes(),
            pos: 0,
        }
    }
    fn skip_ws(&mut self) {
        while self.pos < self.bytes.len() {
            match self.bytes[self.pos] {
                b' ' | b'\t' | b'\r' | b'\n' => self.pos += 1,
                _ => break,
            }
        }
    }
    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }
    fn check_value(&mut self, depth: usize) -> Result<(), String> {
        if depth > 128 {
            return Err("JSON 嵌套层数过多".into());
        }
        self.skip_ws();
        match self.peek() {
            Some(b'{') => self.check_object(depth + 1),
            Some(b'[') => self.check_array(depth + 1),
            Some(b'"') => self.parse_string().map(|_| ()),
            Some(b't') => self.expect_literal(b"true"),
            Some(b'f') => self.expect_literal(b"false"),
            Some(b'n') => self.expect_literal(b"null"),
            Some(b'-' | b'0'..=b'9') => self.skip_number(),
            _ => Err("JSON 语法无效".into()),
        }
    }
    fn expect_literal(&mut self, lit: &[u8]) -> Result<(), String> {
        if self.bytes[self.pos..].starts_with(lit) {
            self.pos += lit.len();
            Ok(())
        } else {
            Err("JSON 字面量无效".into())
        }
    }
    fn skip_number(&mut self) -> Result<(), String> {
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.peek() {
            Some(b'0') => self.pos += 1,
            Some(b'1'..=b'9') => {
                while matches!(self.peek(), Some(b'0'..=b'9')) {
                    self.pos += 1;
                }
            }
            _ => return Err("JSON 数值无效".into()),
        }
        if self.peek() == Some(b'.') {
            self.pos += 1;
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err("JSON 小数部分无效".into());
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.pos += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err("JSON 指数部分无效".into());
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        Ok(())
    }
    fn parse_hex4(&mut self) -> Result<u16, String> {
        if self.pos + 4 > self.bytes.len() {
            return Err("JSON Unicode 转义截断".into());
        }
        let s = std::str::from_utf8(&self.bytes[self.pos..self.pos + 4])
            .map_err(|_| "JSON Unicode 转义无效")?;
        self.pos += 4;
        u16::from_str_radix(s, 16).map_err(|_| "JSON Unicode 转义无效".into())
    }
    fn parse_string(&mut self) -> Result<String, String> {
        if self.peek() != Some(b'"') {
            return Err("期望 JSON 字符串".into());
        }
        self.pos += 1;
        let start = self.pos;
        let mut has_escape = false;
        let mut closed = false;
        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];
            if b == b'"' {
                let raw = &self.bytes[start..self.pos];
                self.pos += 1;
                closed = true;
                if !has_escape {
                    return std::str::from_utf8(raw)
                        .map(str::to_owned)
                        .map_err(|_| "JSON 字符串非有效 UTF-8".into());
                }
                break;
            } else if b == b'\\' {
                has_escape = true;
                self.pos += 2;
                if self.pos > self.bytes.len() {
                    return Err("JSON 字符串转义截断".into());
                }
            } else if b < 0x20 {
                return Err("JSON 字符串包含未转义控制字符".into());
            } else {
                self.pos += 1;
            }
        }
        if !closed {
            return Err("JSON 字符串未闭合".into());
        }
        // Re-scan escaped string with full unescaping (handles \uXXXX & surrogate pairs).
        let end = self.pos - 1;
        let mut i = start;
        let mut out = String::with_capacity(end - start);
        while i < end {
            let b = self.bytes[i];
            if b != b'\\' {
                let ch = self.src[i..end]
                    .chars()
                    .next()
                    .ok_or("JSON 字符串解码失败")?;
                out.push(ch);
                i += ch.len_utf8();
                continue;
            }
            i += 1;
            if i >= end {
                return Err("JSON 字符串转义截断".into());
            }
            match self.bytes[i] {
                b'"' => { out.push('"'); i += 1; }
                b'\\' => { out.push('\\'); i += 1; }
                b'/' => { out.push('/'); i += 1; }
                b'b' => { out.push('\x08'); i += 1; }
                b'f' => { out.push('\x0c'); i += 1; }
                b'n' => { out.push('\n'); i += 1; }
                b'r' => { out.push('\r'); i += 1; }
                b't' => { out.push('\t'); i += 1; }
                b'u' => {
                    i += 1;
                    let saved = self.pos;
                    self.pos = i;
                    let u1 = self.parse_hex4()?;
                    i = self.pos;
                    if (0xD800..=0xDBFF).contains(&u1) {
                        if i + 2 > end || self.bytes[i] != b'\\' || self.bytes[i + 1] != b'u' {
                            return Err("JSON UTF-16 代理对无效".into());
                        }
                        self.pos = i + 2;
                        let u2 = self.parse_hex4()?;
                        i = self.pos;
                        if !(0xDC00..=0xDFFF).contains(&u2) {
                            return Err("JSON UTF-16 代理对无效".into());
                        }
                        let cp = 0x10000
                            + (((u1 as u32 - 0xD800) << 10) | (u2 as u32 - 0xDC00));
                        let ch = char::from_u32(cp).ok_or("JSON Unicode 码点无效")?;
                        out.push(ch);
                    } else {
                        let ch = char::from_u32(u1 as u32).ok_or("JSON Unicode 码点无效")?;
                        out.push(ch);
                    }
                    self.pos = saved;
                }
                _ => return Err("JSON 未知转义字符".into()),
            }
        }
        Ok(out)
    }
    fn check_object(&mut self, depth: usize) -> Result<(), String> {
        self.pos += 1; // '{'
        self.skip_ws();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(());
        }
        let mut keys = HashSet::new();
        loop {
            self.skip_ws();
            let key = self.parse_string()?;
            if !keys.insert(key) {
                return Err("JSON 包含重复键".into());
            }
            self.skip_ws();
            if self.peek() != Some(b':') {
                return Err("JSON 对象缺少冒号".into());
            }
            self.pos += 1;
            self.check_value(depth)?;
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(());
                }
                _ => return Err("JSON 对象语法无效".into()),
            }
        }
    }
    fn check_array(&mut self, depth: usize) -> Result<(), String> {
        self.pos += 1; // '['
        self.skip_ws();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(());
        }
        loop {
            self.check_value(depth)?;
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b']') => {
                    self.pos += 1;
                    return Ok(());
                }
                _ => return Err("JSON 数组语法无效".into()),
            }
        }
    }
}

pub fn reject_duplicate_json_keys(text: &str) -> Result<(), String> {
    let mut checker = JsonChecker::new(text);
    checker.check_value(0)?;
    checker.skip_ws();
    if checker.pos != checker.bytes.len() {
        return Err("JSON 末尾包含多余字符".into());
    }
    Ok(())
}

pub fn parse_json_strict<T: for<'de> Deserialize<'de>>(bytes: &[u8]) -> Result<T, String> {
    let text = std::str::from_utf8(bytes).map_err(|_| "JSON 文件非有效 UTF-8")?;
    reject_duplicate_json_keys(text)?;
    serde_json::from_str(text).map_err(|e| format!("JSON 解析失败：{e}"))
}

struct OrderedIndex(Vec<(String, Vec<String>)>);

impl<'de> Deserialize<'de> for OrderedIndex {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct IndexVisitor;
        impl<'de> Visitor<'de> for IndexVisitor {
            type Value = OrderedIndex;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a JSON object mapping single characters to candidate ID arrays")
            }
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<OrderedIndex, M::Error> {
                let mut entries = Vec::new();
                while let Some((k, v)) = map.next_entry::<String, Vec<String>>()? {
                    entries.push((k, v));
                }
                Ok(OrderedIndex(entries))
            }
        }
        deserializer.deserialize_map(IndexVisitor)
    }
}

// ---------------------------------------------------------------------------
// ZIP scanning & format detection
// ---------------------------------------------------------------------------

struct ScannedZip {
    names: BTreeSet<String>,
}

fn scan_zip_v1(zip: &mut ZipArchive<File>) -> Result<ScannedZip, String> {
    if zip.len() > MAX_ZIP_MEMBERS {
        return Err(format!("ZIP 成员数量超过上限 {MAX_ZIP_MEMBERS}"));
    }
    let mut names = BTreeSet::new();
    let mut lower_names = HashSet::with_capacity(zip.len());
    let mut declared_total = 0u64;
    for i in 0..zip.len() {
        let entry = zip
            .by_index(i)
            .map_err(|e| format!("无法读取 ZIP 成员（可能已加密或损坏）：{e}"))?;
        if entry.encrypted() {
            return Err("拒绝加密的 ZIP 成员".into());
        }
        if !matches!(
            entry.compression(),
            CompressionMethod::Stored | CompressionMethod::Deflated
        ) {
            return Err(format!("不支持的 ZIP 压缩方式：{:?}", entry.compression()));
        }
        if entry.is_dir() {
            return Err(format!("字包不允许目录成员：{}", entry.name()));
        }
        if let Some(mode) = entry.unix_mode() {
            let file_type = mode & 0o170000;
            if file_type != 0 && file_type != 0o100000 {
                return Err(format!("字包拒绝非普通文件成员（链接或特殊文件）：{}", entry.name()));
            }
        }
        let name = entry.name().to_owned();
        validate_member_path(&name)?;
        if !lower_names.insert(name.to_lowercase()) {
            return Err(format!("字包存在重复或仅大小写不同的成员：{name}"));
        }
        let size = entry.size();
        if size > MAX_MEMBER_BYTES {
            return Err(format!("单个成员解压声明大小超过 384 MiB：{name}"));
        }
        declared_total = declared_total
            .checked_add(size)
            .ok_or("字包解压总大小溢出")?;
        if declared_total > MAX_TOTAL_UNCOMPRESSED_BYTES {
            return Err("字包全部成员解压声明大小超过 1 GiB".into());
        }
        names.insert(name);
    }
    Ok(ScannedZip { names })
}

fn read_bounded_entry(
    zip: &mut ZipArchive<File>,
    name: &str,
    total_read: &mut u64,
) -> Result<Vec<u8>, String> {
    let entry = zip
        .by_name(name)
        .map_err(|_| format!("字包缺少成员：{name}"))?;
    if entry.encrypted() {
        return Err(format!("拒绝加密成员：{name}"));
    }
    if !matches!(
        entry.compression(),
        CompressionMethod::Stored | CompressionMethod::Deflated
    ) {
        return Err(format!("不支持的压缩方式：{name}"));
    }
    let remaining = MAX_TOTAL_UNCOMPRESSED_BYTES.saturating_sub(*total_read);
    let cap = MAX_MEMBER_BYTES.min(remaining);
    let mut bytes = Vec::new();
    entry
        .take(cap.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|e| format!("读取成员 {name} 失败：{e}"))?;
    let len = bytes.len() as u64;
    if len > MAX_MEMBER_BYTES {
        return Err(format!("成员 {name} 实际解压大小超过 384 MiB"));
    }
    *total_read = total_read
        .checked_add(len)
        .ok_or("实际解压总字节数溢出")?;
    if *total_read > MAX_TOTAL_UNCOMPRESSED_BYTES {
        return Err("全部成员实际解压字节数超过 1 GiB".into());
    }
    Ok(bytes)
}

/// Detect which `.inkfont` format a ZIP archive declares in `manifest.json`.
pub fn detect_format(path: &Path) -> Result<DetectedFormat, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if meta.len() > MAX_ARCHIVE_BYTES {
        return Err("字包压缩文件超过 256 MiB".into());
    }
    let mut zip = ZipArchive::new(file).map_err(|e| format!("无效 .inkfont 压缩包：{e}"))?;
    let mut total_read = 0u64;
    let manifest_bytes = read_bounded_entry(&mut zip, "manifest.json", &mut total_read)?;
    let value: serde_json::Value = parse_json_strict(&manifest_bytes)?;
    let obj = value.as_object().ok_or("manifest.json 必须是 JSON 对象")?;
    let format = obj
        .get("format")
        .and_then(|v| v.as_str())
        .ok_or("manifest.json 缺少 format 字段")?;
    match format {
        FORMAT_V1 => {
            let fv = obj
                .get("format_version")
                .and_then(|v| v.as_u64())
                .ok_or("v1 manifest.json 缺少整数 format_version")?;
            if fv != FORMAT_VERSION_V1 as u64 {
                return Err(format!("不支持的 inkfont format_version：{fv}"));
            }
            Ok(DetectedFormat::V1)
        }
        "openink-font" => {
            let v = obj
                .get("version")
                .and_then(|v| v.as_u64())
                .ok_or("openink-font 清单缺少整数 version")?;
            if v != 1 {
                return Err(format!("不支持的 OpenInk 旧字包版本：{v}"));
            }
            Ok(DetectedFormat::LegacyOpenInkV1)
        }
        "inkstruct_font" => {
            let fv = obj
                .get("format_version")
                .and_then(|v| v.as_str())
                .ok_or("inkstruct_font 清单缺少字符串 format_version")?;
            if fv != "1.0" {
                return Err(format!("不支持的 InkStruct 字包版本：{fv}"));
            }
            Ok(DetectedFormat::LegacyInkStructV1)
        }
        other => Err(format!("不支持的字包格式：{other}")),
    }
}

// ---------------------------------------------------------------------------
// Standard extensions validation
// ---------------------------------------------------------------------------

fn validate_trajectory(traj: &TrajectoryV1, label: &str) -> Result<usize, String> {
    if traj.strokes.is_empty() {
        return Err(format!("{label} 不包含任何笔段"));
    }
    let mut points = 0usize;
    for stroke in &traj.strokes {
        if stroke.is_empty() {
            return Err(format!("{label} 包含空笔段"));
        }
        points += stroke.len();
        if points > MAX_POINTS_PER_CANDIDATE {
            return Err(format!("{label} 超过 {MAX_POINTS_PER_CANDIDATE} 个轨迹点"));
        }
        for &[x, y] in stroke {
            if !x.is_finite()
                || !y.is_finite()
                || x.abs() > MAX_COORD_EM
                || y.abs() > MAX_COORD_EM
            {
                return Err(format!("{label} 包含非法或超出 ±{MAX_COORD_EM} em 的坐标"));
            }
        }
    }
    Ok(points)
}

fn check_origin_array(origins: &[String], expected_len: usize, field: &str) -> Result<(), String> {
    if origins.len() != expected_len {
        return Err(format!("{field} 长度与笔段数不匹配"));
    }
    for o in origins {
        if !VALID_ORIGINS.contains(&o.as_str()) {
            return Err(format!("{field} 包含无效来源：{o}"));
        }
    }
    Ok(())
}

fn resolve_bound_trajectory<'a>(
    cid: &str,
    digest: &str,
    source_ref: Option<&str>,
    members: &BTreeMap<String, MemberDigest>,
    glyph_strokes: &'a HashMap<String, Vec<Vec<[f64; 2]>>>,
    extensions: &BTreeMap<String, Vec<u8>>,
    snapshot_cache: &'a mut HashMap<String, Vec<Vec<[f64; 2]>>>,
    allow_snapshot: bool,
) -> Result<&'a Vec<Vec<[f64; 2]>>, String> {
    if !is_lowercase_sha256(digest) {
        return Err(format!("扩展条目 {cid} 的 trajectory_digest 无效"));
    }
    if let Some(ref_path) = source_ref {
        if !allow_snapshot {
            return Err(format!("该扩展不支持 source_trajectory_ref：{ref_path}"));
        }
        validate_member_path(ref_path)?;
        let snap_file = ref_path
            .strip_prefix("extensions/snapshots/")
            .and_then(|s| s.strip_suffix(".json"))
            .ok_or_else(|| format!("source_trajectory_ref 必须指向 extensions/snapshots/<id>.json：{ref_path}"))?;
        if !is_valid_candidate_id(snap_file) {
            return Err(format!("快照标识无效：{snap_file}"));
        }
        let expected = members
            .get(ref_path)
            .ok_or_else(|| format!("扩展引用的快照不存在：{ref_path}"))?;
        if expected.sha256 != digest {
            return Err(format!("扩展条目 {cid} 的 trajectory_digest 与快照 {ref_path} 摘要不匹配"));
        }
        if !snapshot_cache.contains_key(ref_path) {
            let bytes = extensions
                .get(ref_path)
                .ok_or_else(|| format!("缺少快照成员字节：{ref_path}"))?;
            let traj: TrajectoryV1 = parse_json_strict(bytes)?;
            validate_trajectory(&traj, ref_path)?;
            snapshot_cache.insert(ref_path.to_owned(), traj.strokes);
        }
        Ok(&snapshot_cache[ref_path])
    } else {
        let glyph_path = format!("glyphs/{cid}.json");
        let expected = members
            .get(&glyph_path)
            .ok_or_else(|| format!("扩展引用了不存在的候选轨迹：{cid}"))?;
        if expected.sha256 != digest {
            return Err(format!("扩展条目 {cid} 的 trajectory_digest 与主轨迹摘要不匹配"));
        }
        glyph_strokes
            .get(cid)
            .ok_or_else(|| format!("缺少主轨迹：{cid}"))
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PressureExt {
    schema_version: u32,
    entries: BTreeMap<String, PressureEntry>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PressureEntry {
    trajectory_digest: String,
    #[serde(default)]
    source_trajectory_ref: Option<String>,
    values: Vec<Vec<Option<f64>>>,
    origin: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TimingExt {
    schema_version: u32,
    entries: BTreeMap<String, TimingEntry>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TimingEntry {
    trajectory_digest: String,
    #[serde(default)]
    source_trajectory_ref: Option<String>,
    t_ms: Vec<Vec<Option<f64>>>,
    time_origin: Vec<String>,
    #[serde(default)]
    pen_state: Option<Vec<Vec<Option<String>>>>,
    #[serde(default)]
    pen_state_origin: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MathMetricsExt {
    schema_version: u32,
    entries: BTreeMap<String, MathMetricsEntry>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MathMetricsEntry {
    trajectory_digest: String,
    math_axis_em: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProvenanceExt {
    schema_version: u32,
    entries: BTreeMap<String, ProvenanceEntry>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProvenanceEntry {
    trajectory_digest: String,
    source_kind: String,
    #[serde(default)]
    #[allow(dead_code)]
    generator_version: Option<String>,
    #[serde(default)]
    #[allow(dead_code)]
    source_candidate_id: Option<String>,
    #[serde(default)]
    letter_style: Option<String>,
    #[serde(default)]
    #[allow(dead_code)]
    review_status: Option<String>,
}

fn validate_standard_extensions(
    extensions: &BTreeMap<String, Vec<u8>>,
    members: &BTreeMap<String, MemberDigest>,
    glyph_strokes: &HashMap<String, Vec<Vec<[f64; 2]>>>,
) -> Result<(), String> {
    let mut snapshot_cache: HashMap<String, Vec<Vec<[f64; 2]>>> = HashMap::new();

    if let Some(bytes) = extensions.get("extensions/pressure-v1.json") {
        let ext: PressureExt = parse_json_strict(bytes)?;
        if ext.schema_version != 1 {
            return Err("pressure-v1.json 的 schema_version 必须为 1".into());
        }
        for (cid, entry) in &ext.entries {
            if !glyph_strokes.contains_key(cid) {
                return Err(format!("pressure-v1.json 包含未知候选 ID：{cid}"));
            }
            let strokes = resolve_bound_trajectory(
                cid,
                &entry.trajectory_digest,
                entry.source_trajectory_ref.as_deref(),
                members,
                glyph_strokes,
                extensions,
                &mut snapshot_cache,
                true,
            )?;
            if entry.values.len() != strokes.len() {
                return Err(format!("pressure-v1.json 条目 {cid} 笔段数不匹配"));
            }
            for (vals, stroke) in entry.values.iter().zip(strokes) {
                if vals.len() != stroke.len() {
                    return Err(format!("pressure-v1.json 条目 {cid} 点数不匹配"));
                }
                for v in vals.iter().flatten() {
                    if !v.is_finite() || !(0.0..=1.0).contains(v) {
                        return Err(format!("pressure-v1.json 条目 {cid} 压力值超出 [0, 1]"));
                    }
                }
            }
            check_origin_array(&entry.origin, strokes.len(), "pressure-v1.json origin")?;
        }
    }

    if let Some(bytes) = extensions.get("extensions/timing-v1.json") {
        let ext: TimingExt = parse_json_strict(bytes)?;
        if ext.schema_version != 1 {
            return Err("timing-v1.json 的 schema_version 必须为 1".into());
        }
        for (cid, entry) in &ext.entries {
            if !glyph_strokes.contains_key(cid) {
                return Err(format!("timing-v1.json 包含未知候选 ID：{cid}"));
            }
            let strokes = resolve_bound_trajectory(
                cid,
                &entry.trajectory_digest,
                entry.source_trajectory_ref.as_deref(),
                members,
                glyph_strokes,
                extensions,
                &mut snapshot_cache,
                true,
            )?;
            if entry.t_ms.len() != strokes.len() {
                return Err(format!("timing-v1.json 条目 {cid} 笔段数不匹配"));
            }
            let mut prev: Option<f64> = None;
            for (ts, stroke) in entry.t_ms.iter().zip(strokes) {
                if ts.len() != stroke.len() {
                    return Err(format!("timing-v1.json 条目 {cid} 点数不匹配"));
                }
                for &t in ts.iter().flatten() {
                    if !t.is_finite() || t < 0.0 {
                        return Err(format!("timing-v1.json 条目 {cid} 时间值无效"));
                    }
                    match prev {
                        None => {
                            if t != 0.0 {
                                return Err(format!("timing-v1.json 条目 {cid} 首个有效时间点必须为 0"));
                            }
                            prev = Some(t);
                        }
                        Some(p) => {
                            if t < p {
                                return Err(format!("timing-v1.json 条目 {cid} 时间序列非单调不减"));
                            }
                            prev = Some(t);
                        }
                    }
                }
            }
            check_origin_array(&entry.time_origin, strokes.len(), "timing-v1.json time_origin")?;
            if let Some(states) = &entry.pen_state {
                if states.len() != strokes.len() {
                    return Err(format!("timing-v1.json 条目 {cid} pen_state 笔段数不匹配"));
                }
                for (st, stroke) in states.iter().zip(strokes) {
                    if st.len() != stroke.len() {
                        return Err(format!("timing-v1.json 条目 {cid} pen_state 点数不匹配"));
                    }
                    for s in st.iter().flatten() {
                        if !VALID_PEN_STATES.contains(&s.as_str()) {
                            return Err(format!("timing-v1.json 条目 {cid} 包含无效 pen_state：{s}"));
                        }
                    }
                }
                let origin = entry
                    .pen_state_origin
                    .as_ref()
                    .ok_or_else(|| format!("timing-v1.json 条目 {cid} 缺少 pen_state_origin"))?;
                check_origin_array(origin, strokes.len(), "timing-v1.json pen_state_origin")?;
            } else if let Some(origin) = &entry.pen_state_origin {
                check_origin_array(origin, strokes.len(), "timing-v1.json pen_state_origin")?;
            }
        }
    }

    if let Some(bytes) = extensions.get("extensions/math-metrics-v1.json") {
        let ext: MathMetricsExt = parse_json_strict(bytes)?;
        if ext.schema_version != 1 {
            return Err("math-metrics-v1.json 的 schema_version 必须为 1".into());
        }
        for (cid, entry) in &ext.entries {
            if !glyph_strokes.contains_key(cid) {
                return Err(format!("math-metrics-v1.json 包含未知候选 ID：{cid}"));
            }
            resolve_bound_trajectory(
                cid,
                &entry.trajectory_digest,
                None,
                members,
                glyph_strokes,
                extensions,
                &mut snapshot_cache,
                false,
            )?;
            if !entry.math_axis_em.is_finite() {
                return Err(format!("math-metrics-v1.json 条目 {cid} math_axis_em 无效"));
            }
        }
    }

    if let Some(bytes) = extensions.get("extensions/provenance-v1.json") {
        let ext: ProvenanceExt = parse_json_strict(bytes)?;
        if ext.schema_version != 1 {
            return Err("provenance-v1.json 的 schema_version 必须为 1".into());
        }
        for (cid, entry) in &ext.entries {
            if !glyph_strokes.contains_key(cid) {
                return Err(format!("provenance-v1.json 包含未知候选 ID：{cid}"));
            }
            resolve_bound_trajectory(
                cid,
                &entry.trajectory_digest,
                None,
                members,
                glyph_strokes,
                extensions,
                &mut snapshot_cache,
                false,
            )?;
            if !VALID_SOURCE_KINDS.contains(&entry.source_kind.as_str()) {
                return Err(format!(
                    "provenance-v1.json 条目 {cid} source_kind 无效：{}",
                    entry.source_kind
                ));
            }
            if let Some(style) = &entry.letter_style {
                if !VALID_LETTER_STYLES.contains(&style.as_str()) {
                    return Err(format!("provenance-v1.json 条目 {cid} letter_style 无效：{style}"));
                }
            }
        }
    }

    Ok(())
}

// ---------------------------------------------------------------------------
// Strict v1 reader & verifier
// ---------------------------------------------------------------------------

/// Strictly reads and fully validates a unified `.inkfont` v1 archive.
/// Rejects legacy formats (`openink-font`, `inkstruct_font`) and unknown versions.
pub fn read_v1_archive(path: &Path) -> Result<PackageV1, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let archive_size = file.metadata().map_err(|e| e.to_string())?.len();
    if archive_size > MAX_ARCHIVE_BYTES {
        return Err("字包压缩文件超过 256 MiB".into());
    }
    let mut zip = ZipArchive::new(file).map_err(|e| format!("无效 .inkfont 压缩包：{e}"))?;
    let scanned = scan_zip_v1(&mut zip)?;
    if !scanned.names.contains("manifest.json") {
        return Err("字包缺少 manifest.json".into());
    }

    let mut total_read = 0u64;
    let manifest_bytes = read_bounded_entry(&mut zip, "manifest.json", &mut total_read)?;
    let manifest: ManifestV1 = parse_json_strict(&manifest_bytes)?;
    if manifest.format != FORMAT_V1 {
        return Err(format!("v1 读取器仅接受 format=inkfont，实际为 {}", manifest.format));
    }
    if manifest.format_version != FORMAT_VERSION_V1 {
        return Err(format!("不支持的 format_version：{}", manifest.format_version));
    }
    if !is_lowercase_uuid(&manifest.font_id) {
        return Err(format!("font_id 必须是标准小写 UUID：{}", manifest.font_id));
    }
    if manifest.name.is_empty() || manifest.name.chars().count() > MAX_NAME_SCALARS {
        return Err(format!("字体名称必须非空且不超过 {MAX_NAME_SCALARS} 个 Unicode 标量"));
    }
    if manifest.members.contains_key("manifest.json") {
        return Err("manifest.json 自身不得列入 members".into());
    }
    for (member_path, digest) in &manifest.members {
        validate_member_path(member_path)?;
        if digest.bytes > MAX_MEMBER_BYTES {
            return Err(format!("清单声明成员大小超限：{member_path}"));
        }
        if !is_lowercase_sha256(&digest.sha256) {
            return Err(format!("清单成员 SHA-256 格式无效：{member_path}"));
        }
    }

    let expected_non_manifest: BTreeSet<String> = scanned
        .names
        .iter()
        .filter(|p| p.as_str() != "manifest.json")
        .cloned()
        .collect();
    let manifest_keys: BTreeSet<String> = manifest.members.keys().cloned().collect();
    if expected_non_manifest != manifest_keys {
        return Err("ZIP 成员路径集合与 manifest.members 不一致".into());
    }
    if !manifest.members.contains_key("index.json") {
        return Err("字包缺少 index.json".into());
    }

    // Read & verify EVERY member's byte length and SHA-256 against manifest.members.
    let mut member_bytes: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    for (member_path, digest) in &manifest.members {
        let bytes = read_bounded_entry(&mut zip, member_path, &mut total_read)?;
        if bytes.len() as u64 != digest.bytes {
            return Err(format!(
                "成员 {member_path} 字节数与清单不符（实际 {}，清单 {}）",
                bytes.len(),
                digest.bytes
            ));
        }
        let actual_sha = sha256_hex(&bytes);
        if actual_sha != digest.sha256 {
            return Err(format!("成员 {member_path} SHA-256 校验失败"));
        }
        member_bytes.insert(member_path.clone(), bytes);
    }

    // Parse and validate index.json preserving exact order.
    let index_bytes = member_bytes
        .remove("index.json")
        .ok_or("缺少 index.json")?;
    let OrderedIndex(index_order) = parse_json_strict(&index_bytes)?;
    if index_order.is_empty() {
        return Err("index.json 不能为空对象".into());
    }
    let mut seen_cids = HashSet::new();
    let mut ordered_cid_chars: Vec<(String, String)> = Vec::new();
    for (ch, cids) in &index_order {
        if ch.chars().count() != 1 {
            return Err(format!("index.json 键必须是单个 Unicode 标量：{ch:?}"));
        }
        if cids.is_empty() {
            return Err(format!("字符 {ch:?} 的候选数组不能为空"));
        }
        for cid in cids {
            if !is_valid_candidate_id(cid) {
                return Err(format!("候选 ID 格式非法：{cid}"));
            }
            if !seen_cids.insert(cid.clone()) {
                return Err(format!("候选 ID 在包内重复：{cid}"));
            }
            if seen_cids.len() > MAX_CANDIDATES {
                return Err(format!("候选数量超过上限 {MAX_CANDIDATES}"));
            }
            ordered_cid_chars.push((cid.clone(), ch.clone()));
        }
    }

    // Verify member path routing: only glyphs/<cid>.json, previews/<cid>.svg, extensions/...
    let mut extensions = BTreeMap::new();
    let mut previews = BTreeMap::new();
    let mut glyph_raw: HashMap<String, Vec<u8>> = HashMap::with_capacity(seen_cids.len());

    for (member_path, bytes) in member_bytes {
        if let Some(rest) = member_path.strip_prefix("glyphs/") {
            let cid = rest
                .strip_suffix(".json")
                .ok_or_else(|| format!("glyphs/ 下存在非 .json 成员：{member_path}"))?;
            if !seen_cids.contains(cid) {
                return Err(format!("存在未被 index.json 引用的孤立轨迹：{member_path}"));
            }
            glyph_raw.insert(cid.to_owned(), bytes);
        } else if let Some(rest) = member_path.strip_prefix("previews/") {
            let cid = rest
                .strip_suffix(".svg")
                .ok_or_else(|| format!("previews/ 下存在非 .svg 成员：{member_path}"))?;
            if !seen_cids.contains(cid) {
                return Err(format!("存在未知候选的预览文件：{member_path}"));
            }
            previews.insert(member_path, bytes);
        } else if member_path.starts_with("extensions/") {
            extensions.insert(member_path, bytes);
        } else {
            return Err(format!("字包包含规范未允许的顶层成员：{member_path}"));
        }
    }

    // Parse & validate all primary trajectories.
    let mut total_primary_points = 0usize;
    let mut candidates = Vec::with_capacity(ordered_cid_chars.len());
    let mut glyph_strokes: HashMap<String, Vec<Vec<[f64; 2]>>> =
        HashMap::with_capacity(ordered_cid_chars.len());
    let mut candidate_ids = Vec::with_capacity(ordered_cid_chars.len());

    for (cid, ch) in ordered_cid_chars {
        let raw_json = glyph_raw
            .remove(&cid)
            .ok_or_else(|| format!("缺少候选主轨迹：glyphs/{cid}.json"))?;
        let traj: TrajectoryV1 = parse_json_strict(&raw_json)?;
        let pts = validate_trajectory(&traj, &format!("glyphs/{cid}.json"))?;
        total_primary_points += pts;
        if total_primary_points > MAX_TOTAL_PRIMARY_POINTS {
            return Err(format!("主轨迹总点数超过上限 {MAX_TOTAL_PRIMARY_POINTS}"));
        }
        glyph_strokes.insert(cid.clone(), traj.strokes.clone());
        candidate_ids.push(cid.clone());
        candidates.push(CandidateV1 {
            id: cid,
            character: ch,
            strokes: traj.strokes,
            raw_json,
        });
    }

    // Validate all supported standard extensions; unknown extensions are kept as-is.
    validate_standard_extensions(&extensions, &manifest.members, &glyph_strokes)?;

    let core_sha256 = compute_core_sha256(&manifest.font_id, &manifest.members, &candidate_ids)?;
    Ok(PackageV1 {
        font_id: manifest.font_id,
        name: manifest.name,
        index_order,
        raw_index_json: Some(index_bytes),
        candidates,
        extensions,
        previews,
        members: manifest.members,
        core_sha256,
    })
}

pub fn verify_v1_archive(path: &Path) -> Result<PackageV1, String> {
    read_v1_archive(path)
}

// ---------------------------------------------------------------------------
// Strict v1 writer (temp file + full verification before atomic publish)
// ---------------------------------------------------------------------------

pub struct WriteCandidateInput {
    pub id: String,
    pub character: String,
    pub strokes_em: Vec<Vec<[f64; 2]>>,
    /// When present, exact bytes written verbatim to preserve SHA-256 and extension bindings.
    pub preserved_raw_json: Option<Vec<u8>>,
}

pub struct WritePackageInput {
    pub font_id: String,
    pub name: String,
    pub candidates: Vec<WriteCandidateInput>,
    pub preserved_index_order: Option<Vec<(String, Vec<String>)>>,
    pub preserved_raw_index_json: Option<Vec<u8>>,
    pub extensions: BTreeMap<String, Vec<u8>>,
    pub previews: BTreeMap<String, Vec<u8>>,
}

pub fn write_v1_archive(
    path: &Path,
    input: &WritePackageInput,
    options: WriteOptions,
) -> Result<PackageV1, String> {
    if fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err("拒绝写入符号链接".into());
    }
    if !options.overwrite && path.exists() {
        return Err(format!("目标文件已存在，已保留原文件：{}", path.display()));
    }
    if !is_lowercase_uuid(&input.font_id) {
        return Err(format!("font_id 必须是标准小写 UUID：{}", input.font_id));
    }
    if input.name.is_empty() || input.name.chars().count() > MAX_NAME_SCALARS {
        return Err(format!("字体名称必须非空且不超过 {MAX_NAME_SCALARS} 个 Unicode 标量"));
    }
    if input.candidates.is_empty() {
        return Err("v1 字包至少需要一个候选字形".into());
    }
    if input.candidates.len() > MAX_CANDIDATES {
        return Err(format!("候选数量超过上限 {MAX_CANDIDATES}"));
    }

    // Build index order preserving candidate order per character.
    let mut index_order: Vec<(String, Vec<String>)> = Vec::new();
    let mut char_pos: HashMap<String, usize> = HashMap::new();
    let mut seen_cids = HashSet::new();
    let mut files: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut total_points = 0usize;

    for cand in &input.candidates {
        if cand.character.chars().count() != 1 {
            return Err(format!("字符键必须是单个 Unicode 标量：{:?}", cand.character));
        }
        if !is_valid_candidate_id(&cand.id) {
            return Err(format!("候选 ID 格式非法：{}", cand.id));
        }
        if !seen_cids.insert(cand.id.clone()) {
            return Err(format!("候选 ID 重复：{}", cand.id));
        }
        let raw_json = if let Some(raw) = &cand.preserved_raw_json {
            let parsed: TrajectoryV1 = parse_json_strict(raw)?;
            let pts = validate_trajectory(&parsed, &format!("glyphs/{}.json", cand.id))?;
            total_points += pts;
            raw.clone()
        } else {
            let raw = encode_trajectory_json(&cand.strokes_em, options.quantize)?;
            let pts: usize = cand.strokes_em.iter().map(Vec::len).sum();
            total_points += pts;
            raw
        };
        if total_points > MAX_TOTAL_PRIMARY_POINTS {
            return Err(format!("主轨迹总点数超过上限 {MAX_TOTAL_PRIMARY_POINTS}"));
        }
        files.insert(format!("glyphs/{}.json", cand.id), raw_json);
        if let Some(&idx) = char_pos.get(&cand.character) {
            index_order[idx].1.push(cand.id.clone());
        } else {
            let idx = index_order.len();
            char_pos.insert(cand.character.clone(), idx);
            index_order.push((cand.character.clone(), vec![cand.id.clone()]));
        }
    }

    let index_bytes = match (&input.preserved_index_order, &input.preserved_raw_index_json) {
        (Some(prev_order), Some(raw)) if prev_order == &index_order => raw.clone(),
        _ => encode_index_json(&index_order)?,
    };
    files.insert("index.json".to_string(), index_bytes);

    for (ext_path, bytes) in &input.extensions {
        validate_member_path(ext_path)?;
        if !ext_path.starts_with("extensions/") {
            return Err(format!("扩展路径必须位于 extensions/ 下：{ext_path}"));
        }
        files.insert(ext_path.clone(), bytes.clone());
    }
    for (prev_path, bytes) in &input.previews {
        validate_member_path(prev_path)?;
        let cid = prev_path
            .strip_prefix("previews/")
            .and_then(|s| s.strip_suffix(".svg"))
            .ok_or_else(|| format!("预览路径非法：{prev_path}"))?;
        if seen_cids.contains(cid) {
            files.insert(prev_path.clone(), bytes.clone());
        }
    }

    if files.len() + 1 > MAX_ZIP_MEMBERS {
        return Err(format!("ZIP 成员数量超过上限 {MAX_ZIP_MEMBERS}"));
    }

    let mut members: BTreeMap<String, MemberDigest> = BTreeMap::new();
    let mut total_uncompressed = 0u64;
    for (member_path, bytes) in &files {
        let len = bytes.len() as u64;
        if len > MAX_MEMBER_BYTES {
            return Err(format!("成员 {member_path} 大小超过 384 MiB"));
        }
        total_uncompressed = total_uncompressed
            .checked_add(len)
            .ok_or("解压总字节数溢出")?;
        members.insert(
            member_path.clone(),
            MemberDigest {
                bytes: len,
                sha256: sha256_hex(bytes),
            },
        );
    }

    let manifest = ManifestV1 {
        format: FORMAT_V1.to_string(),
        format_version: FORMAT_VERSION_V1,
        font_id: input.font_id.clone(),
        name: input.name.clone(),
        members,
    };
    let manifest_bytes = serde_json::to_vec(&manifest).map_err(|e| e.to_string())?;
    if manifest_bytes.len() as u64 > MAX_MEMBER_BYTES {
        return Err("manifest.json 超过 384 MiB".into());
    }
    total_uncompressed = total_uncompressed
        .checked_add(manifest_bytes.len() as u64)
        .ok_or("解压总字节数溢出")?;
    if total_uncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES {
        return Err("字包全部成员解压大小超过 1 GiB".into());
    }

    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }
    let temporary = path.with_extension(format!("{}.tmp", fresh_uuid_v4()));
    let write_result = (|| -> Result<PackageV1, String> {
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(|e| e.to_string())?;
        let mut zip = ZipWriter::new(file);
        let zip_opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        zip.start_file("manifest.json", zip_opts)
            .map_err(|e| e.to_string())?;
        zip.write_all(&manifest_bytes).map_err(|e| e.to_string())?;
        for (member_path, bytes) in &files {
            zip.start_file(member_path, zip_opts)
                .map_err(|e| e.to_string())?;
            zip.write_all(bytes).map_err(|e| e.to_string())?;
        }
        let file = zip.finish().map_err(|e| e.to_string())?;
        if file.metadata().map_err(|e| e.to_string())?.len() > MAX_ARCHIVE_BYTES {
            return Err("字包压缩文件超过 256 MiB".into());
        }
        file.sync_all().map_err(|e| e.to_string())?;
        drop(file);

        // Verify temporary archive strictly BEFORE publishing.
        let verified = verify_v1_archive(&temporary)?;

        if options.overwrite {
            fs::rename(&temporary, path)
                .map_err(|e| format!("无法保存字包，原文件保留：{e}"))?;
        } else {
            // Atomic no-clobber publish via hard_link + remove temp (falls back to exists check).
            if path.exists() {
                return Err(format!("目标文件已存在，已保留原文件：{}", path.display()));
            }
            match fs::hard_link(&temporary, path) {
                Ok(()) => {
                    let _ = fs::remove_file(&temporary);
                }
                Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {
                    return Err(format!("目标文件已存在，已保留原文件：{}", path.display()));
                }
                Err(_) => {
                    if path.exists() {
                        return Err(format!("目标文件已存在，已保留原文件：{}", path.display()));
                    }
                    fs::rename(&temporary, path)
                        .map_err(|e| format!("无法发布字包，原文件保留：{e}"))?;
                }
            }
        }
        Ok(verified)
    })();

    if write_result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    write_result
}

// ---------------------------------------------------------------------------
// Extension reconciliation when trajectories are edited or deleted
// ---------------------------------------------------------------------------

/// Reconciles preserved extensions against the current set of written glyph
/// digests and strokes. Unchanged standard/unknown extensions keep exact bytes.
pub fn reconcile_extensions(
    previous_extensions: &BTreeMap<String, Vec<u8>>,
    old_glyph_raws: &BTreeMap<String, Vec<u8>>,
    new_glyph_digests: &BTreeMap<String, String>,
    editor_extension: Option<&OpenInkEditorExtension>,
) -> Result<BTreeMap<String, Vec<u8>>, String> {
    let mut out = BTreeMap::new();
    let mut added_snapshots: BTreeMap<String, Vec<u8>> = BTreeMap::new();

    for (path, raw_bytes) in previous_extensions {
        if path == OPENINK_EDITOR_EXT_PATH {
            continue;
        }
        match path.as_str() {
            "extensions/pressure-v1.json" | "extensions/timing-v1.json" => {
                if let Some(updated) = reconcile_point_extension(
                    raw_bytes,
                    old_glyph_raws,
                    new_glyph_digests,
                    previous_extensions,
                    &mut added_snapshots,
                )? {
                    out.insert(path.clone(), updated);
                }
            }
            "extensions/math-metrics-v1.json" | "extensions/provenance-v1.json" => {
                if let Some(updated) =
                    reconcile_glyph_metadata_extension(raw_bytes, new_glyph_digests)?
                {
                    out.insert(path.clone(), updated);
                }
            }
            _ => {
                // Unknown extensions and existing snapshots are preserved verbatim.
                out.insert(path.clone(), raw_bytes.clone());
            }
        }
    }

    for (snap_path, snap_bytes) in added_snapshots {
        out.insert(snap_path, snap_bytes);
    }

    if let Some(editor) = editor_extension {
        if !editor.entries.is_empty() {
            let bytes = serde_json::to_vec(editor).map_err(|e| e.to_string())?;
            out.insert(OPENINK_EDITOR_EXT_PATH.to_string(), bytes);
        }
    }

    Ok(out)
}

fn reconcile_point_extension(
    raw_bytes: &[u8],
    old_glyph_raws: &BTreeMap<String, Vec<u8>>,
    new_glyph_digests: &BTreeMap<String, String>,
    previous_extensions: &BTreeMap<String, Vec<u8>>,
    added_snapshots: &mut BTreeMap<String, Vec<u8>>,
) -> Result<Option<Vec<u8>>, String> {
    let mut val: serde_json::Value = parse_json_strict(raw_bytes)?;
    let entries = match val.get_mut("entries").and_then(|v| v.as_object_mut()) {
        Some(m) => m,
        None => return Ok(None),
    };

    let mut changed = false;
    let keys: Vec<String> = entries.keys().cloned().collect();
    for cid in keys {
        let Some(new_digest) = new_glyph_digests.get(&cid) else {
            entries.remove(&cid);
            changed = true;
            continue;
        };
        let Some(entry_obj) = entries.get_mut(&cid).and_then(|v| v.as_object_mut()) else {
            entries.remove(&cid);
            changed = true;
            continue;
        };
        // If already bound to an existing snapshot, keep as-is.
        if let Some(snap_ref) = entry_obj
            .get("source_trajectory_ref")
            .and_then(|v| v.as_str())
        {
            if previous_extensions.contains_key(snap_ref) {
                continue;
            }
            entries.remove(&cid);
            changed = true;
            continue;
        }
        let old_digest = entry_obj
            .get("trajectory_digest")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if old_digest == new_digest {
            continue;
        }
        // Trajectory changed: preserve old sampling trajectory as a snapshot so
        // historical pressure/timing remains valid and bound per INKFONT.md.
        if let Some(old_raw) = old_glyph_raws.get(&cid) {
            if sha256_hex(old_raw) == old_digest {
                let short = &old_digest[..12.min(old_digest.len())];
                let snap_id = format!(
                    "{}-{}",
                    &cid[..cid.len().min(48)],
                    short
                );
                let snap_path = format!("extensions/snapshots/{snap_id}.json");
                added_snapshots.insert(snap_path.clone(), old_raw.clone());
                entry_obj.insert(
                    "source_trajectory_ref".to_string(),
                    serde_json::Value::String(snap_path),
                );
                changed = true;
                continue;
            }
        }
        entries.remove(&cid);
        changed = true;
    }

    if entries.is_empty() {
        return Ok(None);
    }
    if !changed {
        return Ok(Some(raw_bytes.to_vec()));
    }
    Ok(Some(serde_json::to_vec(&val).map_err(|e| e.to_string())?))
}

fn reconcile_glyph_metadata_extension(
    raw_bytes: &[u8],
    new_glyph_digests: &BTreeMap<String, String>,
) -> Result<Option<Vec<u8>>, String> {
    let mut val: serde_json::Value = parse_json_strict(raw_bytes)?;
    let entries = match val.get_mut("entries").and_then(|v| v.as_object_mut()) {
        Some(m) => m,
        None => return Ok(None),
    };
    let mut changed = false;
    let keys: Vec<String> = entries.keys().cloned().collect();
    for cid in keys {
        let Some(new_digest) = new_glyph_digests.get(&cid) else {
            entries.remove(&cid);
            changed = true;
            continue;
        };
        let Some(entry_obj) = entries.get_mut(&cid).and_then(|v| v.as_object_mut()) else {
            entries.remove(&cid);
            changed = true;
            continue;
        };
        let old_digest = entry_obj
            .get("trajectory_digest")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if old_digest != new_digest {
            entry_obj.insert(
                "trajectory_digest".to_string(),
                serde_json::Value::String(new_digest.clone()),
            );
            changed = true;
        }
    }
    if entries.is_empty() {
        return Ok(None);
    }
    if !changed {
        return Ok(Some(raw_bytes.to_vec()));
    }
    Ok(Some(serde_json::to_vec(&val).map_err(|e| e.to_string())?))
}

// ---------------------------------------------------------------------------
// Legacy converters: openink-font v1 & inkstruct_font 1.0 -> unified v1
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct InkStructManifest {
    format: String,
    format_version: String,
    font_id: String,
    name: String,
    members: BTreeMap<String, MemberDigest>,
}

#[derive(Deserialize)]
struct InkStructIndex {
    candidates: Vec<InkStructCandidate>,
}

#[derive(Deserialize)]
struct InkStructCandidate {
    candidate_id: String,
    character: String,
    #[serde(default = "default_true")]
    enabled: bool,
    file: String,
    #[serde(default)]
    letter_style: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Deserialize)]
struct InkStructMetrics {
    baseline: f64,
    #[serde(default)]
    math_axis: Option<f64>,
}

#[derive(Deserialize)]
struct InkStructProvenance {
    #[serde(default)]
    source_kind: Option<String>,
    #[serde(default)]
    review_status: Option<String>,
    #[serde(default)]
    generator: Option<serde_json::Value>,
    #[serde(default)]
    generator_version: Option<String>,
    #[serde(default)]
    source_candidate_id: Option<String>,
}

#[derive(Deserialize)]
struct InkStructTrajectory {
    strokes: Vec<InkStructStroke>,
}

#[derive(Deserialize)]
struct InkStructStroke {
    #[serde(default)]
    order: Option<u64>,
    #[serde(default)]
    dynamic_origin: Option<InkStructDynamicOrigin>,
    points: Vec<InkStructPoint>,
}

#[derive(Deserialize)]
struct InkStructDynamicOrigin {
    #[serde(default)]
    pressure: Option<String>,
    #[serde(default)]
    time: Option<String>,
    #[serde(default)]
    pen_state: Option<String>,
}

#[derive(Deserialize)]
struct InkStructPoint {
    x: f64,
    y: f64,
    #[serde(default)]
    pressure: Option<f64>,
    #[serde(default)]
    t_ms: Option<f64>,
    #[serde(default)]
    pen_state: Option<String>,
}

/// Converts a legacy `inkstruct_font` ("1.0") archive to a v1 `PackageV1`
/// (in-memory representation + `WritePackageInput` + `ConversionReport`).
pub fn convert_inkstruct_to_input(
    src: &Path,
    quantize: bool,
) -> Result<(WritePackageInput, ConversionReport), String> {
    let file = File::open(src).map_err(|e| e.to_string())?;
    if file.metadata().map_err(|e| e.to_string())?.len() > MAX_ARCHIVE_BYTES {
        return Err("旧字包超过 256 MiB".into());
    }
    let mut zip = ZipArchive::new(file).map_err(|e| format!("无效压缩包：{e}"))?;
    let scanned = scan_zip_v1(&mut zip)?;
    if !scanned.names.contains("manifest.json") {
        return Err("旧字包缺少 manifest.json".into());
    }
    let mut total_read = 0u64;
    let manifest_bytes = read_bounded_entry(&mut zip, "manifest.json", &mut total_read)?;
    let manifest: InkStructManifest = parse_json_strict(&manifest_bytes)?;
    if manifest.format != "inkstruct_font" || manifest.format_version != "1.0" {
        return Err("不是受支持的 inkstruct_font 1.0 字包".into());
    }
    if !is_lowercase_uuid(&manifest.font_id) {
        return Err("inkstruct_font font_id 不是标准小写 UUID".into());
    }
    let name: String = manifest.name.chars().take(MAX_NAME_SCALARS).collect();
    if name.is_empty() {
        return Err("inkstruct_font 名称不能为空".into());
    }

    // Verify all declared members present in manifest.
    let mut verified_members: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    for (member_path, digest) in &manifest.members {
        validate_member_path(member_path)?;
        let bytes = read_bounded_entry(&mut zip, member_path, &mut total_read)?;
        if bytes.len() as u64 != digest.bytes || sha256_hex(&bytes) != digest.sha256 {
            return Err(format!("inkstruct_font 成员校验失败：{member_path}"));
        }
        verified_members.insert(member_path.clone(), bytes);
    }

    let index: InkStructIndex = parse_json_strict(
        verified_members
            .get("index.json")
            .ok_or("inkstruct_font 缺少 index.json")?,
    )?;
    let metrics_map: BTreeMap<String, InkStructMetrics> = verified_members
        .get("metrics.json")
        .map(|b| parse_json_strict(b))
        .transpose()?
        .unwrap_or_default();
    let provenance_map: BTreeMap<String, InkStructProvenance> = verified_members
        .get("provenance.json")
        .map(|b| parse_json_strict(b))
        .transpose()?
        .unwrap_or_default();

    let mut candidates = Vec::new();
    let mut excluded = Vec::new();
    let mut pressure_entries = serde_json::Map::new();
    let mut timing_entries = serde_json::Map::new();
    let mut math_entries = serde_json::Map::new();
    let mut prov_entries = serde_json::Map::new();

    for cand in index.candidates {
        let prov = provenance_map.get(&cand.candidate_id);
        let review_status = prov
            .and_then(|p| p.review_status.as_deref())
            .unwrap_or("");
        if !cand.enabled {
            excluded.push(ExcludedCandidate {
                candidate_id: cand.candidate_id,
                character: cand.character,
                reason: "disabled".into(),
            });
            continue;
        }
        if matches!(
            review_status,
            "rejected" | "pending" | "pending_review" | "needs_review" | "flagged" | "disabled"
        ) {
            excluded.push(ExcludedCandidate {
                candidate_id: cand.candidate_id,
                character: cand.character,
                reason: format!("review_status:{review_status}"),
            });
            continue;
        }
        if !is_valid_candidate_id(&cand.candidate_id) {
            excluded.push(ExcludedCandidate {
                candidate_id: cand.candidate_id,
                character: cand.character,
                reason: "invalid_candidate_id".into(),
            });
            continue;
        }
        let traj_bytes = verified_members
            .get(&cand.file)
            .ok_or_else(|| format!("inkstruct_font 缺少轨迹文件：{}", cand.file))?;
        let mut traj: InkStructTrajectory = parse_json_strict(traj_bytes)?;
        if traj.strokes.iter().all(|s| s.order.is_some()) {
            traj.strokes.sort_by_key(|s| s.order.unwrap_or(0));
        }
        let baseline = metrics_map
            .get(&cand.candidate_id)
            .map(|m| m.baseline)
            .unwrap_or(0.88);
        if !baseline.is_finite() {
            return Err(format!("候选 {} 的基线无效", cand.candidate_id));
        }

        let mut strokes_em = Vec::with_capacity(traj.strokes.len());
        let mut p_vals: Vec<Vec<Option<f64>>> = Vec::new();
        let mut p_origins: Vec<String> = Vec::new();
        let mut has_pressure = false;

        let mut t_vals: Vec<Vec<Option<f64>>> = Vec::new();
        let mut t_origins: Vec<String> = Vec::new();
        let mut pen_vals: Vec<Vec<Option<String>>> = Vec::new();
        let mut pen_origins: Vec<String> = Vec::new();
        let mut has_timing = false;
        let mut has_pen_state = false;
        let mut first_t: Option<f64> = None;

        for stroke in &traj.strokes {
            let mut pts = Vec::with_capacity(stroke.points.len());
            let mut sp = Vec::with_capacity(stroke.points.len());
            let mut st = Vec::with_capacity(stroke.points.len());
            let mut sps = Vec::with_capacity(stroke.points.len());
            let mut stroke_has_p = false;
            let mut stroke_has_t = false;
            let mut stroke_has_ps = false;
            for pt in &stroke.points {
                let x = pt.x;
                let y = pt.y - baseline;
                if !x.is_finite() || !y.is_finite() || x.abs() > MAX_COORD_EM || y.abs() > MAX_COORD_EM {
                    return Err(format!("候选 {} 转换后坐标超限", cand.candidate_id));
                }
                pts.push([x, y]);
                if pt.pressure.is_some() {
                    has_pressure = true;
                    stroke_has_p = true;
                }
                sp.push(pt.pressure);
                if let Some(t) = pt.t_ms {
                    has_timing = true;
                    stroke_has_t = true;
                    let base = *first_t.get_or_insert(t);
                    st.push(Some(t - base));
                } else {
                    st.push(None);
                }
                if pt.pen_state.is_some() {
                    has_pen_state = true;
                    has_timing = true;
                    stroke_has_ps = true;
                }
                sps.push(pt.pen_state.clone());
            }
            let dyn_orig = stroke.dynamic_origin.as_ref();
            let po = dyn_orig
                .and_then(|d| d.pressure.as_deref())
                .filter(|s| VALID_ORIGINS.contains(s))
                .unwrap_or(if stroke_has_p { "unknown" } else { "absent" })
                .to_string();
            let to = dyn_orig
                .and_then(|d| d.time.as_deref())
                .filter(|s| VALID_ORIGINS.contains(s))
                .unwrap_or(if stroke_has_t { "unknown" } else { "absent" })
                .to_string();
            let pso = dyn_orig
                .and_then(|d| d.pen_state.as_deref())
                .filter(|s| VALID_ORIGINS.contains(s))
                .unwrap_or(if stroke_has_ps { "unknown" } else { "absent" })
                .to_string();
            if po != "absent" { has_pressure = true; }
            if to != "absent" { has_timing = true; }
            if pso != "absent" { has_pen_state = true; has_timing = true; }
            p_vals.push(sp);
            p_origins.push(po);
            t_vals.push(st);
            t_origins.push(to);
            pen_vals.push(sps);
            pen_origins.push(pso);
            strokes_em.push(pts);
        }

        let raw_json = encode_trajectory_json(&strokes_em, quantize)?;
        let digest = sha256_hex(&raw_json);

        if has_pressure {
            pressure_entries.insert(
                cand.candidate_id.clone(),
                serde_json::json!({
                    "trajectory_digest": digest,
                    "values": p_vals,
                    "origin": p_origins,
                }),
            );
        }
        if has_timing {
            let mut obj = serde_json::Map::new();
            obj.insert("trajectory_digest".into(), serde_json::json!(digest));
            obj.insert("t_ms".into(), serde_json::json!(t_vals));
            obj.insert("time_origin".into(), serde_json::json!(t_origins));
            if has_pen_state {
                obj.insert("pen_state".into(), serde_json::json!(pen_vals));
                obj.insert("pen_state_origin".into(), serde_json::json!(pen_origins));
            }
            timing_entries.insert(cand.candidate_id.clone(), serde_json::Value::Object(obj));
        }
        if let Some(math_axis) = metrics_map.get(&cand.candidate_id).and_then(|m| m.math_axis) {
            if math_axis.is_finite() {
                math_entries.insert(
                    cand.candidate_id.clone(),
                    serde_json::json!({
                        "trajectory_digest": digest,
                        "math_axis_em": -math_axis,
                    }),
                );
            }
        }
        let valid_letter_style = cand
            .letter_style
            .as_deref()
            .filter(|s| VALID_LETTER_STYLES.contains(s));
        if prov.is_some() || valid_letter_style.is_some() {
            let source_kind = prov
                .and_then(|p| p.source_kind.as_deref())
                .filter(|s| VALID_SOURCE_KINDS.contains(s))
                .unwrap_or("unknown");
            let mut obj = serde_json::Map::new();
            obj.insert("trajectory_digest".into(), serde_json::json!(digest));
            obj.insert("source_kind".into(), serde_json::json!(source_kind));
            if let Some(p) = prov {
                if let Some(gv) = p
                    .generator_version
                    .as_deref()
                    .or_else(|| p.generator.as_ref().and_then(|g| g.as_str()))
                {
                    obj.insert("generator_version".into(), serde_json::json!(gv));
                }
                if let Some(scid) = &p.source_candidate_id {
                    obj.insert("source_candidate_id".into(), serde_json::json!(scid));
                }
                if let Some(rs) = &p.review_status {
                    obj.insert("review_status".into(), serde_json::json!(rs));
                }
            }
            if let Some(style) = valid_letter_style {
                obj.insert("letter_style".into(), serde_json::json!(style));
            }
            prov_entries.insert(cand.candidate_id.clone(), serde_json::Value::Object(obj));
        }

        candidates.push(WriteCandidateInput {
            id: cand.candidate_id,
            character: cand.character,
            strokes_em,
            preserved_raw_json: Some(raw_json),
        });
    }

    if candidates.is_empty() {
        return Err("inkstruct_font 转换后没有可用的候选字形".into());
    }

    let mut extensions = BTreeMap::new();
    if !pressure_entries.is_empty() {
        extensions.insert(
            "extensions/pressure-v1.json".into(),
            serde_json::to_vec(&serde_json::json!({ "schema_version": 1, "entries": pressure_entries }))
                .map_err(|e| e.to_string())?,
        );
    }
    if !timing_entries.is_empty() {
        extensions.insert(
            "extensions/timing-v1.json".into(),
            serde_json::to_vec(&serde_json::json!({ "schema_version": 1, "entries": timing_entries }))
                .map_err(|e| e.to_string())?,
        );
    }
    if !math_entries.is_empty() {
        extensions.insert(
            "extensions/math-metrics-v1.json".into(),
            serde_json::to_vec(&serde_json::json!({ "schema_version": 1, "entries": math_entries }))
                .map_err(|e| e.to_string())?,
        );
    }
    if !prov_entries.is_empty() {
        extensions.insert(
            "extensions/provenance-v1.json".into(),
            serde_json::to_vec(&serde_json::json!({ "schema_version": 1, "entries": prov_entries }))
                .map_err(|e| e.to_string())?,
        );
    }

    let converted_candidates = candidates.len();
    let input = WritePackageInput {
        font_id: manifest.font_id.clone(),
        name,
        candidates,
        preserved_index_order: None,
        preserved_raw_index_json: None,
        extensions,
        previews: BTreeMap::new(),
    };
    let report = ConversionReport {
        source_format: "inkstruct_font-1.0".into(),
        font_id: manifest.font_id,
        core_sha256: String::new(),
        converted_candidates,
        excluded_candidates: excluded,
        unpreserved_fields: vec![
            "priority".into(),
            "selection_policy".into(),
            "metrics.advance/ascent/descent".into(),
            "license.txt".into(),
        ],
        behavior_notes: vec![
            "Y 坐标已减去各候选原基线，统一到 Y=0 基线向下坐标系".into(),
            "数学轴坐标已取反迁入 extensions/math-metrics-v1.json".into(),
            if quantize {
                "主轨迹坐标已按 0.001 em 网格（半值远离零）量化".into()
            } else {
                "主轨迹坐标保持全精度导出".into()
            },
        ],
    };
    Ok((input, report))
}

/// Converts OpenInk mm coordinates (`height_mm`, baseline at `0.75 * height_mm`) to v1 em coordinates.
pub fn openink_strokes_to_em(strokes: &[Stroke], height_mm: f64) -> Result<Vec<Vec<[f64; 2]>>, String> {
    if !height_mm.is_finite() || height_mm <= 0.0 {
        return Err("字面高度必须为正有限数".into());
    }
    let baseline_mm = height_mm * OPENINK_BASELINE_RATIO;
    let mut out = Vec::with_capacity(strokes.len());
    for stroke in strokes {
        let mut pts = Vec::with_capacity(stroke.len());
        for p in stroke {
            let x = p.x / height_mm;
            let y = (p.y - baseline_mm) / height_mm;
            if !x.is_finite() || !y.is_finite() || x.abs() > MAX_COORD_EM || y.abs() > MAX_COORD_EM {
                return Err(format!("换算为 em 后坐标超出 ±{MAX_COORD_EM} em"));
            }
            pts.push([x, y]);
        }
        out.push(pts);
    }
    Ok(out)
}

/// Converts v1 em coordinates back to OpenInk mm coordinates for a given face height.
pub fn em_strokes_to_openink(strokes: &[Vec<[f64; 2]>], height_mm: f64) -> Vec<Stroke> {
    let baseline_mm = height_mm * OPENINK_BASELINE_RATIO;
    strokes
        .iter()
        .map(|stroke| {
            stroke
                .iter()
                .map(|&[x, y]| Point {
                    x: x * height_mm,
                    y: y * height_mm + baseline_mm,
                })
                .collect()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("inkfont-v1-test-{}-{name}", fresh_uuid_v4()))
    }

    fn write_raw_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let file = File::create(path).unwrap();
        let mut zip = ZipWriter::new(file);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for (name, data) in entries {
            zip.start_file(*name, opts).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
    }

    /// Builds the exact `exchange-demo.inkfont` from INKFONT.md Appendix.
    fn write_spec_exchange_demo(path: &Path) {
        let index_utf8 = "{\"A\":[\"a-01\",\"a-02\"],\"。\":[\"stop-01\"]}".as_bytes();
        let a01 = br#"{"strokes":[[[0.1,-0.02],[0.35,-0.7],[0.6,-0.02]],[[0.22,-0.3],[0.48,-0.3]]]}"#;
        let a02 = br#"{"strokes":[[[0.08,0],[0.3,-0.64],[0.62,0]],[[0.2,-0.27],[0.46,-0.27]]]}"#;
        let stop01 = br#"{"strokes":[[[0.1,-0.04]]]}"#;
        let pressure = format!(
            "{{\"schema_version\":1,\"entries\":{{\"a-01\":{{\"trajectory_digest\":\"{}\",\"values\":[[0.4,0.6,0.2],[null,0.5]],\"origin\":[\"measured\",\"inherited\"]}}}}}}",
            sha256_hex(a01)
        )
        .into_bytes();

        let files: Vec<(&str, &[u8])> = vec![
            ("index.json", index_utf8),
            ("glyphs/a-01.json", a01),
            ("glyphs/a-02.json", a02),
            ("glyphs/stop-01.json", stop01),
            ("extensions/pressure-v1.json", &pressure),
        ];
        let mut members = BTreeMap::new();
        for (p, b) in &files {
            members.insert(
                (*p).to_string(),
                MemberDigest {
                    bytes: b.len() as u64,
                    sha256: sha256_hex(b),
                },
            );
        }
        let manifest = ManifestV1 {
            format: "inkfont".into(),
            format_version: 1,
            font_id: "00000000-0000-4000-8000-000000000001".into(),
            name: "交换样例".into(),
            members,
        };
        let manifest_bytes = serde_json::to_vec(&manifest).unwrap();
        let mut all = vec![("manifest.json", manifest_bytes.as_slice())];
        all.extend(files);
        write_raw_zip(path, &all);
    }

    #[test]
    fn spec_exchange_demo_matches_golden_core_sha256_and_contents() {
        let path = temp_path("exchange-demo.inkfont");
        write_spec_exchange_demo(&path);
        let pkg = read_v1_archive(&path).unwrap();
        assert_eq!(pkg.index_order.len(), 2);
        assert_eq!(pkg.candidates.len(), 3);
        let total_pts: usize = pkg
            .candidates
            .iter()
            .flat_map(|c| c.strokes.iter())
            .map(Vec::len)
            .sum();
        assert_eq!(total_pts, 11);
        let stop = pkg.candidates.iter().find(|c| c.id == "stop-01").unwrap();
        assert_eq!(stop.character, "。");
        assert_eq!(stop.strokes, vec![vec![[0.1, -0.04]]]);
        assert_eq!(
            pkg.core_sha256,
            "31b1ecf657a829dc43255839f97364b9551ecb82a44038387853faa4e641eeec"
        );
        let _ = fs::remove_file(path);
    }

    #[test]
    fn uuid5_matches_rfc4122_reference_vectors() {
        let fid = openink_legacy_font_id("legacy-pack-1");
        assert_eq!(fid, "db6ddf0e-dcc2-56d3-8d84-336d166ab2a1");
        let cid = openink_legacy_candidate_id(&fid, "Var_Upper").unwrap();
        assert_eq!(cid, "89396774-126c-5746-a9f9-e5ce8012355b");
        assert!(is_lowercase_uuid(&fid));
        assert!(is_valid_candidate_id(&cid));
    }

    #[test]
    fn quantization_rounds_half_away_from_zero_and_matches_spec_examples() {
        assert_eq!(quantize_em(0.0005).unwrap(), 0.001);
        assert_eq!(quantize_em(-0.0005).unwrap(), -0.001);
        assert_eq!(quantize_em(0.2555).unwrap(), 0.256);
        assert_eq!(quantize_em(-0.2555).unwrap(), -0.256);
        assert_eq!(quantize_em(0.00049).unwrap(), 0.0);
        assert_eq!(quantize_em(-0.0).unwrap().to_bits(), 0.0_f64.to_bits());
        assert_eq!(quantize_em(10.0).unwrap(), 10.0);
        assert_eq!(quantize_em(-10.0).unwrap(), -10.0);
        assert!(quantize_em(10.0001).is_err());
        assert!(quantize_em(f64::NAN).is_err());

        // INKFONT.md migration example: OpenInk H=20mm, (4, 11) -> (0.2, -0.2).
        let em = openink_strokes_to_em(&[vec![Point { x: 4.0, y: 11.0 }]], 20.0).unwrap();
        assert_eq!(em, vec![vec![[0.2, -0.2]]]);
        // Preserves adjacent identical points after quantization.
        let encoded = encode_trajectory_json(&[vec![[0.0001, 0.0], [0.0002, 0.0]]], true).unwrap();
        assert_eq!(encoded, br#"{"strokes":[[[0,0],[0,0]]]}"#);
    }

    #[test]
    fn validates_all_standard_extensions_snapshots_and_rejects_violations() {
        let path = temp_path("all-ext.inkfont");
        let glyph_bytes = br#"{"strokes":[[[0.1,-0.2],[0.5,-0.2]],[[0.3,-0.5]]]}"#;
        let glyph_sha = sha256_hex(glyph_bytes);
        let snap_bytes = br#"{"strokes":[[[0.1,-0.2],[0.3,-0.2],[0.5,-0.2]]]}"#;
        let snap_sha = sha256_hex(snap_bytes);

        let pressure = format!(
            "{{\"schema_version\":1,\"entries\":{{\"c1\":{{\"trajectory_digest\":\"{snap_sha}\",\"source_trajectory_ref\":\"extensions/snapshots/snap-1.json\",\"values\":[[0.2,null,0.9]],\"origin\":[\"measured\"]}}}}}}"
        ).into_bytes();
        let timing = format!(
            "{{\"schema_version\":1,\"entries\":{{\"c1\":{{\"trajectory_digest\":\"{glyph_sha}\",\"t_ms\":[[null,0],[15]],\"time_origin\":[\"measured\",\"inherited\"],\"pen_state\":[[\"down\",\"up\"],[\"end\"]],\"pen_state_origin\":[\"measured\",\"synthesized\"]}}}}}}"
        ).into_bytes();
        let math = format!(
            "{{\"schema_version\":1,\"entries\":{{\"c1\":{{\"trajectory_digest\":\"{glyph_sha}\",\"math_axis_em\":-0.25}}}}}}"
        ).into_bytes();
        let prov = format!(
            "{{\"schema_version\":1,\"entries\":{{\"c1\":{{\"trajectory_digest\":\"{glyph_sha}\",\"source_kind\":\"recorded\",\"letter_style\":\"italic\",\"review_status\":\"approved\"}}}}}}"
        ).into_bytes();
        let unknown = br#"{"schema_version":1,"vendor":"demo","entries":{}}"#;

        let input = WritePackageInput {
            font_id: "00000000-0000-4000-8000-000000000002".into(),
            name: "扩展测试".into(),
            candidates: vec![WriteCandidateInput {
                id: "c1".into(),
                character: "x".into(),
                strokes_em: vec![vec![[0.1, -0.2], [0.5, -0.2]], vec![[0.3, -0.5]]],
                preserved_raw_json: Some(glyph_bytes.to_vec()),
            }],
            preserved_index_order: None,
            preserved_raw_index_json: None,
            extensions: BTreeMap::from([
                ("extensions/snapshots/snap-1.json".into(), snap_bytes.to_vec()),
                ("extensions/pressure-v1.json".into(), pressure),
                ("extensions/timing-v1.json".into(), timing),
                ("extensions/math-metrics-v1.json".into(), math),
                ("extensions/provenance-v1.json".into(), prov),
                ("extensions/unknown-vendor-v1.json".into(), unknown.to_vec()),
            ]),
            previews: BTreeMap::new(),
        };
        let verified = write_v1_archive(&path, &input, WriteOptions { quantize: true, overwrite: false }).unwrap();
        assert_eq!(verified.extensions.get("extensions/unknown-vendor-v1.json").unwrap(), unknown);

        // No-clobber: overwrite=false must error and keep original file untouched.
        let before = fs::read(&path).unwrap();
        assert!(write_v1_archive(&path, &input, WriteOptions { quantize: true, overwrite: false }).is_err());
        assert_eq!(fs::read(&path).unwrap(), before);

        // Bad pressure > 1.0 rejected.
        let bad_path = temp_path("bad-ext.inkfont");
        let mut bad = input;
        bad.extensions.insert(
            "extensions/pressure-v1.json".into(),
            format!("{{\"schema_version\":1,\"entries\":{{\"c1\":{{\"trajectory_digest\":\"{glyph_sha}\",\"values\":[[1.5,0.2],[0.1]],\"origin\":[\"measured\",\"measured\"]}}}}}}").into_bytes(),
        );
        assert!(write_v1_archive(&bad_path, &bad, WriteOptions::default()).is_err());
        assert!(!bad_path.exists());

        // Non-zero first timing point rejected.
        bad.extensions.remove("extensions/pressure-v1.json");
        bad.extensions.insert(
            "extensions/timing-v1.json".into(),
            format!("{{\"schema_version\":1,\"entries\":{{\"c1\":{{\"trajectory_digest\":\"{glyph_sha}\",\"t_ms\":[[5,10],[15]],\"time_origin\":[\"measured\",\"measured\"]}}}}}}").into_bytes(),
        );
        assert!(write_v1_archive(&bad_path, &bad, WriteOptions::default()).is_err());

        // Decreasing timing rejected.
        bad.extensions.insert(
            "extensions/timing-v1.json".into(),
            format!("{{\"schema_version\":1,\"entries\":{{\"c1\":{{\"trajectory_digest\":\"{glyph_sha}\",\"t_ms\":[[0,10],[9]],\"time_origin\":[\"measured\",\"measured\"]}}}}}}").into_bytes(),
        );
        assert!(write_v1_archive(&bad_path, &bad, WriteOptions::default()).is_err());

        // Mismatched trajectory_digest rejected.
        bad.extensions.remove("extensions/timing-v1.json");
        bad.extensions.insert(
            "extensions/math-metrics-v1.json".into(),
            format!("{{\"schema_version\":1,\"entries\":{{\"c1\":{{\"trajectory_digest\":\"{}\",\"math_axis_em\":-0.25}}}}}}", "0".repeat(64)).into_bytes(),
        );
        assert!(write_v1_archive(&bad_path, &bad, WriteOptions::default()).is_err());

        let _ = fs::remove_file(path);
        let _ = fs::remove_file(bad_path);
    }

    #[test]
    fn rejects_duplicate_json_keys_case_collisions_symlinks_and_bad_manifests() {
        // Duplicate JSON keys including escaped Unicode collision.
        assert!(reject_duplicate_json_keys(r#"{"a":1,"a":2}"#).is_err());
        assert!(reject_duplicate_json_keys(r#"{"A":["a1"],"\u0041":["a2"]}"#).is_err());
        assert!(reject_duplicate_json_keys(r#"{"nested":{"x":1,"x":2}}"#).is_err());
        assert!(reject_duplicate_json_keys(r#"{"a":"unterminated\"#).is_err());

        let base_glyph = br#"{"strokes":[[[0.1,-0.1]]]}"#;
        let base_index = br#"{"A":["a-01"]}"#;
        let make_manifest = |members: BTreeMap<String, MemberDigest>, version: u32, font_id: &str, name: &str| {
            serde_json::to_vec(&ManifestV1 {
                format: "inkfont".into(),
                format_version: version,
                font_id: font_id.into(),
                name: name.into(),
                members,
            })
            .unwrap()
        };
        let valid_members = BTreeMap::from([
            ("index.json".into(), MemberDigest { bytes: base_index.len() as u64, sha256: sha256_hex(base_index) }),
            ("glyphs/a-01.json".into(), MemberDigest { bytes: base_glyph.len() as u64, sha256: sha256_hex(base_glyph) }),
        ]);

        // 1. Unknown format_version = 2
        let p1 = temp_path("ver2.inkfont");
        let m = make_manifest(valid_members.clone(), 2, "00000000-0000-4000-8000-000000000001", "t");
        write_raw_zip(&p1, &[("manifest.json", &m), ("index.json", base_index), ("glyphs/a-01.json", base_glyph)]);
        assert!(read_v1_archive(&p1).is_err());
        let _ = fs::remove_file(p1);

        // 2. Uppercase UUID font_id
        let p2 = temp_path("upper-uuid.inkfont");
        let m = make_manifest(valid_members.clone(), 1, "00000000-0000-4000-8000-00000000000A", "t");
        write_raw_zip(&p2, &[("manifest.json", &m), ("index.json", base_index), ("glyphs/a-01.json", base_glyph)]);
        assert!(read_v1_archive(&p2).is_err());
        let _ = fs::remove_file(p2);

        // 3. Name > 128 Unicode scalars
        let p3 = temp_path("long-name.inkfont");
        let long_name = "字".repeat(129);
        let m = make_manifest(valid_members.clone(), 1, "00000000-0000-4000-8000-000000000001", &long_name);
        write_raw_zip(&p3, &[("manifest.json", &m), ("index.json", base_index), ("glyphs/a-01.json", base_glyph)]);
        assert!(read_v1_archive(&p3).is_err());
        let _ = fs::remove_file(p3);

        // 4. Empty index.json
        let p4 = temp_path("empty-idx.inkfont");
        let empty_idx = b"{}";
        let m = make_manifest(
            BTreeMap::from([("index.json".into(), MemberDigest { bytes: 2, sha256: sha256_hex(empty_idx) })]),
            1,
            "00000000-0000-4000-8000-000000000001",
            "t",
        );
        write_raw_zip(&p4, &[("manifest.json", &m), ("index.json", empty_idx)]);
        assert!(read_v1_archive(&p4).is_err());
        let _ = fs::remove_file(p4);

        // 5. Case-insensitive duplicate ZIP member
        let p5 = temp_path("case-dup.inkfont");
        let m = make_manifest(valid_members.clone(), 1, "00000000-0000-4000-8000-000000000001", "t");
        write_raw_zip(
            &p5,
            &[
                ("manifest.json", &m),
                ("index.json", base_index),
                ("glyphs/a-01.json", base_glyph),
                ("glyphs/A-01.json", base_glyph),
            ],
        );
        assert!(read_v1_archive(&p5).is_err());
        let _ = fs::remove_file(p5);

        // 6. Extra field in primary trajectory JSON
        let p6 = temp_path("extra-traj.inkfont");
        let bad_glyph = br#"{"strokes":[[[0.1,-0.1]]],"width":1}"#;
        let bad_members = BTreeMap::from([
            ("index.json".into(), MemberDigest { bytes: base_index.len() as u64, sha256: sha256_hex(base_index) }),
            ("glyphs/a-01.json".into(), MemberDigest { bytes: bad_glyph.len() as u64, sha256: sha256_hex(bad_glyph) }),
        ]);
        let m = make_manifest(bad_members, 1, "00000000-0000-4000-8000-000000000001", "t");
        write_raw_zip(&p6, &[("manifest.json", &m), ("index.json", base_index), ("glyphs/a-01.json", bad_glyph)]);
        assert!(read_v1_archive(&p6).is_err());
        let _ = fs::remove_file(p6);

        // 7. Coordinate > 10 em
        let p7 = temp_path("oob-coord.inkfont");
        let oob_glyph = br#"{"strokes":[[[10.01,0]]]}"#;
        let oob_members = BTreeMap::from([
            ("index.json".into(), MemberDigest { bytes: base_index.len() as u64, sha256: sha256_hex(base_index) }),
            ("glyphs/a-01.json".into(), MemberDigest { bytes: oob_glyph.len() as u64, sha256: sha256_hex(oob_glyph) }),
        ]);
        let m = make_manifest(oob_members, 1, "00000000-0000-4000-8000-000000000001", "t");
        write_raw_zip(&p7, &[("manifest.json", &m), ("index.json", base_index), ("glyphs/a-01.json", oob_glyph)]);
        assert!(read_v1_archive(&p7).is_err());
        let _ = fs::remove_file(p7);

        // 8. Symlink entry in ZIP
        let p8 = temp_path("symlink.inkfont");
        {
            let file = File::create(&p8).unwrap();
            let mut zip = ZipWriter::new(file);
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            let m = make_manifest(valid_members.clone(), 1, "00000000-0000-4000-8000-000000000001", "t");
            zip.start_file("manifest.json", opts).unwrap();
            zip.write_all(&m).unwrap();
            zip.start_file("index.json", opts).unwrap();
            zip.write_all(base_index).unwrap();
            zip.add_symlink("glyphs/a-01.json", "../secret.json", opts).unwrap();
            zip.finish().unwrap();
        }
        assert!(read_v1_archive(&p8).is_err());
        let _ = fs::remove_file(p8);

        // 9. Duplicate candidate ID across two characters
        let p9 = temp_path("dup-cid.inkfont");
        let dup_idx = br#"{"A":["a-01"],"B":["a-01"]}"#;
        let dup_members = BTreeMap::from([
            ("index.json".into(), MemberDigest { bytes: dup_idx.len() as u64, sha256: sha256_hex(dup_idx) }),
            ("glyphs/a-01.json".into(), MemberDigest { bytes: base_glyph.len() as u64, sha256: sha256_hex(base_glyph) }),
        ]);
        let m = make_manifest(dup_members, 1, "00000000-0000-4000-8000-000000000001", "t");
        write_raw_zip(&p9, &[("manifest.json", &m), ("index.json", dup_idx), ("glyphs/a-01.json", base_glyph)]);
        assert!(read_v1_archive(&p9).is_err());
        let _ = fs::remove_file(p9);

        // 10. SHA-256 mismatch
        let p10 = temp_path("bad-sha.inkfont");
        let mut bad_sha_members = valid_members;
        bad_sha_members.get_mut("glyphs/a-01.json").unwrap().sha256 = "0".repeat(64);
        let m = make_manifest(bad_sha_members, 1, "00000000-0000-4000-8000-000000000001", "t");
        write_raw_zip(&p10, &[("manifest.json", &m), ("index.json", base_index), ("glyphs/a-01.json", base_glyph)]);
        assert!(read_v1_archive(&p10).is_err());
        let _ = fs::remove_file(p10);
    }
}
