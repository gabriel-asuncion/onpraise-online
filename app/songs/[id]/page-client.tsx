"use client";

import React, { useCallback, useEffect, useEffectEvent, useState, useRef, useMemo } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "../../../utils/supabase/client";
import { useEngine } from "../../context/EngineContext"; 
import PageSkeleton from '../../../components/PageSkeleton';
import { getOfflineSong } from "../../../lib/offline-db";
import { resolveSongAudioStems, type StoredAudioStem } from "../../../lib/offline-audio";
import { shouldUseLocalStems, getSavedAudioSource, refreshSavedAudioSource, resolveEffectiveAudioSource, saveAudioSourcePreference, type AudioSourceMode } from "../../../lib/audio-source-preference";
import { groupStemSlots, type StemSlot } from "../../../lib/stem-slots";
import { useOnlineStatus } from "../../context/NetworkContext";
import { useMultitrackEngine } from "../../../hooks/useMultitrackEngine";

import { useTimesync } from '../../../hooks/useTimesync';
import { useWakeLock } from "../../setlists/[id]/live/hooks/useWakeLock";
import { useWebAudioEngine } from "../../setlists/[id]/live/hooks/useWebAudioEngine";
import { useLocalPreferences } from "../../setlists/[id]/live/hooks/useLocalPreferences";
import { useYouTubeSync } from "../../setlists/[id]/live/hooks/useYouTubeSync";
import { useHardwareClock } from "../../setlists/[id]/live/hooks/useHardwareClock";
import { useKeyboardMidiControls, type ControlActionId, type ControlActions, type MixerLedActionId } from "../../setlists/[id]/live/hooks/useKeyboardMidiControls";
import { STEM_MIDI_ACTION_GROUPS } from "../../setlists/[id]/live/hooks/midiProfiles";
import { useControlFeedback } from "../../setlists/[id]/live/hooks/useControlFeedback";
import { getMetronomePulse, getMetronomeStep } from "../../../lib/metronome";
import { useRouteId } from "../../../lib/use-route-id";
import { useNativePlaybackGuard } from "../../../lib/native-playback";

import { LiveHeader } from "../../setlists/[id]/live/components/LiveHeader";
import { EqualizerStatus } from "../../setlists/[id]/live/components/EqualizerStatus";
import { ClickOffsetFeedback } from "../../setlists/[id]/live/components/ClickOffsetFeedback";
import { ControlFeedback } from "../../setlists/[id]/live/components/ControlFeedback";
import { SimplifiedStackView } from "../../setlists/[id]/live/components/SimplifiedStackView";
import { StandardSheetView } from "../../setlists/[id]/live/components/StandardSheetView";
import { TracksView } from "../../setlists/[id]/live/components/TracksView";
import { LyricsView } from "../../setlists/[id]/live/components/LyricsView";
import { SettingsModal } from "../../setlists/[id]/live/components/SettingsModal";import { TransposerModal } from "../../setlists/[id]/live/components/TransposerModal";
import { ZenMovableFAB } from "../../setlists/[id]/live/components/ZenMovableFAB";

import { CompiledSectionToken, CompiledBeatMap, ArrangementSection, SongRecord, ParsedLineToken, ParsedWordToken } from "../../setlists/[id]/live/types/setlist";
import {
  compileTimelineBeatMap,
  getNextTimelineBeat,
  getTimelineCalloutEvents,
  getTimelineLineStartBeat,
  getTimelinePosition,
  getTimelineMeasureBeat,
  getTimelineMeter,
  getYoutubeStartBeat,
  getYoutubeTimeForTimeline
} from "../../setlists/[id]/live/utils/timeline";
import { CHROMATIC_SCALE, transposeBracketContent, normalizeKeyNote, transposeDisplayKey } from "../../setlists/[id]/live/utils/music-math";
import { normalizeSectionNameToAudioFile } from "../../setlists/[id]/live/utils/setlist-helpers"; 

// ✅ SURGICAL ADDITION: Timeline Segment Models & Color Engine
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

export default function SoloPracticeRoomPage() {
  const router = useRouter();
  const songId = useRouteId();

  const { getGlobalTime: getTimesyncTime } = useTimesync();
  const { activeRole, realUserId } = useEngine();
  const { isOnline, openNoConnectionModal } = useOnlineStatus();
  useWakeLock();
  
  const { initAudioContext, fetchAndDecodeAudio, playZeroLatencyAudio, playFallbackMetronomeClick, playGuideCue, playScheduledGuideCue, getAudioContext, cancelFutureAudio, setAudioPanRight, setGuideCueVolume } = useWebAudioEngine();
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
  const [localAudioError, setLocalAudioError] = useState<string | null>(null);
  const audioSourceRef = useRef<"youtube" | "local">("youtube");
  const localClockRef = useRef<{
    audioTime: number; globalTime: number;
    sourceStartAt?: number; sourceOffset?: number; sourceGlobalTime?: number;
  } | null>(null);
  const startRevisionRef = useRef(0);
  const getGlobalTime = useCallback(() => {
    const anchor = localClockRef.current;
    const context = getAudioContext();
    if (!anchor || !context) return getTimesyncTime();
    if (anchor.sourceStartAt !== undefined && anchor.sourceOffset !== undefined &&
        anchor.sourceGlobalTime !== undefined && context.currentTime >= anchor.sourceStartAt) {
      const engine = multitrack.getEngine();
      if (engine.isPlaying) return anchor.sourceGlobalTime + (engine.currentTimeSeconds - anchor.sourceOffset) * 1000;
    }
    return anchor.globalTime + (context.currentTime - anchor.audioTime) * 1000;
  }, [getAudioContext, getTimesyncTime, multitrack.getEngine]);
  
  const {
    lyricsFontSize, setLyricsFontSize, showChords, setShowChords, chordFormat, setChordFormat,
    isSimplifiedMode, setIsSimplifiedMode, isTracksMode, setIsTracksMode, lineSpacing, setLineSpacing,
    isMetronomeSoundEnabled, setIsMetronomeSoundEnabled, isMetronomeSoundEnabledRef,
    isDoubleMetronomeEnabled, setIsDoubleMetronomeEnabled, isDoubleMetronomeEnabledRef,
    localClickVolume, setLocalClickVolume, localClickVolumeRef,
    guideVolume, setGuideVolume, guideVolumeRef,
    youtubeVolume, setYoutubeVolume, youtubeVolumeRef,
    mixerMutes, setMixerMutes, mixerSolos, setMixerSolos,
    toggleMixerMute, toggleMixerSolo,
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

  const [loading, setLoading] = useState(true);
  const [activeSong, setActiveSong] = useState<SongRecord | null>(null);
  const [sections, setSections] = useState<ArrangementSection[]>([]);
  const [timelineDurationsBySectionId, setTimelineDurationsBySectionId] = useState<Record<string, number>>({});
  const [activeDisplayKey, setActiveDisplayKey] = useState<string>("C");
  
  const activeSongRef = useRef<SongRecord | null>(null);
  const sectionsRef = useRef<ArrangementSection[]>([]);

  const localPresenceUser = { id: "solo_local", isMD: true, name: "You" };
  const localPresenceUserRef = useRef<any>(localPresenceUser);

  const controlFeedback = useControlFeedback();
  const [midiZoomSteps, setMidiZoomSteps] = useState(0);
  const displayKeyRef = useRef(activeDisplayKey);
  useEffect(() => { displayKeyRef.current = activeDisplayKey; }, [activeDisplayKey]);
  const localClickOffsetMsRef = localClickOffset.offsetMsRef;
  // ✅ SURGICAL FIX: Force window scroll to top on mount to reset the Global Bottom Nav state!
  useEffect(() => {
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      // Dispatch a manual upward scroll event to force the nav bar to un-hide itself
      window.dispatchEvent(new CustomEvent("onpraise-scroll", { detail: false }));
    }
  }, []);

  useEffect(() => {
    if (isMetronomeSoundEnabledRef) {
      isMetronomeSoundEnabledRef.current = isMetronomeSoundEnabled;
    }
  }, [isMetronomeSoundEnabled, isMetronomeSoundEnabledRef]);

  useEffect(() => {
    if (localClickVolumeRef) {
      localClickVolumeRef.current = localClickVolume;
    }
  }, [localClickVolume, localClickVolumeRef]);
  
  const [isTestingSync, setIsTestingSync] = useState<boolean>(false);
  const [testVisualBeat, setTestVisualBeat] = useState<number>(1);

  const [currentMeasureLength, setCurrentMeasureLength] = useState<number>(4);
  const lastVisualMeasureLengthRef = useRef<number>(4);

  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState<boolean>(false); 
  const [isTransposerOpen, setIsTransposerOpen] = useState(false);
  const [modalRoot, setModalRoot] = useState("G");
  const [modalAccidental, setModalAccidental] = useState<"" | "#" | "b">("");

  const [isZenMode, setIsZenMode] = useState<boolean>(false);
  const [isLyricsMode, setIsLyricsMode] = useState<boolean>(false);
  const zenOverlayRef = useRef<HTMLDivElement | null>(null);
  const [isPlayingFlow, setIsPlayingFlow] = useState(false);
  useNativePlaybackGuard("solo-song", isPlayingFlow);
  useEffect(() => {
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("onpraise-playmode", { detail: isPlayingFlow }));
    return () => { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("onpraise-playmode", { detail: false })); };
  }, [isPlayingFlow]);
  const [midiBeatLight, setMidiBeatLight] = useState<number | null>(null);
  const [currentSectionIndex, setCurrentSectionIndex] = useState<number>(0);
  const [currentBeat, setCurrentBeat] = useState<number>(1);
  const [tracksPlayheadBeat, setTracksPlayheadBeat] = useState(0);
  const [explicitScrubBeat, setExplicitScrubBeat] = useState<number | null>(null);
  const [activeLineIndex, setActiveLineIndex] = useState<number>(0);
  const [showSyncBack, setShowSyncBack] = useState<boolean>(false);

  const currentTrackIndex = 0;
  const currentTrackIndexRef = useRef(0);
  const [playingTrackIndex, setPlayingTrackIndex] = useState<number>(0);
  const [queuedSectionIndex, setQueuedSectionIndex] = useState<number | null>(null);
  const [chapterDragIndex, setChapterDragIndex] = useState<number | null>(null);
  const [chapterDropIndex, setChapterDropIndex] = useState<number | null>(null);
  const chapterDragRef = useRef<{ pointerId: number; fromIndex: number; toIndex: number; startY: number; active: boolean } | null>(null);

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
  const pendingQuantizedJumpRef = useRef<{ trackIndex: number; sectionIndex: number; jumpTime: number } | null>(null);
  const isYtBackingTrackStartRef = useRef<boolean>(false);
  const activeLineIndexRef = useRef<number>(0);
  const isPlayingRef = useRef(false);
  const currentSectionIndexRef = useRef(0);
  const sectionStartTimeRef = useRef<number>(0);
  const pauseOffsetMsRef = useRef<number>(0);
  const animationFrameRef = useRef<number | null>(null);
  const audioContextStartTimeRef = useRef<number | null>(null);
  const mediaSyncOffsetMsRef = useRef(0);
  const audioContextResumePromiseRef = useRef<Promise<void> | null>(null);
  const astTreeRef = useRef<CompiledSectionToken[]>([]);
  const mdSectionStartTimeRef = useRef<number | null>(null);
  const youtubeStartTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingYoutubeSyncRef = useRef<{
    sectionIndex: number;
    sectionStartTime: number;
    mode: "start" | "explicit-jump";
  } | null>(null);
  const pendingYoutubeStartRef = useRef<{
    sectionIndex: number;
    exactBeat: number | null;
    expectedYoutubeTime: number;
    commandInFlight: boolean;
    commandIssued: boolean;
  } | null>(null);
  const youtubePlaybackStartedHandlerRef = useRef<(currentTimeSeconds: number) => void>(() => {});
  const youtubePlaybackErrorHandlerRef = useRef<() => void>(() => {});
  const beginYoutubeBackedStartRef = useRef<() => void>(() => {});
  const lastBeatRef = useRef<number>(1);

  const backdropProgressRef = useRef<HTMLDivElement | null>(null);
  const accentProgressBarRef = useRef<HTMLDivElement | null>(null);
  const simplifiedProgressBarRef = useRef<HTMLDivElement | null>(null);
  
  
  // ✅ EXACT MATCH: Uses the exact array structure as the Live Page to guarantee the internal refs attach properly[cite: 5]
  const mockedSoloTrackList = useMemo(() => activeSong ? [{ id: "solo", songs: activeSong, custom_key: activeDisplayKey, custom_structure: sections }] : [], [activeSong, activeDisplayKey, sections]);
  
  const trackScrollRefs = useRef<React.MutableRefObject<HTMLDivElement | null>[]>([]);
  if (trackScrollRefs.current.length !== mockedSoloTrackList.length) {
    trackScrollRefs.current = mockedSoloTrackList.map((_, i) => trackScrollRefs.current[i] || { current: null });
  }

  const trackSectionRefs = useRef<React.MutableRefObject<{ [key: string]: HTMLDivElement | null }>[]>([]);
  if (trackSectionRefs.current.length !== mockedSoloTrackList.length) {
    trackSectionRefs.current = mockedSoloTrackList.map((_, i) => trackSectionRefs.current[i] || { current: {} });
  }
  
  const metronomeRefs = useRef<(HTMLDivElement | null)[]>([null, null, null, null]);
  useEffect(() => {
    let active = true;
    async function fetchSoloSong() {
      if (!realUserId) {
        setLoading(false);
        return;
      }
      if (!songId) return;
      const withTimeout = <T,>(promise: PromiseLike<T>, ms: number, label: string): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error(`${label} timed out.`)), ms);
          Promise.resolve(promise).then(
            (value) => {
              window.clearTimeout(timer);
              resolve(value);
            },
            (err) => {
              window.clearTimeout(timer);
              reject(err);
            },
          );
        });

      let song;
      if (!isOnline) {
        song = await withTimeout(getOfflineSong(songId, realUserId), 6000, "Offline song lookup");
      } else {
        const result = await withTimeout(
          supabase
            .from('songs')
            .select('*, song_sections(*)')
            .eq('id', songId)
            .single(),
          15000,
          "Song fetch",
        );
        if (result.error) throw result.error;
        song = result.data;
      }
      if (!active) return;
        
      if (song) {
        setActiveSong(song);
        setActiveDisplayKey(song.original_key || song.key_signature || "C");
        activeSongRef.current = song;

        let parsedSections: any[] = [];
        let timelineMetadata: unknown = song.section_timings?.["__timeline"];
        if (typeof timelineMetadata === "string") {
          try {
            timelineMetadata = JSON.parse(timelineMetadata);
          } catch {
            timelineMetadata = null;
          }
        }
        const savedDurations = timelineMetadata && typeof timelineMetadata === "object"
          ? (timelineMetadata as Record<string, unknown>).durationBeats
          : null;
        
        if (Array.isArray(savedDurations) && song.song_sections?.length === savedDurations.length) {
           const timelineSections = song.song_sections as Array<{
             id: string;
             section_name: string;
             content: string | null;
             sequence_order?: number;
           }>;
           parsedSections = [...timelineSections]
             .sort((left, right) => (Number(left.sequence_order) || 0) - (Number(right.sequence_order) || 0))
             .map((section) => ({
               id: section.id,
               section_name: section.section_name,
               content: section.content || "",
             }));
        } else if (song.default_structure && Array.isArray(song.default_structure) && song.default_structure.length > 0) {
           parsedSections = song.default_structure.map((ds: any, index: number) => {
              const matchedText = song.song_sections?.find((ss: any) => ss.section_name === ds.section_name);
              return { ...ds, id: ds.id || matchedText?.id || `default-${index}`, content: ds.content || matchedText?.content || "" };
           });
        } else if (song.song_sections && song.song_sections.length > 0) {
           parsedSections = song.song_sections.map((ss: any) => ({
              id: ss.id, section_name: ss.section_name, content: ss.content
           }));
        }

        setSections(parsedSections);
        sectionsRef.current = parsedSections;
        setTimelineDurationsBySectionId(
          Object.fromEntries(
            parsedSections.flatMap((section, index) => {
              const duration = Array.isArray(savedDurations) ? Number(savedDurations[index]) : NaN;
              return Number.isFinite(duration) && duration > 0 ? [[section.id, duration]] : [];
            }),
          ),
        );

        const uniqueFiles = new Set<string>();
        parsedSections.forEach((section: any) => {
          const fileName = normalizeSectionNameToAudioFile(section.section_name);
          if (fileName) uniqueFiles.add(fileName);
        });
        getTimelineCalloutEvents(song.section_timings).forEach((event) => {
          if (event.fileKey) uniqueFiles.add(event.fileKey);
        });
        uniqueFiles.forEach(fileName => fetchAndDecodeAudio(`/sound_files/${encodeURIComponent(fileName)}.wav`, fileName));

        if (isOnline && song.youtube_url && song.youtube_url.trim() !== "") {
          setIsYoutubeSyncEnabled(true);
        }
        
        setLoading(false);
      } else {
        openNoConnectionModal("This song");
        router.replace("/songs");
      }
    }
    void fetchSoloSong().catch((error: unknown) => {
      console.error("Could not load the song.", error);
      if (active) {
        openNoConnectionModal("Loading this song");
        router.replace("/songs");
      }
    });
    return () => { active = false; };
  }, [songId, realUserId, isOnline, openNoConnectionModal, router]);

  useEffect(() => {
    if (!isOnline) setIsYoutubeSyncEnabled(false);
  }, [isOnline, setIsYoutubeSyncEnabled]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const sounds = ["blip", "bell", "block", "glass"];
      sounds.forEach(snd => {
        fetchAndDecodeAudio(`/sound_files/metronome_${snd}_1.wav`, `metronome_${snd}_1`);
        fetchAndDecodeAudio(`/sound_files/metronome_${snd}_2.wav`, `metronome_${snd}_2`);
      });
    }
  }, []);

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
      const targetLine = activeContainer?.querySelector(`#${activeLineId}`) || document.getElementById(activeLineId);
      
      if (targetLine) {
        if ((window as any)._autoScrollTimeout) clearTimeout((window as any)._autoScrollTimeout);
        isAutoScrollingRef.current = true;
        targetLine.scrollIntoView({ behavior: "smooth", block: "center" });
        (window as any)._autoScrollTimeout = setTimeout(() => { isAutoScrollingRef.current = false; }, 550); 
      }
    }
  }, [activeLineIndex, currentSectionIndex, isPlayingFlow, showSyncBack, currentTrackIndex, isSimplifiedMode, isTracksMode]);

  useEffect(() => {
    let reqId: number;
    const testAudioRef = { current: 1 };
    const testVisualRef = { current: 1 };
    
    if (isTestingSync) {
      initAudioContext();
      const startTime = performance.now();
      const tick = (timestamp: number) => {
        const elapsed = timestamp - startTime;
        const audioBeat = Math.floor(elapsed / 500) % 4 + 1; 
        if (audioBeat !== testAudioRef.current) {
           testAudioRef.current = audioBeat;
          
        }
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
  }, [isTestingSync, audioLatencyOffsetMs, isMetronomeSoundEnabled]);

  useEffect(() => { if (!isSettingsModalOpen) setIsTestingSync(false); }, [isSettingsModalOpen]);

  const updateMetronomeUI = (activeBeat: number, isPlaying: boolean, measureLength: number = 4, absoluteBeat?: number) => {
    if ((isTracksMode || isPlaying) && absoluteBeat !== undefined) setTracksPlayheadBeat(absoluteBeat);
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

    if (isZenMode && zenOverlayRef.current && isPlaying) {
      const isDownbeat = activeBeat === 1; 
      const flashColor = isDownbeat ? 'rgba(250, 186, 55, 0.45)' : 'rgba(37, 99, 235, 0.25)'; 
      const overlay = zenOverlayRef.current;
      overlay.style.transition = 'none';
      overlay.style.opacity = '1';
      overlay.style.boxShadow = `inset 0 0 120px 20px ${flashColor}, inset 0 0 30px 10px ${flashColor}`;
      void overlay.offsetWidth; 
      overlay.style.transition = 'opacity 0.6s ease-out';
      overlay.style.opacity = '0';
    }
  };


  const beatMapRef = useRef<CompiledBeatMap>({ totalBeats: 0, nodes: [], sectionStartBeats: [] });

  function executeStartSequence(isYtSource: boolean = false) {
    if (isPlayingRef.current || pendingYoutubeStartRef.current) return;
    let activeYtSource = isYtSource;
    if (audioSourceRef.current === "local" && !localStemsAvailable) {
      if (isOnline && isYoutubeSyncEnabled && !!youtubeVideoId) {
        activeYtSource = true;
        applyEffectiveSource("youtube");
      } else {
        setLocalAudioError("Add or reconnect audio stems before starting local playback.");
        return;
      }
    }
    const revision = ++startRevisionRef.current;
    setLocalAudioError(null);
    const audioReady = resumeAudioContextForPlayback();
    isYtBackingTrackStartRef.current = activeYtSource; 
    playingTrackIndexRef.current = 0;
    setPlayingTrackIndex(0);
    playingSongRef.current = activeSongRef.current;
    playingSectionsRef.current = sectionsRef.current;
    const sectionIndex = currentSectionIndexRef.current;
    const songForStart = activeSongRef.current;
    const exactBeat = explicitScrubBeat ?? (
      sectionIndex === 0
        ? getYoutubeStartBeat(songForStart?.tempo || 75, songForStart?.youtube_sync_offset_ms || 0)
        : null
    );
    const sectionStartBeat = beatMapRef.current.sectionStartBeats[sectionIndex] || 0;
    const beatDurationMs = 60000 / (songForStart?.tempo || 75);
    setExplicitScrubBeat(null);

    if (activeYtSource) {
      const offsetMs = songForStart?.youtube_sync_offset_ms || 0;
      const expectedYoutubeTime = exactBeat !== null
        ? getYoutubeTimeForTimeline(exactBeat, 0, songForStart?.tempo || 75, offsetMs)
        : sectionIndex === 0
          ? 0
          : getYoutubeTimeForTimeline(sectionStartBeat, 0, songForStart?.tempo || 75, offsetMs);
      pendingYoutubeStartRef.current = {
        sectionIndex,
        exactBeat,
        expectedYoutubeTime,
        commandInFlight: false,
        commandIssued: false
      };
      void audioReady.then(() => beginYoutubeBackedStart()).catch((error) => {
        console.error("Could not resume audio before starting playback.", error);
        pendingYoutubeStartRef.current = null;
        if (!isPlayingRef.current) isYtBackingTrackStartRef.current = false;
        ytPlayerRef.current?.pauseVideo?.();
      });
      return;
    }

    void audioReady.then(() => {
      if (revision !== startRevisionRef.current) return;
      if (audioSourceRef.current === "local") {
        const context = getAudioContext();
        if (!context) throw new Error("Web Audio is unavailable.");
        localClockRef.current = { audioTime: context.currentTime, globalTime: getTimesyncTime() };
      }
      const currentGlobalTime = getGlobalTime();
      const localLeadMs = audioSourceRef.current === "local" ? 65 : 0;
      const currentStartTimestamp = exactBeat === null
        ? currentGlobalTime + localLeadMs
        : currentGlobalTime + localLeadMs - (exactBeat - sectionStartBeat) * beatDurationMs;
      completeSoloStart(sectionIndex, currentStartTimestamp, false, exactBeat);
    }).catch((error) => {
      console.error("Could not resume audio before starting playback.", error);
      setLocalAudioError(error instanceof Error ? error.message : "Could not start audio.");
      localClockRef.current = null;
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

  function completeSoloStart(
    sectionIndex: number,
    startTimestamp: number,
    isYtSource: boolean,
    exactStartBeat?: number | null,
    audioAnchor?: { audioTime: number; absoluteBeat: number }
  ) {
    pendingYoutubeStartRef.current = null;
    setExplicitScrubBeat(null);
    isYtBackingTrackStartRef.current = isYtSource;
    playingTrackIndexRef.current = 0;
    setPlayingTrackIndex(0);
    playingSongRef.current = activeSongRef.current;
    playingSectionsRef.current = sectionsRef.current;
    mdSectionStartTimeRef.current = startTimestamp;
    isPlayingRef.current = true;
    setIsPlayingFlow(true);
    executeJumpNow(
      0,
      sectionIndex,
      startTimestamp,
      true,
      isYtSource && !audioAnchor ? "start" : undefined,
      exactStartBeat,
      audioAnchor
    );
  }

  function fallbackToAudioOnlyStart(pendingStart: { sectionIndex: number; exactBeat: number | null }) {
    void (audioContextResumePromiseRef.current ?? resumeAudioContextForPlayback()).then(() => {
      if (pendingYoutubeStartRef.current !== pendingStart) return;
      const sectionStartBeat = beatMapRef.current.sectionStartBeats[pendingStart.sectionIndex] || 0;
      const beatDurationMs = 60000 / (activeSongRef.current?.tempo || 75);
      const currentGlobalTime = getGlobalTime();
      const startTimestamp = pendingStart.exactBeat === null
        ? currentGlobalTime
        : currentGlobalTime - (pendingStart.exactBeat - sectionStartBeat) * beatDurationMs;
      completeSoloStart(pendingStart.sectionIndex, startTimestamp, false, pendingStart.exactBeat);
    }).catch((error) => {
      console.error("Could not start the audio-only playback fallback.", error);
      pendingYoutubeStartRef.current = null;
      isYtBackingTrackStartRef.current = false;
    });
  }

  async function beginYoutubeBackedStart() {
    if (!pendingYoutubeStartRef.current || !isYtPlayerReadyRef.current) return;
    const pendingStart = pendingYoutubeStartRef.current;
    if (pendingStart.commandInFlight || pendingStart.commandIssued) return;
    pendingStart.commandInFlight = true;
    try {
      await (audioContextResumePromiseRef.current ?? resumeAudioContextForPlayback());
    } catch (error) {
      pendingStart.commandInFlight = false;
      console.error("Could not resume audio before YouTube playback.", error);
      pendingYoutubeStartRef.current = null;
      if (!isPlayingRef.current) isYtBackingTrackStartRef.current = false;
      return;
    }

    if (pendingYoutubeStartRef.current !== pendingStart) return;
    const audioContext = getAudioContext();
    if (!audioContext || audioContext.state !== "running") {
      pendingStart.commandInFlight = false;
      console.error("AudioContext is not running before YouTube playback starts.");
      pendingYoutubeStartRef.current = null;
      if (!isPlayingRef.current) isYtBackingTrackStartRef.current = false;
      return;
    }

    const player = ytPlayerRef.current;
    if (!player || typeof player.seekTo !== "function" || typeof player.playVideo !== "function") {
      pendingStart.commandInFlight = false;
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
        if (pendingYoutubeStartRef.current !== pendingStart) return;
        try {
          player.playVideo?.();
          if (player.getPlayerState?.() === 1) {
            handleYoutubePlaybackStarted(player.getCurrentTime?.() ?? expectedYoutubeTime);
          }
        } catch (error) {
          console.warn("Could not start the optional YouTube player.", error);
          fallbackToAudioOnlyStart(pendingStart);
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
      fallbackToAudioOnlyStart(pendingStart);
    } finally {
      pendingStart.commandInFlight = false;
    }
  }

  function handleYoutubePlaybackStarted(currentTimeSeconds: number) {
    const pendingStart = pendingYoutubeStartRef.current;
    if (!pendingStart || !Number.isFinite(currentTimeSeconds)) return;
    try {
      const audioContext = getAudioContext();
      if (!audioContext || audioContext.state !== "running") {
        throw new Error("AudioContext is not running when YouTube playback begins.");
      }
      if (pendingYoutubeStartRef.current !== pendingStart) return;

      if (Math.abs(currentTimeSeconds - pendingStart.expectedYoutubeTime) > 0.35) {
        ytPlayerRef.current?.seekTo?.(pendingStart.expectedYoutubeTime, true);
        return;
      }

      if (Math.abs(currentTimeSeconds - pendingStart.expectedYoutubeTime) > 0.35) {
        ytPlayerRef.current?.seekTo?.(pendingStart.expectedYoutubeTime, true);
        return;
      }

      if (Math.abs(currentTimeSeconds - pendingStart.expectedYoutubeTime) > 0.35) {
        ytPlayerRef.current?.seekTo?.(pendingStart.expectedYoutubeTime, true);
        return;
      }

      const song = activeSongRef.current;
      if (!song) throw new Error("The active song is unavailable.");
      const actualYoutubeTime = currentTimeSeconds;
      const audioTime = audioContext.currentTime;
      const globalTime = getGlobalTime();
      const offsetMs = song.youtube_sync_offset_ms || 0;
      const beatDurationMs = 60000 / (song.tempo || 75);
      const sectionStartBeat = beatMapRef.current.sectionStartBeats[pendingStart.sectionIndex] || 0;

      const absoluteBeat = ((actualYoutubeTime * 1000) - offsetMs) / beatDurationMs;

      const sectionElapsedMs = (absoluteBeat - sectionStartBeat) * beatDurationMs;
      const startTimestamp = globalTime - sectionElapsedMs;
      const audioAnchor = { audioTime, absoluteBeat };

      pendingYoutubeStartRef.current = null;
      completeSoloStart(pendingStart.sectionIndex, startTimestamp, true, pendingStart.exactBeat, audioAnchor);
    } catch (error) {
      console.error("Could not anchor the metronome to YouTube playback.", error);
      fallbackToAudioOnlyStart(pendingStart);
    }
  }

  function handleYoutubePlaybackError() {
    const pendingStart = pendingYoutubeStartRef.current;
    if (pendingStart) {
      fallbackToAudioOnlyStart(pendingStart);
    }
  }

  const {
    youtubeVideoId, isYtPlayerReady,
    ytPlayerRef, isYtPlayerReadyRef, isYtBufferingRef
  } = useYouTubeSync({
    activeSong, youtubeVolumeRef, isYoutubeSyncEnabled: isYoutubeSyncEnabled && audioSource === "youtube" && isOnline,
    onPlaybackStarted: (currentTimeSeconds) => youtubePlaybackStartedHandlerRef.current(currentTimeSeconds),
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
    mode: "start" | "explicit-jump"
  ) => {
    if (youtubeStartTimeoutRef.current) {
      clearTimeout(youtubeStartTimeoutRef.current);
      youtubeStartTimeoutRef.current = null;
    }

    if (!isYtBackingTrackStartRef.current) {
      pendingYoutubeSyncRef.current = null;
      return;
    }
    pendingYoutubeSyncRef.current = { sectionIndex, sectionStartTime, mode };

    const song = activeSongRef.current;
    const player = ytPlayerRef.current;
    if (!song || !player || !isYtPlayerReadyRef.current || typeof player.seekTo !== "function") return;

    const now = getGlobalTime();
    const elapsedTimelineMs = now - sectionStartTime;
    const sectionStartBeat = beatMapRef.current.sectionStartBeats[sectionIndex] || 0;
    const beatDurationMs = 60000 / (song.tempo || 75);
    const theoreticalYoutubeTimeMs =
      sectionStartBeat * beatDurationMs +
      elapsedTimelineMs +
      (song.youtube_sync_offset_ms || 0);
    const expectedYoutubeTime = Math.max(0, theoreticalYoutubeTimeMs / 1000);

    try {
      player.seekTo(expectedYoutubeTime, true);
      pendingYoutubeSyncRef.current = null;

      const ensurePlaying = () => {
        if (isPlayingRef.current && player.getPlayerState?.() !== 1) {
          player.playVideo?.();
        }
      };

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
    } catch (error) {
      console.warn("Could not synchronize the optional YouTube player.", error);
    }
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
    }
  }, [isYtPlayerReady, syncYoutubeToTimeline]);

  useHardwareClock({
    isPlayingFlow, isPlayingRef, activeSongRef, playingSongRef, sectionsRef, playingSectionsRef,
    currentSectionIndexRef, setCurrentSectionIndex, beatMapRef, astTreeRef, mdSectionStartTimeRef,
    audioLatencyOffsetMs, localClickOffsetMsRef, isYtBackingTrackStartRef,
    backdropProgressRef, accentProgressBarRef, simplifiedProgressBarRef, hasPlayedCueRef,
    queuedSectionIndexRef, queuedTrackIndexRef, isYtBufferingRef,
    isDoubleMetronomeEnabledRef, onMidiBeat: setMidiBeatLight, lastAudioBeatRef, lastVisualBeatRef, lastBeatRef, lastVisualMeasureLengthRef, setCurrentMeasureLength,
    pendingQuantizedJumpRef, getGlobalTime,
    getMediaSyncOffsetMs: () => mediaSyncOffsetMsRef.current,
    playGuideCue, triggerCalloutSound: playScheduledGuideCue, cancelFutureAudio, getAudioContext, audioContextStartTimeRef,

    // 👇 ADD THIS EXACT BLOCK 👇
    triggerMetronomeSound: (beatPulse, time) => {
      // ✅ FIX: Trust the Stage Mixer volume fader instead of the strict boolean toggle
      if (localClickVolumeRef.current <= 0) return;
      
      const soundKey = `metronome_${metronomeSoundTypeRef.current}_${beatPulse}`;
      const scheduled = playZeroLatencyAudio(soundKey, localClickVolumeRef.current, time);
      if (!scheduled) {
        playFallbackMetronomeClick(beatPulse === 1 ? 1 : 2, localClickVolumeRef.current, time);
      }
    },
    // 👆 ---------------------- 👆

    getYoutubeTime: () => {
      if (
        ytPlayerRef.current &&
        typeof ytPlayerRef.current.getCurrentTime === 'function' &&
        !isYtBufferingRef.current &&
        ytPlayerRef.current.getPlayerState?.() === 1
      ) {
        return ytPlayerRef.current.getCurrentTime();
      }
      return null;
    },
    executeJumpNow, localPresenceUserRef, 
    sendSupabaseBroadcast: () => {}, 
    updateMetronomeUI, activeLineIndexRef, setActiveLineIndex, 
    handleAdvanceToNextSetlistTrack: () => { handleResetFlowTrigger(); },
    sectionStartTimeRef, pauseOffsetMsRef, animationFrameRef, playingTrackIndexRef
  });

  function executeJumpNow(
    targetTrackIdx: number,
    targetSectionIdx: number,
    jumpTime: number,
    isInitialStart: boolean = false,
    youtubeSyncMode?: "start" | "explicit-jump",
    exactStartBeat?: number | null,
    audioAnchor?: { audioTime: number; absoluteBeat: number }
  ) {
    mediaSyncOffsetMsRef.current =
      activeSongRef.current?.youtube_sync_offset_ms || 0;
    playingTrackIndexRef.current = 0;
    setPlayingTrackIndex(0);
    playingSongRef.current = activeSongRef.current;
    playingSectionsRef.current = sectionsRef.current;

    if (jumpTime) {
      mdSectionStartTimeRef.current = jumpTime;
      initAudioContext(); 
      const audioCtx = getAudioContext();
      if (audioCtx) {
        const beatSpeedSecs = 60 / (activeSongRef.current?.tempo || 75);
        if (audioAnchor) {
          // ✅ Phase-lock EXACTLY like the Edit Page by placing the anchor at Audio Time 0
          audioContextStartTimeRef.current =
            audioAnchor.audioTime - (audioAnchor.absoluteBeat * beatSpeedSecs);
        } else {
          const timeUntilJumpMs = jumpTime - getGlobalTime();
          const absoluteHardwareTimeAtJump = audioCtx.currentTime + (timeUntilJumpMs / 1000);
          const sectionStartBeat = beatMapRef.current.sectionStartBeats[targetSectionIdx] || 0;
          const targetAbsoluteBeat = sectionStartBeat;
          audioContextStartTimeRef.current = absoluteHardwareTimeAtJump - (targetAbsoluteBeat * beatSpeedSecs);
        }
        if (audioSourceRef.current === "local" && isPlayingRef.current && activeSongRef.current) {
          cancelFutureAudio();
          const song = activeSongRef.current;
          const now = getGlobalTime();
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
            multitrack.getEngine().play(sourceOffset, sourceStartAt);
            audioContextStartTimeRef.current = sourceStartAt - (sourceOffset - localOffsetMs / 1000);
            mdSectionStartTimeRef.current =
              sourceGlobalTime - ((sourceOffset - localOffsetMs / 1000 - sectionStartBeat * beatSpeedSecs) * 1000);
            localClockRef.current = {
              audioTime: audioCtx.currentTime, globalTime: now,
              sourceStartAt, sourceOffset, sourceGlobalTime,
            };
          } catch (error) {
            console.error("Could not start local stems.", error);
            setLocalAudioError(error instanceof Error ? error.message : "Could not start local stems.");
            isPlayingRef.current = false;
            setIsPlayingFlow(false);
            localClockRef.current = null;
            return;
          }
        }
      }
      if (youtubeSyncMode) {
        syncYoutubeToTimeline(targetSectionIdx, jumpTime, youtubeSyncMode);
      }
    }
    currentSectionIndexRef.current = targetSectionIdx; setCurrentSectionIndex(targetSectionIdx);
    const sectionStartBeat = beatMapRef.current.sectionStartBeats[targetSectionIdx] || 0;
    const beatDurationMs = 60000 / (activeSongRef.current?.tempo || 75);
    const exactBeat = exactStartBeat ?? sectionStartBeat;
    const meter = getTimelineMeter(activeSongRef.current?.section_timings);
    const beatUnit = meter.unitQuarterBeats * getMetronomeStep(isDoubleMetronomeEnabledRef.current ? "double" : "default");
    lastAudioBeatRef.current = audioAnchor
      ? (audioAnchor.absoluteBeat >= -0.06 && audioAnchor.absoluteBeat <= 0.08
          ? 0
          : Math.ceil((audioAnchor.absoluteBeat - 0.0001) / beatUnit) * beatUnit)
      : Math.ceil((exactBeat - 0.0001) / beatUnit) * beatUnit;
    setTracksPlayheadBeat(isPlayingRef.current
      ? exactBeat + (getGlobalTime() - jumpTime) / beatDurationMs
      : exactBeat);
    lastBeatRef.current = 0; lastVisualBeatRef.current = 0;
    setQueuedSectionIndex(null); pendingQuantizedJumpRef.current = null;
    
    setShowSyncBack(false);

    if (backdropProgressRef.current) backdropProgressRef.current.style.transform = "scaleX(0)";
    if (accentProgressBarRef.current) accentProgressBarRef.current.style.transform = "scaleX(0)";
    if (isPlayingRef.current) {
      const apparentLatency = getGlobalTime() - jumpTime;
      sectionStartTimeRef.current = Math.abs(apparentLatency) < 2000 ? performance.now() - apparentLatency : performance.now();
    }
  }

  function executeLocalResetSequence() {
    startRevisionRef.current++;
    cancelFutureAudio();
    if (clickTimeoutRef.current) {
      clearTimeout(clickTimeoutRef.current);
      clickTimeoutRef.current = null;
    }
    pendingQuantizedJumpRef.current = null;
    queuedSectionIndexRef.current = null;
    if (audioSourceRef.current === "local" && localStemsAvailable) multitrack.getEngine().stop();
    localClockRef.current = null;
    isPlayingRef.current = false; setIsPlayingFlow(false); hasPlayedCueRef.current = false;
    pendingYoutubeStartRef.current = null;
    if (youtubeStartTimeoutRef.current) {
      clearTimeout(youtubeStartTimeoutRef.current);
      youtubeStartTimeoutRef.current = null;
    }
    pendingYoutubeSyncRef.current = null;
    if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    if (ytPlayerRef.current && typeof ytPlayerRef.current.pauseVideo === 'function') ytPlayerRef.current.pauseVideo();
    currentSectionIndexRef.current = 0; lastBeatRef.current = 0; lastAudioBeatRef.current = 0; activeLineIndexRef.current = 0;
    setExplicitScrubBeat(null);
    setTracksPlayheadBeat(0);
    setCurrentSectionIndex(0); updateMetronomeUI(1, false); setActiveLineIndex(0);
    setQueuedSectionIndex(null);
    setShowSyncBack(false);
    if (backdropProgressRef.current) backdropProgressRef.current.style.transform = "scaleX(0)";
    if (accentProgressBarRef.current) accentProgressBarRef.current.style.transform = "scaleX(0)";
    if (simplifiedProgressBarRef.current) simplifiedProgressBarRef.current.style.transform = "scaleX(0)";
  }

  function handleToggleFlowPlaybackState() {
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
      const beat = (beatMapRef.current.sectionStartBeats[currentSectionIndexRef.current] ?? 0) +
        (getGlobalTime() - (mdSectionStartTimeRef.current || getGlobalTime())) / (60000 / (song?.tempo || 75));
      if (audioSourceRef.current === "local" && localStemsAvailable) multitrack.getEngine().pause();
      executeLocalResetSequence();
      setStoppedSoloPosition(beat);
    } else {
      if (sections.length === 0 || !activeSong) return;
      executeStartSequence(audioSourceRef.current === "youtube" && isOnline && isYoutubeSyncEnabled && !!youtubeVideoId);
    }
  }

  function handleResetFlowTrigger() {
    executeLocalResetSequence();
  }

  const lastSectionClickRef = useRef<{ sectionIndex: number; time: number } | null>(null);

  function resolvePlayableSectionIndex(index: number) {
    const currentSections = sectionsRef.current;
    for (let candidate = Math.max(0, index); candidate < currentSections.length; candidate += 1) {
      if (!currentSections[candidate].section_name.toLowerCase().startsWith("spacer")) return candidate;
    }
    return -1;
  }

  function handleSectionInteractiveSelection(index: number, _trackIndex?: number, exactBeat?: number) {
    const playableIndex = resolvePlayableSectionIndex(index);
    if (playableIndex < 0) return;
    if (!isPlayingFlow) {
      const sectionStartBeat = beatMapRef.current.sectionStartBeats[playableIndex] || 0;
      const beatDurationMs = 60000 / (activeSongRef.current?.tempo || 75);
      const jumpTime = getGlobalTime() + 150 -
        (exactBeat === undefined ? 0 : (exactBeat - sectionStartBeat) * beatDurationMs);
      setExplicitScrubBeat(exactBeat ?? null);
      executeJumpNow(0, playableIndex, jumpTime, false, "explicit-jump", exactBeat);
      setStoppedSoloPosition(exactBeat ?? sectionStartBeat);
      return;
    }
    const nowMs = Date.now();
    const prevClick = lastSectionClickRef.current;
    const isDoubleClick =
      exactBeat === undefined &&
      prevClick !== null &&
      prevClick.sectionIndex === playableIndex &&
      nowMs - prevClick.time <= 380;

    if ((clickTimeoutRef.current || isDoubleClick) && exactBeat === undefined) {
      if (clickTimeoutRef.current) {
        clearTimeout(clickTimeoutRef.current);
        clickTimeoutRef.current = null;
      }
      lastSectionClickRef.current = null;
      pendingQuantizedJumpRef.current = null;
      setQueuedSectionIndex(playableIndex);
    } else {
      lastSectionClickRef.current = exactBeat === undefined ? { sectionIndex: playableIndex, time: nowMs } : null;
      if (clickTimeoutRef.current) clearTimeout(clickTimeoutRef.current);
      clickTimeoutRef.current = setTimeout(() => {
        clickTimeoutRef.current = null;
        const nowGlobal = getGlobalTime();
        const sectionStartBeat = beatMapRef.current.sectionStartBeats[playableIndex] || 0;
        const beatDurationMs = 60000 / (activeSongRef.current?.tempo || 75);
        let jumpTime = nowGlobal + 150 -
          (exactBeat === undefined ? 0 : (exactBeat - sectionStartBeat) * beatDurationMs);
        if (mdSectionStartTimeRef.current && activeSongRef.current && isPlayingRef.current && exactBeat === undefined) {
          const meter = getTimelineMeter(activeSongRef.current.section_timings);
          const measureDurationMs = (60 / (activeSongRef.current.tempo || 75)) * 1000 * meter.quarterBeatsPerMeasure;
          const elapsedInSection = Math.max(0, nowGlobal - mdSectionStartTimeRef.current);
          const remainderInMeasure = elapsedInSection % measureDurationMs;
          let msToNextBarline = remainderInMeasure === 0
            ? measureDurationMs
            : (measureDurationMs - remainderInMeasure);
          if (msToNextBarline < 110) msToNextBarline += measureDurationMs;

          jumpTime = nowGlobal + msToNextBarline;
          pendingQuantizedJumpRef.current = { trackIndex: 0, sectionIndex: playableIndex, jumpTime };
          setQueuedSectionIndex(playableIndex);
          if (sectionsRef.current[playableIndex] && msToNextBarline >= 300) {
            playGuideCue(sectionsRef.current[playableIndex].section_name);
          }
        } else { executeJumpNow(0, playableIndex, jumpTime, false, "explicit-jump", exactBeat); }
      }, exactBeat !== undefined ? 0 : 260);    }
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

  const beatMap = useMemo(() => {
    if (!activeSong || sections.length === 0) return { totalBeats: 0, nodes: [], sectionStartBeats: [] };
    return compileTimelineBeatMap(
      sections,
      activeSong.section_timings,
      memoizedSongAstTree.map((section) => section.lines.length),
      activeSong.default_structure,
      timelineDurationsBySectionId
    );
  }, [activeSong, sections, memoizedSongAstTree, timelineDurationsBySectionId]);
  const timelineSectionDurations = useMemo(
    () => sections.map((_, index) => Math.max(0.125, (beatMap.sectionStartBeats[index + 1] ?? beatMap.totalBeats) - (beatMap.sectionStartBeats[index] ?? 0))),
    [beatMap, sections],
  );

  useEffect(() => {
    beatMapRef.current = beatMap;
    astTreeRef.current = memoizedSongAstTree;
  }, [beatMap, memoizedSongAstTree]);

  // ✅ SURGICAL ADDITION: Chapters Modal State & Math Engine
  const [isChaptersModalOpen, setIsChaptersModalOpen] = useState(false);
  const reorderChapterSections = (fromIndex: number, toIndex: number) => {
    const currentSections = sectionsRef.current;
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= currentSections.length || toIndex >= currentSections.length) return;

    const currentSectionId = currentSections[currentSectionIndexRef.current]?.id;
    const queuedSectionId = queuedSectionIndexRef.current === null
      ? null
      : currentSections[queuedSectionIndexRef.current]?.id;
    const pendingSectionId = pendingQuantizedJumpRef.current
      ? currentSections[pendingQuantizedJumpRef.current.sectionIndex]?.id
      : null;
    const nextSections = [...currentSections];
    const [movedSection] = nextSections.splice(fromIndex, 1);
    nextSections.splice(toIndex, 0, movedSection);

    sectionsRef.current = nextSections;
    playingSectionsRef.current = nextSections;
    setSections(nextSections);

    const nextCurrentIndex = currentSectionId
      ? nextSections.findIndex((section) => section.id === currentSectionId)
      : Math.min(currentSectionIndexRef.current, nextSections.length - 1);
    currentSectionIndexRef.current = Math.max(0, nextCurrentIndex);
    setCurrentSectionIndex(currentSectionIndexRef.current);

    if (queuedSectionIndexRef.current !== null) {
      const nextQueuedIndex = queuedSectionId
        ? nextSections.findIndex((section) => section.id === queuedSectionId)
        : -1;
      queuedSectionIndexRef.current = nextQueuedIndex >= 0 ? nextQueuedIndex : null;
      setQueuedSectionIndex(queuedSectionIndexRef.current);
    }
    if (pendingSectionId && pendingQuantizedJumpRef.current) {
      const nextPendingIndex = nextSections.findIndex((section) => section.id === pendingSectionId);
      if (nextPendingIndex >= 0) pendingQuantizedJumpRef.current.sectionIndex = nextPendingIndex;
    }
  };

  const handleChapterDragStart = (event: React.PointerEvent<HTMLButtonElement>, index: number) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    chapterDragRef.current = {
      pointerId: event.pointerId,
      fromIndex: index,
      toIndex: index,
      startY: event.clientY,
      active: false,
    };
  };

  const handleChapterDragMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = chapterDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.active && Math.abs(event.clientY - drag.startY) < 6) return;

    event.preventDefault();
    drag.active = true;
    setChapterDragIndex(drag.fromIndex);
    const hoveredChapter = document.elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-chapter-index]");
    const nextIndex = Number(hoveredChapter?.dataset.chapterIndex);
    if (Number.isInteger(nextIndex) && nextIndex >= 0 && nextIndex < sectionsRef.current.length) {
      drag.toIndex = nextIndex;
      setChapterDropIndex(nextIndex);
    }
  };

  const handleChapterDragEnd = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = chapterDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.active) reorderChapterSections(drag.fromIndex, drag.toIndex);
    chapterDragRef.current = null;
    setChapterDragIndex(null);
    setChapterDropIndex(null);
  };

  const songSegments = useMemo(() => {
    if (!activeSong || sections.length === 0) return [];

    const offsetSec = (activeSong.youtube_sync_offset_ms || 0) / 1000;
    const tempo = activeSong.tempo || 120;
    const secPerBeat = 60 / tempo;
    const preRollSegment = offsetSec > 0
      ? [{
          label: "Pre-Roll",
          start: 0,
          end: offsetSec,
          duration: offsetSec,
          color: "bg-zinc-600",
          sectionIndex: -1,
        }]
      : [];
    return [
      ...preRollSegment,
      ...sections.flatMap((section, index) => {
        if (section.section_name.toLowerCase().startsWith("spacer")) return [];
        const startBeat = beatMap.sectionStartBeats[index] ?? 0;
        const endBeat = beatMap.sectionStartBeats[index + 1] ?? beatMap.totalBeats;
        const start = offsetSec + startBeat * secPerBeat;
        const duration = Math.max(0, endBeat - startBeat) * secPerBeat;
        return [{
          label: section.section_name,
          start,
          end: start + duration,
          duration,
          color: getSectionColor(section.section_name),
          sectionIndex: index,
        }];
      }),
    ];
  }, [activeSong, sections, beatMap]);

  const getSectionDurationString = (sectionName: string, sectionIdx?: number) => {
    const index = sectionIdx ?? sections.findIndex((section) => section.section_name === sectionName);
    if (index < 0 || !activeSong) return "0:00";
    const startBeat = beatMap.sectionStartBeats[index] ?? 0;
    const endBeat = beatMap.sectionStartBeats[index + 1] ?? beatMap.totalBeats;
    const durationSeconds = Math.max(0, endBeat - startBeat) * 60 / (activeSong.tempo || 75);
    if (sectionName.toLowerCase().startsWith("spacer") && durationSeconds < 1) {
      return `${durationSeconds.toFixed(2)}s`;
    }
    const totalSeconds = Math.round(durationSeconds);
    return `${Math.floor(totalSeconds / 60)}:${(totalSeconds % 60).toString().padStart(2, '0')}`;
  };

  function navigateSoloSection(direction: -1 | 1) {
    soloMidiScrubRef.current = null;
    let targetIndex = currentSectionIndexRef.current + direction;
    while (
      targetIndex >= 0 &&
      targetIndex < sectionsRef.current.length &&
      sectionsRef.current[targetIndex].section_name.toLowerCase().startsWith("spacer")
    ) targetIndex += direction;
    if (targetIndex >= 0 && targetIndex < sectionsRef.current.length) {
      if (!isPlayingRef.current) {
        const beat = beatMapRef.current.sectionStartBeats[targetIndex] ?? 0;
        setStoppedSoloPosition(beat);
      } else handleSectionInteractiveSelection(targetIndex);
    }
  }

  function navigateSoloLine(direction: -1 | 1) {
    soloMidiScrubRef.current = null;
    if (!activeSongRef.current || sectionsRef.current.length === 0) return;
    let targetSectionIndex = currentSectionIndexRef.current;
    let targetLineIndex = activeLineIndexRef.current + direction;
    while (targetSectionIndex >= 0 && targetSectionIndex < sectionsRef.current.length) {
      const section = sectionsRef.current[targetSectionIndex];
      const lineCount = memoizedSongAstTree[targetSectionIndex]?.lines.length ?? 0;
      if (!section.section_name.toLowerCase().startsWith("spacer") && lineCount > 0) {
        if (targetLineIndex >= 0 && targetLineIndex < lineCount) break;
        targetSectionIndex += direction;
        if (targetSectionIndex < 0 || targetSectionIndex >= sectionsRef.current.length) return;
        const nextLineCount = memoizedSongAstTree[targetSectionIndex]?.lines.length ?? 0;
        targetLineIndex = direction > 0 ? 0 : nextLineCount - 1;
      } else {
        targetSectionIndex += direction;
        if (targetSectionIndex < 0 || targetSectionIndex >= sectionsRef.current.length) return;
        const nextLineCount = memoizedSongAstTree[targetSectionIndex]?.lines.length ?? 0;
        targetLineIndex = direction > 0 ? 0 : nextLineCount - 1;
      }
    }
    if (targetSectionIndex < 0 || targetSectionIndex >= sectionsRef.current.length) return;

    const sectionStartBeat = beatMapRef.current.sectionStartBeats[targetSectionIndex] || 0;
    const beatInSection = getTimelineLineStartBeat(
      activeSongRef.current.section_timings,
      sectionsRef.current[targetSectionIndex].section_name,
      memoizedSongAstTree[targetSectionIndex]?.lines.length ?? 1,
      targetLineIndex
    );
    const targetAbsoluteBeat = sectionStartBeat + beatInSection;
    const beatDurationMs = 60000 / (activeSongRef.current.tempo || 75);
    const jumpTime = getGlobalTime() - (targetAbsoluteBeat - sectionStartBeat) * beatDurationMs;

    setExplicitScrubBeat(targetAbsoluteBeat);
    if (!isPlayingRef.current) {
      setStoppedSoloPosition(targetAbsoluteBeat);
    } else executeJumpNow(0, targetSectionIndex, jumpTime, false, "explicit-jump", targetAbsoluteBeat);
    activeLineIndexRef.current = targetLineIndex;
    setActiveLineIndex(targetLineIndex);
  }

  function cycleSoloView() {
    const modes = ["sheet", "stack", "tracks", "lyrics"] as const;
    const current = isLyricsMode ? "lyrics" : isTracksMode ? "tracks" : isSimplifiedMode ? "stack" : "sheet";
    const next = modes[(modes.indexOf(current) + 1) % modes.length];
    setIsZenMode(false);
    setIsLyricsMode(next === "lyrics");
    setIsTracksMode(next === "tracks");
    setIsSimplifiedMode(next === "stack");
  }
  function setStoppedSoloPosition(beat: number) {
    const song = activeSongRef.current;
    if (!song) return;
    const position = getTimelinePosition(beat, beatMapRef.current.sectionStartBeats, beatMapRef.current.totalBeats,
      sectionsRef.current, astTreeRef.current.map((section) => section.lines.length), song.section_timings);
    currentSectionIndexRef.current = position.sectionIndex;
    activeLineIndexRef.current = position.lineIndex;
    setCurrentSectionIndex(position.sectionIndex);
    setActiveLineIndex(position.lineIndex);
    setExplicitScrubBeat(beat);
    setTracksPlayheadBeat(beat);
    setShowSyncBack(false);
    if (audioSourceRef.current === "local" && localStemsAvailable) {
      multitrack.getEngine().seek(getYoutubeTimeForTimeline(beat, 0, song.tempo || 75, song.youtube_sync_offset_ms || 0));
    }
  }

  const soloMidiScrubRef = useRef<{ beat: number; time: number } | null>(null);
  function scrubSolo(delta: number) {
    const song = activeSongRef.current;
    const map = beatMapRef.current;
    if (!song || !map.sectionStartBeats.length || map.totalBeats <= 0) return;
    const pending = soloMidiScrubRef.current;
    const base = pending && performance.now() - pending.time < 350 ? pending.beat :
      isPlayingRef.current && mdSectionStartTimeRef.current
        ? (map.sectionStartBeats[currentSectionIndexRef.current] ?? 0) +
          (getGlobalTime() - mdSectionStartTimeRef.current) / (60000 / (song.tempo || 75))
        : explicitScrubBeat ?? map.sectionStartBeats[currentSectionIndexRef.current] ?? 0;
    const start = Math.min(map.totalBeats - 0.001, getYoutubeStartBeat(song.tempo || 75, song.youtube_sync_offset_ms || 0));
    const target = Math.max(start, Math.min(map.totalBeats - 0.001, base + delta * 0.25));
    soloMidiScrubRef.current = { beat: target, time: performance.now() };
    const position = getTimelinePosition(target, map.sectionStartBeats, map.totalBeats,
      sectionsRef.current, astTreeRef.current.map((section) => section.lines.length), song.section_timings);
    const jumpTime = getGlobalTime() - (target - map.sectionStartBeats[position.sectionIndex]) * (60000 / (song.tempo || 75));
    setExplicitScrubBeat(target);
    executeJumpNow(0, position.sectionIndex, jumpTime, false, "explicit-jump", target);
    if (!isPlayingRef.current) setStoppedSoloPosition(target);
  }

  function stopSoloAtYoutubeStart() {
    const song = activeSongRef.current;
    if (!song) return;
    const beat = getYoutubeStartBeat(song.tempo || 75, song.youtube_sync_offset_ms || 0);
    executeLocalResetSequence();
    soloMidiScrubRef.current = null;
    setStoppedSoloPosition(beat);
    ytPlayerRef.current?.seekTo?.(0, true);
  }

  function changeAudioSource(source: "youtube" | "local") {
    if (source === audioSourceRef.current) return;
    const song = activeSongRef.current;
    const beat = song && isPlayingRef.current
      ? (beatMapRef.current.sectionStartBeats[currentSectionIndexRef.current] ?? 0) +
        (getGlobalTime() - (mdSectionStartTimeRef.current || getGlobalTime())) / (60000 / (song.tempo || 75))
      : explicitScrubBeat ?? (beatMapRef.current.sectionStartBeats[currentSectionIndexRef.current] ?? 0);
    if (isPlayingRef.current || pendingYoutubeStartRef.current) executeLocalResetSequence();
    else startRevisionRef.current++;
    if (source === "local") ytPlayerRef.current?.pauseVideo?.();
    audioSourceRef.current = source;
    setAudioSource(source);
    setLocalAudioError(null);
    if (song) setStoppedSoloPosition(beat);
  }

  const applyEffectiveSource = useEffectEvent((source: AudioSourceMode) => changeAudioSource(source));
  useEffect(() => {
    let active = true;
    try {
      savedAudioSourceRef.current = getSavedAudioSource(realUserId);
      applyEffectiveSource(resolveEffectiveAudioSource(savedAudioSourceRef.current, isOnline));
    } catch (error) {
      console.error("Could not read the audio source preference.", error);
      setLocalAudioError("Could not read your saved audio source preference.");
    }
    if (realUserId && isOnline) {
      void refreshSavedAudioSource(realUserId).then((source) => {
        if (!active || !source) return;
        savedAudioSourceRef.current = source;
        applyEffectiveSource(resolveEffectiveAudioSource(source, isOnline));
      }).catch((error: unknown) => {
        if (!active) return;
        console.error("Could not sync the audio source preference.", error);
        setLocalAudioError("Could not sync your audio source preference.");
      });
    }
    return () => { active = false; };
  }, [realUserId, isOnline]);

  const { clear: clearStems, loadWhilePaused } = multitrack;
  const resetForSongChange = useEffectEvent(() => executeLocalResetSequence());
  useEffect(() => {
    const controller = new AbortController();
    resetForSongChange();
    clearStems();
    setStoredStems([]);
    if (!realUserId || !songId || activeSong?.id !== songId) {
      setIsStemsLoading(false);
      return () => controller.abort();
    }
    setIsStemsLoading(true);
    void resolveSongAudioStems(
      realUserId,
      songId,
      activeSong?.title ?? "",
      controller.signal,
      activeSong?.artist ?? "",
    ).then(async (stems) => {
      if (controller.signal.aborted) return;
      setStoredStems(stems);
      if (stems.length > 0) {
        if (!await loadWhilePaused(stems.map((stem) => ({
          id: stem.stemId, blob: stem.blob, role: stem.role, sourceVersion: stem.updatedAt,
        })), controller.signal) && !controller.signal.aborted) {
          throw new Error("Local audio loading was interrupted.");
        }
        if (!controller.signal.aborted && shouldUseLocalStems(realUserId, savedAudioSourceRef.current) && audioSourceRef.current !== "local") {
          applyEffectiveSource("local");
        }
      } else if (audioSourceRef.current === "local" && isOnline) {
        applyEffectiveSource("youtube");
      }
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      console.error("Could not load local stems.", error);
      setLocalAudioError(error instanceof Error ? error.message : "Could not load local stems.");
    }).finally(() => { if (!controller.signal.aborted) setIsStemsLoading(false); });
    return () => { controller.abort(); };
  }, [realUserId, songId, activeSong?.id, activeSong?.artist, isOnline, clearStems, loadWhilePaused]);

  function selectAudioSource(source: AudioSourceMode) {
    if (source === "youtube" && !isOnline) {
      openNoConnectionModal("YouTube playback");
      return;
    }
    if (!realUserId) {
      setLocalAudioError("Sign in before saving an audio source preference.");
      return;
    }
    savedAudioSourceRef.current = source;
    const effective = resolveEffectiveAudioSource(source, isOnline);
    changeAudioSource(effective);
    void saveAudioSourcePreference(realUserId, source).catch((error: unknown) => {
      console.error("Could not save the audio source preference.", error);
      setLocalAudioError(error instanceof Error ? error.message : "Could not save the audio source preference.");
    });

    if (effective === "local" && songId && activeSongRef.current) {
      setIsStemsLoading(true);
      setLocalAudioError(null);
      void resolveSongAudioStems(
        realUserId,
        songId,
        activeSongRef.current.title ?? "",
        undefined,
        activeSongRef.current.artist ?? "",
        true,
      )
        .then(async (stems) => {
          setStoredStems(stems);
          if (stems.length > 0) {
            if (multitrack.getEngine().isPlaying) {
              executeLocalResetSequence();
            }
            await loadWhilePaused(
              stems.map((stem) => ({
                id: stem.stemId,
                blob: stem.blob,
                role: stem.role,
                sourceVersion: stem.updatedAt,
              })),
            );
          }
        })
        .catch((error: unknown) => {
          console.error("Could not auto-mount stems from linked folder.", error);
          setLocalAudioError(error instanceof Error ? error.message : "Could not load local stems.");
        })
        .finally(() => setIsStemsLoading(false));
    }  }

  function updateStemMidi(slot: StemSlot, action: "vol" | "mute" | "solo", value?: number) {
    if (audioSourceRef.current !== "local") return;
    const candidates = groupStemSlots(storedStems)[slot];
    if (candidates.length !== 1) return;
    try {
      const engine = multitrack.getEngine();
      const stem = candidates[0];
      const mix = engine.getStemMixes().find((item) => item.id === stem.stemId && item.sourceVersion === stem.updatedAt);
      if (!mix) throw new Error(`${slot.toUpperCase()} is not loaded. Reopen Stage Mixer and reload stems.`);
      if (action === "vol") {
        if (typeof value !== "number") return;
        engine.setStemMix(stem.stemId, { volume: Math.max(0, Math.min(1, value)) });
      } else if (action === "mute") multitrack.toggleStemMute(stem.stemId);
      else multitrack.toggleStemSolo(stem.stemId);
    } catch (error) {
      console.error("Could not apply stem MIDI control.", error);
      setLocalAudioError(error instanceof Error ? error.message : "Could not apply stem MIDI control.");
    }
  }

  const stemMidiActions: ControlActions = {};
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

  const soloStackAst = useMemo(() => activeSong ? [{
    trackId: activeSong.id, trackIndex: 0, title: activeSong.title, tempo: activeSong.tempo, displayKey: activeDisplayKey, ast: memoizedSongAstTree,
  }] : [], [activeSong, activeDisplayKey, memoizedSongAstTree]);

  const keyboardMidiControls = useKeyboardMidiControls(supabase, {
    ...stemMidiActions,
    playStop: handleToggleFlowPlaybackState,
    stopAndReturn: stopSoloAtYoutubeStart,
    clickOffset: (delta) => {
      if (typeof delta === "number" && isPlayingRef.current) localClickOffset.adjust(delta);
    },
    transpose: (delta) => {
      if (typeof delta !== "number") return;
      const key = transposeDisplayKey(displayKeyRef.current, delta);
      displayKeyRef.current = key;
      setActiveDisplayKey(key);
      controlFeedback.show("Key", key);
    },
    resetTranspose: () => {
      const key = activeSongRef.current?.original_key;
      if (!key) return;
      displayKeyRef.current = key;
      setActiveDisplayKey(key);
      controlFeedback.show("Key", key);
    },
    timelineZoom: (delta) => { if (typeof delta === "number") setMidiZoomSteps((value) => value + delta); },
    clickSound: (delta) => { if (typeof delta === "number") {
      const sounds = ["blip", "bell", "block", "glass"] as const;
      const next = sounds[((sounds.indexOf(metronomeSoundTypeRef.current) + delta) % sounds.length + sounds.length) % sounds.length];
      metronomeSoundTypeRef.current = next;
      setMetronomeSoundType(next);
      controlFeedback.show("Click sound", next);
    } },
    jogScrub: (delta) => { if (typeof delta === "number") scrubSolo(delta); },
    previousSection: () => navigateSoloSection(-1),
    nextSection: () => navigateSoloSection(1),
    previousLine: () => navigateSoloLine(-1),
    nextLine: () => navigateSoloLine(1),
    viewMode: cycleSoloView,
    chordNotation: () => setShowChords(!showChords),
    chordFormat: () => setChordFormat(chordFormat === "Key" ? "Numbers" : "Key"),
    lineSpacing: () => setLineSpacing(lineSpacing === 16 ? 24 : lineSpacing === 24 ? 32 : 16),
    lyricsSize: () => setLyricsFontSize(lyricsFontSize === 14 ? 16 : lyricsFontSize === 16 ? 20 : lyricsFontSize === 20 ? 24 : 14),
    youtubeSync: () => isOnline ? setIsYoutubeSyncEnabled(!isYoutubeSyncEnabled) : openNoConnectionModal("YouTube sync"),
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
    clickVolume: (value) => {
      if (typeof value === "number") {
        setLocalClickVolume(value);
        if (audioSourceRef.current === "local") setGuideVolume(value);
      }
    },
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
  }, isPlayingFlow ? midiBeatLight : null, "solo", {
    isPlaying: isPlayingFlow, beat: tracksPlayheadBeat, tempo: activeSong?.tempo || 75,
    ...getTimelineMeter(activeSong?.section_timings),
    getFrequencyBands: () => {
      if (audioSourceRef.current !== "local") return null;
      try { return multitrack.getEngine().getFrequencyBands(); }
      catch { return [0, 0, 0, 0, 0, 0, 0, 0]; }
    },
  }, audioSource, stemLedStates, faderValues);

  if (loading) return <PageSkeleton message="LOADING SONG..." variant="live" />;

  return (
    <div className="absolute inset-0 flex flex-col bg-[#f8f9fa] overflow-hidden select-none">
      {!isOnline && (
        <div className="relative z-50 flex items-center justify-center gap-2 bg-zinc-900 p-2 text-white">
          <button type="button" onClick={() => openNoConnectionModal("YouTube")} className="rounded-lg bg-zinc-700 px-3 py-2 text-xs font-bold">YouTube unavailable offline</button>
        </div>
      )}
      {localAudioError && <p role="alert" className="relative z-40 bg-red-900 px-3 py-2 text-sm text-white">{localAudioError}</p>}
      
      {/* ✅ EXACT MATCH: Passed props identically to page_4 to ensure internal UI/Scroll hooks function[cite: 5] */}
      {!isZenMode && (
        <LiveHeader 
          activeSong={activeSong} activeDisplayKey={activeDisplayKey} currentDriftMs={null}
          localPresenceUser={localPresenceUser} isPlayingFlow={isPlayingFlow} currentBeat={currentBeat}
          currentMeasureLength={currentMeasureLength} metronomeRefs={metronomeRefs} setIsSettingsModalOpen={setIsSettingsModalOpen}
          handleToggleFlowPlaybackState={handleToggleFlowPlaybackState} displayedOnlineUsers={[]}
          tracksList={mockedSoloTrackList as any} currentTrackIndex={0} handleUserSelectTrackBadge={() => {}}
          backdropProgressRef={backdropProgressRef} accentProgressBarRef={accentProgressBarRef}
          isSoloMode={true} 
          isSimplifiedMode={isSimplifiedMode}
          localClickVolume={localClickVolume}
          wakeUpAudioEngine={initAudioContext}
          metronomeSoundType={metronomeSoundType}
          activeSectionName={sectionsRef.current[currentSectionIndex]?.section_name || "---"}
          nextSectionName={
            (queuedSectionIndexRef.current !== null && queuedTrackIndexRef.current !== null)
              ? "QUEUED"
              : (resolvePlayableSectionIndex(currentSectionIndex + 1) >= 0
                ? sectionsRef.current[resolvePlayableSectionIndex(currentSectionIndex + 1)]?.section_name
                : "END")
          }
          handleSyncBack={() => setShowSyncBack(false)}
          showSyncBack={showSyncBack} 
          scrollContainerRef={trackScrollRefs.current[0]}
          setIsChaptersModalOpen={setIsChaptersModalOpen} // ✅ Add prop to trigger modal
        />
      )}
      {keyboardMidiControls.isEqModeActive && <EqualizerStatus
        presetName={keyboardMidiControls.presetName} error={keyboardMidiControls.midiError ?? (keyboardMidiControls.outputNames.length === 0 ? "No MIDI output detected." : null)}
        onShuffle={keyboardMidiControls.shuffle} onClose={keyboardMidiControls.toggleEqMode}
      />}
      {localClickOffset.showFeedback && <ClickOffsetFeedback offsetMs={localClickOffset.offsetMs} />}
      {controlFeedback.feedback && <ControlFeedback feedback={controlFeedback.feedback} />}
      {keyboardMidiControls.lightShowFeedback && <ControlFeedback feedback={keyboardMidiControls.lightShowFeedback} />}

      {/* ✅ EXACT MATCH: Restored the flex-row container that wraps the SheetView and Scrubber[cite: 5] */}
      <div className="flex-1 flex flex-row w-full h-full relative" style={{ overscrollBehaviorX: 'none', touchAction: 'pan-y' }}>
        <div className="w-full h-full shrink-0 relative flex flex-col">
          {isLyricsMode ? (
            <LyricsView
              songAst={memoizedSongAstTree}
              sectionTimings={activeSong?.section_timings}
              currentSectionIndex={currentSectionIndex}
              activeLineIndex={activeLineIndex}
              activeRepeatIndex={0}
              lyricsFontSize={lyricsFontSize}
              onChangeLyricsFontSize={setLyricsFontSize}
              onSelectLine={(secIdx, lineIdx) => {
                const targetSong = activeSongRef.current;
                const targetSection = sectionsRef.current[secIdx];
                if (!targetSong || !targetSection) {
                  handleSectionInteractiveSelection(secIdx);
                  return;
                }
                const lineCount = memoizedSongAstTree[secIdx]?.lines.length ?? 1;
                const sectionStartBeat = beatMapRef.current.sectionStartBeats[secIdx] || 0;
                const nextSectionStartBeat = beatMapRef.current.sectionStartBeats[secIdx + 1] ?? beatMapRef.current.totalBeats;
                const beatInSection = getTimelineLineStartBeat(
                  targetSong.section_timings,
                  targetSection.section_name,
                  lineCount,
                  lineIdx,
                );
                const rawTargetBeat = sectionStartBeat + beatInSection;
                const targetAbsoluteBeat =
                  typeof nextSectionStartBeat === "number" && nextSectionStartBeat > sectionStartBeat
                    ? Math.min(rawTargetBeat, Math.max(sectionStartBeat, nextSectionStartBeat - 0.001))
                    : rawTargetBeat;
                activeLineIndexRef.current = lineIdx;
                setActiveLineIndex(lineIdx);
                handleSectionInteractiveSelection(secIdx, undefined, targetAbsoluteBeat);
              }}            />
          ) : isTracksMode ? (            <TracksView
            isStemsLoading={isStemsLoading}
              midiZoomSteps={midiZoomSteps}
              activeSong={activeSong}
              sections={sections}
              songAst={memoizedSongAstTree}
              sectionStarts={beatMap.sectionStartBeats}
              sectionDurations={timelineSectionDurations}
              totalBeats={beatMap.totalBeats}
              activeSectionIndex={currentSectionIndex}
              queuedSectionIndex={queuedSectionIndex}
              activeLineIndex={activeLineIndex}
              playheadBeat={isPlayingFlow
                ? tracksPlayheadBeat
                : explicitScrubBeat ?? beatMap.sectionStartBeats[currentSectionIndex] ?? 0}
              isPlaying={isPlayingFlow}
              tempo={activeSong?.tempo ?? 75}
              quarterBeatsPerMeasure={getTimelineMeter(activeSong?.section_timings).quarterBeatsPerMeasure}
              showChords={showChords}
              lyricsFontSize={lyricsFontSize}
              lineSpacing={lineSpacing}
              chordFormat={chordFormat}
              activeDisplayKey={activeDisplayKey}
              handleSectionInteractiveSelection={handleSectionInteractiveSelection}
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
          ) : isSimplifiedMode ? (
              <SimplifiedStackView 
                setlistAst={soloStackAst}
                memoizedSongAstTree={memoizedSongAstTree} 
                currentSectionIndex={currentSectionIndex}
                queuedSectionIndex={queuedSectionIndex}
                queuedTrackIndex={queuedSectionIndex !== null ? 0 : null} 
                currentTrackIndex={0} 
                activeLineIndex={activeLineIndex}
                chordFormat={chordFormat} 
                activeDisplayKey={activeDisplayKey} 
                getSectionDurationString={getSectionDurationString}
                simplifiedProgressBarRef={simplifiedProgressBarRef}
                upcomingTrackItem={null}
                showChords={showChords}
                lyricsFontSize={lyricsFontSize}
                onChangeLyricsFontSize={setLyricsFontSize}
                lineSpacing={lineSpacing}
                handleSectionInteractiveSelection={handleSectionInteractiveSelection}
                handleUserSelectTrackBadge={() => {}}
                isPlayingFlow={isPlayingFlow}
              />
          ) : (
            <StandardSheetView 
              memoizedSongAstTree={memoizedSongAstTree} isPlayingFlow={isPlayingFlow} isInteractive={true} playingTrackIndex={0}
              currentTrackIndex={0} currentSectionIndex={currentSectionIndex} queuedTrackIndex={queuedSectionIndex !== null ? 0 : null}
              queuedSectionIndex={queuedSectionIndex} getSectionDurationString={getSectionDurationString} handleSectionInteractiveSelection={handleSectionInteractiveSelection}
              sectionRefs={trackSectionRefs.current[0]} activeLineIndex={activeLineIndex} showChords={showChords} lyricsFontSize={lyricsFontSize} onChangeLyricsFontSize={setLyricsFontSize}
              lineSpacing={lineSpacing} chordFormat={chordFormat} activeDisplayKey={activeDisplayKey} upcomingTrackItem={null}
              handleUserSelectTrackBadge={() => {}} scrollContainerRef={trackScrollRefs.current[0]}
              isAutoScrollingRef={isAutoScrollingRef} setShowSyncBack={setShowSyncBack} 
            />
          )}

          {/* RIGHT: Floating Utilities Container */}
        </div>
      </div>

      {isZenMode && (
         <>
           <div ref={zenOverlayRef} className="fixed inset-0 pointer-events-none z-[400000] opacity-0" />
           <ZenMovableFAB 
             isMD={localPresenceUser?.isMD} isPlayingFlow={isPlayingFlow} 
             onTogglePlay={handleToggleFlowPlaybackState} onOpenSettings={() => setIsSettingsModalOpen(true)} onExitZen={() => setIsZenMode(false)}
           />
         </>
      )}

      <SettingsModal
        loadedStems={storedStems}
        audioSource={audioSource} onAudioSourceChange={selectAudioSource} isOnline={isOnline} openNoConnectionModal={openNoConnectionModal}
        multitrack={multitrack} songId={activeSong?.id} songTitle={activeSong?.title} userId={realUserId}
        onStemsChanged={setStoredStems}
        onNoStemsFallbackToYoutube={() => { if (isOnline) changeAudioSource("youtube"); }}
        isStemsLoading={isStemsLoading}
        midiBindings={keyboardMidiControls.preferences.mappings} learningActionId={keyboardMidiControls.learningAction}
        onStartMidiLearn={keyboardMidiControls.learnMidiAction} onClearMidiBinding={keyboardMidiControls.clearMidiMapping}
        onApplySmcStemPreset={keyboardMidiControls.applySmcStemPreset} midiError={keyboardMidiControls.midiError}
        isSettingsModalOpen={isSettingsModalOpen} setIsSettingsModalOpen={setIsSettingsModalOpen} localPresenceUser={localPresenceUser} onlineUsers={[]} handleToggleMusicDirectorMode={() => {}}
        showChords={showChords} setShowChords={setShowChords} chordFormat={chordFormat} setChordFormat={setChordFormat} isSimplifiedMode={isSimplifiedMode} setIsSimplifiedMode={setIsSimplifiedMode} isTracksMode={isTracksMode} setIsTracksMode={setIsTracksMode}
        isLyricsMode={isLyricsMode} setIsLyricsMode={setIsLyricsMode}
        isZenMode={isZenMode} setIsZenMode={setIsZenMode} metronomeSoundType={metronomeSoundType} setMetronomeSoundType={setMetronomeSoundType}        lineSpacing={lineSpacing} setLineSpacing={setLineSpacing} lyricsFontSize={lyricsFontSize} setLyricsFontSize={setLyricsFontSize}
        isMetronomeSoundEnabled={isMetronomeSoundEnabled} setIsMetronomeSoundEnabled={setIsMetronomeSoundEnabled} isDoubleMetronomeEnabled={isDoubleMetronomeEnabled} setIsDoubleMetronomeEnabled={setIsDoubleMetronomeEnabled}
        localClickVolume={localClickVolume} setLocalClickVolume={setLocalClickVolume}
        guideVolume={guideVolume} setGuideVolume={setGuideVolume}
        mixerMutes={mixerMutes} setMixerMutes={setMixerMutes}
        mixerSolos={mixerSolos} setMixerSolos={setMixerSolos}
        onToggleMixerMute={(channel) => toggleMixerMute(channel, activeMixerBusChannels)}
        onToggleMixerSolo={(channel) => toggleMixerSolo(channel, activeMixerBusChannels)}
        audioLatencyOffsetMs={audioLatencyOffsetMs} setAudioLatencyOffsetMs={setAudioLatencyOffsetMs}
        isTestingSync={isTestingSync} setIsTestingSync={setIsTestingSync} testVisualBeat={testVisualBeat} activeSong={activeSong}
        isYoutubeSyncEnabled={isYoutubeSyncEnabled} setIsYoutubeSyncEnabled={setIsYoutubeSyncEnabled} youtubeVolume={youtubeVolume} setYoutubeVolume={setYoutubeVolume}
        isClickGuideHardPannedRight={isClickGuideHardPannedRight} setIsClickGuideHardPannedRight={setIsClickGuideHardPannedRight}
        canEditSong={["admin", "moderator", "musician"].includes(activeRole)} 
        isRecording={false}
        setIsRecordModalOpen={() => {}} 
        isPlayingFlow={isPlayingFlow} router={router as any} handleOpenTransposerModal={() => setIsTransposerOpen(true)} setIsStructureModalOpen={() => {}}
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
          unavailableActions: ["previousSong", "nextSong", "mdTakeover"],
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

      <TransposerModal 
        isTransposerOpen={isTransposerOpen} setIsTransposerOpen={setIsTransposerOpen} activeSong={activeSong}
        modalRoot={modalRoot} setModalRoot={setModalRoot} modalAccidental={modalAccidental as ""|"#"|"b"} setModalAccidental={setModalAccidental}
        handleCommitTranspositionSave={(e) => {
          e.preventDefault(); if (!activeSong) return;
          const formatted = `${modalRoot}${modalAccidental}${activeSong.original_key.endsWith("m") ? "m" : ""}`;
          setActiveDisplayKey(formatted); setIsTransposerOpen(false);
          handleResetFlowTrigger();
        }}
      />

      {/* ✅ SURGICAL ADDITION: In-Video Chapters Modal for Solo Page */}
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
                  const isQueued = !isPreRoll && queuedSectionIndex === seg.sectionIndex; 
                  
                  return (
                    <div 
                      key={`chap-${seg.sectionIndex}`}
                      data-chapter-index={isPreRoll ? undefined : seg.sectionIndex}
                      className={`group flex items-center justify-between p-3 rounded-xl transition-colors border ${!isPreRoll && chapterDropIndex === seg.sectionIndex && chapterDragIndex !== seg.sectionIndex ? "border-primary/60 bg-primary/10" : isActive ? 'bg-primary/10 border-primary/30' : isQueued ? 'bg-purple-500/10 border-purple-500/30' : 'bg-surface-container border-transparent hover:bg-surface-container-high'} ${!isPreRoll && chapterDragIndex === seg.sectionIndex ? "opacity-50" : ""}`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        {isPreRoll ? (
                          <div className="flex h-8 w-6 shrink-0 items-center justify-center text-on-surface-variant/40">
                            <span className="material-symbols-outlined text-[16px]">schedule</span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Drag to rearrange ${seg.label}`}
                            title="Drag to rearrange"
                            onPointerDown={(event) => handleChapterDragStart(event, seg.sectionIndex)}
                            onPointerMove={handleChapterDragMove}
                            onPointerUp={handleChapterDragEnd}
                            onPointerCancel={handleChapterDragEnd}
                            onKeyDown={(event) => {
                              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                              event.preventDefault();
                              const draggableSegments = songSegments.filter((chapter) => chapter.sectionIndex >= 0);
                              const visibleIndex = draggableSegments.findIndex((chapter) => chapter.sectionIndex === seg.sectionIndex);
                              const nextChapter = draggableSegments[visibleIndex + (event.key === "ArrowUp" ? -1 : 1)];
                              if (nextChapter) reorderChapterSections(seg.sectionIndex, nextChapter.sectionIndex);
                            }}
                            className="flex h-8 w-6 shrink-0 touch-none items-center justify-center rounded-md text-on-surface-variant/70 hover:bg-surface-container-high hover:text-on-surface"
                          >
                            <span className="material-symbols-outlined text-[18px]">drag_indicator</span>
                          </button>
                        )}
                        <div className="flex min-w-0 flex-col">
                        <div className="flex items-center gap-2">
                          <span className={`font-bold text-[14px] truncate ${isActive ? 'text-primary' : isQueued ? 'text-purple-400' : 'text-on-surface'}`}>{seg.label}</span>
                          {isQueued && <span className="text-[8px] font-black bg-[#9333ea] text-white uppercase tracking-widest px-1.5 py-0.5 rounded shadow-sm border border-[#7e22ce]">⚡ QUEUED</span>}
                        </div>
                        <span className="font-mono text-[11px] text-on-surface-variant tracking-widest mt-0.5">{formatTime(seg.start)}</span>
                        </div>
                      </div>
  
                      {!isActive ? (
                        <div className="flex items-center gap-2 shrink-0">
                          {/* Queue Button */}
                          {!isPreRoll && !isQueued && (
                            <button 
                              onClick={(e) => {
                                  e.stopPropagation();
                                  setQueuedSectionIndex(seg.sectionIndex); 
                                  pendingQuantizedJumpRef.current = null;
                              }}
                              className="w-8 h-8 rounded-full flex items-center justify-center bg-surface-container-highest text-on-surface-variant hover:text-white hover:bg-[#9333ea] transition-colors border border-outline-variant/30"
                              title="Queue Next"
                            >
                              <span className="material-symbols-outlined text-[16px]">queue_music</span>
                            </button>
                          )}

                          {/* Play Now Button */}
                          <button 
                            onClick={(e) => {
                                e.stopPropagation();
                                if (isPreRoll) {
                                  const preRollBeat = getYoutubeStartBeat(
                                    activeSongRef.current?.tempo || 75,
                                    activeSongRef.current?.youtube_sync_offset_ms || 0
                                  );
                                  if (!isPlayingFlow) {
                                    setExplicitScrubBeat(null);
                                    currentSectionIndexRef.current = 0;
                                    setCurrentSectionIndex(0);
                                    executeStartSequence(audioSourceRef.current === "youtube" && isOnline && isYoutubeSyncEnabled && !!youtubeVideoId);
                                  } else {
                                    const beatDurationMs = 60000 / (activeSongRef.current?.tempo || 75);
                                    const jumpTime = getGlobalTime() + 150 - preRollBeat * beatDurationMs;
                                    setExplicitScrubBeat(preRollBeat);
                                    executeJumpNow(0, 0, jumpTime, false, "explicit-jump", preRollBeat);
                                  }
                                  return;
                                }
                                const playableIndex = resolvePlayableSectionIndex(seg.sectionIndex);
                                if (playableIndex < 0) return;
                                if (!isPlayingFlow) {
                                  const jumpTime = getGlobalTime() + 150; 
                                  executeJumpNow(0, playableIndex, jumpTime, false, "explicit-jump");
                                } else {
                                  let jumpTime = getGlobalTime() + 150;
                                  if (mdSectionStartTimeRef.current && activeSongRef.current && isPlayingRef.current) {
                                    const measureDurationMs = (60 / (activeSongRef.current.tempo || 75)) * 4000; 
                                    jumpTime = getGlobalTime() + (measureDurationMs - ((getGlobalTime() - mdSectionStartTimeRef.current) % measureDurationMs));
                                    pendingQuantizedJumpRef.current = { trackIndex: 0, sectionIndex: playableIndex, jumpTime };
                                    setQueuedSectionIndex(playableIndex);
                                    if (sectionsRef.current[playableIndex]) playGuideCue(sectionsRef.current[playableIndex].section_name);
                                    hasPlayedCueRef.current = true;
                                  } else { executeJumpNow(0, playableIndex, jumpTime, false, "explicit-jump"); }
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

      <div className="fixed bottom-0 right-0 w-[200px] h-[200px] opacity-[0.001] pointer-events-none -z-50 overflow-hidden"><div id="yt-live-player-container"></div></div>
    </div>
  );
}
