import { normalizeSectionNameToAudioFile } from "../utils/setlist-helpers";
import { useEffect } from "react";
import { isClickGuideLeftOnly, resolveClickGuidePan, subscribeClickGuidePan } from "../../../../../lib/click-guide-pan";

// Bypasses React state completely for zero-latency hardware access
let globalAudioContext: AudioContext | null = null;
const audioBufferCache: Record<string, AudioBuffer> = {};
const audioDecodePromises = new Map<string, Promise<void>>();
let isHardPanRightEnabled = false;
let guideCueVolume = 0.8;
const activePanners = new Set<StereoPannerNode>();

// ✅ SURGICAL FIX: Track scheduled nodes so we can kill ghost beats & in-flight callouts on jumps
let scheduledNodes: { source: AudioScheduledSourceNode; time: number; endTime: number }[] = [];

const currentPan = () => resolveClickGuidePan(isHardPanRightEnabled, isClickGuideLeftOnly());
const refreshActivePanners = () => {
  const pan = currentPan();
  activePanners.forEach((panner) => {
    panner.pan.value = pan;
  });
};

export const setAudioPanRight = (enabled: boolean) => {
  isHardPanRightEnabled = enabled;
  refreshActivePanners();
};

if (typeof window !== "undefined") subscribeClickGuidePan(refreshActivePanners);

export const setGuideCueVolume = (volume: number) => {
  guideCueVolume = Math.max(0, Math.min(1, volume));
};

let hasUnlockedWebAudio = false;

export const initAudioContext = () => {
  if (typeof window !== "undefined" && !globalAudioContext) {
    globalAudioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
  }
  if (!globalAudioContext) return;
  if (globalAudioContext.state !== "running") {
    void globalAudioContext.resume().catch(() => {});
  }
  // Prime Android/iOS WebView audio hardware with a 1-sample silent buffer on user gesture
  if (!hasUnlockedWebAudio) {
    try {
      const silentBuffer = globalAudioContext.createBuffer(1, 1, 22050);
      const source = globalAudioContext.createBufferSource();
      source.buffer = silentBuffer;
      source.connect(globalAudioContext.destination);
      source.start(0);
      hasUnlockedWebAudio = true;
    } catch {}
  }
};

export const fetchAndDecodeAudio = async (url: string, key: string) => {
  if (audioBufferCache[key]) return;
  const inFlight = audioDecodePromises.get(key);
  if (inFlight) return inFlight;
  const task = (async () => {
    initAudioContext();
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Audio request failed with status ${response.status}.`);
      const arrayBuffer = await response.arrayBuffer();
      if (globalAudioContext) {
        const audioBuffer = await globalAudioContext.decodeAudioData(arrayBuffer);
        audioBufferCache[key] = audioBuffer;
      }
    } catch (err) {
      console.warn(`Failed to decode audio: ${url}`, err);
    }
  })().finally(() => {
    audioDecodePromises.delete(key);
  });
  audioDecodePromises.set(key, task);
  return task;
};

export const playZeroLatencyAudio = (key: string, volume: number = 1.0, time: number = 0) => {
    const ctx = getAudioContext() || globalAudioContext; 

    if (!ctx || ctx.state === 'suspended' || !audioBufferCache[key]) {
      return null; 
    }

    const source = ctx.createBufferSource();
    source.buffer = audioBufferCache[key];

    const gainNode = ctx.createGain();
    gainNode.gain.value = volume;
    if (currentPan() !== 0) {
      const pannerNode = ctx.createStereoPanner();
      pannerNode.pan.value = currentPan();
      activePanners.add(pannerNode);
      source.onended = () => activePanners.delete(pannerNode);
      source.connect(gainNode);
      gainNode.connect(pannerNode);
      pannerNode.connect(ctx.destination);
    } else {
      source.connect(gainNode);
      gainNode.connect(ctx.destination);
    }

    // ✅ SURGICAL FIX: Clamp time to 0 to prevent RangeError crashes on deep section jumps
    const safeTime = Math.max(0, time);
    const effectiveStart = safeTime > 0 ? safeTime : ctx.currentTime;
    const duration = audioBufferCache[key]?.duration ?? 0;
    source.start(safeTime); 

    // Track the scheduled sound in memory
    scheduledNodes.push({ source, time: safeTime, endTime: effectiveStart + duration });
    
    // Memory cleanup: remove nodes that already finished playing
    scheduledNodes = scheduledNodes.filter(n => n.endTime >= ctx.currentTime - 0.25);

    return source;
};

export const playGuideCue = (rawSectionName: string) => {
  if (!rawSectionName) return;
  const cleanName = normalizeSectionNameToAudioFile(rawSectionName);
  if (cleanName) playZeroLatencyAudio(cleanName, guideCueVolume);
};

export const playScheduledGuideCue = (fileKey: string, time: number = 0) => {
  if (!fileKey) return;
  playZeroLatencyAudio(fileKey, guideCueVolume, time);
};

export const playFallbackMetronomeClick = (pulse: 1 | 2, volume: number, time = 0) => {
  const ctx = getAudioContext();
  if (!ctx || ctx.state !== "running") return null;

  const startTime = Math.max(ctx.currentTime, time || ctx.currentTime);
  const duration = pulse === 1 ? 0.028 : 0.022;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  const output = ctx.createStereoPanner();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(pulse === 1 ? 1760 : 1180, startTime);
  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume), startTime + 0.001);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
  output.pan.value = currentPan();
  activePanners.add(output);
  oscillator.connect(gain);
  gain.connect(output);
  output.connect(ctx.destination);
  oscillator.onended = () => {
    activePanners.delete(output);
    output.disconnect();
  };
  oscillator.start(startTime);
  oscillator.stop(startTime + duration + 0.002);
  scheduledNodes.push({ source: oscillator, time: startTime, endTime: startTime + duration + 0.002 });
  return oscillator;
};

export const getAudioContext = () => globalAudioContext;

// ✅ SURGICAL FIX: Function to sweep and kill any clicks scheduled in the future
export const cancelFutureAudio = () => {
  const ctx = getAudioContext() || globalAudioContext;
  if (!ctx) return;
  const now = ctx.currentTime;
  scheduledNodes.forEach(node => {
      // Stop nodes scheduled in the future OR still actively playing (e.g. callouts)
      if (node.time >= now || node.endTime > now) {
          try { node.source.stop(); } catch(e) {}
      }
  });
  scheduledNodes = []; // Clear the array
};

export function useWebAudioEngine() {
  useEffect(() => {
    const resume = () => {
      initAudioContext();
      void globalAudioContext?.resume();
    };
    window.addEventListener("onpraise:native-resume", resume);
    return () => window.removeEventListener("onpraise:native-resume", resume);
  }, []);

  return { 
    initAudioContext, 
    fetchAndDecodeAudio, 
    playZeroLatencyAudio, 
    playGuideCue,
    playScheduledGuideCue,
    playFallbackMetronomeClick,
    getAudioContext,
    setAudioPanRight,
    setGuideCueVolume,
    cancelFutureAudio // ✅ Exported for the Live Page to use
  };
}