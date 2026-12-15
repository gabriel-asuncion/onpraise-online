import { useSyncExternalStore } from "react";

export interface StemLoadProgress {
  songId: string;
  total: number;
  done: number;
}

const loads = new Map<string, StemLoadProgress>();
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((listener) => listener());
}

export function beginStemLoad(songId: string): void {
  loads.set(songId, { songId, total: 0, done: 0 });
  emit();
}

export function setStemLoadTotal(songId: string, total: number): void {
  const current = loads.get(songId);
  if (!current) return;
  loads.set(songId, { ...current, total });
  emit();
}

export function tickStemLoad(songId: string): void {
  const current = loads.get(songId);
  if (!current) return;
  loads.set(songId, { ...current, done: Math.min(current.total, current.done + 1) });
  emit();
}

export function endStemLoad(songId: string): void {
  if (loads.delete(songId)) emit();
}

/** Decodes stems while reporting per-stem progress for the given song. */
export async function decodeStemsWithProgress<T, R>(
  songId: string,
  items: readonly T[],
  decode: (item: T) => Promise<R>,
): Promise<R[]> {
  setStemLoadTotal(songId, items.length);
  return Promise.all(items.map(async (item) => {
    const result = await decode(item);
    tickStemLoad(songId);
    return result;
  }));
}

export function useStemLoadProgress(songId: string | null | undefined): StemLoadProgress | null {
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  return useSyncExternalStore(
    subscribe,
    () => (songId ? loads.get(songId) ?? null : null),
    () => null,
  );
}
