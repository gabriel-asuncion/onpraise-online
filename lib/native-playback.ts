"use client";

import { useEffect } from "react";

const playbackStates = new Map<string, boolean>();
export const NATIVE_PLAYBACK_EVENT = "onpraise:native-playback-change";

export function setPlaybackActive(key: string, active: boolean): void {
  if (active) playbackStates.set(key, true);
  else playbackStates.delete(key);
  window.dispatchEvent(new CustomEvent(NATIVE_PLAYBACK_EVENT));
}

export function isNativePlaybackActive(): boolean {
  return playbackStates.size > 0;
}

export function useNativePlaybackGuard(key: string, active: boolean): void {
  useEffect(() => {
    setPlaybackActive(key, active);
    return () => setPlaybackActive(key, false);
  }, [active, key]);
}
