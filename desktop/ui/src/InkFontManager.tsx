import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { ArrowDownToLine, Download, FilePlus2, FolderOpen, PenTool, Plus, Search, Trash2, Upload, X } from "lucide-react";
import { InkConfirm, InkGlyphEditor, InkGlyphView } from "./InkGlyphEditor";
import { inkfontDelete, inkfontExport, inkfontImport, inkfontList, inkfontChange, forgetInkUndo, inkfontNormalizeBaseline, inkfontSave, newInkPackage, newInkVariant, pageSize, previewInkText, type InkChange, type InkSummary, type InkVariant } from "./inkfont";
import { useInkGlyphs } from "./useInkGlyphs";
import "./inkfont.css";

const GlyphView = memo(InkGlyphView);

const CharacterCard = memo(function CharacterCard({ first, count, active, select }: {
  first: InkVariant; count: number; active: boolean; select: (character: string) => void;
}) {
  const c = first.character;
  return <button className="button ink-character-card" aria-label={`字符 ${c}，${count} 个字形`} aria-pressed={active} onClick={() => select(c)}>
    <GlyphView variant={first} /><span>{c}<small>{count} 个字形</small></span>
  </button>;
});

// Returning from the editor or preview can remount thousands of cached SVGs.
// Restore the first batch immediately, then yield between the remaining batches.
function useVisiblePages<T>(pages: T[]) {
  const [cap, setCap] = useState(() => pages.length > 1 ? 1 : Infinity);
  const more = cap < pages.length;
  useEffect(() => {
    if (!more) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setCap(cap + 1));
    });
    return () => cancelAnimationFrame(frame);
  }, [cap, more]);
  return pages.slice(0, cap);
}

function CharacterGrid({ pages, count, character, setCharacter }: {
  pages: ReturnType<typeof useInkGlyphs>["pages"]; count: number; character: string; setCharacter: (c: string) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<{ first: number; end: number; columns: number; step: number; gap: number }>();
  const windowed = count > pageSize * 2;
  useLayoutEffect(() => {
    const node = grid.current;
    if (!windowed || !node) return;
    // Read the actual CSS grid so zoom and resizing never desync the scroll track.
    const measure = () => {
      const card = node.querySelector(".ink-character-card");
      if (!card) return;
      const style = window.getComputedStyle(node);
      const columns = style.gridTemplateColumns.split(" ").length;
      const gap = parseFloat(style.rowGap);
      const step = card.getBoundingClientRect().height + gap;
      if (!step) return;
      // Extra rows on either side keep normal Tab navigation and scrolling continuous.
      const first = Math.max(0, Math.floor(node.scrollTop / step) - 8);
      const end = Math.ceil((node.scrollTop + node.clientHeight) / step) + 8;
      setRows(old => old && old.first === first && old.end === end && old.columns === columns &&
        old.step === step && old.gap === gap ? old : { first, end, columns, step, gap });
    };
    const resize = new ResizeObserver(measure);
    resize.observe(node);
    node.addEventListener("scroll", measure);
    measure();
    return () => { resize.disconnect(); node.removeEventListener("scroll", measure); };
  }, [windowed]);

  const layout = windowed && rows && rows.first * rows.columns < count ? rows : undefined;
  const start = layout ? layout.first * layout.columns : 0;
  const end = Math.min(count, layout ? layout.end * layout.columns : windowed ? pageSize : count);
  const spacer = (items: number) => layout && items > 0 && <div aria-hidden="true"
    style={{ gridColumn: "1 / -1", height: Math.ceil(items / layout.columns) * layout.step - layout.gap }} />;
  const cards = [];
  for (let i = start; i < end; i++) {
    const { first, count: variants } = pages[Math.floor(i / pageSize)][i % pageSize];
    cards.push(<CharacterCard key={first.character} first={first} count={variants} active={first.character === character} select={setCharacter} />);
  }
  return <div className="ink-character-grid" data-loaded={count} ref={grid}>
    {spacer(start)}{cards}{spacer(count - end)}
  </div>;
}

type VariantActions = {
  disabled: boolean;
  edit: (variant: InkVariant) => void;
  remove: (variant: InkVariant) => void;
};

const VariantPage = memo(function VariantPage({ page, offset, disabled, edit, remove }: VariantActions & {
  page: InkVariant[]; offset: number;
}) {
  return <>{page.map((variant, i) => {
    const ordinal = offset + i + 1;
    return <article key={variant.id} className="ink-variant">
      <GlyphView variant={variant} />
      <div>
        <strong>写法 {String(ordinal).padStart(2, "0")}</strong>
        <p className="field-note">{variant.strokes.length} 条笔迹</p>
        <div className="ink-tools">
          <button className="button" disabled={disabled} onClick={() => edit(variant)}>编辑字形</button>
          <button className="icon-button danger-icon" aria-label={`删除写法 ${ordinal}`} title="删除此写法" disabled={disabled} onClick={() => remove(variant)}><Trash2 size={16} /></button>
        </div>
      </div>
    </article>;
  })}</>;
});

function VariantList({ pages, ...actions }: VariantActions & { pages: InkVariant[][] }) {
  const visible = useVisiblePages(pages);
  return <div className="ink-variant-list">
    {visible.map((page, i) => <VariantPage key={i} page={page} offset={i * pageSize} {...actions} />)}
  </div>;
}

export function InkFontManager({ onClose, onChanged, renderImport, initialPackageId, privateGfont = false }: { onClose: () => void; onChanged: () => void; renderImport: (pack: InkSummary, onSaved: (pack: InkSummary) => void, onCancel: () => void) => ReactNode; initialPackageId?: string; privateGfont?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null), loading = useRef(false), mounted = useRef(true);
  const [packages, setPackages] = useState<InkSummary[]>([]), [pack, setPack] = useState<InkSummary | null>(null), [busy, setBusy] = useState("");
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [query, setQuery] = useState(""), [character, setCharacter] = useState("");
  const [editor, setEditor] = useState<InkVariant | null>(null), [importing, setImporting] = useState(false), [newName, setNewName] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; detail: string; action: () => Promise<void> } | null>(null);
  const [tab, setTab] = useState<"characters" | "preview">("characters"), [sample, setSample] = useState(""), [preview, setPreview] = useState<Awaited<ReturnType<typeof previewInkText>> | null>(null);
  const [undo, setUndo] = useState<InkSummary | null>(null);
  const browsing = !editor && !importing && !busy && tab === "characters";
  const { characters, filtered, variantPages, variantCount, pages, loadedCount, loadingMore, showMore } = useInkGlyphs(pack, query, character, browsing, setError);
  useEffect(() => () => { if (undo) void forgetInkUndo(undo).catch(() => {}); }, [undo]);
  async function work(label: string, action: () => Promise<void>) {
    if (loading.current) return;
    loading.current = true; setBusy(label); setError("");
    try { await action(); } catch (e) { if (mounted.current) setError(String(e)); }
    finally { loading.current = false; if (mounted.current) setBusy(""); }
  }
  function select(next: InkSummary) {
    setError("");
    setPack(next); setCharacter(next.characters[0] || ""); setQuery(""); setPreview(null); setUndo(null); setNotice("");
    setSample(next.characters.slice(0, 16).join(""));
  }
  async function refresh(id?: string) {
    if (!(window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) {
      setNotice("浏览器预览模式 · 字库读写请在桌面端使用");
      return;
    }
    const list = await inkfontList(); if (!mounted.current) return;
    setPackages(list);
    const chosen = list.find(p => p.id === id) || list[0];
    if (chosen) select(chosen);
    else { setPack(null); setPreview(null); setUndo(null); }
  }
  useEffect(() => {
    mounted.current = true; const node = dialog.current; node?.showModal();
    void work("读取字包", () => refresh(initialPackageId));
    return () => { mounted.current = false; node?.close(); };
  }, []);
  const persist = useCallback(async (change: InkChange) => {
    if (!pack) throw new Error("字包不存在");
    const saved = await inkfontChange(pack, change);
    setPack(saved); setUndo(change.kind === "remove" ? saved : null); onChanged();
    if (!saved.characters.includes(character)) setCharacter(saved.characters[0] || "");
    setPackages(list => list.map(item => item.id === saved.id ? saved : item));
    return saved;
  }, [pack, character, onChanged]);
  async function importFile() {
    const path = await open({ title: privateGfont ? "导入 OpenInk 字包或转换 gfont" : "导入 OpenInk 字包", filters: [{ name: privateGfont ? "OpenInk 字包 / gfont 字体" : "OpenInk 字包", extensions: privateGfont ? ["inkfont", "gfont"] : ["inkfont"] }] });
    if (typeof path !== "string") return;
    const imported = await inkfontImport(path); onChanged(); await refresh(imported.id);
    setNotice(/\.gfont$/i.test(path) ? `已转换为 OpenInk 字包，共 ${imported.variant_count} 个字形，可编辑或导出。空白与无笔迹字符不入库；全库统一适配字面，保留大小比例和笔顺。` : "字包已导入，保留所有同字写法。");
  }
  async function exportFile() {
    if (!pack) return;
    const path = await save({ title: "导出 OpenInk 字包", defaultPath: `${pack.name.replace(/[<>:"/\\|?*]/g, "_")}.inkfont`, filters: [{ name: "OpenInk 字包", extensions: ["inkfont"] }] });
    if (!path) return;
    await inkfontExport(pack.id, path); setNotice("字包已导出，可备份或导入其他设备。");
  }
  const removeVariant = useCallback((variant?: InkVariant) => {
    if (!pack) return;
    const count = variant ? 1 : variantCount;
    setConfirm({ title: variant ? `删除「${variant.character}」的这个写法？` : `删除「${character}」的全部写法？`, detail: `将从「${pack.name}」移除 ${count} 个字形，已有画布笔迹不变。`, action: async () => {
      await persist({ kind: "remove", character, variant_id: variant?.id });
      setNotice(`已删除 ${count} 个字形，可撤销本次删除。`);
    } });
  }, [pack, character, variantCount, persist]);
  async function savedImport(next: InkSummary) {
    setImporting(false); select(next); setNotice("校准字形已入库，同字的所有写法均保留。"); onChanged();
    await work("刷新字包", async () => setPackages(await inkfontList()));
  }
  return <dialog ref={dialog} className="modal inkfont-dialog" aria-label="OpenInk 字库管理" onCancel={e => { e.preventDefault(); if (!busy && !editor && !importing) onClose(); }}>
    {editor && pack ? <InkGlyphEditor key={editor.id} variant={editor} packName={pack.name} reference={variantPages[0]?.find(v => v.id !== editor.id && v.character === editor.character)} onExit={() => setEditor(null)} onSave={async v => { const next = await persist({ kind: "put", variant: v }); setEditor(null); setCharacter(v.character); setNotice(`「${v.character}」已保存，共 ${next.variant_counts[next.characters.indexOf(v.character)]} 种写法。`); }} />
      : importing && pack ? renderImport(pack, next => void savedImport(next), () => setImporting(false))
      : <div className="ink-manager">
        <header className="ink-header">
          <strong>OpenInk 字库</strong>
          <button className="icon-button" aria-label="关闭字库管理" title="关闭" disabled={!!busy} onClick={onClose}><X size={18} /></button>
        </header>
        <div className="ink-manager-body">
          <aside className="section ink-packages"><h3>我的字包</h3><button className="button" disabled={!!busy} onClick={() => setNewName("我的手写字包")}><Plus size={16} />新建字包</button><div className="ink-package-list">{packages.map(item => <button key={item.id} className="button" aria-pressed={pack?.id === item.id} disabled={!!busy} onClick={() => select(item)}><FolderOpen size={18} /><span>{item.name}</span></button>)}</div><button className="button" disabled={!!busy} onClick={() => void work("导入字包", importFile)}><Upload size={16} />{privateGfont ? "导入 .inkfont / .gfont" : "导入 .inkfont"}</button></aside>
          <main className="ink-main">{pack ? <>
            <div className="ink-package-heading"><h2>{pack.name} <small>.inkfont</small></h2><div className="ink-tools"><button className="button" disabled={!!busy} onClick={() => void work("导出字包", exportFile)}><Download size={16} />导出字包</button><button className="button" disabled={!!busy} title="把字形底部统一到字面高度 75% 的基准线" onClick={() => setConfirm({
              title: `把「${pack.name}」统一到基准线？`,
              detail: `普通字形的底部会对齐到基准线（字面高度 75%），单次平移不超过 3mm。引号、连字符等小符号、g/p/q/y/j 下伸字母，以及位移过大的偏旁部首保持原位。原字包先备份到本机字包目录的 _baseline_backup 中，可随时恢复；已有画布笔迹不受影响。`,
              action: async () => {
                const result = await inkfontNormalizeBaseline(pack.id);
                onChanged();
                await refresh(pack.id);
                setNotice(`已对齐 ${result.adjusted}/${result.total} 个字形（平均位移 ${result.mean_shift_mm.toFixed(2)}mm，最大 ${result.max_shift_mm.toFixed(2)}mm），跳过 ${result.skipped} 个特殊字形。备份：${result.backup}`);
              }
            })}><ArrowDownToLine size={16} />统一到基准线</button><button className="button danger-icon" title="删除整个字包" aria-label="删除整个字包" disabled={!!busy} onClick={() => setConfirm({ title: `删除字包「${pack.name}」？`, detail: `将删除本机此字包的全部 ${pack.variant_count} 个字形。请先导出备份；已有画布笔迹保留。`, action: async () => { await inkfontDelete(pack.id, pack.revision); onChanged(); await refresh(); } })}><Trash2 size={16} />删除字包</button><button className="button primary" disabled={!!busy} onClick={() => setImporting(true)}><FilePlus2 size={16} />向此字包新增</button></div></div>
            <div className="ink-tabs"><button className="button" aria-pressed={tab === "characters"} onClick={() => setTab("characters")}>字符管理</button><button className="button" aria-pressed={tab === "preview"} onClick={() => setTab("preview")}>随机书写预览</button></div>
            {tab === "characters" ? <div className="ink-character-body">
              <section className="section ink-characters">
                <div className="ink-package-heading"><h3>字包中的字符</h3><button className="button" disabled={!!busy} onClick={() => setEditor(newInkVariant())}><PenTool size={15} />手绘新字符</button></div>
                <label className="ink-search"><Search size={16} /><input className="text-input" aria-label="搜索字包中的字符" placeholder="搜索一个字，或输入一句话查找" value={query} onChange={e => setQuery(e.target.value)} /></label>
                <p className="field-note">显示 {loadedCount} / {filtered.length} 个字符{query && ` · 字包共 ${characters.length} 字`}</p>
                <CharacterGrid pages={pages} count={loadedCount} character={character} setCharacter={setCharacter} />
                {loadedCount < filtered.length && (filtered.length > pageSize || !loadingMore) && (
                  <button className="button" disabled={loadingMore} aria-busy={loadingMore} onClick={showMore}>
                    {loadingMore ? "加载中…" : "显示更多字符"}
                  </button>
                )}
                {!filtered.length && <p className="field-note">{query ? "未找到这些字符，清空搜索或继续向字包新增。" : "字包还是空的。导入手写素材，或用画笔创建第一个字形。"}</p>}
              </section>
              <aside className="section ink-variants"><div className="ink-package-heading"><div><small>当前字符</small><h2>{character || "—"}</h2></div><button className="button" disabled={!!busy || !character} onClick={() => setEditor(newInkVariant(character))}><Plus size={15} />再写一个写法</button></div><p className="field-note">每次书写从本字包内随机选一种写法。编辑只影响选中的字形。</p><VariantList key={character} pages={variantPages} disabled={!!busy} edit={setEditor} remove={removeVariant} /><button className="button" disabled={!!busy || !variantPages.length} onClick={() => removeVariant()}>删除此字符的全部写法</button></aside>
            </div> : <section className="section ink-preview"><label>预览文字<textarea className="text-input" rows={3} value={sample} onChange={e => setSample(e.target.value)} maxLength={500} /></label><div className="ink-tools"><button className="button primary" disabled={!sample || !!busy} onClick={() => void work("读取字包", async () => setPreview(await previewInkText(pack, sample)))}>重新随机生成</button><span className="field-note">每个字符独立抽取，允许重复。生成后笔迹固定；不会从其他字包取字。</span></div><div className="ink-preview-lines" aria-label="随机书写结果">{preview?.map((item, i) => item.character === "\n" ? <div key={i} className="ink-preview-break" /> : <div key={i} className="ink-preview-glyph" title={`${item.character} · ${item.variant ? `写法 ${item.ordinal}` : "缺字"}`}>{item.variant ? <><InkGlyphView variant={item.variant} writing /><small>{item.character} · 写法 {item.ordinal}</small></> : <><span>{item.character}</span>{item.character.trim() && <small className="ink-error">缺字</small>}</>}</div>)}</div>{!preview && <p className="field-note">输入文字后生成预览；缺失字符会标出，便于继续补字。</p>}</section>}
          </> : <section className="section ink-empty"><span className="ink-empty-icon"><FolderOpen size={22} /></span><h2>建立你的第一个手写字包</h2><p className="field-note">从 PDF、图片提取字形，人工校准后保存；也可以直接手绘。</p><button className="button primary" disabled={!!busy} onClick={() => setNewName("我的手写字包")}>新建字包</button></section>}</main>
        </div>
        {(error || busy || notice || undo) && <footer className="ink-status" role="status">
          <span className={error ? "ink-error" : "field-note"}>{error || busy || notice}</span>
          {undo && pack && <button className="button" disabled={!!busy} onClick={() => void work("撤销删除", async () => { await persist({ kind: "undo" }); setNotice("已恢复删除的字形。"); })}>撤销删除</button>}
        </footer>}
      </div>}
    {newName !== null && <InkConfirm title="新建 OpenInk 字包" confirmText="创建字包" busy={!!busy} onCancel={() => setNewName(null)} onConfirm={() => { if (!newName.trim()) { setError("请输入字包名称。"); return; } void work("创建字包", async () => { const created = await inkfontSave(newInkPackage(newName)); onChanged(); await refresh(created.id); setNewName(null); }); }}><label>字包名称<input className="text-input" aria-label="新字包名称" maxLength={100} value={newName} disabled={!!busy} onChange={e => setNewName(e.target.value)} /></label>{error && <p className="ink-error">{error}</p>}</InkConfirm>}
    {confirm && <InkConfirm title={confirm.title} busy={!!busy} onCancel={() => setConfirm(null)} onConfirm={() => void work("正在保存", async () => { await confirm.action(); setConfirm(null); })}><p>{confirm.detail}</p>{error && <p className="ink-error">{error}</p>}</InkConfirm>}
  </dialog>;
}
