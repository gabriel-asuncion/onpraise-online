"use client";
import { useCallback, useEffect, useRef, useState } from 'react';
import { estimateClockOffset } from '../lib/timesync';
import { apiFetch } from '../lib/api-url';

export function useTimesync() {
  const [isSynced, setIsSynced] = useState(false);
  const clockQualityRef = useRef<{ roundTripTimeMs: number | null; uncertaintyMs: number | null }>({
    roundTripTimeMs: null,
    uncertaintyMs: null
  });
  const offsetRef = useRef<number>(0);
  const hasInitialOffsetRef = useRef(false);
  const resyncRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    let isActive = true;
    let syncPromise: Promise<void> | null = null;
    const samples: Array<{ offset: number; roundTripTimeMs: number }> = [];
    offsetRef.current = Date.now() - performance.now();
    let lastAdjustmentTime = performance.now();

    const collectSample = async () => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 5000);
      try {
        const t0 = performance.now();

        const res = await apiFetch('/api/timesync', {
          cache: 'no-store',
          signal: controller.signal
        });
        if (!res.ok) {
          throw new Error(`Server rejected timesync ping with status: ${res.status}`);
        }

        const response = await res.json() as { serverTime?: unknown };
        const t3 = performance.now();

        if (!isActive) return;
        if (typeof response.serverTime !== "number" || !Number.isFinite(response.serverTime)) {
          throw new Error("Timesync response did not contain a valid server timestamp.");
        }

        const roundTripTime = t3 - t0;
        const measuredOffset = response.serverTime - ((t0 + t3) / 2);
        samples.push({ offset: measuredOffset, roundTripTimeMs: roundTripTime });
        if (samples.length > 8) samples.shift();
      } finally {
        window.clearTimeout(timeout);
      }
    };

    const applySamples = (forceBurst: boolean) => {
      if (!hasInitialOffsetRef.current && samples.length < 3) return;
      const adjustment = estimateClockOffset(samples);
      if (adjustment === null) return;
      const bestSample = [...samples].sort((a, b) => a.roundTripTimeMs - b.roundTripTimeMs)[0];
      if (!bestSample) return;
      const now = performance.now();

      if (!hasInitialOffsetRef.current) {
        offsetRef.current = adjustment;
        hasInitialOffsetRef.current = true;
      } else {
        const difference = adjustment - offsetRef.current;
        if (forceBurst && Math.abs(difference) > 200) {
          offsetRef.current = adjustment;
        } else {
          const elapsedSinceAdjustment = Math.max(0, now - lastAdjustmentTime);
          const maxAdjustment = Math.max(2, Math.min(100, elapsedSinceAdjustment * 0.05));
          offsetRef.current += Math.max(-maxAdjustment, Math.min(maxAdjustment, difference));
        }
      }
      lastAdjustmentTime = now;
      clockQualityRef.current = {
        roundTripTimeMs: bestSample.roundTripTimeMs,
        uncertaintyMs: bestSample.roundTripTimeMs / 2
      };
      setIsSynced(true);
    };

    const syncClock = async (forceBurst = false) => {
      if (syncPromise) return syncPromise;
      syncPromise = (async () => {
        const sampleTarget = !hasInitialOffsetRef.current || forceBurst ? 4 : 1;
        if (forceBurst) samples.length = 0;
        for (let index = 0; index < sampleTarget; index++) {
          try {
            await collectSample();
          } catch (err) {
            console.warn("Timesync ping failed cleanly:", err);
          }
          if (!isActive) return;
          if (index < sampleTarget - 1) {
            await new Promise((resolve) => window.setTimeout(resolve, 100));
          }
        }
        applySamples(forceBurst);
      })().finally(() => {
        syncPromise = null;
      });
      return syncPromise;
    };

    resyncRef.current = () => syncClock(true);
    const handleConnectionReturn = () => { void syncClock(true); };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") void syncClock(true);
    };
    const handleNativeResume = () => { void syncClock(true); };

    void syncClock();
    const interval = window.setInterval(() => { void syncClock(); }, 10000);
    window.addEventListener("online", handleConnectionReturn);
    window.addEventListener("focus", handleConnectionReturn);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("onpraise:native-resume", handleNativeResume);

    return () => {
      isActive = false;
      window.clearInterval(interval);
      window.removeEventListener("online", handleConnectionReturn);
      window.removeEventListener("focus", handleConnectionReturn);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("onpraise:native-resume", handleNativeResume);
      resyncRef.current = async () => {};
    };
  }, []);

  const getGlobalTime = useCallback(() => performance.now() + offsetRef.current, []);
  const getClockQuality = useCallback(() => clockQualityRef.current, []);
  const resync = useCallback(() => resyncRef.current(), []);

  return { isSynced, getGlobalTime, getClockQuality, resync };
}