"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "../../../../utils/supabase/client";
import { useEngine } from "../../../context/EngineContext";
import { useOnlineStatus } from "../../../context/NetworkContext";
import PageSkeleton from "../../../../components/PageSkeleton";

import {
  ArrangementSection,
  CompiledBeatMap,
  CompiledSectionToken,
  SetlistTrackItem,
  SongRecord,
} from "../../../setlists/[id]/live/types/setlist";
import {
  CHROMATIC_SCALE,
  normalizeKeyNote,
  transposeBracketContent,
  transposeDisplayKey,
} from "../../../setlists/[id]/live/utils/music-math";
import { normalizeSectionNameToAudioFile } from "../../../setlists/[id]/live/utils/setlist-helpers";
import { loadSongSectionsBySongId } from "../../../setlists/[id]/live/utils/load-song-sections";
import {
  compileTimelineBeatMap,
  getTimelineCalloutEvents,
  getTimelineLineStartBeat,
  getTimelineMeter,
  getYoutubeStartBeat,
  getYoutubeTimeForTimeline,
} from "../../../setlists/[id]/live/utils/timeline";

import { useWakeLock } from "../../../setlists/[id]/live/hooks/useWakeLock";
import { useWebAudioEngine } from "../../../setlists/[id]/live/hooks/useWebAudioEngine";
import { useLocalPreferences } from "../../../setlists/[id]/live/hooks/useLocalPreferences";
import {
  extractYoutubeVideoId,
  useYouTubeSync,
} from "../../../setlists/[id]/live/hooks/useYouTubeSync";
import {
  saveAudioSourcePreference,
  getSavedAudioSource,
  shouldUseLocalStems,
  type AudioSourceMode,
} from "../../../../lib/audio-source-preference";
import { beginStemLoad, decodeStemsWithProgress, endStemLoad } from "../../../../lib/stem-load-progress";
import { useMultitrackEngine } from "../../../../hooks/useMultitrackEngine";
import type { DecodedStem } from "../../../../lib/multitrack-engine";
import {
  resolveSongAudioStems,
  type StoredAudioStem,
} from "../../../../lib/offline-audio";
import {
  getMetronomeStep,
  isClickVolumeMuted,
  METRONOME_PATTERNS,
  METRONOME_SPEEDS,
  type MetronomePattern,
  type MetronomeSpeed,
} from "../../../../lib/metronome";
import { useHardwareClock } from "../../../setlists/[id]/live/hooks/useHardwareClock";
import {
  useKeyboardMidiControls,
  type ControlActionId,
  type MixerLedActionId,
} from "../../../setlists/[id]/live/hooks/useKeyboardMidiControls";
import { useLocalClickOffset } from "../../../setlists/[id]/live/hooks/useLocalClickOffset";
import { useControlFeedback } from "../../../setlists/[id]/live/hooks/useControlFeedback";

import { LiveHeader } from "../../../setlists/[id]/live/components/LiveHeader";
import { EqualizerStatus } from "../../../setlists/[id]/live/components/EqualizerStatus";
import { ClickOffsetFeedback } from "../../../setlists/[id]/live/components/ClickOffsetFeedback";
import { ControlFeedback } from "../../../setlists/[id]/live/components/ControlFeedback";
import { SimplifiedStackView } from "../../../setlists/[id]/live/components/SimplifiedStackView";
import { SetlistSheetCarousel } from "../../../setlists/[id]/live/components/SetlistSheetCarousel";
import { TracksView } from "../../../setlists/[id]/live/components/TracksView";
import { LyricsView } from "../../../setlists/[id]/live/components/LyricsView";
import { SettingsModal } from "../../../setlists/[id]/live/components/SettingsModal";
import { StructureEditorModal } from "../../../setlists/[id]/live/components/StructureEditorModal";
import { AddBlockModal } from "../../../setlists/[id]/live/components/AddBlockModal";
import { TransposerModal } from "../../../setlists/[id]/live/components/TransposerModal";
import { useRouteId } from "../../../../lib/use-route-id";
import { toAppPath } from "../../../../lib/app-url";
import { useNativePlaybackGuard } from "../../../../lib/native-playback";

interface SongSegment {
  label: string;
  start: number;
  end: number;
  duration: number;
  color: string;
  sectionIndex: number;
}

function getSectionColor(label: string) {
  const l = label.toLowerCase();
  if (l.includes("chorus")) return "bg-orange-500";
  if (l.includes("verse")) return "bg-sky-500";
  if (l.includes("bridge")) return "bg-primary";
  if (l.includes("intro") || l.includes("inst") || l.includes("inter"))
    return "bg-emerald-500";
  if (l.includes("outro")) return "bg-purple-500";
  if (l.includes("tag") || l.includes("pre")) return "bg-secondary";
  return "bg-zinc-500";
}

function formatTime(seconds: number) {
  if (!seconds || isNaN(seconds)) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export default function SoloPlaylistPlayerPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const playlistId = useRouteId();
  const initialTrackParam = Number(searchParams?.get("track") ?? 0);
  const isAutoplayParam = searchParams?.get("autoplay") === "1";
  const isShuffleParam = searchParams?.get("shuffle") === "1";
  const [isShuffleEnabled, setIsShuffleEnabled] = useState(isShuffleParam);
  const isShuffleModeRef = useRef(isShuffleParam);
  isShuffleModeRef.current = isShuffleEnabled;
  const hasInitializedPlaylistModeRef = useRef(false);
  const hasTriggeredInitialAutoplayRef = useRef(false);

  const supabase = useMemo(() => createClient(), []);
  const { isOnline, openNoConnectionModal } = useOnlineStatus();
  const { realUserId, simulatedUserId, activeRole } = useEngine();
  const stemUserId = realUserId || simulatedUserId;
  const canEditSong = ["admin", "moderator", "musician"].includes(activeRole);

  useWakeLock();

  const getGlobalTime = useCallback(() => performance.now(), []);

  const {
    initAudioContext,
    playZeroLatencyAudio,
    playGuideCue,
    playScheduledGuideCue,
    getAudioContext,
    fetchAndDecodeAudio,
    cancelFutureAudio,
    setAudioPanRight,
    setGuideCueVolume,
  } = useWebAudioEngine();

  const getLocalAudioContext = useCallback(() => {
    if (!getAudioContext()) initAudioContext();
    return getAudioContext();
  }, [getAudioContext, initAudioContext]);

  const multitrack = useMultitrackEngine(getLocalAudioContext);
  const [audioSource, setAudioSource] = useState<"youtube" | "local">("youtube");
  const [storedStems, setStoredStems] = useState<StoredAudioStem[]>([]);
  const [isStemsLoading, setIsStemsLoading] = useState(false);
  const localStemsAvailable = multitrack.durationSeconds > 0;
  const savedAudioSourceRef = useRef<AudioSourceMode>("youtube");
  const audioSourceRef = useRef<"youtube" | "local">("youtube");
  const localClockRef = useRef<{
    audioTime: number;
    globalTime: number;
    sourceStartAt?: number;
    sourceOffset?: number;
    sourceGlobalTime?: number;
  } | null>(null);

  const getPlaybackTime = useCallback(() => {
    const anchor = localClockRef.current;
    const context = getAudioContext();
    if (!anchor || !context || audioSourceRef.current !== "local")
      return getGlobalTime();
    if (
      anchor.sourceStartAt !== undefined &&
      anchor.sourceOffset !== undefined &&
      anchor.sourceGlobalTime !== undefined &&
      context.currentTime >= anchor.sourceStartAt
    ) {
      const engine = multitrack.getEngine();
      if (engine.isPlaying) {
        return (
          anchor.sourceGlobalTime +
          (engine.currentTimeSeconds - anchor.sourceOffset) * 1000
        );
      }
    }
    return anchor.globalTime + (context.currentTime - anchor.audioTime) * 1000;
  }, [getAudioContext, getGlobalTime, multitrack]);

  const {
    lyricsFontSize,
    setLyricsFontSize,
    showChords,
    setShowChords,
    chordFormat,
    setChordFormat,
    isSimplifiedMode,
    setIsSimplifiedMode,
    isTracksMode,
    setIsTracksMode,
    lineSpacing,
    setLineSpacing,
    isMetronomeSoundEnabled,
    setIsMetronomeSoundEnabled,
    isDoubleMetronomeEnabled,
    setIsDoubleMetronomeEnabled,
    localClickVolume,
    setLocalClickVolume,
    localClickVolumeRef,
    guideVolume,
    setGuideVolume,
    guideVolumeRef,
    youtubeVolume,
    setYoutubeVolume,
    youtubeVolumeRef,
    mixerMutes,
    setMixerMutes,
    mixerSolos,
    setMixerSolos,
    toggleMixerMute,
    toggleMixerSolo,
    setMixerChannelMute,
    isYoutubeSyncEnabled,
    setIsYoutubeSyncEnabled,
    isClickGuideHardPannedRight,
    setIsClickGuideHardPannedRight,
  } = useLocalPreferences(realUserId, isOnline);

  const activeMixerBusChannels =
    audioSource === "local"
      ? (["click", "guide"] as const)
      : (["click", "guide", "yt"] as const);

  useEffect(() => {
    setAudioPanRight(isClickGuideHardPannedRight);
  }, [isClickGuideHardPannedRight, setAudioPanRight]);

  useEffect(() => {
    setGuideCueVolume(guideVolumeRef.current);
  }, [guideVolume, mixerMutes, mixerSolos, guideVolumeRef, setGuideCueVolume]);

  // Solo Playlist Data Loader
  const [loading, setLoading] = useState(true);
  const [tracksList, setTracksList] = useState<SetlistTrackItem[]>([]);
  const tracksListRef = useRef<SetlistTrackItem[]>([]);
  const [currentTrackIndex, setCurrentTrackIndex] = useState(0);
  const currentTrackIndexRef = useRef(0);
  const [activeSong, setActiveSong] = useState<SongRecord | null>(null);
  const activeSongRef = useRef<SongRecord | null>(null);
  const [sections, setSections] = useState<ArrangementSection[]>([]);
  const sectionsRef = useRef<ArrangementSection[]>([]);
  const [activeDisplayKey, setActiveDisplayKey] = useState("G");

  useEffect(() => {
    tracksListRef.current = tracksList;
  }, [tracksList]);
  useEffect(() => {
    currentTrackIndexRef.current = currentTrackIndex;
  }, [currentTrackIndex]);
  useEffect(() => {
    activeSongRef.current = activeSong;
  }, [activeSong]);
  useEffect(() => {
    sectionsRef.current = sections;
  }, [sections]);

  useEffect(() => {
    let active = true;
    async function loadSoloPlaylist() {
      if (!playlistId || !stemUserId) return;
      setLoading(true);
      try {
        const { data: rows, error } = await supabase
          .from("user_playlist_songs")
          .select(
            "id, sequence_order, custom_key, custom_structure, songs (*)",
          )
          .eq("playlist_id", playlistId)
          .order("sequence_order", { ascending: true });

        if (error) throw error;
        if (!active) return;

        if (!rows || rows.length === 0) {
          setTracksList([]);
          setLoading(false);
          return;
        }

        const songIds = [
          ...new Set(
            rows.flatMap((row: any) => {
              const s = Array.isArray(row.songs) ? row.songs[0] : row.songs;
              return s?.id ? [s.id] : [];
            }),
          ),
        ];
        const sectionsBySongId = await loadSongSectionsBySongId(
          supabase,
          songIds,
        );
        if (!active) return;

        const formatted: SetlistTrackItem[] = rows
          .map((t: any) => {
            const songNode = Array.isArray(t.songs) ? t.songs[0] : t.songs;
            if (!songNode) return null;
            const songSections = sectionsBySongId.get(songNode.id) || [];
            const defaultStructure = Array.isArray(songNode.default_structure)
              ? songNode.default_structure
              : [];
            const originalStructure =
              defaultStructure.length > 0
                ? defaultStructure.map((sec: any, idx: number) => {
                    const match = songSections.find(
                      (item) => item.section_name === sec.section_name,
                    );
                    return {
                      id: sec.id || match?.id || `default-${idx}`,
                      section_name: sec.section_name,
                      content: sec.content || match?.content || "",
                    };
                  })
                : songSections.map((sec) => ({
                    id: sec.id,
                    section_name: sec.section_name,
                    content: sec.content || "",
                  }));

            const customStructure = Array.isArray(t.custom_structure)
              ? t.custom_structure
              : [];
            const loadedStructure =
              customStructure.length > 0
                ? customStructure.map((sec: any) => {
                    const orig =
                      originalStructure.find((item: any) => item.id === sec.id) ||
                      originalStructure.find(
                        (item: any) => item.section_name === sec.section_name,
                      );
                    return {
                      ...sec,
                      content: sec.content?.trim()
                        ? sec.content
                        : orig?.content || "",
                    };
                  })
                : originalStructure;

            return {
              id: t.id,
              sequence_order: t.sequence_order,
              start_time: "00:00",
              custom_key: t.custom_key || undefined,
              custom_structure: loadedStructure,
              original_structure: originalStructure,
              songs: songNode as SongRecord,
            };
          })
          .filter(Boolean) as SetlistTrackItem[];

        const startIdx =
          isShuffleParam && formatted.length > 0
            ? Math.floor(Math.random() * formatted.length)
            : Number.isInteger(initialTrackParam) &&
                initialTrackParam >= 0 &&
                initialTrackParam < formatted.length
              ? initialTrackParam
              : 0;

        setTracksList(formatted);
        tracksListRef.current = formatted;
        const initialItem = formatted[startIdx];
        if (initialItem?.songs) {
          setCurrentTrackIndex(startIdx);
          currentTrackIndexRef.current = startIdx;
          setActiveSong(initialItem.songs);
          activeSongRef.current = initialItem.songs;
          setActiveDisplayKey(
            initialItem.custom_key || initialItem.songs.original_key || "G",
          );
          const initSecs = initialItem.custom_structure || [];
          setSections(initSecs);
          sectionsRef.current = initSecs;
        }
      } catch (err) {
        console.error("Failed to load solo playlist:", err);
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadSoloPlaylist();
    return () => {
      active = false;
    };
  }, [playlistId, stemUserId, supabase, initialTrackParam]);

  const mountTargetTrack = useCallback((trackIndex: number) => {
    const item = tracksListRef.current[trackIndex];
    if (!item?.songs) return null;
    setActiveSong(item.songs);
    activeSongRef.current = item.songs;
    setCurrentTrackIndex(trackIndex);
    currentTrackIndexRef.current = trackIndex;
    setActiveDisplayKey(item.custom_key || item.songs.original_key || "G");
    const nextSecs = item.custom_structure || [];
    setSections(nextSecs);
    sectionsRef.current = nextSecs;
    return { sections: nextSecs, song: item.songs };
  }, []);

  // Preload cues & metronome
  useEffect(() => {
    if (typeof window === "undefined" || tracksList.length === 0) return;
    const uniqueFiles = new Set<string>();
    tracksList.forEach((track) => {
      (track.custom_structure || []).forEach((sec) => {
        const f = normalizeSectionNameToAudioFile(sec.section_name);
        if (f) uniqueFiles.add(f);
      });
      getTimelineCalloutEvents(track.songs?.section_timings).forEach((ev) => {
        if (ev.fileKey) uniqueFiles.add(ev.fileKey);
      });
    });
    uniqueFiles.forEach((f) =>
      fetchAndDecodeAudio(`/sound_files/${encodeURIComponent(f)}.wav`, f),
    );
    ["blip", "bell", "block", "glass"].forEach((type) => {
      fetchAndDecodeAudio(
        `/sound_files/metronome_${type}_1.wav`,
        `metronome_${type}_1`,
      );
      fetchAndDecodeAudio(
        `/sound_files/metronome_${type}_2.wav`,
        `metronome_${type}_2`,
      );
    });
  }, [tracksList, fetchAndDecodeAudio]);

  // Solo local presence identity (always MD locally, zero network sync)
  const soloUser = useMemo(
    () => ({
      id: stemUserId || "solo",
      connectionId: "solo-session",
      authoritySessionId: "solo-session",
      name: "Solo",
      initials: "S",
      bg: "bg-primary",
      avatar: null,
      isMD: true,
    }),
    [stemUserId],
  );
  const localPresenceUserRef = useRef<any>(soloUser);
  localPresenceUserRef.current = soloUser;

  const [isPlayingFlow, setIsPlayingFlow] = useState(false);
  useNativePlaybackGuard("solo-playlist", isPlayingFlow);
  const [playbackSessionId, setPlaybackSessionId] = useState(0);
  const [currentSectionIndex, setCurrentSectionIndex] = useState(0);
  const [currentBeat, setCurrentBeat] = useState(1);
  const [tracksPlayheadBeat, setTracksPlayheadBeat] = useState(0);
  const [activeLineIndex, setActiveLineIndex] = useState(0);
  const [activeRepeatIndex, setActiveRepeatIndex] = useState(0);
  const [playingTrackIndex, setPlayingTrackIndex] = useState(0);
  const [queuedTrackIndex, setQueuedTrackIndex] = useState<number | null>(null);
  const [queuedSectionIndex, setQueuedSectionIndex] = useState<number | null>(
    null,
  );

  const [isLyricsMode, setIsLyricsMode] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);

  const selectSoloViewMode = useCallback(
    (mode: "sheet" | "stack" | "tracks" | "lyrics") => {
      setIsLyricsMode(mode === "lyrics");
      setIsTracksMode(mode === "tracks");
      setIsSimplifiedMode(mode === "stack");
      setIsSettingsModalOpen(false);
    },
    [setIsSimplifiedMode, setIsTracksMode],
  );  useEffect(() => {
    onStemsFoundRef.current = (songId) => {
      if (songId !== activeSongRef.current?.id || !stemUserId || isPlayingRef.current) return;
      if (shouldUseLocalStems(stemUserId, getSavedAudioSource(stemUserId))) selectSoloViewMode("tracks");
    };
    return () => { onStemsFoundRef.current = null; };
  });
  const [isChaptersModalOpen, setIsChaptersModalOpen] = useState(false);
  const [isStructureModalOpen, setIsStructureModalOpen] = useState(false);
  const [draggedSectionIndex, setDraggedSectionIndex] = useState<number | null>(
    null,
  );
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [isSavingStructure, setIsSavingStructure] = useState(false);
  const [structureSaveError, setStructureSaveError] = useState<string | null>(
    null,
  );
  const [isAddBlockModalOpen, setIsAddBlockModalOpen] = useState(false);
  const [availableSongSections, setAvailableSongSections] = useState<string[]>(
    [],
  );
  const [isTransposerOpen, setIsTransposerOpen] = useState(false);
  const [modalRoot, setModalRoot] = useState("G");
  const [modalAccidental, setModalAccidental] = useState<"" | "#" | "b">("");

  const audioLatencyOffsetMs = 0;
  const localClickOffset = useLocalClickOffset();
  const controlFeedback = useControlFeedback();
  const [midiZoomSteps, setMidiZoomSteps] = useState(0);
  const [midiBeatLight, setMidiBeatLight] = useState<number | null>(null);
  const [clickSpeedSelection, setClickSpeedSelection] =
    useState<MetronomeSpeed | null>(null);
  const clickSpeed =
    clickSpeedSelection ?? (isDoubleMetronomeEnabled ? "double" : "default");
  const [clickPattern, setClickPattern] = useState<MetronomePattern>("default");
  const clickSpeedRef = useRef<MetronomeSpeed>("default");
  const clickPatternRef = useRef<MetronomePattern>("default");
  useEffect(() => {
    clickSpeedRef.current = clickSpeed;
  }, [clickSpeed]);
  useEffect(() => {
    clickPatternRef.current = clickPattern;
  }, [clickPattern]);

  const [metronomeSoundType, setMetronomeSoundType] = useState<
    "blip" | "bell" | "block" | "glass"
  >("blip");
  const metronomeSoundTypeRef = useRef(metronomeSoundType);
  useEffect(() => {
    metronomeSoundTypeRef.current = metronomeSoundType;
  }, [metronomeSoundType]);
  const [currentMeasureLength, setCurrentMeasureLength] = useState(4);
  const lastVisualMeasureLengthRef = useRef(4);
  const [explicitScrubBeat, setExplicitScrubBeat] = useState<number | null>(
    null,
  );

  const isPlayingRef = useRef(false);
  const currentSectionIndexRef = useRef(0);
  const activeLineIndexRef = useRef(0);
  const activeRepeatIndexRef = useRef(0);
  const preloadedActiveSongIdRef = useRef<string | null>(null);
  const ytCrossfadeRafRef = useRef<number | null>(null);
  const playingTrackIndexRef = useRef(0);
  const playingSongRef = useRef<SongRecord | null>(null);
  const playingSectionsRef = useRef<ArrangementSection[]>([]);
  const queuedTrackIndexRef = useRef<number | null>(null);
  const queuedSectionIndexRef = useRef<number | null>(null);
  const mdSectionStartTimeRef = useRef<number | null>(null);
  const sectionStartTimeRef = useRef(0);
  const pauseOffsetMsRef = useRef(0);
  const lastBeatRef = useRef(1);
  const lastAudioBeatRef = useRef(1);
  const lastVisualBeatRef = useRef(1);
  const hasPlayedCueRef = useRef(false);
  const isAutoScrollingRef = useRef(false);
  const isYtBackingTrackStartRef = useRef(false);
  const audioContextStartTimeRef = useRef<number | null>(null);
  const mediaSyncOffsetMsRef = useRef(0);
  const pendingAudioClockCorrectionRef = useRef<{
    correctionMs: number;
    applyAtAudioTime: number | null;
  } | null>(null);
  const pendingQuantizedJumpRef = useRef<{
    trackIndex: number;
    sectionIndex: number;
    jumpTime: number;
  } | null>(null);
  const pendingSongCrossfadeRef = useRef<{
    nextTrackIndex: number;
    targetSectionIndex: number;
    fadeStartTime: number;
    songEndTime: number;
  } | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const beatMapRef = useRef<CompiledBeatMap>({
    totalBeats: 0,
    nodes: [],
    sectionStartBeats: [],
  });
  const astTreeRef = useRef<CompiledSectionToken[]>([]);
  const backdropProgressRef = useRef<HTMLDivElement | null>(null);
  const accentProgressBarRef = useRef<HTMLDivElement | null>(null);
  const simplifiedProgressBarRef = useRef<HTMLDivElement | null>(null);
  const metronomeRefs = useRef<(HTMLDivElement | null)[]>([
    null,
    null,
    null,
    null,
  ]);
  const trackScrollRefs = useRef<
    React.MutableRefObject<HTMLDivElement | null>[]
  >([]);
  if (trackScrollRefs.current.length !== tracksList.length) {
    trackScrollRefs.current = tracksList.map(
      (_, i) => trackScrollRefs.current[i] || { current: null },
    );
  }
  const trackSectionRefs = useRef<
    React.MutableRefObject<{ [key: string]: HTMLDivElement | null }>[]
  >([]);
  if (trackSectionRefs.current.length !== tracksList.length) {
    trackSectionRefs.current = tracksList.map(
      (_, i) => trackSectionRefs.current[i] || { current: {} },
    );
  }

  useEffect(() => {
    playingTrackIndexRef.current = playingTrackIndex;
  }, [playingTrackIndex]);
  useEffect(() => {
    queuedTrackIndexRef.current = queuedTrackIndex;
  }, [queuedTrackIndex]);
  useEffect(() => {
    queuedSectionIndexRef.current = queuedSectionIndex;
  }, [queuedSectionIndex]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("onpraise-playmode", { detail: isPlayingFlow }),
      );
    }
    return () => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("onpraise-playmode", { detail: false }),
        );
      }
    };
  }, [isPlayingFlow]);

  const setlistSongsForYoutube = useMemo(
    () => tracksList.map((t) => t.songs),
    [tracksList],
  );

  const {
    isYtPlayerReady,
    ytPlayerRef,
    isYtPlayerReadyRef,
    isYtBufferingRef,
    selectYoutubeVideoId,
    crossfadeToYoutubeVideoId,
  } = useYouTubeSync({
    activeSong,
    setlistSongs: setlistSongsForYoutube,
    youtubeVolumeRef,
    isYoutubeSyncEnabled:
      isYoutubeSyncEnabled && audioSource === "youtube" && isOnline,
  });

  // Stems preload for solo playlist
  type PreloadedBundle = {
    storedStems: StoredAudioStem[];
    decodedStems: DecodedStem[];
  };
  const preloadedStemsRef = useRef(new Map<string, PreloadedBundle>());
  const onStemsFoundRef = useRef<((songId: string) => void) | null>(null);
  const [stemCacheGen, setStemCacheGen] = useState(0);

  const preloadSongStems = useCallback(
    async (
      userId: string,
      song: { id: string; title?: string | null; artist?: string | null },
      signal?: AbortSignal,
      requestPermission = false,
    ): Promise<PreloadedBundle | null> => {
      const existing = preloadedStemsRef.current.get(song.id);
      if (existing && existing.decodedStems.length > 0) return existing;
      beginStemLoad(song.id);
      try {
      const stems = await resolveSongAudioStems(
        userId,
        song.id,
        song.title ?? "",
        signal,
        song.artist ?? "",
        requestPermission,
      );
      if (signal?.aborted) return null;
      if (stems.length > 0) onStemsFoundRef.current?.(song.id);
      const ctx = getLocalAudioContext();
      if (!ctx) return null;
      const decodedStems: DecodedStem[] =
        stems.length > 0
          ? await decodeStemsWithProgress(song.id, stems, async (stem) => ({
                id: stem.stemId,
                buffer: await ctx.decodeAudioData(
                  await stem.blob.arrayBuffer(),
                ),
                volume: 1,
                muted: false,
                solo: false,
                role: stem.role,
                sourceVersion: stem.updatedAt,
              }))
          : [];
      if (signal?.aborted) return null;
      const bundle = { storedStems: stems, decodedStems };
      preloadedStemsRef.current.delete(song.id);
      preloadedStemsRef.current.set(song.id, bundle);
      while (preloadedStemsRef.current.size > 2) {
        const oldest = preloadedStemsRef.current.keys().next().value;
        if (!oldest || oldest === song.id) break;
        preloadedStemsRef.current.delete(oldest);
      }
      return bundle;
      } finally {
        endStemLoad(song.id);
      }
    },
    [getLocalAudioContext],
  );

  const { clear: clearStems, loadDecoded, crossfadeToDecoded } = multitrack;

  useEffect(() => {
    const controller = new AbortController();
    if (!stemUserId || !activeSong?.id) {
      clearStems();
      setStoredStems([]);
      return () => controller.abort();
    }
    if (preloadedActiveSongIdRef.current === activeSong.id) {
      preloadedActiveSongIdRef.current = null;
      return () => controller.abort();
    }
    setIsStemsLoading(true);
    void preloadSongStems(stemUserId, activeSong, controller.signal)
      .then((bundle) => {
        if (controller.signal.aborted || !bundle) return;
        if (bundle.decodedStems.length > 0) {
          loadDecoded(bundle.decodedStems);
          setStoredStems(bundle.storedStems);
          if (
            !isPlayingRef.current &&
            audioSourceRef.current !== "local" &&
            shouldUseLocalStems(stemUserId, getSavedAudioSource(stemUserId))
          ) {
            audioSourceRef.current = "local";
            setAudioSource("local");
          }
        } else {
          clearStems();
          setStoredStems([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsStemsLoading(false);
      });
    return () => controller.abort();
  }, [
    stemUserId,
    activeSong,
    stemCacheGen,
    clearStems,
    loadDecoded,
    preloadSongStems,
  ]);

  // Preload stems for all playlist tracks so autoplay crossfades are seamless
  useEffect(() => {
    if (!stemUserId || tracksList.length === 0) return;
    const controller = new AbortController();
    tracksList.forEach((track) => {
      if (track.songs?.id) {
        void preloadSongStems(stemUserId, track.songs, controller.signal);
      }
    });
    return () => controller.abort();
  }, [stemUserId, tracksList, preloadSongStems]);

  // Default YouTube Sync to enabled on Library playlists
  const userExplicitlySelectedLocalRef = useRef(false);
  useEffect(() => {
    setIsYoutubeSyncEnabled(true);
    if (!isOnline) {
      audioSourceRef.current = "local";
      setAudioSource("local");
    } else if (!userExplicitlySelectedLocalRef.current && audioSourceRef.current !== "local") {
      audioSourceRef.current = "youtube";
      setAudioSource("youtube");
    }
  }, [isOnline, setIsYoutubeSyncEnabled]);

  // Default to Lyrics view + Click/Guide Muted when launched via Play / Random Play
  useEffect(() => {
    if (hasInitializedPlaylistModeRef.current) return;
    if (!isAutoplayParam && !isShuffleParam) return;
    hasInitializedPlaylistModeRef.current = true;

    setIsLyricsMode(true);
    setIsSimplifiedMode(false);
    setIsTracksMode(false);
    setShowChords(false);
    setIsYoutubeSyncEnabled(true);
    setMixerSolos({ click: false, guide: false, yt: false });
    setMixerMutes({ click: true, guide: true, yt: false });
  }, [
    isAutoplayParam,
    isShuffleParam,
    setIsSimplifiedMode,
    setIsTracksMode,
    setShowChords,
    setIsYoutubeSyncEnabled,
    setMixerSolos,
    setMixerMutes,
  ]);

  // Compile AST & BeatMap
  const parseSectionTokens = useCallback(
    (
      rawContent: string,
      origKey: string,
      targetKey: string,
    ): CompiledSectionToken["lines"] => {
      const origRoot = normalizeKeyNote((origKey || "G").replace(/m$/, ""));
      const targetRoot = normalizeKeyNote(
        (targetKey || origRoot).replace(/m$/, ""),
      );
      const origIdx = CHROMATIC_SCALE.indexOf(origRoot);
      const targetIdx = CHROMATIC_SCALE.indexOf(targetRoot);
      const semitones =
        origIdx >= 0 && targetIdx >= 0 ? (targetIdx - origIdx + 12) % 12 : 0;

      const lines = (rawContent || "").split("\n");
      return lines.map((line) => {
        const commentMatch = line.match(/\{([^}]+)\}/);
        const comment = commentMatch ? commentMatch[1].trim() : "";
        const cleanLine = line.replace(/\{[^}]+\}/g, "").trim();
        if (!cleanLine) return { words: [], comment };

        const tokens = cleanLine.split(/\s+/);
        const words = tokens.map((token) => {
          const chords: string[] = [];
          const word = token.replace(/\[([^\]]+)\]/g, (_, ch) => {
            chords.push(transposeBracketContent(ch, semitones));
            return "";
          });
          return { chords, word };
        });
        return { words, comment };
      });
    },
    [],
  );

  const memoizedSongAstTree = useMemo<CompiledSectionToken[]>(() => {
    if (!activeSong) return [];
    const origKey = normalizeKeyNote(activeSong.original_key || "G");
    const targetKey = normalizeKeyNote(activeDisplayKey || origKey);
    return sections.map((sec) => ({
      id: sec.id,
      section_name: sec.section_name,
      lines: parseSectionTokens(sec.content, origKey, targetKey),
    }));
  }, [activeSong, activeDisplayKey, sections, parseSectionTokens]);

  const memoizedSetlistAst = useMemo(() => {
    return tracksList.map((track, idx) => {
      const song = track.songs;
      const origKey = normalizeKeyNote(song?.original_key || "G");
      const targetKey = normalizeKeyNote(
        track.custom_key || song?.original_key || "G",
      );
      const secs = track.custom_structure || [];
      return {
        trackId: track.id,
        trackIndex: idx,
        title: song?.title || "Track",
        displayKey: targetKey,
        ast: secs.map((sec) => ({
          id: sec.id,
          section_name: sec.section_name,
          lines: parseSectionTokens(sec.content, origKey, targetKey),
        })),
      };
    });
  }, [tracksList, parseSectionTokens]);

  useEffect(() => {
    astTreeRef.current = memoizedSongAstTree;
    if (!activeSong) return;
    if (pendingSongCrossfadeRef.current) return;
    beatMapRef.current = compileTimelineBeatMap(
      sections,
      activeSong.section_timings,
      memoizedSongAstTree.map((s) => s.lines.length),
      activeSong.default_structure,
    );
  }, [activeSong, sections, memoizedSongAstTree]);

  const songSegments = useMemo<SongSegment[]>(() => {
    if (!activeSong) return [];
    const tempo = activeSong.tempo || 75;
    const secPerBeat = 60 / tempo;
    const chapterBeatMap = compileTimelineBeatMap(
      sections,
      activeSong.section_timings,
      sections.map(() => 0),
      activeSong.default_structure,
    );
    const sectionStarts = chapterBeatMap.sectionStartBeats;
    return sections.map((sec, idx) => {
      const startBeat = sectionStarts[idx] ?? 0;
      const endBeat =
        sectionStarts[idx + 1] ?? chapterBeatMap.totalBeats;
      const start = Math.max(0, startBeat * secPerBeat);
      const end = Math.max(start, endBeat * secPerBeat);
      return {
        label: sec.section_name,
        start,
        end,
        duration: end - start,
        color: getSectionColor(sec.section_name),
        sectionIndex: idx,
      };
    });
  }, [activeSong, sections]);

  const executeLocalResetSequence = useCallback(() => {
    isPlayingRef.current = false;
    setIsPlayingFlow(false);
    cancelFutureAudio();
    try {
      multitrack.getEngine().stop();
    } catch {}
    try {
      ytPlayerRef.current?.pauseVideo?.();
    } catch {}
    if (ytCrossfadeRafRef.current !== null) {
      cancelAnimationFrame(ytCrossfadeRafRef.current);
      ytCrossfadeRafRef.current = null;
    }
    pendingSongCrossfadeRef.current = null;
    activeRepeatIndexRef.current = 0;
    setActiveRepeatIndex(0);
    isYtBackingTrackStartRef.current = false;
    mdSectionStartTimeRef.current = null;
    localClockRef.current = null;
    setQueuedTrackIndex(null);
    setQueuedSectionIndex(null);
    pendingQuantizedJumpRef.current = null;
  }, [cancelFutureAudio, multitrack, ytPlayerRef]);

  const executeJumpNow = useCallback(
    (
      trackIndex: number,
      sectionIndex: number,
      startTime: number,
      isInitialStart = false,
      youtubeMode?: "start" | "explicit-jump" | "snapshot",
      exactBeat?: number,
      audioAnchor?: { audioTime: number; absoluteBeat: number },
    ) => {
      mediaSyncOffsetMsRef.current =
        activeSongRef.current?.youtube_sync_offset_ms || 0;
      let targetSections = sectionsRef.current;
      let targetSong = activeSongRef.current;
      if (trackIndex !== currentTrackIndexRef.current) {
        const mounted = mountTargetTrack(trackIndex);
        if (!mounted) return;
        targetSections = mounted.sections;
        targetSong = mounted.song;
      }
      if (!targetSong || targetSections.length === 0) return;

      const safeSec = Math.max(
        0,
        Math.min(sectionIndex, targetSections.length - 1),
      );
      currentSectionIndexRef.current = safeSec;
      setCurrentSectionIndex(safeSec);
      activeLineIndexRef.current = 0;
      setActiveLineIndex(0);
      activeRepeatIndexRef.current = 0;
      setActiveRepeatIndex(0);
      playingTrackIndexRef.current = trackIndex;
      setPlayingTrackIndex(trackIndex);
      playingSongRef.current = targetSong;
      playingSectionsRef.current = targetSections;
      mdSectionStartTimeRef.current = startTime;
      setQueuedTrackIndex(null);
      setQueuedSectionIndex(null);
      pendingQuantizedJumpRef.current = null;
      hasPlayedCueRef.current = false;

      const tempo = targetSong.tempo || 75;
      const beatDurationMs = 60000 / tempo;
      const sectionStartBeat =
        beatMapRef.current.sectionStartBeats[safeSec] || 0;
      const targetBeat = exactBeat ?? sectionStartBeat;

      const ctx = getAudioContext();
      if (ctx) {
        if (audioAnchor) {
          audioContextStartTimeRef.current =
            audioAnchor.audioTime -
            audioAnchor.absoluteBeat * (beatDurationMs / 1000);
        } else {
          audioContextStartTimeRef.current =
            ctx.currentTime - targetBeat * (beatDurationMs / 1000);
        }
      }

      const isFullSongStart =
        safeSec === 0 &&
        (exactBeat === undefined || exactBeat <= sectionStartBeat);
      const mediaSeekSecs = isFullSongStart
        ? 0
        : getYoutubeTimeForTimeline(
            targetBeat,
            0,
            tempo,
            targetSong.youtube_sync_offset_ms || 0,
          );

      if (audioSourceRef.current === "local" && localStemsAvailable && ctx) {
        try {
          multitrack.getEngine().play(Math.max(0, mediaSeekSecs));
          localClockRef.current = {
            audioTime: ctx.currentTime,
            globalTime: getGlobalTime(),
            sourceStartAt: ctx.currentTime,
            sourceOffset: Math.max(0, mediaSeekSecs),
            sourceGlobalTime: getGlobalTime(),
          };
        } catch {}
      } else if (
        youtubeMode &&
        isYoutubeSyncEnabled &&
        ytPlayerRef.current &&
        isYtPlayerReadyRef.current
      ) {
        selectYoutubeVideoId(extractYoutubeVideoId(targetSong.youtube_url));
        ytPlayerRef.current.seekTo?.(Math.max(0, mediaSeekSecs), true);
        ytPlayerRef.current.playVideo?.();
        isYtBackingTrackStartRef.current = true;
      }

      if (isInitialStart) {
        setPlaybackSessionId((id) => id + 1);
      }
    },
    [
      getAudioContext,
      getGlobalTime,
      isYoutubeSyncEnabled,
      localStemsAvailable,
      mountTargetTrack,
      multitrack,
      selectYoutubeVideoId,
      ytPlayerRef,
      isYtPlayerReadyRef,
    ],
  );

  const pendingStemStartRef = useRef(false);
  const toggleSelfRef = useRef<() => void>(() => {});
  const isStemsLoadingRef = useRef(false);
  useEffect(() => { isStemsLoadingRef.current = isStemsLoading; }, [isStemsLoading]);
  const handleToggleFlowPlaybackState = useCallback(() => {
    initAudioContext();
    const ctx = getAudioContext();
    if (ctx && ctx.state !== "running") {
      void ctx.resume();
    }

    if (isPlayingRef.current) {
      executeLocalResetSequence();
      return;
    }

    if (pendingStemStartRef.current) {
      pendingStemStartRef.current = false;
      return;
    }
    if (audioSourceRef.current === "local" && isStemsLoadingRef.current) {
      // Hold the timeline until stems are decoded so audio and clock start together.
      pendingStemStartRef.current = true;
      const startedAt = Date.now();
      const waitForStems = () => {
        if (!pendingStemStartRef.current) return;
        if (isStemsLoadingRef.current && Date.now() - startedAt < 60000) {
          window.setTimeout(waitForStems, 100);
          return;
        }
        pendingStemStartRef.current = false;
        if (!isPlayingRef.current) toggleSelfRef.current();
      };
      waitForStems();
      return;
    }

    const song = activeSongRef.current;
    if (!song) return;

    const startBeat = explicitScrubBeat ?? (
      currentSectionIndexRef.current === 0
        ? getYoutubeStartBeat(song.tempo || 75, song.youtube_sync_offset_ms || 0)
        : null
    );
    setExplicitScrubBeat(null);

    const sectionStartBeat =
      beatMapRef.current.sectionStartBeats[currentSectionIndexRef.current] || 0;
    const beatDurationMs = 60000 / (song.tempo || 75);
    const startTimestamp =
      startBeat !== null
        ? getGlobalTime() - (startBeat - sectionStartBeat) * beatDurationMs
        : getGlobalTime();

    isPlayingRef.current = true;
    setIsPlayingFlow(true);
    executeJumpNow(
      currentTrackIndexRef.current,
      currentSectionIndexRef.current,
      startTimestamp,
      true,
      audioSourceRef.current === "youtube" ? "start" : undefined,
      startBeat ?? undefined,
    );
  }, [
    executeJumpNow,
    executeLocalResetSequence,
    explicitScrubBeat,
    getAudioContext,
    getGlobalTime,
    initAudioContext,
  ]);

  useEffect(() => { toggleSelfRef.current = handleToggleFlowPlaybackState; }, [handleToggleFlowPlaybackState]);

  useEffect(() => {
    if (loading || tracksList.length === 0) return;
    if (!isAutoplayParam && !isShuffleParam) return;
    if (hasTriggeredInitialAutoplayRef.current) return;

    const hasYtUrl = Boolean(activeSong?.youtube_url);
    if (hasYtUrl && isOnline && !isYtPlayerReady) {
      const fallbackTimer = setTimeout(() => {
        if (hasTriggeredInitialAutoplayRef.current) return;
        hasTriggeredInitialAutoplayRef.current = true;
        handleToggleFlowPlaybackState();
      }, 1500);
      return () => clearTimeout(fallbackTimer);
    }

    hasTriggeredInitialAutoplayRef.current = true;
    handleToggleFlowPlaybackState();
  }, [
    loading,
    tracksList.length,
    isAutoplayParam,
    isShuffleParam,
    activeSong?.youtube_url,
    isOnline,
    isYtPlayerReady,
    handleToggleFlowPlaybackState,
  ]);

  // Ensure pooled YouTube player starts playing when advancing tracks while active
  useEffect(() => {
    if (!isPlayingFlow) return;
    if (audioSource !== "youtube" || !isYoutubeSyncEnabled || !isOnline) return;
    if (!isYtPlayerReady || !ytPlayerRef.current || !activeSong) return;

    const tempo = activeSong.tempo || 75;
    const sectionStartBeat =
      beatMapRef.current.sectionStartBeats[currentSectionIndexRef.current] || 0;
    const elapsedMs = mdSectionStartTimeRef.current
      ? Math.max(0, getGlobalTime() - mdSectionStartTimeRef.current)
      : 0;
    const ytSecs = getYoutubeTimeForTimeline(
      sectionStartBeat,
      elapsedMs,
      tempo,
      activeSong.youtube_sync_offset_ms || 0,
    );

    try {
      const state = ytPlayerRef.current.getPlayerState?.();
      if (state !== 1 && state !== 3) {
        ytPlayerRef.current.seekTo?.(Math.max(0, ytSecs), true);
        ytPlayerRef.current.playVideo?.();
        isYtBackingTrackStartRef.current = true;
      }
    } catch {}
  }, [
    isPlayingFlow,
    audioSource,
    isYoutubeSyncEnabled,
    isOnline,
    isYtPlayerReady,
    activeSong,
    getGlobalTime,
    ytPlayerRef,
  ]);

  const handleUserSelectTrackBadge = useCallback(
    (trackIndex: number) => {
      if (trackIndex < 0 || trackIndex >= tracksListRef.current.length) return;
      if (isPlayingRef.current) {
        executeJumpNow(trackIndex, 0, getGlobalTime(), false, "explicit-jump");
      } else {
        mountTargetTrack(trackIndex);
        setCurrentSectionIndex(0);
        currentSectionIndexRef.current = 0;
        setActiveLineIndex(0);
        activeLineIndexRef.current = 0;
        setExplicitScrubBeat(null);
      }
    },
    [executeJumpNow, getGlobalTime, mountTargetTrack],
  );

  const handleAdvanceToNextSetlistTrack = useCallback(() => {
    const total = tracksListRef.current.length;
    if (total === 0) {
      executeLocalResetSequence();
      return;
    }

    if (isShuffleModeRef.current) {
      const currentIdx = playingTrackIndexRef.current;
      let randomIdx = 0;
      if (total > 1) {
        do {
          randomIdx = Math.floor(Math.random() * total);
        } while (randomIdx === currentIdx);
      }
      executeJumpNow(randomIdx, 0, getGlobalTime(), false, "start");
      return;
    }

    const nextIdx = playingTrackIndexRef.current + 1;
    if (nextIdx >= total) {
      executeLocalResetSequence();
      return;
    }
    executeJumpNow(nextIdx, 0, getGlobalTime(), false, "start");
  }, [executeJumpNow, executeLocalResetSequence, getGlobalTime]);

  const pickNextTrackIndex = useCallback((): number | null => {
    const total = tracksListRef.current.length;
    if (total === 0) return null;
    if (isShuffleModeRef.current) {
      const currentIdx = playingTrackIndexRef.current;
      if (total === 1) return 0;
      let randomIdx = currentIdx;
      while (randomIdx === currentIdx) {
        randomIdx = Math.floor(Math.random() * total);
      }
      return randomIdx;
    }
    const nextIdx = playingTrackIndexRef.current + 1;
    return nextIdx < total ? nextIdx : null;
  }, []);

  const handleTriggerSongCrossfade = useCallback(
    (
      nextTrackIndex: number,
      targetSectionIndex: number,
      fadeStartGlobalTime: number,
      songEndGlobalTime: number,
      fadeDurationSecs: number,
    ): boolean => {
      const nextTrack = tracksListRef.current[nextTrackIndex];
      const nextSong = nextTrack?.songs;
      if (!nextSong?.id) return false;

      if (audioSourceRef.current === "local") {
        const nextBundle = preloadedStemsRef.current.get(nextSong.id);
        if (!nextBundle || nextBundle.decodedStems.length === 0) return false;
        const audioCtx = getAudioContext();
        if (!audioCtx || audioCtx.state !== "running") return false;
        const engine = multitrack.getEngine();
        if (!engine.isPlaying) return false;

        const targetSections =
          nextTrack.custom_structure && nextTrack.custom_structure.length > 0
            ? nextTrack.custom_structure
            : nextSong.default_structure || [];
        const safeSecIdx = Math.max(
          0,
          Math.min(targetSectionIndex, Math.max(0, targetSections.length - 1)),
        );
        const beatMap = compileTimelineBeatMap(
          targetSections,
          nextSong.section_timings,
          targetSections.map(() => 0),
          nextSong.default_structure,
        );
        const sectionStartBeat = beatMap.sectionStartBeats[safeSecIdx] || 0;
        const beatSpeedSecs = 60 / (nextSong.tempo || 75);
        const syncOffsetSecs = targetSectionIndex === 0
          ? 0
          : Math.max(0, (nextSong.youtube_sync_offset_ms || 0) / 1000);
        const audioStartOffsetSecs =
          syncOffsetSecs + sectionStartBeat * beatSpeedSecs;

        const now = getPlaybackTime();
        const fadeStartAt = Math.max(
          audioCtx.currentTime + 0.015,
          audioCtx.currentTime + (fadeStartGlobalTime - now) / 1000,
        );

        try {
          crossfadeToDecoded(
            nextBundle.decodedStems,
            fadeStartAt,
            fadeDurationSecs,
            audioStartOffsetSecs,
            false,
          );
          pendingSongCrossfadeRef.current = {
            nextTrackIndex,
            targetSectionIndex,
            fadeStartTime: fadeStartGlobalTime,
            songEndTime: songEndGlobalTime,
          };
          preloadedActiveSongIdRef.current = nextSong.id;
          setActiveSong(nextSong);
          activeSongRef.current = nextSong;
          setActiveDisplayKey(nextTrack.custom_key || nextSong.original_key || "G");
          setCurrentTrackIndex(nextTrackIndex);
          currentTrackIndexRef.current = nextTrackIndex;
          setSections(targetSections);
          sectionsRef.current = targetSections;
          setCurrentSectionIndex(safeSecIdx);
          setQueuedTrackIndex(nextTrackIndex);
          setQueuedSectionIndex(targetSectionIndex);
          return true;
        } catch {
          return false;
        }
      }

      if (
        audioSourceRef.current === "youtube" &&
        isYoutubeSyncEnabled &&
        ytPlayerRef.current
      ) {
        const nextVideoId = extractYoutubeVideoId(nextSong.youtube_url);
        const started = crossfadeToYoutubeVideoId(
          nextVideoId,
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
        setActiveSong(nextSong);
        activeSongRef.current = nextSong;
        setActiveDisplayKey(nextTrack.custom_key || nextSong.original_key || "G");
        setCurrentTrackIndex(nextTrackIndex);
        currentTrackIndexRef.current = nextTrackIndex;
        const incomingSections =
          nextTrack.custom_structure?.length
            ? nextTrack.custom_structure
            : nextSong.default_structure || [];
        setSections(incomingSections);
        sectionsRef.current = incomingSections;
        setCurrentSectionIndex(targetSectionIndex);
        setQueuedTrackIndex(nextTrackIndex);
        setQueuedSectionIndex(targetSectionIndex);
        return true;
      }

      return false;
    },
    [
      crossfadeToDecoded,
      crossfadeToYoutubeVideoId,
      getAudioContext,
      getPlaybackTime,
      isYoutubeSyncEnabled,
      multitrack,
      ytPlayerRef,
    ],
  );

  const handleCompleteSongCrossfade = useCallback(
    (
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
        if (ytCrossfadeRafRef.current !== null) {
          cancelAnimationFrame(ytCrossfadeRafRef.current);
          ytCrossfadeRafRef.current = null;
        }
        const mountResult = mountTargetTrack(nextTrackIndex);
        if (!mountResult) return;
        const beatMap = compileTimelineBeatMap(
          mountResult.sections,
          mountResult.song.section_timings,
          mountResult.sections.map(() => 0),
          mountResult.song.default_structure,
        );
        beatMapRef.current = beatMap;
        playingTrackIndexRef.current = nextTrackIndex;
        setPlayingTrackIndex(nextTrackIndex);
        playingSongRef.current = mountResult.song;
        playingSectionsRef.current = mountResult.sections;
        currentSectionIndexRef.current = targetSectionIndex;
        setCurrentSectionIndex(targetSectionIndex);
        mdSectionStartTimeRef.current = songStartGlobalTime;
        const audioCtx = getAudioContext();
        const now = getPlaybackTime();
        audioContextStartTimeRef.current =
          (audioCtx ? audioCtx.currentTime + (songStartGlobalTime - now) / 1000 : 0) -
          (beatMap.sectionStartBeats[targetSectionIndex] || 0) *
            (60 / (mountResult.song.tempo || 75));
        setQueuedTrackIndex(null);
        setQueuedSectionIndex(null);
        pendingQuantizedJumpRef.current = null;
        try {
          ytPlayerRef.current?.setVolume?.(
            Math.round(youtubeVolumeRef.current * 100),
          );
        } catch {}
        return;
      }

      preloadedActiveSongIdRef.current = nextTrack.songs.id;
      const nextBundle = preloadedStemsRef.current.get(nextTrack.songs.id);
      if (nextBundle) {
        setStoredStems(nextBundle.storedStems);
      }

      const mountResult = mountTargetTrack(nextTrackIndex);
      if (!mountResult) return;

      const safeSecIdx = Math.max(
        0,
        Math.min(
          targetSectionIndex,
          Math.max(0, mountResult.sections.length - 1),
        ),
      );
      const beatMap = compileTimelineBeatMap(
        mountResult.sections,
        mountResult.song.section_timings,
        mountResult.sections.map(() => 0),
        mountResult.song.default_structure,
      );
      beatMapRef.current = beatMap;

      playingTrackIndexRef.current = nextTrackIndex;
      setPlayingTrackIndex(nextTrackIndex);
      playingSongRef.current = mountResult.song;
      playingSectionsRef.current = mountResult.sections;
      currentSectionIndexRef.current = safeSecIdx;
      setCurrentSectionIndex(safeSecIdx);
      activeLineIndexRef.current = 0;
      setActiveLineIndex(0);
      activeRepeatIndexRef.current = 0;
      setActiveRepeatIndex(0);
      setQueuedTrackIndex(null);
      setQueuedSectionIndex(null);
      pendingQuantizedJumpRef.current = null;
      hasPlayedCueRef.current = false;

      const audioCtx = getAudioContext();
      const now = getPlaybackTime();
      const downbeatAudioTime = audioCtx
        ? audioCtx.currentTime + (songStartGlobalTime - now) / 1000
        : 0;
      const beatSpeedSecs = 60 / (mountResult.song.tempo || 75);
      const targetAbsoluteBeat = beatMap.sectionStartBeats[safeSecIdx] || 0;
      const syncOffsetSecs = targetSectionIndex === 0
        ? 0
        : Math.max(0, (mountResult.song.youtube_sync_offset_ms || 0) / 1000);
      const meter = getTimelineMeter(mountResult.song.section_timings);
      const beatUnit =
        meter.unitQuarterBeats * getMetronomeStep(clickSpeedRef.current);

      mdSectionStartTimeRef.current = songStartGlobalTime;
      audioContextStartTimeRef.current =
        downbeatAudioTime - targetAbsoluteBeat * beatSpeedSecs;
      localClockRef.current = {
        audioTime: downbeatAudioTime,
        globalTime: songStartGlobalTime,
        sourceStartAt: downbeatAudioTime,
        sourceOffset: syncOffsetSecs + targetAbsoluteBeat * beatSpeedSecs,
        sourceGlobalTime: songStartGlobalTime,
      };
      lastAudioBeatRef.current =
        Math.ceil((targetAbsoluteBeat - 0.0001) / beatUnit) * beatUnit;
      lastBeatRef.current = 0;
      lastVisualBeatRef.current = 0;
    },
    [
      executeJumpNow,
      getAudioContext,
      getPlaybackTime,
      handleAdvanceToNextSetlistTrack,
      mountTargetTrack,
      youtubeVolumeRef,
      ytPlayerRef,
    ],
  );

  const handleSectionInteractiveSelection = useCallback(
    (sectionIdx: number, trackIdx = currentTrackIndexRef.current) => {
      if (!isPlayingRef.current) {
        if (trackIdx !== currentTrackIndexRef.current) mountTargetTrack(trackIdx);
        currentSectionIndexRef.current = sectionIdx;
        setCurrentSectionIndex(sectionIdx);
        activeLineIndexRef.current = 0;
        setActiveLineIndex(0);
        return;
      }
      executeJumpNow(
        trackIdx,
        sectionIdx,
        getGlobalTime(),
        false,
        "explicit-jump",
      );
    },
    [executeJumpNow, getGlobalTime, mountTargetTrack],
  );

  const jumpToSoloLine = useCallback(
    (trackIndex: number, sectionIndex: number, lineIndex: number) => {
      const targetSections = sectionsRef.current;
      const targetSong = activeSongRef.current;
      if (!targetSong || !targetSections[sectionIndex]) return;
      const sectionStartBeat =
        beatMapRef.current.sectionStartBeats[sectionIndex] || 0;
      const beatInSection = getTimelineLineStartBeat(
        targetSong.section_timings,
        targetSections[sectionIndex].section_name,
        astTreeRef.current[sectionIndex]?.lines.length ?? 1,
        lineIndex,
      );
      const targetBeat = sectionStartBeat + beatInSection;
      const beatDurationMs = 60000 / (targetSong.tempo || 75);
      const jumpTime =
        getGlobalTime() - (targetBeat - sectionStartBeat) * beatDurationMs;

      setExplicitScrubBeat(targetBeat);
      currentSectionIndexRef.current = sectionIndex;
      setCurrentSectionIndex(sectionIndex);
      activeLineIndexRef.current = lineIndex;
      setActiveLineIndex(lineIndex);
      if (isPlayingRef.current) {
        executeJumpNow(
          trackIndex,
          sectionIndex,
          jumpTime,
          false,
          "explicit-jump",
          targetBeat,
        );
      }
    },
    [executeJumpNow, getGlobalTime],
  );

  const updateMetronomeUI = useCallback(
    (
      activeBeat: number,
      isPlaying: boolean,
      measureLength = 4,
      absoluteBeat?: number,
    ) => {
      if (isTracksMode || isPlaying) {
        if (
          isPlaying &&
          mdSectionStartTimeRef.current &&
          activeSongRef.current
        ) {
          const beatDurationMs =
            (60 / (activeSongRef.current.tempo || 75)) * 1000;
          const elapsedMs = getGlobalTime() - mdSectionStartTimeRef.current;
          const sectionStartBeat =
            beatMapRef.current.sectionStartBeats[
              currentSectionIndexRef.current
            ] || 0;
          setTracksPlayheadBeat(sectionStartBeat + elapsedMs / beatDurationMs);
        } else if (absoluteBeat !== undefined) {
          setTracksPlayheadBeat(absoluteBeat);
        }
      }
      setCurrentBeat(activeBeat);
      setCurrentMeasureLength(measureLength);
    },
    [getGlobalTime, isTracksMode],
  );

  useHardwareClock({
    isPlayingFlow,
    playbackSessionId,
    isPlayingRef,
    activeSongRef,
    playingSongRef,
    sectionsRef,
    playingSectionsRef,
    currentSectionIndexRef,
    setCurrentSectionIndex,
    beatMapRef,
    astTreeRef,
    mdSectionStartTimeRef,
    audioLatencyOffsetMs,
    localClickOffsetMsRef: localClickOffset.offsetMsRef,
    isYtBackingTrackStartRef,
    backdropProgressRef,
    accentProgressBarRef,
    simplifiedProgressBarRef,
    hasPlayedCueRef,
    queuedSectionIndexRef,
    queuedTrackIndexRef,
    tracksListRef,
    isYtBufferingRef,
    isDoubleMetronomeEnabledRef: useRef(isDoubleMetronomeEnabled),
    metronomeSpeedRef: clickSpeedRef,
    metronomePatternRef: clickPatternRef,
    onMidiBeat: setMidiBeatLight,
    lastAudioBeatRef,
    lastVisualBeatRef,
    lastBeatRef,
    lastVisualMeasureLengthRef,
    setCurrentMeasureLength,
    pendingQuantizedJumpRef,
    pendingSongCrossfadeRef,
    onTriggerSongCrossfade: handleTriggerSongCrossfade,
    onCompleteSongCrossfade: handleCompleteSongCrossfade,
    getGlobalTime: getPlaybackTime,
    getMediaSyncOffsetMs: () => mediaSyncOffsetMsRef.current,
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
    playGuideCue,
    triggerCalloutSound: playScheduledGuideCue,
    cancelFutureAudio,
    getAudioContext,
    audioContextStartTimeRef,
    pendingAudioClockCorrectionRef,
    triggerMetronomeSound: (beatPulse, time) => {
      if (localClickVolumeRef.current <= 0) return;
      const soundKey = `metronome_${metronomeSoundTypeRef.current}_${beatPulse}`;
      playZeroLatencyAudio(soundKey, localClickVolumeRef.current, time);
    },
    executeJumpNow,
    localPresenceUserRef,
    sendSupabaseBroadcast: () => {},
    updateMetronomeUI,
    activeLineIndexRef,
    setActiveLineIndex,
    activeRepeatIndexRef,
    setActiveRepeatIndex,
    pickNextTrackIndex,
    useFullMediaDuration: true,
    getRemainingMediaMs: () => {
      if (audioSourceRef.current === "youtube" && ytPlayerRef.current) {
        const state = ytPlayerRef.current.getPlayerState?.();
        if (state === 0) return 0;
        const duration = ytPlayerRef.current.getDuration?.() ?? 0;
        const current = ytPlayerRef.current.getCurrentTime?.() ?? 0;
        if (duration > 0) {
          return Math.max(0, (duration - current) * 1000);
        }
      } else if (audioSourceRef.current === "local") {
        const engine = multitrack.getEngine();
        if (engine.durationSeconds > 0) {
          if (
            !engine.isPlaying &&
            engine.currentTimeSeconds >= engine.durationSeconds - 0.05
          ) {
            return 0;
          }
          return Math.max(
            0,
            (engine.durationSeconds - engine.currentTimeSeconds) * 1000,
          );
        }
      }
      return null;
    },
    handleAdvanceToNextSetlistTrack,
    sectionStartTimeRef,
    pauseOffsetMsRef,
    animationFrameRef,
    playingTrackIndexRef,
  });

  // Auto-scroll active line in Sheet view
  useEffect(() => {
    if (!isSimplifiedMode && !isTracksMode && !isLyricsMode) {
      const activeLineId = `line-${currentSectionIndex}-${activeLineIndex}`;
      const activeContainer =
        trackScrollRefs.current[currentTrackIndex]?.current;
      const targetLine = activeContainer?.querySelector(
        `#${activeLineId}`,
      ) as HTMLElement | null;

      if (activeContainer && targetLine) {
        isAutoScrollingRef.current = true;
        const containerRect = activeContainer.getBoundingClientRect();
        const lineRect = targetLine.getBoundingClientRect();
        const targetTop =
          activeContainer.scrollTop +
          (lineRect.top - containerRect.top) -
          activeContainer.clientHeight / 2 +
          lineRect.height / 2;
        activeContainer.scrollTo({
          top: Math.max(0, targetTop),
          behavior: "smooth",
        });
        const t = setTimeout(() => {
          isAutoScrollingRef.current = false;
        }, 550);
        return () => clearTimeout(t);
      }
    }
  }, [
    activeLineIndex,
    currentSectionIndex,
    currentTrackIndex,
    isSimplifiedMode,
    isTracksMode,
    isLyricsMode,
  ]);

  const getSectionDurationString = useCallback(
    (sectionName: string, sectionIdx?: number) => {
      const song = activeSongRef.current;
      if (!song) return "";
      const timing = song.section_timings?.[sectionName];
      if (!timing) return "";
      const meter = getTimelineMeter(song.section_timings);
      const totalBeats =
        ((timing.measures || 0) * meter.quarterBeatsPerMeasure +
          (timing.beats || 0)) *
        ((timing.repeats || 0) + 1);
      if (totalBeats <= 0 && sectionIdx === undefined) return "";
      const secs = Math.round((totalBeats * 60) / (song.tempo || 75));
      return secs > 0 ? `${secs}s` : "";
    },
    [],
  );

  const keyboardMidiControls = useKeyboardMidiControls(
    supabase,
    {
      playStop: handleToggleFlowPlaybackState,
      stopAndReturn: () => {
        executeLocalResetSequence();
        setCurrentSectionIndex(0);
        setActiveLineIndex(0);
      },
      previousSong: () => handleUserSelectTrackBadge(currentTrackIndex - 1),
      nextSong: () => handleUserSelectTrackBadge(currentTrackIndex + 1),
      previousSection: () =>
        handleSectionInteractiveSelection(Math.max(0, currentSectionIndex - 1)),
      nextSection: () =>
        handleSectionInteractiveSelection(
          Math.min(sections.length - 1, currentSectionIndex + 1),
        ),
      previousLine: () =>
        jumpToSoloLine(
          currentTrackIndex,
          currentSectionIndex,
          Math.max(0, activeLineIndex - 1),
        ),
      nextLine: () =>
        jumpToSoloLine(
          currentTrackIndex,
          currentSectionIndex,
          activeLineIndex + 1,
        ),
      viewMode: () => {
        const modes = ["sheet", "stack", "tracks", "lyrics"] as const;
        const cur = isLyricsMode
          ? "lyrics"
          : isTracksMode
            ? "tracks"
            : isSimplifiedMode
              ? "stack"
              : "sheet";
        const next = modes[(modes.indexOf(cur) + 1) % modes.length];
        setIsLyricsMode(next === "lyrics");
        setIsTracksMode(next === "tracks");
        setIsSimplifiedMode(next === "stack");
      },
      chordNotation: () => setShowChords(!showChords),
      chordFormat: () =>
        setChordFormat(chordFormat === "Key" ? "Numbers" : "Key"),
      lineSpacing: () =>
        setLineSpacing(lineSpacing === 16 ? 24 : lineSpacing === 24 ? 32 : 16),
      lyricsSize: () =>
        setLyricsFontSize(
          lyricsFontSize === 14
            ? 16
            : lyricsFontSize === 16
              ? 20
              : lyricsFontSize === 20
                ? 24
                : 14,
        ),
      youtubeSync: () => setIsYoutubeSyncEnabled(!isYoutubeSyncEnabled),
      clickMute: () => toggleMixerMute("click", activeMixerBusChannels),
      clickSolo: () => toggleMixerSolo("click", activeMixerBusChannels),
      guideMute: () => toggleMixerMute("guide", activeMixerBusChannels),
      guideSolo: () => toggleMixerSolo("guide", activeMixerBusChannels),
      youtubeMute: () => toggleMixerMute("yt", activeMixerBusChannels),
      youtubeSolo: () => toggleMixerSolo("yt", activeMixerBusChannels),
      mdTakeover: () => {},
      clickVolume: (val) => {
        if (typeof val === "number") {
          setLocalClickVolume(val);
          setMixerChannelMute(
            "click",
            isClickVolumeMuted(val * 100),
            activeMixerBusChannels,
          );
        }
      },
      clickSpeed: () =>
        setClickSpeedSelection(
          METRONOME_SPEEDS[
            (METRONOME_SPEEDS.indexOf(clickSpeed) + 1) % METRONOME_SPEEDS.length
          ],
        ),
      clickPattern: () =>
        setClickPattern(
          (cur) =>
            METRONOME_PATTERNS[
              (METRONOME_PATTERNS.indexOf(cur) + 1) % METRONOME_PATTERNS.length
            ],
        ),
      clickOffset: (delta) => {
        if (typeof delta === "number" && isPlayingRef.current)
          localClickOffset.adjust(delta);
      },
      transpose: (delta) => {
        if (typeof delta !== "number") return;
        const next = transposeDisplayKey(activeDisplayKey, delta);
        setActiveDisplayKey(next);
        controlFeedback.show("Key", next);
      },
      resetTranspose: () => {
        const track = tracksListRef.current[currentTrackIndexRef.current];
        const orig = track?.custom_key || track?.songs?.original_key || "G";
        setActiveDisplayKey(orig);
        controlFeedback.show("Key", orig);
      },
      timelineZoom: (delta) => {
        if (typeof delta === "number") setMidiZoomSteps((v) => v + delta);
      },
      clickSound: () => {},
      jogScrub: () => {},
      guideVolume: (val) => {
        if (typeof val === "number") setGuideVolume(val);
      },
      youtubeVolume: (val) => {
        if (typeof val === "number") setYoutubeVolume(val);
      },
    } as Record<ControlActionId, (val?: number) => void>,
    isPlayingFlow ? midiBeatLight : null,
    "live",
    {
      isPlaying: isPlayingFlow,
      beat: tracksPlayheadBeat,
      tempo: activeSong?.tempo || 75,
      quarterBeatsPerMeasure: getTimelineMeter(activeSong?.section_timings)
        .quarterBeatsPerMeasure,
      unitQuarterBeats: getTimelineMeter(activeSong?.section_timings)
        .unitQuarterBeats,
      getFrequencyBands: () => {
        if (audioSourceRef.current !== "local") return null;
        try {
          return multitrack.getEngine().getFrequencyBands();
        } catch {
          return [0, 0, 0, 0, 0, 0, 0, 0];
        }
      },
    },
    audioSource,
    {} as Partial<Record<MixerLedActionId, boolean>>,
    {},
  );

  const persistSoloStructure = async (nextSections: ArrangementSection[]) => {
    const track = tracksListRef.current[currentTrackIndexRef.current];
    if (!track) return;
    setIsSavingStructure(true);
    setStructureSaveError(null);
    setSections(nextSections);
    sectionsRef.current = nextSections;
    setTracksList((prev) =>
      prev.map((item, idx) =>
        idx === currentTrackIndexRef.current
          ? { ...item, custom_structure: nextSections }
          : item,
      ),
    );
    try {
      const { error } = await supabase
        .from("user_playlist_songs")
        .update({ custom_structure: nextSections })
        .eq("id", track.id);
      if (error) throw error;
    } catch (err: any) {
      setStructureSaveError(err?.message || "Could not save arrangement.");
    } finally {
      setIsSavingStructure(false);
    }
  };

  useEffect(() => {
    if (!activeSong?.id) return;
    void supabase
      .from("song_sections")
      .select("section_name")
      .eq("song_id", activeSong.id)
      .then(({ data }) => {
        if (data) {
          setAvailableSongSections(
            Array.from(new Set(data.map((d) => d.section_name))),
          );
        }
      });
  }, [activeSong?.id, supabase]);

  if (loading) {
    return <PageSkeleton message="LOADING SOLO PLAYER..." variant="live" />;
  }

  if (tracksList.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-sm font-bold text-on-surface">
          Add songs to this playlist before playing.
        </p>
        <button
          type="button"
          onClick={() => router.push(toAppPath(`/library/${playlistId}`))}
          className="rounded-xl bg-primary px-5 py-3 text-xs font-black uppercase text-on-primary cursor-pointer"
        >
          Back to Playlist
        </button>
      </div>
    );
  }

  return (
    <div className="absolute inset-0 flex flex-col bg-[#f8f9fa] overflow-hidden select-none">
      {/* SOLO LIVE HEADER (Lobby & Multi-user Telemetry Disabled) */}
      <LiveHeader
        isSoloMode={true}
        isShuffleEnabled={isShuffleEnabled}
        onToggleShuffle={() => setIsShuffleEnabled((prev) => !prev)}
        activeSong={activeSong}
        activeDisplayKey={activeDisplayKey}
        localPresenceUser={soloUser}
        isPlayingFlow={isPlayingFlow}
        currentBeat={currentBeat}
        currentMeasureLength={currentMeasureLength}
        metronomeRefs={metronomeRefs}
        setIsSettingsModalOpen={setIsSettingsModalOpen}
        handleToggleFlowPlaybackState={handleToggleFlowPlaybackState}
        tracksList={tracksList}
        currentTrackIndex={currentTrackIndex}
        handleUserSelectTrackBadge={handleUserSelectTrackBadge}
        backdropProgressRef={backdropProgressRef}
        accentProgressBarRef={accentProgressBarRef}
        isSimplifiedMode={isSimplifiedMode}
        localClickVolume={localClickVolume}
        wakeUpAudioEngine={initAudioContext}
        metronomeSoundType={metronomeSoundType}
        activeSectionName={sections[currentSectionIndex]?.section_name || "---"}
        nextSectionName={
          sections
            .slice(currentSectionIndex + 1)
            .find((s) => !s.section_name.toLowerCase().startsWith("spacer"))
            ?.section_name || "END"
        }
        scrollContainerRef={trackScrollRefs.current[currentTrackIndex]}
        setIsChaptersModalOpen={setIsChaptersModalOpen}
        getGlobalTime={getGlobalTime}
      />

      {!isLyricsMode && (
        <div className="fixed top-3 right-16 z-30 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setIsTracksMode(false);
              setIsSimplifiedMode(false);
              setIsLyricsMode(true);
            }}
            className="px-2.5 py-1 rounded-lg bg-zinc-900/90 hover:bg-zinc-800 border border-white/15 text-zinc-100 text-[11px] font-extrabold uppercase tracking-wider shadow cursor-pointer transition-colors"
          >
            Lyrics
          </button>
        </div>
      )}
      {localClickOffset.showFeedback && (
        <ClickOffsetFeedback offsetMs={localClickOffset.offsetMs} />
      )}
      {controlFeedback.feedback && (
        <ControlFeedback feedback={controlFeedback.feedback} />
      )}
      {keyboardMidiControls.lightShowFeedback && (
        <ControlFeedback feedback={keyboardMidiControls.lightShowFeedback} />
      )}
      {keyboardMidiControls.isEqModeActive && (
        <EqualizerStatus
          presetName={keyboardMidiControls.presetName}
          error={
            keyboardMidiControls.midiError ??
            (keyboardMidiControls.outputNames.length === 0
              ? "No MIDI output detected."
              : null)
          }
          onShuffle={keyboardMidiControls.shuffle}
          onClose={keyboardMidiControls.toggleEqMode}
        />
      )}

      {/* VIEW ROUTER: Sheet (Default), Stack, Tracks, Lyrics */}
      {isLyricsMode ? (
        <div className="flex-1 w-full h-full relative flex flex-col bg-zinc-950 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2 border-b border-white/10 bg-zinc-950/90 z-20 shrink-0">
            <span className="text-[11px] font-black uppercase tracking-widest text-zinc-400">
              Lyrics View · {activeSong?.title || "Solo Track"}
            </span>
            <button
              type="button"
              onClick={() => setIsLyricsMode(false)}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold uppercase tracking-wider cursor-pointer transition-colors"
            >
              Exit Lyrics
            </button>
          </div>
          <LyricsView
            songAst={memoizedSongAstTree}
            sectionTimings={activeSong?.section_timings}
            currentSectionIndex={currentSectionIndex}
            activeLineIndex={activeLineIndex}
            activeRepeatIndex={activeRepeatIndex}
            lyricsFontSize={lyricsFontSize}
            onChangeLyricsFontSize={setLyricsFontSize}
            onSelectLine={(secIdx, lineIdx, repeatIdx = 0) => {
              activeRepeatIndexRef.current = repeatIdx;
              setActiveRepeatIndex(repeatIdx);
              jumpToSoloLine(currentTrackIndex, secIdx, lineIdx);
            }}
          />
        </div>
      ) : isSimplifiedMode ? (        <div className="flex-1 w-full h-full relative overflow-hidden bg-surface">
          <SimplifiedStackView
            setlistAst={memoizedSetlistAst.map((item, idx) =>
              idx === currentTrackIndex
                ? {
                    ...item,
                    ast: memoizedSongAstTree,
                    displayKey: activeDisplayKey,
                  }
                : item,
            )}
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
            handleSectionInteractiveSelection={
              handleSectionInteractiveSelection
            }
            handleUserSelectTrackBadge={handleUserSelectTrackBadge}
            showChords={showChords}
            lyricsFontSize={lyricsFontSize}
            onChangeLyricsFontSize={setLyricsFontSize}
            lineSpacing={lineSpacing}
            isPlayingFlow={isPlayingFlow}
          />
        </div>
      ) : isTracksMode ? (
        <div className="flex-1 flex flex-col w-full h-full relative overflow-hidden bg-[#09090b]">
          <TracksView
            isStemsLoading={isStemsLoading}
            midiZoomSteps={midiZoomSteps}
            activeSong={activeSong}
            sections={sections}
            songAst={memoizedSongAstTree}
            sectionStarts={beatMapRef.current.sectionStartBeats}
            sectionDurations={sections.map((_, i) =>
              Math.max(
                0,
                (beatMapRef.current.sectionStartBeats[i + 1] ??
                  beatMapRef.current.totalBeats) -
                  (beatMapRef.current.sectionStartBeats[i] ?? 0),
              ),
            )}
            totalBeats={beatMapRef.current.totalBeats}
            quarterBeatsPerMeasure={
              getTimelineMeter(activeSong?.section_timings)
                .quarterBeatsPerMeasure
            }
            activeSectionIndex={currentSectionIndex}
            queuedSectionIndex={
              queuedTrackIndex === currentTrackIndex ? queuedSectionIndex : null
            }
            activeLineIndex={activeLineIndex}
            playheadBeat={
              isPlayingFlow
                ? tracksPlayheadBeat
                : (explicitScrubBeat ??
                  beatMapRef.current.sectionStartBeats[currentSectionIndex] ??
                  0)
            }
            isPlaying={isPlayingFlow}
            tempo={activeSong?.tempo ?? 75}
            showChords={showChords}
            lyricsFontSize={lyricsFontSize}
            lineSpacing={lineSpacing}
            chordFormat={chordFormat}
            activeDisplayKey={activeDisplayKey}
            handleSectionInteractiveSelection={
              handleSectionInteractiveSelection
            }
            isMD={true}
            audioSource={audioSource}
            storedStems={storedStems}
            stemMixes={multitrack.mixes}
            stemWaveforms={multitrack.waveforms}
            onToggleStemMute={multitrack.toggleStemMute}
            onToggleStemSolo={multitrack.toggleStemSolo}
            onSetStemVolume={multitrack.setStemVolume}
            onChangeLyricsFontSize={setLyricsFontSize}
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
          setShowSyncBack={() => {}}
        />
      )}

      {/* SETTINGS & STAGE MIXER MODAL */}
      <SettingsModal
        loadedStems={storedStems}
        isSoloMode={true}
        audioSource={audioSource}
        onAudioSourceChange={(next) => {
          if (next === "youtube" && !isOnline) {
            openNoConnectionModal("YouTube playback");
            return;
          }
          if (isPlayingRef.current) executeLocalResetSequence();
          userExplicitlySelectedLocalRef.current = next === "local";
          savedAudioSourceRef.current = next;
          audioSourceRef.current = next;
          setAudioSource(next);
          if (stemUserId)
            void saveAudioSourcePreference(stemUserId, next).catch(() => {});
        }}
        isOnline={isOnline}
        openNoConnectionModal={openNoConnectionModal}
        multitrack={multitrack}
        songId={activeSong?.id}
        songTitle={activeSong?.title}
        userId={stemUserId}
        onStemsChanged={(updated) => {
          if (activeSong?.id) preloadedStemsRef.current.delete(activeSong.id);
          setStoredStems(updated);
          setStemCacheGen((g) => g + 1);
        }}
        onNoStemsFallbackToYoutube={() => {
          if (isOnline) {
            audioSourceRef.current = "youtube";
            setAudioSource("youtube");
          }
        }}
        isStemsLoading={isStemsLoading}
        midiBindings={keyboardMidiControls.preferences.mappings}
        learningActionId={keyboardMidiControls.learningAction}
        onStartMidiLearn={keyboardMidiControls.learnMidiAction}
        onClearMidiBinding={keyboardMidiControls.clearMidiMapping}
        onApplySmcStemPreset={keyboardMidiControls.applySmcStemPreset}
        midiError={keyboardMidiControls.midiError}
        isSettingsModalOpen={isSettingsModalOpen}
        setIsSettingsModalOpen={setIsSettingsModalOpen}
        localPresenceUser={soloUser}
        onlineUsers={[]}
        handleToggleMusicDirectorMode={() => {}}
        showChords={showChords}
        setShowChords={setShowChords}
        chordFormat={chordFormat}
        setChordFormat={setChordFormat}
        isSimplifiedMode={isSimplifiedMode}
        setIsSimplifiedMode={setIsSimplifiedMode}
        isTracksMode={isTracksMode}
        setIsTracksMode={setIsTracksMode}
        isLyricsMode={isLyricsMode}
        setIsLyricsMode={(val) => {
          if (val) {
            selectSoloViewMode("lyrics");
          } else {
            setIsLyricsMode(false);
          }
        }}
        // setIsSimplifiedMode={(val) => {
        //   if (val) {
        //     selectSoloViewMode("stack");
        //   } else {
        //     setIsSimplifiedMode(false);
        //   }
        // }}
        // setIsTracksMode={(val) => {
        //   if (val) {
        //     selectSoloViewMode("tracks");
        //   } else {
        //     setIsTracksMode(false);
        //   }
        // }}        
        metronomeSoundType={metronomeSoundType}
        setMetronomeSoundType={setMetronomeSoundType}
        lineSpacing={lineSpacing}
        setLineSpacing={setLineSpacing}
        lyricsFontSize={lyricsFontSize}
        setLyricsFontSize={setLyricsFontSize}
        isMetronomeSoundEnabled={isMetronomeSoundEnabled}
        setIsMetronomeSoundEnabled={setIsMetronomeSoundEnabled}
        localClickVolume={localClickVolume}
        setLocalClickVolume={setLocalClickVolume}
        guideVolume={guideVolume}
        setGuideVolume={setGuideVolume}
        mixerMutes={mixerMutes}
        setMixerMutes={setMixerMutes}
        mixerSolos={mixerSolos}
        setMixerSolos={setMixerSolos}
        onToggleMixerMute={(ch) => toggleMixerMute(ch, activeMixerBusChannels)}
        onToggleMixerSolo={(ch) => toggleMixerSolo(ch, activeMixerBusChannels)}
        activeSong={activeSong}
        isYoutubeSyncEnabled={isYoutubeSyncEnabled}
        setIsYoutubeSyncEnabled={setIsYoutubeSyncEnabled}
        youtubeVolume={youtubeVolume}
        setYoutubeVolume={setYoutubeVolume}
        isClickGuideHardPannedRight={isClickGuideHardPannedRight}
        setIsClickGuideHardPannedRight={setIsClickGuideHardPannedRight}
        canEditSong={canEditSong}
        isPlayingFlow={isPlayingFlow}
        router={router}
        handleOpenTransposerModal={() => setIsTransposerOpen(true)}
        setIsStructureModalOpen={setIsStructureModalOpen}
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
          onScan: () => {
            void keyboardMidiControls.scanMidiDevices();
          },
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

      {/* STRUCTURE & TRANSPOSER MODALS */}
      <StructureEditorModal
        isStructureModalOpen={isStructureModalOpen}
        setIsStructureModalOpen={setIsStructureModalOpen}
        isSavingStructure={isSavingStructure}
        sections={sections}
        originalStructure={
          tracksList[currentTrackIndex]?.original_structure || []
        }
        onReset={() => {
          void persistSoloStructure([
            ...(tracksList[currentTrackIndex]?.original_structure || []),
          ]);
        }}
        draggedSectionIndex={draggedSectionIndex}
        setDraggedSectionIndex={setDraggedSectionIndex}
        dragOverIndex={dragOverIndex}
        setDragOverIndex={setDragOverIndex}
        handleModalSectionDrop={(idx) => {
          if (
            isSavingStructure ||
            draggedSectionIndex === null ||
            draggedSectionIndex === idx
          )
            return;
          const working = [...sections];
          working.splice(idx, 0, working.splice(draggedSectionIndex, 1)[0]);
          setDragOverIndex(null);
          setDraggedSectionIndex(null);
          void persistSoloStructure(working);
        }}
        handleModalSectionRemoveItem={(idx) => {
          if (isSavingStructure || sections.length <= 1) return;
          void persistSoloStructure(sections.filter((_, i) => i !== idx));
        }}
        setIsAddBlockModalOpen={setIsAddBlockModalOpen}
        saveError={structureSaveError}
      />

      <AddBlockModal
        isAddBlockModalOpen={isAddBlockModalOpen}
        setIsAddBlockModalOpen={setIsAddBlockModalOpen}
        availableSectionNames={availableSongSections}
        handleModalAppendNewSectionItem={async (name) => {
          if (!activeSong || isSavingStructure) return;
          let content: string =
            sections.find((s) => s.section_name === name)?.content ?? "";
          if (!content.trim()) {
            const { data } = await supabase
              .from("song_sections")
              .select("content")
              .eq("song_id", activeSong.id)
              .eq("section_name", name)
              .maybeSingle();
            content = data?.content || " ";
          }
          await persistSoloStructure([
            ...sections,
            { id: `local-${Date.now()}`, section_name: name, content },
          ]);
        }}
      />

      <TransposerModal
        isTransposerOpen={isTransposerOpen}
        setIsTransposerOpen={setIsTransposerOpen}
        activeSong={activeSong}
        modalRoot={modalRoot}
        setModalRoot={setModalRoot}
        modalAccidental={modalAccidental}
        setModalAccidental={setModalAccidental}
        handleCommitTranspositionSave={async (e) => {
          e.preventDefault();
          if (!activeSong) return;
          const formatted = `${modalRoot}${modalAccidental}${
            activeSong.original_key.endsWith("m") ? "m" : ""
          }`;
          setActiveDisplayKey(formatted);
          setIsTransposerOpen(false);
          const track = tracksListRef.current[currentTrackIndexRef.current];
          setTracksList((prev) =>
            prev.map((t, idx) =>
              idx === currentTrackIndex ? { ...t, custom_key: formatted } : t,
            ),
          );
          executeLocalResetSequence();
          if (track?.id) {
            await supabase
              .from("user_playlist_songs")
              .update({ custom_key: formatted })
              .eq("id", track.id);
          }
        }}
      />

      {/* SONG CHAPTERS MODAL */}
      {isChaptersModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[300000] flex items-end md:items-center justify-center md:p-4 animate-in fade-in duration-150">
          <div className="bg-surface-container rounded-t-3xl md:rounded-[2rem] shadow-2xl border-t border-x md:border border-outline-variant/30 w-full max-w-md flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between p-5 border-b border-outline-variant/20 shrink-0">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[20px] text-on-surface-variant">
                  format_list_bulleted
                </span>
                <h3 className="font-black text-[16px] text-on-surface">
                  Song Chapters
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsChaptersModalOpen(false)}
                className="w-8 h-8 rounded-full bg-surface-container-high hover:bg-surface-bright text-on-surface-variant flex items-center justify-center border border-outline-variant/30 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar p-3 flex flex-col gap-1.5 pb-safe">
              {songSegments.length === 0 ? (
                <div className="p-8 text-center text-outline italic">
                  No chapters available for this arrangement.
                </div>
              ) : (
                songSegments.map((seg, idx) => {
                  const isActive = currentSectionIndex === seg.sectionIndex;
                  return (
                    <div
                      key={`chap-${idx}`}
                      onClick={() => {
                        handleSectionInteractiveSelection(seg.sectionIndex);
                        setIsChaptersModalOpen(false);
                      }}
                      className={`flex items-center justify-between p-3 rounded-xl cursor-pointer transition-colors border ${
                        isActive
                          ? "bg-primary/10 border-primary/30"
                          : "bg-surface-container border-transparent hover:bg-surface-container-high"
                      }`}
                    >
                      <div className="flex flex-col min-w-0 flex-1">
                        <span
                          className={`font-bold text-[14px] truncate ${
                            isActive ? "text-primary" : "text-on-surface"
                          }`}
                        >
                          {seg.label}
                        </span>
                        <span className="font-mono text-[11px] text-on-surface-variant tracking-widest mt-0.5">
                          {formatTime(seg.start)}
                        </span>
                      </div>
                      <span className="material-symbols-outlined text-[18px] text-primary">
                        {isActive ? "equalizer" : "play_arrow"}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      <div className="fixed bottom-0 right-0 w-[200px] h-[200px] opacity-[0.001] pointer-events-none -z-50 overflow-hidden">
        <div id="yt-live-player-container"></div>
      </div>
    </div>
  );
}