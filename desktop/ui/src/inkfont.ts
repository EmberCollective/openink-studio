import { invoke } from "@tauri-apps/api/core";
import type { Point } from "./editorGeometry";
import { boundsOf } from "./editorGeometry.ts";

export type InkVariant = { id: string; character: string; width_mm: number; height_mm: number; advance_mm: number; strokes: Point[][]; canvas?: { x: number; y: number; width: number; height: number } };
type InkPackage = { format: "inkfont" | "openink-font"; version: 1; id: string; name: string; revision: number; variants: InkVariant[]; font_id?: string; v1_state?: unknown };
export type InkSummary = { id: string; name: string; path: string; characters: string[]; variant_counts: number[]; variant_count: number; revision: number };
export const inkfontList = () => invoke<InkSummary[]>("inkfont_list");
export type InkChange =
  | { kind: "put"; variant: InkVariant }
  | { kind: "append"; variants: InkVariant[] }
  | { kind: "remove"; character: string; variant_id?: string }
  | { kind: "undo" };
export const inkfontChange = ({ id, revision }: InkSummary, change: InkChange) =>
  invoke<InkSummary>("inkfont_change", { id, revision, change });
export const forgetInkUndo = ({ id, revision }: InkSummary) => invoke<void>("inkfont_forget_undo", { id, revision });
export const pageSize = 120;
export type GlyphRequest = [character: string, ordinal: number];
export const inkfontVariants = ({ id, revision }: InkSummary, requests: GlyphRequest[]) =>
  invoke<InkVariant[]>("inkfont_variants", { id, revision, requests });
export const inkfontSave = (pack: InkPackage) => invoke<InkPackage>("inkfont_save", { package: pack });
export const inkfontImport = (path: string) => invoke<InkSummary>("inkfont_import_summary", { path });
export const inkfontExport = (id: string, path: string) => invoke<void>("inkfont_export", { id, path });
export const inkfontDelete = (id: string, revision: number) => invoke<void>("inkfont_delete", { id, revision });
type BaselineNormalizeResult = { revision: number; adjusted: number; skipped: number; total: number; limit_mm: number; max_shift_mm: number; mean_shift_mm: number; backup: string };
export const inkfontNormalizeBaseline = (id: string, maxShiftMm?: number) => invoke<BaselineNormalizeResult>("inkfont_normalize_baseline", { id, max_shift_mm: maxShiftMm ?? null });
export const newInkPackage = (name: string): InkPackage => ({ format: "inkfont", version: 1, id: "", name: name.trim(), revision: 0, variants: [] });
export const newInkVariant = (character = ""): InkVariant => ({ id: crypto.randomUUID(), character, width_mm: 20, height_mm: 20, advance_mm: 20, strokes: [] });

export function inkCanvas(variant: InkVariant) {
  if (variant.canvas) return variant.canvas;
  const side = Math.max(variant.width_mm, variant.height_mm);
  const base = { x: (variant.width_mm - side) / 2, y: (variant.height_mm - side) / 2, width: side, height: side };
  let minX = base.x, minY = base.y, maxX = base.x + base.width, maxY = base.y + base.height;
  for (const stroke of variant.strokes) {
    for (const p of stroke) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (minX === base.x && minY === base.y && maxX === base.x + base.width && maxY === base.y + base.height) return base;
  const span = Math.max(maxX - minX, maxY - minY);
  return { x: (minX + maxX - span) / 2, y: (minY + maxY - span) / 2, width: span, height: span };
}

/** Match gfont writing: retain positive left bearing and original em height. */
export function inkWritingMetrics(variant: InkVariant) {
  const bounds = boundsOf({ ...variant, name: variant.character });
  const width = bounds ? bounds.width + Math.max(bounds.x, 0) : 0;
  return { x: Math.min(bounds?.x ?? 0, 0), width: width || variant.height_mm * .1, height: variant.height_mm };
}

/** 字形只能对应一个字符：把常见的省略号连打（... / 。。。 / ……）归一成单个 …。 */
export function normalizeGlyphCharacter(input: string): string {
  const compact = input.replace(/[\s\u3000]+/g, "");
  if (compact.length > 1 && /^[.。…·]{2,}$/u.test(compact)) return "…";
  return compact.length === 1 ? compact : input;
}

/** 新建字形默认占满 20mm 画布。若保存时字距仍是这个默认值，把墨迹平移到起笔处、
 *  并按墨迹实际宽度收拢字距——避免没调整过字距的字形（如斜杠）在排版里留出大片空白。 */
export function applyWritingAdvance(variant: InkVariant): InkVariant {
  if (variant.advance_mm !== 20 || variant.width_mm !== 20 || variant.height_mm !== 20 || !variant.strokes.length) return variant;
  let minX = Infinity, maxX = -Infinity;
  for (const stroke of variant.strokes) {
    for (const p of stroke) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return variant;
  const strokes = variant.strokes.map(s => s.map(p => ({ ...p, x: p.x - minX + 0.1 })));
  const advance = Math.max(2, Math.min(20, maxX - minX + 0.5));
  return { ...variant, strokes, advance_mm: advance };
}

export function variantError(variant: InkVariant): string {
  if (Array.from(variant.character).length !== 1 || /[\s\p{Cc}]/u.test(variant.character)) return "请填写一个非空白、非控制字符。";
  if (![variant.width_mm, variant.height_mm, variant.advance_mm].every(n => Number.isFinite(n) && n > 0)) return "字面宽高和字距须为正数。";
  if (!variant.strokes.length || variant.strokes.some(s => s.length < 1 || s.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y)))) return "至少保留一条有效笔画。";
  const canvas = variant.canvas ?? { x: 0, y: 0, width: variant.width_mm, height: variant.height_mm };
  if (![canvas.x, canvas.y, canvas.width, canvas.height, canvas.x + canvas.width, canvas.y + canvas.height].every(Number.isFinite) || canvas.width <= 0 || canvas.height <= 0) return "编辑画布范围无效。";
  if (variant.strokes.some(s => s.some(p => p.x < canvas.x || p.y < canvas.y || p.x > canvas.x + canvas.width || p.y > canvas.y + canvas.height))) return "笔迹超出画布，请将笔迹移回白色边框内后再保存。";
  return "";
}

// Draw independently per occurrence. Only transfer each selected writing once.
// Returned rows are immutable snapshots, never mutated by the glyph editor.
export async function previewInkText(pack: InkSummary, text: string, random = Math.random, read = inkfontVariants) {
  const counts = new Map(pack.characters.map((c, i) => [c, pack.variant_counts[i]]));
  const unique = new Map<string, GlyphRequest>();
  const choices = Array.from(text, character => {
    const count = counts.get(character) ?? 0;
    const index = Math.floor(random() * count);
    const key = character + index;
    if (count) unique.set(key, [character, index]);
    return { character, ordinal: index + 1, key };
  });
  const requests = [...unique.values()];
  const rows = new Map<string, InkVariant>();
  for (let i = 0; i < requests.length; i += pageSize) {
    const batch = requests.slice(i, i + pageSize);
    const variants = await read(pack, batch);
    batch.forEach(([c, n], j) => rows.set(c + n, variants[j]));
  }
  return choices.map(({ character, ordinal, key }) => ({ character, ordinal, variant: rows.get(key) ?? null }));
}
