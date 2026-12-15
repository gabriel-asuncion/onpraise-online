import { useState, useEffect, useRef, useCallback, useSyncExternalStore } from "react";
import { createClient } from "../../../../../utils/supabase/client";
import { adjustLocalClickOffset } from "./midiInput";
import { isNativeApp } from "../../../../../lib/native-platform";

export const HARD_PAN_RIGHT_PREFERENCE_KEY = "wm_prefs_hardPanRight";
const HARD_PAN_RIGHT_CHANGE_EVENT = "onpraise:hard-pan-right-change";

function subscribeToHardPanRightPreference(onChange: () => void) {
  const handleStorage = (event: StorageEvent) => {
    if (event.key === HARD_PAN_RIGHT_PREFERENCE_KEY) onChange();
  };
  window.addEventListener("storage", handleStorage);
  window.addEventListener(HARD_PAN_RIGHT_CHANGE_EVENT, onChange);

  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(HARD_PAN_RIGHT_CHANGE_EVENT, onChange);
  };
}

function getHardPanRightPreferenceSnapshot() {
  return typeof window !== "undefined" && localStorage.getItem(HARD_PAN_RIGHT_PREFERENCE_KEY) === "true";
}

export function useHardPanRightPreference() {
  const isHardPanRight = useSyncExternalStore(
    subscribeToHardPanRightPreference,
    getHardPanRightPreferenceSnapshot,
    () => false
  );
  const setIsHardPanRight = useCallback((enabled: boolean) => {
    localStorage.setItem(HARD_PAN_RIGHT_PREFERENCE_KEY, enabled.toString());
    window.dispatchEvent(new Event(HARD_PAN_RIGHT_CHANGE_EVENT));
  }, []);

  return [isHardPanRight, setIsHardPanRight] as const;
}

export type MixerBusChannel = "click" | "guide" | "yt";

type PlaybackPreferences = {
  lyricsFontSize: number;
  showChords: boolean;
  chordFormat: "Key" | "Numbers";
  isSimplifiedMode: boolean;
  isTracksMode: boolean;
  lineSpacing: number;
  isMetronomeSoundEnabled: boolean;
  isDoubleMetronomeEnabled: boolean;
  localClickVolume: number;
  guideVolume: number;
  youtubeVolume: number;
  isYoutubeSyncEnabled: boolean;
  metronomeSoundType: "blip" | "bell" | "block" | "glass";
  audioLatencyOffsetMs: number;
  localClickOffsetMs: number;
  isClickGuideHardPannedRight: boolean;
  mixerMutes: Record<MixerBusChannel, boolean>;
  mixerSolos: Record<MixerBusChannel, boolean>;
};

const DEFAULT_PREFERENCES: PlaybackPreferences = {
  lyricsFontSize: 16,
  showChords: true,
  chordFormat: "Key",
  isSimplifiedMode: false,
  isTracksMode: false,
  lineSpacing: 16,
  isMetronomeSoundEnabled: false,
  isDoubleMetronomeEnabled: false,
  localClickVolume: 1,
  guideVolume: 0.8,
  youtubeVolume: 0.8,
  isYoutubeSyncEnabled: false,
  metronomeSoundType: "blip",
  audioLatencyOffsetMs: 0,
  localClickOffsetMs: 0,
  isClickGuideHardPannedRight: false,
  mixerMutes: { click: false, guide: false, yt: false },
  mixerSolos: { click: false, guide: false, yt: false },
};

function parsePlaybackPreferences(value: unknown): PlaybackPreferences {
  if (!value || typeof value !== "object") return DEFAULT_PREFERENCES;
  const raw = value as Partial<PlaybackPreferences>;
  const finite = (candidate: unknown, fallback: number) =>
    typeof candidate === "number" && Number.isFinite(candidate) ? candidate : fallback;
  const bool = (candidate: unknown, fallback: boolean) =>
    typeof candidate === "boolean" ? candidate : fallback;
  return {
    ...DEFAULT_PREFERENCES,
    lyricsFontSize: finite(raw.lyricsFontSize, DEFAULT_PREFERENCES.lyricsFontSize),
    showChords: bool(raw.showChords, DEFAULT_PREFERENCES.showChords),
    chordFormat: raw.chordFormat === "Numbers" ? "Numbers" : "Key",
    isSimplifiedMode: bool(raw.isSimplifiedMode, DEFAULT_PREFERENCES.isSimplifiedMode),
    isTracksMode: bool(raw.isTracksMode, DEFAULT_PREFERENCES.isTracksMode),
    lineSpacing: finite(raw.lineSpacing, DEFAULT_PREFERENCES.lineSpacing),
    isMetronomeSoundEnabled: bool(raw.isMetronomeSoundEnabled, DEFAULT_PREFERENCES.isMetronomeSoundEnabled),
    isDoubleMetronomeEnabled: bool(raw.isDoubleMetronomeEnabled, DEFAULT_PREFERENCES.isDoubleMetronomeEnabled),
    localClickVolume: Math.max(0, Math.min(1, finite(raw.localClickVolume, DEFAULT_PREFERENCES.localClickVolume))),
    guideVolume: Math.max(0, Math.min(1, finite(raw.guideVolume, DEFAULT_PREFERENCES.guideVolume))),
    youtubeVolume: Math.max(0, Math.min(1, finite(raw.youtubeVolume, DEFAULT_PREFERENCES.youtubeVolume))),
    isYoutubeSyncEnabled: bool(raw.isYoutubeSyncEnabled, DEFAULT_PREFERENCES.isYoutubeSyncEnabled),
    metronomeSoundType: ["blip", "bell", "block", "glass"].includes(raw.metronomeSoundType || "")
      ? raw.metronomeSoundType as PlaybackPreferences["metronomeSoundType"]
      : DEFAULT_PREFERENCES.metronomeSoundType,
    audioLatencyOffsetMs: finite(raw.audioLatencyOffsetMs, DEFAULT_PREFERENCES.audioLatencyOffsetMs),
    localClickOffsetMs: Math.max(-1000, Math.min(1000, finite(raw.localClickOffsetMs, DEFAULT_PREFERENCES.localClickOffsetMs))),
    isClickGuideHardPannedRight: bool(
      raw.isClickGuideHardPannedRight,
      DEFAULT_PREFERENCES.isClickGuideHardPannedRight
    ),
    mixerMutes: {
      click: bool(raw.mixerMutes?.click, false),
      guide: bool(raw.mixerMutes?.guide, false),
      yt: bool(raw.mixerMutes?.yt, false),
    },
    mixerSolos: {
      click: bool(raw.mixerSolos?.click, false),
      guide: bool(raw.mixerSolos?.guide, false),
      yt: bool(raw.mixerSolos?.yt, false),
    },
  };
}

function legacyPlaybackPreferences(): PlaybackPreferences {
  if (typeof window === "undefined") return DEFAULT_PREFERENCES;
  const number = (key: string, fallback: number) => {
    const value = Number(localStorage.getItem(key));
    return localStorage.getItem(key) !== null && Number.isFinite(value) ? value : fallback;
  };
  const boolean = (key: string, fallback: boolean) => {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value === "true";
  };
  return parsePlaybackPreferences({
    lyricsFontSize: number("wm_prefs_fontSize", DEFAULT_PREFERENCES.lyricsFontSize),
    showChords: boolean("wm_prefs_showChords", DEFAULT_PREFERENCES.showChords),
    chordFormat: localStorage.getItem("wm_prefs_chordFormat"),
    isSimplifiedMode: boolean("wm_prefs_simplifiedMode", DEFAULT_PREFERENCES.isSimplifiedMode),
    isTracksMode: boolean("wm_prefs_tracksMode", DEFAULT_PREFERENCES.isTracksMode),
    lineSpacing: number("wm_prefs_lineSpacing", DEFAULT_PREFERENCES.lineSpacing),
    localClickVolume: number("wm_prefs_clickVolume", DEFAULT_PREFERENCES.localClickVolume),
    guideVolume: number("wm_prefs_guideVolume", DEFAULT_PREFERENCES.guideVolume),
    youtubeVolume: number("wm_prefs_ytVolume", DEFAULT_PREFERENCES.youtubeVolume),
    isDoubleMetronomeEnabled: boolean("wm_prefs_doubleMetronome", DEFAULT_PREFERENCES.isDoubleMetronomeEnabled),
    isYoutubeSyncEnabled: boolean("wm_prefs_youtubeSync", DEFAULT_PREFERENCES.isYoutubeSyncEnabled),
    isMetronomeSoundEnabled: boolean("wm_prefs_metronome", DEFAULT_PREFERENCES.isMetronomeSoundEnabled),
    isClickGuideHardPannedRight: boolean(HARD_PAN_RIGHT_PREFERENCE_KEY, DEFAULT_PREFERENCES.isClickGuideHardPannedRight),
  });
}

function applyPreferenceState(
  value: PlaybackPreferences,
  setters: {
    setLyricsFontSize: (value: number) => void;
    setShowChords: (value: boolean) => void;
    setChordFormat: (value: "Key" | "Numbers") => void;
    setIsSimplifiedMode: (value: boolean) => void;
    setIsTracksMode: (value: boolean) => void;
    setLineSpacing: (value: number) => void;
    setIsMetronomeSoundEnabled: (value: boolean) => void;
    setIsDoubleMetronomeEnabled: (value: boolean) => void;
    setLocalClickVolume: (value: number) => void;
    setGuideVolume: (value: number) => void;
    setYoutubeVolume: (value: number) => void;
    setIsYoutubeSyncEnabled: (value: boolean) => void;
    setMetronomeSoundType: (value: PlaybackPreferences["metronomeSoundType"]) => void;
    setAudioLatencyOffsetMs: (value: number) => void;
    setLocalClickOffsetMs: (value: number) => void;
    setIsClickGuideHardPannedRight: (value: boolean) => void;
    setMixerMutes: (value: Record<MixerBusChannel, boolean>) => void;
    setMixerSolos: (value: Record<MixerBusChannel, boolean>) => void;
  },
) {
  setters.setLyricsFontSize(value.lyricsFontSize);
  setters.setShowChords(value.showChords);
  setters.setChordFormat(value.chordFormat);
  setters.setIsSimplifiedMode(value.isSimplifiedMode);
  setters.setIsTracksMode(value.isTracksMode);
  setters.setLineSpacing(value.lineSpacing);
  setters.setIsMetronomeSoundEnabled(value.isMetronomeSoundEnabled);
  setters.setIsDoubleMetronomeEnabled(value.isDoubleMetronomeEnabled);
  setters.setLocalClickVolume(value.localClickVolume);
  setters.setGuideVolume(value.guideVolume);
  setters.setYoutubeVolume(value.youtubeVolume);
  setters.setIsYoutubeSyncEnabled(value.isYoutubeSyncEnabled);
  setters.setMetronomeSoundType(value.metronomeSoundType);
  setters.setAudioLatencyOffsetMs(value.audioLatencyOffsetMs);
  setters.setLocalClickOffsetMs(value.localClickOffsetMs);
  setters.setIsClickGuideHardPannedRight(value.isClickGuideHardPannedRight);
  setters.setMixerMutes(value.mixerMutes);
  setters.setMixerSolos(value.mixerSolos);
}

export function useLocalPreferences(userId: string | null | undefined = undefined, isOnline = true) {
  const [lyricsFontSize, setLyricsFontSize] = useState<number>(16);
  const [showChords, setShowChords] = useState<boolean>(true); 
  const [chordFormat, setChordFormat] = useState<"Key" | "Numbers">("Key");
  const [isSimplifiedMode, setIsSimplifiedMode] = useState<boolean>(false);
  const [isTracksMode, setIsTracksMode] = useState<boolean>(false);
  const [lineSpacing, setLineSpacing] = useState<number>(16); 
  
  const [isMetronomeSoundEnabled, setIsMetronomeSoundEnabled] = useState<boolean>(false);
  const isMetronomeSoundEnabledRef = useRef<boolean>(false);

  const [isDoubleMetronomeEnabled, setIsDoubleMetronomeEnabled] = useState<boolean>(false);
  const isDoubleMetronomeEnabledRef = useRef<boolean>(false);

  const [localClickVolume, setLocalClickVolume] = useState<number>(1.0);
  const localClickVolumeRef = useRef<number>(1.0);

  const [guideVolume, setGuideVolume] = useState<number>(0.8);
  const guideVolumeRef = useRef<number>(0.8);

  const [youtubeVolume, setYoutubeVolume] = useState<number>(0.8);
  const youtubeVolumeRef = useRef<number>(0.8);
  const [mixerMutes, setMixerMutes] = useState({ click: false, guide: false, yt: false });
  const [mixerSolos, setMixerSolos] = useState({ click: false, guide: false, yt: false });
  const mixerMutesRef = useRef(mixerMutes);
  const mixerSolosRef = useRef(mixerSolos);
  const preSoloMuteSnapshotRef = useRef<Partial<Record<MixerBusChannel, boolean>> | null>(null);

  const [isYoutubeSyncEnabled, setIsYoutubeSyncEnabled] = useState<boolean>(false); // ✅ Added
  const [isClickGuideHardPannedRight, setIsClickGuideHardPannedRight] = useState(false);
  const [metronomeSoundType, setMetronomeSoundType] = useState<PlaybackPreferences["metronomeSoundType"]>("blip");
  const [audioLatencyOffsetMs, setAudioLatencyOffsetMs] = useState(0);
  const [localClickOffsetMs, setLocalClickOffsetMs] = useState(0);
  const localClickOffsetMsRef = useRef(0);
  const [showClickOffsetFeedback, setShowClickOffsetFeedback] = useState(false);
  const clickOffsetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const loadedUserIdRef = useRef<string | null>(null);
  const currentUserId = userId?.trim() || null;
  const metronomeSoundTypeRef = useRef(metronomeSoundType);

  useEffect(() => {
    let active = true;
    setPreferencesReady(false);
    loadedUserIdRef.current = null;
    const load = async () => {
      let saved = DEFAULT_PREFERENCES;
      let hasPendingLocalWrite = false;
      let hasLocalCopy = false;
      if (currentUserId) {
        const localKey = `onpraise_playback_preferences:${currentUserId}`;
        const raw = localStorage.getItem(localKey);
        hasPendingLocalWrite = localStorage.getItem(`${localKey}:pending`) === "true";
        if (raw) {
          hasLocalCopy = true;
          try { saved = parsePlaybackPreferences(JSON.parse(raw)); }
          catch (error) { console.error("Could not read cached playback preferences.", error); }
        } else {
          saved = legacyPlaybackPreferences();
        }
      }
      applyPreferenceState(saved, {
        setLyricsFontSize, setShowChords, setChordFormat, setIsSimplifiedMode,
        setIsTracksMode, setLineSpacing, setIsMetronomeSoundEnabled,
        setIsDoubleMetronomeEnabled, setLocalClickVolume, setGuideVolume,
        setYoutubeVolume, setIsYoutubeSyncEnabled, setMetronomeSoundType,
        setAudioLatencyOffsetMs, setLocalClickOffsetMs,
        setIsClickGuideHardPannedRight, setMixerMutes, setMixerSolos,
      });
      localClickOffsetMsRef.current = saved.localClickOffsetMs;
      if (isOnline && currentUserId && !hasPendingLocalWrite && !(isNativeApp() && hasLocalCopy)) {
        const result = await createClient()
          .from("user_control_preferences")
          .select("playback_preferences")
          .eq("user_id", currentUserId)
          .maybeSingle();
        if (!active) return;
        if (result.error) {
          console.error("Could not load playback preferences.", result.error);
        } else if (result.data?.playback_preferences &&
          typeof result.data.playback_preferences === "object" &&
          Object.keys(result.data.playback_preferences).length > 0) {
          saved = parsePlaybackPreferences(result.data.playback_preferences);
          applyPreferenceState(saved, {
            setLyricsFontSize, setShowChords, setChordFormat, setIsSimplifiedMode,
            setIsTracksMode, setLineSpacing, setIsMetronomeSoundEnabled,
            setIsDoubleMetronomeEnabled, setLocalClickVolume, setGuideVolume,
            setYoutubeVolume, setIsYoutubeSyncEnabled, setMetronomeSoundType,
            setAudioLatencyOffsetMs, setLocalClickOffsetMs,
            setIsClickGuideHardPannedRight, setMixerMutes, setMixerSolos,
          });
          localClickOffsetMsRef.current = saved.localClickOffsetMs;
        }
      }
      if (!active) return;
      loadedUserIdRef.current = currentUserId;
      setPreferencesReady(true);
    };
    void load();
    return () => { active = false; };
  }, [currentUserId, isOnline]);

  const toggleMixerMute = useCallback((
    channel: MixerBusChannel,
    activeChannels: readonly MixerBusChannel[] = ["click", "guide", "yt"],
  ) => {
    const prevMutes = mixerMutesRef.current;
    const prevSolos = mixerSolosRef.current;
    const nextMuted = !prevMutes[channel];
    const nextMutes = { ...prevMutes, [channel]: nextMuted };
    const nextSolos = { ...prevSolos };

    if (nextMuted && prevSolos[channel]) {
      nextSolos[channel] = false;
      const anyRemainingSolo = activeChannels.some((ch) => nextSolos[ch]);
      if (!anyRemainingSolo && preSoloMuteSnapshotRef.current) {
        for (const ch of activeChannels) {
          if (ch !== channel) {
            nextMutes[ch] = preSoloMuteSnapshotRef.current[ch] ?? false;
          }
        }
        preSoloMuteSnapshotRef.current = null;
      }
    }

    mixerMutesRef.current = nextMutes;
    mixerSolosRef.current = nextSolos;
    setMixerMutes(nextMutes);
    setMixerSolos(nextSolos);
  }, []);

  const toggleMixerSolo = useCallback((
    channel: MixerBusChannel,
    activeChannels: readonly MixerBusChannel[] = ["click", "guide", "yt"],
  ) => {
    const prevMutes = mixerMutesRef.current;
    const prevSolos = mixerSolosRef.current;
    const nextMutes = { ...prevMutes };
    const nextSolos = { ...prevSolos };

    if (prevSolos[channel]) {
      for (const ch of activeChannels) {
        nextSolos[ch] = false;
        nextMutes[ch] = preSoloMuteSnapshotRef.current?.[ch] ?? false;
      }
      preSoloMuteSnapshotRef.current = null;
    } else {
      if (!preSoloMuteSnapshotRef.current) {
        const snapshot: Partial<Record<MixerBusChannel, boolean>> = {};
        for (const ch of activeChannels) {
          snapshot[ch] = prevMutes[ch];
        }
        preSoloMuteSnapshotRef.current = snapshot;
      }
      for (const ch of activeChannels) {
        const isTarget = ch === channel;
        nextSolos[ch] = isTarget;
        nextMutes[ch] = !isTarget;
      }
    }

    mixerMutesRef.current = nextMutes;
    mixerSolosRef.current = nextSolos;
    setMixerMutes(nextMutes);
    setMixerSolos(nextSolos);
  }, []);

  const setMixerChannelMute = useCallback((
    channel: MixerBusChannel,
    muted: boolean,
    activeChannels: readonly MixerBusChannel[] = ["click", "guide", "yt"],
  ) => {
    if (mixerMutesRef.current[channel] === muted) return;
    toggleMixerMute(channel, activeChannels);
  }, [toggleMixerMute]);

  useEffect(() => {
    mixerMutesRef.current = mixerMutes;
    mixerSolosRef.current = mixerSolos;
    isMetronomeSoundEnabledRef.current = isMetronomeSoundEnabled;
    isDoubleMetronomeEnabledRef.current = isDoubleMetronomeEnabled;
    metronomeSoundTypeRef.current = metronomeSoundType;
    localClickOffsetMsRef.current = localClickOffsetMs;
    const anySoloActive = mixerSolos.click || mixerSolos.guide || mixerSolos.yt;
    localClickVolumeRef.current = mixerMutes.click || (anySoloActive && !mixerSolos.click) ? 0 : localClickVolume;
    guideVolumeRef.current = mixerMutes.guide || (anySoloActive && !mixerSolos.guide) ? 0 : guideVolume;
    youtubeVolumeRef.current = mixerMutes.yt || (anySoloActive && !mixerSolos.yt) ? 0 : youtubeVolume;

  }, [isMetronomeSoundEnabled, isDoubleMetronomeEnabled, localClickVolume, guideVolume, youtubeVolume,
    mixerMutes, mixerSolos, metronomeSoundType, localClickOffsetMs]);

  useEffect(() => {
    if (!preferencesReady || loadedUserIdRef.current !== currentUserId) return;
    const preferences: PlaybackPreferences = {
      lyricsFontSize, showChords, chordFormat, isSimplifiedMode, isTracksMode, lineSpacing,
      isMetronomeSoundEnabled, isDoubleMetronomeEnabled, localClickVolume, guideVolume,
      youtubeVolume, isYoutubeSyncEnabled, metronomeSoundType, audioLatencyOffsetMs,
      localClickOffsetMs, isClickGuideHardPannedRight, mixerMutes, mixerSolos,
    };
    if (currentUserId) {
      const localKey = `onpraise_playback_preferences:${currentUserId}`;
      localStorage.setItem(localKey, JSON.stringify(preferences));
      localStorage.setItem(`${localKey}:pending`, "true");
    }
    if (!isOnline || !currentUserId) return;
    const timeout = window.setTimeout(() => {
      void createClient().from("user_control_preferences").upsert({
        user_id: currentUserId,
        playback_preferences: preferences,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id", defaultToNull: false }).then(({ error }) => {
        if (error) {
          if (currentUserId) {
            localStorage.setItem(`onpraise_playback_preferences:${currentUserId}:pending`, "true");
          }
          console.error("Could not save playback preferences.", error);
        } else if (currentUserId) {
          localStorage.removeItem(`onpraise_playback_preferences:${currentUserId}:pending`);
        }
      });
    }, 400);
    return () => window.clearTimeout(timeout);
  }, [preferencesReady, currentUserId, isOnline, lyricsFontSize, showChords, chordFormat,
    isSimplifiedMode, isTracksMode, lineSpacing, isMetronomeSoundEnabled,
    isDoubleMetronomeEnabled, localClickVolume, guideVolume, youtubeVolume,
    isYoutubeSyncEnabled, metronomeSoundType, audioLatencyOffsetMs, localClickOffsetMs,
    isClickGuideHardPannedRight, mixerMutes, mixerSolos]);

  const adjustLocalClickOffsetMs = useCallback((delta: number) => {
    if (!Number.isFinite(delta)) return;
    const next = adjustLocalClickOffset(localClickOffsetMsRef.current, delta);
    localClickOffsetMsRef.current = next;
    setLocalClickOffsetMs(next);
    setShowClickOffsetFeedback(true);
    if (clickOffsetTimerRef.current) clearTimeout(clickOffsetTimerRef.current);
    clickOffsetTimerRef.current = setTimeout(() => {
      setShowClickOffsetFeedback(false);
      clickOffsetTimerRef.current = null;
    }, 1400);
  }, []);

  const resetLocalClickOffset = useCallback(() => {
    localClickOffsetMsRef.current = 0;
    setLocalClickOffsetMs(0);
    setShowClickOffsetFeedback(false);
  }, []);

  useEffect(() => () => {
    if (clickOffsetTimerRef.current) clearTimeout(clickOffsetTimerRef.current);
  }, []);

  return {
    lyricsFontSize, setLyricsFontSize,
    showChords, setShowChords,
    chordFormat, setChordFormat,
    isSimplifiedMode, setIsSimplifiedMode,
    isTracksMode, setIsTracksMode,
    lineSpacing, setLineSpacing,
    isMetronomeSoundEnabled, setIsMetronomeSoundEnabled, isMetronomeSoundEnabledRef,
    isDoubleMetronomeEnabled, setIsDoubleMetronomeEnabled, isDoubleMetronomeEnabledRef,
    localClickVolume, setLocalClickVolume, localClickVolumeRef,
    guideVolume, setGuideVolume, guideVolumeRef,
    youtubeVolume, setYoutubeVolume, youtubeVolumeRef,
    mixerMutes, setMixerMutes,
    mixerSolos, setMixerSolos,
    toggleMixerMute, toggleMixerSolo, setMixerChannelMute,
    isYoutubeSyncEnabled, setIsYoutubeSyncEnabled,
    isClickGuideHardPannedRight, setIsClickGuideHardPannedRight,
    metronomeSoundType, setMetronomeSoundType, metronomeSoundTypeRef,
    audioLatencyOffsetMs, setAudioLatencyOffsetMs,
    localClickOffset: {
      offsetMs: localClickOffsetMs,
      offsetMsRef: localClickOffsetMsRef,
      showFeedback: showClickOffsetFeedback,
      adjust: adjustLocalClickOffsetMs,
      reset: resetLocalClickOffset,
    },
    preferencesReady,
  };
}