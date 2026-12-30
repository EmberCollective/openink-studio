import type { Drawing } from "./editorGeometry";

/** Identities belong to editable strokes; geometry and route order may change. */
export function ensureStrokeIds<T extends Drawing>(document: T): T {
  if (document.strokeIds?.length === document.strokes.length && document.strokeIds.every(Boolean)) return document;
  return { ...document, strokeIds: document.strokes.map((_, index) => document.strokeIds?.[index] || crypto.randomUUID()) };
}

export function unwrittenDocument<T extends Drawing>(document: T, written: ReadonlySet<string>): T {
  const keep = document.strokes.map((_, index) => !written.has(document.strokeIds?.[index] || ""));
  return {
    ...document,
    strokes: document.strokes.filter((_, index) => keep[index]),
    ...(document.strokeIds ? { strokeIds: document.strokeIds.filter((_, index) => keep[index]) } : {}),
    ...(document.strokeOwners ? { strokeOwners: document.strokeOwners.filter((_, index) => keep[index]) } : {}),
    ...(document.strokeGroups ? { strokeGroups: document.strokeGroups.filter((_, index) => keep[index]) } : {}),
  };
}

/** Call only for the submitted source snapshot after the controller's completed event. */
export function completedStrokeIds(document: Drawing): string[] {
  return document.strokes.flatMap((stroke, index) => stroke.length > 1 && document.strokeIds?.[index] ? [document.strokeIds[index]] : []);
}

export function markCompletedStroke(written: ReadonlySet<string>, orderedIds: readonly string[], index: number): Set<string> {
  const next = new Set(written);
  if (Number.isInteger(index) && index >= 0 && orderedIds[index]) next.add(orderedIds[index]);
  return next;
}

export function resetWrittenSelection(written: ReadonlySet<string>, document: Drawing, selection: number[]): Set<string> {
  const next = new Set(written);
  for (const index of selection) {
    const id = document.strokeIds?.[index];
    if (id) next.delete(id);
  }
  return next;
}
