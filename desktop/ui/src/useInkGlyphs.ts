import { useEffect, useMemo, useState } from "react";
import { inkfontVariants, pageSize, type GlyphRequest, type InkSummary, type InkVariant } from "./inkfont";

type Page = { first: InkVariant; count: number }[];
type Loaded = { source: InkSummary; filter: string[]; pages: Page[] };
const empty: string[] = [];

// Keep complete batches stable when "显示更多字符" appends another 120 cards.
// A freshly listed summary also invalidates data after an external replacement.
export function useInkGlyphs(pack: InkSummary | null, query: string, character: string, browsing: boolean, onError: (s: string) => void) {
  const characters = pack?.characters ?? empty;
  const counts = useMemo(() => new Map(pack?.characters.map((c, i) => [c, pack.variant_counts[i]])), [pack]);
  const filtered = useMemo(() => {
    if (!query) return characters;
    const wanted = new Set(query);
    return characters.filter(c => wanted.has(c));
  }, [characters, query]);
  const [limit, setLimit] = useState(pageSize);
  const [loaded, setLoaded] = useState<Loaded>();
  const [selected, setSelected] = useState<{ source: InkSummary; character: string; pages: InkVariant[][] }>();
  const pages = loaded?.source === pack && loaded?.filter === filtered ? loaded.pages : [];
  const variantPages = selected?.source === pack && selected?.character === character ? selected.pages : [];
  const variantCount = counts.get(character) ?? 0;
  const variantOffset = variantPages.length * pageSize;
  const visibleCount = Math.min(limit, filtered.length);
  const loadedCount = pages.length ? (pages.length - 1) * pageSize + pages[pages.length - 1].length : 0;
  const loadingMore = loadedCount < visibleCount;

  // Revisions invalidate the fetched rows but keep the user's expanded page range.
  useEffect(() => setLimit(pageSize), [query, pack?.id]);
  useEffect(() => {
    if (!pack || !loadingMore) return;
    let current = true;
    const requests: GlyphRequest[] = filtered.slice(loadedCount, loadedCount + pageSize).map(c => [c, 0]);
    void inkfontVariants(pack, requests).then(rows => {
      if (!current) return;
      if (rows.length !== requests.length) throw new Error("字形未完整读取，请重试。");
      const page = rows.map(first => ({ first, count: counts.get(first.character)! }));
      setLoaded({ source: pack, filter: filtered, pages: [...pages, page] });
    }).catch(e => {
      if (!current) return;
      // Keep the loaded pages and allow the same request to be retried.
      setLimit(loadedCount);
      onError(String(e));
    });
    return () => { current = false; };
  }, [pack, filtered, loadingMore, loadedCount]);

  // A single character can itself have thousands of writings. Commit the first
  // batch immediately, yield before each subsequent read and pause outside the list.
  useEffect(() => {
    if (!pack || !browsing || variantOffset >= variantCount) return;
    let current = true;
    const load = () => {
      const length = Math.min(pageSize, variantCount - variantOffset);
      const requests = Array.from({ length }, (_, j): GlyphRequest => [character, variantOffset + j]);
      void inkfontVariants(pack, requests).then(page => {
        if (current) setSelected({ source: pack, character, pages: [...variantPages, page] });
      }).catch(e => { if (current) onError(String(e)); });
    };
    const frame = variantOffset ? requestAnimationFrame(load) : undefined;
    if (!variantOffset) load();
    return () => {
      current = false;
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [pack, character, variantOffset, variantCount, browsing]);

  function showMore() {
    if (loadingMore) return;
    onError("");
    setLimit(loadedCount + pageSize);
  }

  return { characters, filtered, variantPages, variantCount, pages, loadedCount, loadingMore, showMore };
}
