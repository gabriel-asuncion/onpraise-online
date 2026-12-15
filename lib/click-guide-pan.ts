import { useSyncExternalStore } from "react";

const LEFT_ONLY_KEY = "wm_prefs_clickGuideLeftOnly";
const listeners = new Set<() => void>();
let leftOnly: boolean | null = null;

function read(): boolean {
  if (leftOnly === null) {
    leftOnly = typeof window !== "undefined" && window.localStorage.getItem(LEFT_ONLY_KEY) === "true";
  }
  return leftOnly;
}

export function isClickGuideLeftOnly(): boolean {
  return read();
}

export function setClickGuideLeftOnly(enabled: boolean): void {
  if (read() === enabled) return;
  leftOnly = enabled;
  try { window.localStorage.setItem(LEFT_ONLY_KEY, String(enabled)); } catch {}
  listeners.forEach((listener) => listener());
}

export function subscribeClickGuidePan(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useClickGuideLeftOnly(): boolean {
  return useSyncExternalStore(subscribeClickGuidePan, read, () => false);
}

/** -1 = left only, 1 = right only, 0 = both channels. */
export function resolveClickGuidePan(hardRight: boolean, left: boolean): -1 | 0 | 1 {
  if (hardRight) return 1;
  return left ? -1 : 0;
}
