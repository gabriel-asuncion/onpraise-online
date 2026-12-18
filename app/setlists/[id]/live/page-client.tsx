"use client";

import React, { useCallback, useEffect, useState, useRef, useMemo } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "../../../../utils/supabase/client";
import { useEngine } from "../../../context/EngineContext";
import PageSkeleton from '../../../../components/PageSkeleton';
import { useOnlineStatus } from "../../../context/NetworkContext";
import { useTimesync } from '../../../../hooks/useTimesync';
import { useRouteId } from "../../../../lib/use-route-id";
import { useNativePlaybackGuard } from "../../../../lib/native-playback";

import { CompiledSectionToken, CompiledBeatMap, ArrangementSection, SongRecord, ParsedLineToken, ParsedWordToken } from "./types/setlist";
import { CHROMATIC_SCALE, transposeBracketContent, normalizeKeyNote, transposeDisplayKey } from "./utils/music-math";
import { normalizeSectionNameToAudioFile } from "./utils/setlist-helpers";
import {
  compileTimelineBeatMap,
  getNextTimelineBeat,
  getTimelineCalloutEvents,
  getTimelineDurationBeats,
  getTimelineLineStartBeat,
  getTimelinePosition,
  getTimelineMeter,
  getYoutubeStartBeat,
  getYoutubeTimeForTimeline
} from "./utils/timeline";

import { useWakeLock } from "./hooks/useWakeLock";
import { useWebAudioEngine } from "./hooks/useWebAudioEngine";
import { useLocalPreferences } from "./hooks/useLocalPreferences";
import { useSetlistData } from "./hooks/useSetlistData";
import { useLivePresence } from "./hooks/useLivePresence";
import { extractYoutubeVideoId, useYouTubeSync } from "./hooks/useYouTubeSync";
import { beginStemLoad, decodeStemsWithProgress, endStemLoad } from "../../../../lib/stem-load-progress";
import { shouldUseLocalStems, getSavedAudioSource, refreshSavedAudioSource, resolveEffectiveAudioSource, saveAudioSourcePreference, type AudioSourceMode } from "../../../../lib/audio-source-preference";
import { useMultitrackEngine } from "../../../../hooks/useMultitrackEngine";
import type { DecodedStem } from "../../../../lib/multitrack-engine";
import { resolveSongAudioStems, type StoredAudioStem } from "../../../../lib/offline-audio";
import { groupStemSlots, type StemSlot } from "../../../../lib/stem-slots";
import { STEM_MIDI_ACTION_GROUPS } from "./hooks/midiProfiles";
import { useHardwareClock } from "./hooks/useHardwareClock";
import { useKeyboardMidiControls, type ControlActionId, type MixerLedActionId } from "./hooks/useKeyboardMidiControls";
import { useControlFeedback } from "./hooks/useControlFeedback";
import { getMetronomeStep, isClickVolumeMuted, METRONOME_PATTERNS, METRONOME_SPEEDS, type MetronomePattern, type MetronomeSpeed } from "../../../../lib/metronome";
import { shouldHardAlignClock } from "../../../../lib/timesync";

import { LiveHeader } from "./components/LiveHeader";
import { EqualizerStatus } from "./components/EqualizerStatus";
import { ClickOffsetFeedback } from "./components/ClickOffsetFeedback";
import { ControlFeedback } from "./components/ControlFeedback";
import { SimplifiedStackView } from "./components/SimplifiedStackView";
import { SetlistSheetCarousel } from "./components/SetlistSheetCarousel";
import { TracksView } from "./components/TracksView";
import { SettingsModal } from "./components/SettingsModal";
import { StructureEditorModal } from "./components/StructureEditorModal";
import { AddBlockModal } from "./components/AddBlockModal";
import { TransposerModal } from "./components/TransposerModal";
import { MdLockModal } from "./components/MdLockModal";
import { LyricsView } from "./components/LyricsView";
import { RecordRehearsalModal } from "./components/RecordRehearsalModal"; // ✅ Add this
import { UserLobby } from "./components/UserLobby"; // ✅ Add this import

// ✅ SURGICAL ADDITION: Timeline Segment Models & Color Engine
interface SongSegment {
  label: string;
  start: number;
  end: number;
  duration: number;
  color: string;
  sectionIndex: number; // Added to easily map back to the active sections array
}

interface PlaybackStatePayload {
  action?: string;
  setlistId?: string;
  authoritySessionId?: string;
  authorityUserId?: string;
  authorityConnectionId?: string;
  revision?: number;
  targetConnectionId?: string;
  trackIndex?: number;
  sectionIndex?: number;
  queuedTrackIndex?: number | null;
  queuedSectionIndex?: number | null;
  isPlaying?: boolean;
  mdSectionStartTime?: number | null;
  mdAbsoluteBeat?: number;
  mdGlobalBeatTime?: number;
  exactBeat?: number;
  keyOverrides?: Record<string, string>;
  key?: string;
  isYtSource?: boolean;
  is_recording?: boolean;
  is_paused?: boolean;
  recording_start_time?: number | null;
  recording_accumulated_ms?: number;
  rehearsal_history?: RehearsalHistoryItem[];
}

interface PlaybackAuthority {
  userId: string;
  connectionId: string;
  sessionId: string;
}

const VERSIONED_PLAYBACK_ACTIONS = new Set([
  "START",
  "STOP",
  "JUMP",
  "TRACK_CHANGE",
  "QUEUE",
  "HEARTBEAT",
  "PLAYBACK_STATE",
  "TELEMETRY_SYNC",
  "KEY_CHANGE"
]);

interface RehearsalHistoryItem {
  timestamp: number;
  title: string;
  label: string;
}

interface PlaybackTelemetrySession {
  setlistId: string;
  sessionNumber: number;
  startedAt: number;
  ownsRecording: boolean;
}

interface TelemetryUpdate {
  is_recording?: boolean;
  is_paused?: boolean;
  recording_start_time?: number | null;
  recording_accumulated_ms?: number;
  rehearsal_history?: RehearsalHistoryItem[];
}

function getSectionColor(label: string) {
  const l = label.toLowerCase();
  if (l.includes('chorus')) return 'bg-orange-500';
  if (l.includes('verse')) return 'bg-sky-500';
  if (l.includes('bridge')) return 'bg-primary';
  if (l.includes('intro') || l.includes('inst') || l.includes('inter')) return 'bg-emerald-500';
  if (l.includes('outro')) return 'bg-purple-500';
  if (l.includes('tag') || l.includes('pre')) return 'bg-secondary';
  return 'bg-zinc-500';
}

function formatTime(seconds: number) {
  if (!seconds || isNaN(seconds)) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

const supabase = createClient();

export default function SetlistPerformanceRoomPage() {
  const router = useRouter();
  const setlistId = useRouteId();
  const { isOnline, openNoConnectionModal } = useOnlineStatus();
  const localMode = !isOnline;

  const { realUserId, simulatedUserId, simulatedRole, activeRole, userTeamId } = useEngine(); // ✅ Added activeRole
  const stemUserId = realUserId || simulatedUserId;
  const { isSynced, getGlobalTime, resync: resyncClock } = useTimesync();
  const isSyncedRef = useRef(isSynced);
  isSyncedRef.current = isSynced || localMode;


  // ✅ SURGICAL FIX: Calculates if the current user hierarchy can edit the song
  const canEditSong = ["admin", "moderator", "musician"].includes(activeRole);

  useWakeLock();

  // ✅ SURGICAL FIX: Bring back fetchAndDecodeAudio
  const { initAudioContext, playZeroLatencyAudio, playFallbackMetronomeClick, playGuideCue, playScheduledGuideCue, getAudioContext, fetchAndDecodeAudio, cancelFutureAudio, setAudioPanRight, setGuideCueVolume } = useWebAudioEngine();
  const getLocalAudioContext = useCallback(() => {
    if (!getAudioContext()) initAudioContext();
    return getAudioContext();
  }, [getAudioContext, initAudioContext]);

  const multitrack = useMultitrackEngine(getLocalAudioContext);
  const [audioSource, setAudioSource] = useState<"youtube" | "local">("youtube");
  const [storedStems, setStoredStems] = useState<StoredAudioStem[]>([]);
  const [isStemsLoading, setIsStemsLoading] = useState(false);
  const [localAudioError, setLocalAudioError] = useState<string | null>(null);
  const localStemsAvailable = multitrack.durationSeconds > 0;
  const isStemsLoadingRef = useRef(false);
  const savedAudioSourceRef = useRef<AudioSourceMode>("youtube");
  const audioSourceRef = useRef<"youtube" | "local">("youtube");
  const localClockRef = useRef<{
    audioTime: number; globalTime: number;
    sourceStartAt?: number; sourceOffset?: number; sourceGlobalTime?: number;
  } | null>(null);

  const getPlaybackTime = useCallback(() => {
    const anchor = localClockRef.current;
    const context = getAudioContext();
    if (!anchor || !context || audioSourceRef.current !== "local") return getGlobalTime();
    if (
      anchor.sourceStartAt !== undefined &&
      anchor.sourceOffset !== undefined &&
      anchor.sourceGlobalTime !== undefined &&
      context.currentTime >= anchor.sourceStartAt
    ) {
      const engine = multitrack.getEngine();
      if (engine.isPlaying) {
        return anchor.sourceGlobalTime + (engine.currentTimeSeconds - anchor.sourceOffset) * 1000;
      }
    }
    return anchor.globalTime + (context.currentTime - anchor.audioTime) * 1000;
  }, [getAudioContext, getGlobalTime, multitrack]);

  const {
    lyricsFontSize, setLyricsFontSize, showChords, setShowChords, chordFormat, setChordFormat,
    isSimplifiedMode, setIsSimplifiedMode, isTracksMode, setIsTracksMode, lineSpacing, setLineSpacing,
    isMetronomeSoundEnabled, setIsMetronomeSoundEnabled,
    isDoubleMetronomeEnabled, setIsDoubleMetronomeEnabled, isDoubleMetronomeEnabledRef,
    localClickVolume, setLocalClickVolume, localClickVolumeRef,
    guideVolume, setGuideVolume, guideVolumeRef,
    youtubeVolume, setYoutubeVolume, youtubeVolumeRef,
    mixerMutes, setMixerMutes, mixerSolos, setMixerSolos,
    toggleMixerMute, toggleMixerSolo, setMixerChannelMute,
    isYoutubeSyncEnabled, setIsYoutubeSyncEnabled,
    isClickGuideHardPannedRight, setIsClickGuideHardPannedRight,
    metronomeSoundType, setMetronomeSoundType, metronomeSoundTypeRef,
    audioLatencyOffsetMs, setAudioLatencyOffsetMs,
    localClickOffset,
  } = useLocalPreferences(realUserId, isOnline);

  const activeMixerBusChannels = audioSource === "local"
    ? (["click", "guide"] as const)
    : (["click", "guide", "yt"] as const);

  useEffect(() => {
    if (audioSource === "local" && mixerSolos.yt) {
      toggleMixerSolo("yt", ["click", "guide", "yt"]);
    }
  }, [audioSource, mixerSolos.yt, toggleMixerSolo]);

  useEffect(() => {
    setAudioPanRight(isClickGuideHardPannedRight);
  }, [isClickGuideHardPannedRight, setAudioPanRight]);

  useEffect(() => {
    setGuideCueVolume(guideVolumeRef.current);
  }, [guideVolume, mixerMutes, mixerSolos, guideVolumeRef, setGuideCueVolume]);

  const {
    loading, loadState, loadingStatus, retryLoad, setlistName, setlistEventName, setlistTeamId, setlistTrackTitles, tracksList, setTracksList, tracksListRef,
    currentTrackIndex, setCurrentTrackIndex, currentTrackIndexRef,
    activeSong, setActiveSong, activeSongRef,
    sections, setSections, sectionsRef,
    activeDisplayKey, setActiveDisplayKey,
    mountTargetSetlistTrackIndex
  } = useSetlistData(setlistId, supabase, localMode);

  // ============================================================================
  // ✅ SURGICAL FIX: RESTORED AUDIO PRELOADERS
  // The audio engine needs these files in memory to actually make sound!
  // ============================================================================

  useEffect(() => {
    if (typeof window === "undefined" || tracksList.length === 0) return;

    // 1. Preload Guide Cues & Saved Timeline Callouts
    const uniqueFiles = new Set<string>();
    tracksList.forEach(track => {
      const structure = track.custom_structure || [];
      structure.forEach(section => {
        const fileName = normalizeSectionNameToAudioFile(section.section_name);
        if (fileName) uniqueFiles.add(fileName);
      });
      getTimelineCalloutEvents(track.songs?.section_timings).forEach((event) => {
        if (event.fileKey) uniqueFiles.add(event.fileKey);
      });
    });
    uniqueFiles.forEach(fileName => fetchAndDecodeAudio(`/sound_files/${encodeURIComponent(fileName)}.wav`, fileName));

    // 2. ✅ SURGICAL FIX: Explicitly Preload the Metronome Sounds!
    const metronomeTypes = ["blip", "bell", "block", "glass"];
    metronomeTypes.forEach(type => {
      fetchAndDecodeAudio(`/sound_files/metronome_${type}_1.wav`, `metronome_${type}_1`);
      fetchAndDecodeAudio(`/sound_files/metronome_${type}_2.wav`, `metronome_${type}_2`);
    });
  }, [tracksList, fetchAndDecodeAudio]);
  // ============================================================================

  const {
    onlineUsers, setOnlineUsers, localPresenceUser, setLocalPresenceUser, localPresenceUserRef,
    isChannelSubscribedRef, realtimeChannelRef, handleToggleMusicDirectorMode
  } = useLivePresence(supabase, simulatedUserId, simulatedRole, localMode);

  useEffect(() => {
    if (localMode) {
      setIsYoutubeSyncEnabled(false);
      if (isPlayingRef.current) executeLocalResetSequence();
    }
  }, [localMode, setIsYoutubeSyncEnabled]);

  function changeAudioSource(source: "youtube" | "local") {
    if (source === audioSourceRef.current) return;
    const song = activeSongRef.current;
    const beat = song && isPlayingRef.current
      ? (beatMapRef.current.sectionStartBeats[currentSectionIndexRef.current] ?? 0) +
        (getGlobalTime() - (mdSectionStartTimeRef.current || getGlobalTime())) / (60000 / (song.tempo || 75))
      : stoppedBeatRef.current ?? (beatMapRef.current.sectionStartBeats[currentSectionIndexRef.current] ?? 0);
    if (isPlayingRef.current || pendingYoutubeStartRef.current) executeLocalResetSequence();
    else playbackCommandRevisionRef.current++;
    if (source === "local") {
      isYtBackingTrackStartRef.current = false;
      pendingYoutubeSyncRef.current = null;
      ytPlayerRef.current?.pauseVideo?.();
    }
    audioSourceRef.current = source;
    setAudioSource(source);
    setLocalAudioError(null);
    if (song) setStoppedLivePosition(beat);
  }

  useEffect(() => {
    let active = true;
    try {
      savedAudioSourceRef.current = getSavedAudioSource(stemUserId);
      changeAudioSource(resolveEffectiveAudioSource(savedAudioSourceRef.current, !localMode));
    } catch (error) {
      console.error("Could not read audio source preference.", error);
    }
    if (stemUserId && !localMode) {
      void refreshSavedAudioSource(stemUserId).then((source) => {
        if (!active || !source) return;
        savedAudioSourceRef.current = source;
        if (audioSourceRef.current !== "local" || source === "local") {
          changeAudioSource(resolveEffectiveAudioSource(source, true));
        }
      }).catch((e) => console.error("Could not sync audio source preference.", e));
    }
    return () => { active = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stemUserId, localMode]);

  type PreloadedSongStemBundle = {
    storedStems: StoredAudioStem[];
    decodedStems: DecodedStem[];
  };
  type PreloadedStemMap = Map<string, PreloadedSongStemBundle>;
  type StemPreloadPromise = Promise<PreloadedSongStemBundle | null>;
  type StemPreloadInFlightMap = Map<string, StemPreloadPromise>;
  const preloadedSongStemsRef = useRef<PreloadedStemMap>(new Map());
  const onStemsFoundRef = useRef<((songId: string) => void) | null>(null);
  const stemPreloadInFlightRef = useRef<StemPreloadInFlightMap>(new Map());
  const preloadedActiveSongIdRef = useRef<string | null>(null);
  const [stemCacheGeneration, setStemCacheGeneration] = useState(0);

  const preloadSongStemBundle = useCallback(async (
    userId: string,
    song: { id: string; title?: string | null; artist?: string | null },
    signal?: AbortSignal,
    requestPermissionIfNeeded = false
  ): Promise<PreloadedSongStemBundle | null> => {
    const existing = preloadedSongStemsRef.current.get(song.id);
    if (existing && existing.decodedStems.length > 0) return existing;

    const inFlight = stemPreloadInFlightRef.current.get(song.id);
    if (inFlight) return inFlight;

    const task = (async (): Promise<PreloadedSongStemBundle | null> => {
      beginStemLoad(song.id);
      try {
      const stems = await resolveSongAudioStems(
        userId,
        song.id,
        song.title ?? "",
        signal,
        song.artist ?? "",
        requestPermissionIfNeeded
      );
      if (signal?.aborted) return null;
      if (stems.length > 0) onStemsFoundRef.current?.(song.id);
      const context = getLocalAudioContext();
      if (!context) throw new Error("The audio context has not been initialized.");

      const decodedStems: DecodedStem[] = stems.length > 0
        ? await decodeStemsWithProgress(song.id, stems, async (stem) => ({
              id: stem.stemId,
              buffer: await context.decodeAudioData(await stem.blob.arrayBuffer()),
              volume: 1,
              muted: false,
              solo: false,
              role: stem.role,
              sourceVersion: stem.updatedAt,
            }))
        : [];

      if (signal?.aborted) return null;
      const bundle: PreloadedSongStemBundle = { storedStems: stems, decodedStems };
      preloadedSongStemsRef.current.delete(song.id);
      preloadedSongStemsRef.current.set(song.id, bundle);
      while (preloadedSongStemsRef.current.size > 2) {
        const oldest = preloadedSongStemsRef.current.keys().next().value;
        if (!oldest || oldest === song.id) break;
        preloadedSongStemsRef.current.delete(oldest);
      }
      return bundle;
      } finally {
        endStemLoad(song.id);
      }
    })().finally(() => {
      stemPreloadInFlightRef.current.delete(song.id);
    });

    stemPreloadInFlightRef.current.set(song.id, task);
    return task;
  }, [getLocalAudioContext]);

  const { clear: clearStems, loadDecoded, crossfadeToDecoded } = multitrack;
  useEffect(() => {
    onStemsFoundRef.current = (songId) => {
      if (songId !== activeSongRef.current?.id || !stemUserId || !shouldUseLocalStems(stemUserId, getSavedAudioSource(stemUserId))) return;
      setIsLyricsMode(false);
      setIsSimplifiedMode(false);
      setIsTracksMode(true);
    };
    return () => { onStemsFoundRef.current = null; };
  });
  const pendingSongCrossfadeRef = useRef<{
    nextTrackIndex: number;
    targetSectionIndex: number;
    fadeStartTime: number;
    songEndTime: number;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const wasPlaying = isPlayingRef.current;

    if (!stemUserId || !activeSong?.id) {
      if (!wasPlaying) executeLocalResetSequence();
      preloadedActiveSongIdRef.current = null;
      clearStems();
      setStoredStems([]);
      isStemsLoadingRef.current = false;
      setIsStemsLoading(false);
      return () => controller.abort();
    }

    const applyReadyBundle = (bundle: PreloadedSongStemBundle, alreadyLoadedInJump: boolean) => {
      if (!alreadyLoadedInJump) {
        if (!wasPlaying) {
          executeLocalResetSequence();
        } else if (audioSourceRef.current === "local") {
          try { multitrack.getEngine().stop(); } catch {}
        }
        if (bundle.decodedStems.length > 0) {
          loadDecoded(bundle.decodedStems);
        } else {
          clearStems();
        }
        preloadedActiveSongIdRef.current = activeSong.id;
        setStoredStems(bundle.storedStems);
      }

      isStemsLoadingRef.current = false;
      setIsStemsLoading(false);

      if (bundle.decodedStems.length > 0) {
        if (shouldUseLocalStems(stemUserId, savedAudioSourceRef.current) && audioSourceRef.current !== "local") {
          changeAudioSource("local");
        }
        if (isPlayingRef.current && audioSourceRef.current === "local" && !multitrack.getEngine().isPlaying) {
          const song = activeSongRef.current;
          const audioCtx = getAudioContext();
          if (song && audioCtx) {
            const beatSpeedSecs = 60 / (song.tempo || 75);
            const sectionStartBeat = beatMapRef.current.sectionStartBeats[currentSectionIndexRef.current] || 0;
            const localOffsetMs = Math.max(0, song.youtube_sync_offset_ms || 0);
            const now = getPlaybackTime();
            const startAt = audioCtx.currentTime + 0.035;
            const elapsedMs = now + (startAt - audioCtx.currentTime) * 1000 - (mdSectionStartTimeRef.current || now);
            const rawTime = (sectionStartBeat * beatSpeedSecs * 1000 + elapsedMs + localOffsetMs) / 1000;
            const sourceStartAt = startAt + Math.max(0, -rawTime);
            const sourceOffset = Math.max(0, rawTime);
            const sourceGlobalTime = now + (sourceStartAt - audioCtx.currentTime) * 1000;
            try {
              multitrack.getEngine().play(sourceOffset, sourceStartAt);
              audioContextStartTimeRef.current = sourceStartAt - (sourceOffset - localOffsetMs / 1000);
              mdSectionStartTimeRef.current =
                sourceGlobalTime - ((sourceOffset - localOffsetMs / 1000 - sectionStartBeat * beatSpeedSecs) * 1000);
              localClockRef.current = { audioTime: audioCtx.currentTime, globalTime: now, sourceStartAt, sourceOffset, sourceGlobalTime };
            } catch {}
          }
        }
      } else if (audioSourceRef.current === "local" && !localMode && !isStemsLoadingRef.current && storedStems.length === 0) {
        changeAudioSource("youtube");
      }
    };

    const cachedBundle = preloadedSongStemsRef.current.get(activeSong.id);
    if (cachedBundle && cachedBundle.decodedStems.length > 0) {
      const alreadyLoadedInJump = preloadedActiveSongIdRef.current === activeSong.id;
      applyReadyBundle(cachedBundle, alreadyLoadedInJump);
      return () => controller.abort();
    }

    isStemsLoadingRef.current = true;
    if (!wasPlaying) {
      executeLocalResetSequence();
    } else if (audioSourceRef.current === "local") {
      try { multitrack.getEngine().stop(); } catch {}
    }
    preloadedActiveSongIdRef.current = null;
    clearStems();
    setStoredStems([]);
    setIsStemsLoading(true);

    void preloadSongStemBundle(stemUserId, activeSong, controller.signal).then((bundle) => {
      if (controller.signal.aborted || !bundle) return;
      applyReadyBundle(bundle, false);
    }).catch((e) => {
      if (!controller.signal.aborted) {
        isStemsLoadingRef.current = false;
        console.error("Could not load local stems.", e);
        setLocalAudioError(e instanceof Error ? e.message : "Could not load local stems.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) {
        isStemsLoadingRef.current = false;
        setIsStemsLoading(false);
      }
    });
    
    return () => { controller.abort(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stemUserId, activeSong?.id, localMode, clearStems, loadDecoded]);

  function selectAudioSource(source: AudioSourceMode) {
    if (source === "youtube" && localMode) {
      openNoConnectionModal("YouTube playback");
      return;
    }
    savedAudioSourceRef.current = source;
    const effective = resolveEffectiveAudioSource(source, !localMode);
    changeAudioSource(effective);
    if (stemUserId) void saveAudioSourcePreference(stemUserId, source).catch(console.error);

    if (effective === "local" && stemUserId) {
      const targetSong = isPlayingRef.current ? playingSongRef.current : activeSongRef.current;
      if (targetSong?.id) {
        preloadedSongStemsRef.current.delete(targetSong.id);
        preloadedActiveSongIdRef.current = null;
        isStemsLoadingRef.current = true;
        setIsStemsLoading(true);
        setLocalAudioError(null);
        void preloadSongStemBundle(stemUserId, targetSong, undefined, true)
          .then((bundle) => {
            if (!bundle) return;
            setStoredStems(bundle.storedStems);
            if (bundle.decodedStems.length > 0) {
              loadDecoded(bundle.decodedStems);
              preloadedActiveSongIdRef.current = targetSong.id;
              setStemCacheGeneration((gen) => gen + 1);
            }
          })
          .catch((err) => {
            console.error("Could not auto-mount stems from linked folder.", err);
            setLocalAudioError(err instanceof Error ? err.message : "Could not load local stems.");
          })
          .finally(() => {
            isStemsLoadingRef.current = false;
            setIsStemsLoading(false);
          });
      }
    }
  }
  const controlFeedback = useControlFeedback();
  const [midiZoomSteps, setMidiZoomSteps] = useState(0);
  const [keyOverrides, setKeyOverrides] = useState<Record<string, string>>({});
  const keyOverridesRef = useRef<Record<string, string>>({});
  const localClickOffsetMsRef = localClickOffset.offsetMsRef;
  const [currentDriftMs, setCurrentDriftMs] = useState<number | null>(null);
  const [isTestingSync, setIsTestingSync] = useState<boolean>(false);
  const [testVisualBeat, setTestVisualBeat] = useState<number>(1);
  const [playbackClockNotice, setPlaybackClockNotice] = useState<string | null>(null);

  // ✅ SURGICAL ADDITION: Pause state tracking
  const [isPaused, setIsPaused] = useState(false);
  const [recordingAccumulatedMs, setRecordingAccumulatedMs] = useState(0);

  // ✅ Keeps paused state synced for the logger
  const isPausedRef = useRef(false);


  const latestMdBroadcastRef = useRef<{ mdId: string | null, timestamp: number }>({ mdId: null, timestamp: 0 });

  const [currentMeasureLength, setCurrentMeasureLength] = useState<number>(4);
  const lastVisualMeasureLengthRef = useRef<number>(4);

  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState<boolean>(false);
  const [isMdLockModalOpen, setIsMdLockModalOpen] = useState<boolean>(false);
  const [isAddBlockModalOpen, setIsAddBlockModalOpen] = useState<boolean>(false);

  // ✅ SURGICAL ADDITION: Chapters & Looping Engine State
  const [isChaptersModalOpen, setIsChaptersModalOpen] = useState(false);
  const [isUserLobbyOpen, setIsUserLobbyOpen] = useState(false);

  // ✅ SURGICAL ADDITION: Chat Engine & MD Tracking State
  const [lobbyMessages, setLobbyMessages] = useState<any[]>([]);
  const prevMdRef = useRef<string | null>(null);

  // ✅ SURGICAL ADDITION: MD Request State
  const [mdRequest, setMdRequest] = useState<any | null>(null);

  // ✅ SURGICAL FIX: Missing State Variables
  const [, setUnreadMessageCount] = useState(0);
  const isUserLobbyOpenRef = useRef(isUserLobbyOpen);

  const [explicitScrubBeat, setExplicitScrubBeat] = useState<number | null>(null);
  const stoppedBeatRef = useRef<number | null>(null);

  useEffect(() => {
    isUserLobbyOpenRef.current = isUserLobbyOpen;
    if (isUserLobbyOpen) setUnreadMessageCount(0); // Clear on open
  }, [isUserLobbyOpen]);

  // ✅ SURGICAL FIX: Initialize empty! Synced history timestamps will now trigger the badge.
  const [lastReadTimes, setLastReadTimes] = useState<Record<string, number>>({});

  const totalUnreadCount = useMemo(() => {
    let count = 0;
    lobbyMessages.forEach(msg => {
      if (msg.senderId === localPresenceUser?.id) return;
      if (msg.targetUserId === localPresenceUser?.id) {
        const lastRead = lastReadTimes[msg.senderId] || 0;
        if (msg.timestamp > lastRead) count++;
      } else if (!msg.targetUserId) {
        const lastRead = lastReadTimes['global'] || 0;
        if (msg.timestamp > lastRead) count++;
      }
    });
    return count;
  }, [lobbyMessages, lastReadTimes, localPresenceUser]);

  const lobbyMessagesRef = useRef(lobbyMessages);
  useEffect(() => { lobbyMessagesRef.current = lobbyMessages; }, [lobbyMessages]);

  // ✅ SURGICAL ADDITION: Ping Engine State & UI Cooldown
  const [pingAlert, setPingAlert] = useState<{ senderName: string, isWhisper: boolean, text: string } | null>(null);
  const [pingCooldown, setPingCooldown] = useState<number>(0);

  useEffect(() => {
    if (pingCooldown > 0) {
      const timer = setTimeout(() => setPingCooldown(prev => prev - 1), 1000);
      return () => clearTimeout(timer);
    }
  }, [pingCooldown]);

  // ✅ SURGICAL ADDITION: Smart Available Sections Fetcher
  const [availableSongSections, setAvailableSongSections] = useState<string[]>([]);

  // Ephemeral Chat Sender
  const sendChatMessage = (text: string, targetUserId?: string) => {
    if (!localPresenceUserRef.current) return;
    const msg = {
      id: Math.random().toString(36).substring(2, 9),
      senderId: localPresenceUserRef.current.id,
      senderName: localPresenceUserRef.current.name || "User",
      text,
      targetUserId,
      timestamp: getGlobalTime(),
      seenBy: [] // ✅ Initialize empty read receipt array
    };
    setLobbyMessages(prev => [...prev, msg].slice(-100)); // Keep last 100
    if (realtimeChannelRef.current) {
      realtimeChannelRef.current.send({ type: "broadcast", event: "lobby_chat", payload: msg });
    }
  };

  // ✅ SURGICAL ADDITION: Network Read Receipt Broadcaster
  const sendReadReceipt = useCallback((messageId: string) => {
    if (!realtimeChannelRef.current || !localPresenceUserRef.current) return;
    realtimeChannelRef.current.send({
      type: "broadcast",
      event: "lobby_chat_seen",
      payload: {
        messageId,
        reader: {
          id: localPresenceUserRef.current.id,
          avatar: localPresenceUserRef.current.avatar,
          initials: localPresenceUserRef.current.initials,
          name: localPresenceUserRef.current.name
        }
      }
    });
  }, []);

  // ✅ SURGICAL FIX: Ephemeral Ping Sender now carries the message payload!
  const sendPingMessage = (text: string, targetUserId?: string) => {
    if (pingCooldown > 0) return;
    setPingCooldown(60); // Start 60-second cooldown

    if (realtimeChannelRef.current && localPresenceUserRef.current) {
      realtimeChannelRef.current.send({
        type: "broadcast",
        event: "lobby_ping",
        payload: {
          senderName: localPresenceUserRef.current.name || "User",
          targetUserId: targetUserId || null,
          text
        }
      });
      // Mirror it as a local chat message so the sender sees it in their timeline
      sendChatMessage(`🔔 Ping: ${text}`, targetUserId);
    }
  };



  // Sheet View horizontal paging is managed by SetlistSheetCarousel via GPU transforms.

  useEffect(() => {
    if (!activeSong?.id) {
      setAvailableSongSections([]);
      return;
    }
    let isCurrentRequest = true;
    setAvailableSongSections([]);
    const fetchAvailableSections = async () => {
      try {
        // ✅ SURGICAL FIX: Wrapped in try/catch to prevent aggressive Chrome Extensions
        // from throwing unhandled network exceptions and crashing the React sync thread!
        const { data, error } = await supabase
          .from("song_sections")
          .select("section_name")
          .eq("song_id", activeSong.id);

        if (isCurrentRequest && !error && data) {
          const uniqueNames = Array.from(new Set(data.map((section) => section.section_name)));
          setAvailableSongSections(uniqueNames);
        }
      } catch (err) {
        if (isCurrentRequest) console.warn("Could not load available song sections:", err);
      }
    };
    void fetchAvailableSections();
    return () => { isCurrentRequest = false; };
  }, [activeSong?.id]);

  const [isStructureModalOpen, setIsStructureModalOpen] = useState(false);
  const [draggedSectionIndex, setDraggedSectionIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [isSavingStructure, setIsSavingStructure] = useState(false);
  const [structureSaveError, setStructureSaveError] = useState<string | null>(null);
  const [isTransposerOpen, setIsTransposerOpen] = useState(false);
  const [modalRoot, setModalRoot] = useState("G");
  const [modalAccidental, setModalAccidental] = useState<"" | "#" | "b">("");

  // ✅ SURGICAL ADDITION: Telemetry States
  const [isRecordModalOpen, setIsRecordModalOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingStartTime, setRecordingStartTime] = useState<number | null>(null);
  const [rehearsalHistory, setRehearsalHistory] = useState<RehearsalHistoryItem[]>([]);
  const [telemetrySaveError, setTelemetrySaveError] = useState<string | null>(null);
  const isRecordingRef = useRef(false);
  const rehearsalHistoryRef = useRef<RehearsalHistoryItem[]>([]);
  const playbackTelemetrySessionRef = useRef<PlaybackTelemetrySession | null>(null);
  const stopPlaybackTelemetryRef = useRef<() => Promise<void>>(async () => {});
  const telemetryUpdateRevisionRef = useRef(0);
  const jumpReasonRef = useRef<"Auto Play" | "Quick Play" | "Queued">("Auto Play");

  const [isLyricsMode, setIsLyricsMode] = useState<boolean>(false);

  const [isPlayingFlow, setIsPlayingFlow] = useState(false);
  useNativePlaybackGuard("live-setlist", isPlayingFlow);
  const [playbackSessionId, setPlaybackSessionId] = useState(0);
  const [currentSectionIndex, setCurrentSectionIndex] = useState<number>(0);
  const [currentBeat] = useState<number>(1);
  const [tracksPlayheadBeat, setTracksPlayheadBeat] = useState(0);
  const midiScrubRef = useRef<{ beat: number; time: number } | null>(null);
  const [midiBeatLight, setMidiBeatLight] = useState<number | null>(null);
  const [clickSpeedSelection, setClickSpeedSelection] = useState<MetronomeSpeed | null>(null);
  const clickSpeed = clickSpeedSelection ?? (isDoubleMetronomeEnabled ? "double" : "default");
  const [clickPattern, setClickPattern] = useState<MetronomePattern>("default");
  const clickSpeedRef = useRef<MetronomeSpeed>("default");
  const clickPatternRef = useRef<MetronomePattern>("default");
  useEffect(() => { clickSpeedRef.current = clickSpeed; }, [clickSpeed]);
  useEffect(() => { clickPatternRef.current = clickPattern; }, [clickPattern]);
  const [activeLineIndex, setActiveLineIndex] = useState<number>(0);
  const [showSyncBack, setShowSyncBack] = useState<boolean>(false);

  const [playingTrackIndex, setPlayingTrackIndex] = useState<number>(0);
  const [queuedTrackIndex, setQueuedTrackIndex] = useState<number | null>(null);
  const [queuedSectionIndex, setQueuedSectionIndex] = useState<number | null>(null);

  // Pre-decode stems for all songs in the setlist so cross-song jumps fire with 0ms audio gap
  useEffect(() => {
    if (!stemUserId || tracksList.length === 0) return;
    const controller = new AbortController();

    const orderedIndices: number[] = [];
    const seenIndices = new Set<number>();
    const addIndex = (idx: number | null) => {
      if (idx !== null && idx >= 0 && idx < tracksList.length && !seenIndices.has(idx)) {
        seenIndices.add(idx);
        orderedIndices.push(idx);
      }
    };

    addIndex(currentTrackIndex);
    addIndex(queuedTrackIndex);
    for (let offset = 1; offset < tracksList.length; offset++) {
      addIndex((currentTrackIndex + offset) % tracksList.length);
    }

    void (async () => {
      for (const idx of orderedIndices) {
        if (controller.signal.aborted) return;
        const song = tracksList[idx]?.songs;
        if (!song?.id || preloadedSongStemsRef.current.has(song.id)) continue;
        try {
          await preloadSongStemBundle(stemUserId, song, controller.signal);
        } catch {}
      }
    })();

    return () => controller.abort();
  }, [stemUserId, currentTrackIndex, queuedTrackIndex, tracksList, preloadSongStemBundle, stemCacheGeneration]);

  const lastAudioBeatRef = useRef<number>(1);
  const lastVisualBeatRef = useRef<number>(1);
  const hasPlayedCueRef = useRef<boolean>(false);
  const isAutoScrollingRef = useRef<boolean>(false);
  const playingTrackIndexRef = useRef<number>(0);
  const playingSongRef = useRef<SongRecord | null>(null);
  const playingSectionsRef = useRef<ArrangementSection[]>([]);
  const queuedTrackIndexRef = useRef<number | null>(null);
  const queuedSectionIndexRef = useRef<number | null>(null);
  const clickTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const pendingYoutubeStartRef = useRef<{
    trackIndex: number;
    sectionIndex: number;
    exactBeat: number | null;
    expectedYoutubeTime: number;
    videoId: string | null;
    commandInFlight: boolean;
    commandIssued: boolean;
    commandRevision: number;
  } | null>(null);
  const youtubePlaybackStartedHandlerRef = useRef<(currentTimeSeconds: number, videoId?: string) => void>(() => {});
  const youtubePlaybackErrorHandlerRef = useRef<() => void>(() => {});
  const beginYoutubeBackedStartRef = useRef<() => void>(() => {});
  const pendingQuantizedJumpRef = useRef<{ trackIndex: number; sectionIndex: number; jumpTime: number } | null>(null);
  const isYtBackingTrackStartRef = useRef<boolean>(false);
  const activeLineIndexRef = useRef<number>(0);
  const isPlayingRef = useRef(false);
  const playbackSyncRevisionRef = useRef(0);
  const playbackCommandRevisionRef = useRef(0);
  const autoAdvanceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playbackAuthorityRef = useRef<PlaybackAuthority | null>(null);
  const acceptedPlaybackRevisionRef = useRef<{
    authorityConnectionId: string;
    authoritySessionId: string;
    revision: number;
  } | null>(null);
  const outgoingPlaybackSessionRef = useRef<{
    authorityConnectionId: string;
    authoritySessionId: string;
    revision: number;
  } | null>(null);
  const currentSectionIndexRef = useRef(0);
  const sectionStartTimeRef = useRef<number>(0);
  const pauseOffsetMsRef = useRef<number>(0);
  const lastBeatRef = useRef<number>(1);
  const animationFrameRef = useRef<number | null>(null);
  const pendingPlaybackStateRef = useRef<PlaybackStatePayload | null>(null);
  const handleSyncCommandRef = useRef<(payload: PlaybackStatePayload, validatedReplay?: boolean) => void>(() => {});
  const playbackStateRetryRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // const sectionRefs = useRef<{ [key: string]: HTMLDivElement | null }>({});
  const audioContextStartTimeRef = useRef<number | null>(null);
  const mediaSyncOffsetMsRef = useRef(0);
  const audioContextResumePromiseRef = useRef<Promise<void> | null>(null);
  const pendingAudioClockCorrectionRef = useRef<{
    correctionMs: number;
    applyAtAudioTime: number | null;
  } | null>(null);
  const astTreeRef = useRef<CompiledSectionToken[]>([]);
  const mdSectionStartTimeRef = useRef<number | null>(null);
  const youtubeStartTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingYoutubeSyncRef = useRef<{
    sectionIndex: number;
    sectionStartTime: number;
    mode: "start" | "explicit-jump" | "snapshot";
  } | null>(null);

  const backdropProgressRef = useRef<HTMLDivElement | null>(null);
  const accentProgressBarRef = useRef<HTMLDivElement | null>(null);
  // const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const simplifiedProgressBarRef = useRef<HTMLDivElement | null>(null);

  // ✅ SURGICAL FIX: Independent memory arrays for every song in the carousel!
  const trackScrollRefs = useRef<React.MutableRefObject<HTMLDivElement | null>[]>([]);
  if (trackScrollRefs.current.length !== tracksList.length) {
    trackScrollRefs.current = tracksList.map((_, i) => trackScrollRefs.current[i] || { current: null });
  }

  const trackSectionRefs = useRef<React.MutableRefObject<{ [key: string]: HTMLDivElement | null }>[]>([]);
  if (trackSectionRefs.current.length !== tracksList.length) {
    trackSectionRefs.current = tracksList.map((_, i) => trackSectionRefs.current[i] || { current: {} });
  }

  const metronomeRefs = useRef<(HTMLDivElement | null)[]>([null, null, null, null]);



  useEffect(() => { playingTrackIndexRef.current = playingTrackIndex; }, [playingTrackIndex]);
  useEffect(() => { queuedTrackIndexRef.current = queuedTrackIndex; }, [queuedTrackIndex]);
  useEffect(() => { queuedSectionIndexRef.current = queuedSectionIndex; }, [queuedSectionIndex]);

  useEffect(() => {
    if (!loading) {
      const t = setTimeout(() => {
        if (backdropProgressRef.current) backdropProgressRef.current.style.transform = "scaleX(0)";
        if (accentProgressBarRef.current) accentProgressBarRef.current.style.transform = "scaleX(0)";
        if (simplifiedProgressBarRef.current) simplifiedProgressBarRef.current.style.transform = "scaleX(0)";
      }, 100);
      return () => clearTimeout(t);
    }
  }, [loading]);

  useEffect(() => {
    if (!showSyncBack && !isSimplifiedMode && !isTracksMode) {
      const activeLineId = `line-${currentSectionIndex}-${activeLineIndex}`;

      const activeContainer = trackScrollRefs.current[currentTrackIndex]?.current;
      const targetLine = activeContainer?.querySelector(`#${activeLineId}`) as HTMLElement | null;

      if (activeContainer && targetLine) {
        isAutoScrollingRef.current = true;
        const containerRect = activeContainer.getBoundingClientRect();
        const lineRect = targetLine.getBoundingClientRect();
        const targetTop =
          activeContainer.scrollTop +
          (lineRect.top - containerRect.top) -
          (activeContainer.clientHeight / 2) +
          (lineRect.height / 2);
        activeContainer.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
        const timeout = setTimeout(() => { isAutoScrollingRef.current = false; }, 550);
        return () => clearTimeout(timeout);
      }
    }
  }, [activeLineIndex, currentSectionIndex, isPlayingFlow, showSyncBack, currentTrackIndex, isSimplifiedMode, isTracksMode]);

  useEffect(() => {
    let reqId: number;
    const testVisualRef = { current: 1 };

    if (isTestingSync) {
      const startTime = performance.now();
      const tick = (timestamp: number) => {
        const elapsed = timestamp - startTime;
        const visElapsed = elapsed - audioLatencyOffsetMs;
        const visBeat = Math.floor(Math.max(0, visElapsed) / 500) % 4 + 1;
        if (visBeat !== testVisualRef.current) {
           testVisualRef.current = visBeat;
           setTestVisualBeat(visBeat);
        }
        reqId = requestAnimationFrame(tick);
      };
      reqId = requestAnimationFrame(tick);
    } else {
       setTestVisualBeat(1);
    }
    return () => { if (reqId) cancelAnimationFrame(reqId); };
  }, [isTestingSync, audioLatencyOffsetMs]);

  useEffect(() => { if (!isSettingsModalOpen) setIsTestingSync(false); }, [isSettingsModalOpen]);

  useEffect(() => {
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("onpraise-playmode", { detail: isPlayingFlow }));
    return () => { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("onpraise-playmode", { detail: false })); };
  }, [isPlayingFlow]);

  // ✅ Keeps refs perfectly synced for the tracker hook
  useEffect(() => { isRecordingRef.current = isRecording; }, [isRecording]);
  useEffect(() => { isPausedRef.current = isPaused; }, [isPaused]);
  useEffect(() => { rehearsalHistoryRef.current = rehearsalHistory; }, [rehearsalHistory]);

  const telemetryWriteQueueRef = useRef<Promise<void>>(Promise.resolve());

  function formatTelemetryDuration(durationMs: number) {
    const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
    const hours = Math.floor(totalSeconds / 3600).toString().padStart(2, "0");
    const minutes = Math.floor((totalSeconds % 3600) / 60).toString().padStart(2, "0");
    const seconds = (totalSeconds % 60).toString().padStart(2, "0");
    return hours === "00" ? `${minutes}:${seconds}` : `${hours}:${minutes}:${seconds}`;
  }

  function formatTelemetryError(error: unknown) {
    if (error instanceof Error) return `${error.name}: ${error.message}`;
    if (error && typeof error === "object") {
      const fields = Object.fromEntries(
        Object.getOwnPropertyNames(error).map((key) => {
          const value = (error as Record<string, unknown>)[key];
          return [key, value === undefined ? "<undefined>" : value];
        })
      );
      return Object.keys(fields).length > 0
        ? JSON.stringify(fields)
        : `Empty error object (${Object.prototype.toString.call(error)})`;
    }
    return String(error);
  }

  async function persistTelemetryUpdate(update: TelemetryUpdate, targetSetlistId = setlistId) {
    if (!targetSetlistId) {
      setTelemetrySaveError("Telemetry could not be saved because the setlist is unavailable.");
      return;
    }

    const persistedUpdate: TelemetryUpdate = {
      ...update,
      ...(update.recording_start_time != null
        ? { recording_start_time: Math.round(update.recording_start_time) }
        : {}),
      ...(typeof update.recording_accumulated_ms === "number"
        ? { recording_accumulated_ms: Math.round(update.recording_accumulated_ms) }
        : {}),
      ...(Array.isArray(update.rehearsal_history)
        ? {
            rehearsal_history: update.rehearsal_history.map((item) => ({
              ...item,
              timestamp: Math.round(item.timestamp),
            })),
          }
        : {}),
    };

    if (targetSetlistId === setlistId && hasCurrentPlaybackAuthority()) {
      sendSupabaseBroadcast({ action: "TELEMETRY_SYNC", ...persistedUpdate });
    }

    const write = telemetryWriteQueueRef.current.catch(() => undefined).then(async () => {
      const { data, error } = await supabase
        .from("setlists")
        .update(persistedUpdate)
        .eq("id", targetSetlistId)
        .select("id")
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        throw new Error("No setlist row was updated; the setlist may be missing or the current role may not have UPDATE permission.");
      }
    });
    telemetryWriteQueueRef.current = write;

    try {
      await write;
      setTelemetrySaveError(null);
    } catch (error) {
      console.error(`Failed to save rehearsal telemetry: ${formatTelemetryError(error)}`);
      setTelemetrySaveError("Lobby telemetry is synced, but rehearsal history could not be saved for later sessions.");
    }
  }

  function applyTelemetryUpdate(update: TelemetryUpdate) {
    telemetryUpdateRevisionRef.current += 1;
    if (typeof update.is_recording === "boolean") {
      setIsRecording(update.is_recording);
      isRecordingRef.current = update.is_recording;
    }
    if (typeof update.is_paused === "boolean") {
      setIsPaused(update.is_paused);
      isPausedRef.current = update.is_paused;
    }
    if ("recording_start_time" in update) setRecordingStartTime(update.recording_start_time ?? null);
    if (typeof update.recording_accumulated_ms === "number" && Number.isFinite(update.recording_accumulated_ms)) {
      setRecordingAccumulatedMs(update.recording_accumulated_ms);
    }
    if (Array.isArray(update.rehearsal_history)) {
      rehearsalHistoryRef.current = update.rehearsal_history;
      setRehearsalHistory(update.rehearsal_history);
    }
  }

  function updateRehearsalHistory(history: RehearsalHistoryItem[]) {
    const cappedHistory = history.slice(0, 100);
    rehearsalHistoryRef.current = cappedHistory;
    setRehearsalHistory(cappedHistory);
    return cappedHistory;
  }

  async function startPlaybackTelemetry() {
    if (localMode) return;
    if (!localPresenceUserRef.current?.isMD || playbackTelemetrySessionRef.current) return;

    const startedAt = getGlobalTime();
    const ownsRecording = !isRecordingRef.current;
    const sessionNumber = rehearsalHistoryRef.current.reduce((largest, item) => {
      const match = /^Session #(\d+)$/.exec(item.title);
      return match ? Math.max(largest, Number(match[1])) : largest;
    }, 0) + 1;
    const sessionHistory = updateRehearsalHistory([
      { timestamp: startedAt, title: `Session #${sessionNumber}`, label: "Playback started" },
      ...rehearsalHistoryRef.current,
    ]);

    playbackTelemetrySessionRef.current = { setlistId, sessionNumber, startedAt, ownsRecording };
    if (ownsRecording) {
      isRecordingRef.current = true;
      setIsRecording(true);
      setIsPaused(false);
      setRecordingAccumulatedMs(0);
      setRecordingStartTime(startedAt);
    }

    await persistTelemetryUpdate({
      rehearsal_history: sessionHistory,
      ...(ownsRecording
        ? {
            is_recording: true,
            is_paused: false,
            recording_start_time: startedAt,
            recording_accumulated_ms: 0,
          }
        : {}),
    });
  }

  async function stopPlaybackTelemetry() {
    const session = playbackTelemetrySessionRef.current;
    if (!session) return;

    playbackTelemetrySessionRef.current = null;
    const stoppedAt = getGlobalTime();
    const sessionHistory = updateRehearsalHistory([
      {
        timestamp: stoppedAt,
        title: `Session #${session.sessionNumber}`,
        label: `Playback stopped · ${formatTelemetryDuration(stoppedAt - session.startedAt)}`,
      },
      ...rehearsalHistoryRef.current,
    ]);
    const update: TelemetryUpdate = { rehearsal_history: sessionHistory };

    if (session.ownsRecording) {
      isRecordingRef.current = false;
      setIsRecording(false);
      setIsPaused(false);
      setRecordingStartTime(null);
      setRecordingAccumulatedMs(0);
      update.is_recording = false;
      update.is_paused = false;
      update.recording_start_time = null;
      update.recording_accumulated_ms = 0;
    }

    await persistTelemetryUpdate(update, session.setlistId);
  }

  stopPlaybackTelemetryRef.current = stopPlaybackTelemetry;

  // ✅ SURGICAL ADDITION: Dedicated Postgres Listener for Telemetry
  useEffect(() => {
    if (!setlistId || localMode) return;
    let isCurrent = true;

    setIsRecording(false);
    isRecordingRef.current = false;
    setIsPaused(false);
    isPausedRef.current = false;
    setRecordingAccumulatedMs(0);
    setRecordingStartTime(null);
    setRehearsalHistory([]);
    rehearsalHistoryRef.current = [];
    setTelemetrySaveError(null);

    const fetchTelemetry = async () => {
       const requestRevision = telemetryUpdateRevisionRef.current;
       const { data, error } = await supabase
        .from('setlists')
        .select('is_recording, is_paused, recording_accumulated_ms, recording_start_time, rehearsal_history')
        .eq('id', setlistId)
        .single();

       if (!isCurrent) return;
       if (requestRevision !== telemetryUpdateRevisionRef.current) return;
       if (error) {
         console.error("🚨 Telemetry Fetch Error:", error.message);
         return;
       }

       if (data) {
          applyTelemetryUpdate({
            is_recording: data.is_recording || false,
            is_paused: data.is_paused || false,
            recording_accumulated_ms: Number(data.recording_accumulated_ms) || 0,
            recording_start_time: data.recording_start_time,
            rehearsal_history: data.rehearsal_history || []
          });
       }
    }
    const telemetryChannel = supabase.channel(`telemetry_${setlistId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'setlists', filter: `id=eq.${setlistId}` }, (payload) => {
        applyTelemetryUpdate({
          is_recording: payload.new.is_recording || false,
          is_paused: payload.new.is_paused || false,
          recording_accumulated_ms: Number(payload.new.recording_accumulated_ms) || 0,
          recording_start_time: payload.new.recording_start_time,
          rehearsal_history: payload.new.rehearsal_history || []
        });
      }).subscribe((status) => {
        if (status === "SUBSCRIBED") void fetchTelemetry();
      });

    return () => {
      isCurrent = false;
      if (playbackTelemetrySessionRef.current?.setlistId === setlistId) void stopPlaybackTelemetryRef.current();
      void supabase.removeChannel(telemetryChannel);
    };
  }, [setlistId, localMode]);

  const updateMetronomeUI = (activeBeat: number, isPlaying: boolean, measureLength: number = 4, absoluteBeat?: number) => {
    // ✅ SURGICAL FIX: Directly calculate negative sub-beats to perfectly glide through pre-rolls without snapping to 0
    if (isTracksMode || isPlaying) {
      if (isPlaying && mdSectionStartTimeRef.current && activeSongRef.current) {
        const beatDurationMs = (60 / (activeSongRef.current.tempo || 75)) * 1000;
        const elapsedMs = getGlobalTime() - mdSectionStartTimeRef.current;
        const sectionStartBeat = beatMapRef.current.sectionStartBeats[currentSectionIndexRef.current] || 0;
        setTracksPlayheadBeat(sectionStartBeat + (elapsedMs / beatDurationMs));
      } else if (absoluteBeat !== undefined) {
        setTracksPlayheadBeat(absoluteBeat);
      }
    }

    // 1. Standard UI Metronome
    metronomeRefs.current.forEach((el, index) => {
      if (!el) return;
      const beatNum = index + 1;
      if (beatNum > measureLength) { el.style.display = 'none'; return; }
      else { el.style.display = 'flex'; }
      el.className = "w-6 h-6 items-center justify-center font-mono font-black text-[10px] rounded border transition-all duration-75 select-none";
      if (isPlaying && activeBeat === beatNum) {
        if (beatNum === measureLength) el.classList.add("bg-[#faba37]", "text-white", "border-[#e0a22b]");
        else el.classList.add("bg-blue-600", "text-white", "border-blue-500");
      } else {
        el.classList.add("bg-white", "text-zinc-200", "border-zinc-100");
      }
    });
  };

  const beatMapRef = useRef<CompiledBeatMap>({ totalBeats: 0, nodes: [], sectionStartBeats: [] });

  const updatePlaybackAuthority = (authority: PlaybackAuthority | null) => {
    const current = playbackAuthorityRef.current;
    if (
      current?.userId === authority?.userId &&
      current?.connectionId === authority?.connectionId &&
      current?.sessionId === authority?.sessionId
    ) return;

    playbackAuthorityRef.current = authority;
    acceptedPlaybackRevisionRef.current = null;
    pendingPlaybackStateRef.current = null;
  };

  const hasCurrentPlaybackAuthority = () => {
    const user = localPresenceUserRef.current;
    if (localMode) return Boolean(user?.isMD);
    const authority = playbackAuthorityRef.current;
    return Boolean(
      user?.isMD &&
      authority &&
      authority.userId === user.id &&
      authority.connectionId === user.connectionId &&
      authority.sessionId === user.authoritySessionId
    );
  };

  const handleTogglePlaybackAuthority = () => {
    const wasMd = localPresenceUserRef.current?.isMD === true;
    handleToggleMusicDirectorMode();
    const currentUser = localPresenceUserRef.current;
    if (currentUser?.isMD === wasMd) return;

    updatePlaybackAuthority(
      currentUser?.isMD && currentUser.id && currentUser.connectionId && currentUser.authoritySessionId
        ? {
            userId: currentUser.id,
            connectionId: currentUser.connectionId,
            sessionId: currentUser.authoritySessionId
          }
        : null
    );
  };

  const validatePlaybackPayload = (payload: PlaybackStatePayload) => {
    if (!VERSIONED_PLAYBACK_ACTIONS.has(payload.action || "")) return true;

    if (
      payload.action === "PLAYBACK_STATE" &&
      payload.targetConnectionId !== localPresenceUserRef.current?.connectionId
    ) return false;

    const authority = playbackAuthorityRef.current;
    if (
      authority === null ||
      payload.setlistId !== setlistId ||
      payload.authorityUserId !== authority.userId ||
      payload.authorityConnectionId !== authority.connectionId ||
      payload.authoritySessionId !== authority.sessionId ||
      !Number.isSafeInteger(payload.revision) ||
      (payload.revision as number) < 1
    ) {
      return false;
    }

    const accepted = acceptedPlaybackRevisionRef.current;
    if (accepted) {
      if (
        accepted.authorityConnectionId !== authority.connectionId ||
        accepted.authoritySessionId !== payload.authoritySessionId ||
        (payload.revision as number) <= accepted.revision
      ) return false;
    }

    acceptedPlaybackRevisionRef.current = {
      authorityConnectionId: authority.connectionId,
      authoritySessionId: payload.authoritySessionId,
      revision: payload.revision as number
    };
    return true;
  };

  // ✅ Core Supabase Transmitter
  const sendSupabaseBroadcast = (payload: any) => {
    if (realtimeChannelRef.current) {
      let outgoingPayload = payload;
      if (VERSIONED_PLAYBACK_ACTIONS.has(payload.action)) {
        const localUser = localPresenceUserRef.current;
        if (!hasCurrentPlaybackAuthority()) {
          console.warn(`Ignoring ${payload.action} from a client without current MD authority.`);
          return;
        }

        if (!localUser?.connectionId || !localUser.id || !localUser.authoritySessionId) return;
        let session = outgoingPlaybackSessionRef.current;
        if (
          !session ||
          session.authorityConnectionId !== localUser.connectionId ||
          session.authoritySessionId !== localUser.authoritySessionId
        ) {
          session = {
            authorityConnectionId: localUser.connectionId,
            authoritySessionId: localUser.authoritySessionId,
            revision: 0
          };
          outgoingPlaybackSessionRef.current = session;
        }

        session.revision += 1;
        outgoingPayload = {
          ...payload,
          setlistId,
          authoritySessionId: session.authoritySessionId,
          authorityUserId: localUser.id,
          authorityConnectionId: localUser.connectionId,
          revision: session.revision
        };
      }

      realtimeChannelRef.current.send({
        type: "broadcast",
        event: "lobby_sync",
        payload: outgoingPayload
      });
    }
  };

  // YouTube telemetry is a local setting for the current Music Director only.
  const handleSetYoutubeSync = (val: boolean) => {
    if (!localPresenceUserRef.current?.isMD) return;
    setIsYoutubeSyncEnabled(val);
  };

  const clearPlaybackStateRetry = () => {
    if (playbackStateRetryRef.current) {
      clearInterval(playbackStateRetryRef.current);
      playbackStateRetryRef.current = null;
    }
  };

  const applySharedPlaybackState = (
    payload: PlaybackStatePayload,
    youtubeSyncMode?: "snapshot"
  ) => {
    const trackIndex = payload.trackIndex;
    const sectionIndex = payload.sectionIndex;
    const startTime = payload.mdSectionStartTime;
    if (
      typeof trackIndex !== "number" ||
      !Number.isInteger(trackIndex) ||
      trackIndex < 0 ||
      typeof sectionIndex !== "number" ||
      !Number.isInteger(sectionIndex) ||
      sectionIndex < 0 ||
      typeof startTime !== "number" ||
      !Number.isFinite(startTime) ||
      !tracksListRef.current[trackIndex]
    ) {
      console.error("Ignoring invalid live playback state:", payload);
      return;
    }

    clearPlaybackStateRetry();
    const isTrackMismatch = playingTrackIndexRef.current !== trackIndex;
    const isSectionMismatch = currentSectionIndexRef.current !== sectionIndex;
    const isPlaybackMismatch = !isPlayingRef.current;
    const effectiveYtSource = audioSourceRef.current === "local" ? false : (payload.isYtSource === true);
    const isSourceMismatch = isYtBackingTrackStartRef.current !== effectiveYtSource;

    if (isTrackMismatch || isSectionMismatch || isPlaybackMismatch || isSourceMismatch) {
      const revision = ++playbackSyncRevisionRef.current;
      const mountResult = mountTargetSetlistTrackIndex(trackIndex);
      const mountedSections = mountResult?.sections;
      if (!mountedSections || sectionIndex >= mountedSections.length) {
        console.error("Ignoring playback state with a section outside the target track:", payload);
        return;
      }

      currentSectionIndexRef.current = sectionIndex;
      setCurrentSectionIndex(sectionIndex);
      playingTrackIndexRef.current = trackIndex;
      setPlayingTrackIndex(trackIndex);
      isYtBackingTrackStartRef.current = effectiveYtSource;
      mdSectionStartTimeRef.current = startTime;
      isPlayingRef.current = true;
      setIsPlayingFlow(true);

      const synchronizeAfterTrackMount = () => {
        if (revision !== playbackSyncRevisionRef.current) return;
        executeJumpNow(trackIndex, sectionIndex, startTime, true, youtubeSyncMode);
        const sectionStartBeat = beatMapRef.current.sectionStartBeats[sectionIndex] || 0;
        const beatDurationMs = (60 / (activeSongRef.current?.tempo || 75)) * 1000;
        const now = getGlobalTime();
        const elapsedMs = now - startTime;
        if (elapsedMs > 0) {
          const currentAbsoluteBeat = sectionStartBeat + elapsedMs / beatDurationMs;
          lastAudioBeatRef.current = getNextTimelineBeat(
            currentAbsoluteBeat,
            getTimelineMeter(activeSongRef.current?.section_timings)
          );
        } else {
          lastAudioBeatRef.current = sectionStartBeat;
        }
      };

      if (isTrackMismatch) {
        requestAnimationFrame(() => requestAnimationFrame(synchronizeAfterTrackMount));
      } else {
        synchronizeAfterTrackMount();
      }
      return;
    }

    const localStartTime = mdSectionStartTimeRef.current;
    if (localStartTime === null) return;
    const now = getGlobalTime();
    const beatDurationMs = 60000 / (tracksListRef.current[trackIndex]?.songs?.tempo || 75);
    const sectionStartBeat = beatMapRef.current.sectionStartBeats[sectionIndex] || 0;
    let driftBeats: number | null = null;

    if (
      typeof payload.mdAbsoluteBeat === "number" &&
      Number.isFinite(payload.mdAbsoluteBeat) &&
      typeof payload.mdGlobalBeatTime === "number" &&
      Number.isFinite(payload.mdGlobalBeatTime)
    ) {
      const localAbsoluteBeat = sectionStartBeat + (now - localStartTime) / beatDurationMs;
      const mdAbsoluteBeatNow = payload.mdAbsoluteBeat + (now - payload.mdGlobalBeatTime) / beatDurationMs;
      driftBeats = localAbsoluteBeat - mdAbsoluteBeatNow;
      if (Math.abs(driftBeats) < 0.08) return;
    }

    const requestedCorrectionMs = driftBeats === null
      ? startTime - localStartTime
      : driftBeats * beatDurationMs * 0.35;
    if (shouldHardAlignClock(driftBeats === null
      ? requestedCorrectionMs
      : driftBeats * beatDurationMs,
    beatDurationMs)) {
      playbackSyncRevisionRef.current++;
      executeJumpNow(
        trackIndex,
        sectionIndex,
        startTime,
        false,
        effectiveYtSource ? "snapshot" : undefined
      );
      return;
    }
    if (Math.abs(requestedCorrectionMs) < 20) return;

    const maxCorrectionMs = Math.min(100, beatDurationMs * 0.2);
    const correctionMs = Math.max(-maxCorrectionMs, Math.min(maxCorrectionMs, requestedCorrectionMs));
    mdSectionStartTimeRef.current = localStartTime + correctionMs;
    if (audioContextStartTimeRef.current !== null) {
      const pendingCorrection = pendingAudioClockCorrectionRef.current;
      pendingAudioClockCorrectionRef.current = {
        correctionMs: Math.max(
          -maxCorrectionMs,
          Math.min(maxCorrectionMs, (pendingCorrection?.correctionMs || 0) + correctionMs)
        ),
        applyAtAudioTime: pendingCorrection?.applyAtAudioTime ?? null
      };
    }
  };

  const applyPlaybackState = (payload: PlaybackStatePayload) => {
    if (payload.targetConnectionId !== localPresenceUserRef.current?.connectionId) return;
    clearPlaybackStateRetry();
    if (!isSyncedRef.current) {
      pendingPlaybackStateRef.current = payload;
      return;
    }
    if (payload.keyOverrides && typeof payload.keyOverrides === "object") {
      const entries = Object.entries(payload.keyOverrides).filter(([id, key]) =>
        tracksListRef.current.some((track) => track.id === id) &&
        typeof key === "string" && /^[A-G](?:#|b)?m?$/.test(key));
      const overrides = Object.fromEntries(entries);
      keyOverridesRef.current = overrides;
      setKeyOverrides(overrides);
    }

    if (payload.isPlaying) {
      applySharedPlaybackState(payload, "snapshot");
      setQueuedTrackIndex(payload.queuedTrackIndex ?? null);
      setQueuedSectionIndex(payload.queuedSectionIndex ?? null);
      return;
    }

    const trackIndex = payload.trackIndex;
    const sectionIndex = payload.sectionIndex;
    if (
      typeof trackIndex !== "number" ||
      typeof sectionIndex !== "number" ||
      !tracksListRef.current[trackIndex]
    ) return;
    playbackSyncRevisionRef.current++;
    executeLocalResetSequence();
    if (typeof payload.exactBeat === "number") setStoppedLivePosition(payload.exactBeat, trackIndex);
    else {
      mountTargetSetlistTrackIndex(trackIndex);
      currentSectionIndexRef.current = sectionIndex;
      setCurrentSectionIndex(sectionIndex);
    }
    playingTrackIndexRef.current = trackIndex;
    setPlayingTrackIndex(trackIndex);
    setQueuedTrackIndex(null);
    setQueuedSectionIndex(null);
  };

  // ✅ Core Receiver
  const handleSyncCommand = (payload: any, validatedReplay = false) => {
    if (!payload || typeof payload !== "object") return;
    if (!validatedReplay && !validatePlaybackPayload(payload as PlaybackStatePayload)) return;

    if (payload.action === "TELEMETRY_SYNC") {
      applyTelemetryUpdate(payload as TelemetryUpdate);
      return;
    }

    if (
      !isSyncedRef.current &&
      ["START", "STOP", "JUMP", "TRACK_CHANGE", "HEARTBEAT", "PLAYBACK_STATE"].includes(payload.action || "")
    ) {
      if (
        payload.action !== "PLAYBACK_STATE" ||
        payload.targetConnectionId === localPresenceUserRef.current?.connectionId
      ) {
        pendingPlaybackStateRef.current = payload;
      }
      return;
    }

    if (payload.action === "START") {
      clearPlaybackStateRetry();
      playbackSyncRevisionRef.current++;
      const targetTrackIdx = payload.trackIndex !== undefined ? payload.trackIndex : currentTrackIndexRef.current;
      isPlayingRef.current = true; setIsPlayingFlow(true);
      isYtBackingTrackStartRef.current = audioSourceRef.current === "local" ? false : (payload.isYtSource || false);
      const startTime = payload.mdSectionStartTime || getGlobalTime();
      executeJumpNow(targetTrackIdx, payload.sectionIndex, startTime, true, "start");
      const elapsedMs = getGlobalTime() - startTime;
      if (elapsedMs > 0 && activeSongRef.current) {
        const sectionStartBeat = beatMapRef.current.sectionStartBeats[payload.sectionIndex] || 0;
        const beatDurationMs = 60000 / (activeSongRef.current.tempo || 75);
        lastAudioBeatRef.current = getNextTimelineBeat(
          sectionStartBeat + elapsedMs / beatDurationMs,
          getTimelineMeter(activeSongRef.current.section_timings)
        );
      }
    }
    else if (payload.action === "STOP") {
      clearPlaybackStateRetry();
      pendingPlaybackStateRef.current = null;
      playbackSyncRevisionRef.current++;
      executeLocalResetSequence(true);
      if (typeof payload.exactBeat === "number") {
        setStoppedLivePosition(payload.exactBeat, payload.trackIndex);
        const song = activeSongRef.current;
        if (song) ytPlayerRef.current?.seekTo?.(getYoutubeTimeForTimeline(payload.exactBeat, 0, song.tempo || 75, song.youtube_sync_offset_ms || 0), true);
      }
    }
    else if (payload.action === "JUMP") {
      clearPlaybackStateRetry();
      playbackSyncRevisionRef.current++;
      const jumpTime = payload.mdSectionStartTime || getGlobalTime();
      const timeUntilJump = jumpTime - getGlobalTime();
      if (isPlayingRef.current && timeUntilJump > 50) {
        pendingQuantizedJumpRef.current = { trackIndex: payload.trackIndex ?? currentTrackIndexRef.current, sectionIndex: payload.sectionIndex, jumpTime };
        setQueuedTrackIndex(payload.trackIndex ?? currentTrackIndexRef.current);
        setQueuedSectionIndex(payload.sectionIndex);
      } else {
        executeJumpNow(
          payload.trackIndex ?? currentTrackIndexRef.current,
          payload.sectionIndex,
          jumpTime,
          false,
          "explicit-jump",
          payload.exactBeat
        );
        if (!isPlayingRef.current && typeof payload.exactBeat === "number") setStoppedLivePosition(payload.exactBeat, payload.trackIndex);
      }
    }
    else if (payload.action === "TRACK_CHANGE") { playbackSyncRevisionRef.current++; mountTargetSetlistTrackIndex(payload.trackIndex); }
    else if (payload.action === "QUEUE") { pendingQuantizedJumpRef.current = null; setQueuedTrackIndex(payload.trackIndex); setQueuedSectionIndex(payload.sectionIndex); }
    else if (payload.action === "HEARTBEAT" && !localPresenceUserRef.current?.isMD) {
      applySharedPlaybackState(payload);
    }
    else if (payload.action === "PLAYBACK_STATE_REQUEST") {
      if (localPresenceUserRef.current?.isMD && payload.requesterConnectionId) {
        const isPlaying = isPlayingRef.current;
        const trackIndex = isPlaying ? playingTrackIndexRef.current : currentTrackIndexRef.current;
        const startTime = mdSectionStartTimeRef.current;
        const beatDurationMs = 60000 / (activeSongRef.current?.tempo || 75);
        const sectionStartBeat = beatMapRef.current.sectionStartBeats[currentSectionIndexRef.current] || 0;
        const elapsedBeats = isPlaying && typeof startTime === "number"
          ? Math.floor((getGlobalTime() - startTime) / beatDurationMs)
          : null;
        sendSupabaseBroadcast({
          action: "PLAYBACK_STATE",
          targetConnectionId: payload.requesterConnectionId,
          isPlaying,
          keyOverrides: keyOverridesRef.current,
          trackIndex,
          sectionIndex: currentSectionIndexRef.current,
          ...(!isPlaying && stoppedBeatRef.current !== null ? { exactBeat: stoppedBeatRef.current } : {}),
          mdSectionStartTime: startTime,
          ...(elapsedBeats === null || typeof startTime !== "number" ? {} : {
            mdAbsoluteBeat: sectionStartBeat + elapsedBeats,
            mdGlobalBeatTime: startTime + elapsedBeats * beatDurationMs
          }),
          queuedTrackIndex: queuedTrackIndexRef.current,
          queuedSectionIndex: queuedSectionIndexRef.current,
          isYtSource: isPlaying && isYtBackingTrackStartRef.current
        });
      }
    }
    else if (payload.action === "PLAYBACK_STATE") {
      applyPlaybackState(payload);
    }
    else if (payload.action === "KEY_CHANGE") {
      const track = tracksListRef.current[payload.trackIndex];
      if (!track || typeof payload.key !== "string" || !/^[A-G](?:#|b)?m?$/.test(payload.key)) return;
      const updated = { ...keyOverridesRef.current, [track.id]: payload.key };
      keyOverridesRef.current = updated;
      setKeyOverrides(updated);
    }
    else if (payload.action === "MD_TAKEOVER") {
      latestMdBroadcastRef.current = { mdId: payload.newMdId, timestamp: Date.now() };
      setOnlineUsers(prev => prev.map(u => ({ ...u, isMD: u.id === payload.newMdId })));
      const newAuthority = payload.newMdId === localPresenceUserRef.current?.id
        ? localPresenceUserRef.current
        : onlineUsers.find(user => user.id === payload.newMdId);
      const authoritySessionId = payload.authoritySessionId || newAuthority?.authoritySessionId;
      updatePlaybackAuthority(newAuthority?.connectionId && authoritySessionId
        ? { userId: newAuthority.id, connectionId: newAuthority.connectionId, sessionId: authoritySessionId }
        : null);

      if (localPresenceUserRef.current?.isMD && localPresenceUserRef.current.id !== payload.newMdId) {
        const downgradedPayload = { ...localPresenceUserRef.current, isMD: false, updatedAt: Date.now() };
        setLocalPresenceUser(downgradedPayload);
        localPresenceUserRef.current = downgradedPayload;
        if (isChannelSubscribedRef.current) realtimeChannelRef.current?.track(downgradedPayload);
        executeLocalResetSequence();
      } else if (localPresenceUserRef.current?.id === payload.newMdId && !localPresenceUserRef.current?.isMD) {
        // ✅ SURGICAL FIX: Explicitly upgrade the requester when the transfer is accepted!
        const upgradedPayload = {
          ...localPresenceUserRef.current,
          isMD: true,
          authoritySessionId: authoritySessionId || localPresenceUserRef.current.authoritySessionId,
          updatedAt: Date.now()
        };
        setLocalPresenceUser(upgradedPayload);
        localPresenceUserRef.current = upgradedPayload;
        if (isChannelSubscribedRef.current) realtimeChannelRef.current?.track(upgradedPayload);
      }
    }
    else if (payload.action === "MD_RELEASE") {
      latestMdBroadcastRef.current = { mdId: null, timestamp: Date.now() };
      updatePlaybackAuthority(null);
      setOnlineUsers(prev => prev.map(u => u.id === payload.releasedMdId ? { ...u, isMD: false } : u));
      executeLocalResetSequence();
    }
    // ✅ SURGICAL ADDITION: MD Transfer Request Listeners
    else if (payload.action === "MD_REQUEST") {
      if (localPresenceUserRef.current?.isMD) setMdRequest(payload.requester);
    }
    else if (payload.action === "MD_REQUEST_REJECTED") {
      if (localPresenceUserRef.current?.id === payload.requesterId) alert("The current Music Director declined your request.");
    }
    // ✅ SURGICAL FIX: Decentralized Chat History Auto-Sync
    else if (payload.action === "CHAT_SYNC_REQUEST") {
      // Allow ANYONE in the room with history to answer. This prevents failure if MD drops or desyncs!
      if (lobbyMessagesRef.current.length > 0) {
        const globalHistory = lobbyMessagesRef.current.filter(m => !m.targetUserId);
        sendSupabaseBroadcast({ action: "CHAT_SYNC_RESPONSE", requesterId: payload.requesterId, history: globalHistory });
      }
    }
    else if (payload.action === "CHAT_SYNC_RESPONSE") {
      if (payload.requesterId === localPresenceUserRef.current?.id) {
        setLobbyMessages(prev => {
          const existingIds = new Set(prev.map(m => m.id));
          // ✅ Map incoming sync data to safely include seenBy arrays
          const newMsgs = payload.history
            .filter((m: any) => !existingIds.has(m.id))
            .map((m: any) => ({ ...m, seenBy: m.seenBy || [] }));

          if (newMsgs.length === 0) return prev;
          return [...prev, ...newMsgs].sort((a, b) => a.timestamp - b.timestamp).slice(-100);
        });
      }
    }
  };

  handleSyncCommandRef.current = (payload, validatedReplay) => handleSyncCommand(payload, validatedReplay);
  useEffect(() => {
    if (!isSynced) return;
    setPlaybackClockNotice(null);
    const pendingState = pendingPlaybackStateRef.current;
    if (!pendingState) return;
    pendingPlaybackStateRef.current = null;
    handleSyncCommandRef.current(pendingState, true);
  }, [isSynced]);

  // ✅ SURGICAL ADDITION: MD Transfer Request Senders
  const handleRequestMusicDirector = () => {
    const currentMd = onlineUsers.find(u => u.isMD);
    if (currentMd) {
      sendSupabaseBroadcast({ action: "MD_REQUEST", requester: localPresenceUserRef.current });
      alert("Transfer request sent to " + currentMd.name);
    } else {
      handleTogglePlaybackAuthority();
    }
  };

  const handleAcceptMdRequest = (requesterId: string) => {
    const downgraded = { ...localPresenceUserRef.current, isMD: false, updatedAt: Date.now() };
    setLocalPresenceUser(downgraded);
    localPresenceUserRef.current = downgraded;
    if (isChannelSubscribedRef.current) realtimeChannelRef.current?.track(downgraded);
    executeLocalResetSequence();

    // ✅ SURGICAL FIX: Delay the broadcast slightly to ensure Supabase presence updates cleanly for all clients!
    const newAuthority = onlineUsers.find(user => user.id === requesterId);
    const authoritySessionId = crypto.randomUUID();
    setTimeout(() => {
      sendSupabaseBroadcast({
        action: "MD_TAKEOVER",
        newMdId: requesterId,
        authorityConnectionId: newAuthority?.connectionId,
        authoritySessionId
      });
    }, 150);
    setMdRequest(null);
  };

  function executeStartSequence(isYtSource: boolean = false) {
    if (isPlayingRef.current || pendingYoutubeStartRef.current) return;
    if (!hasCurrentPlaybackAuthority()) { setPlaybackClockNotice("Waiting for Music Director authority to synchronize."); return; }
    if (!isSyncedRef.current) { setPlaybackClockNotice("Waiting for clock synchronization before starting the setlist."); return; }
    let ytSource = audioSourceRef.current === "local" ? false : isYtSource;
    if (audioSourceRef.current === "local" && !localStemsAvailable) {
      if (!localMode && localPresenceUserRef.current?.isMD === true && isYoutubeSyncEnabled && !!youtubeVideoId) {
        ytSource = true;
        changeAudioSource("youtube");
      } else {
        setLocalAudioError("Add or reconnect audio stems in Stage Mixer before starting local playback.");
        return;
      }
    }

    setLocalAudioError(null);
    const commandRevision = ++playbackCommandRevisionRef.current;
    if (autoAdvanceTimeoutRef.current) {
      clearTimeout(autoAdvanceTimeoutRef.current);
      autoAdvanceTimeoutRef.current = null;
    }
    const audioReady = resumeAudioContextForPlayback();

    // Apply the exact scrubbed beat memory (or pre-roll 0:00 when starting at Section 0 with a positive offset)
    let startTimestamp = getGlobalTime();
    const songForStart = activeSongRef.current;
    const effectiveStartBeat = explicitScrubBeat ?? (
      currentSectionIndexRef.current === 0
        ? getYoutubeStartBeat(songForStart?.tempo || 75, songForStart?.youtube_sync_offset_ms || 0)
        : null
    );
    setExplicitScrubBeat(null);
    if (effectiveStartBeat !== null && songForStart) {
      const sectionStartBeat = beatMapRef.current.sectionStartBeats[currentSectionIndexRef.current] || 0;
      const beatDurationMs = (60 / (songForStart.tempo || 75)) * 1000;
      startTimestamp = getGlobalTime() - ((effectiveStartBeat - sectionStartBeat) * beatDurationMs);
    }

    if (ytSource) {
      const sectionStartBeat = beatMapRef.current.sectionStartBeats[currentSectionIndexRef.current] || 0;
      const startBeat = effectiveStartBeat ?? sectionStartBeat;
      const expectedYoutubeTime = getYoutubeTimeForTimeline(
        startBeat,
        0,
        songForStart?.tempo || 75,
        songForStart?.youtube_sync_offset_ms || 0
      );
      isYtBackingTrackStartRef.current = true;
      pendingYoutubeStartRef.current = {
        trackIndex: currentTrackIndexRef.current,
        sectionIndex: currentSectionIndexRef.current,
        exactBeat: effectiveStartBeat,
        expectedYoutubeTime,
        videoId: youtubeVideoId,
        commandInFlight: false,
        commandIssued: false,
        commandRevision
      };
      pendingYoutubeSyncRef.current = null;

      void audioReady.then(() => beginYoutubeBackedStart()).catch((error) => {
        if (playbackCommandRevisionRef.current !== commandRevision) return;
        console.error("Could not resume audio before starting playback.", error);
        setPlaybackClockNotice("Audio could not be started. Please interact with the page and try again.");
        pendingYoutubeStartRef.current = null;
        if (!isPlayingRef.current) isYtBackingTrackStartRef.current = false;
        ytPlayerRef.current?.pauseVideo?.();
      });
      return;
    }

    void audioReady.then(() => {
      if (playbackCommandRevisionRef.current !== commandRevision) return;
      if (audioSourceRef.current === "local") {
        const context = getAudioContext();
        if (context) localClockRef.current = { audioTime: context.currentTime, globalTime: getGlobalTime() };
      }
      const currentGlobalTime = getPlaybackTime();
      const localLeadMs = audioSourceRef.current === "local" ? 65 : 0;
      if (effectiveStartBeat !== null && songForStart) {
        const sectionStartBeat = beatMapRef.current.sectionStartBeats[currentSectionIndexRef.current] || 0;
        const beatDurationMs = (60 / (songForStart.tempo || 75)) * 1000;
        startTimestamp = currentGlobalTime + localLeadMs - ((effectiveStartBeat - sectionStartBeat) * beatDurationMs);
      } else {
        startTimestamp = currentGlobalTime + localLeadMs;
      }
      completeLiveStart(currentTrackIndexRef.current, currentSectionIndexRef.current, startTimestamp, false, effectiveStartBeat);
    }).catch((error) => {
      console.error("Could not resume audio before starting playback.", error);
      setPlaybackClockNotice("Audio could not be started. Please interact with the page and try again.");
    });
  }

  function resumeAudioContextForPlayback() {
    initAudioContext();
    const audioContext = getAudioContext();
    if (!audioContext) {
      return Promise.reject(new Error("Web Audio is unavailable."));
    }

    const resumePromise = audioContext.state === "running"
      ? Promise.resolve()
      : audioContext.resume();
    const readyPromise = resumePromise.then(() => {
      if (audioContext.state !== "running") {
        throw new Error(`AudioContext did not enter the running state (state: ${audioContext.state}).`);
      }
    });
    audioContextResumePromiseRef.current = readyPromise;
    return readyPromise;
  }

  async function beginYoutubeBackedStart() {
    if (!pendingYoutubeStartRef.current || !isYtPlayerReadyRef.current) return;
    const pendingStart = pendingYoutubeStartRef.current;
    if (pendingStart.commandInFlight || pendingStart.commandIssued) return;
    pendingStart.commandInFlight = true;
    try {
      await (audioContextResumePromiseRef.current ?? resumeAudioContextForPlayback());
    } catch (error) {
      if (playbackCommandRevisionRef.current !== pendingStart.commandRevision) return;
      pendingStart.commandInFlight = false;
      console.error("Could not resume audio before YouTube playback.", error);
      setPlaybackClockNotice("Audio could not be started. Please interact with the page and try again.");
      if (pendingYoutubeStartRef.current === pendingStart) pendingYoutubeStartRef.current = null;
      if (!isPlayingRef.current) isYtBackingTrackStartRef.current = false;
      ytPlayerRef.current?.pauseVideo?.();
      return;
    }

    if (
      pendingYoutubeStartRef.current !== pendingStart ||
      playbackCommandRevisionRef.current !== pendingStart.commandRevision
    ) return;
    const audioContext = getAudioContext();
    if (!audioContext || audioContext.state !== "running") {
      pendingStart.commandInFlight = false;
      setPlaybackClockNotice("Audio is not ready. Please interact with the page and try again.");
      pendingYoutubeStartRef.current = null;
      if (!isPlayingRef.current) isYtBackingTrackStartRef.current = false;
      return;
    }

    const player = ytPlayerRef.current;
    if (!player || typeof player.seekTo !== "function" || typeof player.playVideo !== "function") {
      pendingStart.commandInFlight = false;
      return;
    }

    if (
      pendingStart.trackIndex !== currentTrackIndexRef.current ||
      pendingStart.sectionIndex !== currentSectionIndexRef.current
    ) {
      pendingYoutubeStartRef.current = null;
      return;
    }

    try {
      const { expectedYoutubeTime } = pendingStart;
      const currentPlayerTime = typeof player.getCurrentTime === "function" ? player.getCurrentTime() : 0;
      const needsSeek = !Number.isFinite(currentPlayerTime) || Math.abs(currentPlayerTime - expectedYoutubeTime) > 0.05;
      if (needsSeek) {
        player.seekTo(expectedYoutubeTime, true);
      }
      pendingStart.commandIssued = true;
      const startPlayer = () => {
        if (
          pendingYoutubeStartRef.current !== pendingStart ||
          playbackCommandRevisionRef.current !== pendingStart.commandRevision
        ) return;
        try {
          player.playVideo?.();
          if (player.getPlayerState?.() === 1) {
            handleYoutubePlaybackStarted(
              player.getCurrentTime?.() ?? expectedYoutubeTime,
              player.getVideoData?.().video_id
            );
          }
        } catch (error) {
          console.warn("Could not start the optional YouTube player.", error);
          handleYoutubePlaybackError();
        }
      };
      if (needsSeek) {
        setTimeout(startPlayer, 50);
      } else {
        startPlayer();
      }
    } catch (error) {
      pendingStart.commandInFlight = false;
      console.warn("Could not start the optional YouTube player.", error);
      handleYoutubePlaybackError();
    } finally {
      pendingStart.commandInFlight = false;
    }
  }

  function handleYoutubePlaybackStarted(currentTimeSeconds: number, videoId?: string) {
    const pendingStart = pendingYoutubeStartRef.current;
    if (!pendingStart) {
      if (!isPlayingRef.current || !isYtBackingTrackStartRef.current) {
        ytPlayerRef.current?.pauseVideo?.();
      }
      return;
    }
    if (!Number.isFinite(currentTimeSeconds)) return;
    if (videoId && pendingStart.videoId && videoId !== pendingStart.videoId) return;
    if (Math.abs(currentTimeSeconds - pendingStart.expectedYoutubeTime) > 0.35) {
      ytPlayerRef.current?.seekTo?.(pendingStart.expectedYoutubeTime, true);
      return;
    }

    try {
      const audioContext = getAudioContext();
      if (!audioContext || audioContext.state !== "running") {
        throw new Error("AudioContext is not running when YouTube playback begins.");
      }
      if (pendingYoutubeStartRef.current !== pendingStart) return;

      const song = activeSongRef.current;
      if (!song) throw new Error("The active song is unavailable.");
      const actualYoutubeTime = currentTimeSeconds;
      const audioTime = audioContext.currentTime;
      const globalTime = getGlobalTime();
      const beatDurationMs = 60000 / (song.tempo || 75);
      const sectionStartBeat = beatMapRef.current.sectionStartBeats[pendingStart.sectionIndex] || 0;
      const effectiveOffsetMs = song.youtube_sync_offset_ms || 0;
      const absoluteBeat = ((actualYoutubeTime * 1000) - effectiveOffsetMs) / beatDurationMs;
      const sectionElapsedMs = (absoluteBeat - sectionStartBeat) * beatDurationMs;
      const startTimestamp = globalTime - sectionElapsedMs;
      const audioAnchor = { audioTime, absoluteBeat };

      pendingYoutubeStartRef.current = null;
      completeLiveStart(
        pendingStart.trackIndex,
        pendingStart.sectionIndex,
        startTimestamp,
        true,
        pendingStart.exactBeat,
        false,
        audioAnchor
      );
    } catch (error) {
      console.error("Could not anchor the metronome to YouTube playback.", error);
      handleResetFlowTrigger(true);
      setPlaybackClockNotice("Audio could not be synchronized. Please stop and try again.");
      handleYoutubePlaybackError();
    }
  }

  function completeLiveStart(
    trackIndex: number,
    sectionIndex: number,
    startTimestamp: number,
    isYtSource: boolean,
    exactStartBeat?: number | null,
    preservePendingYoutubeStart = false,
    audioAnchor?: { audioTime: number; absoluteBeat: number }
  ) {
    if (
      !hasCurrentPlaybackAuthority() ||
      trackIndex !== currentTrackIndexRef.current ||
      sectionIndex !== currentSectionIndexRef.current
    ) {
      if (!preservePendingYoutubeStart) pendingYoutubeStartRef.current = null;
      isYtBackingTrackStartRef.current = false;
      ytPlayerRef.current?.pauseVideo?.();
      return;
    }

    if (!preservePendingYoutubeStart) pendingYoutubeStartRef.current = null;
    isYtBackingTrackStartRef.current = isYtSource;
    playingTrackIndexRef.current = trackIndex;
    setPlayingTrackIndex(trackIndex);
    playingSongRef.current = activeSongRef.current;
    playingSectionsRef.current = sectionsRef.current;
    isPlayingRef.current = true;
    setIsPlayingFlow(true);
    mdSectionStartTimeRef.current = startTimestamp;

    void startPlaybackTelemetry();

    executeJumpNow(
      trackIndex,
      sectionIndex,
      startTimestamp,
      true,
      isYtSource && !audioAnchor ? "start" : undefined,
      exactStartBeat === null ? undefined : exactStartBeat,
      audioAnchor
    );

    sendSupabaseBroadcast({
      action: "START",
      trackIndex,
      sectionIndex,
      mdSectionStartTime: startTimestamp,
      isYtSource: isYtSource
    });
  }

  function handleYoutubePlaybackError() {
    pendingYoutubeStartRef.current = null;
    if (!isPlayingRef.current) isYtBackingTrackStartRef.current = false;
  }

  const setlistSongsForYoutube = useMemo(
    () => tracksList.map((track) => track.songs),
    [tracksList]
  );

  const {
    youtubeVideoId,
    isYtPlayerReady,
    ytPlayerRef, isYtPlayerReadyRef,
    isYtBufferingRef,
    selectYoutubeVideoId, crossfadeToYoutubeVideoId,
  } = useYouTubeSync({
    activeSong,
    setlistSongs: setlistSongsForYoutube,
    youtubeVolumeRef,
    isYoutubeSyncEnabled: isYoutubeSyncEnabled && audioSource === "youtube" && !localMode,
    onPlaybackStarted: (currentTimeSeconds, videoId) =>
      youtubePlaybackStartedHandlerRef.current(currentTimeSeconds, videoId),
    onPlaybackError: () => youtubePlaybackErrorHandlerRef.current()
  });
  useEffect(() => {
    youtubePlaybackStartedHandlerRef.current = handleYoutubePlaybackStarted;
    youtubePlaybackErrorHandlerRef.current = handleYoutubePlaybackError;
    beginYoutubeBackedStartRef.current = beginYoutubeBackedStart;
  });

  const syncYoutubeToTimeline = useCallback((
    sectionIndex: number,
    sectionStartTime: number,
    mode: "start" | "explicit-jump" | "snapshot"
  ) => {
    if (youtubeStartTimeoutRef.current) {
      clearTimeout(youtubeStartTimeoutRef.current);
      youtubeStartTimeoutRef.current = null;
    }

    const request = { sectionIndex, sectionStartTime, mode };
    pendingYoutubeSyncRef.current = request;
    const song = activeSongRef.current;
    selectYoutubeVideoId(extractYoutubeVideoId(song?.youtube_url));
    const player = ytPlayerRef.current;
    if (
      audioSourceRef.current === "local" ||
      !isYtBackingTrackStartRef.current ||
      !song ||
      !player ||
      !isYtPlayerReadyRef.current ||
      typeof player.seekTo !== "function"
    ) return;

    const offsetMs = song.youtube_sync_offset_ms || 0;
    const now = getGlobalTime();

    // ✅ NO CLAMPING: Allow negative time so engine knows we are in the Pre-Roll!
    const elapsedTimelineMs = now - sectionStartTime;
    const sectionStartBeat = beatMapRef.current.sectionStartBeats[sectionIndex] || 0;
    const beatDurationMs = 60000 / (song.tempo || 75);

    const theoreticalYoutubeTimeMs = (sectionStartBeat * beatDurationMs) + elapsedTimelineMs + offsetMs;
    const expectedYoutubeTimeSecs = Math.max(0, theoreticalYoutubeTimeMs / 1000);

    try {
      setTimeout(() => {
        player.seekTo?.(expectedYoutubeTimeSecs, true);
        pendingYoutubeSyncRef.current = null;

        const ensurePlaying = () => {
          if (
            isPlayingRef.current &&
            isYtBackingTrackStartRef.current &&
            player.getPlayerState?.() !== 1
          ) {
            try { player.playVideo?.(); } catch (error) { console.warn(error); }
          }
        };

        // Pause YT only if required time is genuinely in the negative future (Before Video 0:00).
        if (mode === "start" && theoreticalYoutubeTimeMs < 0) {
          player.pauseVideo?.();
          youtubeStartTimeoutRef.current = setTimeout(() => {
            youtubeStartTimeoutRef.current = null;
            if (isPlayingRef.current && isYtBackingTrackStartRef.current) {
              player.playVideo?.();
            }
          }, Math.abs(theoreticalYoutubeTimeMs));
        } else {
          ensurePlaying();
        }
      }, 0);
    } catch (error) {}
  }, [getGlobalTime]);

  useEffect(() => {
    if (isYtPlayerReady && pendingYoutubeStartRef.current) {
      beginYoutubeBackedStartRef.current();
    }
    const pendingSync = pendingYoutubeSyncRef.current;
    if (isYtPlayerReady && pendingSync && isYtBackingTrackStartRef.current) {
      syncYoutubeToTimeline(
        pendingSync.sectionIndex,
        pendingSync.sectionStartTime,
        pendingSync.mode
      );
    } else if (
      isYtPlayerReady &&
      youtubeVideoId &&
      isPlayingRef.current &&
      isYtBackingTrackStartRef.current &&
      audioSourceRef.current === "youtube"
    ) {
      syncYoutubeToTimeline(
        currentSectionIndexRef.current,
        mdSectionStartTimeRef.current || getGlobalTime(),
        "start"
      );
    }
  }, [isYtPlayerReady, syncYoutubeToTimeline, youtubeVideoId]);

  useEffect(() => {
    if (!stemUserId || !tracksList.length) return;
    const baseIdx = isPlayingFlow ? playingTrackIndex : currentTrackIndex;
    const upcomingSongs = [tracksList[baseIdx + 1]?.songs, tracksList[baseIdx + 2]?.songs].filter(
      (s): s is NonNullable<typeof s> => Boolean(s?.id),
    );
    if (!upcomingSongs.length) return;
    const controller = new AbortController();
    for (const nextSong of upcomingSongs) {
      void preloadSongStemBundle(stemUserId, nextSong, controller.signal).catch(() => {});
    }
    return () => controller.abort();
  }, [stemUserId, tracksList, currentTrackIndex, playingTrackIndex, isPlayingFlow, preloadSongStemBundle]);

  const getTargetTrackSectionsAndStartOffsetSecs = useCallback((
    targetTrackIndex: number,
    targetSectionIndex: number,
  ): { sections: ArrangementSection[]; beatMap: ReturnType<typeof compileTimelineBeatMap>; audioStartOffsetSecs: number } | null => {
    const targetTrack = tracksListRef.current[targetTrackIndex];
    const targetSong = targetTrack?.songs;
    if (!targetSong) return null;

    const targetSections =
      targetTrack.custom_structure && targetTrack.custom_structure.length > 0
        ? targetTrack.custom_structure
        : targetSong.default_structure || [];
    const safeSecIdx = Math.max(0, Math.min(targetSectionIndex, Math.max(0, targetSections.length - 1)));
    const beatMap = compileTimelineBeatMap(
      targetSections,
      targetSong.section_timings,
      targetSections.map(() => 0),
      targetSong.default_structure,
    );
    const sectionStartBeat = beatMap.sectionStartBeats[safeSecIdx] || 0;
    const beatSpeedSecs = 60 / (targetSong.tempo || 75);
    const audioStartOffsetSecs =
      targetSectionIndex === 0 ? 0 : sectionStartBeat * beatSpeedSecs +
        Math.max(0, (targetSong.youtube_sync_offset_ms || 0) / 1000);
    return { sections: targetSections, beatMap, audioStartOffsetSecs };
  }, []);

  const applyCrossfadedSongState = useCallback((
    nextTrackIndex: number,
    targetSectionIndex: number,
    songStartedGlobalTime: number,
    songStartedAudioTime: number,
    isYoutubeSource = false,
  ) => {
    const nextTrack = tracksListRef.current[nextTrackIndex];
    if (!nextTrack?.songs) return;

    const targetInfo = getTargetTrackSectionsAndStartOffsetSecs(nextTrackIndex, targetSectionIndex);
    if (!targetInfo) return;

    // Mark preloadedActiveSongIdRef BEFORE mounting so the activeSong?.id effect does not stop the crossfade
    preloadedActiveSongIdRef.current = nextTrack.songs.id;
    const nextBundle = preloadedSongStemsRef.current.get(nextTrack.songs.id);
    if (nextBundle) {
      setStoredStems(nextBundle.storedStems);
    }

    const mountResult = mountTargetSetlistTrackIndex(nextTrackIndex);
    if (!mountResult) return;

    const safeSecIdx = Math.max(0, Math.min(targetSectionIndex, Math.max(0, mountResult.sections.length - 1)));
    beatMapRef.current = targetInfo.beatMap;

    playingTrackIndexRef.current = nextTrackIndex;
    setPlayingTrackIndex(nextTrackIndex);
    playingSongRef.current = mountResult.song;
    playingSectionsRef.current = mountResult.sections;
    currentSectionIndexRef.current = safeSecIdx;
    setCurrentSectionIndex(safeSecIdx);
    activeLineIndexRef.current = 0;
    setActiveLineIndex(0);
    setQueuedTrackIndex(null);
    setQueuedSectionIndex(null);
    pendingQuantizedJumpRef.current = null;
    hasPlayedCueRef.current = false;

    const beatSpeedSecs = 60 / (mountResult.song.tempo || 75);
    const targetAbsoluteBeat = targetInfo.beatMap.sectionStartBeats[safeSecIdx] || 0;
    const syncOffsetSecs = targetSectionIndex === 0
      ? 0
      : Math.max(0, (mountResult.song.youtube_sync_offset_ms || 0) / 1000);
    const meter = getTimelineMeter(mountResult.song.section_timings);
    const beatUnit = meter.unitQuarterBeats * getMetronomeStep(clickSpeedRef.current);

    mdSectionStartTimeRef.current = songStartedGlobalTime;
    audioContextStartTimeRef.current = songStartedAudioTime - (targetAbsoluteBeat * beatSpeedSecs);
    localClockRef.current = {
      audioTime: songStartedAudioTime,
      globalTime: songStartedGlobalTime,
      sourceStartAt: songStartedAudioTime,
      sourceOffset: syncOffsetSecs + targetAbsoluteBeat * beatSpeedSecs,
      sourceGlobalTime: songStartedGlobalTime,
    };

    lastAudioBeatRef.current = Math.ceil((targetAbsoluteBeat - 0.0001) / beatUnit) * beatUnit;
    lastBeatRef.current = 0;
    lastVisualBeatRef.current = 0;
    if (backdropProgressRef.current) backdropProgressRef.current.style.transform = "scaleX(0)";
    if (accentProgressBarRef.current) accentProgressBarRef.current.style.transform = "scaleX(0)";

    sendSupabaseBroadcast({
      action: "START",
      trackIndex: nextTrackIndex,
      sectionIndex: safeSecIdx,
      mdSectionStartTime: songStartedGlobalTime,
      isYtSource: isYoutubeSource,
    });
  }, [getTargetTrackSectionsAndStartOffsetSecs, mountTargetSetlistTrackIndex, sendSupabaseBroadcast]);

  const previewCrossfadedTrack = useCallback((nextTrackIndex: number, targetSectionIndex: number) => {
    const targetTrack = tracksListRef.current[nextTrackIndex];
    if (!targetTrack?.songs) return;
    const sectionsForTrack =
      targetTrack.custom_structure?.length
        ? targetTrack.custom_structure
        : targetTrack.songs.default_structure || [];
    preloadedActiveSongIdRef.current = targetTrack.songs.id;
    setActiveSong(targetTrack.songs);
    activeSongRef.current = targetTrack.songs;
    setActiveDisplayKey(targetTrack.custom_key || targetTrack.songs.original_key || "G");
    setCurrentTrackIndex(nextTrackIndex);
    currentTrackIndexRef.current = nextTrackIndex;
    setSections(sectionsForTrack);
    sectionsRef.current = sectionsForTrack;
    setCurrentSectionIndex(targetSectionIndex);
    activeLineIndexRef.current = 0;
    setActiveLineIndex(0);
  }, []);

  const handleTriggerSongCrossfade = useCallback((
    nextTrackIndex: number,
    targetSectionIndex: number,
    fadeStartGlobalTime: number,
    songEndGlobalTime: number,
    fadeDurationSecs: number,
  ): boolean => {
    const nextTrack = tracksListRef.current[nextTrackIndex];
    const nextSong = nextTrack?.songs;
    if (!nextSong?.id) return false;

    if (audioSourceRef.current === "youtube" && isYoutubeSyncEnabled) {
      const started = crossfadeToYoutubeVideoId(
        extractYoutubeVideoId(nextSong.youtube_url),
        fadeDurationSecs,
        0,
      );
      if (!started) return false;
      pendingSongCrossfadeRef.current = {
        nextTrackIndex,
        targetSectionIndex,
        fadeStartTime: fadeStartGlobalTime,
        songEndTime: songEndGlobalTime,
      };
      previewCrossfadedTrack(nextTrackIndex, targetSectionIndex);
      setQueuedTrackIndex(nextTrackIndex);
      setQueuedSectionIndex(targetSectionIndex);
      return true;
    }

    if (audioSourceRef.current !== "local") return false;
    const nextBundle = preloadedSongStemsRef.current.get(nextSong.id);
    if (!nextBundle || nextBundle.decodedStems.length === 0) return false;

    const audioCtx = getAudioContext();
    if (!audioCtx || audioCtx.state !== "running") return false;

    const engine = multitrack.getEngine();
    if (!engine.isPlaying) return false;

    const targetInfo = getTargetTrackSectionsAndStartOffsetSecs(nextTrackIndex, targetSectionIndex);
    if (!targetInfo) return false;

    const now = getPlaybackTime();
    const fadeStartAt = Math.max(audioCtx.currentTime + 0.015, audioCtx.currentTime + ((fadeStartGlobalTime - now) / 1000));

    try {
      crossfadeToDecoded(
        nextBundle.decodedStems,
        fadeStartAt,
        fadeDurationSecs,
        targetInfo.audioStartOffsetSecs,
        false,
      );
      pendingSongCrossfadeRef.current = {
        nextTrackIndex,
        targetSectionIndex,
        fadeStartTime: fadeStartGlobalTime,
        songEndTime: songEndGlobalTime,
      };
      previewCrossfadedTrack(nextTrackIndex, targetSectionIndex);
      setQueuedTrackIndex(nextTrackIndex);
      setQueuedSectionIndex(targetSectionIndex);
      return true;
    } catch (err) {
      console.warn("Could not start stem crossfade; falling back to standard song jump.", err);
      return false;
    }
  }, [crossfadeToDecoded, crossfadeToYoutubeVideoId, getAudioContext, getPlaybackTime,
    getTargetTrackSectionsAndStartOffsetSecs, isYoutubeSyncEnabled, multitrack, previewCrossfadedTrack]);

  const handleCompleteSongCrossfade = useCallback((
    nextTrackIndex: number,
    targetSectionIndex: number,
    songEndGlobalTime: number,
    songStartGlobalTime: number,
  ) => {
    const nextTrack = tracksListRef.current[nextTrackIndex];
    if (!nextTrack?.songs) {
      handleAdvanceToNextSetlistTrack();
      return;
    }

    if (audioSourceRef.current === "youtube") {
      selectYoutubeVideoId(extractYoutubeVideoId(nextTrack.songs.youtube_url));
      const audioCtx = getAudioContext();
      const now = getPlaybackTime();
      const songStartedAudioTime = audioCtx
        ? audioCtx.currentTime + ((songStartGlobalTime - now) / 1000)
        : 0;
      applyCrossfadedSongState(
        nextTrackIndex,
        targetSectionIndex,
        songStartGlobalTime,
        songStartedAudioTime,
        true,
      );
      return;
    }

    jumpReasonRef.current = "Auto Play";
    const audioCtx = getAudioContext();
    const now = getPlaybackTime();
    const songStartedAudioTime = audioCtx
      ? audioCtx.currentTime + ((songStartGlobalTime - now) / 1000)
      : 0;
    applyCrossfadedSongState(
      nextTrackIndex,
      targetSectionIndex,
      songStartGlobalTime,
      songStartedAudioTime,
      false,
    );
  }, [applyCrossfadedSongState, getAudioContext, getPlaybackTime,
    handleAdvanceToNextSetlistTrack, selectYoutubeVideoId]);

  useHardwareClock({
    isPlayingFlow, playbackSessionId, isPlayingRef, activeSongRef, playingSongRef, sectionsRef, playingSectionsRef,
    currentSectionIndexRef, setCurrentSectionIndex, beatMapRef, astTreeRef, mdSectionStartTimeRef,
    audioLatencyOffsetMs, localClickOffsetMsRef, isYtBackingTrackStartRef,
    backdropProgressRef, accentProgressBarRef, simplifiedProgressBarRef, hasPlayedCueRef,
    queuedSectionIndexRef, queuedTrackIndexRef, tracksListRef, isYtBufferingRef,
    isDoubleMetronomeEnabledRef, metronomeSpeedRef: clickSpeedRef, metronomePatternRef: clickPatternRef,
    onMidiBeat: setMidiBeatLight, lastAudioBeatRef, lastVisualBeatRef, lastBeatRef, lastVisualMeasureLengthRef, setCurrentMeasureLength,
    pendingQuantizedJumpRef,
    pendingSongCrossfadeRef,
    onTriggerSongCrossfade: handleTriggerSongCrossfade,
    onCompleteSongCrossfade: handleCompleteSongCrossfade,
    useFullMediaDuration: true,
    getRemainingMediaMs: () => {
      if (audioSourceRef.current === "youtube" && ytPlayerRef.current) {
        const duration = ytPlayerRef.current.getDuration?.() ?? 0;
        const current = ytPlayerRef.current.getCurrentTime?.() ?? 0;
        if (duration > 0) return Math.max(0, (duration - current) * 1000);
      } else if (audioSourceRef.current === "local") {
        const engine = multitrack.getEngine();
        if (engine.durationSeconds > 0) {
          return Math.max(0, (engine.durationSeconds - engine.currentTimeSeconds) * 1000);
        }
      }
      return null;
    },
    getGlobalTime: getPlaybackTime,
    getMediaSyncOffsetMs: () => mediaSyncOffsetMsRef.current,
    seekYoutubeTo: (seconds: number) => {
      if (ytPlayerRef.current && typeof ytPlayerRef.current.seekTo === "function") {
        ytPlayerRef.current.seekTo(seconds, true);
      }
    },
    getYoutubeTime: () => {
      if (
        ytPlayerRef.current &&
        typeof ytPlayerRef.current.getCurrentTime === "function" &&
        !isYtBufferingRef.current &&
        ytPlayerRef.current.getPlayerState?.() === 1
      ) {
        return ytPlayerRef.current.getCurrentTime();
      }
      return null;
    },
    playGuideCue, triggerCalloutSound: playScheduledGuideCue, cancelFutureAudio, getAudioContext, audioContextStartTimeRef,
    pendingAudioClockCorrectionRef,

    triggerMetronomeSound: (beatPulse, time) => {
      if (localClickVolumeRef.current <= 0) return;
      const soundKey = `metronome_${metronomeSoundTypeRef.current}_${beatPulse}`;
      const scheduled = playZeroLatencyAudio(soundKey, localClickVolumeRef.current, time);
      if (!scheduled) {
        playFallbackMetronomeClick(beatPulse === 1 ? 1 : 2, localClickVolumeRef.current, time);
      }
    },

    executeJumpNow, localPresenceUserRef,
    sendSupabaseBroadcast,
    updateMetronomeUI, activeLineIndexRef, setActiveLineIndex,
    handleAdvanceToNextSetlistTrack,
    sectionStartTimeRef, pauseOffsetMsRef, animationFrameRef, playingTrackIndexRef
  });

  const [roomChannelGeneration, setRoomChannelGeneration] = useState(0);

  useEffect(() => {
    if (
      loading ||
      roomChannelGeneration === 0 ||
      !isChannelSubscribedRef.current ||
      !localPresenceUserRef.current ||
      localPresenceUserRef.current.isMD
    ) {
      return;
    }

    const requestPlaybackState = () => {
      if (!isChannelSubscribedRef.current || !localPresenceUserRef.current || localPresenceUserRef.current.isMD) return;
      realtimeChannelRef.current?.send({
        type: "broadcast",
        event: "lobby_sync",
        payload: {
          action: "PLAYBACK_STATE_REQUEST",
          requesterConnectionId: localPresenceUserRef.current.connectionId
        }
      });
    };

    clearPlaybackStateRetry();
    void resyncClock().finally(requestPlaybackState);
    playbackStateRetryRef.current = setInterval(requestPlaybackState, 2500);
    return clearPlaybackStateRetry;
  }, [loading, roomChannelGeneration, localPresenceUser?.connectionId, localPresenceUser?.isMD]);

  useEffect(() => {
    if (localMode || !setlistId || !localPresenceUser?.connectionId) return;
    isChannelSubscribedRef.current = false;

    const lobbyChannel = supabase.channel(`setlist_lobby_${setlistId}`, {
      config: {
        broadcast: { ack: false, self: false },
        presence: { key: localPresenceUser.connectionId }
      }
    });

    lobbyChannel
      .on("presence", { event: "sync" }, () => {
        const presenceState = lobbyChannel.presenceState();
        let flatUsers = Object.values(presenceState).flat() as any[];

        flatUsers.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

        let mdClaimant: any = null;
        flatUsers = flatUsers.map(u => {
            if (u.isMD && !mdClaimant) {
                mdClaimant = u;
                return u;
            } else if (u.isMD) {
                return { ...u, isMD: false };
            }
            return u;
        });

        const override = latestMdBroadcastRef.current;
        if (Date.now() - override.timestamp < 3000) {
           flatUsers = flatUsers.map(u => ({ ...u, isMD: override.mdId === u.id }));
           mdClaimant = flatUsers.find(u => u.isMD) || null;
        }

        const currentMdId = mdClaimant ? mdClaimant.id : null;
        updatePlaybackAuthority(
          mdClaimant?.connectionId && mdClaimant?.authoritySessionId
            ? {
                userId: mdClaimant.id,
                connectionId: mdClaimant.connectionId,
                sessionId: mdClaimant.authoritySessionId
              }
            : null
        );
        if (prevMdRef.current && !currentMdId) {
            executeLocalResetSequence();

            if (flatUsers.length > 0) {
                const nextMD = [...flatUsers].sort((a, b) => a.id.localeCompare(b.id))[0];
                if (nextMD.id === localPresenceUserRef.current?.id) {
                    const upgraded = {
                      ...localPresenceUserRef.current,
                      isMD: true,
                      authoritySessionId: crypto.randomUUID(),
                      updatedAt: Date.now()
                    };
                    setLocalPresenceUser(upgraded);
                    localPresenceUserRef.current = upgraded;
                    updatePlaybackAuthority({
                      userId: upgraded.id,
                      connectionId: upgraded.connectionId,
                      sessionId: upgraded.authoritySessionId
                    });
                    if (isChannelSubscribedRef.current) realtimeChannelRef.current?.track(upgraded);
                    sendSupabaseBroadcast({
                      action: "MD_TAKEOVER",
                      newMdId: upgraded.id,
                      authorityConnectionId: upgraded.connectionId,
                      authoritySessionId: upgraded.authoritySessionId
                    });
                }
            }
        }
        prevMdRef.current = currentMdId;

        const liveUserIds = new Set(Object.values(presenceState).flat().map((u: any) => u.id));
        setOnlineUsers(flatUsers.filter(u => liveUserIds.has(u.id)));

        if (localPresenceUserRef.current?.isMD && mdClaimant && mdClaimant.id !== localPresenceUserRef.current.id) {
            const downgradedPayload = { ...localPresenceUserRef.current, isMD: false, updatedAt: Date.now() };
            setLocalPresenceUser(downgradedPayload);
            localPresenceUserRef.current = downgradedPayload;
            if (isChannelSubscribedRef.current) realtimeChannelRef.current?.track(downgradedPayload);
            executeLocalResetSequence();
        }

      })
      .on("broadcast", { event: "lobby_sync" }, ({ payload }) => {
        handleSyncCommand(payload);
      })
      .on("broadcast", { event: "lobby_chat" }, ({ payload }) => {
        setLobbyMessages(prev => [...prev, { ...payload, seenBy: payload.seenBy || [] }].slice(-100));
        if (!isUserLobbyOpenRef.current) setUnreadMessageCount(prev => prev + 1);
      })
      .on("broadcast", { event: "lobby_chat_seen" }, ({ payload }) => {
        setLobbyMessages(prev => prev.map(msg => {
          const filteredSeenBy = (msg.seenBy || []).filter((u: any) => u.id !== payload.reader.id);
          if (msg.id === payload.messageId) {
            return { ...msg, seenBy: [...filteredSeenBy, payload.reader] };
          }
          return { ...msg, seenBy: filteredSeenBy };
        }));
      })
      .on("broadcast", { event: "lobby_ping" }, ({ payload }) => {
        if (!payload.targetUserId || payload.targetUserId === localPresenceUserRef.current?.id) {
          setPingAlert({ senderName: payload.senderName, isWhisper: !!payload.targetUserId, text: payload.text });
          try {
             const ctx = getAudioContext();
             if (ctx && ctx.state === "running") {
               const osc = ctx.createOscillator();
               const gain = ctx.createGain();
               osc.connect(gain); gain.connect(ctx.destination);
               osc.type = "sine"; osc.frequency.setValueAtTime(880, ctx.currentTime);
               gain.gain.setValueAtTime(0.1, ctx.currentTime);
               gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
               osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.5);
             }
          } catch(e) {}
        }
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          isChannelSubscribedRef.current = true;
          setRoomChannelGeneration(generation => generation + 1);
          lobbyChannel.track(localPresenceUserRef.current);
          void resyncClock();
          setTimeout(() => {
            if (realtimeChannelRef.current && localPresenceUserRef.current) {
               realtimeChannelRef.current.send({
                 type: "broadcast",
                 event: "lobby_sync",
                 payload: { action: "CHAT_SYNC_REQUEST", requesterId: localPresenceUserRef.current.id }
               });
            }
          }, 1200);
        } else {
          isChannelSubscribedRef.current = false;
          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            void resyncClock();
          }
        }
      });

    realtimeChannelRef.current = lobbyChannel;
    return () => {
      playbackSyncRevisionRef.current++;
      isChannelSubscribedRef.current = false;
      if (lobbyChannel) supabase.removeChannel(lobbyChannel);
    };
  }, [setlistId, localPresenceUser?.connectionId, localMode]);

  function executeJumpNow(
    targetTrackIdx: number,
    targetSectionIdx: number,
    jumpTime: number,
    isInitialStart: boolean = false,
    youtubeSyncMode?: "start" | "explicit-jump" | "snapshot",
    exactStartBeat?: number | null,
    audioAnchor?: { audioTime: number; absoluteBeat: number }
  ) {
    mediaSyncOffsetMsRef.current = activeSongRef.current?.youtube_sync_offset_ms || 0;
    if (isInitialStart) setPlaybackSessionId((sessionId) => sessionId + 1);
    pendingSongCrossfadeRef.current = null;
    if (cancelFutureAudio) cancelFutureAudio();
    pendingAudioClockCorrectionRef.current = null;

    const isCrossTrackJump = targetTrackIdx !== undefined && targetTrackIdx !== playingTrackIndexRef.current;
    if (isCrossTrackJump) {
      const mountResult = mountTargetSetlistTrackIndex(targetTrackIdx);
      if (mountResult) {
        const targetAst = memoizedSetlistAst[targetTrackIdx]?.ast;
        beatMapRef.current = compileTimelineBeatMap(
          mountResult.sections,
          mountResult.song.section_timings,
          targetAst ? targetAst.map((section) => section.lines.length) : mountResult.sections.map(() => 0),
          mountResult.song.default_structure
        );
      }
    }

    playingTrackIndexRef.current = targetTrackIdx !== undefined ? targetTrackIdx : currentTrackIndexRef.current;
    setPlayingTrackIndex(playingTrackIndexRef.current);
    playingSongRef.current = activeSongRef.current;
    playingSectionsRef.current = sectionsRef.current;

    if (jumpTime) {
      mdSectionStartTimeRef.current = jumpTime;
      initAudioContext();
      const audioCtx = getAudioContext();
      if (audioCtx) {
        const beatSpeedSecs = 60 / (activeSongRef.current?.tempo || 75);
        if (audioAnchor) {
          audioContextStartTimeRef.current =
            audioAnchor.audioTime - (audioAnchor.absoluteBeat * beatSpeedSecs);
        } else {
          const timeUntilJumpMs = jumpTime - getGlobalTime();
          const absoluteHardwareTimeAtJump = audioCtx.currentTime + (timeUntilJumpMs / 1000);
          const targetAbsoluteBeat = beatMapRef.current.sectionStartBeats[targetSectionIdx] || 0;
          audioContextStartTimeRef.current = absoluteHardwareTimeAtJump - (targetAbsoluteBeat * beatSpeedSecs);
        }
        const engine = multitrack.getEngine();
        let hasPreloadedCrossTrackStems = false;
        if (isCrossTrackJump && audioSourceRef.current === "local" && activeSongRef.current?.id) {
          const cachedBundle = preloadedSongStemsRef.current.get(activeSongRef.current.id);
          if (cachedBundle && cachedBundle.decodedStems.length > 0) {
            try { engine.stop(); } catch {}
            loadDecoded(cachedBundle.decodedStems);
            preloadedActiveSongIdRef.current = activeSongRef.current.id;
            isStemsLoadingRef.current = false;
            setIsStemsLoading(false);
            setStoredStems(cachedBundle.storedStems);
            hasPreloadedCrossTrackStems = true;
          }
        }
        const canPlayLoadedStems = (!isCrossTrackJump || hasPreloadedCrossTrackStems) && !isStemsLoadingRef.current && engine.durationSeconds > 0;
        if (audioSourceRef.current === "local" && isPlayingRef.current && activeSongRef.current && canPlayLoadedStems) {
          cancelFutureAudio?.();
          const song = activeSongRef.current;
          const now = getPlaybackTime();
          const startAt = Math.max(audioCtx.currentTime + 0.025, audioCtx.currentTime + ((jumpTime - now) / 1000));
          const sectionStartBeat = beatMapRef.current.sectionStartBeats[targetSectionIdx] || 0;
          const localOffsetMs = Math.max(0, song.youtube_sync_offset_ms || 0);
          const elapsedMs = isInitialStart
            ? (exactStartBeat !== undefined && exactStartBeat !== null
                ? (exactStartBeat - sectionStartBeat) * beatSpeedSecs * 1000
                : 0)
            : Math.max(0, now + (startAt - audioCtx.currentTime) * 1000 - jumpTime);
          const rawTime = (sectionStartBeat * beatSpeedSecs * 1000 + elapsedMs + localOffsetMs) / 1000;
          try {
            const sourceStartAt = startAt + Math.max(0, -rawTime);
            const sourceOffset = Math.max(0, rawTime);
            const sourceGlobalTime = now + (sourceStartAt - audioCtx.currentTime) * 1000;
            engine.play(sourceOffset, sourceStartAt);
            // Sample-lock the metronome clock directly to the exact hardware timestamp where stems begin
            audioContextStartTimeRef.current = sourceStartAt - (sourceOffset - localOffsetMs / 1000);
            mdSectionStartTimeRef.current =
              sourceGlobalTime - ((sourceOffset - localOffsetMs / 1000 - sectionStartBeat * beatSpeedSecs) * 1000);
            localClockRef.current = { audioTime: audioCtx.currentTime, globalTime: now, sourceStartAt, sourceOffset, sourceGlobalTime };
          } catch (e) {
            console.error("Could not start local stems.", e);
            setLocalAudioError(e instanceof Error ? e.message : "Could not start local stems.");
            isPlayingRef.current = false; setIsPlayingFlow(false); localClockRef.current = null;
            return;
          }
        }
      }
      const effectiveYoutubeMode = youtubeSyncMode ?? (isCrossTrackJump && isYtBackingTrackStartRef.current ? "start" : undefined);
      if (effectiveYoutubeMode) {
        syncYoutubeToTimeline(targetSectionIdx, jumpTime, effectiveYoutubeMode);
      }
    }

    if (localPresenceUserRef.current?.isMD && isRecordingRef.current && playingSectionsRef.current.length > 0) {
      const track = tracksListRef.current[targetTrackIdx];
      const section = playingSectionsRef.current[targetSectionIdx];
      if (track && section) {
          const newItem = {
              timestamp: getGlobalTime(),
              title: track.songs?.title || "Unknown Song",
              label: `[${jumpReasonRef.current}] - ${section.section_name}`
          };
          const newHistory = updateRehearsalHistory([newItem, ...rehearsalHistoryRef.current]);
          void persistTelemetryUpdate({ rehearsal_history: newHistory });
      }
    }
    jumpReasonRef.current = "Auto Play";

    currentSectionIndexRef.current = targetSectionIdx; setCurrentSectionIndex(targetSectionIdx);

    // Seed trackers INSTANTLY with the exact scrub beat
    const sectionStartBeat = beatMapRef.current.sectionStartBeats[targetSectionIdx] || 0;
    const beatDurationMs = 60000 / (activeSongRef.current?.tempo || 75);
    const absoluteStart = exactStartBeat !== undefined && exactStartBeat !== null
      ? exactStartBeat
      : sectionStartBeat;
    const meter = getTimelineMeter(activeSongRef.current?.section_timings);
    const beatUnit = meter.unitQuarterBeats * getMetronomeStep(clickSpeedRef.current);

    lastAudioBeatRef.current = audioAnchor
      ? (audioAnchor.absoluteBeat >= -0.06 && audioAnchor.absoluteBeat <= 0.08
          ? 0
          : Math.ceil((audioAnchor.absoluteBeat - 0.0001) / beatUnit) * beatUnit)
      : Math.ceil((absoluteStart - 0.0001) / beatUnit) * beatUnit;
    lastBeatRef.current = 0; lastVisualBeatRef.current = 0;
    setTracksPlayheadBeat(isPlayingRef.current
      ? sectionStartBeat + (getGlobalTime() - jumpTime) / beatDurationMs
      : absoluteStart);

    setQueuedTrackIndex(null); setQueuedSectionIndex(null); pendingQuantizedJumpRef.current = null;
    hasPlayedCueRef.current = false;

    setShowSyncBack(false);

    if (backdropProgressRef.current) backdropProgressRef.current.style.transform = "scaleX(0)";
    if (accentProgressBarRef.current) accentProgressBarRef.current.style.transform = "scaleX(0)";
    if (isPlayingRef.current) {
      const apparentLatency = getGlobalTime() - jumpTime;
      sectionStartTimeRef.current = performance.now() - apparentLatency;
    }
  }

  function executeLocalResetSequence(preservePosition = false) {
    pendingSongCrossfadeRef.current = null;
    playbackCommandRevisionRef.current++;
    if (autoAdvanceTimeoutRef.current) {
      clearTimeout(autoAdvanceTimeoutRef.current);
      autoAdvanceTimeoutRef.current = null;
    }
    if (audioSourceRef.current === "local" && localStemsAvailable) multitrack.getEngine().stop();
    localClockRef.current = null;
    if (cancelFutureAudio) cancelFutureAudio();
    pendingAudioClockCorrectionRef.current = null;
    if (youtubeStartTimeoutRef.current) {
      clearTimeout(youtubeStartTimeoutRef.current);
      youtubeStartTimeoutRef.current = null;
    }

    if (ytPlayerRef.current && typeof ytPlayerRef.current.pauseVideo === 'function') {
       try { ytPlayerRef.current.pauseVideo(); } catch(e) {}
    }
    pendingYoutubeSyncRef.current = null;
    pendingYoutubeStartRef.current = null;
    isYtBackingTrackStartRef.current = false;

    setExplicitScrubBeat(null);
    stoppedBeatRef.current = null;
    if (!preservePosition) setTracksPlayheadBeat(0);

    isPlayingRef.current = false; setIsPlayingFlow(false); hasPlayedCueRef.current = false;
    if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    if (!preservePosition) {
      currentSectionIndexRef.current = 0;
      activeLineIndexRef.current = 0;
      setCurrentSectionIndex(0);
      setActiveLineIndex(0);
    }
    lastBeatRef.current = 0;
    lastAudioBeatRef.current = 0;
    updateMetronomeUI(1, false);
    setQueuedTrackIndex(null); setQueuedSectionIndex(null); setCurrentDriftMs(null);
    setShowSyncBack(false);
    if (backdropProgressRef.current) backdropProgressRef.current.style.transform = "scaleX(0)";
    if (accentProgressBarRef.current) accentProgressBarRef.current.style.transform = "scaleX(0)";
    if (simplifiedProgressBarRef.current) simplifiedProgressBarRef.current.style.transform = "scaleX(0)";
  }

  async function persistStructure(workingBlocks: ArrangementSection[]) {
    if (!isOnline) {
      openNoConnectionModal("Saving a setlist arrangement");
      return;
    }
    const track = tracksListRef.current[currentTrackIndexRef.current];
    if (!track?.id) {
      setStructureSaveError("Could not save this structure because the setlist track is unavailable.");
      return;
    }

    const trackId = track.id;
    const originalStructure = track.custom_structure || [];
    const trackIndex = currentTrackIndexRef.current;
    const optimisticTracks = tracksListRef.current.map((item) =>
      item.id === trackId ? { ...item, custom_structure: workingBlocks } : item
    );
    setIsSavingStructure(true);
    setStructureSaveError(null);
    setTracksList(optimisticTracks);
    tracksListRef.current = optimisticTracks;
    setSections(workingBlocks);
    sectionsRef.current = workingBlocks;

    try {
      const { error } = await supabase
        .from("setlist_songs")
        .update({ custom_structure: workingBlocks })
        .eq("id", trackId);
      if (error) throw error;
      if (currentTrackIndexRef.current === trackIndex) handleResetFlowTrigger();
    } catch (error) {
      console.error("Failed to save setlist structure:", error);
      const restoredTracks = tracksListRef.current.map((item) =>
        item.id === trackId ? { ...item, custom_structure: originalStructure } : item
      );
      setTracksList(restoredTracks);
      tracksListRef.current = restoredTracks;
      if (currentTrackIndexRef.current === trackIndex) {
        setSections(originalStructure);
        sectionsRef.current = originalStructure;
      }
      setStructureSaveError("Could not save the structure. The previous structure has been restored; please try again.");
    } finally {
      setIsSavingStructure(false);
    }
  }

  function handleUserSelectTrackBadge(trackIdx: number) {
    const activelyPlaying = isPlayingRef.current || isPlayingFlow;
    if (activelyPlaying && hasCurrentPlaybackAuthority()) {
      handleSectionInteractiveSelection(0, trackIdx);
    } else {
      mountTargetSetlistTrackIndex(trackIdx);
      if (localPresenceUser?.isMD) {
        sendSupabaseBroadcast({ action: "TRACK_CHANGE", trackIndex: trackIdx });
      }
    }
  }

  function handleAdvanceToNextSetlistTrack() {
    if (!localPresenceUserRef.current?.isMD) {
      executeLocalResetSequence();
      return;
    }

    jumpReasonRef.current = "Auto Play";
    const nextTrackIndex = playingTrackIndexRef.current + 1;
    if (nextTrackIndex >= tracksListRef.current.length) {
      handleResetFlowTrigger();
      return;
    }

    playbackCommandRevisionRef.current += 1;
    const result = mountTargetSetlistTrackIndex(nextTrackIndex);
    if (!result) return;
    
    // Compile the incoming beatmap instantly so audio anchors land accurately
    beatMapRef.current = compileTimelineBeatMap(result.sections, result.song.section_timings, result.sections.map(() => 0), result.song.default_structure);

    const jumpTime = getGlobalTime();
    const keepYtSource = audioSourceRef.current === "youtube" && isYtBackingTrackStartRef.current;
    mdSectionStartTimeRef.current = jumpTime;
    isPlayingRef.current = true;
    setIsPlayingFlow(true);
    executeJumpNow(nextTrackIndex, 0, jumpTime, true, keepYtSource ? "start" : undefined);
    sendSupabaseBroadcast({ action: "START", trackIndex: nextTrackIndex, sectionIndex: 0, mdSectionStartTime: jumpTime, isYtSource: keepYtSource });
  }

  const pendingStemStartRef = useRef(false);
  const handleToggleFlowPlaybackStateRef = useRef<() => void>(() => {});
  function handleToggleFlowPlaybackState() {
    if (!hasCurrentPlaybackAuthority()) { setIsMdLockModalOpen(true); return; }
    if (autoAdvanceTimeoutRef.current) {
      handleResetFlowTrigger();
      return;
    }
    initAudioContext();
    if (pendingYoutubeStartRef.current) {
      pendingYoutubeStartRef.current = null;
      isYtBackingTrackStartRef.current = false;
      ytPlayerRef.current?.pauseVideo?.();
      handleResetFlowTrigger();
      return;
    }
    if (isPlayingRef.current) {
      const song = playingSongRef.current || activeSongRef.current;
      const trackIndex = playingTrackIndexRef.current;
      const beat = (beatMapRef.current.sectionStartBeats[currentSectionIndexRef.current] ?? 0) +
        (getGlobalTime() - (mdSectionStartTimeRef.current || getGlobalTime())) / (60000 / (song?.tempo || 75));
      void stopPlaybackTelemetry();
      executeLocalResetSequence(true);
      setStoppedLivePosition(beat, trackIndex);
      if (localPresenceUserRef.current?.isMD) sendSupabaseBroadcast({ action: "STOP", exactBeat: beat, trackIndex });
    } else {
      if (sections.length === 0 || !activeSong) return;
      if (pendingStemStartRef.current) {
        pendingStemStartRef.current = false;
        setPlaybackClockNotice(null);
        return;
      }
      if (audioSourceRef.current === "local" && isStemsLoadingRef.current) {
        // Hold the timeline until stems are decoded so audio and clock start together.
        pendingStemStartRef.current = true;
        setPlaybackClockNotice("Loading stem audio… playback starts when ready.");
        const startedAt = Date.now();
        const waitForStems = () => {
          if (!pendingStemStartRef.current) return;
          if (isStemsLoadingRef.current && Date.now() - startedAt < 60000) {
            window.setTimeout(waitForStems, 100);
            return;
          }
          pendingStemStartRef.current = false;
          setPlaybackClockNotice(null);
          if (!isPlayingRef.current) handleToggleFlowPlaybackStateRef.current();
        };
        waitForStems();
        return;
      }
      executeStartSequence(audioSourceRef.current === "youtube" && !localMode && localPresenceUserRef.current?.isMD === true && isYoutubeSyncEnabled && !!youtubeVideoId);
    }
  }

  handleToggleFlowPlaybackStateRef.current = handleToggleFlowPlaybackState;

  function handleResetFlowTrigger(preservePosition = false) {
    void stopPlaybackTelemetry();
    executeLocalResetSequence(preservePosition);
    if (localPresenceUserRef.current?.isMD) sendSupabaseBroadcast({ action: "STOP" });
  }

  const lastSectionClickRef = useRef<{ trackIndex: number; sectionIndex: number; time: number } | null>(null);

  function handleSectionInteractiveSelection(index: number, overrideTrackIndex?: number, exactBeat?: number) {
    if (autoAdvanceTimeoutRef.current) {
      clearTimeout(autoAdvanceTimeoutRef.current);
      autoAdvanceTimeoutRef.current = null;
      playbackCommandRevisionRef.current++;
    }
    if (!hasCurrentPlaybackAuthority()) return;
    const activelyPlaying = isPlayingRef.current || isPlayingFlow;
    if (!activelyPlaying && !isSyncedRef.current) {
      setPlaybackClockNotice("Waiting for clock synchronization before starting the setlist.");
      return;
    }

    const targetTrackIndex = overrideTrackIndex !== undefined ? overrideTrackIndex : currentTrackIndex;
    jumpReasonRef.current = activelyPlaying ? "Queued" : "Quick Play";

    let timeOffsetMs = 0;
    const shouldMountImmediately = !isPlayingFlow || exactBeat !== undefined;
    if (targetTrackIndex !== currentTrackIndex) {
      const targetTrack = tracksListRef.current[targetTrackIndex];
      const targetSong = targetTrack?.songs;
      const targetSections = targetTrack?.custom_structure || [];
      if (shouldMountImmediately) {
        const result = mountTargetSetlistTrackIndex(targetTrackIndex);
        if (result) {
          beatMapRef.current = compileTimelineBeatMap(result.sections, result.song.section_timings, result.sections.map(() => 0), result.song.default_structure);
        }
      }
      if (exactBeat !== undefined && targetSong) {
        const targetMap = shouldMountImmediately
          ? beatMapRef.current
          : compileTimelineBeatMap(targetSections, targetSong.section_timings, targetSections.map(() => 0), targetSong.default_structure);
        const sectionStartBeat = targetMap.sectionStartBeats[index] || 0;
        const beatDurationMs = (60 / (targetSong.tempo || 75)) * 1000;
        timeOffsetMs = (exactBeat - sectionStartBeat) * beatDurationMs;
        setExplicitScrubBeat(exactBeat);
      } else {
        setExplicitScrubBeat(null);
      }
    } else {
      if (exactBeat !== undefined && activeSongRef.current) {
        const sectionStartBeat = beatMapRef.current.sectionStartBeats[index] || 0;
        const beatDurationMs = (60 / (activeSongRef.current.tempo || 75)) * 1000;
        timeOffsetMs = (exactBeat - sectionStartBeat) * beatDurationMs;
        setExplicitScrubBeat(exactBeat);
      } else {
        setExplicitScrubBeat(null);
      }
    }

    if (!activelyPlaying) {
      const jumpTime = getGlobalTime() + 150;
      const effectiveStartTime = jumpTime - timeOffsetMs;
      executeJumpNow(targetTrackIndex, index, effectiveStartTime, false, "explicit-jump", exactBeat);
      if (targetTrackIndex === currentTrackIndexRef.current) {
        setStoppedLivePosition(exactBeat ?? beatMapRef.current.sectionStartBeats[index] ?? 0);
      }
      sendSupabaseBroadcast({ action: "JUMP", trackIndex: targetTrackIndex, sectionIndex: index, mdSectionStartTime: effectiveStartTime, exactBeat: exactBeat ?? beatMapRef.current.sectionStartBeats[index] ?? 0 });
      return;
    }

    const nowMs = Date.now();
    const prevClick = lastSectionClickRef.current;
    const isDoubleClickSameSection =
      exactBeat === undefined &&
      prevClick !== null &&
      prevClick.trackIndex === targetTrackIndex &&
      prevClick.sectionIndex === index &&
      nowMs - prevClick.time <= 300;

    if (clickTimeoutRef.current) {
      clearTimeout(clickTimeoutRef.current);
      clickTimeoutRef.current = null;
    }

    // Double-click on the SAME section queues it for the end of the entire current section
    if (isDoubleClickSameSection) {
      lastSectionClickRef.current = null;
      pendingQuantizedJumpRef.current = null;
      setQueuedTrackIndex(targetTrackIndex);
      setQueuedSectionIndex(index);
      sendSupabaseBroadcast({ action: "QUEUE", trackIndex: targetTrackIndex, sectionIndex: index });
      return;
    }

    // Wait 300ms to confirm whether this is a single-click or double-click before assigning any queue status
    lastSectionClickRef.current = exactBeat === undefined ? { trackIndex: targetTrackIndex, sectionIndex: index, time: nowMs } : null;
    clickTimeoutRef.current = setTimeout(() => {
      clickTimeoutRef.current = null;
      lastSectionClickRef.current = null;
      const nowPlayback = getPlaybackTime();
      let jumpTime = nowPlayback + 120;
      let effectiveStartTime = jumpTime - timeOffsetMs;

      if (mdSectionStartTimeRef.current && (playingSongRef.current || activeSongRef.current) && isPlayingRef.current && exactBeat === undefined) {
        const currentPlayingSong = playingSongRef.current || activeSongRef.current!;
        const currentMeter = getTimelineMeter(currentPlayingSong.section_timings);
        const currentMeasureDurationMs = (60 / (currentPlayingSong.tempo || 75)) * 1000 * currentMeter.quarterBeatsPerMeasure;
        const elapsedInSection = Math.max(0, nowPlayback - mdSectionStartTimeRef.current);
        const currentMeasureIndex = Math.floor(elapsedInSection / currentMeasureDurationMs);
        let nextBarlineTime = mdSectionStartTimeRef.current + (currentMeasureIndex + 1) * currentMeasureDurationMs;
        if (nextBarlineTime - nowPlayback < 110) {
          nextBarlineTime += currentMeasureDurationMs;
        }

        jumpTime = nextBarlineTime;
        effectiveStartTime = jumpTime;
        const msUntilBarline = jumpTime - nowPlayback;
        const isCrossTrackQuickQueue =
          audioSourceRef.current === "local" &&
          targetTrackIndex !== playingTrackIndexRef.current;

        // If quick-queuing into a different song, crossfade over the remaining beats of the current measure
        // (short fade if clicked on the last beat right before the jump, longer fade if clicked earlier in the bar)
        const didStartQuickCrossfade = isCrossTrackQuickQueue
          ? handleTriggerSongCrossfade(
              targetTrackIndex,
              index,
              nowPlayback,
              jumpTime,
              Math.max(0.12, msUntilBarline / 1000),
            )
          : false;

        if (!didStartQuickCrossfade) {
          pendingQuantizedJumpRef.current = { trackIndex: targetTrackIndex, sectionIndex: index, jumpTime };
          setQueuedTrackIndex(targetTrackIndex);
          setQueuedSectionIndex(index);
        }

        const targetTrack = tracksListRef.current[targetTrackIndex];
        const targetSecs =
          targetTrackIndex === currentTrackIndexRef.current
            ? sectionsRef.current
            : (targetTrack?.custom_structure && targetTrack.custom_structure.length > 0
                ? targetTrack.custom_structure
                : targetTrack?.songs?.default_structure || []);
        const targetSec = targetSecs[index];
        if (targetSec && (jumpTime - nowPlayback) >= 260) {
          playGuideCue(targetSec.section_name);
        }
      } else {
        executeJumpNow(targetTrackIndex, index, effectiveStartTime, false, "explicit-jump", exactBeat);
      }

      sendSupabaseBroadcast({ action: "JUMP", trackIndex: targetTrackIndex, sectionIndex: index, mdSectionStartTime: effectiveStartTime });
    }, exactBeat !== undefined ? 0 : 300);
  }

  const runtimeSemitoneDelta = useMemo(() => {
    if (!activeSong || !activeDisplayKey) return 0;
    const isMinorSong = activeSong.original_key.endsWith("m");
    const oldIdx = CHROMATIC_SCALE.indexOf(normalizeKeyNote(isMinorSong ? activeSong.original_key.slice(0, -1) : activeSong.original_key));
    const newIdx = CHROMATIC_SCALE.indexOf(normalizeKeyNote(isMinorSong ? activeDisplayKey.slice(0, -1) : activeDisplayKey));
    if (oldIdx === -1 || newIdx === -1) return 0;
    return (newIdx - oldIdx + 12) % 12;
  }, [activeSong, activeDisplayKey]);

  const memoizedSongAstTree = useMemo(() => {
    return sections.map((section): CompiledSectionToken => {
      const rawText = section.content || "";
      if (!rawText.trim()) return { id: section.id, section_name: section.section_name, lines: [] };
      const linesArray = rawText.split("\n").map((line): ParsedLineToken => {
        let commentText = "";
        const cleanLineText = line.replace(/\{([^\}]+)\}/g, (_, p1) => { commentText = p1.trim(); return ""; });
        const wordsMatch = cleanLineText.match(/(?:\[[^\]]+\]|\S)+/g) || [];
        const wordsTokens = wordsMatch.map((chunk): ParsedWordToken => {
          const chordRegex = /\[([^\]]+)\]/g; const chordsList: string[] = []; let match;
          while ((match = chordRegex.exec(chunk)) !== null) chordsList.push(runtimeSemitoneDelta !== 0 ? transposeBracketContent(match[1], runtimeSemitoneDelta) : match[1]);
          return { chords: chordsList, word: chunk.replace(/\[[^\]]+\]/g, "") };
        });
        return { words: wordsTokens, comment: commentText };
      });
      return { id: section.id, section_name: section.section_name, lines: linesArray };
    });
  }, [sections, runtimeSemitoneDelta]);

  useEffect(() => { astTreeRef.current = memoizedSongAstTree; }, [memoizedSongAstTree]);

  // ✅ SURGICAL ADDITION: Math Engine for the Chapters Modal
  const songSegments = useMemo(() => {
    const segments: SongSegment[] = [];
    if (!activeSong || sections.length === 0) return segments;

    const offsetSec = (activeSong.youtube_sync_offset_ms || 0) / 1000;
    const tempo = activeSong.tempo || 120;
    const secPerBeat = 60 / tempo;
    const beatsPerMeasure = getTimelineMeter(activeSong.section_timings).quarterBeatsPerMeasure;

    if (offsetSec > 0) {
      segments.push({
        label: "Pre-Roll",
        start: 0,
        end: offsetSec,
        duration: offsetSec,
        color: "bg-zinc-600",
        sectionIndex: -1,
      });
    }

    let currentStartTime = offsetSec;

    sections.forEach((sec, idx) => {
      let rawTimings = activeSong?.section_timings?.[sec.section_name];
      if (typeof rawTimings === 'string') { try { rawTimings = JSON.parse(rawTimings); } catch(e){} }
      const timings = rawTimings || {};
      const isSpacer = sec.section_name.toLowerCase().startsWith("spacer");
      const spacerDurationBeats = isSpacer
        ? getTimelineDurationBeats(activeSong?.section_timings, idx, sec.id, activeSong?.default_structure) ?? 0.5
        : 0;

      const sectionMultiplier = (Number(timings.repeats) || 0) + 1;
      let basePassBeats = ((Number(timings.measures) || 4) * beatsPerMeasure) + (Number(timings.beats) || 0);
      let rawLineTimings: unknown = timings.line_timings;
      if (typeof rawLineTimings === "string") {
        try { rawLineTimings = JSON.parse(rawLineTimings); } catch { rawLineTimings = undefined; }
      }
      const lineTimings = rawLineTimings && typeof rawLineTimings === "object"
        ? rawLineTimings as Record<string, { measures?: number; beats?: number; repeats?: number }>
        : null;
      if (lineTimings && typeof lineTimings === "object") {
        const lineCount = (sec.content || "").split("\n").length;
        const linePassBeats = Array.from({ length: lineCount }, (_, lineIndex) => {
          const line = lineTimings[String(lineIndex)];
          if (!line) return 0;
          return (
            ((Number(line.measures) || 0) * beatsPerMeasure + (Number(line.beats) || 0)) *
            ((Number(line.repeats) || 0) + 1)
          );
        }).reduce((total, duration) => total + duration, 0);
        if (linePassBeats > 0) basePassBeats = linePassBeats;
      }
      const totalCoreBeats = basePassBeats * sectionMultiplier;
      const headBeats = (Number(timings.head_m) || 0) * beatsPerMeasure;
      const tailBeats = (Number(timings.tail_m) || 0) * beatsPerMeasure;

      let totalBeats = isSpacer ? spacerDurationBeats : totalCoreBeats + headBeats + tailBeats;
      if (!isSpacer && totalBeats <= 0) totalBeats = 16;

      const durationSec = totalBeats * secPerBeat;
      if (!sec.section_name.toLowerCase().startsWith("spacer")) {
        segments.push({
          label: sec.section_name,
          start: currentStartTime,
          end: currentStartTime + durationSec,
          duration: durationSec,
          color: getSectionColor(sec.section_name),
          sectionIndex: idx,
        });
      }
      currentStartTime += durationSec;
    });

    return segments;
  }, [activeSong, sections]);
  // =========================================================================
  // ✅ SURGICAL ADDITION: PHASE 1 - THE MASTER SETLIST PARSING ENGINE
  // =========================================================================
  const memoizedSetlistAst = useMemo(() => {
    if (!tracksList || tracksList.length === 0) return [];

    return tracksList.map((track, trackIndex) => {
      const song = track.songs;
      if (!song) return { trackIndex, trackId: track.id, title: "Unknown", displayKey: "C", ast: [] };

      // 1. Calculate the specific key transposition for THIS specific track
      const displayKey = track.custom_key || song.original_key || "C";
      const originalKey = song.original_key || "C";
      const isMinor = originalKey.endsWith("m");

      const oldIdx = CHROMATIC_SCALE.indexOf(normalizeKeyNote(isMinor ? originalKey.slice(0, -1) : originalKey));
      const newIdx = CHROMATIC_SCALE.indexOf(normalizeKeyNote(isMinor ? displayKey.slice(0, -1) : displayKey));
      let delta = 0;
      if (oldIdx !== -1 && newIdx !== -1) delta = (newIdx - oldIdx + 12) % 12;

      const trackSections = track.custom_structure || [];

      // 2. Parse every section in this track
      const ast = trackSections.map((section): CompiledSectionToken => {
        const rawText = section.content || "";
        if (!rawText.trim()) return { id: section.id, section_name: section.section_name, lines: [] };

        const linesArray = rawText.split("\n").map((line): ParsedLineToken => {
          let commentText = "";
          const cleanLineText = line.replace(/\{([^\}]+)\}/g, (_, p1) => { commentText = p1.trim(); return ""; });
          const wordsMatch = cleanLineText.match(/(?:\[[^\]]+\]|\S)+/g) || [];

          const wordsTokens = wordsMatch.map((chunk): ParsedWordToken => {
            const chordRegex = /\[([^\]]+)\]/g;
            const chordsList: string[] = [];
            let match;
            while ((match = chordRegex.exec(chunk)) !== null) {
              chordsList.push(delta !== 0 ? transposeBracketContent(match[1], delta) : match[1]);
            }
            return { chords: chordsList, word: chunk.replace(/\[[^\]]+\]/g, "") };
          });
          return { words: wordsTokens, comment: commentText };
        });
        return { id: section.id, section_name: section.section_name, lines: linesArray };
      });

      // 3. Return the fully compiled song packet
      return {
        trackIndex,
        trackId: track.id,
        title: song.title,
        originalKey: song.original_key,
        displayKey,
        tempo: song.tempo,
        ast
      };
    });
  }, [tracksList]);

  useEffect(() => {
    const track = tracksList[currentTrackIndex];
    if (!track?.songs) return;
    setActiveDisplayKey(keyOverrides[track.id] || track.custom_key || track.songs.original_key || "G");
  }, [currentTrackIndex, keyOverrides, tracksList, setActiveDisplayKey]);

  beatMapRef.current = useMemo(() => {
    if (!activeSong || sections.length === 0) {
      return { totalBeats: 0, nodes: [], sectionStartBeats: [] };
    }
    return compileTimelineBeatMap(
      sections,
      activeSong.section_timings,
      memoizedSongAstTree.map((section) => section.lines.length),
      activeSong.default_structure
    );
  }, [activeSong, sections, memoizedSongAstTree]);
  useEffect(() => { astTreeRef.current = memoizedSongAstTree; }, [memoizedSongAstTree]);

  const displayedOnlineUsers = useMemo(() => {
    const usersMap = new Map();
    onlineUsers.forEach((user) => { if (user.id) usersMap.set(user.id, user); });
    if (localPresenceUser) usersMap.set(localPresenceUser.id, localPresenceUser);
    return Array.from(usersMap.values());
  }, [onlineUsers, localPresenceUser]);

  const getSectionDurationString = (sectionName: string, sectionIdx?: number) => {
    let rawTimings = activeSong?.section_timings?.[sectionName];
    if (typeof rawTimings === 'string') { try { rawTimings = JSON.parse(rawTimings); } catch(e){} }
    const timings = rawTimings || { measures: 4, beats: 0, repeats: 0, head_m: 0, tail_m: 0 };

    // ✅ Strictly enforce the Master Repeat & Measure settings
    const beatsPerMeasure = getTimelineMeter(activeSong?.section_timings).quarterBeatsPerMeasure;
    const sectionMultiplier = (Number(timings.repeats) || 0) + 1;
    let basePassBeats = ((Number(timings.measures) || 4) * beatsPerMeasure) + (Number(timings.beats) || 0);
    let rawLineTimings: unknown = timings.line_timings;
    if (typeof rawLineTimings === "string") {
      try { rawLineTimings = JSON.parse(rawLineTimings); } catch { rawLineTimings = undefined; }
    }
    const lineTimings = rawLineTimings && typeof rawLineTimings === "object"
      ? rawLineTimings as Record<string, { measures?: number; beats?: number; repeats?: number }>
      : null;
    if (sectionIdx !== undefined && lineTimings && typeof lineTimings === "object") {
      const lineCount = memoizedSongAstTree[sectionIdx]?.lines.length || 1;
      const linePassBeats = Array.from({ length: lineCount }, (_, lineIndex) => {
        const line = lineTimings[String(lineIndex)];
        if (!line) return 0;
        return (
          ((Number(line.measures) || 0) * beatsPerMeasure + (Number(line.beats) || 0)) *
          ((Number(line.repeats) || 0) + 1)
        );
      }).reduce((total, duration) => total + duration, 0);
      if (linePassBeats > 0) basePassBeats = linePassBeats;
    }

    const totalCoreBeats = basePassBeats * sectionMultiplier;
    const headBeats = (Number(timings.head_m) || 0) * beatsPerMeasure;
    const tailBeats = (Number(timings.tail_m) || 0) * beatsPerMeasure;

    let totalBeats = totalCoreBeats + headBeats + tailBeats;
    if (totalBeats <= 0) totalBeats = 16;

    const tempo = Number(activeSong?.tempo) || 75;
    const totalSeconds = Math.round((totalBeats * (60000 / tempo)) / 1000);

    return `${Math.floor(totalSeconds / 60)}:${(totalSeconds % 60).toString().padStart(2, '0')}`;
  };

  function navigateLiveSection(direction: -1 | 1) {
    if (!hasCurrentPlaybackAuthority()) return;
    midiScrubRef.current = null;
    const targetTrackIndex = isPlayingRef.current
      ? playingTrackIndexRef.current
      : currentTrackIndexRef.current;
    const currentSections = isPlayingRef.current
      ? playingSectionsRef.current
      : sectionsRef.current;
    let targetIndex = currentSectionIndexRef.current + direction;
    while (
      targetIndex >= 0 &&
      targetIndex < currentSections.length &&
      currentSections[targetIndex].section_name.toLowerCase().startsWith("spacer")
    ) targetIndex += direction;
    if (targetIndex >= 0 && targetIndex < currentSections.length) {
      if (!isPlayingRef.current) {
        const beat = beatMapRef.current.sectionStartBeats[targetIndex] ?? 0;
        setStoppedLivePosition(beat);
        if (localPresenceUserRef.current?.isMD) sendSupabaseBroadcast({ action: "STOP", exactBeat: beat, trackIndex: targetTrackIndex });
      } else handleSectionInteractiveSelection(targetIndex, targetTrackIndex);
    }
  }

  function navigateLiveLine(direction: -1 | 1) {
    if (!hasCurrentPlaybackAuthority()) return;
    midiScrubRef.current = null;
    const targetTrackIndex = isPlayingRef.current
      ? playingTrackIndexRef.current
      : currentTrackIndexRef.current;
    const targetSections = isPlayingRef.current
      ? playingSectionsRef.current
      : sectionsRef.current;
    const targetSong = isPlayingRef.current
      ? playingSongRef.current
      : activeSongRef.current;
    if (!targetSong || targetSections.length === 0) return;
    const targetAstTree = isPlayingRef.current
      ? memoizedSetlistAst[targetTrackIndex]?.ast ?? []
      : astTreeRef.current;
    const targetBeatMap = isPlayingRef.current
      ? compileTimelineBeatMap(
          targetSections,
          targetSong.section_timings,
          targetAstTree.map((section) => section.lines.length),
          targetSong.default_structure
        )
      : beatMapRef.current;

    let targetSectionIndex = currentSectionIndexRef.current;
    let targetLineIndex = activeLineIndexRef.current + direction;
    while (targetSectionIndex >= 0 && targetSectionIndex < targetSections.length) {
      const section = targetSections[targetSectionIndex];
      const lineCount = targetAstTree[targetSectionIndex]?.lines.length ?? 0;
      if (!section.section_name.toLowerCase().startsWith("spacer") && lineCount > 0) {
        if (targetLineIndex >= 0 && targetLineIndex < lineCount) break;
        targetSectionIndex += direction;
        if (targetSectionIndex < 0 || targetSectionIndex >= targetSections.length) return;
        const nextLineCount = targetAstTree[targetSectionIndex]?.lines.length ?? 0;
        targetLineIndex = direction > 0 ? 0 : nextLineCount - 1;
      } else {
        targetSectionIndex += direction;
        if (targetSectionIndex < 0 || targetSectionIndex >= targetSections.length) return;
        const nextLineCount = targetAstTree[targetSectionIndex]?.lines.length ?? 0;
        targetLineIndex = direction > 0 ? 0 : nextLineCount - 1;
      }
    }
    if (targetSectionIndex < 0 || targetSectionIndex >= targetSections.length) return;

    const sectionStartBeat = targetBeatMap.sectionStartBeats[targetSectionIndex] || 0;
    const beatInSection = getTimelineLineStartBeat(
      targetSong.section_timings,
      targetSections[targetSectionIndex].section_name,
      targetAstTree[targetSectionIndex]?.lines.length ?? 1,
      targetLineIndex
    );
    const targetAbsoluteBeat = sectionStartBeat + beatInSection;
    const beatDurationMs = 60000 / (targetSong.tempo || 75);
    const jumpTime = getGlobalTime() - (targetAbsoluteBeat - sectionStartBeat) * beatDurationMs;

    setExplicitScrubBeat(targetAbsoluteBeat);
    if (!isPlayingRef.current) {
      setStoppedLivePosition(targetAbsoluteBeat);
      if (localPresenceUserRef.current?.isMD) sendSupabaseBroadcast({ action: "STOP", exactBeat: targetAbsoluteBeat, trackIndex: targetTrackIndex });
    } else executeJumpNow(targetTrackIndex, targetSectionIndex, jumpTime, false, "explicit-jump", targetAbsoluteBeat);
    activeLineIndexRef.current = targetLineIndex;
    setActiveLineIndex(targetLineIndex);
    if (isPlayingRef.current) sendSupabaseBroadcast({
      action: "JUMP",
      trackIndex: targetTrackIndex,
      sectionIndex: targetSectionIndex,
      mdSectionStartTime: jumpTime,
      exactBeat: targetAbsoluteBeat
    });
  }

  function navigateLiveTrack(direction: -1 | 1) {
    if (!hasCurrentPlaybackAuthority()) return;
    const currentTrackIndex = isPlayingRef.current
      ? playingTrackIndexRef.current
      : currentTrackIndexRef.current;
    const targetTrackIndex = currentTrackIndex + direction;
    if (targetTrackIndex < 0 || targetTrackIndex >= tracksListRef.current.length) return;
    if (isPlayingRef.current) handleSectionInteractiveSelection(0, targetTrackIndex);
    else handleUserSelectTrackBadge(targetTrackIndex);
  }

  function cycleLiveView() {
    const modes = ["sheet", "stack", "tracks", "lyrics"] as const;
    const current = isLyricsMode ? "lyrics" : isTracksMode ? "tracks" : isSimplifiedMode ? "stack" : "sheet";
    const next = modes[(modes.indexOf(current) + 1) % modes.length];
    setIsLyricsMode(next === "lyrics");
    setIsTracksMode(next === "tracks");
    setIsSimplifiedMode(next === "stack");
  }

  function scrubLive(delta: number) {
    if (!hasCurrentPlaybackAuthority()) { setIsMdLockModalOpen(true); return; }
    const map = beatMapRef.current;
    if (!map.sectionStartBeats.length || map.totalBeats <= 0) return;
    const pending = midiScrubRef.current;
    const base = pending && performance.now() - pending.time < 350 ? pending.beat :
      isPlayingRef.current && mdSectionStartTimeRef.current
        ? (map.sectionStartBeats[currentSectionIndexRef.current] ?? 0) +
          (getGlobalTime() - mdSectionStartTimeRef.current) / (60000 / ((playingSongRef.current?.tempo || 75)))
        : explicitScrubBeat ?? map.sectionStartBeats[currentSectionIndexRef.current] ?? 0;
    const song = isPlayingRef.current ? playingSongRef.current : activeSongRef.current;
    if (!song) return;
    const start = Math.min(map.totalBeats - 0.001, getYoutubeStartBeat(song.tempo || 75, song.youtube_sync_offset_ms || 0));
    const target = Math.max(start, Math.min(map.totalBeats - 0.001, base + delta * 0.25));
    midiScrubRef.current = { beat: target, time: performance.now() };
    let sectionIndex = 0;
    for (let index = 0; index < map.sectionStartBeats.length; index++) {
      if (map.sectionStartBeats[index] > target) break;
      sectionIndex = index;
    }
    const trackIndex = isPlayingRef.current ? playingTrackIndexRef.current : currentTrackIndexRef.current;
    const jumpTime = getGlobalTime() - (target - map.sectionStartBeats[sectionIndex]) * (60000 / (song.tempo || 75));
    setExplicitScrubBeat(target);
    executeJumpNow(trackIndex, sectionIndex, jumpTime, false, "explicit-jump", target);
    if (!isPlayingRef.current) {
      setStoppedLivePosition(target);
      if (localPresenceUserRef.current?.isMD) sendSupabaseBroadcast({ action: "STOP", exactBeat: target, trackIndex });
    }
    if (isPlayingRef.current) sendSupabaseBroadcast({ action: "JUMP", trackIndex, sectionIndex, mdSectionStartTime: jumpTime, exactBeat: target });
  }

  function setStoppedLivePosition(beat: number, trackIndex = currentTrackIndexRef.current) {
    if (trackIndex !== currentTrackIndexRef.current) {
      const target = tracksListRef.current[trackIndex];
      const ast = memoizedSetlistAst[trackIndex]?.ast;
      if (!target?.songs || !ast) return;
      const mounted = mountTargetSetlistTrackIndex(trackIndex);
      if (!mounted) return;
      astTreeRef.current = ast;
      beatMapRef.current = compileTimelineBeatMap(mounted.sections, target.songs.section_timings,
        ast.map((section) => section.lines.length), target.songs.default_structure);
    }
    const song = activeSongRef.current;
    if (!song) return;
    const position = getTimelinePosition(beat, beatMapRef.current.sectionStartBeats, beatMapRef.current.totalBeats,
      sectionsRef.current, astTreeRef.current.map((section) => section.lines.length), song.section_timings);
    currentSectionIndexRef.current = position.sectionIndex;
    activeLineIndexRef.current = position.lineIndex;
    setCurrentSectionIndex(position.sectionIndex);
    setActiveLineIndex(position.lineIndex);
    setExplicitScrubBeat(beat);
    stoppedBeatRef.current = beat;
    setTracksPlayheadBeat(beat);
    setShowSyncBack(false);
    if (audioSourceRef.current === "local" && localStemsAvailable) {
      multitrack.getEngine().seek(getYoutubeTimeForTimeline(beat, 0, song.tempo || 75, song.youtube_sync_offset_ms || 0));
    }
  }

  function stopLiveAtYoutubeStart() {
    if (!hasCurrentPlaybackAuthority()) { setIsMdLockModalOpen(true); return; }
    const trackIndex = isPlayingRef.current ? playingTrackIndexRef.current : currentTrackIndexRef.current;
    const song = isPlayingRef.current ? playingSongRef.current : activeSongRef.current;
    if (!song) return;
    const beat = getYoutubeStartBeat(song.tempo || 75, song.youtube_sync_offset_ms || 0);
    void stopPlaybackTelemetry();
    executeLocalResetSequence();
    midiScrubRef.current = null;
    setStoppedLivePosition(beat, trackIndex);
    ytPlayerRef.current?.seekTo?.(0, true);
    if (localPresenceUserRef.current?.isMD) sendSupabaseBroadcast({ action: "STOP", exactBeat: beat, trackIndex });
  }

  function updateStemMidi(slot: StemSlot, action: "vol" | "mute" | "solo", value?: number) {
    if (audioSourceRef.current !== "local") return;
    const candidates = groupStemSlots(storedStems)[slot];
    if (candidates.length !== 1) return;
    try {
      const engine = multitrack.getEngine();
      const stem = candidates[0];
      const mix = engine.getStemMixes().find((item) => item.id === stem.stemId && item.sourceVersion === stem.updatedAt);
      if (!mix) return;
      if (action === "vol") {
        if (typeof value === "number") engine.setStemMix(stem.stemId, { volume: Math.max(0, Math.min(1, value)) });
      } else if (action === "mute") multitrack.toggleStemMute(stem.stemId);
      else multitrack.toggleStemSolo(stem.stemId);
    } catch (e) { console.error("Could not apply stem MIDI control.", e); }
  }

  const stemMidiActions: Record<string, (val?: number) => void> = {};
  for (const group of STEM_MIDI_ACTION_GROUPS) {
    stemMidiActions[group.vol] = (value) => updateStemMidi(group.slot, "vol", value);
    stemMidiActions[group.mute] = () => updateStemMidi(group.slot, "mute");
    stemMidiActions[group.solo] = () => updateStemMidi(group.slot, "solo");
  }

  const stemLedStates = useMemo(() => {
    const states: Partial<Record<MixerLedActionId, boolean>> = {
      clickMute: mixerMutes.click,
      clickSolo: audioSource === "local" ? mixerMutes.guide : mixerSolos.click,
      guideMute: mixerMutes.guide,
      guideSolo: audioSource === "local" ? false : mixerSolos.guide,
      youtubeMute: mixerMutes.yt,
      youtubeSolo: mixerSolos.yt,
      youtubeSync: isYoutubeSyncEnabled,
    };
    if (audioSource !== "local") return states;
    try {
      states.guideMute = multitrack.getEngine().isMasterMuted;
    } catch {
      states.guideMute = false;
    }
    const grouped = groupStemSlots(storedStems);
    for (const group of STEM_MIDI_ACTION_GROUPS) {
      const stem = grouped[group.slot].length === 1 ? grouped[group.slot][0] : undefined;
      const mix = stem ? multitrack.mixes.find((m) => m.id === stem.stemId) : undefined;
      states[group.mute] = Boolean(mix?.muted);
      states[group.solo] = Boolean(mix?.solo);
    }
    return states;
  }, [audioSource, storedStems, multitrack, mixerMutes, mixerSolos, isYoutubeSyncEnabled]);

  const faderValues = useMemo(() => {
    let stemMasterVol = 1;
    if (audioSource === "local") {
      try {
        stemMasterVol = multitrack.getEngine().masterVolume;
      } catch {}
    }
    const values: Partial<Record<ControlActionId, number>> = {
      clickVolume: audioSource === "local" ? (localClickVolume + guideVolume) / 2 : localClickVolume,
      guideVolume: audioSource === "local" ? stemMasterVol : guideVolume,
      ...(audioSource === "youtube" ? { youtubeVolume } : {}),
    };
    if (audioSource === "local") {
      const grouped = groupStemSlots(storedStems);
      for (const group of STEM_MIDI_ACTION_GROUPS) {
        const stem = grouped[group.slot].length === 1 ? grouped[group.slot][0] : undefined;
        const mix = stem ? multitrack.mixes.find((m) => m.id === stem.stemId) : undefined;
        if (mix) values[group.vol] = mix.volume;
      }
    }
    return values;
  }, [audioSource, localClickVolume, guideVolume, youtubeVolume, storedStems, multitrack]);

  const keyboardMidiControls = useKeyboardMidiControls(supabase, {
    ...stemMidiActions as any,
    playStop: handleToggleFlowPlaybackState,
    stopAndReturn: stopLiveAtYoutubeStart,
    previousSong: () => navigateLiveTrack(-1),
    nextSong: () => navigateLiveTrack(1),
    previousSection: () => navigateLiveSection(-1),
    nextSection: () => navigateLiveSection(1),
    previousLine: () => navigateLiveLine(-1),
    nextLine: () => navigateLiveLine(1),
    viewMode: cycleLiveView,
    chordNotation: () => setShowChords(!showChords),
    chordFormat: () => setChordFormat(chordFormat === "Key" ? "Numbers" : "Key"),
    lineSpacing: () => setLineSpacing(lineSpacing === 16 ? 24 : lineSpacing === 24 ? 32 : 16),
    lyricsSize: () => setLyricsFontSize(lyricsFontSize === 14 ? 16 : lyricsFontSize === 16 ? 20 : lyricsFontSize === 20 ? 24 : 14),
    youtubeSync: () => handleSetYoutubeSync(!isYoutubeSyncEnabled),
    clickMute: () => toggleMixerMute("click", activeMixerBusChannels),
    clickSolo: () => {
      if (audioSourceRef.current === "local") {
        toggleMixerMute("guide", activeMixerBusChannels);
      } else {
        toggleMixerSolo("click", activeMixerBusChannels);
      }
    },
    guideMute: () => {
      if (audioSourceRef.current === "local") {
        try { multitrack.getEngine().toggleMasterMute(); } catch {}
      } else {
        toggleMixerMute("guide", activeMixerBusChannels);
      }
    },
    guideSolo: () => {
      if (audioSourceRef.current !== "local") {
        toggleMixerSolo("guide", activeMixerBusChannels);
      }
    },
    youtubeMute: () => toggleMixerMute("yt", activeMixerBusChannels),
    youtubeSolo: () => toggleMixerSolo("yt", activeMixerBusChannels),
    mdTakeover: handleTogglePlaybackAuthority,
    clickVolume: (value) => {
      if (typeof value === "number") {
        setLocalClickVolume(value);
        setMixerChannelMute("click", isClickVolumeMuted(value * 100), activeMixerBusChannels);
        if (audioSourceRef.current === "local") {
          setGuideVolume(value);
          setMixerChannelMute("guide", isClickVolumeMuted(value * 100), activeMixerBusChannels);
        }
      }
    },
    clickSpeed: () => setClickSpeedSelection(METRONOME_SPEEDS[(METRONOME_SPEEDS.indexOf(clickSpeed) + 1) % METRONOME_SPEEDS.length]),
    clickPattern: () => setClickPattern((current) => METRONOME_PATTERNS[(METRONOME_PATTERNS.indexOf(current) + 1) % METRONOME_PATTERNS.length]),
    clickOffset: (delta) => {
      if (typeof delta !== "number" || !isPlayingRef.current) return;
      localClickOffset.adjust(delta);
    },
    transpose: (delta) => {
      if (typeof delta !== "number" || !hasCurrentPlaybackAuthority()) return;
      const track = tracksListRef.current[currentTrackIndexRef.current];
      if (!track?.songs) return;
      const current = keyOverridesRef.current[track.id] || track.custom_key || track.songs.original_key || "C";
      const key = transposeDisplayKey(current, delta);
      const next = { ...keyOverridesRef.current, [track.id]: key };
      keyOverridesRef.current = next;
      setKeyOverrides(next);
      controlFeedback.show("Key", key);
      sendSupabaseBroadcast({ action: "KEY_CHANGE", trackIndex: currentTrackIndexRef.current, key });
    },
    resetTranspose: () => {
      if (!hasCurrentPlaybackAuthority()) return;
      const track = tracksListRef.current[currentTrackIndexRef.current];
      if (!track?.songs) return;
      const key = track.custom_key || track.songs.original_key || "C";
      const next = { ...keyOverridesRef.current, [track.id]: key };
      keyOverridesRef.current = next;
      setKeyOverrides(next);
      controlFeedback.show("Key", key);
      sendSupabaseBroadcast({ action: "KEY_CHANGE", trackIndex: currentTrackIndexRef.current, key });
    },
    timelineZoom: (delta) => { if (typeof delta === "number") setMidiZoomSteps((value) => value + delta); },
    clickSound: (delta) => { if (typeof delta === "number") {
      const sounds = ["blip", "bell", "block", "glass"] as const;
      const next = sounds[((sounds.indexOf(metronomeSoundTypeRef.current) + delta) % sounds.length + sounds.length) % sounds.length];
      metronomeSoundTypeRef.current = next;
      setMetronomeSoundType(next);
      controlFeedback.show("Click sound", next);
    } },
    jogScrub: (delta) => { if (typeof delta === "number") scrubLive(delta); },
    guideVolume: (value) => {
      if (typeof value === "number") {
        if (audioSourceRef.current === "local") {
          try { multitrack.getEngine().setMasterVolume(value); } catch {}
        } else {
          setGuideVolume(value);
        }
      }
    },
    youtubeVolume: (value) => { if (typeof value === "number") setYoutubeVolume(value); },
  }, isPlayingFlow ? midiBeatLight : null, "live", {
    isPlaying: isPlayingFlow, beat: tracksPlayheadBeat, tempo: activeSong?.tempo || 75,
    quarterBeatsPerMeasure: getTimelineMeter(activeSong?.section_timings).quarterBeatsPerMeasure,
    unitQuarterBeats: getTimelineMeter(activeSong?.section_timings).unitQuarterBeats,
    getFrequencyBands: () => {
      if (audioSourceRef.current !== "local") return null;
      try { return multitrack.getEngine().getFrequencyBands(); }
      catch { return [0, 0, 0, 0, 0, 0, 0, 0]; }
    }
  }, audioSource, stemLedStates, faderValues);

  if (loading) return <PageSkeleton message="LOADING SETLIST..." variant="live" />;
  if (loadState === "error" || loadState === "empty") return (
    <div role="alert" className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
      <p>{loadingStatus}</p>
      <button type="button" onClick={retryLoad} className="rounded-xl bg-primary px-4 py-3 text-on-primary">Try again</button>
      <button type="button" onClick={() => window.location.assign("/songs")} className="rounded-xl bg-surface-container-high px-4 py-3">Back to songs</button>
    </div>
  );

  return (
    <div className="absolute inset-0 flex flex-col bg-[#f8f9fa] overflow-hidden select-none">
      {(localMode || !isOnline) && (
        <div className="relative z-50 flex items-center justify-center gap-2 bg-zinc-900 p-2 text-white">
          {localMode && <span role="status" className="text-xs font-bold">Local playback · Live sync unavailable</span>}
          {!isOnline && <button type="button" onClick={() => openNoConnectionModal("YouTube")} className="rounded-lg bg-zinc-700 px-3 py-2 text-xs font-bold">YouTube unavailable</button>}
        </div>
      )}
      {localAudioError && <p role="alert" className="relative z-40 bg-red-900 px-3 py-2 text-sm text-white">{localAudioError}</p>}

      {/* ========================================================================= */}
      {/* ✅ HEADER: Outside the swipe canvas so it remains perfectly fixed */}
      {/* ========================================================================= */}
      {true && (
        <LiveHeader
          activeSong={activeSong} activeDisplayKey={activeDisplayKey} currentDriftMs={currentDriftMs}
          localPresenceUser={localPresenceUser} isPlayingFlow={isPlayingFlow} currentBeat={currentBeat}
          currentMeasureLength={currentMeasureLength} metronomeRefs={metronomeRefs} setIsSettingsModalOpen={setIsSettingsModalOpen}
          handleToggleFlowPlaybackState={handleToggleFlowPlaybackState} displayedOnlineUsers={displayedOnlineUsers}
          tracksList={tracksList} currentTrackIndex={currentTrackIndex} handleUserSelectTrackBadge={handleUserSelectTrackBadge}
          backdropProgressRef={backdropProgressRef} accentProgressBarRef={accentProgressBarRef}
          isSimplifiedMode={isSimplifiedMode}
          localClickVolume={localClickVolume}
          wakeUpAudioEngine={initAudioContext}
          metronomeSoundType={metronomeSoundType}
          activeSectionName={sectionsRef.current[currentSectionIndex]?.section_name || "---"}
          nextSectionName={(() => {
            if (queuedSectionIndex !== null && queuedTrackIndex !== null) {
              const queuedTrack = tracksList[queuedTrackIndex];
              const queuedSecs =
                queuedTrackIndex === currentTrackIndex
                  ? sections
                  : (queuedTrack?.custom_structure && queuedTrack.custom_structure.length > 0
                      ? queuedTrack.custom_structure
                      : queuedTrack?.songs?.default_structure || []);
              const qName = queuedSecs[queuedSectionIndex]?.section_name;
              return qName ? `⚡ ${qName}` : "QUEUED";
            }
            const nextPlayable = sections
              .slice(currentSectionIndex + 1)
              .find((s) => !s.section_name.toLowerCase().startsWith("spacer"));
            return nextPlayable?.section_name || "END";
          })()}
          handleSyncBack={() => setShowSyncBack(false)}
          showSyncBack={showSyncBack}
          scrollContainerRef={trackScrollRefs.current[currentTrackIndex]}
          setIsUserLobbyOpen={setIsUserLobbyOpen}
          unreadMessageCount={totalUnreadCount}
          setIsChaptersModalOpen={setIsChaptersModalOpen} // ✅ Add prop to trigger modal
          isRecordingTelemetry={isRecording}
          isTelemetryPaused={isPaused}
          recordingStartTime={recordingStartTime}
          recordingAccumulatedMs={recordingAccumulatedMs}
          telemetrySaveError={telemetrySaveError}
          getGlobalTime={getGlobalTime}
        />
      )}
      {localClickOffset.showFeedback && <ClickOffsetFeedback offsetMs={localClickOffset.offsetMs} />}
      {controlFeedback.feedback && <ControlFeedback feedback={controlFeedback.feedback} />}
      {keyboardMidiControls.lightShowFeedback && <ControlFeedback feedback={keyboardMidiControls.lightShowFeedback} />}
      {keyboardMidiControls.isEqModeActive && <EqualizerStatus
        presetName={keyboardMidiControls.presetName} error={keyboardMidiControls.midiError ?? (keyboardMidiControls.outputNames.length === 0 ? "No MIDI output detected." : null)}
        onShuffle={keyboardMidiControls.shuffle} onClose={keyboardMidiControls.toggleEqMode}
      />}

      {playbackClockNotice && (
        <div role="status" className="fixed top-20 left-1/2 z-[500000] -translate-x-1/2 rounded-xl bg-amber-100 px-4 py-2 text-center text-sm font-bold text-amber-900 shadow-lg">
          {playbackClockNotice}
        </div>
      )}

      {/* ========================================================================= */}
      {/* ✅ DYNAMIC VIEW ROUTER: Sheet, Stack, Tracks, Lyrics                      */}
      {/* ========================================================================= */}
      {isLyricsMode ? (
        <LyricsView
          songAst={memoizedSongAstTree}
          sectionTimings={activeSong?.section_timings}
          currentSectionIndex={currentSectionIndex}
          activeLineIndex={activeLineIndex}
          lyricsFontSize={lyricsFontSize}
          onChangeLyricsFontSize={setLyricsFontSize}
          onSelectLine={(targetSectionIndex, targetLineIndex, targetRepeatIndex = 0) => {
            if (!hasCurrentPlaybackAuthority()) {
              setIsMdLockModalOpen(true);
              return;
            }
            const targetTrackIndex = isPlayingRef.current
              ? playingTrackIndexRef.current
              : currentTrackIndexRef.current;
            const targetSong = isPlayingRef.current
              ? playingSongRef.current
              : activeSongRef.current;
            const targetSections = isPlayingRef.current
              ? playingSectionsRef.current
              : sectionsRef.current;
            const targetAstTree = isPlayingRef.current
              ? memoizedSetlistAst[targetTrackIndex]?.ast ?? []
              : astTreeRef.current;
            if (!targetSong || !targetSections[targetSectionIndex]) return;

            const sectionName = targetSections[targetSectionIndex].section_name;
            const sectionStartBeat = beatMapRef.current.sectionStartBeats[targetSectionIndex] || 0;
            const nextSectionStartBeat =
              beatMapRef.current.sectionStartBeats[targetSectionIndex + 1] ?? beatMapRef.current.totalBeats;
            const beatInSection = getTimelineLineStartBeat(
              targetSong.section_timings,
              sectionName,
              targetAstTree[targetSectionIndex]?.lines.length ?? 1,
              targetLineIndex
            );
            const rawTargetBeat = sectionStartBeat + beatInSection;
            const targetAbsoluteBeat =
              typeof nextSectionStartBeat === "number" && nextSectionStartBeat > sectionStartBeat
                ? Math.min(rawTargetBeat, Math.max(sectionStartBeat, nextSectionStartBeat - 0.001))
                : rawTargetBeat;            const beatDurationMs = 60000 / (targetSong.tempo || 75);
            const jumpTime = getGlobalTime() - (targetAbsoluteBeat - sectionStartBeat) * beatDurationMs;

            setExplicitScrubBeat(targetAbsoluteBeat);
            if (!isPlayingRef.current) {
              setStoppedLivePosition(targetAbsoluteBeat);
              if (localPresenceUserRef.current?.isMD) {
                sendSupabaseBroadcast({ action: "STOP", exactBeat: targetAbsoluteBeat, trackIndex: targetTrackIndex });
              }
            } else {
              executeJumpNow(targetTrackIndex, targetSectionIndex, jumpTime, false, "explicit-jump", targetAbsoluteBeat);
            }
            activeLineIndexRef.current = targetLineIndex;
            setActiveLineIndex(targetLineIndex);
            if (isPlayingRef.current) {
              sendSupabaseBroadcast({
                action: "JUMP",
                trackIndex: targetTrackIndex,
                sectionIndex: targetSectionIndex,
                mdSectionStartTime: jumpTime,                exactBeat: targetAbsoluteBeat
              });
            }
          }}
        />
      ) : isSimplifiedMode ? (
        <div className="flex-1 w-full h-full relative overflow-hidden bg-surface">
          <SimplifiedStackView
            setlistAst={memoizedSetlistAst.map((item, index) => index === currentTrackIndex ? { ...item, ast: memoizedSongAstTree, displayKey: activeDisplayKey } : item)}
            memoizedSongAstTree={memoizedSongAstTree}
            currentSectionIndex={currentSectionIndex}
            queuedSectionIndex={queuedSectionIndex}
            queuedTrackIndex={queuedTrackIndex}
            currentTrackIndex={currentTrackIndex}
            activeLineIndex={activeLineIndex}
            chordFormat={chordFormat}
            activeDisplayKey={activeDisplayKey}
            getSectionDurationString={getSectionDurationString}
            simplifiedProgressBarRef={simplifiedProgressBarRef}
            upcomingTrackItem={tracksList[currentTrackIndex + 1] || null}
            handleSectionInteractiveSelection={handleSectionInteractiveSelection}
            handleUserSelectTrackBadge={handleUserSelectTrackBadge}
            showChords={showChords} lyricsFontSize={lyricsFontSize} onChangeLyricsFontSize={setLyricsFontSize} lineSpacing={lineSpacing}
            isPlayingFlow={isPlayingFlow}
          />
        </div>
      ) : isTracksMode ? (
        <div className="flex-1 flex flex-col w-full h-full relative overflow-hidden bg-[#09090b]">
          <TracksView
            isStemsLoading={isStemsLoading}
             midiZoomSteps={midiZoomSteps}
             activeSong={activeSong} // ✅ SURGICAL FIX: Feed the raw song data so it can parse line timings
             sections={sections}
             songAst={memoizedSongAstTree}
             sectionStarts={beatMapRef.current.sectionStartBeats}
             sectionDurations={sections.map((_, i) => Math.max(0, (beatMapRef.current.sectionStartBeats[i + 1] ?? beatMapRef.current.totalBeats) - (beatMapRef.current.sectionStartBeats[i] ?? 0)))}
             totalBeats={beatMapRef.current.totalBeats}
             quarterBeatsPerMeasure={getTimelineMeter(activeSong?.section_timings).quarterBeatsPerMeasure}
             activeSectionIndex={currentSectionIndex}
             queuedSectionIndex={queuedTrackIndex === currentTrackIndex ? queuedSectionIndex : null}
             activeLineIndex={activeLineIndex}
             playheadBeat={isPlayingFlow ? tracksPlayheadBeat : (explicitScrubBeat !== null ? explicitScrubBeat : (beatMapRef.current.sectionStartBeats[currentSectionIndex] ?? 0))}
             isPlaying={isPlayingFlow}
             tempo={activeSong?.tempo ?? 75}
             showChords={showChords}
             lyricsFontSize={lyricsFontSize}
             lineSpacing={lineSpacing}
             chordFormat={chordFormat}
             activeDisplayKey={activeDisplayKey}
             // ✅ SURGICAL FIX: Feed MD capabilities to TracksView so the timeline can be clicked!
             handleSectionInteractiveSelection={handleSectionInteractiveSelection}
             isMD={localPresenceUser?.isMD}
             audioSource={audioSource}
             storedStems={storedStems}
             stemMixes={multitrack.mixes}
             stemWaveforms={multitrack.waveforms}
             onToggleStemMute={multitrack.toggleStemMute}
             onToggleStemSolo={multitrack.toggleStemSolo}
             onSetStemVolume={multitrack.setStemVolume}
             onChangeLyricsFontSize={setLyricsFontSize}
             canSwipePrevTrack={currentTrackIndex > 0}
             canSwipeNextTrack={currentTrackIndex < tracksList.length - 1}
             onSwipeTrack={(direction) => {
               const nextIdx = currentTrackIndex + direction;
               if (nextIdx >= 0 && nextIdx < tracksList.length) {
                 handleUserSelectTrackBadge(nextIdx);
               }
             }}
          />
        </div>
      ) : (
        <SetlistSheetCarousel
          setlistAst={memoizedSetlistAst}
          tracksList={tracksList}
          memoizedSongAstTree={memoizedSongAstTree}
          isPlayingFlow={isPlayingFlow}
          playingTrackIndex={playingTrackIndex}
          currentTrackIndex={currentTrackIndex}
          currentSectionIndex={currentSectionIndex}
          queuedTrackIndex={queuedTrackIndex}
          queuedSectionIndex={queuedSectionIndex}
          activeLineIndex={activeLineIndex}
          activeDisplayKey={activeDisplayKey}
          showChords={showChords}
          lyricsFontSize={lyricsFontSize}
          onChangeLyricsFontSize={setLyricsFontSize}
          lineSpacing={lineSpacing}
          chordFormat={chordFormat}
          getSectionDurationString={getSectionDurationString}
          handleSectionInteractiveSelection={handleSectionInteractiveSelection}
          handleUserSelectTrackBadge={handleUserSelectTrackBadge}
          trackScrollRefs={trackScrollRefs}
          trackSectionRefs={trackSectionRefs}
          isAutoScrollingRef={isAutoScrollingRef}
          setShowSyncBack={setShowSyncBack}
        />
      )}

      {/* ========================================================================= */}
      {/* ✅ OVERLAYS & MODALS: Locked rigidly to the viewport */}
      {/* ========================================================================= */}
      <SettingsModal
        loadedStems={storedStems}
        audioSource={audioSource} onAudioSourceChange={selectAudioSource} isOnline={!localMode} openNoConnectionModal={openNoConnectionModal}
        multitrack={multitrack}
        songId={(isPlayingRef.current ? playingSongRef.current : activeSongRef.current)?.id}
        songTitle={(isPlayingRef.current ? playingSongRef.current : activeSongRef.current)?.title}
        userId={stemUserId}
        onStemsChanged={(updatedStems) => {
          const editedSongId = (isPlayingRef.current ? playingSongRef.current : activeSongRef.current)?.id;
          if (editedSongId) {
            preloadedSongStemsRef.current.delete(editedSongId);
            if (preloadedActiveSongIdRef.current === editedSongId) {
              preloadedActiveSongIdRef.current = null;
            }
          }
          setStoredStems(updatedStems);
          setStemCacheGeneration((gen) => gen + 1);
        }}
        onNoStemsFallbackToYoutube={() => { if (!localMode) changeAudioSource("youtube"); }}
        isStemsLoading={isStemsLoading}
        midiBindings={keyboardMidiControls.preferences.mappings} learningActionId={keyboardMidiControls.learningAction}
        onStartMidiLearn={keyboardMidiControls.learnMidiAction} onClearMidiBinding={keyboardMidiControls.clearMidiMapping}
        onApplySmcStemPreset={keyboardMidiControls.applySmcStemPreset} midiError={keyboardMidiControls.midiError}
        isSettingsModalOpen={isSettingsModalOpen} setIsSettingsModalOpen={setIsSettingsModalOpen} localPresenceUser={localPresenceUser} onlineUsers={onlineUsers} handleToggleMusicDirectorMode={handleTogglePlaybackAuthority}
        showChords={showChords} setShowChords={setShowChords} chordFormat={chordFormat} setChordFormat={setChordFormat} isSimplifiedMode={isSimplifiedMode} setIsSimplifiedMode={setIsSimplifiedMode} isTracksMode={isTracksMode} setIsTracksMode={setIsTracksMode}
        isLyricsMode={isLyricsMode} setIsLyricsMode={setIsLyricsMode}
        metronomeSoundType={metronomeSoundType}
        setMetronomeSoundType={setMetronomeSoundType}
        lineSpacing={lineSpacing} setLineSpacing={setLineSpacing} lyricsFontSize={lyricsFontSize} setLyricsFontSize={setLyricsFontSize}
        isMetronomeSoundEnabled={isMetronomeSoundEnabled} setIsMetronomeSoundEnabled={setIsMetronomeSoundEnabled} isDoubleMetronomeEnabled={isDoubleMetronomeEnabled} setIsDoubleMetronomeEnabled={setIsDoubleMetronomeEnabled}
        localClickVolume={localClickVolume} setLocalClickVolume={setLocalClickVolume}
        guideVolume={guideVolume} setGuideVolume={setGuideVolume}
        mixerMutes={mixerMutes} setMixerMutes={setMixerMutes}
        mixerSolos={mixerSolos} setMixerSolos={setMixerSolos}
        onToggleMixerMute={(channel) => toggleMixerMute(channel, activeMixerBusChannels)}
        onToggleMixerSolo={(channel) => toggleMixerSolo(channel, activeMixerBusChannels)}
        audioLatencyOffsetMs={audioLatencyOffsetMs} setAudioLatencyOffsetMs={setAudioLatencyOffsetMs}
        isTestingSync={isTestingSync} setIsTestingSync={setIsTestingSync} testVisualBeat={testVisualBeat} activeSong={activeSong}
        isYoutubeSyncEnabled={localPresenceUser?.isMD === true && isYoutubeSyncEnabled}
        setIsYoutubeSyncEnabled={handleSetYoutubeSync}
        youtubeVolume={youtubeVolume} setYoutubeVolume={setYoutubeVolume}
        isClickGuideHardPannedRight={isClickGuideHardPannedRight}
        setIsClickGuideHardPannedRight={setIsClickGuideHardPannedRight}
        canEditSong={canEditSong}
        isRecording={isRecording} setIsRecordModalOpen={setIsRecordModalOpen}
        recordingStartTime={recordingStartTime}
        isPaused={isPaused} recordingAccumulatedMs={recordingAccumulatedMs}
        getGlobalTime={getGlobalTime}
        isPlayingFlow={isPlayingFlow} router={router} handleOpenTransposerModal={() => setIsTransposerOpen(true)} setIsStructureModalOpen={setIsStructureModalOpen}
        midiSetup={{
          preferences: keyboardMidiControls.preferences,
          profileDocument: keyboardMidiControls.profileDocument,
          activeProfileId: keyboardMidiControls.activeProfileId,
          devices: keyboardMidiControls.devices,
          outputNames: keyboardMidiControls.outputNames,
          lastMidiMessage: keyboardMidiControls.lastMidiMessage,
          beatNoteCount: keyboardMidiControls.beatNoteCount,
          setBeatNoteCount: keyboardMidiControls.setBeatNoteCount,
          isLoading: keyboardMidiControls.isLoading,
          isSaving: keyboardMidiControls.isSaving,
          isMidiSupported: keyboardMidiControls.isMidiSupported,
          preferenceError: keyboardMidiControls.preferenceError,
          midiError: keyboardMidiControls.midiError,
          learningAction: keyboardMidiControls.learningAction,
          onScan: () => { void keyboardMidiControls.scanMidiDevices(); },
          onPairDevice: keyboardMidiControls.pairDevice,
          onLearn: keyboardMidiControls.learnMidiAction,
          onClearMapping: keyboardMidiControls.clearMidiMapping,
          onClearAll: keyboardMidiControls.clearAllMidiMappings,
          onCancelLearn: keyboardMidiControls.cancelMidiLearn,
          onSelectProfile: keyboardMidiControls.selectMidiProfile,
          onCreateProfile: keyboardMidiControls.createMidiProfile,
          onRenameProfile: keyboardMidiControls.renameMidiProfile,
          onDeleteProfile: keyboardMidiControls.deleteMidiProfile,
          setSetupOpen: keyboardMidiControls.setSetupOpen,
        }}
      />

      <StructureEditorModal
        isStructureModalOpen={isStructureModalOpen} setIsStructureModalOpen={setIsStructureModalOpen} isSavingStructure={isSavingStructure} sections={sections}
        originalStructure={tracksList[currentTrackIndex]?.original_structure || []}
        onReset={() => { void persistStructure([...(tracksList[currentTrackIndex]?.original_structure || [])]); }}
        draggedSectionIndex={draggedSectionIndex} setDraggedSectionIndex={setDraggedSectionIndex} dragOverIndex={dragOverIndex} setDragOverIndex={setDragOverIndex}
        handleModalSectionDrop={(idx) => {
          if (isSavingStructure || draggedSectionIndex === null || draggedSectionIndex === idx || !activeSong) return;
          const workingBlocks = [...sections];
          workingBlocks.splice(idx, 0, workingBlocks.splice(draggedSectionIndex, 1)[0]);
          setDragOverIndex(null);
          setDraggedSectionIndex(null);
          void persistStructure(workingBlocks);
        }}
        handleModalSectionRemoveItem={(idx) => {
          if (isSavingStructure || !activeSong || sections.length <= 1) return;
          void persistStructure(sections.filter((_, i) => i !== idx));
        }}
        setIsAddBlockModalOpen={setIsAddBlockModalOpen}
        saveError={structureSaveError}
      />

      <AddBlockModal
        isAddBlockModalOpen={isAddBlockModalOpen}
        setIsAddBlockModalOpen={setIsAddBlockModalOpen}
        availableSectionNames={availableSongSections}
        handleModalAppendNewSectionItem={async (name) => {
          if (!isOnline) { openNoConnectionModal("Saving a setlist arrangement"); return; }
          if (!activeSong || isSavingStructure) return;
          let sectionContent = sections.find((section) => section.section_name === name)?.content;
          if (!sectionContent?.trim()) {
            const { data, error } = await supabase
              .from("song_sections")
              .select("content")
              .eq("song_id", activeSong.id)
              .eq("section_name", name)
              .maybeSingle();
            if (error) {
              setStructureSaveError("Could not load the selected section. Please try again.");
              return;
            }
            sectionContent = data?.content || undefined;
          }
          const workingBlocks = [...sections, { id: `local-${Date.now()}`, section_name: name, content: sectionContent || " " }];
          await persistStructure(workingBlocks);
        }}
      />

      <TransposerModal
        isTransposerOpen={isTransposerOpen} setIsTransposerOpen={setIsTransposerOpen} activeSong={activeSong}
        modalRoot={modalRoot} setModalRoot={setModalRoot} modalAccidental={modalAccidental as ""|"#"|"b"} setModalAccidental={setModalAccidental}
        handleCommitTranspositionSave={async (e) => {
          e.preventDefault();
          if (!activeSong) return;

          const formatted = `${modalRoot}${modalAccidental}${activeSong.original_key.endsWith("m") ? "m" : ""}`;

          const track = tracksListRef.current[currentTrackIndexRef.current];
          if (track) {
            const next = { ...keyOverridesRef.current };
            if (hasCurrentPlaybackAuthority()) {
              next[track.id] = formatted;
              sendSupabaseBroadcast({ action: "KEY_CHANGE", trackIndex: currentTrackIndexRef.current, key: formatted });
            } else {
              delete next[track.id];
            }
            keyOverridesRef.current = next;
            setKeyOverrides(next);
          }
          // 1. Instantly update the local React State
          setActiveDisplayKey(formatted);
          setIsTransposerOpen(false);
          setTracksList(prev => prev.map((t, idx) => idx === currentTrackIndex ? { ...t, custom_key: formatted } : t));
          handleResetFlowTrigger();

          if (!isOnline) return;
          // 2. ✅ SURGICAL FIX: Find the junction row using match()
          // activeSong.id is the UUID from the `songs` table.
          if (activeSong.id && setlistId) {

            // Note: If a user adds the exact same song twice to the same setlist block,
            // this will transpose BOTH of them. This is usually the desired behavior.
            const { error } = await supabase
              .from("setlist_songs")
              .update({ custom_key: formatted })
              .match({
                setlist_id: setlistId,
                song_id: activeSong.id
              });

            if (error) {
              console.error("Failed to save transposition:", error.message);
              alert("Could not save the key change permanently to the database.");
            }
          }
        }}
      />

      <RecordRehearsalModal
        isRecordModalOpen={isRecordModalOpen} setIsRecordModalOpen={setIsRecordModalOpen} isMD={localPresenceUser?.isMD} isRecording={isRecording}
        isPaused={isPaused} recordingStartTime={recordingStartTime} recordingAccumulatedMs={recordingAccumulatedMs} history={rehearsalHistory}
        saveError={telemetrySaveError}
        getGlobalTime={getGlobalTime}
        onStartRecording={async () => {
          if (!isOnline) { openNoConnectionModal("Recording rehearsal history"); return; }
          if (!localPresenceUser?.isMD) return;
          const now = getGlobalTime(); setIsRecording(true); setIsPaused(false); setRecordingStartTime(now);
          isRecordingRef.current = true;
          isPausedRef.current = false;
          const isFreshStart = !isPaused && recordingAccumulatedMs === 0;
          const updatedHistory = updateRehearsalHistory([
            {
              timestamp: now,
              title: isFreshStart ? "🎙️ New Recording Session" : "▶️ Session Resumed",
              label: isFreshStart ? "Session Initiated" : "Timer continued",
            },
            ...rehearsalHistoryRef.current,
          ]);
          await persistTelemetryUpdate({
            is_recording: true,
            is_paused: false,
            recording_start_time: now,
            rehearsal_history: updatedHistory,
            ...(isFreshStart ? { recording_accumulated_ms: 0 } : {}),
          });
        }}
        onPauseRecording={async () => {
          if (!isOnline) { openNoConnectionModal("Recording rehearsal history"); return; }
          if (!localPresenceUser?.isMD || !recordingStartTime) return;
          const now = getGlobalTime(); const newAccumulated = recordingAccumulatedMs + (now - recordingStartTime);
          setIsPaused(true); setRecordingAccumulatedMs(newAccumulated);
          isPausedRef.current = true;
          const updatedHistory = updateRehearsalHistory([
            { timestamp: now, title: "⏸️ Session Paused", label: "Timer halted" },
            ...rehearsalHistoryRef.current,
          ]);
          await persistTelemetryUpdate({
            is_paused: true,
            recording_accumulated_ms: newAccumulated,
            rehearsal_history: updatedHistory,
          });
        }}
        onStopRecording={async () => {
          if (!isOnline) { openNoConnectionModal("Recording rehearsal history"); return; }
          if (!localPresenceUser?.isMD) return;
          const now = getGlobalTime(); setIsRecording(false); setIsPaused(false); setRecordingStartTime(null); setRecordingAccumulatedMs(0);
          isRecordingRef.current = false;
          isPausedRef.current = false;
          if (playbackTelemetrySessionRef.current) {
            playbackTelemetrySessionRef.current.ownsRecording = false;
          }
          const updatedHistory = updateRehearsalHistory([
            { timestamp: now, title: "⏹️ Session Ended", label: "Recording finalized" },
            ...rehearsalHistoryRef.current,
          ]);
          await persistTelemetryUpdate({
            is_recording: false,
            is_paused: false,
            recording_start_time: null,
            recording_accumulated_ms: 0,
            rehearsal_history: updatedHistory,
          });
        }}
      />

      <MdLockModal
        isMdLockModalOpen={isMdLockModalOpen} setIsMdLockModalOpen={setIsMdLockModalOpen}
        activeMDConnection={onlineUsers.find(u => u.isMD && u.id !== localPresenceUser?.id)}
        handleToggleMusicDirectorMode={handleTogglePlaybackAuthority}
        handleRequestMusicDirector={handleRequestMusicDirector} // ✅ Pass the request func
      />

      {/* ✅ SURGICAL ADDITION: MD Transfer Prompt for the current MD */}
      {mdRequest && (
         <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[400000] flex items-center justify-center p-4 animate-in fade-in">
           <div className="bg-white rounded-[1rem] p-6 max-w-sm w-full text-center space-y-4 shadow-2xl animate-in zoom-in-95">
              <div className="w-16 h-16 bg-blue-50 text-blue-500 rounded-full flex items-center justify-center mx-auto mt-2 mb-2 shadow-inner">
                <span className="material-symbols-outlined text-[32px]">swap_horiz</span>
              </div>
              <h3 className="text-xl font-black text-zinc-900 tracking-tight">MD Transfer Request</h3>
              <p className="text-sm font-bold text-zinc-500"><strong>{mdRequest.name}</strong> wants to take over as Music Director.</p>
              <div className="flex gap-3 pt-4">
                 <button onClick={() => { sendSupabaseBroadcast({ action: "MD_REQUEST_REJECTED", requesterId: mdRequest.id }); setMdRequest(null); }} className="flex-1 py-3.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-600 font-black text-xs uppercase tracking-widest transition-colors cursor-pointer">Decline</button>
                 <button onClick={() => handleAcceptMdRequest(mdRequest.id)} className="flex-1 py-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs uppercase tracking-widest shadow-md transition-colors cursor-pointer">Transfer</button>
              </div>
           </div>
         </div>
      )}

      {/* ✅ SURGICAL FIX: Persistent Ping Alert Modal (Blue Signature Theme) */}
      {pingAlert && (
        <div className="fixed inset-0 bg-zinc-950/80 backdrop-blur-sm z-[400000] flex items-center justify-center p-4 animate-in fade-in duration-100 select-none">
          <div className="bg-white rounded-[1rem] p-6 md:p-8 max-w-sm w-full text-center space-y-5 shadow-2xl animate-in zoom-in-95 duration-100 relative border-t-4 border-blue-600">
            <div className="w-14 h-14 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center mx-auto mt-1 mb-2 shadow-inner border border-blue-100">
              <span className="material-symbols-outlined text-[28px] animate-bounce">notifications_active</span>
            </div>

            <div className="space-y-1">
              <h3 className="text-[18px] font-black text-zinc-900 tracking-tight">Team Alert</h3>
              <p className="text-xs font-bold text-zinc-500">
                <strong>{pingAlert.senderName}</strong> pinged {pingAlert.isWhisper ? "you privately" : "the team"}.
              </p>
            </div>

            {/* ✅ SURGICAL FIX: Prominent Message Display Block (Solid Blue) */}
            <div className="bg-blue-600 border border-blue-500 rounded-2xl p-4 shadow-sm text-left">
              <p className="text-[14px] font-bold text-white leading-snug break-words">
                {pingAlert.text}
              </p>
            </div>

            <div className="pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => setPingAlert(null)}
                className="w-full py-3.5 bg-zinc-950 hover:bg-zinc-800 text-white font-black text-xs uppercase tracking-widest rounded-xl text-center shadow-md cursor-pointer transition-colors"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ✅ SURGICAL ADDITION: In-Video Chapters Modal for the Live Page */}
      {isChaptersModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[300000] flex items-end md:items-center justify-center md:p-4 animate-in fade-in duration-150">
          <div className="bg-surface-container rounded-t-3xl md:rounded-[2rem] shadow-2xl border-t border-x md:border border-outline-variant/30 w-full max-w-md flex flex-col max-h-[85vh] animate-in slide-in-from-bottom-full md:zoom-in-95 duration-300">

            <div className="flex items-center justify-between p-5 border-b border-outline-variant/20 shrink-0">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[20px] text-on-surface-variant">format_list_bulleted</span>
                <h3 className="font-black text-[16px] text-on-surface">Song Chapters</h3>
              </div>
              <button
                onClick={() => setIsChaptersModalOpen(false)}
                className="w-8 h-8 rounded-full bg-surface-container-high hover:bg-surface-bright text-on-surface-variant flex items-center justify-center transition-colors border border-outline-variant/30"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar p-3 flex flex-col gap-1.5 pb-safe">
              {songSegments.length === 0 ? (
                <div className="p-8 text-center text-outline font-body-compact italic">No chapters available for this arrangement.</div>
              ) : (
                songSegments.map((seg, idx) => {
                  const isPreRoll = seg.sectionIndex < 0;
                  const isInPreRoll = currentSectionIndex === 0 && (isPlayingFlow ? tracksPlayheadBeat < 0 : (explicitScrubBeat ?? 0) < 0);
                  const isActive = isPreRoll ? isInPreRoll : (currentSectionIndex === seg.sectionIndex && !isInPreRoll);
                  const isQueued = !isPreRoll && queuedSectionIndex === seg.sectionIndex; // ✅ Track Queue State
                  const isMD = localPresenceUser?.isMD;

                  return (
                    <div
                      key={`chap-${idx}`}
                      className={`group flex items-center justify-between p-3 rounded-xl transition-colors border ${isActive ? 'bg-primary/10 border-primary/30' : isQueued ? 'bg-purple-500/10 border-purple-500/30' : 'bg-surface-container border-transparent hover:bg-surface-container-high'}`}
                    >
                      <div className="flex flex-col min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                           <span className={`font-bold text-[14px] truncate ${isActive ? 'text-primary' : isQueued ? 'text-purple-400' : 'text-on-surface'}`}>{seg.label}</span>
                           {isQueued && <span className="text-[8px] font-black bg-[#9333ea] text-white uppercase tracking-widest px-1.5 py-0.5 rounded shadow-sm border border-[#7e22ce]">⚡ QUEUED</span>}
                        </div>
                        <span className="font-mono text-[11px] text-on-surface-variant tracking-widest mt-0.5">{formatTime(seg.start)}</span>
                      </div>

                      {isMD && !isActive ? (
                        <div className="flex items-center gap-2 shrink-0">
                          {/* ✅ SURGICAL ADDITION: Explicit Queue Button */}
                          {!isPreRoll && !isQueued && (
                            <button
                              onClick={(e) => {
                                  e.stopPropagation(); // ✅ Prevents modal closure
                                  setQueuedTrackIndex(currentTrackIndex);
                                  setQueuedSectionIndex(seg.sectionIndex);
                                  pendingQuantizedJumpRef.current = null;
                                  sendSupabaseBroadcast({ action: "QUEUE", trackIndex: currentTrackIndex, sectionIndex: seg.sectionIndex });
                              }}
                              className="w-8 h-8 rounded-full flex items-center justify-center bg-surface-container-highest text-on-surface-variant hover:text-white hover:bg-[#9333ea] transition-colors border border-outline-variant/30"
                              title="Queue Next"
                            >
                              <span className="material-symbols-outlined text-[16px]">queue_music</span>
                            </button>
                          )}

                          {/* ✅ SURGICAL ADDITION: Explicit Play Now Button */}
                          <button
                            onClick={(e) => {
                                e.stopPropagation(); // ✅ Prevents modal closure
                                jumpReasonRef.current = isPlayingFlow ? "Queued" : "Quick Play";
                                if (isPreRoll) {
                                  const preRollBeat = getYoutubeStartBeat(
                                    activeSongRef.current?.tempo || 75,
                                    activeSongRef.current?.youtube_sync_offset_ms || 0
                                  );
                                  if (!isPlayingFlow) {
                                    setExplicitScrubBeat(null);
                                    currentSectionIndexRef.current = 0;
                                    setCurrentSectionIndex(0);
                                    executeStartSequence(audioSourceRef.current === "youtube" && !localMode && localPresenceUserRef.current?.isMD === true && isYoutubeSyncEnabled && !!youtubeVideoId);
                                  } else {
                                    handleSectionInteractiveSelection(0, currentTrackIndex, preRollBeat);
                                  }
                                  return;
                                }
                                if (!isPlayingFlow) {
                                  // ✅ SURGICAL FIX: "Play Now" while stopped actually STARTS the playback from this chapter!
                                  currentSectionIndexRef.current = seg.sectionIndex;
                                  setCurrentSectionIndex(seg.sectionIndex);
                                  executeStartSequence(audioSourceRef.current === "youtube" && !localMode && localPresenceUserRef.current?.isMD === true && isYoutubeSyncEnabled && !!youtubeVideoId);
                                } else {
                                  let jumpTime = getGlobalTime() + 150;
                                  if (mdSectionStartTimeRef.current && activeSongRef.current && isPlayingRef.current) {
                                    const measureDurationMs = (60 / (activeSongRef.current.tempo || 75)) * 4000;
                                    jumpTime = getGlobalTime() + (measureDurationMs - ((getGlobalTime() - mdSectionStartTimeRef.current) % measureDurationMs));
                                    pendingQuantizedJumpRef.current = { trackIndex: currentTrackIndex, sectionIndex: seg.sectionIndex, jumpTime };
                                    setQueuedTrackIndex(currentTrackIndex); setQueuedSectionIndex(seg.sectionIndex);
                                  } else {
                                    executeJumpNow(currentTrackIndex, seg.sectionIndex, jumpTime, false, "explicit-jump");
                                  }
                                  sendSupabaseBroadcast({ action: "JUMP", trackIndex: currentTrackIndex, sectionIndex: seg.sectionIndex, mdSectionStartTime: jumpTime });
                                }
                            }}
                            className="w-8 h-8 rounded-full flex items-center justify-center bg-primary-container text-primary hover:text-white hover:bg-primary transition-colors border border-primary/20"
                            title="Play Now"
                          >
                            <span className="material-symbols-outlined text-[16px]">play_arrow</span>
                          </button>
                        </div>
                      ) : (
                         isActive && <span className="material-symbols-outlined text-[16px] text-primary mr-2 animate-pulse">equalizer</span>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      <UserLobby
        isOpen={isUserLobbyOpen}
        onClose={() => setIsUserLobbyOpen(false)}
        onlineUsers={onlineUsers}
        localPresenceUser={localPresenceUser}
        lobbyMessages={lobbyMessages}
        sendChatMessage={sendChatMessage}
        sendPingMessage={sendPingMessage}
        sendReadReceipt={sendReadReceipt} // ✅ Pass read receipt trigger
        pingCooldown={pingCooldown}
        lastReadTimes={lastReadTimes}
        setLastReadTimes={setLastReadTimes}
        teamId={setlistTeamId || userTeamId}
        setlistId={setlistId}
        setlistName={setlistName}
        eventName={setlistEventName}
        trackTitles={setlistTrackTitles}
      />

      <div className="fixed bottom-0 right-0 w-[200px] h-[200px] opacity-[0.001] pointer-events-none -z-50 overflow-hidden"><div id="yt-live-player-container"></div></div>

    </div>
  );
}
