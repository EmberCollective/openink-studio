import { WorkbenchAction } from "./WorkbenchAction";
import { WorkbenchSash } from "./WorkbenchSash";
import {
  PANE_LIMITS,
  defaultPaneWidth,
  maxPaneWidth,
  readWorkbenchWidths,
  resolveEffectiveWidths,
  writeWorkbenchWidths,
  type PaneSide,
  type WorkbenchWidths,
} from "./workbenchLayout";
import { InkFontManager } from "./InkFontManager";
import { InkFontImport } from "./InkFontImport";
import { BatchPanel, BatchAssignment } from "./BatchPanel";
import { batchesOf, batchOf, batchDocument, batchStatus, batchColors, assignBatch, cleanBatchData, replaceBatchRoute, copyBatchPage, uniquePageStrokeIds, type Batch, type BatchData } from "./batchModel";
import { referenceViewSize, rotatedViewSize, editingViewAngle } from "./pointerGeometry";
import { virtualTextGuides } from "./layoutGeometry";
import { MachineReference } from "./MachineReference";
import { FontRulesPanel } from "./FontRulesPanel";
import { legacyFontRule, scalarSelection, validRuleLibrary, type FontRuleLibrary, type FontRule } from "./fontRules";
import { useProjectFiles } from "./useProjectFiles";
import { readAppSettings, writeAppSettings } from "./appSettings";
import { version as appVersion } from "../../package.json";
import { WindowControls, dragWindow } from "./WindowControls";
import { useJogKeys } from "./useJogKeys";
import { ClipboardImport, type ClipboardFile } from "./ClipboardImport";
import { emptyPage, projectPages, type Project } from "./projectModel";
import { PageNavigation, type PageAddition } from "./PageNavigation";
import { PaperBackgroundWizard, type GuideEditorState } from "./PaperBackgroundWizard";
import { blankBackground, guideLineNumber, validTextSettings, DEFAULT_SPACE_EM, type BackgroundPage, type GuideLine, type TextSettings } from "./paperModel";
import Toggle from "./Toggle";
import RegistrationHandles from "./RegistrationHandles";
import { RegistrationPrimaryButton, RegistrationSettingsPanel, useRegistrationController, type RegistrationProfile, type RegistrationSetup } from "./RegistrationPanel";
import { machineScene } from "./machineScene";
import { identityRegistration, registrationMatrix, registrationScales, scaledRegistration, type Registration } from "./coordinateGeometry";
import { ensureStrokeIds, unwrittenDocument, completedStrokeIds, resetWrittenSelection, markCompletedStroke } from "./writtenTracking";
import { DraftNumberInput } from "./DraftNumberInput";
import { useRoutePlan, type RouteSnapshot } from "./useRoutePlan";
import { RouteOverlay, inspectRouteStroke, type RouteInspection } from "./RouteOverlay";
import { RouteComparison, canApplyRouteVariant, type RouteComparisonResult, type RouteVariant } from "./RouteComparison";
import { calibratedRouteComparison } from "./routeMetrics";
import { DocumentEditLock, documentEditPolicy } from "./documentEditPolicy";
import { writableArea } from "./writableArea";
import { applyLayoutToPages, applyScaleToPages, normalizeLayouts, resizePositioning, type Layout } from "./layoutGeometry";
import { LayoutPagesDialog } from "./LayoutPagesDialog";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import { useCanvasEditing } from "./CanvasEditing";
import { useCanvasPan } from "./CanvasPan";
import { CanvasCoordinates } from "./CanvasCoordinates";
import { CanvasPointerOverlay } from "./CanvasPointerOverlay";
import { mapMachineCoordinates, outsideDirection } from "./coordinateGeometry";
import {
  boundsOf,
  movePaths,
  resizePaths,
} from "./editorGeometry";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Crosshair,
  Download,
  FileText,
  FolderOpen,
  HelpCircle,
  Hand,
  Image,
  Layers3,
  LoaderCircle,
  Minus,
  MousePointer2,
  PenLine,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Save,
  Settings,
  Settings2,
  Terminal,
  Trash2,
  Type,
  Upload,
  X,
} from "lucide-react";

type Point = { x: number; y: number };
type Document = BatchData & {
  text_settings?: TextSettings;
  route_optimized?: boolean;
  materials?: { id: string; name: string; kind: string }[];
  strokeOwners?: string[];
  strokeIds?: string[];
  /** 与 strokes 等长：同一数字表示同一个字的笔画（排版文字生成时写入）。 */
  strokeGroups?: number[];
  name: string;
  width_mm: number;
  height_mm: number;
  strokes: Point[][];
};
/** 文字排版接口的返回值：文档 + 每条笔画的字符分组。 */
type TextDocument = { document: Document; groups: number[] };
type Template = {
  id: string;
  name: string;
  description: string;
  width_mm: number;
  height_mm: number;
  margin_mm: number;
  font_size_mm: number;
  letter_spacing_mm: number;
  /** 空格宽度（毫米）；缺省按字号自动折算，见 DEFAULT_SPACE_EM。 */
  space_mm?: number;
  lines: number;
};
type Port = { name: string; description: string; preferred: boolean };
type GlyphFont = { name: string; path: string; characters: string[] };
type ComparisonVariant = {
  label: string;
  source: string;
  page: number;
  options: ImportOptions;
  document: Document;
};
type LegacyFont = {
  display: string;
  version: number;
  size: number;
  count: number;
  author: string;
  description: string;
  path: string;
  preview_strokes: Point[][];
};
type FontSelection = { path: string; weight: number };
type LegacyComposition = {
  document: Document;
  missing: string[];
  choices: string[];
};
type DeviceStatus = {
  state: string;
  position?: number[] | null;
  wco?: number[] | null;
};
type ImportOptions = {
  page: number;
  dpi: number;
  threshold: number;
  conservative: boolean;
  python_path: string;
  autotrace_path: string;
  tolerance_mm: number;
  filter_iterations: number;
  error_threshold: number;
  line_threshold: number;
  despeckle_level: number;
};
type Event = {
  total_seconds?: number;
  cumulative_seconds?: number[];
  type: string;
  ports?: Port[];
  port?: string;
  status?: DeviceStatus;
  message?: string;
  sent?: number;
  index?: number;
  total?: number;
  paused?: boolean;
  reason?: string;
  running?: boolean;
  active?: boolean;
  automatic?: boolean;
  anchor?: number[];
  origin?: number[] | null;
  scale?: number;
  rotation_deg?: number;
  matrix?: [number, number, number, number];
};
const desktop = !!(window as unknown as Record<string, unknown>)
  .__TAURI_INTERNALS__;
const initialTemplate: Template = {
  id: "custom",
  name: "基础书写模板",
  description: "自由排版，从一张白纸开始",
  width_mm: 160,
  height_mm: 240,
  margin_mm: 10,
  font_size_mm: 10,
  letter_spacing_mm: 1,
  lines: 12,
};
const fileName = (path: string) => path.split(/[\\/]/).pop() || path;

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span className="field-label">
        {label}
        {hint && <small>{hint}</small>}
      </span>
      {children}
    </label>
  );
}
function NumberField({
  label,
  value,
  onChange,
  min = 0,
  max = 1000,
  unit = "mm",
  step = 1,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  unit?: string;
  step?: number;
}) {
  return (
    <Field label={label}>
      <div className="number-input">
        <DraftNumberInput
          type="number"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
          }}
        />
        <span>{unit}</span>
      </div>
    </Field>
  );
}
function CanvasNumber({
  label,
  value,
  onChange,
  ariaLabel,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  ariaLabel: string;
}) {
  return (
    <Field label={label}>
      <div className="number-input">
        <DraftNumberInput
          aria-label={ariaLabel}
          type="number"
          step=".5"
          value={value}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n)) onChange(n);
          }}
        />
        <span>mm</span>
      </div>
    </Field>
  );
}
function Section({
  title,
  aside,
  collapsible = false,
  defaultOpen = true,
  children,
}: {
  title: string;
  aside?: ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  if (!collapsible) {
    return (
      <section className="section">
        <div className="section-heading">
          <span>{title}</span>
          {aside}
        </div>
        {children}
      </section>
    );
  }
  return (
    <details className="section section-collapsible" open={open}>
      <summary
        className="section-heading section-summary"
        onClick={(e) => {
          e.preventDefault();
          setOpen((v) => !v);
        }}
      >
        <span>
          <ChevronRight className="section-chevron" size={14} />
          {title}
        </span>
        {aside && (
          <span
            className="section-aside"
            onClick={(e) => e.stopPropagation()}
          >
            {aside}
          </span>
        )}
      </summary>
      <div className="section-body">{children}</div>
    </details>
  );
}
function BrandNibIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 512 512" fill="none" aria-hidden="true">
      <g transform="translate(254 226) rotate(42)">
        <path d="M 0 156 C 14 108, 52 60, 68 12 C 74 -8, 62 -46, 46 -78 L -46 -78 C -62 -46, -74 -8, -68 12 C -52 60, -14 108, 0 156 Z" fill="currentColor" />
        <line x1="0" y1="164" x2="0" y2="20" stroke="#ffffff" strokeWidth="22" strokeLinecap="round" />
        <circle cx="0" cy="20" r="28" fill="#ffffff" />
        <path d="M -46 -104 L 46 -104 L 54 -152 C 55 -160, 49 -166, 40 -166 L -40 -166 C -49 -166, -55 -160, -54 -152 Z" fill="currentColor" />
      </g>
      <rect x="108" y="394" width="296" height="32" rx="16" fill="currentColor" />
    </svg>
  );
}
function SidebarIcon({ side, open }: { side: "left" | "right"; open: boolean }) {
  const splitX = side === "left" ? 5.5 : 10.5;
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      {open && (
        <path
          d={
            side === "left"
              ? "M3 2.75H5.5V13.25H3C2.3096 13.25 1.75 12.6904 1.75 12V4C1.75 3.3096 2.3096 2.75 3 2.75Z"
              : "M10.5 2.75H13C13.6904 2.75 14.25 3.3096 14.25 4V12C14.25 12.6904 13.6904 13.25 13 13.25H10.5V2.75Z"
          }
          fill="currentColor"
          fillOpacity="0.16"
        />
      )}
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" stroke="currentColor" strokeWidth="1.05" />
      <line x1={splitX} y1="2.75" x2={splitX} y2="13.25" stroke="currentColor" strokeWidth="1.05" />
    </svg>
  );
}
function TrajectoryPreview({
  document,
  height = 250,
}: {
  document: Document;
  height?: number;
}) {
  const [zoom, setZoom] = useState(1);
  const paths = useMemo(
    () =>
      document.strokes.map((s, i) => (
        <polyline
          key={i}
          points={s.map((p) => `${p.x},${p.y}`).join(" ")}
          fill="none"
          stroke="#171717"
          strokeWidth={0.22}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )),
    [document],
  );
  const width = 320,
    drawHeight = (width * document.height_mm) / document.width_mm;
  return (
    <>
      <div className="trajectory-viewport" style={{ height }}>
        <svg
          viewBox={`0 0 ${document.width_mm} ${document.height_mm}`}
          width={width * zoom}
          height={drawHeight * zoom}
          role="img"
          aria-label="当前文档实际走线路径"
        >
          {paths}
        </svg>
      </div>
      <div className="trajectory-tools">
        <span>{document.strokes.length.toLocaleString()} 条路径</span>
        <button
          className="icon-button"
          title="缩小轨迹"
          onClick={() => setZoom((z) => Math.max(0.5, z / 1.5))}
        >
          <Minus size={13} />
        </button>
        <button className="trajectory-zoom" onClick={() => setZoom(1)}>
          {Math.round(zoom * 100)}%
        </button>
        <button
          className="icon-button"
          title="放大轨迹"
          onClick={() => setZoom((z) => Math.min(12, z * 1.5))}
        >
          <Plus size={13} />
        </button>
      </div>
    </>
  );
}

export default function App() {
  const [storedTemplate, setTemplate] = useState<Template>(initialTemplate),
    [templates, setTemplates] = useState<Template[]>([]);
  const [layouts, setLayouts] = useState<Layout[]>([{ ...initialTemplate, source: "template" }]);
  const [selectedTemplateId, setSelectedTemplateId] = useState(initialTemplate.id);
  const [pageLayoutIds, setPageLayoutIds] = useState<string[]>([initialTemplate.id]);
  const [layoutDialog, setLayoutDialog] = useState(false);
  const [paperDraftSize, setPaperDraftSize] = useState<{ width_mm: number; height_mm: number } | null>(null);
  const template = paperDraftSize ? { ...storedTemplate, ...paperDraftSize } : storedTemplate;
  const layoutChanging = useRef(false);
  const [fonts, setFonts] = useState<{ name: string; path: string }[]>([]);
  const [fontMode, setFontMode] = useState<"regular" | "glyph" | "legacy">(
    "regular",
  );
  const [legacyFonts, setLegacyFonts] = useState<LegacyFont[]>([]);
  const [privateGfont, setPrivateGfont] = useState(false);
  const [legacySelection, setLegacySelection] = useState<FontSelection[]>([]);
  const [draftLegacySelection, setDraftLegacySelection] = useState<
    FontSelection[]
  >([]);
  const [legacySearch, setLegacySearch] = useState("");
  const [legacyFocus, setLegacyFocus] = useState("");
  const [legacyPercent, setLegacyPercent] = useState(100),
    [legacyBaseline, setLegacyBaseline] = useState(1),
    [legacySeed, setLegacySeed] = useState(1);
  const [legacyMissing, setLegacyMissing] = useState<string[]>([]),
    [legacyChoices, setLegacyChoices] = useState<string[]>([]);
  const [glyphFonts, setGlyphFonts] = useState<GlyphFont[]>([]);
  const [glyphFont, setGlyphFont] = useState("");
  const [inkFontOpen, setInkFontOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const aboutRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aboutOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (aboutRef.current && !aboutRef.current.contains(event.target as Node)) setAboutOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAboutOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [aboutOpen]);
  const [toolbarTip, setToolbarTip] = useState<{ text: string; x: number; y: number; above?: boolean; right?: boolean } | null>(null);
  function showToolbarTip(container: HTMLElement | null, target: EventTarget | null, clientX?: number, clientY?: number) {
    let el = target instanceof Element ? target.closest<HTMLElement>("[data-tip]") : null;
    if (!el && container && clientX !== undefined && clientY !== undefined) {
      for (const candidate of container.querySelectorAll<HTMLElement>("[data-tip]")) {
        const r = candidate.getBoundingClientRect();
        if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
          el = candidate;
          break;
        }
      }
    }
    const tipText = el?.getAttribute("data-tip");
    if (!el || !tipText) {
      setToolbarTip(prev => (prev ? null : prev));
      return;
    }
    const rect = el.getBoundingClientRect();
    const right = !!container?.classList.contains("activity-rail");
    const above = !right && (!!container?.classList.contains("statusbar") || !!container?.classList.contains("start-action-wrap") || rect.bottom + 72 > window.innerHeight);
    const x = right ? rect.right + 8 : Math.max(76, Math.min(window.innerWidth - 76, rect.left + rect.width / 2));
    const y = right ? rect.top + rect.height / 2 : (above ? rect.top - 6 : rect.bottom + 6);
    setToolbarTip(prev => (prev && prev.text === tipText && prev.above === above && prev.right === right && Math.abs(prev.x - x) < 1 && Math.abs(prev.y - y) < 1 ? prev : { text: tipText, x, y, above, right }));
  }
  const [customFit, setCustomFit] = useState(false);
  const [comparisonVariants, setComparisonVariants] = useState<
      ComparisonVariant[]
    >([]),
    [comparing, setComparing] = useState(false),
    [comparisonError, setComparisonError] = useState("");
  const comparisonRequest = useRef(0),
    comparisonCurrentKey = useRef("");
  const [text, setText] = useState("山川与远方\n落笔皆有回响"),
    [font, setFont] = useState(""),
    [centerline, setCenterline] = useState(false);
  const [document, setSourceDocument] = useState<Document | null>({ name: "组合画布", width_mm: 160, height_mm: 240, strokes: [], materials: [], strokeOwners: [] }),
    [source, setSource] = useState(""),
    [pageCount, setPageCount] = useState<number | null>(null);
  const [selectedBatch, setSelectedBatch] = useState("default");
  const [batchReview, setBatchReview] = useState<Set<string>>(() => new Set());
  const submittedBatch = useRef<{ page: number; id: string; document: Document } | null>(null);
  const [editedDocument, setEditedDocument] = useState<Document | null>(null);
  const [backgroundPages, setBackgroundPages] = useState<BackgroundPage[]>([]);
  const [canvasPage, setCanvasPage] = useState(0);
  const currentLayout = layouts.find(layout => layout.id === pageLayoutIds[canvasPage]) || layouts[0];
  const currentLayoutRef = useRef(currentLayout);
  currentLayoutRef.current = currentLayout;
  const sharedPages = pageLayoutIds.flatMap((id, i) => id === currentLayout.id ? [i] : []);
  const [backgroundVisible, setBackgroundVisible] = useState(true);
  const pageDocuments = useRef(new Map<number, Document>());
  const [paperWizard, setPaperWizard] = useState<{ kind: "pdf" | "image"; newPage: boolean } | null>(null);
  const [paperPreview, setPaperPreview] = useState<BackgroundPage | null>(null);
  const [paperStage, setPaperStage] = useState(0);
  const [paperCornerHost, setPaperCornerHost] = useState<HTMLDivElement | null>(null);
  const [paperGuideEditor, setPaperGuideEditor] = useState<GuideEditorState | null>(null);
  const [paperCalibrated, setPaperCalibrated] = useState(false);
  const paperPreviousSetup = useRef<RegistrationSetup | null>(null);
  const [paperCalibrationStarted, setPaperCalibrationStarted] = useState(false);
  const paperWizardRef = useRef(paperWizard); paperWizardRef.current = paperWizard;
  const [textJitter, setTextJitter] = useState<NonNullable<TextSettings["jitter"]>>({ x_mm: 0, y_mm: 0, rotation_deg: 0, scale_x_percent: 0, scale_y_percent: 0, scale_percent: 0 });
  const [textPlacement, setTextPlacement] = useState<"free" | "lines">("free");
  const [lineGap, setLineGap] = useState<number | null>(null);
  const [paragraphIndent, setParagraphIndent] = useState(false), [indentChars, setIndentChars] = useState(2);
  const [textAlignment, setTextAlignment] = useState<NonNullable<TextSettings["alignment"]>>("left");
  const effectiveLineGap = lineGap ?? Math.max(0, (template.height_mm - 2 * template.margin_mm) / template.lines - template.font_size_mm);
  const customTextLayout = lineGap !== null || paragraphIndent || textAlignment !== "left";
  const spaceWidthMm = template.space_mm ?? Number((template.font_size_mm * DEFAULT_SPACE_EM).toFixed(2));
  const paragraph = { indent_mm: paragraphIndent ? indentChars * (template.font_size_mm + template.letter_spacing_mm) : 0, alignment: textAlignment };
  const [lineStart, setLineStart] = useState(0), [lineOffset, setLineOffset] = useState(0.5);
  const background = paperPreview || backgroundPages[canvasPage];
  const canvasPageCount = Math.max(1, canvasPage + 1, backgroundPages.length, ...[...pageDocuments.current.keys()].map(i => i + 1));
  const [fontRules, setFontRules] = useState<FontRuleLibrary>({ rules: [], selected: "" });
  const [rulesOpen, setRulesOpen] = useState(false);
  const [ruleScope, setRuleScope] = useState<"all" | "selection">("all");
  const [textSelection, setTextSelection] = useState<{ text: string; range: [number, number] } | null>(null);
  function captureTextSettings(): TextSettings {
    return { text, font_mode: fontMode, font_path: font, glyph_path: glyphFont, legacy_selection: legacySelection,
      legacy_percent: legacyPercent, legacy_baseline: legacyBaseline, legacy_seed: legacySeed, centerline, jitter: textJitter, font_rules: fontRules,
      placement: textPlacement, start_line: lineStart, offset: lineOffset, font_size_mm: template.font_size_mm, letter_spacing_mm: template.letter_spacing_mm,
      ...(template.space_mm !== undefined ? { space_mm: template.space_mm } : {}),
      ...(lineGap !== null ? { line_gap_mm: lineGap } : {}), paragraph_indent: paragraphIndent, indent_chars: indentChars, alignment: textAlignment };
  }
  function restoreTextSettings(doc: Document, replaceRules = false) {
    const value = doc.text_settings;
    setLineGap(validTextSettings(value) ? value.line_gap_mm ?? null : null);
    setParagraphIndent(validTextSettings(value) ? value.paragraph_indent ?? false : false);
    setIndentChars(validTextSettings(value) ? value.indent_chars ?? 2 : 2);
    setTextAlignment(validTextSettings(value) ? value.alignment ?? "left" : "left");
    setRuleScope("all"); setTextSelection(null);
    if (validTextSettings(value) && validRuleLibrary(value.font_rules)) {
      const saved = value.font_rules;
      const merged = [...saved.rules.filter(r => !fontRules.rules.some(c => c.id === r.id)), ...fontRules.rules];
      if (!replaceRules && merged.length > 50) notify("跨页规则合计超过 50 套，当前页使用本页保存的规则；其他页面的规则仍保留");
      setFontRules(replaceRules || merged.length > 50 ? saved : { rules: merged, selected: saved.selected });
    } else if (validTextSettings(value)) {
      const legacy = legacyFontRule(value.jitter);
      if (legacy) setFontRules(current => {
        const existing = current.rules.find(r => JSON.stringify(r.general) === JSON.stringify(legacy.general));
        const rule = existing || { ...legacy, id: crypto.randomUUID() };
        return { rules: existing && !replaceRules ? current.rules : [...(replaceRules || current.rules.length >= 50 ? [] : current.rules), rule], selected: rule.id };
      });
      else if (replaceRules) setFontRules({ rules: [], selected: "" });
    } else if (replaceRules) setFontRules({ rules: [], selected: "" });
    setTextJitter(validTextSettings(value) && value.jitter ? value.jitter : { x_mm: 0, y_mm: 0, rotation_deg: 0, scale_x_percent: 0, scale_y_percent: 0, scale_percent: 0 });
    if (!validTextSettings(value)) { setTextPlacement("free"); setLineStart(0); return; }
    setText(value.text); setFontMode(value.font_mode); setFont(value.font_path); setGlyphFont(value.glyph_path);
    setLegacySelection(value.legacy_selection); setLegacyPercent(value.legacy_percent); setLegacyBaseline(value.legacy_baseline); setLegacySeed(value.legacy_seed); setCenterline(value.centerline);
    setTextPlacement(value.placement); setLineStart(value.start_line); setLineOffset(value.offset);

  }
  const [activeJobDocument, setActiveJobDocument] = useState<Document | null>(
    null,
  );
  function setDocument(next: Document | null, kind = "file", absolute = false, groups?: number[]) {
    if (!next || editingBlocked()) return;
    if (preparedDoc && (batchStatus(preparedDoc, currentBatch.id, writtenIds) === "已完成" || batchReview.has(reviewKey))) throw new Error("当前批次已完成或需核对，请在线路中新建批次或核对后再插入");
    const id = crypto.randomUUID();
    const box = boundsOf(next);
    if (!box) return;
    const current = preparedDoc || document!;
    const existing = boundsOf(current);
    let x = template.margin_mm, y = template.margin_mm;
    if (existing) {
      if (existing.x + existing.width + 5 + box.width <= template.width_mm - template.margin_mm) x = existing.x + existing.width + 5;
      else if (existing.y + existing.height + 5 + box.height <= template.height_mm - template.margin_mm) y = existing.y + existing.height + 5;
      else { x += 5; y += 5; }
    }
    next = ensureStrokeIds(next);
    const placed = absolute ? next : movePaths(next, next.strokes.map((_, i) => i), x - box.x, y - box.y);
    const merged = {
      ...current, name: "组合画布",
      materials: [...(current.materials || []), { id, name: next.name, kind }],
      strokeOwners: [...(current.strokeOwners || current.strokes.map(() => "")), ...placed.strokes.map(() => id)],
      strokeIds: [...ensureStrokeIds(current).strokeIds!, ...placed.strokeIds!],
      strokes: [...current.strokes, ...placed.strokes],
      // 字符分组随笔画一起追加；缺分组的一侧填 0（表示“整块”），避免长度错位。
      strokeGroups: current.strokeGroups?.length === current.strokes.length || groups
        ? [...(current.strokeGroups?.length === current.strokes.length ? current.strokeGroups : current.strokes.map(() => 0)), ...(groups || placed.strokes.map(() => 0))]
        : undefined,
    };
    editor.commitAll(assignBatch(merged, placed.strokes.map((_, i) => current.strokes.length + i), currentBatch.id), placed.strokes.map((_, i) => current.strokes.length + i));

  }
  // 本机设置：转换路径与默认参数不随工程保存，启动时读回上次保存的值。
  const [initialSettings] = useState(readAppSettings);
  const [straightenEditingView, setStraightenEditingView] = useState(initialSettings.straighten_edit_view);
  const [autoBaseline, setAutoBaseline] = useState(initialSettings.auto_baseline);
  // OpenInk 字包：让同一个字每次出现略有不同（逐笔画小幅随机拉伸）。
  const [strokeVariationEnabled, setStrokeVariationEnabled] = useState(initialSettings.stroke_variation_enabled);
  const [strokeVariationPercent, setStrokeVariationPercent] = useState(initialSettings.stroke_variation_percent);
  const strokeVariation = strokeVariationEnabled ? strokeVariationPercent : null;
  const [strokeTipEnabled, setStrokeTipEnabled] = useState(initialSettings.stroke_tip_enabled);
  const [strokeTipStyle, setStrokeTipStyle] = useState<"outline" | "taper">(initialSettings.stroke_tip_style);
  const [strokeTipWidth, setStrokeTipWidth] = useState(initialSettings.stroke_tip_width_mm);
  const [strokeTipStart, setStrokeTipStart] = useState(initialSettings.stroke_tip_start);
  const [strokeTipEnd, setStrokeTipEnd] = useState(initialSettings.stroke_tip_end);
  const strokeTip = strokeTipEnabled
    ? { style: strokeTipStyle, width_mm: strokeTipWidth, start: strokeTipStart, end: strokeTipEnd }
    : null;
  const [options, setOptions] = useState<ImportOptions>({
    page: 1,
    dpi: initialSettings.dpi,
    threshold: 180,
    conservative: false,
    python_path: initialSettings.python_path,
    autotrace_path: initialSettings.autotrace_path,
    tolerance_mm: initialSettings.tolerance_mm,
    filter_iterations: 4,
    error_threshold: 2,
    line_threshold: 1,
    despeckle_level: 0,
  });
  const [busy, setBusy] = useState(""),
    [message, setMessage] = useState("准备就绪，导入图形或选择字体开始创作"),
    [error, setError] = useState(false);
  const [ports, setPorts] = useState<Port[]>([]),
    [port, setPort] = useState(""),
    [connected, setConnected] = useState(""),
    [status, setStatus] = useState<DeviceStatus>({ state: "未连接" });
  const [swapXY, setSwapXY] = useState(() => {
    try { return window.localStorage.getItem("openink-swap-xy") === "true"; }
    catch { return false; }
  });
  const [connecting, setConnecting] = useState(false);
  const [autoConnect, setAutoConnect] = useState(true),
    [running, setRunning] = useState(false),
    [paused, setPaused] = useState(false),
    [progress, setProgress] = useState({ sent: 0, total: 0 });
  const autoConnectRef = useRef(autoConnect);
  autoConnectRef.current = autoConnect;
  const connectedRef = useRef(connected);
  connectedRef.current = connected;
  const autoConnectedOnce = useRef(false);
  const [calibrationOpen, setCalibrationOpen] = useState(false);
  const [feed, setFeed] = useState(initialSettings.writing.feed),
    [travelFeed, setTravelFeed] = useState(initialSettings.writing.travel_feed),
    [zFeed, setZFeed] = useState(initialSettings.writing.z_feed),
    [zDown, setZDown] = useState(initialSettings.writing.z_down),
    [jogStep, setJogStep] = useState(initialSettings.writing.jog_step);
  // 改动后延迟写入：路径输入框逐字触发，不必每次都落盘。
  const [settingsSaved, setSettingsSaved] = useState(false);
  const settingsTouched = useRef(false);
  useEffect(() => {
    if (!settingsTouched.current) {
      settingsTouched.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      if (writeAppSettings({
        python_path: options.python_path,
        autotrace_path: options.autotrace_path,
        dpi: options.dpi,
        tolerance_mm: options.tolerance_mm,
        writing: { feed, travel_feed: travelFeed, z_feed: zFeed, z_down: zDown, jog_step: jogStep },
        straighten_edit_view: straightenEditingView,
        auto_baseline: autoBaseline,
        stroke_variation_enabled: strokeVariationEnabled,
        stroke_variation_percent: strokeVariationPercent,
        stroke_tip_enabled: strokeTipEnabled,
        stroke_tip_style: strokeTipStyle,
        stroke_tip_width_mm: strokeTipWidth,
        stroke_tip_start: strokeTipStart,
        stroke_tip_end: strokeTipEnd,
      })) setSettingsSaved(true);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [options.python_path, options.autotrace_path, options.dpi, options.tolerance_mm, feed, travelFeed, zFeed, zDown, jogStep, straightenEditingView, autoBaseline, strokeVariationEnabled, strokeVariationPercent, strokeTipEnabled, strokeTipStyle, strokeTipWidth, strokeTipStart, strokeTipEnd]);
  const [recovering, setRecovering] = useState(false),
    [connectionError, setConnectionError] = useState(false),
    [confirmedOrigin, setConfirmedOrigin] = useState<number[] | null>(null);
  const [registration, setRegistration] = useState<Registration>(identityRegistration);
  const [registrationProfiles, setRegistrationProfiles] = useState<RegistrationProfile[]>([]);
  const [registrationSetup, setRegistrationSetup] = useState<RegistrationSetup | null>(null);
  const [restoreSetup, setRestoreSetup] = useState<{ version: number; value: RegistrationSetup } | null>(null);
  const [projectCalibration, setProjectCalibration] = useState<Project["calibration"] | null>(null);
  const projectCalibrationRef = useRef<Project["calibration"] | null>(null);
  projectCalibrationRef.current = projectCalibration;
  const preservedRegistrationRef = useRef<Registration | null>(null);
  const [projectNeedsAlignment, setProjectNeedsAlignment] = useState(false);
  const [machineOriginReady, setMachineOriginReady] = useState(false);
  const [projectPath, setProjectPath] = useState("");
  const [projectRevision, setProjectRevision] = useState(0);
  const projectLoaded = useRef(false); // 工程载入后，本机默认参数不再覆盖工程内参数
  const [registrationLocked, setRegistrationLocked] = useState(false);
  const [calibrationVersion, setCalibrationVersion] = useState(0);
  const [secondPointVersion, setSecondPointVersion] = useState(0);
  const [sessionVersion, setSessionVersion] = useState(0);
  useEffect(() => { setPaperCalibrated(false); }, [sessionVersion, connected]);
  const [registrationPoints, setRegistrationPoints] = useState<number[][] | null>(null);
  const [registrationPointEdit, setRegistrationPointEdit] = useState<{ index: number; point: number[] } | null>(null);
  const [registrationErrorVersion, setRegistrationErrorVersion] = useState(0);
  const [positioning, setPositioning] = useState(false);
  const [automaticOrigin, setAutomaticOrigin] = useState(true);
  const [allowReverse, setAllowReverse] = useState(true);
  const [optimizeTrajectory, setOptimizeTrajectory] = useState(true);
  const [routeInspection, setRouteInspection] = useState<RouteInspection | null>(null);
  const [routeComparison, setRouteComparison] = useState<{ key: string; result: RouteComparisonResult } | null>(null);
  const [routeComparisonPending, setRouteComparisonPending] = useState(false);
  const [routeComparisonError, setRouteComparisonError] = useState("");
  const [allowWritingGap, setAllowWritingGap] = useState(false);
  const [maxWritingGap, setMaxWritingGap] = useState(0.3);
  const [deduplicateWriting, setDeduplicateWriting] = useState(false);
  const routeComparisonEpoch = useRef(0);
  const [activeRoute, setActiveRoute] = useState<RouteSnapshot | null>(null);
  const [targetCanvasX, setTargetCanvasX] = useState(0),
    [targetCanvasY, setTargetCanvasY] = useState(0);
  const [writtenIds, setWrittenIds] = useState<Set<string>>(() => new Set());
  const submittedStrokes = useRef<Document | null>(null);
  const submittedOrderedIds = useRef<string[]>([]);
  const writtenIdsRef = useRef(writtenIds); writtenIdsRef.current = writtenIds;
  const [jobLocked, setJobLocked] = useState(false);
  const jobLockRef = useRef(false);
  const submissionEpoch = useRef(0);
  function lockJob(locked: boolean) {
    jobLockRef.current = locked;
    setJobLocked(locked);
    if (!locked) { submissionEpoch.current++; submittedStrokes.current = null; submittedOrderedIds.current = []; }
  }
  // 定位流程只锁摆放角度与校准参数（各控件单独判断 registrationLocked），
  // 不再连内容编辑一起锁：没定位好也可以先排版、调整笔迹。
  const editPolicy = documentEditPolicy({ jobLocked: jobLocked || running, positioning, recovering, converting: !!busy });
  const mutationPolicy = documentEditPolicy({ jobLocked: jobLocked || running, positioning, recovering, converting: false });
  const editPolicyRef = useRef(mutationPolicy);
  editPolicyRef.current = mutationPolicy;
  function editingBlocked() {
    return jobLockRef.current || !!paperWizard || inkFontOpen || !editPolicyRef.current.canEditDocument;
  }
  const machineBusy = jobLocked || running || positioning || recovering;
  const connectionAttempt = useRef(false);
  const [viewRotation, setViewRotation] = useState(0);
  const paperAngleRef = useRef(viewRotation);
  paperAngleRef.current = viewRotation;
  // 摆放角度只用于机器坐标映射；编辑视图可以单独转正，避免本子横放时文字歪着看。
  const displayRotation = editingViewAngle(viewRotation, straightenEditingView, !!paperWizard);
  const scene = machineScene(template.width_mm, template.height_mm, viewRotation);
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const [showMachineReference, setShowMachineReference] = useState(true);
  const [showGuideNumbers, setShowGuideNumbers] = useState(true);
  const [zoom, setZoom] = useState(1),
    [scale, setScale] = useState(1),
    [showMargins, setShowMargins] = useState(true);
  const [modal, setModal] = useState<
      | "code"
      | "logs"
      | "settings"
      | "templates"
      | "help"
      | "comparison"
      | "route-comparison"
      | "legacy"
      | null
    >(null),
    [code, setCode] = useState(""),
    [logs, setLogs] = useState<string[]>([]);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [paneWidths, setPaneWidths] = useState<WorkbenchWidths>(() => readWorkbenchWidths());
  const [gridWidth, setGridWidth] = useState(() => (typeof window !== "undefined" ? window.innerWidth : 1440));
  const editorGridRef = useRef<HTMLElement>(null);
  const leftPanelRef = useRef<HTMLElement>(null);
  const rightPanelRef = useRef<HTMLElement>(null);
  const effectivePaneWidths = useMemo(
    () => resolveEffectiveWidths(paneWidths, { containerWidth: gridWidth, leftOpen, rightOpen }),
    [paneWidths, gridWidth, leftOpen, rightOpen],
  );
  useEffect(() => {
    const grid = editorGridRef.current;
    if (!grid) return;
    const syncWidth = () => {
      const next = Math.round(grid.clientWidth);
      if (next > 0) setGridWidth(prev => (prev === next ? prev : next));
    };
    syncWidth();
    const observer = new ResizeObserver(syncWidth);
    observer.observe(grid);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const grid = editorGridRef.current;
    if (!grid) return;
    if (effectivePaneWidths.left === null) grid.style.removeProperty("--workbench-left-width");
    else grid.style.setProperty("--workbench-left-width", `${effectivePaneWidths.left}px`);
    if (effectivePaneWidths.right === null) grid.style.removeProperty("--workbench-right-width");
    else grid.style.setProperty("--workbench-right-width", `${effectivePaneWidths.right}px`);
  }, [effectivePaneWidths.left, effectivePaneWidths.right]);
  function currentPaneWidth(side: PaneSide): number {
    const panel = side === "left" ? leftPanelRef.current : rightPanelRef.current;
    const measured = panel?.getBoundingClientRect().width ?? 0;
    if (measured > 0) return Math.round(measured);
    return effectivePaneWidths[side] ?? defaultPaneWidth(side, gridWidth);
  }
  function applyLivePaneWidth(side: PaneSide, width: number) {
    const grid = editorGridRef.current;
    if (!grid) return;
    grid.style.setProperty(side === "left" ? "--workbench-left-width" : "--workbench-right-width", `${Math.round(width)}px`);
  }
  function restorePaneWidth(side: PaneSide) {
    const grid = editorGridRef.current;
    if (!grid) return;
    const prop = side === "left" ? "--workbench-left-width" : "--workbench-right-width";
    const value = effectivePaneWidths[side];
    if (value === null) grid.style.removeProperty(prop);
    else grid.style.setProperty(prop, `${value}px`);
  }
  function commitPaneWidth(side: PaneSide, width: number | null) {
    setPaneWidths(prev => {
      const next: WorkbenchWidths = { ...prev, [side]: width };
      writeWorkbenchWidths(next);
      return next;
    });
  }
  function beginSashDrag(side: PaneSide) {
    const containerWidth = editorGridRef.current?.clientWidth || gridWidth;
    const opposite: PaneSide = side === "left" ? "right" : "left";
    const oppositeOpen = opposite === "left" ? leftOpen : rightOpen;
    const oppositeWidth = oppositeOpen ? currentPaneWidth(opposite) : 0;
    return {
      startWidth: currentPaneWidth(side),
      maxWidth: maxPaneWidth(side, containerWidth, oppositeOpen, oppositeWidth),
    };
  }
  function stepPaneWidth(side: PaneSide, delta: number) {
    const { startWidth, maxWidth } = beginSashDrag(side);
    const next = Math.round(Math.min(maxWidth, Math.max(PANE_LIMITS[side].min, startWidth + delta)));
    commitPaneWidth(side, next);
  }
  const [leftTab, setLeftTab] = useState<"materials" | "board">("materials");
  const [rightTab, setRightTab] = useState<"properties" | "planning" | "machine" | "writing">("properties");
  const [tab, setTab] = useState<"text" | "file">("text");
  const rightScroll = useRef<HTMLDivElement>(null);
  const [canvasTool, setCanvasTool] = useState<"select" | "pan">("select");
  const [selectingAlignmentPoint, setSelectingAlignmentPoint] = useState(false);
  const pan = useCanvasPan(canvasTool === "pan");
  useEffect(() => {
    if (machineBusy || busy || registrationLocked || paperWizard || inkFontOpen) setSelectingAlignmentPoint(false);
  }, [machineBusy, busy, registrationLocked, paperWizard, inkFontOpen]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setSelectingAlignmentPoint(false); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  const paperHost = useRef<HTMLDivElement>(null),
    [paperFit, setPaperFit] = useState(2);
  const mounted = useRef(true);
  const updateTemplate = (key: keyof Template, value: string | number) => {
    if (editingBlocked()) return;
    const next = { ...currentLayout, ...template, id: currentLayout.id, [key]: value };
    if (key === "width_mm" || key === "height_mm") { next.source = "manual"; next.name = "自定义版面"; delete next.derivation; }
    void changeLayout(next, sharedPages);
  };
  const preset = customFit
    ? "custom"
    : options.threshold === 180 && options.conservative
      ? "180-conservative"
      : !options.conservative &&
          options.filter_iterations === 4 &&
          options.error_threshold === 2 &&
          options.line_threshold === 1 &&
          options.despeckle_level === 0 &&
          [128, 180].includes(options.threshold)
        ? `${options.threshold}-default`
        : "custom";
  function applyPreset(value: string) {
    setCustomFit(value === "custom");
    if (value === "custom") {
      setOptions((o) => ({ ...o, conservative: false }));
      return;
    }
    const conservative = value === "180-conservative";
    setOptions((o) => ({
      ...o,
      threshold: value.startsWith("128") ? 128 : 180,
      conservative,
      filter_iterations: conservative ? 0 : 4,
      error_threshold: conservative ? 0.5 : 2,
      line_threshold: conservative ? 0.5 : 1,
      despeckle_level: 0,
    }));
  }
  const notify = (value: string, isError = false) => {
    setMessage(value);
    setError(isError);
    setLogs((l) => [
      ...l.slice(-299),
      `${new Date().toLocaleTimeString()}  ${value}`,
    ]);
  };
  async function call<T>(
    name: string,
    args?: Record<string, unknown>,
  ): Promise<T> {
    if (!desktop)
      throw new Error(
        "当前为浏览器界面预览。请启动桌面应用以访问文件、转换与设备。",
      );
    return invoke<T>(name, args);
  }
  async function work(label: string, fn: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    setError(false);
    try {
      await fn();
    } catch (e) {
      notify(String(e), true);
    } finally {
      setBusy("");
    }
  }
  function changeSwapXY(value: boolean) {
    if (connected || connectionAttempt.current || machineBusy) return;
    try {
      window.localStorage.setItem("openink-swap-xy", String(value));
      setSwapXY(value);
    } catch { notify("无法保存轴向设置，请检查本机存储后重试", true); }
  }
  async function command(command: Record<string, unknown>) {
    if (recovering) return false;
    const isConnecting = ["connect", "auto_connect", "recover"].includes(
      String(command.type),
    );
    if (isConnecting) {
      if (connectionAttempt.current) return false;
      setConnecting(true);
      connectionAttempt.current = true;
      setConnectionError(false);
      setConfirmedOrigin(null);
    }
    try {
      await call("device_command", { command: isConnecting ? { ...command, swap_xy: swapXY } : sceneRef.current.request(command) });
      return true;
    } catch (e) {
      if (isConnecting) { setConnectionError(true); setConnecting(false); connectionAttempt.current = false; }
      notify(String(e), true);
      return false;
    }
  }
  function stopJob() {
    submissionEpoch.current++;
    void command({ type: "stop" });
  }
  async function recoverConnection() {
    if (!port || connectionAttempt.current || recovering || positioning || (running && connected)) return;
    setRecovering(true);
    setConnecting(true);
    connectionAttempt.current = true;
    setConnectionError(false);
    setConfirmedOrigin(null);
    notify("正在清除旧任务、恢复连接并抬笔");
    try {
      await call("device_command", { command: { type: "recover", port, swap_xy: swapXY } });
    } catch (e) {
      setRecovering(false);
      setConnecting(false);
      connectionAttempt.current = false;
      setConnectionError(true);
      notify(String(e), true);
    }
  }
  async function issuePositioning(request: Record<string, unknown>) {
    if (machineBusy || busy || !connected || status.state !== "Idle") return false;
    setPositioning(true);
    if (!(await command(request))) { setPositioning(false); return false; }
    return true;
  }
  function selectAlignmentPoint(point: { x: number; y: number }) {
    setRegistrationPointEdit({ index: 0, point: [point.x, point.y] });
    setSelectingAlignmentPoint(false); setCanvasTool("select");
  }
  async function alignTipToFirstPoint() {
    if (!canJog || busy || registrationLocked || paperWizard) return;
    const first = registrationSetup?.points[0] || [template.width_mm, 0];
    const point = scene.point({ x: first[0], y: first[1] });
    const mapping = scene.toMachineMapping(confirmedOrigin ? registration : scaledRegistration(currentLayout.scale_x ?? 1, currentLayout.scale_y ?? 1, -viewRotation));
    await issuePositioning({ type: "apply_registration", origin: [point.x, point.y], ...mapping });
  }
  const positionKnown =
    status.position?.length === 3 && status.position.every(Number.isFinite);
  const wcoKnown =
    status.wco?.length === 3 && status.wco.every((v) => Number.isFinite(v));
  const canJog = !!connected && !machineBusy && status.state === "Idle";
  useJogKeys(rightOpen && rightTab === "machine" && canJog && !busy && !inkFontOpen, jogStep, travelFeed, command);
  const canPen =
    canJog &&
    positionKnown &&
    wcoKnown &&
    status.position![2] >= -0.05 &&
    status.position![2] <= 4.05;
  const originalPreparedDoc = useMemo(() => {
    if (!document) return null;
    if (!document.strokes.length) return document;
    let minx = Infinity,
      miny = Infinity;
    const strokes = document.strokes.map((s) =>
      s.map((p) => {
        const x = p.x * scale,
          y = p.y * scale;
        minx = Math.min(minx, x);
        miny = Math.min(miny, y);
        return { x, y };
      }),
    );
    for (const s of strokes)
      for (const p of s) {
        p.x += template.margin_mm - minx;
        p.y += template.margin_mm - miny;
      }
    return {
      ...ensureStrokeIds(document),
      width_mm: template.width_mm,
      height_mm: template.height_mm,
      strokes,
    };
  }, [
    document,
    scale,
    template.margin_mm,
    template.width_mm,
    template.height_mm,
  ]);
  const preparedDoc = useMemo(
    () =>
      jobLocked && activeJobDocument
        ? activeJobDocument
        : document
          ? editedDocument
            ? {
                ...editedDocument,
                width_mm: template.width_mm,
                height_mm: template.height_mm,
              }
            : originalPreparedDoc
          : null,
    [
      jobLocked,
      activeJobDocument,
      document,
      editedDocument,
      originalPreparedDoc,
      template.width_mm,
      template.height_mm,
    ],
  );
  // 打开/新建工程期间判断“用户是否动过笔迹”。不能比较整份工程快照：
  // 字体列表回填、校准面板回写等异步更新也会改快照，会误判成用户改动。
  const preparedDocRef = useRef(preparedDoc);
  preparedDocRef.current = preparedDoc;
  const pageBatches = preparedDoc ? batchesOf(preparedDoc) : [];
  const currentBatch = pageBatches.find(b => b.id === selectedBatch) || pageBatches[0] || { id: "default", name: "本页全部内容", color: 0 };
  const reviewKey = `${canvasPage}:${currentBatch.id}`;
  const pendingDoc = useMemo(() => jobLocked && submittedStrokes.current ? submittedStrokes.current : preparedDoc ? unwrittenDocument(batchDocument(preparedDoc, currentBatch.id), writtenIds) : null, [preparedDoc, currentBatch.id, writtenIds, jobLocked]);
  function recordInterruptedBatch() {
    const active = submittedBatch.current;
    if (active) setBatchReview(current => new Set([...current, `${active.page}:${active.id}`]));
    submittedBatch.current = null;
  }
  function assignSelectionToBatch(target: string) {
    if (!preparedDoc || editingBlocked() || busy) return;
    if (editor.selection.some(i => batchReview.has(`${canvasPage}:${batchOf(preparedDoc, i)}`))) { notify("选区来自中断批次，请先在线路中核对该批次，再调整归属", true); return; }
    if (editor.selection.some(i => writtenIds.has(preparedDoc.strokeIds?.[i] || ""))) { notify("选区包含已书写笔画，请先明确重置书写标记再调整批次", true); return; }
    let next = preparedDoc;
    if (target === "__new") {
      if (pageBatches.length >= 200) return;
      target = crypto.randomUUID();
      next = { ...next, batches: [...pageBatches.map(b => b.name === "本页全部内容" ? { ...b, name: "批次 1" } : b), { id: target, name: `批次 ${pageBatches.length + 1}`, color: Math.max(...pageBatches.map(b => b.color)) + 1 }] };
    }
    if (batchStatus(next, target, writtenIds) === "已完成" || batchReview.has(`${canvasPage}:${target}`)) { notify("目标批次已完成或需核对，请先处理该批次，或移入新批次", true); return; }
    editor.commitAll(assignBatch(next, editor.selection, target), editor.selection);
    setSelectedBatch(target);
  }
  function changeBatches(batches: Batch[], removed?: string, target?: string) {
    if (!preparedDoc || editingBlocked() || busy) return;
    let next = preparedDoc;
    if (removed && target) {
      if (batchReview.has(`${canvasPage}:${removed}`) || batchReview.has(`${canvasPage}:${target}`)) { notify("请先核对中断批次，再移除批次", true); return; }
      next = assignBatch(next, next.strokes.flatMap((_, i) => batchOf(next, i) === removed ? [i] : []), target);
      setSelectedBatch(target);
    }
    editor.commitAll({ ...next, batches }, editor.selection);
  }
  const displayDoc = preparedDoc;
  function commitCanvas(next: Document) {
    if (editingBlocked()) return;
    next = ensureStrokeIds(next);
    const previousIds = new Map(preparedDoc?.strokeIds?.map((id, i) => [id, i]) || []);
    const reviewTargets = new Set<string>();
    next.strokeIds!.forEach((id, i) => {
      const before = previousIds.get(id);
      if (preparedDoc && before !== undefined && batchReview.has(`${canvasPage}:${batchOf(preparedDoc, before)}`)) reviewTargets.add(`${canvasPage}:${batchOf(next, i)}`);
    });
    if (reviewTargets.size) setBatchReview(old => new Set([...old, ...reviewTargets]));
    next = cleanBatchData(next);
    setSourceDocument(next);
    setEditedDocument(next);
    setScale(1);
  }
  const editor = useCanvasEditing({
    document: displayDoc,
    sourceKey: `composition-${projectRevision}-${canvasPage}`,
    locked: !editPolicy.canEditDocument || !!paperWizard || inkFontOpen,
    extracting: false,
    writtenIds,
    pasteBatch: currentBatch.id,
    snapGuides: background?.guides_visible !== false ? background?.guide_lines : [],
    strokeColor: rightOpen && (rightTab === "planning" || rightTab === "properties") && pageBatches.length > 1 ? (doc, i) => batchColors[(batchesOf(doc).find(b => b.id === batchOf(doc, i))?.color || 0) % batchColors.length] : undefined,
    onResetWritten: (selection) => { if (preparedDoc && !editingBlocked()) setWrittenIds((current) => resetWrittenSelection(current, preparedDoc, selection)); },
    onChange: commitCanvas,
    onMessage: notify,
  });
  const guideDocument = useMemo(() => paperGuideEditor ? {
    name: "定位横线", width_mm: template.width_mm, height_mm: template.height_mm,
    strokeIds: paperGuideEditor.lines.map(line => line.id),
    strokes: paperGuideEditor.lines.map(line => [{ x: line.start[0], y: line.start[1] }, { x: line.end[0], y: line.end[1] }]),
  } : null, [paperGuideEditor, template.width_mm, template.height_mm]);
  const guideEditor = useCanvasEditing({
    document: guideDocument, sourceKey: paperStage === 2 ? paperWizard : null,
    locked: !paperGuideEditor || paperGuideEditor.locked || !editPolicy.canEditDocument || !!busy,
    extracting: false, onMessage: notify,
    onChange(next) {
      if (!paperGuideEditor || paperGuideEditor.locked || machineBusy || busy) return;
      if (next.strokes.length > 500 || next.strokes.some(stroke => stroke.length !== 2 || stroke.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.x > template.width_mm || p.y < 0 || p.y > template.height_mm))) { notify("横线须保持在页面内，最多 500 条", true); return; }
      let serial = paperGuideEditor.maxNumber;
      const lines = next.strokes.map((stroke, i) => ({ id: /^line-\d+$/.test(next.strokeIds?.[i] || "") ? next.strokeIds![i] : `line-${++serial}`, start: [stroke[0].x, stroke[0].y] as [number, number], end: [stroke[1].x, stroke[1].y] as [number, number] }));
      paperGuideEditor.onChange(lines);
    },
  });
  const activeEditor = paperGuideEditor ? guideEditor : editor;
  const visibleGuideLines: GuideLine[] | undefined = paperGuideEditor && guideEditor.displayDocument ? guideEditor.displayDocument.strokes.map((stroke, i) => ({ id: guideEditor.displayDocument!.strokeIds?.[i] || `line-${i + 1}`, start: [stroke[0].x, stroke[0].y], end: [stroke[stroke.length - 1].x, stroke[stroke.length - 1].y] })) : background?.guide_lines;
  useEffect(() => {
    if (activeEditor.selection.length) { setRightOpen(true); setRightTab("properties"); }
  }, [activeEditor.selection]);
  const coordinateFirst =
    editor.displayDocument?.strokes.find((s) => s.length > 1)?.[0] || null;
  const coordinateOrigin = connected && !recovering ? confirmedOrigin : null;
  const coordinatePosition =
    connected && !recovering && positionKnown ? status.position! : null;
  const coordinateMapping = coordinateOrigin
    ? mapMachineCoordinates(coordinateOrigin, coordinatePosition, registration)
    : null;
  const routeRequest = useMemo(() => pendingDoc ? ({
    document: pendingDoc,
    start: automaticOrigin ? null : coordinateMapping?.pen || null,
    allow_reverse: allowReverse,
    optimize: optimizeTrajectory,
    travel_feed_mm_min: travelFeed / (automaticOrigin || registration.matrix ? 1 : registration.scale),
    ...(!automaticOrigin && registration.matrix ? { metric_matrix: registration.matrix } : {}),
  }) : null, [pendingDoc, automaticOrigin, automaticOrigin ? null : coordinateMapping?.pen?.x, automaticOrigin ? null : coordinateMapping?.pen?.y, allowReverse, travelFeed, optimizeTrajectory, registration.scale, registration.matrix]);
  const route = useRoutePlan(routeRequest, ({ optimize: _optimize, metric_matrix: _metric, ...request }) => call("optimize_document", request), jobLocked || running);
  const visibleRoute = jobLocked || running ? activeRoute : route.snapshot;
  const routeComparisonKey = useMemo(() => JSON.stringify({
    document: pendingDoc, feed, travelFeed, zFeed, zDown,
    registration: automaticOrigin ? identityRegistration : registration,
    start: routeRequest?.start, allowReverse, optimizeTrajectory, allowWritingGap, maxWritingGap, deduplicateWriting,
  }), [pendingDoc, feed, travelFeed, zFeed, zDown, automaticOrigin, registration, routeRequest?.start,
    allowReverse, optimizeTrajectory, allowWritingGap, maxWritingGap, deduplicateWriting]);
  const routeComparisonLatestKey = useRef(routeComparisonKey);
  routeComparisonLatestKey.current = routeComparisonKey;
  async function compareRouteOptions() {
    if (editingBlocked() || !pendingDoc?.strokes.length) return;
    setModal("route-comparison");
    const key = routeComparisonKey, epoch = ++routeComparisonEpoch.current;
    setRouteComparisonPending(true);
    setRouteComparisonError("");
    try {
      let result = await call<RouteComparisonResult>("compare_routes", {
        job: { ...job({ document: pendingDoc }), feed: feed / (automaticOrigin || registration.matrix ? 1 : registration.scale), travel_feed: travelFeed / (automaticOrigin || registration.matrix ? 1 : registration.scale) }, start: routeRequest?.start || null,
        allow_reverse: allowReverse,
        official_baseline: !pendingDoc.route_optimized && !!pendingDoc.materials?.length && pendingDoc.materials.every((material) => material.kind === "legacy"),
        stroke_owners: pendingDoc.strokeOwners || [],
        max_gap_mm: allowWritingGap ? maxWritingGap : 0,
        deduplicate: deduplicateWriting,
        trajectory_enabled: optimizeTrajectory,
      });
      if (!automaticOrigin && registration.matrix) result = calibratedRouteComparison(result, registration.matrix, routeRequest?.start || null, feed, travelFeed, optimizeTrajectory);
      if (epoch === routeComparisonEpoch.current) setRouteComparison({ key, result });
    } catch (error) {
      if (epoch === routeComparisonEpoch.current) setRouteComparisonError(String(error));
    } finally {
      if (epoch === routeComparisonEpoch.current) setRouteComparisonPending(false);
    }
  }
  function applyRouteVariant(variant: RouteVariant) {
    if (editingBlocked() || !preparedDoc || routeComparisonPending || routeComparison?.key !== routeComparisonLatestKey.current || !canApplyRouteVariant(variant)) return;
    const next: Document = { ...replaceBatchRoute(preparedDoc, currentBatch.id, { ...variant.document, strokeOwners: variant.stroke_owners }, writtenIds), route_optimized: true };
    editor.commitAll(next);
    setModal(null);
    notify(`已应用${variant.label}，可撤销`);
  }
  const routeStrokeCount = visibleRoute?.document.strokes.filter((stroke) => stroke.length > 1).length || 0;
  function selectRouteStroke(index: number) {
    if (!visibleRoute || !routeStrokeCount) return;
    const inspection = inspectRouteStroke(visibleRoute, Math.min(routeStrokeCount, Math.max(1, Math.round(index))));
    setRouteInspection(inspection);
  }
  useEffect(() => setRouteInspection(null), [visibleRoute?.key]);
  async function currentRoute() {
    if (jobLocked || running) {
      if (!activeRoute) throw new Error("任务走线规划中，请稍后预览或导出");
      return activeRoute;
    }
    if (!routeRequest) throw new Error("请先生成或导入路径");
    return route.ensure(routeRequest);
  }
  const originOutside = coordinateMapping
    ? outsideDirection(
        coordinateMapping.origin,
        template.width_mm,
        template.height_mm,
      )
    : "";
  const bounds = useMemo(() => {
    let minx = Infinity,
      miny = Infinity,
      maxx = -Infinity,
      maxy = -Infinity;
    for (const s of pendingDoc?.strokes || [])
      for (const p of s) {
        minx = Math.min(minx, p.x);
        miny = Math.min(miny, p.y);
        maxx = Math.max(maxx, p.x);
        maxy = Math.max(maxy, p.y);
      }
    return {
      x: Number.isFinite(minx) ? minx : 0,
      y: Number.isFinite(miny) ? miny : 0,
      width: Number.isFinite(maxx) ? maxx - minx : 0,
      height: Number.isFinite(maxy) ? maxy - miny : 0,
    };
  }, [pendingDoc]);
  const pageExceeds =
    !!preparedDoc?.strokes.length &&
    (bounds.x < -0.001 ||
      bounds.y < -0.001 ||
      bounds.x + bounds.width > template.width_mm + 0.001 ||
      bounds.y + bounds.height > template.height_mm + 0.001);
  const fitArea = writableArea(template.width_mm, template.height_mm, 0);
  const exceeds = pageExceeds;
  const noPendingInk = !pendingDoc?.strokes.some((s) => s.length > 1);
  const runReason = machineBusy
    ? "设备正在作业或走位，编辑已锁定"
    : batchReview.has(reviewKey)
      ? "本批曾中断，请在线路中核对后允许重新开始"
    : !connected
      ? "请先连接设备"
      : !automaticOrigin && !machineOriginReady
        ? projectNeedsAlignment
          ? projectCalibration ? "工程已打开：请用两点校准当前旋转；横纵比例沿用保存值" : "请用两点校准当前旋转"
          : "正在恢复工程定位点"
      : status.state !== "Idle"
        ? `等待设备空闲：${status.state}`
        : !positionKnown
          ? "等待控制器反馈当前笔尖位置"
          : inkFontOpen
                  ? "请先关闭字形提取，返回编辑作品"
                  : noPendingInk
                    ? "当前没有待书写内容"
                    : "";
  const canRun = !runReason && !busy && !machineBusy && !registrationLocked && !paperWizard;
  const needsPaperCalibration =
    !!connected && !running && !automaticOrigin && !machineOriginReady;
  const calibrationActive =
    calibrationOpen || registrationLocked || (!!paperWizard && paperStage === 3);
  function openCalibrationConsole() {
    setRightOpen(true);
    setRightTab("machine");
    setCalibrationOpen(true);
    ensureShowCalibrationPointsRef.current();
  }
  function fitDocumentIfExceeds(raw: Document): { doc: Document; fitted: boolean } {
    const box = boundsOf(raw);
    if (!box) return { doc: raw, fitted: false };
    if (
      box.width <= template.width_mm + 0.001 &&
      box.height <= template.height_mm + 0.001
    ) {
      return { doc: raw, fitted: false };
    }
    const area = writableArea(template.width_mm, template.height_mm, 0);
    if (!area) return { doc: raw, fitted: false };
    const ratio =
      Math.min(area.width / (box.width || 1), area.height / (box.height || 1)) *
      0.99;
    const ids = raw.strokes.map((_, i) => i);
    let fittedDoc = resizePaths(raw, ids, box.width * ratio, box.height * ratio);
    const bbox = boundsOf(fittedDoc);
    if (bbox) {
      fittedDoc = movePaths(
        fittedDoc,
        ids,
        area.x + Math.max(0, (area.width - bbox.width) / 2) - bbox.x,
        area.y + Math.max(0, (area.height - bbox.height) / 2) - bbox.y,
      );
    }
    return { doc: fittedDoc, fitted: true };
  }
  function fitToPage() {
    if (
      !document ||
      !preparedDoc?.strokes.some((s) => s.length > 1) ||
      machineBusy ||
      busy ||
      inkFontOpen
    )
      return;
    if (!fitArea) {
      notify("画布与当前可达范围没有交集，请重新校准定位点及笔尖", true);
      return;
    }
    const factor =
      fitArea.width /
      (bounds.width || 1);
    const factorY =
      fitArea.height /
      (bounds.height || 1);
    const ratio = Math.min(factor, factorY) * 0.99;
    const ids = preparedDoc.strokes.map((_, i) => i);
    let fitted = resizePaths(
      preparedDoc,
      ids,
      bounds.width * ratio,
      bounds.height * ratio,
    );
    const bbox = boundsOf(fitted)!;
    fitted = movePaths(
      fitted,
      ids,
      fitArea.x - bbox.x,
      fitArea.y - bbox.y,
    );
    editor.commitAll(fitted);
    notify("已按墨迹范围适配画布域，保留 1% 余量");
  }
  async function optimizeRoute() {
    if (editingBlocked()) return;
    route.recompute();
  }
  function job(snapshot: Pick<RouteSnapshot, "document">) {
    return {
      document: snapshot.document,
      feed,
      travel_feed: travelFeed,
      z_feed: zFeed,
      z_down: zDown,
    };
  }

  const comparisonKey = JSON.stringify({ source, options });
  const focusedLegacy = legacyFonts.find((f) => f.path === legacyFocus);
  const legacyPreview = useMemo(() => {
    if (!focusedLegacy?.preview_strokes.length) return null;
    let minx = Infinity,
      miny = Infinity,
      maxx = -Infinity,
      maxy = -Infinity;
    for (const s of focusedLegacy.preview_strokes)
      for (const p of s) {
        minx = Math.min(minx, p.x);
        miny = Math.min(miny, p.y);
        maxx = Math.max(maxx, p.x);
        maxy = Math.max(maxy, p.y);
      }
    return {
      name: focusedLegacy.display,
      width_mm: Math.max(1, maxx - minx) + 6,
      height_mm: Math.max(1, maxy - miny) + 6,
      strokes: focusedLegacy.preview_strokes.map((s) =>
        s.map((p) => ({ x: p.x - minx + 3, y: p.y - miny + 3 })),
      ),
    };
  }, [focusedLegacy]);
  comparisonCurrentKey.current = comparisonKey;
  useEffect(() => {
    comparisonRequest.current++;
    setComparisonVariants([]);
    setComparisonError("");
    setComparing(false);
  }, [comparisonKey]);
  useEffect(() => {
    mounted.current = true;
    if (!desktop) return;
    let polling = false;
    call<{ name: string; path: string }[]>("list_fonts")
      .then((v) => {
        setFonts(v);
        // 只在用户还没选过字体、也没载入过工程时才给默认值；
        // 否则一次启动就会把工程里的字体改掉，还把工程标成“有未保存改动”。
        const preferred = v.find((f) => /msyh/i.test(f.name));
        if (preferred) setFont(current => (current || projectLoaded.current || projectSnapshotRef.current.pages.some(p => p.document.text_settings?.font_path) ? current : preferred.path));
      })
      .catch(() => {});
    call<Template[]>("list_templates")
      .then(setTemplates)
      .catch((e) => notify(String(e), true));
    call<GlyphFont[]>("list_glyph_fonts")
      .then((v) => {
        setGlyphFonts(v);
        if (v[0]) setGlyphFont(current => current || projectLoaded.current ? current : v[0].path);
      })
      .catch((e) => notify(String(e), true));
    call<boolean>("private_gfont_available")
      .then(async (available) => {
        setPrivateGfont(available);
        if (available) setLegacyFonts(await call<LegacyFont[]>("list_legacy_fonts"));
      })
      .catch((e) => notify(String(e), true));
    call<Partial<ImportOptions>>("default_import_options")
      .then((v) => setOptions((o) => projectLoaded.current ? o : {
        ...v,
        ...o,
        // 本机保存过的路径优先；仍是占位值时采用运行时探测到的绝对路径。
        python_path: o.python_path && o.python_path !== "python" ? o.python_path : v.python_path || o.python_path || "python",
        autotrace_path: o.autotrace_path || v.autotrace_path || "",
      }))
      .catch(() => {});
    call<RegistrationProfile[]>("list_registration_profiles").then(v => setRegistrationProfiles(current => [...v, ...current.filter(p => !v.some(q => q.id === p.id))])).catch(e => notify(String(e), true));
    call<string | null>("startup_project_path").then(path => { if (path) void openProjectFile(path); }).catch(e => notify(String(e), true));
    command({ type: "scan" });
    const timer = setInterval(async () => {
      if (polling) return;
      polling = true;
      try {
        const events = await call<Event[]>("poll_device");
        if (!mounted.current) return;
        let scannedPorts: Port[] | null = null;
        let sawConnected = false;
        for (const e of events) {
          switch (e.type) {
            case "origin_mode":
              setAutomaticOrigin(e.automatic !== false && paperAngleRef.current === 0);
              break;
            case "ports":
              scannedPorts = e.ports || [];
              setPorts(scannedPorts);
              setPort((p) => p || scannedPorts?.[0]?.name || "");
              break;
            case "connected":
              sawConnected = true;
              setRegistration(preservedRegistrationRef.current || identityRegistration); setRegistrationLocked(false); setSessionVersion(v => v + 1);
              setMachineOriginReady(false);
              setConfirmedOrigin(null);
              if (paperAngleRef.current !== 0 || projectCalibrationRef.current || currentLayoutRef.current.scale_x !== undefined) { setAutomaticOrigin(false); setProjectNeedsAlignment(true); }
              else setAutomaticOrigin(true);
              connectionAttempt.current = false;
              setConnecting(false);
              setConnectionError(false);
              setConnected(e.port || "");
              notify(`已连接 ${e.port}`);
              break;
            case "disconnected":
              recordInterruptedBatch();
              setConnecting(false);
              connectionAttempt.current = false;
              setRegistration(preservedRegistrationRef.current || identityRegistration); setRegistrationLocked(false); setSessionVersion(v => v + 1);
              submittedStrokes.current = null;
              submittedOrderedIds.current = [];
              setConnected("");
              setRunning(false);
              setPositioning(false);
              setMachineOriginReady(false);
              setConfirmedOrigin(null); setRegistration(preservedRegistrationRef.current || identityRegistration);
              if (projectCalibrationRef.current || currentLayoutRef.current.scale_x !== undefined) { setAutomaticOrigin(false); setProjectNeedsAlignment(true); }
              setStatus({ state: "未连接" });
              break;
            case "status":
              if (e.status) setStatus(e.status);
              break;
            case "progress":
              setProgress({ sent: e.sent || 0, total: e.total || 0 });
              break;
            case "completed":
              if (submittedStrokes.current) {
                const ids = completedStrokeIds(submittedStrokes.current);
                setWrittenIds((current) => new Set([...current, ...ids]));
                const active = submittedBatch.current;
                if (active) {
                  const completed = new Set([...writtenIdsRef.current, ...ids]);
                  const next = batchesOf(active.document).find(b => b.id !== active.id && batchStatus(active.document, b.id, completed) === "待书写");
                  if (next) setSelectedBatch(next.id);
                }
                submittedBatch.current = null;
                submittedStrokes.current = null;
              }
              lockJob(false);
              setRunning(false);
              notify("本批已完成，机器已抬笔停稳；下一批需手动开始，请检查纸面");
              break;
            case "stroke_completed": {
              const ids = submittedOrderedIds.current;
              const index = e.index;
              if (typeof index === "number") setWrittenIds((current) => markCompletedStroke(current, ids, index));
              break;
            }
            case "paused":
              setPaused(!!e.paused);
              break;
            case "stopped":
              recordInterruptedBatch();
              setRegistrationLocked(false);
              setSessionVersion(v => v + 1);
              lockJob(false);
              setRunning(false);
              setPositioning(false);
              setPaused(false);
              // 停止会软复位控制器，机器坐标归零，原点必须重认；但比例、版面与已写标记都还在，
              // 因此只需把笔尖移回定位点1 做单点对位，不必重做两点校准。
              setRightOpen(true); setRightTab("machine");
              notify("已停止并复位控制器；版面与已确认笔画都保留。把笔尖移到定位点1，点「将笔尖设定在定位点1」即可继续，比例沿用本页，不用重做两点校准");
              break;
            case "recovering":
              setRecovering(!!e.active);
              if (e.active) {
                recordInterruptedBatch();
                setMachineOriginReady(false); setConfirmedOrigin(null); setRegistration(identityRegistration);
                if (projectCalibrationRef.current) { setAutomaticOrigin(false); setProjectNeedsAlignment(true); }
                setRegistrationLocked(false); setSessionVersion(v => v + 1);
              }
              break;
            case "job_started":
              lockJob(true);
              setRunning(true);
              break;
            case "positioning":
              setPositioning(!!e.active);
              break;
            case "registration_changed":
              {
                const next = { scale: e.scale || 1, rotation_deg: e.rotation_deg || 0, ...(e.matrix ? { matrix: e.matrix } : {}) };
                setRegistration(sceneRef.current.toPaperMapping(next));
                setProjectCalibration(current => current ? { ...current, registration: next } : current);
              }
              setCalibrationVersion(v => v + 1);
              break;
            case "registration_point_captured":
              if (e.index === 2) setSecondPointVersion(v => v + 1);
              break;
            case "calibration_changed":
              setRegistration(identityRegistration);
              setCalibrationVersion(v => v + 1);
              if (!e.origin) setRegistration(identityRegistration);
              if (e.origin?.length === 2 && e.origin.every(Number.isFinite)) {
                const point = sceneRef.current.inverse({ x: e.origin[0], y: e.origin[1] });
                const origin = [point.x, point.y];
                setProjectNeedsAlignment(false);
                setConfirmedOrigin(origin);
                preservedRegistrationRef.current = null;
                setProjectCalibration(current => current ? { ...current, origin } : current);
                setMachineOriginReady(true);
                notify(
                  `已确认定位点1：软件机器 (${e.origin[0].toFixed(2)}, ${e.origin[1].toFixed(2)}) mm`,
                );
              } else {
                setConfirmedOrigin(null);
                setMachineOriginReady(false);
                setRegistrationLocked(false);
                setSessionVersion(v => v + 1);
              }
              break;
            case "error":
              setRegistrationErrorVersion(v => v + 1);
              if (connectionAttempt.current) { setConnectionError(true); setConnecting(false); connectionAttempt.current = false; }
              notify(e.message || "设备错误", true);
              break;
            case "job_rejected":
              if (!e.running) submittedBatch.current = null;
              lockJob(!!e.running);
              setRunning(!!e.running);
              notify(
                e.reason || "作业未被接受，请检查笔高、坐标与路径范围",
                true,
              );
              break;
            case "log":
              setLogs((l) =>
                e.message?.includes("<Idle|") && l[l.length - 1] === e.message
                  ? l
                  : [...l.slice(-299), e.message || ""],
              );
              break;
          }
        }
        if (
          scannedPorts &&
          autoConnectRef.current &&
          !autoConnectedOnce.current &&
          !connectedRef.current &&
          !connectionAttempt.current &&
          !sawConnected
        ) {
          const preferred = scannedPorts.filter((item) => item.preferred);
          if (preferred.length === 1) {
            autoConnectedOnce.current = true;
            void command({ type: "auto_connect" });
          }
        }
      } catch (e) {
        setError(true);
        setMessage(String(e));
      } finally {
        polling = false;
      }
    }, 180);
    return () => {
      mounted.current = false;
      clearInterval(timer);
    };
  }, []);
  const initialPaperFit = useRef(false);
  useEffect(() => {
    const host = paperHost.current;
    if (!host) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.deltaY === 0) return;
      event.preventDefault();
      setZoom(z => Math.min(8, Math.max(0.3, Math.round((z + (event.deltaY < 0 ? 0.1 : -0.1)) * 100) / 100)));
    };
    host.addEventListener("wheel", wheel, { passive: false });
    return () => host.removeEventListener("wheel", wheel);
  }, []);
  function fitPaper() {
    const el = paperHost.current;
    const scroll = el?.querySelector<HTMLElement>(".paper-scroll");
    if (!scroll || scroll.clientWidth <= 0 || scroll.clientHeight <= 0) return;
    const padding = window.getComputedStyle(scroll);
    const width = scroll.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight);
    const height = scroll.clientHeight - parseFloat(padding.paddingTop) - parseFloat(padding.paddingBottom);
    if (width <= 0 || height <= 0) return;
    const size = rotatedViewSize(template.width_mm, template.height_mm, displayRotation);
    setPaperFit(Math.min((width - 24) / size.width, (height - 24) / size.height));
    setZoom(1);
    requestAnimationFrame(() => {
      scroll.scrollLeft = (scroll.scrollWidth - scroll.clientWidth) / 2;
      scroll.scrollTop = (scroll.scrollHeight - scroll.clientHeight) / 2;
    });
  }
  // 视图类快捷键：Ctrl+0 适应画布，Ctrl+= / Ctrl+- 缩放，? 打开使用说明。
  const fitPaperShortcut = useRef(fitPaper);
  fitPaperShortcut.current = fitPaper;
  useEffect(() => {
    const shortcuts = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest("input,textarea,select,[contenteditable=true]")) return;
      if (event.key === "?" || event.key === "？" || (event.key === "/" && event.shiftKey)) {
        if (target.closest("[role=dialog]")) return;
        event.preventDefault();
        setModal("help");
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (event.key === "0") { event.preventDefault(); fitPaperShortcut.current(); }
      else if (event.key === "=" || event.key === "+") { event.preventDefault(); setZoom(z => Math.min(8, Math.round((z + 0.1) * 100) / 100)); }
      else if (event.key === "-") { event.preventDefault(); setZoom(z => Math.max(0.3, Math.round((z - 0.1) * 100) / 100)); }
    };
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, []);
  useEffect(() => {
    const el = paperHost.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (!initialPaperFit.current && el.clientWidth > 104 && el.clientHeight > 62) {
        initialPaperFit.current = true; fitPaper();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  async function chooseFont() {
    if (editingBlocked()) return;
    await work("选择字体", async () => {
      const path = await open({
        multiple: false,
        filters: [{ name: "常规字体", extensions: ["ttf", "otf", "ttc"] }],
      });
      if (typeof path === "string" && !editingBlocked()) {
        setFont(path);
        notify(`已选择 ${fileName(path)}，生成预览后可书写`);
      }
    });
  }
  // 未导入纸张背景时，按版面边距与行距均分出等距横线，先排版、后导入背景再重排。
  function textVirtualGuides() {
    return virtualTextGuides(template, lineGap);
  }
  function hasRealGuides() {
    return !!(background?.processed && background.guide_lines?.length);
  }
  async function composeText(rule: FontRule | undefined, selection: [number, number] | null, seed = crypto.getRandomValues(new Uint32Array(1))[0], sample?: { font_mode: typeof fontMode; path: string; selections: FontSelection[]; text: string }) {
    const source = sample || { font_mode: fontMode, path: fontMode === "glyph" ? glyphFont : font, selections: legacySelection, text };
    if (!source.text.trim()) throw new Error("请输入文字内容后预览");
    if (source.font_mode === "legacy" ? !source.selections.length : !source.path) throw new Error("请先选择字体");
        if (textPlacement === "free" && template.font_size_mm + effectiveLineGap < template.font_size_mm) throw new Error("行高小于字号，请减少行数或字号");
        const guides = textPlacement === "lines" && hasRealGuides() ? background!.guide_lines! : textVirtualGuides();
        const composed = await call<TextDocument>("lined_text_document", {
          jitter: { seed }, rules: rule ? { rule, selection } : null, paragraph, ...source,
          size_mm: template.font_size_mm, spacing_mm: template.letter_spacing_mm, space_mm: template.space_mm ?? null,
          guide_lines: guides, start_line: textPlacement === "lines" ? lineStart : 0, baseline_offset_mm: textPlacement === "lines" ? lineOffset : 0,
          auto_baseline: autoBaseline, stroke_variation: strokeVariation, stroke_tip: strokeTip,
          legacy_baseline: legacyBaseline, legacy_percent: legacyPercent, legacy_seed: legacySeed,
          centerline, options, width_mm: template.width_mm, height_mm: template.height_mm,
        });
    return { document: composed.document, guides, groups: composed.groups };
  }
  /** 定位或背景更新后，按当前参数与规则把本页文字重新匹配到真实横线。 */
  async function rematchTextToBackground() {
    if (!text.trim() || textPlacement !== "lines" || !hasRealGuides()) return;
    if (editingBlocked() || busy) return;
    const ok = await ask("已按当前字号、字距、空格宽度和字体规则重新生成本页文字，贴合新识别的横线；本页现有笔迹会被替换。是否继续？", { title: "按定位后的横线重新匹配文字", kind: "warning" });
    if (!ok) return;
    await generateText();
  }
  async function generateText() {
    if (editingBlocked()) return;
    await work("生成文字路径", async () => {
      if (fontMode === "legacy" && !privateGfont)
        throw new Error("此版本不支持原版 gfont 字体，请选择普通字体或OpenInk 字库；已有画布笔迹仍可使用");
      if (fontMode === "regular" && !font)
        throw new Error("请先选择 TTF / OTF 字体");
      if (fontMode === "glyph" && !glyphFont)
        throw new Error("请先从 PDF / 图片提取字形，或选择已有本地字库");
      if (!text.trim()) throw new Error("请输入文字内容");
      const jitter = { x_mm: 0, y_mm: 0, rotation_deg: 0, scale_x_percent: 0, scale_y_percent: 0, scale_percent: 0, seed: crypto.getRandomValues(new Uint32Array(1))[0] };
      const rule = fontRules.rules.find(r => r.id === fontRules.selected);
      const selection = ruleScope === "selection" ? textSelection?.range : null;
      if (rule && ruleScope === "selection" && (!selection || textSelection?.text !== text)) throw new Error("文字选区已失效，请重新框选输入文字；未插入文字");
      if (rule || customTextLayout) {
        const { document: d, groups } = await composeText(rule, selection || null);
        setDocument(d, fontMode, textPlacement === "lines" || customTextLayout, groups);  setScale(1);
        if (fontMode === "legacy") setAllowReverse(false);
        notify(rule ? `已应用规则“${rule.name}” · 随机结果已冻结` : `已按段落设置生成文字 · ${d.strokes.length} 条路径`); return;
      }
      if (textPlacement === "lines") {
        if (fontMode === "legacy" && !legacySelection.length) throw new Error("请先选择原版 gfont 字体");
        const real = hasRealGuides();
        const composed = await call<TextDocument>("lined_text_document", {
          jitter, paragraph, font_mode: fontMode, path: fontMode === "glyph" ? glyphFont : font, selections: legacySelection, text,
          size_mm: template.font_size_mm, spacing_mm: template.letter_spacing_mm, space_mm: template.space_mm ?? null,
          guide_lines: real ? background!.guide_lines! : textVirtualGuides(), start_line: lineStart, baseline_offset_mm: lineOffset, auto_baseline: autoBaseline, stroke_variation: strokeVariation, stroke_tip: strokeTip,
          legacy_baseline: legacyBaseline, legacy_percent: legacyPercent, legacy_seed: legacySeed,
          centerline, options, width_mm: template.width_mm, height_mm: template.height_mm,
        });
        setDocument(composed.document, fontMode, true, composed.groups);  setScale(1);
        notify(real ? `已沿背景横线生成文字 · ${composed.document.strokes.length} 条路径` : `已按版面均分行距预排文字 · ${composed.document.strokes.length} 条路径；导入纸张背景后再生成一次即可贴合真实横线`);
        return;
      }
      if (fontMode === "legacy") {
        setDocument(null);
        setLegacyMissing([]);
        setLegacyChoices([]);
        if (!legacySelection.length) throw new Error("请先选择原版 gfont 字体");
        const result = await call<LegacyComposition>("legacy_font_document", {
          selections: legacySelection,
          text,
          options: {
            size_mm: template.font_size_mm,
            spacing_ratio: template.letter_spacing_mm / template.font_size_mm,
            line_spacing_ratio:
              (template.height_mm - 2 * template.margin_mm) /
              template.lines /
              template.font_size_mm,
            baseline: legacyBaseline,
            font_size_percent: legacyPercent,
            page_width_mm: template.width_mm - 2 * template.margin_mm,
            seed: legacySeed,
            jitter,
          },
        });
        setLegacyMissing(result.missing);
        setLegacyChoices(result.choices);
        if (result.missing.length)
          throw new Error(
            `原版字库缺字：${result.missing.join(" ")}；未把缺字作业作为完整预览使用`,
          );
        setDocument(result.document, "legacy");
        setAllowReverse(false);

        setScale(1);
        notify(
          `已按原版笔顺生成 · ${result.document.strokes.length} 条路径 · 选字方案已冻结`,
        );
        return;
      }
      const request = {
        path: fontMode === "glyph" ? glyphFont : font,
        text,
        size_mm: template.font_size_mm,
        spacing_mm: template.letter_spacing_mm,
        space_mm: template.space_mm ?? null,
        jitter,
        rows: template.lines,
        width_mm: template.width_mm - 2 * template.margin_mm,
        height_mm: template.height_mm - 2 * template.margin_mm,
        centerline,
        options,
      };
      let d: Document, groups: number[] | undefined;
      if (fontMode === "glyph") {
        const result = await call<TextDocument>("glyph_font_document", { ...request, stroke_variation: strokeVariation, stroke_tip: strokeTip });
        d = result.document; groups = result.groups;
      } else {
        d = await call<Document>("font_document", request);
      }
      setDocument(d, fontMode, false, groups);

      setScale(1);
      notify(`已生成文字路径 · ${d.strokes.length} 条路径`);
    });
  }
  async function compareCurrentPdf() {
    if (!source || !/\.pdf$/i.test(source)) {
      setComparisonError("请先在导入区选择 PDF，再生成当前页面的拟合走线对照");
      return;
    }
    const ticket = ++comparisonRequest.current,
      key = comparisonKey;
    setComparing(true);
    setComparisonError("");
    setComparisonVariants([]);
    try {
      const variants = await call<ComparisonVariant[]>("import_comparison", {
        path: source,
        options,
      });
      if (
        ticket === comparisonRequest.current &&
        key === comparisonCurrentKey.current
      )
        setComparisonVariants(variants);
    } catch (e) {
      if (
        ticket === comparisonRequest.current &&
        key === comparisonCurrentKey.current
      )
        setComparisonError(String(e));
    } finally {
      if (
        ticket === comparisonRequest.current &&
        key === comparisonCurrentKey.current
      )
        setComparing(false);
    }
  }
  function openLegacyFonts() {
    setDraftLegacySelection(legacySelection.map((s) => ({ ...s })));
    setLegacyFocus(legacySelection[0]?.path || legacyFonts[0]?.path || "");
    setModal("legacy");
  }
  async function importLegacyFonts() {
    if (editingBlocked()) return;
    await work("导入原版字体", async () => {
      const paths = await open({
        multiple: true,
        filters: [{ name: "原版字体", extensions: ["gfont"] }],
      });
      if (!paths) return;
      const imported = await call<LegacyFont[]>("import_legacy_fonts", {
        paths: Array.isArray(paths) ? paths : [paths],
      });
      setLegacyFonts(await call<LegacyFont[]>("list_legacy_fonts"));
      if (imported[0]) setLegacyFocus(imported[0].path);
      setDraftLegacySelection((v) => [
        ...v,
        ...imported
          .filter((f) => !v.some((s) => s.path === f.path))
          .map((f) => ({ path: f.path, weight: 1 })),
      ]);
      notify(`已导入 ${imported.length} 个原版 gfont 字体`);
    });
  }
  async function deleteLegacyFont(font: LegacyFont) {
    if (editingBlocked()) return;
    if (!await ask(`从字体库删除“${font.display || fileName(font.path)}”？\n将同时取消当前对此字体的选择；已有画布笔迹保留。原始导入文件不受影响，需要时可重新导入。`, { title: "删除 gfont 字体", kind: "warning" })) return;
    if (editingBlocked()) return;
    await work("删除原版字体", async () => {
      await call("delete_legacy_font", { path: font.path });
      setLegacyFonts(v => v.filter(f => f.path !== font.path));
      setLegacySelection(v => v.filter(f => f.path !== font.path));
      setDraftLegacySelection(v => v.filter(f => f.path !== font.path));
      setLegacyFocus(v => v === font.path ? "" : v);
      setLegacyMissing([]); setLegacyChoices([]);
      notify("已从字体库删除，可重新导入；引用此字体的旧工程需重新选择字体");
    });
  }
  async function convert(path = source, page = options.page) {
    if (editingBlocked()) return;
    await work("转换文档路径", async () => {
      if (!path) throw new Error("请先选择文件");
      setDocument(null);

      const d = await call<Document>("import_document", {
        path,
        options: { ...options, page },
      });
      const named = /\.pdf$/i.test(path)
        ? {
            ...d,
            name: `${d.name} · 第 ${page} 页 · 阈值 ${options.threshold}${options.conservative ? " · 保守拟合" : ""}`,
          }
        : d;
      const { doc: readyDoc, fitted } = fitDocumentIfExceeds(named);
      setDocument(readyDoc, "file", fitted);
      setAllowReverse(!preparedDoc?.materials?.some((m) => m.kind === "legacy"));
      setScale(1);
      notify(
        `已转换 ${fileName(path)} · ${d.strokes.length} 条路径${fitted ? "（已自动适配画布）" : ""}`,
      );
    });
  }
  const [clipboardFiles, setClipboardFiles] = useState<ClipboardFile[]>([]);
  const choosingFile = useRef(false);
  const [readingClipboard, setReadingClipboard] = useState(false);
  async function useImportFile(path: string) {
    if (editingBlocked() || busy) return;
    if (/\.(inkproj|kjoy)$/i.test(path)) { await openProjectFile(path); return; }
    setSource(path);
    setTab("file");
    setOptions((o) => ({ ...o, page: 1 }));
    setPageCount(null);
    if (/\.pdf$/i.test(path)) {
      call<number>("pdf_page_count", { path, python_path: options.python_path })
        .then(setPageCount).catch((e) => notify(String(e), true));
    }
    await convert(path, 1);
  }
  async function chooseFile() {
    if (editingBlocked() || busy || choosingFile.current) return;
    choosingFile.current = true;
    setLeftOpen(true); setLeftTab("materials"); setTab("file");
    setClipboardFiles([]);
    try { await browseFile(); }
    finally { choosingFile.current = false; }
  }
  async function readClipboard() {
    if (editingBlocked() || busy || choosingFile.current) return;
    setLeftOpen(true); setLeftTab("materials"); setTab("file");
    choosingFile.current = true;
    setReadingClipboard(true);
    setClipboardFiles([]);
    try {
      let files: ClipboardFile[] = [];
      try { files = await call<ClipboardFile[]>("clipboard_files") || []; }
      catch (e) { notify(String(e), true); return; }
      if (editingBlocked()) return;
      if (files.length) setClipboardFiles(files);
      else notify("剪贴板中没有可导入的图片或文件");
    } finally { choosingFile.current = false; setReadingClipboard(false); }
  }
  async function browseFile() {
    if (editingBlocked()) return;
    if (busy) return;
    try {
      const path = await open({
        multiple: false,
        filters: [
          {
            name: "图形与文档",
            extensions: ["inkproj", "kjoy", "svg", "pdf", "png", "jpg", "jpeg", "json"],
          },
        ],
      });
      if (typeof path !== "string" || editingBlocked()) return;
      await useImportFile(path);
    } catch (e) {
      notify(
        desktop ? String(e) : "浏览器仅展示界面；请使用桌面应用打开本地文件",
        true,
      );
    }
  }
  function importBackground(kind: "pdf" | "image" = "pdf", newPage = false) {
    if (editingBlocked() || busy) return;
    if (kind === "pdf") { void importPdfBackground(newPage); return; }
    paperPreviousSetup.current = registrationSetup ? structuredClone(registrationSetup) : null;
    setPaperDraftSize({ width_mm: template.width_mm, height_mm: template.height_mm });
    setPaperWizard({ kind, newPage }); setPaperPreview(null); setPaperCalibrated(false); setPaperCalibrationStarted(false);
    setLeftOpen(true); setLeftTab("board");
  }
  async function importPdfBackground(newPage: boolean) {
    if (choosingFile.current || editingBlocked() || busy) return;
    choosingFile.current = true;
    try {
      const path = await open({ multiple: false, filters: [{ name: "PDF 背景", extensions: ["pdf"] }] });
      if (typeof path !== "string" || editingBlocked()) return;
      await work("导入 PDF 全部页面", async () => {
        const first = await call<BackgroundPage>("pdf_background_page", { path, page: 1 });
        if (editingBlocked()) return;
        const count = first.page_count;
        if (!Number.isInteger(count) || count < 1 || canvasPageCount + count - (newPage ? 0 : 1) > 200) throw new Error("PDF 导入后页面总数不能超过 200 页");
        const imported = [first];
        for (let page = 2; page <= count; page++) imported.push(await call<BackgroundPage>("pdf_background_page", { path, page }));
        if (editingBlocked()) return;
        const pages = snapshotLayoutPages();
        const nextLayouts = [...layouts];
        const groups = new Map<string, Layout>();
        let firstIndex = newPage ? pages.length : canvasPage;
        imported.forEach((bg, index) => {
          const width = bg.width_mm!, height = bg.height_mm!;
          if (![width, height].every(v => Number.isFinite(v) && v > 0 && v <= 1000)) throw new Error("PDF 未返回有效页面尺寸");
          const key = `${width}:${height}`;
          let layout = groups.get(key);
          if (!layout) {
            layout = { ...template, id: crypto.randomUUID(), name: "自定义版面", source: "pdf", width_mm: width, height_mm: height, margin_mm: Math.min(template.margin_mm, width / 4, height / 4) };
            groups.set(key, layout); nextLayouts.push(layout);
          }
          const at = index === 0 ? firstIndex : pages.length;
          const existing = index === 0 && !newPage ? pages[at].document : emptyPage(width, height);
          const updated = applyLayoutToPages([{ document: existing, background: null }], layout, [0])[0];
          pages[at] = { ...updated, background: { ...bg, data_url: index === 0 ? bg.data_url : "", path, page: index + 1, page_count: count, kind: "pdf", width_mm: width, height_mm: height } };
        });
        await invalidatePageCalibration(true);
        installLayoutPages(pages, nextLayouts, firstIndex);
        setBackgroundVisible(true); setLeftOpen(true); setLeftTab("board");
        notify(`已铺好 ${count} 页 PDF 背景 · 使用实际页面尺寸 · 请完成纸面定位`);
      });
    } catch (error) { notify(String(error), true); }
    finally { choosingFile.current = false; }
  }
  function layoutTemplate(layout: Layout): Template {
    const { source: _source, derivation: _derivation, scale_x: _sx, scale_y: _sy, ...value } = layout;
    return value;
  }
  function snapshotLayoutPages(): Project["pages"] {
    const current = { ...(preparedDoc || emptyPage(currentLayout.width_mm, currentLayout.height_mm)), width_mm: currentLayout.width_mm, height_mm: currentLayout.height_mm, text_settings: { ...captureTextSettings(), font_size_mm: currentLayout.font_size_mm, letter_spacing_mm: currentLayout.letter_spacing_mm, ...(currentLayout.space_mm !== undefined ? { space_mm: currentLayout.space_mm } : {}) } };
    return projectPages(current, canvasPage, pageDocuments.current, backgroundPages, currentLayout.width_mm, currentLayout.height_mm).map((page, i) => ({ ...page, document: { ...cleanBatchData(page.document), writtenStrokeIds: (page.document.strokeIds || []).filter(id => writtenIds.has(id)), reviewBatchIds: batchesOf(page.document).filter(b => batchReview.has(`${i}:${b.id}`)).map(b => b.id) }, layout_id: pageLayoutIds[i] || currentLayout.id }));
  }
  function installLayoutPages(pages: Project["pages"], definitions: Layout[], index = canvasPage) {
    setBatchReview(new Set(pages.flatMap((p, i) => (p.document.reviewBatchIds || []).map(id => `${i}:${id}`))));
    const used = definitions.filter(l => pages.some(p => p.layout_id === l.id));
    pageDocuments.current = new Map(pages.map((p, i) => [i, p.document]));
    setBackgroundPages(pages.map(p => p.background || blankBackground()));
    setPageLayoutIds(pages.map(p => p.layout_id!)); setLayouts(used);
    const layout = used.find(l => l.id === pages[index].layout_id)!;
    activatePage(pages[index].document, index, layout);
  }
  async function changeLayout(next: Layout, selected: number[]) {
    if (editingBlocked() || paperWizard || busy || layoutChanging.current || !selected.length) return false;
    next = { ...next, scale_x: next.scale_x ?? currentLayout.scale_x, scale_y: next.scale_y ?? currentLayout.scale_y };
    layoutChanging.current = true;
    setBusy("更新版面");
    try {
      const pages = snapshotLayoutPages();
      const updated = applyLayoutToPages(pages, next, selected);
      const activeChanged = updated[canvasPage].layout_id !== pages[canvasPage].layout_id || next.id === currentLayout.id && (next.width_mm !== currentLayout.width_mm || next.height_mm !== currentLayout.height_mm);
      const resized = activeChanged ? resizePositioning(registrationSetup || { points: [[currentLayout.width_mm, 0], [15, currentLayout.height_mm - 15]], show_points: true, selected_profile: "" }, currentLayout, next) : null;
      if (activeChanged) await invalidatePageCalibration(true);
      if (editingBlocked()) return false;
      installLayoutPages(updated, [...layouts.filter(l => l.id !== next.id), next]);
      if (resized) {
        setRestoreSetup(previous => ({ version: (previous?.version || 0) + 1, value: resized }));
        setRegistrationSetup(resized); setRegistrationPointEdit(null);
      }
      return true;
    } catch (error) { notify(String(error), true); return false; }
    finally { layoutChanging.current = false; setBusy(""); }
  }
  async function syncPageScale(layout: Layout) {
    if (viewRotation !== 0 && (layout.width_mm !== template.width_mm || layout.height_mm !== template.height_mm)) {
      await invalidatePageCalibration(true);
      return;
    }
    const sx = layout.scale_x ?? 1, sy = layout.scale_y ?? 1;
    const next = scaledRegistration(sx, sy, confirmedOrigin ? registration.rotation_deg : 0);
    if (confirmedOrigin) {
      if (!await command({ type: "set_registration_scale", scales: [sx, sy], mapping: registrationMatrix(scene.toMachineMapping(next)) })) throw new Error("未能应用页面比例，已保留当前页面与设置");
    }
    setRegistration(next);
    if (!confirmedOrigin && layout.scale_x !== undefined) { setAutomaticOrigin(false); setProjectNeedsAlignment(true); }
  }
  async function applyPageScale(scales: [number, number], selected: number[]) {
    if (machineBusy || busy || registrationLocked || paperWizard || !selected.length) return false;
    setBusy("应用书写比例");
    try {
      const updated = applyScaleToPages(snapshotLayoutPages(), layouts, scales, selected);
      if (selected.includes(canvasPage)) await syncPageScale({ ...currentLayout, scale_x: scales[0], scale_y: scales[1] });
      setLayouts(updated.layouts); setPageLayoutIds(updated.pages.map(p => p.layout_id!));
      return true;
    } catch (error) { notify(String(error), true); return false; }
    finally { setBusy(""); }
  }
  async function completeCalibration() {
    const scales = registrationScales(registration);
    const updated = applyScaleToPages(snapshotLayoutPages(), layouts, scales, [canvasPage]);
    setBusy("保存校准比例");
    try {
      await syncPageScale({ ...currentLayout, scale_x: scales[0], scale_y: scales[1] });
      if (!paperWizard) { setLayouts(updated.layouts); setPageLayoutIds(updated.pages.map(p => p.layout_id!)); }
      if (registrationSetup) setProjectCalibration({ ...registrationSetup, origin: confirmedOrigin, registration: scaledRegistration(...scales), profiles: [] });
      if (paperWizard) setPaperCalibrated(true);
      setCalibrationOpen(false);
      const [a, b, c, d] = registrationMatrix(registration);
      notify(Math.abs(a * b + c * d) > scales[0] * scales[1] * 1e-6 ? "已保存横纵比例与本次旋转；三点结果含斜切，请核对纸面贴合效果" : "已保存当前页比例；本次旋转仅在当前连接中有效");
      requestAnimationFrame(fitPaper);
      if (!paperWizard) void rematchTextToBackground();
    } catch (error) { notify(String(error), true); }
    finally { setBusy(""); }
  }
  async function invalidatePageCalibration(needsAlignment: boolean) {
    if (!await command({ type: "forget_calibration" })) throw new Error("设备状态变更，未切换页面，请停稳后重试");
    preservedRegistrationRef.current = null;
    setConfirmedOrigin(null); setRegistration(identityRegistration);
    setMachineOriginReady(false); setProjectCalibration(null);
    setRegistrationLocked(false); setSessionVersion(v => v + 1); setProjectNeedsAlignment(needsAlignment);
    setAutomaticOrigin(!needsAlignment && paperAngleRef.current === 0);
  }
  async function changePaperAngle(angle: number) {
    if (!Number.isFinite(angle) || machineBusy || busy || registrationLocked || paperWizard) return;
    const next = (angle % 360 + 360) % 360;
    if (next === (viewRotation % 360 + 360) % 360) return;
    await work("更新纸张方向", async () => {
      await invalidatePageCalibration(true);
      setViewRotation(next);
      notify("纸张方向已更新，请对准第一点后重新校准");
    });
  }
  function activatePage(next: Document, index: number, layout = layouts.find(l => l.id === pageLayoutIds[index]) || currentLayout) {
    setSelectedBatch(batchesOf(next).find(b => batchStatus(next, b.id, writtenIds) === "待书写")?.id || batchesOf(next)[0].id);
    setCanvasPage(index); setSourceDocument(next); setEditedDocument(next);
    setTemplate(layoutTemplate(layout)); setSelectedTemplateId("");
    setScale(1);  setRouteInspection(null); restoreTextSettings(next);
  }
  async function switchCanvasPage(index: number) {
    if (editingBlocked() || busy || index === canvasPage || index < 0 || index >= canvasPageCount) return;
    await work("切换画板页面", async () => {
      let target = backgroundPages[index] || blankBackground();
      const next = pageDocuments.current.get(index) || emptyPage(template.width_mm, template.height_mm);
      if (!target.data_url && target.path) {
        const rendered = target.kind === "image" ? await call<BackgroundPage>("paper_background", { path: target.path, page: 1, width_mm: next.width_mm, height_mm: next.height_mm, process: false, remove_shadow: false, corners: null, python_path: options.python_path }) : await call<BackgroundPage>("pdf_background_page", { path: target.path, page: target.page });
        target = { ...target, data_url: rendered.data_url };
      }
      if (editingBlocked()) return;
      await syncPageScale(layouts.find(l => l.id === pageLayoutIds[index]) || currentLayout);
      if (preparedDoc) pageDocuments.current.set(canvasPage, { ...preparedDoc, text_settings: captureTextSettings() });
      setBackgroundPages(pages => Array.from({ length: canvasPageCount }, (_, i) => i === index ? target : pages[i] || blankBackground()));
      activatePage(next, index);
    });
  }
  async function addPage(addition: PageAddition) {
    if (editingBlocked() || busy || canvasPageCount >= 200) return;
    if (addition.kind === "pdf" || addition.kind === "image") { importBackground(addition.kind, true); return; }
    await work("添加页面", async () => {
      const current = { ...(preparedDoc || emptyPage(template.width_mm, template.height_mm)), text_settings: captureTextSettings() };
      const copied = addition.kind === "copy" ? (addition.index === canvasPage ? current : pageDocuments.current.get(addition.index)) : null;
      if (addition.kind === "copy" && !copied) throw new Error("源页面不存在");
      const next = copied ? structuredClone(copied) : emptyPage(addition.kind === "blank" ? addition.width : template.width_mm, addition.kind === "blank" ? addition.height : template.height_mm);
      if (copied) Object.assign(next, copyBatchPage(next));
      const bg = addition.kind === "copy" ? structuredClone(backgroundPages[addition.index] || blankBackground()) : blankBackground();
      const sourceLayout = addition.kind === "copy" ? layouts.find(l => l.id === pageLayoutIds[addition.index])! : currentLayout;
      const layout: Layout = next.width_mm === sourceLayout.width_mm && next.height_mm === sourceLayout.height_mm ? sourceLayout : { ...sourceLayout, id: crypto.randomUUID(), name: "自定义版面", source: "manual", width_mm: next.width_mm, height_mm: next.height_mm, margin_mm: Math.min(sourceLayout.margin_mm, next.width_mm / 4, next.height_mm / 4), derivation: undefined };
      await syncPageScale(layout);
      setLayouts(existing => existing.some(l => l.id === layout.id) ? existing : [...existing, layout]);
      setPageLayoutIds(ids => [...ids, layout.id]);
      pageDocuments.current.set(canvasPage, current);
      pageDocuments.current.set(canvasPageCount, next);
      setBackgroundPages(pages => [...Array.from({ length: canvasPageCount }, (_, i) => pages[i] || blankBackground()), bg]);
      activatePage(next, canvasPageCount, layout);
      notify(addition.kind === "copy" ? "已复制页面及背景横线，无需重复处理；换纸后请重新对准" : "已添加空白页面");
    });
  }
  async function beginPaperCalibration() {
    if (machineBusy || busy || !paperPreview) return false;
    const pending = paperWizardRef.current;
    if (!await command({ type: "forget_calibration" })) return false;
    setPaperCalibrationStarted(true);
    setPaperCalibrated(false); setConfirmedOrigin(null); setRegistration(identityRegistration); setAutomaticOrigin(false);
    setSessionVersion(v => v + 1); setRightOpen(true); setRightTab("machine"); setCalibrationOpen(true);
    return !!pending && paperWizardRef.current === pending;
  }
  function applyPaperBackground(value: BackgroundPage) {
    if (!paperWizard || registrationLocked || machineBusy || busy) return;
    try {
      // 未完成纸面定位时只写入背景与横线，不建立对位；回到画布可继续排版。
      const aligned = paperCalibrated && connected && !!confirmedOrigin && status.state === "Idle";
      const size = paperDraftSize || template;
      const [scale_x, scale_y] = aligned ? registrationScales(registration) : [undefined, undefined];
      const layout: Layout = { ...template, ...size, ...(aligned ? { scale_x, scale_y } : {}), id: crypto.randomUUID(), name: "自定义版面", source: "image", margin_mm: Math.min(template.margin_mm, size.width_mm / 4, size.height_mm / 4) };
      const pages = snapshotLayoutPages();
      const index = paperWizard.newPage ? pages.length : canvasPage;
      if (paperWizard.newPage) pages.push({ document: emptyPage(layout.width_mm, layout.height_mm), background: null });
      const updated = applyLayoutToPages(pages, layout, [index]);
      updated[index].background = { ...value, width_mm: layout.width_mm, height_mm: layout.height_mm };
      installLayoutPages(updated, [...layouts, layout], index);
      setPaperWizard(null); setPaperDraftSize(null); setPaperPreview(null); setBackgroundVisible(true); setProjectNeedsAlignment(!aligned);
      notify(aligned ? "纸张背景、横线及纸面定位已应用；定位点已同步" : "纸张背景与横线已应用；现在可以继续排版，书写前请在「纸面定位」完成校准");
      if (aligned) void rematchTextToBackground();
    } catch (error) { notify(String(error), true); }
  }
  async function cancelPaperBackground() {
    if (machineBusy || busy) return;
    if (registrationLocked && !await command({ type: "cancel_registration" })) return;
    if (paperCalibrationStarted) await invalidatePageCalibration(!!backgroundPages[canvasPage]?.path);
    if (paperPreviousSetup.current) setRestoreSetup({ version: Date.now(), value: paperPreviousSetup.current });
    setPaperWizard(null); setPaperDraftSize(null); setTemplate(layoutTemplate(currentLayout)); setPaperPreview(null); setPaperCalibrated(false); setRegistrationLocked(false);
  }
  async function sourceCode() {
    await work("生成作业源码", async () => {
      if (!document) throw new Error("请先生成或导入路径");
      if (!automaticOrigin && (!confirmedOrigin || registrationLocked)) throw new Error("请先完成纸面定位，再生成固定原点的作业代码");
      const value = await call<string>("generate_gcode", {
        job: job({ document: scene.document((await currentRoute()).document) }),
        relative: false,
        swap_xy: swapXY,
        origin: automaticOrigin || !confirmedOrigin ? null : Object.values(scene.point({ x: confirmedOrigin[0], y: confirmedOrigin[1] })),
        registration: automaticOrigin ? null : scene.toMachineMapping(registration),
      });
      setCode(value);
      setModal("code");
      notify("已生成 G-code，可审阅与导出");
    });
  }
  async function start() {
    if (jobLockRef.current || !canRun || !document) {
      notify(runReason || "转换进行中，请稍后再开始", true);
      return;
    }
    const request = routeRequest!;
    const frozenJob = { feed, travel_feed: travelFeed, z_feed: zFeed, z_down: zDown };
    submittedBatch.current = { page: canvasPage, id: currentBatch.id, document: preparedDoc! };
    submittedStrokes.current = pendingDoc;
    setActiveJobDocument(preparedDoc);
    setActiveRoute(null);
    const epoch = ++submissionEpoch.current;
    lockJob(true);
    setPaused(false);
    setProgress({ sent: 0, total: 0 });
    try {
      const snapshot = await route.ensure(request);
      if (submissionEpoch.current !== epoch || !jobLockRef.current) return;
      setActiveRoute(snapshot);
      submittedOrderedIds.current = snapshot.stroke_order.map((index) => pendingDoc?.strokeIds?.[index] || "");
      const submitted = await command({ type: "run", job: { ...frozenJob, document: snapshot.document } });
      if (!submitted && submissionEpoch.current === epoch) {
        submittedBatch.current = null;
        lockJob(false);
      }
    } catch (error) {
      if (submissionEpoch.current === epoch) {
        submittedBatch.current = null;
        lockJob(false);
        setActiveRoute(null);
        notify(`走线规划失败，未启动任务：${String(error)}`, true);
      }
    }
  }

  async function exportFile(format: "svg" | "json" | "gcode") {
    await work("导出文件", async () => {
      if (!document) throw new Error("请先生成路径");
      if (format === "gcode" && !automaticOrigin && (!confirmedOrigin || registrationLocked)) throw new Error("请先完成纸面定位，再导出固定原点的作业代码");
      const path = await save({
        defaultPath: `书写任务.${format}`,
        filters: [{ name: format.toUpperCase(), extensions: [format] }],
      });
      if (!path) return;
      if (format === "gcode")
        await call("export_gcode", {
          path,
          swap_xy: swapXY,
          job: job({ document: scene.document((await currentRoute()).document) }),
          origin: automaticOrigin || !confirmedOrigin ? null : Object.values(scene.point({ x: confirmedOrigin[0], y: confirmedOrigin[1] })),
          registration: automaticOrigin ? null : scene.toMachineMapping(registration),
        });
      else
        await call("export_document", { path, format, document: (await currentRoute()).document });
      notify(`已导出 ${fileName(path)}`);
    });
  }
  function buildProjectSnapshot(): Project {
    const setup = registrationSetup || { points: [[template.width_mm, 0], [15, template.height_mm - 15]], show_points: true, selected_profile: "" };
    return {
      pages: snapshotLayoutPages(), layouts,
      current_page: canvasPage, template: layoutTemplate(currentLayout),
      writing: { feed, travel_feed: travelFeed, z_feed: zFeed, z_down: zDown, jog_step: jogStep },
      routing: { optimize: optimizeTrajectory, allow_reverse: allowReverse, allow_gap: allowWritingGap, max_gap: maxWritingGap, deduplicate: deduplicateWriting },
      calibration: { ...setup, ...(projectNeedsAlignment && !setup.point3 && projectCalibration?.point3 ? { point3: projectCalibration.point3 } : {}), origin: projectNeedsAlignment ? setup.points[0] : confirmedOrigin, registration: scaledRegistration(currentLayout.scale_x ?? 1, currentLayout.scale_y ?? 1), profiles: [] },
      conversion: { dpi: options.dpi, threshold: options.threshold, conservative: options.conservative, tolerance_mm: options.tolerance_mm, filter_iterations: options.filter_iterations, error_threshold: options.error_threshold, line_threshold: options.line_threshold, despeckle_level: options.despeckle_level },
      background_visible: backgroundVisible, show_margins: showMargins,
    } satisfies Project;
  }
  const projectSnapshot = useMemo(buildProjectSnapshot, [writtenIds, batchReview, preparedDoc, canvasPage, backgroundPages, template, layouts, pageLayoutIds, feed, travelFeed, zFeed, zDown, jogStep, optimizeTrajectory, allowReverse, allowWritingGap, maxWritingGap, deduplicateWriting, registrationSetup, projectNeedsAlignment, projectCalibration, confirmedOrigin, registration, registrationProfiles, options, backgroundVisible, showMargins, text, fontMode, font, glyphFont, legacySelection, legacyPercent, legacyBaseline, legacySeed, centerline, textJitter, fontRules, textPlacement, lineStart, lineOffset, lineGap, paragraphIndent, indentChars, textAlignment]);
  const projectSnapshotRef = useRef(projectSnapshot);
  projectSnapshotRef.current = projectSnapshot;
  const files = useProjectFiles({ snapshot: projectSnapshot, path: projectPath, onPath: setProjectPath,
    blocked: editingBlocked() || !!busy, desktop,
    closeBlocked: machineBusy || !!busy || registrationLocked || inkFontOpen,
    closeWarning: paperWizard ? "图片背景设置尚未完成，未应用的背景和调整不会保存。选择取消可返回继续设置；保存并继续只保存已应用的工程内容。" : "",
    onSave: async (path, project) => { await call("save_project", { path, project }); },
    onOpen: restoreProject, onNew: resetProject, onMessage: notify });
  async function saveProject() { await files.saveProject(); }
  async function openProjectFile(path?: string) { await files.openProject(path); }
  async function resetProject() {
    const previous = JSON.stringify(preparedDocRef.current);
    if (!await command({ type: "forget_calibration" })) throw new Error("设备状态变更，请停稳后新建工程");
    if (previous !== JSON.stringify(preparedDocRef.current)) throw new Error("工程内容在等待期间发生变化，未新建工程，请重试");
    const empty = emptyPage(initialTemplate.width_mm, initialTemplate.height_mm);
    setViewRotation(0);
    pageDocuments.current = new Map(); setBackgroundPages([]); setCanvasPage(0);
    setSourceDocument(empty); setEditedDocument(empty); setTemplate(initialTemplate); setSelectedTemplateId(initialTemplate.id);
    setLayouts([{ ...initialTemplate, source: "template" }]); setPageLayoutIds([initialTemplate.id]);
    preservedRegistrationRef.current = null; setProjectCalibration(null); setProjectNeedsAlignment(false); setConfirmedOrigin(null);
    setMachineOriginReady(false);
    setRegistration(identityRegistration); setAutomaticOrigin(true); setRegistrationSetup(null);
    setRestoreSetup({ version: Date.now(), value: { points: [[210, 0], [15, 282]], show_points: true, selected_profile: "" } });
    setRegistrationLocked(false); setRegistrationPointEdit(null);
    setCalibrationOpen(false);
    setProjectRevision(v => v + 1); setScale(1); setSource(""); setPageCount(null);
      setClipboardFiles([]);
    setPaperWizard(null); setPaperPreview(null); setPaperCalibrated(false); setPaperCalibrationStarted(false);
    setText(""); setTextPlacement("free"); setLineStart(0); setLineOffset(0.5);
    setSelectedBatch("default"); setBatchReview(new Set()); submittedBatch.current = null;
    setWrittenIds(new Set()); setProgress({ sent: 0, total: 0 });
    setActiveRoute(null); setRouteInspection(null); setRouteComparison(null); setRouteComparisonError("");
    notify("已新建空白工程");
  }
  async function restoreProject(selected: string) {
    const previous = JSON.stringify(preparedDocRef.current);
    setBusy("打开完整工程");
    try {
      const value = await call<Project>("open_project", { path: selected });
      const identified = uniquePageStrokeIds(value.pages.map(p => p.document));
      value.pages = value.pages.map((p, i) => ({ ...p, document: identified[i] }));
      const normalized = normalizeLayouts(value.pages, value.template, value.layouts, value.calibration.registration);
      value.pages = normalized.pages; value.layouts = normalized.layouts;
      value.template = layoutTemplate(normalized.layouts.find(l => l.id === value.pages[value.current_page]?.layout_id)!);
      const background = value.pages[value.current_page].background;
      if (background?.path && !background.data_url) {
        const rendered = background.kind === "image" ? await call<BackgroundPage>("paper_background", { path: background.path, page: 1, width_mm: value.template.width_mm, height_mm: value.template.height_mm, process: false, remove_shadow: false, corners: null, python_path: options.python_path }) : await call<BackgroundPage>("pdf_background_page", { path: background.path, page: background.page });
        background.data_url = rendered.data_url;
      }
      if (editingBlocked()) throw new Error("设备状态变更，未替换当前工程");
      if (previous !== JSON.stringify(preparedDocRef.current)) throw new Error("工程内容在打开期间发生变化，未替换当前工程，请重试");
      if (!await command({ type: "forget_calibration" })) throw new Error("设备状态变更，请停稳后打开工程");
      projectLoaded.current = true;
      setViewRotation(0);
      setLayouts(normalized.layouts); setPageLayoutIds(normalized.pages.map(p => p.layout_id!)); setSelectedTemplateId("");
      pageDocuments.current = new Map(value.pages.map((p, i) => [i, p.document]));
      setTemplate(layoutTemplate(normalized.layouts.find(l => l.id === value.pages[value.current_page].layout_id)!));
      const next = value.pages[value.current_page].document;
      restoreTextSettings(next, true);
      setPaperWizard(null); setPaperPreview(null); setPaperCalibrated(false); setPaperCalibrationStarted(false);
      setSourceDocument(next); setEditedDocument(next); setCanvasPage(value.current_page);
      setBackgroundPages(value.pages.map(p => p.background || { path: "", page: 1, page_count: 1, data_url: "" }));
      setBackgroundVisible(value.background_visible); setShowMargins(value.show_margins);
      setFeed(value.writing.feed); setTravelFeed(value.writing.travel_feed); setZFeed(value.writing.z_feed); setZDown(value.writing.z_down); setJogStep(value.writing.jog_step);
      setOptimizeTrajectory(value.routing.optimize); setAllowReverse(value.routing.allow_reverse); setAllowWritingGap(value.routing.allow_gap); setMaxWritingGap(value.routing.max_gap); setDeduplicateWriting(value.routing.deduplicate);
      setOptions(o => ({ ...o, ...value.conversion, page: 1 })); setCustomFit(false);
      const calibration = value.calibration;
      const savedOrigin = calibration.origin?.length === 2 && calibration.origin.every(Number.isFinite) ? calibration.origin : calibration.points[0];
      const activeLayout = normalized.layouts.find(l => l.id === normalized.pages[value.current_page].layout_id)!;
      const preservedRegistration = scaledRegistration(activeLayout.scale_x ?? 1, activeLayout.scale_y ?? 1);
      const candidate = calibration.origin && Math.hypot(calibration.points[1][0] - calibration.points[0][0], calibration.points[1][1] - calibration.points[0][1]) >= 100 && calibration.points.every(point => point.every((p, i) => p >= 0 && p <= (i ? value.template.height_mm : value.template.width_mm)))
        ? { id: "project-current", name: "工程中的校准方案", width_mm: value.template.width_mm, height_mm: value.template.height_mm, point1: calibration.points[0], point2: calibration.points[1], ...(calibration.point3 ? { point3: calibration.point3 } : {}), ...calibration.registration } : null;
      setRegistrationProfiles(current => [...current.filter(p => !calibration.profiles.some(q => q.id === p.id) && p.id !== "project-current"), ...calibration.profiles.filter(p => !candidate || p.id !== candidate.id), ...(candidate ? [candidate] : [])]);
      setProjectCalibration({ ...calibration, origin: savedOrigin }); setProjectNeedsAlignment(true); setConfirmedOrigin(null); setRegistration(preservedRegistration); setAutomaticOrigin(false);
      preservedRegistrationRef.current = preservedRegistration;
      setMachineOriginReady(false);
      setRegistrationLocked(false); setRegistrationPointEdit(null);
      setRestoreSetup({ version: Date.now(), value: { points: calibration.points, show_points: calibration.show_points, selected_profile: candidate ? candidate.id : calibration.selected_profile } });
      setProjectRevision(v => v + 1); setProjectPath(selected);
      setScale(1); setSource(""); setPageCount(null);   setClipboardFiles([]);
      setWrittenIds(new Set(value.pages.flatMap(p => p.document.writtenStrokeIds || [])));
      setBatchReview(new Set(value.pages.flatMap((p, i) => (p.document.reviewBatchIds || []).map(id => `${i}:${id}`))));
      setSelectedBatch(batchesOf(next)[0].id); submittedBatch.current = null;
      setProgress({ sent: 0, total: 0 }); setActiveRoute(null); setRouteInspection(null); setRouteComparison(null); setRouteComparisonError("");
      setCalibrationOpen(false);
      setRightOpen(true); setRightTab("machine");
      notify(`已打开工程 ${fileName(selected)}；请用两点校准当前旋转，缩放比例沿用保存值`);
    } finally { setBusy(""); }
  }
  async function saveTemplate() {
    if (editingBlocked()) return;
    await work("保存模板", async () => {
      const value = { ...template, id: `custom-${Date.now()}` };
      await call("save_template", { template: value });
      setTemplates(await call<Template[]>("list_templates"));
      setSelectedTemplateId(value.id);
      notify("模板已保存到本机模板库");
    });
  }
  async function importTemplate() {
    if (editingBlocked()) return;
    await work("导入模板", async () => {
      const path = await open({
        multiple: false,
        filters: [{ name: "版面模板 JSON", extensions: ["json"] }],
      });
      if (typeof path === "string" && !editingBlocked()) {
        const value = await call<Template>("import_template", { path });
        if (await changeLayout({ ...value, id: currentLayout.id, source: "template" }, sharedPages)) setSelectedTemplateId(value.id);
        setTemplates(await call<Template[]>("list_templates"));
        notify("模板已导入");
      }
    });
  }
  async function exportTemplate() {
    await work("导出版面模板", async () => {
      const path = await save({
        defaultPath: `${template.name}.json`,
        filters: [{ name: "版面模板 JSON", extensions: ["json"] }],
      });
      if (path) {
        await call("export_template", { path, template });
        notify("版面模板 JSON 已导出");
      }
    });
  }
  async function deleteTemplate() {
    if (editingBlocked()) return;
    await work("删除模板", async () => {
      await call("delete_template", { id: selectedTemplateId });
      setTemplates(await call<Template[]>("list_templates"));
      setSelectedTemplateId("");
      notify("自定义模板已删除");
    });
  }

  const ensureShowCalibrationPointsRef = useRef<() => void>(() => {});
  const regController = useRegistrationController({
    scene,
    secondPointVersion,
    onPositioningStarted: () => { setRightOpen(true); setRightTab("machine"); },
    onComplete: () => void completeCalibration(),
    onCancel: () => setCalibrationOpen(false),
    restoreSetup,
    onSetupChange: setRegistrationSetup,
    travelFeed,
    pointEdit: registrationPointEdit,
    editLocked: machineBusy || !!busy || inkFontOpen,
    onPointsChange: setRegistrationPoints,
    errorVersion: registrationErrorVersion,
    width: template.width_mm,
    height: template.height_mm,
    origin: confirmedOrigin,
    registration: paperWizard || confirmedOrigin ? registration : scaledRegistration(currentLayout.scale_x ?? 1, currentLayout.scale_y ?? 1),
    ready: canJog && !busy,
    positioning,
    calibrationVersion,
    sessionVersion,
    preserveScale: !paperWizard && currentLayout.scale_x !== undefined,
    onLock: setRegistrationLocked,
    onCommand: async request => {
      if (!canJog || busy) return false;
      if (request.type !== "cancel_registration") setPositioning(true);
      const ok = await command(request);
      if (!ok) setPositioning(false);
      return ok;
    },
  });
  ensureShowCalibrationPointsRef.current = () => regController.setShowPoints(true);
  useEffect(() => {
    if (calibrationActive) regController.setShowPoints(true);
  }, [calibrationActive]);
  const isPaperCalibrated = !!connected && !!confirmedOrigin && !registrationLocked && !projectNeedsAlignment;
  const paperWidth = template.width_mm * Math.max(0.2, paperFit) * zoom,
    paperHeight = template.height_mm * Math.max(0.2, paperFit) * zoom;
  const viewSize = referenceViewSize(paperWidth, paperHeight, displayRotation);
  return (
    <DocumentEditLock.Provider value={!editPolicy.canEditDocument}>
    <div className="studio">
          <header className="topbar native-titlebar">
            <div className="titlebar-brand-wrap" ref={aboutRef}>
              <button
                type="button"
                className={`titlebar-brand${aboutOpen ? " open" : ""}`}
                aria-label="OpenInk Studio"
                aria-expanded={aboutOpen}
                title="关于 OpenInk Studio"
                onClick={() => setAboutOpen(v => !v)}
              >
                <BrandNibIcon />
              </button>
              {aboutOpen && (
                <div className="titlebar-about-popover" role="dialog" aria-label="软件版本信息">
                  <div className="titlebar-about-head">
                    <BrandNibIcon />
                    <strong>OpenInk Studio</strong>
                  </div>
                  <div className="titlebar-about-row">
                    <span>当前版本</span>
                    <span className="titlebar-about-version">v{appVersion}</span>
                  </div>
                </div>
              )}
            </div>
            <nav className="application-menus" aria-label="应用菜单" onClick={event => {
              const button = (event.target as Element).closest("button");
              if (button && !button.disabled) event.currentTarget.querySelectorAll("details").forEach(menu => menu.open = false);
            }}>
              <details className="workspace-menu application-menu"><summary>文件</summary><div>
                <button disabled={!editPolicy.canEditDocument || files.pending} onClick={() => void files.newProject()}>新建工程<kbd>Ctrl+N</kbd></button>
                <button title="打开工程" disabled={!editPolicy.canEditDocument || files.pending} onClick={() => void openProjectFile()}>打开工程<kbd>Ctrl+O</kbd></button>
                {!!files.recent.length && <details className="recent-projects"><summary>最近打开</summary>{files.recent.map(path => <button key={path} title={path} disabled={!editPolicy.canEditDocument || files.pending} onClick={() => void openProjectFile(path)}>{fileName(path)}</button>)}</details>}
                <hr />
                <button title="保存工程" disabled={!editPolicy.canEditDocument || files.pending} onClick={saveProject}>保存<kbd>Ctrl+S</kbd></button>
                <button disabled={!editPolicy.canEditDocument || files.pending} onClick={() => void files.saveProject(true)}>另存为…<kbd>Ctrl+Shift+S</kbd></button>
                <button disabled={!editPolicy.canEditDocument || files.pending} onClick={() => void files.newProject()}>关闭工程</button>
                <hr />
                <button disabled={!editPolicy.canEditDocument} onClick={chooseFile}>导入素材…</button>
                <button disabled={!document || !!busy} onClick={() => exportFile("svg")}>导出 SVG</button>
                <button disabled={!document || !!busy} onClick={() => exportFile("json")}>导出 JSON</button>
                <button disabled={!document || !!busy} onClick={() => exportFile("gcode")}>导出 G-code</button>
              </div></details>
              <details className="workspace-menu application-menu"><summary>编辑</summary><div>
                <button disabled={!activeEditor.canUndo} onClick={activeEditor.undo}>撤销<kbd>Ctrl+Z</kbd></button>
                <button disabled={!activeEditor.canRedo} onClick={activeEditor.redo}>重做<kbd>Ctrl+Y</kbd></button>
                <hr />
                <button disabled={!activeEditor.canCopy} onClick={activeEditor.cut}>剪切<kbd>Ctrl+X</kbd></button>
                <button disabled={!activeEditor.canCopy} onClick={activeEditor.copy}>复制<kbd>Ctrl+C</kbd></button>
                <button disabled={!activeEditor.canPaste} onClick={activeEditor.paste}>粘贴<kbd>Ctrl+V</kbd></button>
                <button disabled={!activeEditor.canSelectAll} onClick={activeEditor.selectAll}>全选<kbd>Ctrl+A</kbd></button>
                <button disabled={!activeEditor.canCopy} onClick={activeEditor.remove}>删除<kbd>Delete</kbd></button>
              </div></details>
              <details className="workspace-menu application-menu"><summary aria-label="工作台菜单">工具</summary><div>
                <button onClick={() => setModal("templates")}><BookOpen size={15} />模板库</button>
                <button onClick={() => setModal("logs")}><Terminal size={15} />通信日志</button>
                <button onClick={() => setModal("settings")}><Settings size={15} />设置</button>
                <button onClick={() => setModal("help")}><HelpCircle size={15} />使用说明</button>
              </div></details>
            </nav>
            <div className="titlebar-drag" onMouseDown={event => dragWindow(event, desktop, message => notify(message, true))} title={projectPath || "未命名工程"}>
              <span className="titlebar-project">{projectPath ? fileName(projectPath) : "未命名工程"}{files.dirty && <span className="titlebar-dirty" aria-label="未保存更改"> ●</span>}</span>
            </div>
            <div className="topbar-actions">
              <button className="icon-button panel-toggle" aria-label="左侧素材与画板栏" aria-pressed={leftOpen} title={leftOpen ? "收起左侧栏" : "展开左侧栏"} onClick={() => setLeftOpen(!leftOpen)}><SidebarIcon side="left" open={leftOpen} /></button>
              <button className="icon-button panel-toggle" aria-label="规划与机器侧栏" aria-pressed={rightOpen} title={rightOpen ? "收起右侧栏" : "展开右侧栏"} onClick={() => setRightOpen(!rightOpen)}><SidebarIcon side="right" open={rightOpen} /></button>
            </div>
            <WindowControls desktop={desktop} onError={message => notify(message, true)} />
          </header>
      <fieldset className="recovery-lock" disabled={recovering}>
        <main className="editor-grid" ref={editorGridRef}>
          <div className="workbench-start workbench-pane">
            <nav
              className="activity-rail"
              aria-label="左侧面板"
              onMouseMove={(e) => showToolbarTip(e.currentTarget, e.target, e.clientX, e.clientY)}
              onMouseLeave={() => setToolbarTip(null)}
              onFocusCapture={(e) => showToolbarTip(e.currentTarget, e.target)}
              onBlurCapture={() => setToolbarTip(null)}
            >
              <button title="素材" aria-label="素材" data-tip="素材" aria-pressed={leftOpen && leftTab === "materials"} onClick={() => { setLeftOpen(!(leftOpen && leftTab === "materials")); setLeftTab("materials"); }}><Type size={18} strokeWidth={1.6} /></button>
              <button title="画板" aria-label="画板" data-tip="画板" aria-pressed={leftOpen && leftTab === "board"} onClick={() => { setLeftOpen(!(leftOpen && leftTab === "board")); setLeftTab("board"); }}><Layers3 size={18} strokeWidth={1.6} /></button>
              <button className="activity-settings" title="设置" aria-label="设置" data-tip="设置" onClick={() => setModal("settings")}><Settings size={18} strokeWidth={1.6} /></button>
            </nav>
            <aside className="left-panel panel" ref={leftPanelRef} hidden={!leftOpen}>
              <h2 className="sidebar-heading">{leftTab === "materials" ? "素材" : "画板"}</h2>
              <fieldset className="panel-fieldset" disabled={machineBusy}>
                <div className="panel-scroll">
                  <div className="workspace-tab-content" hidden={leftTab !== "board"}>
                  {paperWizard ? <PaperBackgroundWizard key={`${paperWizard.kind}-${paperWizard.newPage}`} kind={paperWizard.kind} width={paperDraftSize?.width_mm || template.width_mm} height={paperDraftSize?.height_mm || template.height_mm} python={options.python_path} locked={machineBusy || !!busy} calibrated={paperCalibrated} canvasHost={paperCornerHost} onStageChange={setPaperStage} onGuideEditor={setPaperGuideEditor} onPreview={setPaperPreview} onCalibration={beginPaperCalibration} onApply={applyPaperBackground} onCancel={() => void cancelPaperBackground()} onSizeChange={(width_mm, height_mm) => setPaperDraftSize({ width_mm, height_mm })} /> : <Section title="纸张背景" collapsible defaultOpen>
                    <div className="action-stack">
                      <button className="button full action-tile" disabled={!editPolicy.canEditDocument} onClick={() => importBackground("pdf")}>
                        <FileText size={15} />
                        <span>导入 PDF 作为背景</span>
                        <ChevronRight size={14} />
                      </button>
                      <button className="button full action-tile" disabled={!editPolicy.canEditDocument} onClick={() => importBackground("image")}>
                        <Image size={15} />
                        <span>导入照片作为背景</span>
                        <ChevronRight size={14} />
                      </button>
                    </div>
                    {background?.path && <div className="bg-status-group"><p className="field-note">{fileName(background.source_path || background.path)} · 第 {background.page} 页</p>
                      <Toggle checked={backgroundVisible} onChange={setBackgroundVisible} label="显示背景" />
                      {!!background.guide_lines?.length && <Toggle checked={background.guides_visible !== false} onChange={visible => setBackgroundPages(pages => pages.map((p, i) => i === canvasPage ? { ...p, guides_visible: visible } : p))} label="显示全部定位横线" />}
                      {!!background.guide_lines?.length && <Toggle checked={showGuideNumbers} onChange={setShowGuideNumbers} label="显示横线编号" />}
                    </div>}
                  </Section>}
                  <fieldset className="panel-fieldset" disabled={!!paperWizard}><Section
                    title="版面设置"
                    collapsible
                    defaultOpen
                  >
                    <button
                      className="template-card"
                      onClick={() => setModal("templates")}
                    >
                      <div className="mini-page">
                        <span />
                        <span />
                        <span />
                        <span />
                      </div>
                      <div>
                        <strong>{currentLayout.source === "template" ? template.name : "自定义版面"}</strong>
                        <small>
                          {template.width_mm} × {template.height_mm} mm ·{" "}
                          {template.lines} 行 · {sharedPages.length} 页共用
                        </small>
                      </div>
                      <ChevronDown size={16} />
                    </button>
                    <div className="field-grid">
                      <NumberField
                        label="页面宽度"
                        value={template.width_mm}
                        onChange={(v) => updateTemplate("width_mm", v)}
                        min={20}
                        max={500}
                      />
                      <NumberField
                        label="页面高度"
                        value={template.height_mm}
                        onChange={(v) => updateTemplate("height_mm", v)}
                        min={20}
                        max={500}
                      />
                      <NumberField
                        label="页边距"
                        value={template.margin_mm}
                        onChange={(v) => updateTemplate("margin_mm", v)}
                        min={0}
                        max={
                          Math.min(template.width_mm, template.height_mm) / 2 -
                          1
                        }
                      />
                      <NumberField
                        label="行数"
                        value={template.lines}
                        onChange={(v) => updateTemplate("lines", Math.round(v))}
                        min={1}
                        max={100}
                        unit="行"
                      />
                      <NumberField
                        label="字号"
                        value={template.font_size_mm}
                        onChange={(v) => updateTemplate("font_size_mm", v)}
                        min={1}
                        max={80}
                      />
                      <NumberField
                        label="字间距"
                        value={template.letter_spacing_mm}
                        onChange={(v) => updateTemplate("letter_spacing_mm", v)}
                        min={0}
                        max={20}
                        step={0.5}
                      />
                      <NumberField
                        label="空格宽度"
                        value={spaceWidthMm}
                        onChange={(v) => updateTemplate("space_mm", v)}
                        min={0}
                        max={50}
                        step={0.1}
                      />
                    </div>
                    {sharedPages.length > 1 && <p className="field-note">已与 {sharedPages.length} 页共用，修改同步生效</p>}
                    <details className="sub-fold">
                      <summary>比例缩放与跨页应用<ChevronRight size={13} /></summary>
                      <div className="sub-fold-body">
                        <fieldset className="panel-fieldset" disabled={machineBusy || !!busy || registrationLocked}>
                          <div className="field-grid">
                            <NumberField label="横向比例" unit="%" value={Number(((currentLayout.scale_x ?? 1) * 100).toFixed(4))} min={10} max={1000} step={0.01} onChange={v => void applyPageScale([v / 100, currentLayout.scale_y ?? 1], sharedPages)} />
                            <NumberField label="纵向比例" unit="%" value={Number(((currentLayout.scale_y ?? 1) * 100).toFixed(4))} min={10} max={1000} step={0.01} onChange={v => void applyPageScale([currentLayout.scale_x ?? 1, v / 100], sharedPages)} />
                          </div>
                          <p className="field-note" role="status" aria-label="本次旋转">本次旋转：<strong>{connected && confirmedOrigin && !registrationLocked && !projectNeedsAlignment ? `${registration.rotation_deg > 0 ? "+" : ""}${registration.rotation_deg.toFixed(3)}° · 临时` : "待校准"}</strong></p>
                        </fieldset>
                        <div className="calibration-controls">
                          <button className="button primary full" disabled={!editPolicy.canEditDocument || !!busy} onClick={() => setLayoutDialog(true)}>应用到页面…</button>
                        </div>
                      </div>
                    </details>
                    <button className="button full" onClick={saveTemplate}>
                      <Save size={14} />
                      保存为新模板
                    </button>
                  </Section></fieldset>
                <Section
                  title="纸面校准"
                  collapsible
                  defaultOpen
                >
                  <RegistrationSettingsPanel
                    controller={regController}
                    calibrated={isPaperCalibrated}
                    automaticOrigin={automaticOrigin}
                    connected={!!connected}
                    onStartCalibration={openCalibrationConsole}
                  />
                </Section>
                <Section title="坐标与机器参考" collapsible defaultOpen={false}>
                  <Toggle checked={showMachineReference} onChange={setShowMachineReference} label="显示机器虚影" disabled={machineBusy || !!paperWizard} />
                  <Toggle checked={straightenEditingView} onChange={setStraightenEditingView} label="编辑时画布转正" disabled={machineBusy || !!paperWizard} />
                  <details className="sub-fold"><summary>方向参考说明<ChevronRight size={13} /></summary><div className="sub-fold-body"><p className="field-note">定位、预览与书写统一使用背景机器坐标；转正仅改变编辑显示，虚影不代表实际尺寸或可书写范围。</p></div></details>
                </Section>
                  </div>
                  <div className="workspace-tab-content" hidden={leftTab !== "materials"}>
                  <Section title="插入素材">
                    <div className="segmented">
                      <button
                        className={tab === "text" ? "active" : ""}
                        onClick={() => setTab("text")}
                      >
                        输入文字
                      </button>
                      <button
                        className={tab === "file" ? "active" : ""}
                        onClick={() => setTab("file")}
                      >
                        导入文件
                      </button>
                    </div>
                    {tab === "text" ? (
                      <>
                        <Field label="字体来源">
                          <select
                            className="full-select"
                            value={fontMode}
                            onChange={(e) => {
                              setDocument(null);
                              setLegacyMissing([]);
                              setLegacyChoices([]);
                              setFontMode(
                                e.target.value as
                                  "regular" | "glyph" | "legacy",
                              );
                            }}
                          >
                            <option value="regular">
                              普通字体 · TTF / OTF
                            </option>
                            <option value="glyph">OpenInk 字库</option>
                            {privateGfont && <option value="legacy">原版 gfont 字体</option>}
                            {!privateGfont && fontMode === "legacy" && <option value="legacy" disabled>原版字体（此版本不支持）</option>}
                          </select>
                        </Field>
                        {fontMode === "regular" ? (
                          <>
                            <Field label="书写字体">
                              <div className="font-select-row">
                                <select
                                  aria-label="书写字体"
                                  value={font}
                                  onChange={(e) => setFont(e.target.value)}
                                >
                                  <option value="">选择常规字体</option>
                                  {font &&
                                    !fonts.some((f) => f.path === font) && (
                                      <option value={font}>
                                        {fileName(font)}
                                      </option>
                                    )}
                                  {fonts.map((f) => (
                                    <option key={f.path} value={f.path}>
                                      {f.name}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  className="icon-button bordered"
                                  title="浏览字体文件"
                                  onClick={chooseFont}
                                >
                                  <FolderOpen size={16} />
                                </button>
                              </div>
                            </Field>
                          </>
                        ) : fontMode === "glyph" ? (
                          <>
                            <Field label="OpenInk 字库">
                              <div className="font-select-row">
                                <select
                                  value={glyphFont}
                                  onChange={(e) => setGlyphFont(e.target.value)}
                                >
                                  <option value="">选择已提取的字库</option>
                                  {glyphFonts.map((f) => (
                                    <option key={f.path} value={f.path}>
                                      {f.name} · {f.characters.length} 字
                                    </option>
                                  ))}
                                </select>
                                <button
                                  className="icon-button port-refresh-btn"
                                  title="刷新本地字库"
                                  onClick={() =>
                                    work("刷新字库", async () =>
                                      setGlyphFonts(
                                        await call<GlyphFont[]>(
                                          "list_glyph_fonts",
                                        ),
                                      ),
                                    )
                                  }
                                >
                                  <RefreshCw size={15} />
                                </button>
                              </div>
                            </Field>
                            <button className="button full action-tile" disabled={!!busy || machineBusy} onClick={() => setInkFontOpen(true)}><BookOpen size={15} /><span>字包管理 · 识别入库</span><ChevronRight size={14} /></button>
                            <p className="glyph-characters">
                              已收录：
                              {glyphFonts
                                .find((f) => f.path === glyphFont)
                                ?.characters.join(" ") ||
                                "尚无字形，打开字包管理以识别或手绘新增"}
                            </p>
                          </>
                        ) : null}
                        {privateGfont && fontMode === "legacy" && (
                          <>
                            <button
                              className="legacy-picker"
                              onClick={openLegacyFonts}
                            >
                              <BookOpen size={18} />
                              <div>
                                <strong>
                                  {legacySelection.length
                                    ? `已选择 ${legacySelection.length} 个原版字体`
                                    : "选择原版 gfont 字体"}
                                </strong>
                                <small>
                                  {legacySelection
                                    .map(
                                      (s) =>
                                        legacyFonts.find(
                                          (f) => f.path === s.path,
                                        )?.display || fileName(s.path),
                                    )
                                    .join("、") ||
                                    "支持多选与权重分配，保持原始笔顺"}
                                </small>
                              </div>
                              <ChevronRight size={15} />
                            </button>
                            <div className="field-grid">
                              <NumberField
                                label="字体大小比例"
                                value={legacyPercent}
                                onChange={setLegacyPercent}
                                min={1}
                                max={200}
                                unit="%"
                              />
                              <NumberField
                                label="基线比例"
                                value={legacyBaseline}
                                onChange={setLegacyBaseline}
                                min={0}
                                max={2}
                                step={0.05}
                                unit="×"
                              />
                              <NumberField
                                label="选字种子"
                                value={legacySeed}
                                onChange={(v) => setLegacySeed(Math.round(v))}
                                min={0}
                                max={2147483647}
                                unit=""
                              />
                            </div>
                            <p className="field-note">
                              直接解析 gfont 原始路径，不转字体轮廓或
                              AutoTrace。多字体按权重选字，同一种子可复现。
                            </p>
                            {legacyMissing.length > 0 && (
                              <div className="inline-error">
                                缺少字符：{legacyMissing.join(" ")}
                              </div>
                            )}
                            {legacyChoices.length > 0 && (
                              <p className="field-note">
                                当前预览已冻结 {legacyChoices.length}{" "}
                                次选字，不会在发送时重新抽选。
                              </p>
                            )}
                          </>
                        )}
                        <div className="field">
                          <span className="field-label">
                            <span>编辑内容</span>
                            <small>{text.length} 字</small>
                          </span>
                          <textarea
                            className="text-input"
                            aria-label="编辑内容"
                            value={text}
                            onChange={(e) => { setText(e.target.value); setTextSelection(null); }}
                            onSelect={e => { const el = e.currentTarget; const range = scalarSelection(el.value, el.selectionStart, el.selectionEnd); setTextSelection(range ? { text: el.value, range } : null); }}
                            rows={5}
                            placeholder="写下你想表达的文字…"
                          />
                        </div>
                        <div className="field-grid"><NumberField label="字号" value={template.font_size_mm} onChange={v => updateTemplate("font_size_mm", v)} min={1} max={80} /><NumberField label="字间距" value={template.letter_spacing_mm} onChange={v => updateTemplate("letter_spacing_mm", v)} min={0} max={20} step={0.5} /><NumberField label="空格宽度" value={spaceWidthMm} onChange={v => updateTemplate("space_mm", v)} min={0} max={50} step={0.1} />{textPlacement === "free" && <NumberField label="行间距" value={Number(effectiveLineGap.toFixed(2))} onChange={setLineGap} min={0} max={100} step={0.5} />}</div>
                        <details className="sub-fold">
                          <summary>排版与对齐<ChevronRight size={13} /></summary>
                          <div className="sub-fold-body text-layout-options">
                            <label className="paper-field">文字排版<select className="text-input" value={textPlacement} onChange={e => setTextPlacement(e.target.value as "free" | "lines")}><option value="free">自由排版</option><option value="lines">沿背景横线排版</option></select></label>
                            <label className="paper-field">对齐规则<select className="text-input" value={textAlignment} onChange={e => setTextAlignment(e.target.value as NonNullable<TextSettings["alignment"]>)}><option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option><option value="justify">两端对齐</option></select></label>
                            <Toggle label="自动段落缩进" checked={paragraphIndent} onChange={setParagraphIndent} />
                            {paragraphIndent && <label className="paper-field">首行缩进 / 字<DraftNumberInput className="text-input" type="number" value={indentChars} min={0} max={10} step={1} onChange={e => setIndentChars(Math.max(0, Math.min(10, Math.round(Number(e.target.value) || 0))))} /></label>}
                            {textPlacement === "lines" && (background?.processed && background.guide_lines?.length ? <div className="paper-fields"><label>起始横线<select className="text-input" value={lineStart} onChange={e => setLineStart(Number(e.target.value))}>{background.guide_lines.map((line, i) => <option key={line.id} value={i}>第 {guideLineNumber(line, i)} 行</option>)}</select></label><label>离横线 / mm<DraftNumberInput className="text-input" type="number" value={lineOffset} min={0} max={10} step={0.1} onChange={e => setLineOffset(Number(e.target.value))} /></label></div> : <><p className="field-note">尚未导入带横线的纸张背景，当前按页边距均分预排。</p><button className="button full" onClick={() => importBackground("image")}>设置纸张背景</button></>)}
                          </div>
                        </details>
                        <details className="sub-fold">
                          <summary>字体规则与笔迹效果<ChevronRight size={13} /></summary>
                          <div className="sub-fold-body">
                            <label className="paper-field">字体规则<select className="text-input" value={fontRules.selected} onChange={e => setFontRules(r => ({ ...r, selected: e.target.value }))}><option value="">无抖动</option>{fontRules.rules.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
                            <button className="button full action-tile" onClick={() => setRulesOpen(true)}><Settings2 size={15} /><span>设置字体规则</span><ChevronRight size={14} /></button>
                            {machineBusy && <p className="field-note">修改仅对下次插入生效，不影响当前任务</p>}
                            {fontRules.selected && <><label className="paper-field">本次应用范围<select className="text-input" value={ruleScope} onChange={e => setRuleScope(e.target.value as "all" | "selection")}><option value="all">本次全部文字</option><option value="selection" disabled={!textSelection && ruleScope !== "selection"}>本次选中文字</option></select></label>{ruleScope === "selection" && <p className="field-note">{textSelection?.text === text ? `已选 ${textSelection.range[1] - textSelection.range[0]} 字（仅应用字符规则）` : "选区已失效，请重新选中文字"}</p>}</>}
                            {fontMode === "regular" && (
                              <Toggle
                                checked={centerline}
                                onChange={setCenterline}
                                label="提取字体中心线"
                              />
                            )}
                            {fontMode === "glyph" && <Toggle label="自动对齐基准线" checked={autoBaseline} onChange={setAutoBaseline} />}
                            {fontMode === "glyph" && <Toggle label="同字笔画微差异" checked={strokeVariationEnabled} onChange={setStrokeVariationEnabled} />}
                            {fontMode === "glyph" && strokeVariationEnabled && <>
                              <label className="paper-field">差异强度 / %<DraftNumberInput className="text-input" type="number" value={strokeVariationPercent} min={1} max={15} step={1} onChange={e => setStrokeVariationPercent(Math.max(1, Math.min(15, Math.round(Number(e.target.value) || 8))))} /></label>
                              <p className="field-note">随机微调同字大小、倾斜与落点，建议 10–15%</p>
                            </>}
                            {fontMode === "glyph" && <Toggle label="启用笔锋" checked={strokeTipEnabled} onChange={setStrokeTipEnabled} />}
                            {fontMode === "glyph" && strokeTipEnabled && <>
                              <label className="paper-field">笔锋样式<select className="text-input" value={strokeTipStyle} onChange={e => setStrokeTipStyle(e.target.value as "outline" | "taper")}><option value="outline">粗细锋（两端收尖轮廓）</option><option value="taper">单线尖锋（起收笔尖角）</option></select></label>
                              <label className="paper-field">笔锋宽度 / mm<DraftNumberInput className="text-input" type="number" value={strokeTipWidth} min={0.05} max={2} step={0.05} onChange={e => setStrokeTipWidth(Math.max(0.05, Math.min(2, Number(e.target.value) || 0.5)))} /></label>
                              <label className="paper-field">起锋长度（占笔画全长）<DraftNumberInput className="text-input" type="number" value={strokeTipStart} min={0} max={0.5} step={0.05} onChange={e => setStrokeTipStart(Math.max(0, Math.min(0.5, Number(e.target.value) || 0)))} /></label>
                              <label className="paper-field">收锋长度（占笔画全长）<DraftNumberInput className="text-input" type="number" value={strokeTipEnd} min={0} max={0.5} step={0.05} onChange={e => setStrokeTipEnd(Math.max(0, Math.min(0.5, Number(e.target.value) || 0)))} /></label>
                              <p className="field-note">粗细锋沿闭合轮廓书写（耗时约翻倍）；单线尖锋不增加路径数</p>
                            </>}
                          </div>
                        </details>
                        {rulesOpen && <DocumentEditLock.Provider value={false}><FontRulesPanel library={fontRules} locked={!!busy} initialText={text || "山川与远方\n落笔皆有回响"} fonts={[
                          ...fonts.map(f => ({ id: `regular:${f.path}`, name: f.name })),
                          ...glyphFonts.map(f => ({ id: `glyph:${f.path}`, name: `${f.name} · 本地字库` })),
                          ...(privateGfont ? legacyFonts.map(f => ({ id: `legacy:${f.path}`, name: `${f.display} · 原版 gfont` })) : []),
                        ]} onSave={setFontRules} onPreview={(rule, seed, sample) => {
                          const mode = sample.font ? sample.font.slice(0, sample.font.indexOf(":")) as typeof fontMode : fontMode;
                          const path = sample.font ? sample.font.slice(sample.font.indexOf(":") + 1) : fontMode === "glyph" ? glyphFont : font;
                          return composeText(rule, null, seed, { font_mode: mode, path, selections: sample.font ? [{ path, weight: 1 }] : legacySelection, text: sample.text });
                        }} onClose={() => setRulesOpen(false)} /></DocumentEditLock.Provider>}
                      </>
                    ) : (
                      <>
                        <div className="panel-group">
                          <button className="upload-zone" hidden={clipboardFiles.length > 0} disabled={readingClipboard} onClick={chooseFile}>
                            <span>
                              <Upload size={20} />
                            </span>
                            <strong>
                              {source ? fileName(source) : "选择要书写的文件"}
                            </strong>
                            <small>SVG · PDF · PNG · JPEG · 轨迹 JSON</small>
                          </button>
                          <button className="button full" hidden={clipboardFiles.length > 0} disabled={readingClipboard || !!busy} onClick={() => void readClipboard()}>
                            {readingClipboard ? "正在读取剪贴板…" : "从剪贴板读取图片或文件"}
                          </button>
                          {clipboardFiles.length > 0 && <ClipboardImport key={clipboardFiles.map(f => f.path).join("|")}
                            files={clipboardFiles} disabled={machineBusy || !!busy}
                            onUse={path => { setClipboardFiles([]); void useImportFile(path); }}
                            onBrowse={() => void chooseFile()}
                            onCancel={() => setClipboardFiles([])}
                          />}
                          {source && /\.pdf$/i.test(source) && (
                            <div className="pdf-pages">
                              <span>PDF 页面</span>
                              <button
                                className="icon-button"
                                aria-label="上一页 PDF"
                                disabled={options.page <= 1 || !!busy}
                                onClick={() =>
                                  setOptions((o) => ({ ...o, page: o.page - 1 }))
                                }
                              >
                                <ArrowLeft size={14} />
                              </button>
                              <DraftNumberInput
                                type="number"
                                aria-label="PDF 页码"
                                value={options.page}
                                min={1}
                                max={pageCount || 10000}
                                onChange={(e) =>
                                  setOptions((o) => ({
                                    ...o,
                                    page: Math.max(
                                      1,
                                      Math.min(
                                        pageCount || 10000,
                                        Number(e.target.value) || 1,
                                      ),
                                    ),
                                  }))
                                }
                              />
                              <span>/ {pageCount || "—"}</span>
                              <button
                                className="icon-button"
                                aria-label="下一页 PDF"
                                disabled={
                                  options.page >= (pageCount || 10000) || !!busy
                                }
                                onClick={() =>
                                  setOptions((o) => ({ ...o, page: o.page + 1 }))
                                }
                              >
                                <ArrowRight size={14} />
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="panel-group panel-group-divided">
                          <Field label="转换预设">
                            <select
                              className="full-select"
                              value={preset}
                              onChange={(e) => applyPreset(e.target.value)}
                            >
                              <option value="180-default">
                                阈值 180 · 默认拟合
                              </option>
                              <option value="128-default">
                                阈值 128 · 默认拟合
                              </option>
                              <option value="180-conservative">
                                阈值 180 · 保守拟合
                              </option>
                              <option value="custom">自定义参数</option>
                            </select>
                          </Field>
                          <div className="threshold-row">
                            <span>
                              二值化阈值 <strong>{options.threshold}</strong>
                            </span>
                            <input
                              type="range"
                              min={1}
                              max={254}
                              value={options.threshold}
                              onChange={(e) =>
                                setOptions((o) => ({
                                  ...o,
                                  threshold: Number(e.target.value),
                                }))
                              }
                            />
                          </div>
                          <Toggle
                            checked={options.conservative}
                            onChange={(v) =>
                              applyPreset(v ? "180-conservative" : "180-default")
                            }
                            label="保守拟合模式"
                          />
                        </div>
                        <details className="sub-fold">
                          <summary>
                            高级转换参数
                            <ChevronRight size={13} />
                          </summary>
                          <div className="sub-fold-body">
                            <p className="field-note">
                              生效：平滑 {options.conservative ? 0 : options.filter_iterations} 次 · 曲线 {options.conservative ? 0.5 : options.error_threshold} px · 直线 {options.conservative ? 0.5 : options.line_threshold} px
                            </p>
                            <div className="field-grid">
                              {(
                                [
                                  {
                                    key: "filter_iterations",
                                    label: "预平滑次数",
                                    max: 20,
                                    step: 1,
                                    unit: "次",
                                  },
                                  {
                                    key: "error_threshold",
                                    label: "曲线拟合误差",
                                    max: 20,
                                    step: 0.1,
                                    unit: "px",
                                  },
                                  {
                                    key: "line_threshold",
                                    label: "直线判定误差",
                                    max: 20,
                                    step: 0.1,
                                    unit: "px",
                                  },
                                  {
                                    key: "despeckle_level",
                                    label: "去斑等级",
                                    max: 20,
                                    step: 1,
                                    unit: "级",
                                  },
                                ] as const
                              ).map((item) => (
                                <NumberField
                                  key={item.key}
                                  label={item.label}
                                  value={options[item.key]}
                                  onChange={(v) => {
                                    setCustomFit(true);
                                    setOptions((o) => ({
                                      ...o,
                                      conservative: false,
                                      [item.key]:
                                        item.step === 1 ? Math.round(v) : v,
                                    }));
                                  }}
                                  min={item.step === 1 ? 0 : 0.01}
                                  max={item.max}
                                  step={item.step}
                                  unit={item.unit}
                                />
                              ))}
                              <NumberField
                                label="栅格分辨率"
                                value={options.dpi}
                                onChange={(v) =>
                                  setOptions((o) => ({ ...o, dpi: v }))
                                }
                                min={36}
                                max={1200}
                                unit="dpi"
                              />
                              <NumberField
                                label="路径展平误差"
                                value={options.tolerance_mm}
                                onChange={(v) =>
                                  setOptions((o) => ({ ...o, tolerance_mm: v }))
                                }
                                min={0.005}
                                max={1}
                                step={0.005}
                              />
                            </div>
                          </div>
                        </details>
                        <div className="action-stack panel-group-divided">
                          <button
                            className="button full action-tile"
                            onClick={() => setModal("comparison")}
                          >
                            <Layers3 size={15} />
                            <span>查看参数对照</span>
                            <ChevronRight size={14} />
                          </button>
                          <button
                            className="button full action-tile"
                            disabled={!!busy || machineBusy}
                            onClick={() => setInkFontOpen(true)}
                          >
                            <BookOpen size={15} />
                            <span>识别手写并录入字库</span>
                            <ChevronRight size={14} />
                          </button>
                        </div>
                      </>
                    )}
                  </Section>
                </div>
                </div>
                <div className="left-action" hidden={leftTab !== "materials"}>
                  <WorkbenchAction
                    action={tab === "text" ? "insertText" : "insertFile"}
                    busy={busy}
                    disabled={tab === "file" && !source}
                    onClick={() => tab === "text" ? generateText() : convert()}
                  />
                  </div>
              </fieldset>
            </aside>
          </div>
          <WorkbenchSash
            side="left"
            hidden={!leftOpen}
            label="调节左侧栏宽度"
            min={PANE_LIMITS.left.min}
            max={PANE_LIMITS.left.max}
            valueNow={effectivePaneWidths.left ?? defaultPaneWidth("left", gridWidth)}
            onDragStart={() => beginSashDrag("left")}
            onDragMove={width => applyLivePaneWidth("left", width)}
            onDragEnd={width => commitPaneWidth("left", width)}
            onDragCancel={() => restorePaneWidth("left")}
            onStep={delta => stepPaneWidth("left", delta)}
            onReset={() => commitPaneWidth("left", null)}
          />
          <section className="canvas-panel workbench-pane">
              <div
                className="canvas-toolbar"
                onMouseMove={(e) => showToolbarTip(e.currentTarget, e.target, e.clientX, e.clientY)}
                onMouseLeave={() => setToolbarTip(null)}
                onFocusCapture={(e) => showToolbarTip(e.currentTarget, e.target)}
                onBlurCapture={() => setToolbarTip(null)}
              >
                <div className="canvas-edit-tools" role="group" aria-label="画布编辑工具">
                  <button className={`icon-button canvas-tool ${canvasTool === "select" && !selectingAlignmentPoint ? "selected" : ""}`} aria-label="选择" aria-pressed={canvasTool === "select" && !selectingAlignmentPoint} title="选择：选择或移动笔画" data-tip="选择：框选或移动笔画" onClick={() => { setSelectingAlignmentPoint(false); setCanvasTool("select"); }}><MousePointer2 size={16} strokeWidth={1.75} /></button>
                  <button className={`icon-button canvas-tool ${canvasTool === "pan" ? "selected" : ""}`} aria-label="拖动" aria-pressed={canvasTool === "pan"} title="拖动：拖动画布（也可按住空格）" data-tip="拖动：拖动画布（按住空格）" onClick={() => { setSelectingAlignmentPoint(false); setCanvasTool("pan"); }}><Hand size={16} strokeWidth={1.75} /></button>
                  <button className={`icon-button canvas-tool ${selectingAlignmentPoint ? "selected" : ""}`} aria-label="设置定位点1" aria-pressed={selectingAlignmentPoint} disabled={machineBusy || !!busy || registrationLocked || inkFontOpen || !!paperWizard} title="设置定位点1：在纸张上选择定位点1，然后在纸面定位中对准并确认" data-tip="设置定位点 1：在纸面点击指定对位原点" onClick={() => { setCanvasTool("select"); setSelectingAlignmentPoint(value => !value); }}><Crosshair size={16} strokeWidth={1.75} /></button>
                  {activeEditor.displayDocument && <span className="tool-divider" aria-hidden="true" />}
                  {activeEditor.toolbar}
                </div>
                {activeEditor.historyToolbar}
              </div>
              {toolbarTip && (
                <div
                  className={`toolbar-tooltip${toolbarTip.above ? " above" : ""}${toolbarTip.right ? " right" : ""}`}
                  role="tooltip"
                  style={{ left: toolbarTip.x, top: toolbarTip.y }}
                >
                  {toolbarTip.text}
                </div>
              )}
              <div className="paper-host" ref={paperHost}>
                <div className="paper-corner-host" ref={setPaperCornerHost} hidden={!paperWizard || paperStage !== 1} />
                <div hidden={!!paperWizard && paperStage === 1} className={`paper-scroll ${pan.panActive ? "pan-ready" : ""} ${pan.panning ? "panning" : ""}`} tabIndex={0} aria-label="画布视图区" {...pan.bind}>
                  <CanvasPointerOverlay toMachinePoint={scene.point} width={template.width_mm} height={template.height_mm} paperWidth={viewSize.width} paperHeight={viewSize.height} origin={coordinateOrigin} registration={registration} host={paperHost.current} onSelectAlignmentPoint={selectingAlignmentPoint ? selectAlignmentPoint : undefined}>
                  <MachineReference angle={displayRotation} ghost={showMachineReference} paperWidth={paperWidth} paperHeight={paperHeight} />
                  <div
                    className="paper"
                    style={{ width: paperWidth, height: paperHeight, position: "absolute", left: (viewSize.width - paperWidth) / 2, top: (viewSize.height - paperHeight) / 2, transform: `rotate(${displayRotation}deg)` }}
                  >
                    <svg
                      viewBox={`0 0 ${template.width_mm} ${template.height_mm}`}
                      width="100%"
                      height="100%"
                    >
                      <defs>
                        <clipPath id="paper-clip">
                          <rect
                            width={template.width_mm}
                            height={template.height_mm}
                          />
                        </clipPath>
                      </defs>
                      <g id="registration-preview-content" clipPath="url(#paper-clip)">
                        {!inkFontOpen && backgroundVisible && background?.data_url && <image aria-label="PDF 背景（不可选中）" href={background.data_url} width={template.width_mm} height={template.height_mm} x={0} y={0} preserveAspectRatio="none" pointerEvents="none" />}
                        {showMargins && (
                          <g className="paper-guides">
                            <rect
                              x={template.margin_mm}
                              y={template.margin_mm}
                              width={Math.max(
                                0,
                                template.width_mm - template.margin_mm * 2,
                              )}
                              height={Math.max(
                                0,
                                template.height_mm - template.margin_mm * 2,
                              )}
                            />
                            {Array.from(
                              { length: template.lines - 1 },
                              (_, i) => (
                                <line
                                  key={i}
                                  x1={template.margin_mm}
                                  x2={template.width_mm - template.margin_mm}
                                  y1={
                                    template.margin_mm +
                                    ((template.height_mm -
                                      template.margin_mm * 2) *
                                      (i + 1)) /
                                      template.lines
                                  }
                                  y2={
                                    template.margin_mm +
                                    ((template.height_mm -
                                      template.margin_mm * 2) *
                                      (i + 1)) /
                                      template.lines
                                  }
                                />
                              ),
                            )}
                          </g>
                        )}
                        {!paperWizard && editor.layer}
                        {paperGuideEditor && <g className="guide-edit-layer">{guideEditor.layer}</g>}
                        {!inkFontOpen && background?.guides_visible !== false && visibleGuideLines?.map((line, index) => <g key={line.id} className="paper-guide" aria-label={`第 ${guideLineNumber(line, index)} 条横线`}>
                          <line className="paper-guideline" x1={line.start[0]} y1={line.start[1]} x2={line.end[0]} y2={line.end[1]} />
                          {showGuideNumbers && <text className="paper-guideline-label" x={line.start[0] + 1} y={line.start[1] - 1} style={{ fontSize: 10 * template.width_mm / paperWidth }}>{guideLineNumber(line, index)}</text>}
                        </g>)}
                        {!inkFontOpen && visibleRoute && <RouteOverlay snapshot={visibleRoute} selectedIndex={routeInspection?.index} />}
                        <CanvasCoordinates
                          first={visibleRoute?.document.strokes.find((s) => s.length > 1)?.[0] || coordinateFirst}
                          origin={coordinateOrigin}
                          registration={registration}
                          position={coordinatePosition}
                          width={template.width_mm}
                          height={template.height_mm}
                          pixelsPerMm={paperWidth / template.width_mm}
                          startLabel="路径起点（计划）"
                        />

                      </g>
                      {activeEditor.handles}
                      {!inkFontOpen && paperStage !== 2 && registrationPoints && (calibrationActive || selectingAlignmentPoint || (rightOpen && rightTab === "machine") || (leftOpen && leftTab === "board")) && <RegistrationHandles previewHost={paperHost.current} points={registrationPoints} width={template.width_mm} height={template.height_mm} pixelsPerMm={paperWidth / template.width_mm} disabled={!editPolicy.canEditDocument} onCommit={(index, point) => setRegistrationPointEdit({ index, point })} onMessage={notify} />}
                    </svg>
                    {!document && (
                      <div className="paper-empty">
                        <div className="empty-pen">
                          <PenLine size={30} strokeWidth={1.2} />
                        </div>
                        <strong>空白画布</strong>
                        <span>
                          在左侧输入文字或导入文件
                          <br />
                          生成可书写的真实路径
                        </span>
                      </div>
                    )}
                  </div>
                  </CanvasPointerOverlay>
                </div>
                {(document || confirmedOrigin) && coordinateMapping && (
                  <div className="coordinate-caption">
                    <span>
                      <i className="coordinate-dot start" />
                      路径起点（计划）
                    </span>
                    <span>
                      <i className="coordinate-dot pen" />
                      当前笔尖
                    </span>
                    {originOutside ? (
                      <span className="origin-outside-note">
                        定位点在纸面{originOutside} · 软件机器(
                        {scene.point(coordinateMapping.origin).x.toFixed(2)},{" "}
                        {scene.point(coordinateMapping.origin).y.toFixed(2)}) mm
                      </span>
                    ) : (
                      <span>
                        <i className="coordinate-dot origin" />
                        定位点1
                      </span>
                    )}
                  </div>
                )}
                {!!busy && (
                  <div className="conversion-indicator">
                    <LoaderCircle className="spin" size={17} />
                    {busy}…
                  </div>
                )}
                {error && message && (
                  <div className="status-message error canvas-toast" role="alert">
                    <HelpCircle size={13} />
                    <span>{message}</span>
                    <button
                      type="button"
                      className="icon-button toast-dismiss"
                      aria-label="关闭提示"
                      onClick={() => { setError(false); setMessage(""); }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                )}
              </div>
          </section>
          <WorkbenchSash
            side="right"
            hidden={!rightOpen}
            label="调节右侧栏宽度"
            min={PANE_LIMITS.right.min}
            max={PANE_LIMITS.right.max}
            valueNow={effectivePaneWidths.right ?? defaultPaneWidth("right", gridWidth)}
            onDragStart={() => beginSashDrag("right")}
            onDragMove={width => applyLivePaneWidth("right", width)}
            onDragEnd={width => commitPaneWidth("right", width)}
            onDragCancel={() => restorePaneWidth("right")}
            onStep={delta => stepPaneWidth("right", delta)}
            onReset={() => commitPaneWidth("right", null)}
          />
          <aside className="right-panel panel workbench-pane" ref={rightPanelRef} hidden={!rightOpen}>
              <nav className="workspace-tabs" aria-label="右侧面板">
                <button aria-pressed={rightTab === "properties"} onClick={() => setRightTab("properties")}>属性</button>
                <button aria-pressed={rightTab === "planning"} onClick={() => setRightTab("planning")}>线路</button>
                <button aria-pressed={rightTab === "machine"} onClick={() => setRightTab("machine")}>控制</button>
                <button aria-pressed={rightTab === "writing"} onClick={() => setRightTab("writing")}>书写</button>
              </nav>
              <div className="panel-scroll" ref={rightScroll}>
                <div className="workspace-tab-content section selection-properties" hidden={rightTab !== "properties"}>
                  {!paperGuideEditor && preparedDoc && editor.selection.length > 0 && <BatchAssignment document={preparedDoc} selection={editor.selection} disabled={!editPolicy.canEditDocument || !!busy || inkFontOpen} onAssign={assignSelectionToBatch} />}
                  {activeEditor.inspector || <div className="selection-empty"><strong>选区变换</strong><p className="field-note">选中画布路径后调整位置、尺寸与旋转</p></div>}
                </div>
                <div className="workspace-tab-content" hidden={rightTab !== "planning"}>
                {preparedDoc && <Section title={`第 ${canvasPage + 1} 页 · 任务批次`} collapsible defaultOpen><BatchPanel document={preparedDoc} current={currentBatch.id} written={writtenIds} disabled={!editPolicy.canEditDocument || !!busy || inkFontOpen || !!paperWizard} selection={editor.selection} review={batchReview.has(reviewKey)} onSelect={setSelectedBatch} onAssign={assignSelectionToBatch} onChange={changeBatches} onReview={() => { if (editingBlocked()) return; setBatchReview(old => { const next = new Set(old); next.delete(reviewKey); return next; }); }} /></Section>}
                {visibleRoute && routeInspection && <p className="field-note" role="status">第 {routeInspection.index} 笔 · {routeInspection.kind} · ({routeInspection.from.x.toFixed(2)}, {routeInspection.from.y.toFixed(2)}) → ({routeInspection.to.x.toFixed(2)}, {routeInspection.to.y.toFixed(2)}) · {routeInspection.distance.toFixed(2)} mm</p>}
                <Section title="线路规划" collapsible defaultOpen>
                      <div className="action-row">
                        <button className="button" disabled={!!busy || !preparedDoc?.strokes.length} onClick={optimizeRoute}>重新计算走线</button>
                        <button className="button" disabled={machineBusy || !preparedDoc?.strokes.length} onClick={compareRouteOptions}>优化书写对照</button>
                      </div>
                      <fieldset className="panel-fieldset" disabled={machineBusy}>
                        <Toggle checked={optimizeTrajectory} onChange={setOptimizeTrajectory} label="优化轨迹" />
                        <Toggle checked={allowReverse} onChange={setAllowReverse} label="允许调整单条路径方向" />
                      </fieldset>
                      {!!routeStrokeCount && <div className="route-inspector">
                        <label className="field-label" htmlFor="route-stroke-index">定位笔序 · 共 {routeStrokeCount} 笔</label>
                        <div className="route-step-controls">
                          <button className="button" disabled={(routeInspection?.index || 1) <= 1} onClick={() => selectRouteStroke((routeInspection?.index || 1) - 1)}>上一笔</button>
                          <DocumentEditLock.Provider value={false}>
                            <DraftNumberInput id="route-stroke-index" aria-label="定位笔序" type="number" min={1} max={routeStrokeCount} value={routeInspection?.index || 1} onChange={(e) => selectRouteStroke(Number(e.target.value))} />
                          </DocumentEditLock.Provider>
                          <button className="button" onClick={() => selectRouteStroke(routeInspection?.index || 1)}>定位</button>
                          <button className="button" disabled={(routeInspection?.index || 1) >= routeStrokeCount} onClick={() => selectRouteStroke((routeInspection?.index || 1) + 1)}>下一笔</button>
                        </div>
                        {routeInspection && <p className="field-note" role="status">第 {routeInspection.index} 笔 · {routeInspection.kind} · {routeInspection.distance.toFixed(2)} mm</p>}
                      </div>}
                      <p className="field-note" role="status">{route.status === "planning" ? "正在准备走线…" : route.status === "error" ? `走线规划失败：${route.error}` : visibleRoute ? `${optimizeTrajectory ? "轨迹优化" : "原笔顺"}：空移 ${visibleRoute.before_distance_mm.toFixed(1)} → ${visibleRoute.after_distance_mm.toFixed(1)} mm` : "插入素材后准备走线"}</p>
                </Section>
                </div>
                <div className="workspace-tab-content" hidden={rightTab !== "machine"}>
                <Section
                  title="设备连接"
                  collapsible
                  defaultOpen
                  aside={
                    <span
                      className={`small-status connection-badge ${connected ? "online" : ""}`}
                    >
                      <i />
                      {connected ? `${connected} 已连接` : "离线"}
                    </span>
                  }
                >
                  <fieldset disabled={machineBusy} className="panel-fieldset">
                    <Toggle
                      checked={autoConnect}
                      disabled={connecting}
                      onChange={(v) => {
                        setAutoConnect(v);
                        if (v) {
                          autoConnectedOnce.current = true;
                          if (!connected) command({ type: "auto_connect" });
                        }
                      }}
                      label="自动识别连接"
                    />
                  </fieldset>
                  <div className="port-row">
                    <select
                      aria-label="串口"
                      disabled={machineBusy || connecting}
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                    >
                      <option value="">选择设备串口</option>
                      {ports.map((p) => (
                        <option key={p.name} value={p.name}>
                          {p.name}
                          {p.preferred ? " · CH340" : ""} {p.description}
                        </option>
                      ))}
                    </select>
                    <button
                      className="icon-button port-refresh-btn"
                      title="刷新串口"
                      disabled={machineBusy}
                      onClick={() => {
                        if (autoConnect && !connected) autoConnectedOnce.current = false;
                        command({ type: "scan" });
                      }}
                    >
                      <RefreshCw size={15} />
                    </button>
                  </div>
                  <WorkbenchAction
                    action={connected ? "disconnect" : "connect"}
                    disabled={machineBusy || connecting || (!port && !connected)}
                    onClick={() => command(connected ? { type: "disconnect" } : { type: "connect", port })}
                  />
                  {(recovering || connectionError || (!connected && jobLocked)) && (
                    <div className="recover-card">
                      <button
                        className="button full"
                        disabled={!port || connecting || recovering || positioning || !!connected && running}
                        onClick={recoverConnection}
                      >
                        {recovering ? (
                          <LoaderCircle className="spin" size={15} />
                        ) : (
                          <RefreshCw size={15} />
                        )}
                        清除旧任务并恢复连接
                      </button>
                      <p>
                        清除旧任务、恢复连接并自动抬笔后，可重新开始。
                      </p>
                    </div>
                  )}
                  <div className="protocol-note">
                    <span /> GRBL 1.1 <span className="middle-dot" /> 115200
                    baud
                  </div>
                </Section>
                <Section title="手动控制" collapsible defaultOpen>
                  <div className="speed-row manual-speed-row">
                    <span>
                      <i className="speed-dot travel" />
                      移动速度
                    </span>
                    <div className="inline-number">
                      <DraftNumberInput
                        aria-label="移动速度"
                        type="number"
                        positive
                        value={travelFeed}
                        disabled={machineBusy}
                        onChange={(e) => setTravelFeed(Number(e.target.value))}
                      />
                      <small>mm/min</small>
                    </div>
                  </div>

                  <div className="jog-layout">
                    <div className="jog-pad">
                      <button
                        className="jog up"
                        disabled={!canJog}
                        onClick={() =>
                          command({
                            type: "jog",
                            x: 0,
                            y: jogStep,
                            feed: travelFeed,
                          })
                        }
                      >
                        <ArrowUp size={17} />
                      </button>
                      <button
                        className="jog left"
                        disabled={!canJog}
                        onClick={() =>
                          command({
                            type: "jog",
                            x: -jogStep,
                            y: 0,
                            feed: travelFeed,
                          })
                        }
                      >
                        <ArrowLeft size={17} />
                      </button>
                      <div className="jog-center">XY</div>
                      <button
                        className="jog right"
                        disabled={!canJog}
                        onClick={() =>
                          command({
                            type: "jog",
                            x: jogStep,
                            y: 0,
                            feed: travelFeed,
                          })
                        }
                      >
                        <ArrowRight size={17} />
                      </button>
                      <button
                        className="jog down"
                        disabled={!canJog}
                        onClick={() =>
                          command({
                            type: "jog",
                            x: 0,
                            y: -jogStep,
                            feed: travelFeed,
                          })
                        }
                      >
                        <ArrowDown size={17} />
                      </button>
                    </div>
                    <div className="jog-step">
                      <span>移动步长</span>
                      <select
                        aria-label="移动步长"
                        disabled={machineBusy}
                        value={jogStep}
                        onChange={(e) => setJogStep(Number(e.target.value))}
                      >
                        {[0.1, 0.5, 1, 5, 10].map((n) => (
                          <option key={n} value={n}>
                            {n} mm
                          </option>
                        ))}
                      </select>
                      <small>方向键点动 · Shift ×2</small>
                    </div>
                  </div>
                  <div className="pen-buttons">
                    <button
                      className="button"
                      disabled={!canPen}
                      onClick={() => command({ type: "pen_up" })}
                    >
                      <ArrowUp size={14} />
                      抬笔 <small>Z0</small>
                    </button>
                    <button
                      className="button"
                      disabled={!canPen}
                      onClick={() => command({ type: "pen_down", depth: zDown })}
                    >
                      <ArrowDown size={14} />
                      落笔 <small>Z{zDown}</small>
                    </button>
                  </div>
                </Section>
                <Section title="指定位置与电动返回" collapsible defaultOpen={false}>
                    <button className="button full" disabled={!canJog || !!busy || registrationLocked || !!paperWizard} title="先将笔尖对准定位点1；点击后自动抬笔并确认对位，不移动 XY" onClick={() => void alignTipToFirstPoint()}>将笔尖设定在定位点1</button>
                  <fieldset
                    className="calibration-controls"
                    disabled={machineBusy || !!busy || registrationLocked || !confirmedOrigin}
                  >
                    <div className="calibration-grid">
                      <CanvasNumber
                        label="软件机器 X"
                        ariaLabel="目标画布X"
                        value={targetCanvasX}
                        onChange={setTargetCanvasX}
                      />
                      <CanvasNumber
                        label="软件机器 Y"
                        ariaLabel="目标画布Y"
                        value={targetCanvasY}
                        onChange={setTargetCanvasY}
                      />
                    </div>
                    <div className="action-row">
                      <button
                        className="button"
                        disabled={!canJog || !confirmedOrigin}
                        onClick={() =>
                          issuePositioning({
                            type: "move_to",
                            canvas_x: scene.inverse({ x: targetCanvasX, y: targetCanvasY }).x,
                            canvas_y: scene.inverse({ x: targetCanvasX, y: targetCanvasY }).y,
                            feed: travelFeed,
                          })
                        }
                      >
                        移动到指定点
                      </button>
                      <button
                        className="button"
                        disabled={!canJog || !confirmedOrigin}
                        onClick={() =>
                          issuePositioning({ type: "return_origin" })
                        }
                      >
                        返回定位点1
                      </button>
                    </div>
                  </fieldset>
                </Section>
                </div>
                <div className="workspace-tab-content" hidden={rightTab !== "writing"}>
                <Section title="书写参数" collapsible defaultOpen>
                  <div className="speed-row">
                    <span>
                      <i className="speed-dot ink" />
                      描线速率
                    </span>
                    <div className="inline-number">
                      <DraftNumberInput
                        aria-label="描线速率"
                        type="number"
                        positive
                        value={feed}
                        disabled={machineBusy}
                        onChange={(e) => setFeed(Number(e.target.value))}
                      />
                      <small>mm/min</small>
                    </div>
                  </div>
                  <div className="speed-row">
                    <span>
                      <i className="speed-dot z" />Z 速率
                    </span>
                    <div className="inline-number">
                      <DraftNumberInput
                        aria-label="Z速率"
                        type="number"
                        positive
                        value={zFeed}
                        disabled={machineBusy}
                        onChange={(e) => setZFeed(Number(e.target.value))}
                      />
                      <small>mm/min</small>
                    </div>
                  </div>
                  <div className="speed-row">
                    <span>落笔下探</span>
                    <div className="inline-number">
                      <DraftNumberInput aria-label="落笔下探" type="number" min={2} max={10} step={0.5} value={zDown} disabled={machineBusy} onChange={(e) => setZDown(Number(e.target.value))} />
                      <small>mm</small>
                    </div>
                  </div>
                  <p className="field-note">范围 2–10 mm（默认 4 mm），不修改固件</p>
                </Section>
                </div>
              </div>
              <div className="task-fixed">
                <Section
                  title="任务控制"
                  aside={
                    !running && !calibrationActive && !needsPaperCalibration ? (
                      <button
                        type="button"
                        className="text-button"
                        disabled={machineBusy || !!busy || inkFontOpen || !connected}
                        onClick={openCalibrationConsole}
                      >
                        纸面校准
                      </button>
                    ) : undefined
                  }
                >
                  <button className="text-button task-batch-summary" title="在线路中查看当前批次" onClick={() => {
                    setRightOpen(true); setRightTab("planning");
                    requestAnimationFrame(() => {
                      const item = window.document.querySelector<HTMLButtonElement>('.batch-item[aria-pressed="true"]');
                      item?.scrollIntoView?.({ block: "nearest" }); item?.focus({ preventScroll: true });
                    });
                  }}>第 {canvasPage + 1} 页 · 第 {Math.max(1, pageBatches.findIndex(b => b.id === currentBatch.id) + 1)} / {pageBatches.length || 1} 批 · {currentBatch.name}</button>
                  <button
                    className="button full action-tile code-button"
                    disabled={!document || !!busy}
                    onClick={sourceCode}
                  >
                    <Code2 size={15} />
                    <span>预览 CNC / G-code</span>
                    <ChevronRight size={14} />
                  </button>
                  {calibrationActive && (
                    <div className="task-progress-block">
                      <div className="task-progress-top">
                        <span className="task-progress-label" role={regController.active ? "status" : undefined}>
                          校准第 {regController.currentStep} / {regController.totalSteps} 步
                        </span>
                        {positioning ? (
                          <button
                            type="button"
                            className="text-button task-cancel-muted"
                            title="停止"
                            disabled={!connected}
                            onClick={stopJob}
                          >
                            取消
                          </button>
                        ) : regController.active ? (
                          <button
                            type="button"
                            className="text-button task-cancel-muted"
                            onClick={() => void regController.cancel()}
                          >
                            退出校准
                          </button>
                        ) : (
                          !(paperWizard && paperStage === 3) && (
                            <button
                              type="button"
                              className="text-button task-cancel-muted"
                              onClick={() => setCalibrationOpen(false)}
                            >
                              取消
                            </button>
                          )
                        )}
                      </div>
                      <progress
                        className="task-progress-bar"
                        value={regController.currentStep}
                        max={regController.totalSteps}
                      />
                      {!regController.valid && (
                        <p role="alert" className="field-note">
                          {regController.threePoints
                            ? "三点须在纸面内，间距至少 100 mm 且不共线。"
                            : "两点须位于纸面内，间距至少 100 mm。"}
                        </p>
                      )}
                    </div>
                  )}
                  {running && (
                    <div className="task-progress-block">
                      <div className="task-progress-top">
                        <span className="task-progress-label">
                          {paused ? "已暂停" : "书写进度"}
                          {progress.total > 0 && (
                            <>
                              {" "}
                              <strong>{Math.round((progress.sent / progress.total) * 100)}%</strong>
                              <small>
                                （{progress.sent} / {progress.total}）
                              </small>
                            </>
                          )}
                        </span>
                        <button
                          type="button"
                          className="text-button task-cancel-muted"
                          title="停止"
                          disabled={!connected}
                          onClick={stopJob}
                        >
                          取消
                        </button>
                      </div>
                      <progress
                        className="task-progress-bar"
                        value={progress.total > 0 ? progress.sent : 0}
                        max={progress.total > 0 ? progress.total : 1}
                      />
                    </div>
                  )}
                  {!running && (positioning || jobLocked) && !calibrationActive && (
                    <div className="task-progress-block">
                      <div className="task-progress-top">
                        <span className="task-progress-label">
                          {positioning ? "正在移动…" : "正在准备任务…"}
                        </span>
                        <button
                          type="button"
                          className="text-button task-cancel-muted"
                          title="停止"
                          disabled={!connected}
                          onClick={stopJob}
                        >
                          取消
                        </button>
                      </div>
                      <progress className="task-progress-bar indeterminate" />
                    </div>
                  )}
                  {runReason && !running && !needsPaperCalibration && !calibrationActive && !noPendingInk && (
                    <div className="run-readiness">
                      <span className="run-readiness-text"><i />{runReason}</span>
                      <span className="run-readiness-actions">
                        {!connected && <button onClick={() => { setRightOpen(true); setRightTab("machine"); }}>连接设备</button>}
                        {batchReview.has(reviewKey) && (
                          <button onClick={() => { setRightOpen(true); setRightTab("planning"); }}>
                            去核对
                          </button>
                        )}
                        {canPen &&
                          positionKnown &&
                          Math.abs(status.position![2]) > 0.05 && (
                            <button onClick={() => command({ type: "pen_up" })}>
                              抬笔 Z0
                            </button>
                          )}
                        {exceeds && document && (
                          <button
                            disabled={!!busy || inkFontOpen}
                            onClick={fitToPage}
                          >
                            适配画布
                          </button>
                        )}
                      </span>
                    </div>
                  )}
                </Section>
              </div>
              <div className="right-action">
                {calibrationActive ? (
                  <RegistrationPrimaryButton controller={regController} />
                ) : running ? (
                  <WorkbenchAction
                    action={paused ? "resume" : "pause"}
                    onClick={() => command({ type: paused ? "resume" : "pause" })}
                  />
                ) : needsPaperCalibration ? (
                  <WorkbenchAction
                    action="calibrate"
                    disabled={machineBusy || !!busy || inkFontOpen}
                    onClick={openCalibrationConsole}
                  />
                ) : (
                  <div
                    className="start-action-wrap"
                    data-tip={!canRun && runReason ? runReason : undefined}
                    onMouseEnter={(e) => { if (!canRun && runReason) showToolbarTip(e.currentTarget, e.currentTarget); }}
                    onMouseLeave={() => setToolbarTip(null)}
                    onClick={(e) => { if (!canRun && runReason) showToolbarTip(e.currentTarget, e.currentTarget); }}
                  >
                    <WorkbenchAction action="start" disabled={!canRun} onClick={start} />
                  </div>
                )}
              </div>
          </aside>
        </main>
        <footer
            className="statusbar"
            onMouseMove={(e) => showToolbarTip(e.currentTarget, e.target, e.clientX, e.clientY)}
            onMouseLeave={() => setToolbarTip(null)}
            onFocusCapture={(e) => showToolbarTip(e.currentTarget, e.target)}
            onBlurCapture={() => setToolbarTip(null)}
          >
            <div className="view-rotation" role="group" aria-label="纸张摆放方向">
              <button className="icon-button" title="画布逆时针旋转 90°" aria-label="画布逆时针旋转 90°" data-tip="画布逆时针旋转 90°" disabled={machineBusy || !!busy || registrationLocked || !!paperWizard} onClick={() => void changePaperAngle(viewRotation - 90)}><RotateCcw size={14} /></button>
              <DraftNumberInput aria-label="画布旋转角度" title="纸张相对机器的摆放角度；修改后需重新对位" data-tip="画布旋转角度 (°)" type="number" value={viewRotation} disabled={machineBusy || !!busy || registrationLocked || !!paperWizard} step={1} onChange={event => void changePaperAngle(Number(event.target.value))} />
              <span className="view-rotation-deg">°</span>
              <button className="icon-button" title="画布顺时针旋转 90°" aria-label="画布顺时针旋转 90°" data-tip="画布顺时针旋转 90°" disabled={machineBusy || !!busy || registrationLocked || !!paperWizard} onClick={() => void changePaperAngle(viewRotation + 90)}><RotateCw size={14} /></button>
            </div>
            <div className="statusbar-center">
              <PageNavigation page={canvasPage} count={canvasPageCount} width={template.width_mm} height={template.height_mm} disabled={!editPolicy.canEditDocument || !!paperWizard} onPage={switchCanvasPage} onAdd={addPage} />
            </div>
            <div className="zoom-control" role="group" aria-label="视图缩放">
              <button
                className="icon-button"
                title="缩小"
                aria-label="缩小"
                data-tip="缩小视图 (Ctrl+-)"
                onClick={() => setZoom((z) => Math.max(0.3, z - 0.1))}
              >
                <Minus size={14} />
              </button>
              <select className="zoom-value" aria-label="画布缩放比例" title="画布缩放比例（Ctrl＋滚轮）" data-tip="画布视图缩放 (Ctrl+滚轮)" value={Math.round(zoom * 100)} onChange={event => event.target.value === "fit" ? fitPaper() : setZoom(Number(event.target.value) / 100)}>
                <option value="fit">适应画布</option>
                {![30, 50, 75, 100, 125, 150, 200, 300, 400, 800].includes(Math.round(zoom * 100)) && <option value={Math.round(zoom * 100)}>{Math.round(zoom * 100)}%</option>}
                {[30, 50, 75, 100, 125, 150, 200, 300, 400, 800].map(percent => <option key={percent} value={percent}>{percent}%</option>)}
              </select>
              <button
                className="icon-button"
                title="放大"
                aria-label="放大"
                data-tip="放大视图 (Ctrl++)"
                onClick={() => setZoom((z) => Math.min(8, z + 0.1))}
              >
                <Plus size={14} />
              </button>
            </div>
        </footer>
        {files.confirmation}
        {activeEditor.contextMenu}
        {layoutDialog && <LayoutPagesDialog pages={snapshotLayoutPages()} layout={currentLayout} currentPage={canvasPage} disabled={machineBusy || !!busy || registrationLocked} onClose={() => setLayoutDialog(false)} onApply={async selected => {
        if (await changeLayout(currentLayout, selected)) { setLayoutDialog(false); notify(`已将版面与比例应用到 ${selected.length} 页`); }
      }} />}
      {modal && (
          <div
            className="modal-overlay"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setModal(null);
            }}
          >
            <div
              className={`modal ${modal === "code" || modal === "logs" || modal === "comparison" || modal === "route-comparison" || modal === "legacy" ? "wide" : ""}`}
              role="dialog"
              aria-modal="true"
            >
              <div className="modal-heading">
                <div>
                  <h2>
                    {modal === "route-comparison" ? "优化书写对照" : modal === "code"
                      ? "CNC / G-code 源码"
                      : modal === "logs"
                        ? "通信日志"
                        : modal === "settings"
                          ? "转换工具设置"
                          : modal === "templates"
                            ? "我的模板库"
                            : modal === "comparison"
                              ? "AutoTrace 参数对照"
                              : modal === "legacy"
                                ? "选择原版 gfont 字体"
                                : "使用说明"}
                  </h2>
                </div>
                <button
                  className="icon-button"
                  title="关闭"
                  onClick={() => setModal(null)}
                >
                  <X size={20} />
                </button>
              </div>
              <fieldset
                className="modal-fieldset"
                disabled={
                  machineBusy && !["logs", "code", "help"].includes(modal)
                }
              >
                {modal === "route-comparison" && <RouteComparison
                  result={routeComparison?.result || null} pending={routeComparisonPending}
                  error={routeComparisonError} stale={!!routeComparison && routeComparison.key !== routeComparisonKey}
                  locked={machineBusy} onRefresh={compareRouteOptions} onApply={applyRouteVariant}
                  options={{ trajectoryEnabled: optimizeTrajectory, allowGap: allowWritingGap, maxGap: maxWritingGap, deduplicate: deduplicateWriting, onAllowGap: setAllowWritingGap, onMaxGap: setMaxWritingGap, onDeduplicate: setDeduplicateWriting }}
                />}
                {modal === "comparison" && (
                  <>
                    <p className="modal-description">
                      按当前上传的 PDF、第 {options.page}{" "}
                      页实际生成四组中心线轨迹，不使用历史样本图片。更改文件、页码或参数后需重新生成。
                    </p>
                    <div className="comparison-source">
                      <FileText size={17} />
                      <div>
                        <strong>
                          {source && /\.pdf$/i.test(source)
                            ? fileName(source)
                            : "尚未选择 PDF"}
                        </strong>
                        <span>
                          第 {options.page} 页 · {options.dpi} dpi · 展平容差{" "}
                          {options.tolerance_mm} mm
                        </span>
                      </div>
                      <button
                        className="button primary"
                        disabled={
                          comparing || !source || !/\.pdf$/i.test(source)
                        }
                        onClick={compareCurrentPdf}
                      >
                        {comparing ? (
                          <LoaderCircle className="spin" size={15} />
                        ) : (
                          <RefreshCw size={15} />
                        )}{" "}
                        {comparing ? "正在生成真实走线…" : "生成当前页面对照"}
                      </button>
                    </div>
                    {comparisonError && (
                      <div className="inline-error">{comparisonError}</div>
                    )}
                    {!comparisonVariants.length && !comparing && (
                      <div className="comparison-empty">
                        <Layers3 size={30} />
                        <strong>
                          {source && /\.pdf$/i.test(source)
                            ? "当前参数尚未生成对照"
                            : "请先上传 PDF"}
                        </strong>
                        <p>
                          {source && /\.pdf$/i.test(source)
                            ? "点击生成后，显示同源、同页的实际拟合路径。"
                            : "在左侧导入区打开 PDF 后，再查看这一页的参数差异。"}
                        </p>
                      </div>
                    )}
                    {comparing && (
                      <div className="comparison-empty">
                        <LoaderCircle className="spin" size={30} />
                        <strong>后台生成中心线轨迹</strong>
                        <p>
                          将分别运行 128 默认、180 默认、180
                          保守及当前参数，完成后显示真实路径。
                        </p>
                      </div>
                    )}
                    <div className="variant-grid">
                      {comparisonVariants.map((v, i) => (
                        <article
                          className="variant-card"
                          key={`${v.source}-${v.page}-${i}`}
                        >
                          <header>
                            <div>
                              <small>
                                第 {v.page} 页 · {fileName(v.source)}
                              </small>
                              <h3>{v.label}</h3>
                            </div>
                            <button
                              className="text-button"
                              onClick={() => {
                                setOptions(v.options);
                                setCustomFit(i === 3);
                                setDocument(v.document);
                                setScale(1);
                                setModal(null);
                                notify(`已采用 ${v.label} 的实际走线路径`);
                              }}
                            >
                              采用此路径 <ArrowRight size={12} />
                            </button>
                          </header>
                          <TrajectoryPreview document={v.document} />
                          <div className="variant-parameters">
                            <span>阈值 {v.options.threshold}</span>
                            <span>预平滑 {v.options.filter_iterations} 次</span>
                            <span>拟合 {v.options.error_threshold} px</span>
                            <span>直线 {v.options.line_threshold} px</span>
                            <span>去斑 {v.options.despeckle_level}</span>
                          </div>
                        </article>
                      ))}
                    </div>
                    <details className="parameter-notes">
                      <summary>这些参数如何影响走线</summary>
                      <p>
                        128 默认和 180 默认均采用预平滑 4 次、曲线拟合 2
                        px、直线判定 1 px。180
                        保守采用无预平滑、曲线与直线误差均为 0.5
                        px。阈值增大可能保留浅墨，也可能引入噪声；更平滑不代表没有漏笔。拟合误差以
                        px 计，路径展平误差以 mm 计。2026-10-25
                        实写中用户评价阈值 180
                        较好，但默认与保守拟合仍同时保留。
                      </p>
                    </details>
                  </>
                )}
                {privateGfont && modal === "legacy" && (
                  <>
                    {error && <div className="inline-error">{message}</div>}
                    <p className="modal-description">
                      直接读取原版 gfont
                      字形与笔顺。可以选择多种字体，按可覆盖字符的权重组合；实际预览生成后冻结选字方案。
                    </p>
                    <div className="legacy-modal-toolbar">
                      <input
                        className="text-input"
                        placeholder="搜索字体名称、作者或文件名"
                        value={legacySearch}
                        onChange={(e) => setLegacySearch(e.target.value)}
                      />
                      <button
                        className="button"
                        disabled={!!busy}
                        onClick={importLegacyFonts}
                      >
                        <Upload size={15} />
                        导入 .gfont
                      </button>
                      <button
                        className="icon-button bordered"
                        title="刷新原版字体"
                        onClick={() =>
                          work("读取原版字体", async () =>
                            setLegacyFonts(
                              await call<LegacyFont[]>("list_legacy_fonts"),
                            ),
                          )
                        }
                      >
                        <RefreshCw size={16} />
                      </button>
                    </div>
                    <div className="legacy-browser">
                      <div className="legacy-font-list">
                        {legacyFonts
                          .filter((f) =>
                            `${f.display} ${f.author} ${f.path}`
                              .toLowerCase()
                              .includes(legacySearch.toLowerCase()),
                          )
                          .map((f) => {
                            const selected = draftLegacySelection.find(
                              (s) => s.path === f.path,
                            );
  return (
    <div
                                key={f.path}
                                className={`legacy-font-row ${legacyFocus === f.path ? "focused" : ""}`}
                                onClick={() => setLegacyFocus(f.path)}
                              >
                                <input
                                  type="checkbox"
                                  aria-label={`选中${f.display}`}
                                  checked={!!selected}
                                  onChange={(e) =>
                                    setDraftLegacySelection((v) =>
                                      e.target.checked
                                        ? [...v, { path: f.path, weight: 1 }]
                                        : v.filter((s) => s.path !== f.path),
                                    )
                                  }
                                />
                                <div>
                                  <strong>
                                    {f.display || fileName(f.path)}
                                  </strong>
                                  <small>
                                    {f.count.toLocaleString()} 字 ·{" "}
                                    {f.author || "作者未提供"}
                                  </small>
                                </div>
                                {selected && (
                                  <label className="legacy-weight">
                                    <span>权重</span>
                                    <DraftNumberInput
                                      type="number"
                                      min={0.01}
                                      max={1000}
                                      step={0.1}
                                      value={selected.weight}
                                      onChange={(e) =>
                                        setDraftLegacySelection((v) =>
                                          v.map((s) =>
                                            s.path === f.path
                                              ? {
                                                  ...s,
                                                  weight: Math.min(
                                                    1000,
                                                    Math.max(
                                                      0.01,
                                                      Number(e.target.value) ||
                                                        0.01,
                                                    ),
                                                  ),
                                                }
                                              : s,
                                          ),
                                        )
                                      }
                                    />
                                  </label>
                                )}
                                <button className="icon-button danger-icon" disabled={!!busy || machineBusy} title="从字体库删除" aria-label={`删除字体：${f.display || fileName(f.path)}`} onClick={e => { e.stopPropagation(); void deleteLegacyFont(f); }}><Trash2 size={16} /></button>
                              </div>
                            );
                          })}
                        {!legacyFonts.length && (
                          <div className="comparison-empty">
                            <BookOpen size={25} />
                            <strong>尚未读取到原版字体</strong>
                            <p>导入本地 .gfont，或刷新字体目录。</p>
                          </div>
                        )}
                      </div>
                      <div className="legacy-font-detail">
                        {focusedLegacy ? (
                          <>
                            <h3>
                              {focusedLegacy.display ||
                                fileName(focusedLegacy.path)}
                            </h3>
                            <p>
                              {focusedLegacy.description || "此字体未提供描述"}
                            </p>
                            <div className="legacy-metadata">
                              <span>
                                格式版本<strong>{focusedLegacy.version}</strong>
                              </span>
                              <span>
                                字形数量
                                <strong>
                                  {focusedLegacy.count.toLocaleString()}
                                </strong>
                              </span>
                              <span>
                                原始字框<strong>{focusedLegacy.size}</strong>
                              </span>
                              <span>
                                作者
                                <strong>
                                  {focusedLegacy.author || "未提供"}
                                </strong>
                              </span>
                            </div>
                            {legacyPreview ? (
                              <TrajectoryPreview
                                key={focusedLegacy.path}
                                document={legacyPreview}
                                height={220}
                              />
                            ) : (
                              <div className="legacy-preview-empty">
                                原字体没有预览路径
                              </div>
                            )}
                            <p className="legacy-path">{focusedLegacy.path}</p>
                          </>
                        ) : (
                          <div className="comparison-empty">
                            <Type size={27} />
                            <p>点击字体查看真实元数据和路径预览</p>
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="legacy-confirm">
                      <span>
                        已选择 <strong>{draftLegacySelection.length}</strong>{" "}
                        种字体 · 权重合计{" "}
                        {draftLegacySelection
                          .reduce((sum, f) => sum + f.weight, 0)
                          .toFixed(2)}
                      </span>
                      <button className="button" onClick={() => setModal(null)}>
                        取消
                      </button>
                      <button
                        className="button primary"
                        disabled={!draftLegacySelection.length || !!busy}
                        onClick={() => {
                          setLegacySelection(
                            draftLegacySelection.map((s) => ({ ...s })),
                          );
                          setFontMode("legacy");
                          setDocument(null);
                          setLegacyMissing([]);
                          setLegacyChoices([]);
                          setModal(null);
                          notify(
                            `已选择 ${draftLegacySelection.length} 种原版字体，请生成真实文字预览`,
                          );
                        }}
                      >
                        <Check size={16} />
                        确认选择
                      </button>
                    </div>
                  </>
                )}
                {modal === "code" && (
                  <>
                    <p className="modal-description">
                      源码对应当前路径与速率。未进行纸面校准时从当前笔尖起写；完成两点/三点校准后按固定画布位置书写。Z 使用绝对坐标。
                    </p>
                    <div className="modal-actions">
                      <button
                        className="button"
                        onClick={() =>
                          navigator.clipboard
                            .writeText(code)
                            .then(() => notify("源码已复制"))
                            .catch((e) => notify(String(e), true))
                        }
                      >
                        <Copy size={15} />
                        复制源码
                      </button>
                      <button
                        className="button"
                        onClick={() => exportFile("gcode")}
                      >
                        <Download size={15} />
                        导出 .gcode
                      </button>
                      <button
                        className="button"
                        onClick={() => exportFile("json")}
                      >
                        <FileText size={15} />
                        导出轨迹 JSON
                      </button>
                      <button className="button" onClick={sourceCode}>
                        <RefreshCw size={15} />
                        刷新
                      </button>
                    </div>
                    <pre className="code-view">{code}</pre>
                    <p className="field-note">
                      只读预览；不提供任意 G-code 编辑发送。
                    </p>
                  </>
                )}
                {modal === "logs" && (
                  <>
                    <p className="modal-description">
                      真实串口通信和操作记录；浏览器预览不会产生设备数据。
                    </p>
                    <div className="modal-actions">
                      <button
                        className="button"
                        disabled={!logs.length}
                        onClick={() =>
                          navigator.clipboard
                            .writeText(logs.join("\n"))
                            .then(() => {
                              setMessage("通信日志已复制");
                              setError(false);
                            })
                            .catch((e) => notify(String(e), true))
                        }
                      >
                        <Copy size={15} />
                        复制通信日志
                      </button>
                    </div>
                    <pre className="code-view log-view">
                      {logs.length ? logs.join("\n") : "暂无通信记录"}
                    </pre>
                  </>
                )}
                {modal === "settings" && (
                  <div className="settings-panels">
                    <section className="settings-panel">
                      <h3 className="settings-panel-title">机器方向</h3>
                      <Toggle label="X/Y 轴对调" checked={swapXY} onChange={changeSwapXY} disabled={!!connected || connecting || machineBusy} />
                      <p className="field-note">按机型交换控制器的 X/Y 轴，书写和点动方向一起调整。请断开连接后修改，再重新校准。</p>
                    </section>
                    <section className="settings-panel">
                      <h3 className="settings-panel-title">转换工具</h3>
                      <p className="settings-panel-note">SVG 原生解析；PDF、图片与字体中心线转换使用本机 Python 与 AutoTrace。</p>
                      <Field label="Python 可执行文件">
                        <input
                          className="text-input"
                          value={options.python_path}
                          onChange={(e) =>
                            setOptions((o) => ({
                              ...o,
                              python_path: e.target.value,
                            }))
                          }
                        />
                      </Field>
                      <Field label="AutoTrace 可执行文件">
                        <div className="path-input">
                          <input
                            value={options.autotrace_path}
                            placeholder="选择 autotrace.exe"
                            onChange={(e) =>
                              setOptions((o) => ({
                                ...o,
                                autotrace_path: e.target.value,
                              }))
                            }
                          />
                          <button
                            className="icon-button"
                            aria-label="选择 AutoTrace 可执行文件"
                            onClick={async () => {
                              try {
                                const p = await open({
                                  multiple: false,
                                  filters: [
                                    { name: "可执行文件", extensions: ["exe"] },
                                  ],
                                });
                                if (typeof p === "string")
                                  setOptions((o) => ({
                                    ...o,
                                    autotrace_path: p,
                                  }));
                              } catch (e) {
                                notify(String(e), true);
                              }
                            }}
                          >
                            <FolderOpen size={17} />
                          </button>
                        </div>
                      </Field>
                    </section>
                    <section className="settings-panel">
                      <h3 className="settings-panel-title">转换参数</h3>
                      <div className="field-grid">
                        <NumberField
                          label="转换分辨率"
                          value={options.dpi}
                          onChange={(v) => setOptions((o) => ({ ...o, dpi: v }))}
                          min={36}
                          max={1200}
                          unit="dpi"
                        />
                        <NumberField
                          label="曲线误差"
                          value={options.tolerance_mm}
                          onChange={(v) =>
                            setOptions((o) => ({ ...o, tolerance_mm: v }))
                          }
                          min={0.005}
                          max={1}
                          step={0.005}
                        />
                      </div>
                    </section>
                    <p className="settings-note settings-saved">
                      <Check size={14} />
                      <span>
                        {settingsSaved ? "已保存到本机，重启后自动恢复。" : "修改后自动保存到本机，重启后自动恢复。"}
                        路径仅用于本机转换，不上传文件，也不更改机器固件。
                      </span>
                    </p>
                  </div>
                )}
                {modal === "templates" && (
                  <>
                    <p className="modal-description">
                      选择版面，或保存你的自定义设置。模板通过开放 JSON
                      格式导入。
                    </p>
                    <div className="template-list">
                      {[
                        initialTemplate,
                        ...templates.filter((t) => t.id !== "custom"),
                      ].map((t) => (
                        <button
                          key={t.id}
                          className={`template-item ${selectedTemplateId === t.id ? "active" : ""}`}
                          onClick={() => {
                            void changeLayout({ ...t, id: currentLayout.id, source: "template" }, sharedPages).then(ok => { if (ok) { setSelectedTemplateId(t.id); setModal(null); } });
                          }}
                        >
                          <div className="mini-page">
                            <span />
                            <span />
                            <span />
                            <span />
                          </div>
                          <div>
                            <strong>{t.name}</strong>
                            <small>
                              {t.width_mm} × {t.height_mm} mm · {t.lines} 行
                            </small>
                            <p>{t.description}</p>
                          </div>
                          {selectedTemplateId === t.id ? (
                            <Check size={18} />
                          ) : (
                            <ChevronRight size={17} />
                          )}
                        </button>
                      ))}
                    </div>
                    <Field label="新模板名称">
                      <input
                        className="text-input"
                        value={template.name}
                        onChange={(e) => updateTemplate("name", e.target.value)}
                      />
                    </Field>
                    <div className="modal-actions">
                      <button className="button" onClick={importTemplate}>
                        <Upload size={15} />
                        导入 JSON
                      </button>
                      <button className="button" onClick={exportTemplate}>
                        <Download size={15} />
                        导出 JSON
                      </button>
                      {selectedTemplateId && !selectedTemplateId.startsWith("builtin-") &&
                        selectedTemplateId !== "custom" && templates.some(t => t.id === selectedTemplateId) && (
                          <button
                            className="button danger"
                            onClick={deleteTemplate}
                          >
                            删除选中
                          </button>
                        )}
                      <button
                        className="button primary"
                        disabled={!!busy}
                        onClick={saveTemplate}
                      >
                        <Save size={15} />
                        保存当前版面
                      </button>
                    </div>
                  </>
                )}
                {modal === "help" && (
                  <div className="help-content">
                    <h3>快捷键</h3>
                    <ul className="shortcut-list">
                      <li><kbd>Ctrl</kbd>+<kbd>Z</kbd> 撤销 · <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> 重做</li>
                      <li><kbd>Ctrl</kbd>+<kbd>A</kbd> 全选 · <kbd>Ctrl</kbd>+<kbd>C</kbd>/<kbd>X</kbd>/<kbd>V</kbd> 复制/剪切/粘贴 · <kbd>Ctrl</kbd>+<kbd>D</kbd> 原位复制</li>
                      <li><kbd>Delete</kbd> 删除选中 · <kbd>Esc</kbd> 取消选择</li>
                      <li><kbd>方向键</kbd> 移动 1mm · <kbd>Shift</kbd>+<kbd>方向键</kbd> 5mm · <kbd>Alt</kbd>+<kbd>方向键</kbd> 0.1mm</li>
                      <li>单击字的空白处选中整字（可直接拖动）；双击笔画也可选中整字；<kbd>Shift</kbd> 加选、<kbd>Alt</kbd> 减选（拖拽框选同样适用）</li>
                      <li><b>右键画布</b>可弹出复制、剪切、粘贴、原位复制、删除、全选等菜单；选中笔画后还有「整理选区」：按书写顺序排序、拼接近端点、删除重复笔画（都可撤销）</li>
                      <li><kbd>Ctrl</kbd>+<kbd>0</kbd> 适应画布 · <kbd>Ctrl</kbd>+<kbd>+</kbd>/<kbd>-</kbd> 缩放 · <kbd>Ctrl</kbd>+滚轮缩放</li>
                      <li><kbd>Ctrl</kbd>+<kbd>S</kbd> 保存 · <kbd>Ctrl</kbd>+<kbd>O</kbd> 打开 · <kbd>Ctrl</kbd>+<kbd>N</kbd> 新建</li>
                      <li><kbd>?</kbd> 打开本说明</li>
                    </ul>
                    <h3>1. 准备书写路径</h3>
                    <p>
                      选择普通 TTF / OTF 字体并生成文字，或导入
                      SVG、PDF、图片、轨迹 JSON。每次插入都会保留已有素材，在同一画布编辑。
                    </p>
                    <h3>2. 调整版面与笔尖</h3>
                    <p>
                      在画布框选后移动、调整尺寸和旋转；素材列表可删除整份素材，撤销可恢复。轨迹优化默认开启，可关闭以保留原笔顺；优化书写可单独比较并选择合并方案。在右侧按笔序定位，可查看选中笔画及书写方向。
                    </p>
                    <h3>3. 连接并书写</h3>
                    <p>
                      扫描并选择串口，等待
                      Idle。开始时自动抬笔；两点或三点纸面校准会自动建立定位点并保留抬笔状态。停止会终止旧任务并保留连接；恢复连接会清除旧任务并抬笔。
                    </p>
                    <div className="settings-note">
                      浏览器模式仅预览界面。文件转换和机器操作请在 Tauri
                      桌面应用中完成。
                    </div>
                  </div>
                )}
              </fieldset>
            </div>
          </div>
        )}
      </fieldset>
      {inkFontOpen && <DocumentEditLock.Provider value={false}><InkFontManager
        privateGfont={privateGfont}
        onClose={() => setInkFontOpen(false)}
        onChanged={() => { void call<GlyphFont[]>("list_glyph_fonts").then(setGlyphFonts).catch(e => notify(String(e))); }}
        renderImport={(pack,onSaved,onCancel) => <InkFontImport pack={pack} onSaved={onSaved} onCancel={onCancel} options={options} />}
      /></DocumentEditLock.Provider>}
      {recovering && (
        <div className="recovery-progress" role="status">
          <LoaderCircle className="spin" size={20} />
          <strong>正在清除旧任务并恢复连接</strong>
          <span>等待控制器恢复并抬笔完成</span>
        </div>
      )}
    </div>
    </DocumentEditLock.Provider>
  );
}
