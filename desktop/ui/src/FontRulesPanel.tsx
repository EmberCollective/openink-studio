import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Download, Minus, Plus, Trash2, Upload, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { DraftNumberInput } from "./DraftNumberInput";
import { boundsOf } from "./editorGeometry";
import { newFontRule, rangeFields, ruleError, scalarFields, validRuleLibrary, type CharacterRule, type FontRule, type FontRuleLibrary } from "./fontRules";

function DualRangeSlider({
  min,
  max,
  step,
  low,
  high,
  label,
  disabled,
  onChange,
}: {
  min: number;
  max: number;
  step: number;
  low: number;
  high: number;
  label: string;
  disabled?: boolean;
  onChange: (nextLow: number, nextHigh: number) => void;
}) {
  const span = Math.max(1e-6, max - min);
  const clampedLow = Math.min(max, Math.max(min, low));
  const clampedHigh = Math.min(max, Math.max(clampedLow, high));
  const leftPct = ((clampedLow - min) / span) * 100;
  const rightPct = ((clampedHigh - min) / span) * 100;
  const midpoint = (min + max) / 2;
  const round = (v: number) => Math.round(v * 100) / 100;
  return (
    <div className="dual-slider" aria-hidden={false}>
      <div className="dual-slider-track">
        <div
          className="dual-slider-fill"
          style={{ left: `${leftPct}%`, width: `${Math.max(0, rightPct - leftPct)}%` }}
        />
      </div>
      <input
        type="range"
        className="dual-slider-thumb dual-slider-low"
        aria-label={`${label}下限滑块`}
        min={min}
        max={max}
        step={step}
        value={clampedLow}
        disabled={disabled}
        style={{ zIndex: clampedLow >= midpoint ? 4 : 3 }}
        onChange={e => {
          const val = round(Number(e.target.value));
          if (Math.abs(clampedHigh - clampedLow) < 1e-6 && val > clampedHigh) {
            onChange(clampedLow, val);
          } else {
            onChange(Math.min(val, clampedHigh), clampedHigh);
          }
        }}
      />
      <input
        type="range"
        className="dual-slider-thumb dual-slider-high"
        aria-label={`${label}上限滑块`}
        min={min}
        max={max}
        step={step}
        value={clampedHigh}
        disabled={disabled}
        style={{ zIndex: clampedLow >= midpoint ? 3 : 4 }}
        onChange={e => {
          const val = round(Number(e.target.value));
          if (Math.abs(clampedHigh - clampedLow) < 1e-6 && val < clampedLow) {
            onChange(val, clampedHigh);
          } else {
            onChange(clampedLow, Math.max(val, clampedLow));
          }
        }}
      />
    </div>
  );
}

function SingleRangeSlider({
  min,
  max,
  step,
  value,
  zero = 0,
  label,
  disabled,
  onChange,
}: {
  min: number;
  max: number;
  step: number;
  value: number;
  zero?: number;
  label: string;
  disabled?: boolean;
  onChange: (next: number) => void;
}) {
  const span = Math.max(1e-6, max - min);
  const clamped = Math.min(max, Math.max(min, value));
  const zeroPct = ((Math.min(max, Math.max(min, zero)) - min) / span) * 100;
  const valPct = ((clamped - min) / span) * 100;
  const fillLeft = Math.min(zeroPct, valPct);
  const fillWidth = Math.abs(valPct - zeroPct);
  const round = (v: number) => Math.round(v * 100) / 100;
  return (
    <div className="dual-slider single-slider">
      <div className="dual-slider-track">
        {min < zero && max > zero && (
          <div className="dual-slider-zero" style={{ left: `${zeroPct}%` }} />
        )}
        <div
          className="dual-slider-fill"
          style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
        />
      </div>
      <input
        type="range"
        className="dual-slider-thumb"
        aria-label={`${label}滑块`}
        min={min}
        max={max}
        step={step}
        value={clamped}
        disabled={disabled}
        onChange={e => onChange(round(Number(e.target.value)))}
      />
    </div>
  );
}

type RulePreview = {
  document: { width_mm: number; height_mm: number; strokes: { x: number; y: number }[][] };
  guides: { start: [number, number]; end: [number, number] }[];
};

const LINE_FIELDS = [
  ["first_offset", "首字随机右移", "mm", 0, 20],
  ["wave_amplitude", "波动振幅", "mm", 0, 20],
  ["wave_length", "波长", "字", 1, 500],
] as const;

const MIN_PREVIEW_ZOOM = 0.5;
const MAX_PREVIEW_ZOOM = 8;
const clampPreviewZoom = (value: number) => Math.min(MAX_PREVIEW_ZOOM, Math.max(MIN_PREVIEW_ZOOM, Math.round(value * 100) / 100));
const displayFieldLabel = (label: string) => label.replace(/（.*）$/, "");
const formatErrorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

export function FontRulesPanel({
  library,
  locked,
  onSave,
  onPreview,
  onClose,
  fonts = [],
  initialText = "山川与远方\n落笔皆有回响",
}: {
  library: FontRuleLibrary;
  locked: boolean;
  onSave: (value: FontRuleLibrary) => void;
  onPreview: (rule: FontRule, seed: number, sample: { font: string; text: string }) => Promise<RulePreview>;
  onClose: () => void;
  fonts?: { id: string; name: string }[];
  initialText?: string;
}) {
  const [sampleFont, setSampleFont] = useState("");
  const [sampleText, setSampleText] = useState(initialText);
  const [draft, setDraft] = useState<FontRule>(() => structuredClone(library.rules.find(r => r.id === library.selected) || newFontRule(crypto.randomUUID())));
  const [target, setTarget] = useState(-1);
  const [inputError, setInputError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<RulePreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [needsFont, setNeedsFont] = useState(false);
  const [retry, setRetry] = useState(0);
  const [ioMessage, setIoMessage] = useState("");
  const [ioFailed, setIoFailed] = useState(false);
  const [ioBusy, setIoBusy] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const seed = useRef(crypto.getRandomValues(new Uint32Array(1))[0]);
  const version = useRef(0);
  const inFlight = useRef(false);
  const autoFallbackTried = useRef(false);
  const fontsRef = useRef(fonts);
  fontsRef.current = fonts;
  const queued = useRef<{ version: number; rule: FontRule; sample: { font: string; text: string } } | null>(null);
  const previewer = useRef(onPreview);
  previewer.current = onPreview;
  const drain = useRef<() => void>(() => {});
  const error = ruleError(draft) || inputError;

  drain.current = () => {
    if (inFlight.current || !queued.current) return;
    const request = queued.current;
    queued.current = null;
    inFlight.current = true;
    let timer: ReturnType<typeof setTimeout>;
    let fellBackToDefaultFont = false;
    // One conversion at a time; edits replace the queued request, never a newer result.
    void Promise.race([
      Promise.resolve().then(() => previewer.current(request.rule, seed.current, request.sample)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("预览等待超时，可重试或减少输入文字")), 30000);
      }),
    ]).then(result => {
      if (version.current === request.version) {
        setPreview(result);
        setPreviewError("");
        setNeedsFont(false);
      }
    }, e => {
      if (version.current !== request.version) return;
      const message = formatErrorMessage(e);
      if (message.includes("请先选择字体")) {
        if (!request.sample.font && fontsRef.current.length > 0 && !autoFallbackTried.current) {
          autoFallbackTried.current = true;
          fellBackToDefaultFont = true;
          setNeedsFont(false);
          setPreviewError("");
          setSampleFont(fontsRef.current[0].id);
          return;
        }
        setPreview(null);
        setPreviewError("");
        setNeedsFont(true);
        return;
      }
      setNeedsFont(false);
      setPreviewError(message);
    }).finally(() => {
      clearTimeout(timer);
      inFlight.current = false;
      if (!fellBackToDefaultFont && version.current === request.version) setPreviewBusy(false);
      drain.current();
    });
  };

  useEffect(() => {
    if (needsFont && !sampleFont && fonts.length > 0 && !autoFallbackTried.current) {
      autoFallbackTried.current = true;
      setNeedsFont(false);
      setSampleFont(fonts[0].id);
    }
  }, [fonts, needsFont, sampleFont]);

  useEffect(() => {
    const current = ++version.current;
    queued.current = null;
    setPreviewError("");
    if (!sampleText.trim()) {
      setPreview(null);
      setPreviewBusy(false);
      return () => { ++version.current; queued.current = null; };
    }
    const shouldPreview = !error && !locked;
    setPreviewBusy(shouldPreview);
    const timer = shouldPreview
      ? setTimeout(() => {
          queued.current = { version: current, rule: draft, sample: { font: sampleFont, text: sampleText } };
          drain.current();
        }, 180)
      : undefined;
    return () => {
      clearTimeout(timer);
      ++version.current;
      queued.current = null;
    };
  }, [draft, error, locked, retry, sampleFont, sampleText]);

  useEffect(() => {
    dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);

  const box = useMemo(() => (preview?.document?.strokes ? boundsOf({ ...preview.document, name: "预览" }) : null), [preview]);
  const hasSvg = !!(preview && box);
  const padding = box ? Math.max(2, Math.min(8, box.height * 0.12)) : 2;
  const viewBox = box
    ? `${box.x - padding} ${box.y - padding} ${Math.max(1, box.width) + 2 * padding} ${Math.max(1, box.height) + 2 * padding}`
    : "0 0 100 100";

  useEffect(() => {
    const el = paperRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (!hasSvg) return;
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.18 : 1 / 1.18;
      setZoom(z => clampPreviewZoom(z * factor));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [hasSvg]);

  const settings = target < 0 ? draft.general : draft.overrides[target].settings;
  const update = (value: CharacterRule) => setDraft(r => (
    target < 0
      ? { ...r, general: value }
      : { ...r, overrides: r.overrides.map((o, i) => (i === target ? { ...o, settings: value } : o)) }
  ));

  const setRangeSetting = (key: typeof rangeFields[number][0], low: number, high: number, fallback: number) => {
    const next = { ...settings };
    const base = target < 0 ? [fallback, fallback] : (draft.general[key] || [fallback, fallback]);
    if (low === base[0] && high === base[1]) delete next[key];
    else next[key] = [low, high];
    update(next);
  };

  const setScalarSetting = (key: typeof scalarFields[number][0], n: number) => {
    const next = { ...settings };
    const base = target < 0 ? 0 : (draft.general[key] ?? 0);
    if (n === base) delete next[key];
    else next[key] = n;
    update(next);
  };

  const number = (value: number, change: (v: number) => void, ariaLabel: string, min: number, max: number, unit: string) => (
    <div className="font-rule-input-box">
      <DraftNumberInput
        aria-label={ariaLabel}
        className="text-input"
        type="number"
        value={value}
        min={min}
        max={max}
        step={0.1}
        onInput={e => {
          const raw = e.currentTarget.value;
          const n = Number(raw);
          if (!raw.trim() || !Number.isFinite(n) || n < min || n > max) {
            setInputError(`${ariaLabel}须在 ${min}～${max} 之间，请完成输入`);
            return;
          }
          setInputError("");
          change(n);
        }}
        onBlur={() => setInputError("")}
        onChange={e => change(Number(e.target.value))}
      />
      <span className="font-rule-unit" aria-hidden="true">{unit}</span>
    </div>
  );

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  function selectRuleSet(id: string) {
    const found = library.rules.find(r => r.id === id);
    if (!found) return;
    setDraft(structuredClone(found));
    setTarget(-1);
    setInputError("");
  }

  function save(copy: boolean) {
    if (error || locked) return;
    const rule = copy ? { ...draft, id: crypto.randomUUID(), name: `${draft.name.slice(0, 70)} 副本` } : draft;
    const rules = library.rules.filter(r => r.id !== rule.id).concat(rule);
    if (rules.length > 50) return;
    onSave({ rules, selected: rule.id });
    onClose();
  }

  async function exportLibrary() {
    if (locked || ioBusy) return;
    setIoBusy(true);
    setIoMessage("");
    setIoFailed(false);
    try {
      const path = await saveDialog({ defaultPath: "字体规则.json", filters: [{ name: "字体规则 JSON", extensions: ["json"] }] });
      if (!path) return;
      await invoke("export_font_rules", { path, library });
      setIoMessage(`已导出 ${library.rules.length} 套规则`);
    } catch (e) {
      setIoFailed(true);
      setIoMessage(formatErrorMessage(e));
    } finally {
      setIoBusy(false);
    }
  }

  async function importLibrary() {
    if (locked || ioBusy) return;
    setIoBusy(true);
    setIoMessage("");
    setIoFailed(false);
    try {
      const picked = await openDialog({ multiple: false, filters: [{ name: "字体规则 JSON", extensions: ["json"] }] });
      if (typeof picked !== "string") return;
      const value = await invoke<FontRuleLibrary>("import_font_rules", { path: picked });
      if (!validRuleLibrary(value)) throw new Error("文件不是有效的字体规则库");
      const merged: FontRuleLibrary = {
        rules: [...value.rules, ...library.rules.filter(r => !value.rules.some(v => v.id === r.id))].slice(0, 50),
        selected: value.selected || library.selected || value.rules[0]?.id || "",
      };
      onSave(merged);
      onClose();
      setIoMessage(`已导入 ${value.rules.length} 套规则`);
    } catch (e) {
      setIoFailed(true);
      setIoMessage(formatErrorMessage(e));
    } finally {
      setIoBusy(false);
    }
  }

  const showRuleSetSelector = library.rules.length > 1 && library.rules.some(r => r.id === draft.id);
  const previewStatus = error
    ? { text: "参数无效", tone: "warn" }
    : locked
      ? { text: "操作中…", tone: "muted" }
      : previewBusy
        ? { text: "更新中…", tone: "busy" }
        : previewError
          ? { text: "预览失败", tone: "error" }
          : { text: "", tone: "" };

  return (
    <dialog ref={dialog} className="font-rules-dialog" aria-labelledby="font-rules-title" onCancel={onClose}>
      <header className="font-rules-header">
        <h2 id="font-rules-title">字体规则</h2>
        <button
          type="button"
          className="icon-button header-ghost font-rules-close"
          aria-label="关闭字体规则"
          title="关闭"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>

      <div className="font-rules-body">
        <nav className="font-rules-list" aria-label="当前规则列表">
          <div className="font-rules-set-header">
            {showRuleSetSelector ? (
              <select
                className="text-input font-rule-set-select"
                aria-label="选择规则集"
                disabled={locked}
                value={draft.id}
                onChange={e => selectRuleSet(e.target.value)}
              >
                {library.rules.map(r => (
                  <option key={r.id} value={r.id}>{r.id === draft.id ? (draft.name || "新规则集") : r.name}</option>
                ))}
              </select>
            ) : (
              <strong className="font-rules-set-title" title={draft.name || "新规则集"}>
                {draft.name || "新规则集"}
              </strong>
            )}
          </div>

          <button
            type="button"
            className="font-rule-nav-item"
            aria-pressed={target === -1}
            onClick={() => { setTarget(-1); setInputError(""); }}
          >
            <span className="font-rule-nav-title">通用规则</span>
          </button>

          <div className="font-rule-nav-divider" />

          {draft.overrides.map((o, i) => {
            const count = Object.keys(o.settings).length;
            return (
              <div className="font-rule-list-item" key={i}>
                <button
                  type="button"
                  className="font-rule-nav-item"
                  title={o.characters || "待填写字符"}
                  aria-pressed={target === i}
                  onClick={() => { setTarget(i); setInputError(""); }}
                >
                  <span className="font-rule-nav-title">{o.characters || "待填写字符"}</span>
                  {count > 0 && <span className="font-rule-nav-count">{count}</span>}
                </button>
                <button
                  type="button"
                  className="icon-button font-rule-delete-btn"
                  disabled={locked}
                  aria-label={`删除字符规则：${o.characters || "待填写字符"}`}
                  title="删除此字符规则"
                  onClick={() => {
                    setDraft(r => ({ ...r, overrides: r.overrides.filter((_, index) => index !== i) }));
                    setTarget(t => (t === i ? -1 : t > i ? t - 1 : t));
                    setInputError("");
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            );
          })}

          <button
            type="button"
            className="font-rule-add-btn"
            disabled={locked || draft.overrides.length >= 100}
            onClick={() => {
              setDraft(r => ({ ...r, overrides: [...r.overrides, { characters: "", settings: {} }] }));
              setTarget(draft.overrides.length);
            }}
          >
            ＋ 字符规则
          </button>
        </nav>

        <fieldset className="font-rules-settings" disabled={locked}>
          <div className="font-rule-settings-heading">
            <strong>{target < 0 ? "通用规则" : "字符规则"}</strong>
            <button
              type="button"
              className="icon-button header-ghost font-rule-reset-btn"
              title={target < 0 ? "恢复通用参数及整行设置，保留规则名称和字符规则" : "清除当前字符的单独设置，恢复沿用通用规则"}
              onClick={() => {
                if (target < 0) setDraft(r => ({ ...newFontRule(r.id, r.name), overrides: r.overrides }));
                else update({});
                setInputError("");
              }}
            >
              恢复默认值
            </button>
          </div>

          <div className="font-rule-meta">
            <label className="font-rule-field scalar font-rule-meta-field">
              <span className="font-rule-label">规则名称</span>
              <input
                className="text-input"
                value={draft.name}
                maxLength={80}
                onChange={e => setDraft(r => ({ ...r, name: e.target.value }))}
              />
            </label>
            {target >= 0 && (
              <label className="font-rule-field scalar font-rule-meta-field">
                <span className="font-rule-label">适用字符</span>
                <input
                  className="text-input"
                  placeholder="输入要单独调整的字符"
                  value={draft.overrides[target].characters}
                  onChange={e => setDraft(r => ({
                    ...r,
                    overrides: r.overrides.map((o, i) => (i === target ? { ...o, characters: e.target.value } : o)),
                  }))}
                />
              </label>
            )}
          </div>

          <div className="font-rule-columns">
            <span>参数</span>
            <span>下限</span>
            <span>区间调节</span>
            <span>上限</span>
          </div>

          <div className="font-rule-rows">
            {rangeFields.map(([key, label, unit, min, max, fallback]) => {
              const value = settings[key] || draft.general[key] || [fallback, fallback];
              const customized = target >= 0 && settings[key] !== undefined;
              const inherited = target >= 0 && !customized;
              const sliderStep = unit === "mm" ? 0.5 : 1;
              return (
                <div className={`font-rule-field range-row${inherited ? " inherited" : ""}${customized ? " customized" : ""}`} key={key}>
                  <div className="font-rule-label-cell">
                    <span className="font-rule-label">
                      {customized && <i className="font-rule-custom-dot" aria-hidden="true" />}
                      {label}
                    </span>
                  </div>
                  {number(value[0], n => setRangeSetting(key, n, value[1], fallback), `${label}下限`, min, max, unit)}
                  <DualRangeSlider
                    min={min}
                    max={max}
                    step={sliderStep}
                    low={value[0]}
                    high={value[1]}
                    label={label}
                    disabled={locked}
                    onChange={(lo, hi) => { setInputError(""); setRangeSetting(key, lo, hi, fallback); }}
                  />
                  {number(value[1], n => setRangeSetting(key, value[0], n, fallback), `${label}上限`, min, max, unit)}
                </div>
              );
            })}

            <div className="font-rule-divider" />

            {scalarFields.map(([key, label, min]) => {
              const shortLabel = displayFieldLabel(label);
              const val = settings[key] ?? draft.general[key] ?? 0;
              const customized = target >= 0 && settings[key] !== undefined;
              const inherited = target >= 0 && !customized;
              return (
                <div className={`font-rule-field scalar-row${inherited ? " inherited" : ""}${customized ? " customized" : ""}`} key={key}>
                  <div className="font-rule-label-cell" title={label}>
                    <span className="font-rule-label">
                      {customized && <i className="font-rule-custom-dot" aria-hidden="true" />}
                      {shortLabel}
                    </span>
                  </div>
                  <SingleRangeSlider
                    min={min}
                    max={20}
                    step={0.5}
                    value={val}
                    zero={0}
                    label={shortLabel}
                    disabled={locked}
                    onChange={n => { setInputError(""); setScalarSetting(key, n); }}
                  />
                  {number(val, n => setScalarSetting(key, n), label, min, 20, "mm")}
                </div>
              );
            })}
          </div>

          {target < 0 && (
            <details className="sub-fold font-rule-line-fold">
              <summary>
                <span>整行设置</span>
                <ChevronRight size={13} />
              </summary>
              <div className="sub-fold-body font-rule-rows">
                {LINE_FIELDS.map(([key, label, unit, min, max]) => (
                  <div className="font-rule-field range-row" key={key}>
                    <span className="font-rule-label" title={key === "wave_amplitude" ? "振幅 0 关闭波动" : undefined}>{label}</span>
                    {number(draft[key][0], n => setDraft(r => ({ ...r, [key]: [n, r[key][1]] })), `${label} / ${unit}下限`, min, max, unit)}
                    <DualRangeSlider
                      min={min}
                      max={max}
                      step={unit === "mm" ? 0.5 : 1}
                      low={draft[key][0]}
                      high={draft[key][1]}
                      label={label}
                      disabled={locked}
                      onChange={(lo, hi) => { setInputError(""); setDraft(r => ({ ...r, [key]: [lo, hi] })); }}
                    />
                    {number(draft[key][1], n => setDraft(r => ({ ...r, [key]: [r[key][0], n] })), `${label} / ${unit}上限`, min, max, unit)}
                  </div>
                ))}
              </div>
            </details>
          )}

          {error && <p role="alert" className="font-rules-inline-alert">{error}</p>}
        </fieldset>

        <section className="font-rules-preview" aria-label="实时文字预览">
          <div className="font-preview-heading">
            <strong>实时预览</strong>
            <span role="status" className={previewStatus.tone ? `font-preview-status ${previewStatus.tone}` : "font-preview-status"}>
              {previewStatus.text}
            </span>
          </div>

          <label className="paper-field">
            预览字体
            <select
              className="text-input"
              value={sampleFont}
              disabled={locked}
              onChange={e => {
                setNeedsFont(false);
                setSampleFont(e.target.value);
              }}
            >
              <option value="">主界面当前字体</option>
              {fonts.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </label>

          <label className="paper-field">
            预览文本
            <textarea
              className="text-input font-preview-textarea"
              rows={3}
              maxLength={2000}
              value={sampleText}
              disabled={locked}
              onChange={e => setSampleText(e.target.value)}
            />
          </label>

          <div className="font-preview-card">
            <div className="font-preview-toolbar">
              <span className="font-preview-legend">
                <i aria-hidden="true" />
                基准线
              </span>
              <div className="font-preview-zoom">
                <button
                  type="button"
                  className="icon-button"
                  aria-label="缩小预览"
                  title="缩小"
                  disabled={!hasSvg || zoom <= MIN_PREVIEW_ZOOM}
                  onClick={() => setZoom(z => clampPreviewZoom(z / 1.25))}
                >
                  <Minus size={13} />
                </button>
                <span className="font-preview-zoom-pct">{Math.round(zoom * 100)}%</span>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="放大预览"
                  title="放大"
                  disabled={!hasSvg || zoom >= MAX_PREVIEW_ZOOM}
                  onClick={() => setZoom(z => clampPreviewZoom(z * 1.25))}
                >
                  <Plus size={13} />
                </button>
                <button
                  type="button"
                  className="icon-button header-ghost font-preview-reset-btn"
                  aria-label="复位预览视图"
                  title="复位视图"
                  disabled={zoom === 1 && pan.x === 0 && pan.y === 0}
                  onClick={resetView}
                >
                  复位
                </button>
              </div>
            </div>

            <div
              ref={paperRef}
              className={`font-preview-paper${hasSvg ? " interactive" : ""}${dragging ? " dragging" : ""}`}
              aria-busy={previewBusy}
              onPointerDown={e => {
                if (!hasSvg || e.button !== 0) return;
                e.currentTarget.setPointerCapture?.(e.pointerId);
                dragRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
                setDragging(true);
              }}
              onPointerMove={e => {
                if (!dragRef.current) return;
                setPan({
                  x: dragRef.current.px + (e.clientX - dragRef.current.x),
                  y: dragRef.current.py + (e.clientY - dragRef.current.y),
                });
              }}
              onPointerUp={() => { dragRef.current = null; setDragging(false); }}
              onPointerCancel={() => { dragRef.current = null; setDragging(false); }}
            >
              {preview && box ? (
                <svg
                  role="img"
                  aria-label="当前字体与规则的真实路径预览，虚线为排字基准线"
                  viewBox={viewBox}
                  preserveAspectRatio="xMidYMid meet"
                  style={{
                    opacity: previewBusy || error || previewError ? 0.45 : 1,
                    transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                    transformOrigin: "center center",
                  }}
                >
                  {preview.guides.map((g, i) => (
                    <line
                      key={i}
                      x1={g.start[0]}
                      y1={g.start[1]}
                      x2={g.end[0]}
                      y2={g.end[1]}
                      stroke="#c8cdd5"
                      strokeWidth={1}
                      vectorEffect="non-scaling-stroke"
                      strokeDasharray="4 4"
                    />
                  ))}
                  {preview.document.strokes.map((stroke, i) => (
                    <polyline
                      key={i}
                      points={stroke.map(p => `${p.x},${p.y}`).join(" ")}
                      fill="none"
                      stroke="#141414"
                      strokeWidth={1.2}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                </svg>
              ) : (
                <p className="font-preview-empty">
                  {!sampleText.trim()
                    ? "输入文字后自动预览"
                    : needsFont
                      ? "请先在上方或主界面选择字体"
                      : previewBusy
                        ? "正在生成预览…"
                        : "暂无预览内容"}
                </p>
              )}
            </div>
          </div>

          {previewError && (
            <div className="font-preview-error" role="alert">
              <span>{previewError}</span>
              <button
                type="button"
                className="icon-button header-ghost font-preview-retry"
                disabled={locked || !!error || previewBusy}
                onClick={() => setRetry(n => n + 1)}
              >
                重试预览
              </button>
            </div>
          )}
        </section>
      </div>

      <footer className="font-rules-footer">
        <div className="font-rules-footer-left">
          <button
            type="button"
            className="icon-button header-ghost font-rules-io-btn"
            disabled={locked || ioBusy}
            onClick={() => void exportLibrary()}
          >
            <Download size={14} />导出规则 JSON
          </button>
          <button
            type="button"
            className="icon-button header-ghost font-rules-io-btn"
            disabled={locked || ioBusy}
            onClick={() => void importLibrary()}
          >
            <Upload size={14} />导入规则 JSON
          </button>
          {ioMessage && (
            <span className={ioFailed ? "font-rules-io-status error" : "font-rules-io-status"} role="status">
              {ioMessage}
            </span>
          )}
        </div>
        <div className="font-rules-footer-right">
          <button
            type="button"
            className="button"
            disabled={!!error || locked || library.rules.length >= 50}
            onClick={() => save(true)}
          >
            另存为新规则集
          </button>
          <button
            type="button"
            className="button primary"
            disabled={!!error || locked || (library.rules.length >= 50 && !library.rules.some(r => r.id === draft.id))}
            onClick={() => save(false)}
          >
            保存并使用
          </button>
        </div>
      </footer>
    </dialog>
  );
}
