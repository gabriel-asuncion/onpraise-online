import { useCallback, useEffect, useRef, type MutableRefObject, type RefObject } from "react";
import { extractYoutubeVideoId } from "../../../setlists/[id]/live/hooks/useYouTubeSync";

export interface MDTrackSequenceItem {
  id: string;
  cueId: string;
  measures: number;
  beats: number;
  repeats: number;
  head_m: number;
  tail_m: number;
}

export interface MDTrack {
  id: string;
  title: string;
  bpm: number;
  songId?: string | null;
  youtubeUrl?: string | null;
  youtubeSyncOffsetMs?: number;
  sequence: MDTrackSequenceItem[];
}

export interface SequenceBound {
  startIndex: number;
  endIndex: number;
  seqIdx: number;
  cueId: string;
}

type YouTubePlayerLike = {
  getCurrentTime?: () => number;
  getPlayerState?: () => number;
  mute?: () => void;
  pauseVideo?: () => void;
  playVideo?: () => void;
  seekTo?: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume?: (volume: number) => void;
  unMute?: () => void;
};

interface UseMdLiveHardwareClockOptions {
  tracks: MDTrack[];
  activeTrackId: string;
  activeTrack: MDTrack | undefined;
  setActiveTrackId: (id: string) => void;

  isPlaying: boolean;
  setIsPlaying: (playing: boolean) => void;
  setVisualBeat: (beat: number) => void;
  setIsCountingIn: (counting: boolean) => void;
  setSectionBeats: React.Dispatch<React.SetStateAction<{ current: number; total: number }>>;
  setElapsedSeconds: React.Dispatch<React.SetStateAction<number>>;
  isHolding: boolean;
  setIsHolding: (holding: boolean) => void;
  isClickOnlyMode: boolean;

  activeSequenceIndex: number;
  setActiveSequenceIndex: (idx: number) => void;
  queuedSequenceIndex: number | null;
  setQueuedSequenceIndex: (idx: number | null) => void;
  queuedGuideId: string | null;
  setQueuedGuideId: (id: string | null) => void;
  setDynamicFlashId: (id: string | null) => void;
  setIsNextSongQueued: (queued: boolean) => void;

  effectiveClickVolume: number;
  effectiveGuideVolume: number;
  clickSound: "blip" | "bell" | "block" | "glass";

  audioSource: "youtube" | "local";
  hasLocalStems: boolean;
  isYoutubeSyncEnabled: boolean;
  youtubeVolumeRef: MutableRefObject<number>;
  ytPlayerRef: MutableRefObject<YouTubePlayerLike | null>;
  isYtPlayerReadyRef: MutableRefObject<boolean>;
  isYtBufferingRef?: MutableRefObject<boolean>;
  selectYoutubeVideoId: (videoId: string | null) => void;

  getMultitrackEngine: () => {
    play: (offsetSeconds?: number, startAt?: number) => void;
    pause: () => void;
    stop: () => void;
  };
  initAudioContext: () => void;
  getAudioContext: () => AudioContext | null;
  playZeroLatencyAudio: (key: string, volume?: number, time?: number) => AudioBufferSourceNode | null;
  cancelFutureAudio: () => void;
  workspaceContainerRef: RefObject<HTMLDivElement | null>;
}

export function buildSequenceTimeline(sequence: MDTrackSequenceItem[]): {
  triggers: Record<number, { cueId: string; seqIdx: number }>;
  bounds: SequenceBound[];
} {
  const triggers: Record<number, { cueId: string; seqIdx: number }> = {};
  const bounds: SequenceBound[] = [];
  let currentAbsoluteBeat = 1;

  sequence.forEach((seq, idx) => {
    const m = Number(seq.measures) || 0;
    const b = Number(seq.beats) || 0;
    const r = Number(seq.repeats) || 0;
    const h = Number(seq.head_m) || 0;
    const t = Number(seq.tail_m) || 0;

    if (idx > 0) {
      const triggerBeat = currentAbsoluteBeat - 4;
      if (triggerBeat > 0) {
        triggers[triggerBeat] = { cueId: seq.cueId, seqIdx: idx };
      }
    }

    const itemLengthBeats = (m * 4 + b) * (r + 1) + h * 4 + t * 4;
    bounds.push({
      startIndex: currentAbsoluteBeat,
      endIndex: currentAbsoluteBeat + itemLengthBeats - 1,
      seqIdx: idx,
      cueId: seq.cueId,
    });
    currentAbsoluteBeat += itemLengthBeats;
  });

  return { triggers, bounds };
}

export function useMdLiveHardwareClock({
  tracks,
  activeTrackId,
  activeTrack,
  setActiveTrackId,
  isPlaying,
  setIsPlaying,
  setVisualBeat,
  setIsCountingIn,
  setSectionBeats,
  setElapsedSeconds,
  isHolding,
  setIsHolding,
  isClickOnlyMode,
  setActiveSequenceIndex,
  queuedSequenceIndex,
  setQueuedSequenceIndex,
  queuedGuideId,
  setQueuedGuideId,
  setDynamicFlashId,
  setIsNextSongQueued,
  effectiveClickVolume,
  effectiveGuideVolume,
  clickSound,
  audioSource,
  hasLocalStems,
  isYoutubeSyncEnabled,
  youtubeVolumeRef,
  ytPlayerRef,
  isYtPlayerReadyRef,
  isYtBufferingRef,
  selectYoutubeVideoId,
  getMultitrackEngine,
  initAudioContext,
  getAudioContext,
  playZeroLatencyAudio,
  cancelFutureAudio,
  workspaceContainerRef,
}: UseMdLiveHardwareClockOptions) {
  const isPlayingRef = useRef(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const nextNoteTimeRef = useRef(0);
  const currentBeatInSequenceRef = useRef(0);
  const workerRef = useRef<Worker | null>(null);
  const workerUrlRef = useRef<string | null>(null);
  const fallbackIntervalRef = useRef<number | null>(null);

  const activeGuideForCountInRef = useRef<string | null>(null);
  const queuedGuideIdRef = useRef<string | null>(queuedGuideId);
  const shortCountInActiveRef = useRef(false);
  const queuedNextSongRef = useRef(false);
  const transitionCountdownRef = useRef(0);

  const clickVolumeRef = useRef(effectiveClickVolume);
  const guideVolumeRef = useRef(effectiveGuideVolume);
  const clickSoundRef = useRef(clickSound);
  const isHoldingRef = useRef(isHolding);
  const isClickOnlyModeRef = useRef(isClickOnlyMode);
  const audioSourceRef = useRef(audioSource);
  const hasLocalStemsRef = useRef(hasLocalStems);
  const isYoutubeSyncEnabledRef = useRef(isYoutubeSyncEnabled);

  const targetStartBeatRef = useRef(1);
  const isCountingInRef = useRef(false);
  const activeSequenceIndexRef = useRef(0);
  const queuedSequenceIndexRef = useRef<number | null>(queuedSequenceIndex);
  const sequenceTriggersRef = useRef<Record<number, { cueId: string; seqIdx: number }>>({});
  const sequenceBoundsRef = useRef<SequenceBound[]>([]);

  const uiTimersRef = useRef<Set<number>>(new Set());
  const ytStartTimerRef = useRef<number | null>(null);
  const ytSyncAnchorRef = useRef<{
    audioTime: number;
    mediaOffsetSecs: number;
    calibrationSamples: number;
    lastObservedYtTime: number;
  } | null>(null);

  const sectionTimingRef = useRef<{ startAudioTime: number; totalBeats: number; bpm: number }>({
    startAudioTime: 0,
    totalBeats: 0,
    bpm: 120,
  });

  const tracksRef = useRef<MDTrack[]>(tracks);
  const activeTrackIdRef = useRef<string>(activeTrackId);
  const activeTrackRef = useRef<MDTrack | undefined>(activeTrack);

  useEffect(() => {
    tracksRef.current = tracks;
    activeTrackIdRef.current = activeTrackId;
    activeTrackRef.current = activeTrack;
  }, [tracks, activeTrackId, activeTrack]);

  useEffect(() => { clickVolumeRef.current = effectiveClickVolume; }, [effectiveClickVolume]);
  useEffect(() => { guideVolumeRef.current = effectiveGuideVolume; }, [effectiveGuideVolume]);
  useEffect(() => { clickSoundRef.current = clickSound; }, [clickSound]);
  useEffect(() => { isHoldingRef.current = isHolding; }, [isHolding]);
  useEffect(() => { isClickOnlyModeRef.current = isClickOnlyMode; }, [isClickOnlyMode]);
  useEffect(() => { queuedGuideIdRef.current = queuedGuideId; }, [queuedGuideId]);
  useEffect(() => { queuedSequenceIndexRef.current = queuedSequenceIndex; }, [queuedSequenceIndex]);
  useEffect(() => { audioSourceRef.current = audioSource; }, [audioSource]);
  useEffect(() => { hasLocalStemsRef.current = hasLocalStems; }, [hasLocalStems]);
  useEffect(() => { isYoutubeSyncEnabledRef.current = isYoutubeSyncEnabled; }, [isYoutubeSyncEnabled]);

  const activeSequence = activeTrack?.sequence;
  useEffect(() => {
    if (!activeSequence) {
      sequenceTriggersRef.current = {};
      sequenceBoundsRef.current = [];
      return;
    }
    const { triggers, bounds } = buildSequenceTimeline(activeSequence);
    sequenceTriggersRef.current = triggers;
    sequenceBoundsRef.current = bounds;
  }, [activeSequence]);

  const clearScheduledUiTimers = useCallback(() => {
    for (const timerId of uiTimersRef.current) {
      window.clearTimeout(timerId);
    }
    uiTimersRef.current.clear();
  }, []);

  const scheduleUiCallback = useCallback((fn: () => void, delayMs: number) => {
    const timerId = window.setTimeout(() => {
      uiTimersRef.current.delete(timerId);
      fn();
    }, Math.max(0, delayMs));
    uiTimersRef.current.add(timerId);
    return timerId;
  }, []);

  const stopWorkerClock = useCallback(() => {
    if (workerRef.current) {
      try {
        workerRef.current.postMessage("stop");
      } catch {}
      workerRef.current.terminate();
      workerRef.current = null;
    }
    if (workerUrlRef.current) {
      URL.revokeObjectURL(workerUrlRef.current);
      workerUrlRef.current = null;
    }
    if (fallbackIntervalRef.current !== null) {
      window.clearInterval(fallbackIntervalRef.current);
      fallbackIntervalRef.current = null;
    }
  }, []);

  const getAudioOffsetForBeat = useCallback((track: MDTrack | undefined, beat1Based: number): number => {
    const bpm = track?.bpm || 120;
    const beatSecs = Math.max(0, beat1Based - 1) * (60 / bpm);
    const syncOffsetSecs = Math.max(0, (track?.youtubeSyncOffsetMs || 0) / 1000);
    return beatSecs + syncOffsetSecs;
  }, []);

  const launchBackingAudio = useCallback(
    (audioStartOffsetSecs: number, scheduleAudioTime: number) => {
      if (ytStartTimerRef.current !== null) {
        window.clearTimeout(ytStartTimerRef.current);
        ytStartTimerRef.current = null;
      }

      if (audioSourceRef.current === "local" && hasLocalStemsRef.current) {
        ytSyncAnchorRef.current = null;
        try {
          getMultitrackEngine().play(audioStartOffsetSecs, scheduleAudioTime);
        } catch (err) {
          console.warn("Stem playback start skipped:", err);
        }
        try {
          ytPlayerRef.current?.pauseVideo?.();
        } catch {}
      } else if (audioSourceRef.current === "youtube" && isYoutubeSyncEnabledRef.current) {
        try {
          getMultitrackEngine().pause();
        } catch {}
        const player = ytPlayerRef.current;
        if (player && isYtPlayerReadyRef.current) {
          const ctx = getAudioContext();
          const delayMs = ctx ? Math.max(0, (scheduleAudioTime - ctx.currentTime) * 1000) : 0;
          ytSyncAnchorRef.current = {
            audioTime: scheduleAudioTime,
            mediaOffsetSecs: audioStartOffsetSecs,
            calibrationSamples: 0,
            lastObservedYtTime: -1,
          };
          try {
            player.seekTo?.(audioStartOffsetSecs, true);
            player.unMute?.();
            player.setVolume?.(youtubeVolumeRef.current * 100);
            if (delayMs <= 20) {
              player.playVideo?.();
            } else {
              // Case 2 silent lead-in before 0:00: hold YouTube at 0:00 until exact audio entry beat
              player.pauseVideo?.();
              ytStartTimerRef.current = window.setTimeout(() => {
                ytStartTimerRef.current = null;
                if (!isPlayingRef.current || audioSourceRef.current !== "youtube") return;
                try {
                  player.seekTo?.(audioStartOffsetSecs, true);
                  player.unMute?.();
                  player.setVolume?.(youtubeVolumeRef.current * 100);
                  player.playVideo?.();
                } catch {}
              }, delayMs);
            }
          } catch {}
        }
      }
    },
    [getAudioContext, getMultitrackEngine, isYtPlayerReadyRef, youtubeVolumeRef, ytPlayerRef],
  );

  const startBackingAudioAtBeat = useCallback(
    (track: MDTrack | undefined, beat1Based: number, scheduleAudioTime?: number) => {
      const targetAudioSecs = getAudioOffsetForBeat(track, beat1Based);
      const ctx = getAudioContext();
      const when = scheduleAudioTime ?? (ctx ? ctx.currentTime + 0.03 : 0);
      launchBackingAudio(targetAudioSecs, when);
    },
    [getAudioContext, getAudioOffsetForBeat, launchBackingAudio],
  );

  // Two-case 2-measure count-in calculator:
  // Case 1 (>= 2 measures before offset): start audio 2 measures before offset
  // Case 2 (< 2 measures before offset): add extra lead-in padding before 0:00
  const startBackingAudioWithCountIn = useCallback(
    (track: MDTrack | undefined, beat1Based: number, withCountIn: boolean, firstBeatAudioTime: number) => {
      const bpm = track?.bpm || 120;
      const secondsPerBeat = 60 / bpm;
      const targetAudioSecs = getAudioOffsetForBeat(track, beat1Based);

      if (!withCountIn) {
        launchBackingAudio(targetAudioSecs, firstBeatAudioTime);
        return;
      }

      const countInSecs = 8 * secondsPerBeat; // 2 measures = 8 beats
      if (targetAudioSecs >= countInSecs) {
        launchBackingAudio(targetAudioSecs - countInSecs, firstBeatAudioTime);
      } else {
        const missingLeadInSecs = countInSecs - targetAudioSecs;
        launchBackingAudio(0, firstBeatAudioTime + missingLeadInSecs);
      }
    },
    [getAudioOffsetForBeat, launchBackingAudio],
  );

  const stopBackingAudio = useCallback(() => {
    ytSyncAnchorRef.current = null;
    if (ytStartTimerRef.current !== null) {
      window.clearTimeout(ytStartTimerRef.current);
      ytStartTimerRef.current = null;
    }
    try {
      getMultitrackEngine().stop();
    } catch {}
    try {
      ytPlayerRef.current?.pauseVideo?.();
    } catch {}
  }, [getMultitrackEngine, ytPlayerRef]);

  const stopEngine = useCallback(() => {
    isPlayingRef.current = false;
    setIsPlaying(false);
    setIsCountingIn(false);
    isCountingInRef.current = false;
    shortCountInActiveRef.current = false;
    setIsHolding(false);
    isHoldingRef.current = false;
    setQueuedGuideId(null);
    queuedGuideIdRef.current = null;
    setQueuedSequenceIndex(null);
    queuedSequenceIndexRef.current = null;
    queuedNextSongRef.current = false;
    transitionCountdownRef.current = 0;
    setIsNextSongQueued(false);
    setSectionBeats({ current: 0, total: 0 });
    setElapsedSeconds(0);
    sectionTimingRef.current = { startAudioTime: 0, totalBeats: 0, bpm: 120 };
    workspaceContainerRef.current?.style.setProperty("--live-section-progress", "0");
    stopWorkerClock();
    clearScheduledUiTimers();
    cancelFutureAudio();
    stopBackingAudio();
    setVisualBeat(0);
  }, [
    cancelFutureAudio,
    clearScheduledUiTimers,
    setElapsedSeconds,
    setIsCountingIn,
    setIsHolding,
    setIsNextSongQueued,
    setIsPlaying,
    setQueuedGuideId,
    setQueuedSequenceIndex,
    setSectionBeats,
    setVisualBeat,
    stopBackingAudio,
    stopWorkerClock,
    workspaceContainerRef,
  ]);

  const scheduleNote = useCallback(
    (beatNumber: number, time: number, didWrapHoldLoop: boolean) => {
      const currentActiveTrack = activeTrackRef.current;
      const bpm = currentActiveTrack?.bpm || 120;
      const clickOnly = isClickOnlyModeRef.current;
      let effectiveBeat = beatNumber;
      let relativeBeat = (((effectiveBeat - 1) % 4) + 4) % 4 + 1;
      let didJumpSection = false;

      if (!clickOnly && currentActiveTrack?.sequence && currentActiveTrack.sequence.length > 0) {
        const bound = sequenceBoundsRef.current.find(
          (b) => effectiveBeat >= b.startIndex && effectiveBeat <= b.endIndex,
        );
        if (bound) {
          relativeBeat = ((effectiveBeat - bound.startIndex) % 4) + 1;
        }
      }

      let isDownbeat = relativeBeat === 1;

      if (!clickOnly && didWrapHoldLoop && effectiveBeat > 0) {
        startBackingAudioAtBeat(currentActiveTrack, effectiveBeat, time);
        const holdBound = sequenceBoundsRef.current[activeSequenceIndexRef.current];
        if (holdBound) {
          sectionTimingRef.current = {
            startAudioTime: time,
            totalBeats: holdBound.endIndex - holdBound.startIndex + 1,
            bpm,
          };
        }
      }

      // Dynamic Next Song Transition Engine
      if (queuedNextSongRef.current && isDownbeat) {
        queuedNextSongRef.current = false;
        transitionCountdownRef.current = 4;
      }

      if (transitionCountdownRef.current > 0) {
        if (!clickOnly) {
          playZeroLatencyAudio(`count_${transitionCountdownRef.current}`, guideVolumeRef.current, time);
        }
        transitionCountdownRef.current--;

        if (transitionCountdownRef.current === 0) {
          scheduleUiCallback(() => {
            const currentTracks = tracksRef.current;
            const currentId = activeTrackIdRef.current;
            const currentIndex = currentTracks.findIndex((t) => t.id === currentId);

            if (currentIndex !== -1 && currentIndex < currentTracks.length - 1) {
              const nextTrack = currentTracks[currentIndex + 1];

              setActiveTrackId(nextTrack.id);
              activeTrackIdRef.current = nextTrack.id;
              activeTrackRef.current = nextTrack;
              setIsNextSongQueued(false);
              selectYoutubeVideoId(extractYoutubeVideoId(nextTrack.youtubeUrl));

              const { triggers, bounds } = buildSequenceTimeline(nextTrack.sequence);
              sequenceTriggersRef.current = triggers;
              sequenceBoundsRef.current = bounds;

              if (audioContextRef.current) {
                const oldSecs = 60.0 / (currentTracks[currentIndex].bpm || 120);
                const newSecs = 60.0 / (nextTrack.bpm || 120);
                const timeSinceLast = audioContextRef.current.currentTime - (nextNoteTimeRef.current - oldSecs);
                nextNoteTimeRef.current =
                  audioContextRef.current.currentTime + newSecs * (1 - timeSinceLast / oldSecs);
              }

              currentBeatInSequenceRef.current = 1;
              targetStartBeatRef.current = 1;
              activeSequenceIndexRef.current = 0;
              setActiveSequenceIndex(0);
              const firstBound = bounds[0];
              sectionTimingRef.current = {
                startAudioTime: audioContextRef.current?.currentTime || 0,
                totalBeats: firstBound ? firstBound.endIndex - firstBound.startIndex + 1 : 0,
                bpm: nextTrack.bpm || 120,
              };
              startBackingAudioAtBeat(nextTrack, 1);
            } else {
              stopEngine();
            }
          }, (time - (audioContextRef.current?.currentTime || 0)) * 1000);
        }
      }

      // 1. QUANTIZED SECTION JUMP QUEUE
      if (!clickOnly && effectiveBeat > 0 && isDownbeat && queuedSequenceIndexRef.current !== null) {
        const targetSeqIdx = queuedSequenceIndexRef.current;
        const targetBound = sequenceBoundsRef.current[targetSeqIdx];
        const newStartBeat = targetBound?.startIndex;
        const newCueId = targetBound?.cueId;
        if (newStartBeat && targetBound) {
          cancelFutureAudio();
          clearScheduledUiTimers();
          didJumpSection = true;
          effectiveBeat = newStartBeat;
          relativeBeat = 1;
          isDownbeat = true;
          currentBeatInSequenceRef.current = newStartBeat;
          activeSequenceIndexRef.current = targetSeqIdx;
          sectionTimingRef.current = {
            startAudioTime: time,
            totalBeats: targetBound.endIndex - targetBound.startIndex + 1,
            bpm,
          };
          startBackingAudioAtBeat(currentActiveTrack, newStartBeat, time);
          if (newCueId) {
            playZeroLatencyAudio(newCueId, guideVolumeRef.current, time);
            shortCountInActiveRef.current = true;
          }
          scheduleUiCallback(() => {
            setActiveSequenceIndex(targetSeqIdx);
            setQueuedSequenceIndex(null);
            if (newCueId) {
              setDynamicFlashId(newCueId);
              scheduleUiCallback(() => setDynamicFlashId(null), 150);
            }
          }, (time - (audioContextRef.current?.currentTime || 0)) * 1000);
        } else {
          scheduleUiCallback(() => setQueuedSequenceIndex(null), 0);
        }
        queuedSequenceIndexRef.current = null;
      }

      // 2. MANUAL JUMP QUEUE
      if (!clickOnly && effectiveBeat > 0 && isDownbeat && queuedGuideIdRef.current) {
        const guideIdToPlay = queuedGuideIdRef.current;
        playZeroLatencyAudio(guideIdToPlay, guideVolumeRef.current, time);
        shortCountInActiveRef.current = true;
        queuedGuideIdRef.current = null;
        scheduleUiCallback(() => setQueuedGuideId(null), (time - (audioContextRef.current?.currentTime || 0)) * 1000);
      }

      // 3. TRACK ACTIVE SEQUENCE BLOCK
      let nextActiveSeqIdx: number | null = null;
      if (
        !clickOnly &&
        !didJumpSection &&
        effectiveBeat > 0 &&
        isDownbeat &&
        currentActiveTrack?.sequence &&
        currentActiveTrack.sequence.length > 0
      ) {
        const matchingBound = sequenceBoundsRef.current.find(
          (b) => effectiveBeat >= b.startIndex && effectiveBeat <= b.endIndex,
        );
        if (matchingBound && matchingBound.seqIdx !== activeSequenceIndexRef.current) {
          activeSequenceIndexRef.current = matchingBound.seqIdx;
          nextActiveSeqIdx = matchingBound.seqIdx;
          sectionTimingRef.current = {
            startAudioTime: time,
            totalBeats: matchingBound.endIndex - matchingBound.startIndex + 1,
            bpm,
          };
        }
      }

      // Batched per-beat UI update
      const beatForUi = relativeBeat;
      const absBeatForUi = effectiveBeat;
      scheduleUiCallback(() => {
        if (!isPlayingRef.current) return;
        setVisualBeat(beatForUi);
        if (nextActiveSeqIdx !== null) {
          setActiveSequenceIndex(nextActiveSeqIdx);
        }
        if (absBeatForUi >= 1) {
          const wholeSecs = Math.floor(((absBeatForUi - 1) * 60) / bpm);
          setElapsedSeconds((prev) => (Math.floor(prev) === wholeSecs ? prev : wholeSecs));
        }
        if (!clickOnly && currentActiveTrack?.sequence && currentActiveTrack.sequence.length > 0) {
          const bound = sequenceBoundsRef.current.find(
            (b) => absBeatForUi >= b.startIndex && absBeatForUi <= b.endIndex,
          );
          if (bound) {
            const nextCur = absBeatForUi - bound.startIndex + 1;
            const nextTot = bound.endIndex - bound.startIndex + 1;
            setSectionBeats((prev) =>
              prev.current === nextCur && prev.total === nextTot ? prev : { current: nextCur, total: nextTot },
            );
          } else {
            const targetBound = sequenceBoundsRef.current[activeSequenceIndexRef.current];
            if (targetBound) {
              const nextTot = targetBound.endIndex - targetBound.startIndex + 1;
              setSectionBeats((prev) =>
                prev.current === 0 && prev.total === nextTot ? prev : { current: 0, total: nextTot },
              );
            }
          }
        }
      }, (time - (audioContextRef.current?.currentTime || 0)) * 1000);

      // 4. AUTO SEQUENCE TRIGGER
      if (!clickOnly && !didJumpSection && effectiveBeat > 0 && sequenceTriggersRef.current[effectiveBeat]) {
        const isBeforeTargetDuringCountIn = isCountingInRef.current && effectiveBeat < targetStartBeatRef.current;
        if (!isBeforeTargetDuringCountIn && !isHoldingRef.current) {
          const t = sequenceTriggersRef.current[effectiveBeat];
          playZeroLatencyAudio(t.cueId, guideVolumeRef.current, time);
          scheduleUiCallback(() => {
            setDynamicFlashId(t.cueId);
            scheduleUiCallback(() => setDynamicFlashId(null), 150);
          }, (time - (audioContextRef.current?.currentTime || 0)) * 1000);
        }
      }

      // 5. METRONOME CLICK
      const currentClick = clickSoundRef.current;
      playZeroLatencyAudio(
        isDownbeat ? `metronome_${currentClick}_1` : `metronome_${currentClick}_2`,
        clickVolumeRef.current,
        time,
      );

      // 6. TARGETED COUNT-IN VOICE CUES (suppressed in Click-Only "None" mode)
      if (!clickOnly && isCountingInRef.current && effectiveBeat < targetStartBeatRef.current) {
        const countInOffset = effectiveBeat - targetStartBeatRef.current + 1;
        if (countInOffset === -7 && activeGuideForCountInRef.current) {
          playZeroLatencyAudio(activeGuideForCountInRef.current, guideVolumeRef.current, time);
        } else if (countInOffset === -5) {
          playZeroLatencyAudio("count_2", guideVolumeRef.current, time);
        } else if (countInOffset === -3) {
          playZeroLatencyAudio("count_1", guideVolumeRef.current, time);
        } else if (countInOffset === -2) {
          playZeroLatencyAudio("count_2", guideVolumeRef.current, time);
        } else if (countInOffset === -1) {
          playZeroLatencyAudio("count_3", guideVolumeRef.current, time);
        } else if (countInOffset === 0) {
          playZeroLatencyAudio("count_4", guideVolumeRef.current, time);
        }
      }

      // 7. IN-PLAY SHORT COUNT-IN
      if (!clickOnly && shortCountInActiveRef.current) {
        if (relativeBeat === 2) playZeroLatencyAudio("count_2", guideVolumeRef.current, time);
        else if (relativeBeat === 3) playZeroLatencyAudio("count_3", guideVolumeRef.current, time);
        else if (relativeBeat === 4) {
          playZeroLatencyAudio("count_4", guideVolumeRef.current, time);
          shortCountInActiveRef.current = false;
        }
      }
    },
    [
      cancelFutureAudio,
      clearScheduledUiTimers,
      playZeroLatencyAudio,
      scheduleUiCallback,
      selectYoutubeVideoId,
      setActiveSequenceIndex,
      setActiveTrackId,
      setDynamicFlashId,
      setElapsedSeconds,
      setIsNextSongQueued,
      setQueuedGuideId,
      setQueuedSequenceIndex,
      setSectionBeats,
      setVisualBeat,
      startBackingAudioAtBeat,
      stopEngine,
    ],
  );

  const clockTick = useCallback(() => {
    const ctx = audioContextRef.current;
    const currentActiveTrack = activeTrackRef.current;
    if (!ctx || !currentActiveTrack || !isPlayingRef.current) return;

    // Continuous YouTube IFrame decoder lock & drift sync (matching Live page hardware clock)
    if (
      audioSourceRef.current === "youtube" &&
      isYoutubeSyncEnabledRef.current &&
      !isYtBufferingRef?.current &&
      ytSyncAnchorRef.current &&
      ctx.state === "running"
    ) {
      const player = ytPlayerRef.current;
      if (player && typeof player.getCurrentTime === "function" && player.getPlayerState?.() === 1) {
        const ytTimeSecs = player.getCurrentTime();
        const anchor = ytSyncAnchorRef.current;
        if (ytTimeSecs > 0 && Math.abs(ytTimeSecs - anchor.lastObservedYtTime) > 0.0005) {
          anchor.lastObservedYtTime = ytTimeSecs;
          anchor.calibrationSamples += 1;
          const expectedMediaTime =
            anchor.mediaOffsetSecs + Math.max(0, ctx.currentTime - anchor.audioTime);
          const driftSecs = ytTimeSecs - expectedMediaTime;
          const isInitialLock = anchor.calibrationSamples <= 5 && Math.abs(driftSecs) > 0.025;
          if (isInitialLock || Math.abs(driftSecs) > 0.14) {
            nextNoteTimeRef.current -= driftSecs;
            sectionTimingRef.current.startAudioTime -= driftSecs;
            anchor.audioTime -= driftSecs;
          } else if (Math.abs(driftSecs) > 0.008) {
            const nudge = driftSecs * 0.12;
            nextNoteTimeRef.current -= nudge;
            sectionTimingRef.current.startAudioTime -= nudge;
            anchor.audioTime -= nudge;
          }
        }
      }
    }

    // Generous 180ms hardware lookahead prevents any beat skips during UI interaction
    const scheduleAheadTime = 0.18;
    const secondsPerBeat = 60.0 / (currentActiveTrack.bpm || 120);

    while (nextNoteTimeRef.current < ctx.currentTime + scheduleAheadTime) {
      let didWrapHoldLoop = false;
      if (
        !isClickOnlyModeRef.current &&
        currentActiveTrack.sequence &&
        currentActiveTrack.sequence.length > 0 &&
        isHoldingRef.current
      ) {
        const currentBound = sequenceBoundsRef.current[activeSequenceIndexRef.current];
        if (currentBound && currentBeatInSequenceRef.current > currentBound.endIndex) {
          currentBeatInSequenceRef.current = currentBound.startIndex;
          didWrapHoldLoop = true;
        }
      }

      scheduleNote(currentBeatInSequenceRef.current, nextNoteTimeRef.current, didWrapHoldLoop);
      nextNoteTimeRef.current += secondsPerBeat;
      currentBeatInSequenceRef.current++;

      if (isCountingInRef.current && currentBeatInSequenceRef.current === targetStartBeatRef.current) {
        isCountingInRef.current = false;
        const sectionDownbeatTime = nextNoteTimeRef.current;
        const targetBound = sequenceBoundsRef.current[activeSequenceIndexRef.current];
        sectionTimingRef.current = {
          startAudioTime: sectionDownbeatTime,
          totalBeats: targetBound ? targetBound.endIndex - targetBound.startIndex + 1 : 0,
          bpm: currentActiveTrack.bpm || 120,
        };
        scheduleUiCallback(() => setIsCountingIn(false), (sectionDownbeatTime - ctx.currentTime) * 1000);
      }
    }
  }, [isYtBufferingRef, scheduleNote, scheduleUiCallback, setIsCountingIn, ytPlayerRef]);

  const clockTickRef = useRef(clockTick);
  clockTickRef.current = clockTick;

  const startWorkerClock = useCallback(() => {
    stopWorkerClock();
    try {
      const workerCode = `
        let timerId = null;
        self.onmessage = function(e) {
          if (e.data === "start") {
            postMessage("tick");
            timerId = setInterval(() => postMessage("tick"), 20);
          } else if (e.data === "stop") {
            if (timerId !== null) clearInterval(timerId);
            timerId = null;
          }
        };
      `;
      const blob = new Blob([workerCode], { type: "application/javascript" });
      const url = URL.createObjectURL(blob);
      workerUrlRef.current = url;
      const worker = new Worker(url);
      workerRef.current = worker;
      worker.onmessage = (event) => {
        if (event.data === "tick" && isPlayingRef.current) {
          clockTickRef.current();
        }
      };
      worker.postMessage("start");
    } catch {
      fallbackIntervalRef.current = window.setInterval(() => {
        if (isPlayingRef.current) clockTickRef.current();
      }, 20);
    }
  }, [stopWorkerClock]);

  const startEngine = useCallback(
    (withCountIn: boolean = false, overrideGuideId: string | null = null, overrideStartSeqIdx: number = 0) => {
      const track = activeTrackRef.current || activeTrack;
      if (!track) return;
      initAudioContext();
      const ctx = getAudioContext();
      if (!ctx) return;
      if (ctx.state === "suspended") ctx.resume();
      audioContextRef.current = ctx;
      if (isPlayingRef.current) stopEngine();

      isPlayingRef.current = true;
      setIsPlaying(true);
      const firstBeatAudioTime = ctx.currentTime + 0.05;
      nextNoteTimeRef.current = firstBeatAudioTime;
      let startBeat = 1;
      let countInGuide = overrideGuideId;

      if (!isClickOnlyModeRef.current && track.sequence.length > 0) {
        const safeIdx = Math.max(0, Math.min(overrideStartSeqIdx, track.sequence.length - 1));
        startBeat = sequenceBoundsRef.current[safeIdx]?.startIndex || 1;
        if (!overrideGuideId) countInGuide = track.sequence[safeIdx]?.cueId || "Intro";
        setActiveSequenceIndex(safeIdx);
        activeSequenceIndexRef.current = safeIdx;
      }

      targetStartBeatRef.current = startBeat;
      const startBound = sequenceBoundsRef.current[activeSequenceIndexRef.current];
      const bpm = track.bpm || 120;

      // Schedule Stems / YouTube with Case 1 (>= 2 measures offset) vs Case 2 (< 2 measures offset)
      startBackingAudioWithCountIn(track, startBeat, withCountIn, firstBeatAudioTime);

      if (withCountIn) {
        setIsCountingIn(true);
        isCountingInRef.current = true;
        currentBeatInSequenceRef.current = startBeat - 8;
        activeGuideForCountInRef.current = isClickOnlyModeRef.current ? null : countInGuide;
        sectionTimingRef.current = {
          startAudioTime: firstBeatAudioTime + (8 * 60) / bpm,
          totalBeats: startBound ? startBound.endIndex - startBound.startIndex + 1 : 0,
          bpm,
        };
      } else {
        setIsCountingIn(false);
        isCountingInRef.current = false;
        currentBeatInSequenceRef.current = startBeat;
        sectionTimingRef.current = {
          startAudioTime: firstBeatAudioTime,
          totalBeats: startBound ? startBound.endIndex - startBound.startIndex + 1 : 0,
          bpm,
        };
        if (!isClickOnlyModeRef.current && countInGuide) {
          playZeroLatencyAudio(countInGuide, guideVolumeRef.current, firstBeatAudioTime);
          scheduleUiCallback(() => {
            setDynamicFlashId(countInGuide);
            scheduleUiCallback(() => setDynamicFlashId(null), 150);
          }, (firstBeatAudioTime - ctx.currentTime) * 1000);
        }
      }

      clockTickRef.current();
      startWorkerClock();
    },
    [
      activeTrack,
      getAudioContext,
      initAudioContext,
      playZeroLatencyAudio,
      scheduleUiCallback,
      setActiveSequenceIndex,
      setDynamicFlashId,
      setIsCountingIn,
      setIsPlaying,
      startBackingAudioWithCountIn,
      startWorkerClock,
      stopEngine,
    ],
  );

  const triggerNextSong = useCallback(() => {
    initAudioContext();
    const currentIdx = tracksRef.current.findIndex((t) => t.id === activeTrackIdRef.current);
    if (currentIdx === -1 || currentIdx >= tracksRef.current.length - 1) return;

    if (!isPlayingRef.current) {
      const nextTrack = tracksRef.current[currentIdx + 1];
      setActiveTrackId(nextTrack.id);
      setActiveSequenceIndex(0);
      activeSequenceIndexRef.current = 0;
    } else {
      queuedNextSongRef.current = true;
      setIsNextSongQueued(true);
      setDynamicFlashId("D_Next Song");
      scheduleUiCallback(() => setDynamicFlashId(null), 150);
    }
  }, [initAudioContext, scheduleUiCallback, setActiveSequenceIndex, setActiveTrackId, setDynamicFlashId, setIsNextSongQueued]);

  const navigateSequenceStep = useCallback((dir: -1 | 1) => {
    const seqLen = activeTrackRef.current?.sequence.length || 0;
    if (seqLen === 0) return;
    const baseIdx = queuedSequenceIndexRef.current ?? activeSequenceIndexRef.current;
    const nextIdx = Math.max(0, Math.min(seqLen - 1, baseIdx + dir));
    if (!isPlayingRef.current) {
      setActiveSequenceIndex(nextIdx);
      activeSequenceIndexRef.current = nextIdx;
    } else {
      setQueuedSequenceIndex(nextIdx);
    }
    return nextIdx;
  }, [setActiveSequenceIndex, setQueuedSequenceIndex]);

  const adjustLiveTempo = useCallback((oldBpm: number, newBpm: number) => {
    if (!isPlayingRef.current || !audioContextRef.current) return;
    const oldSecs = 60.0 / (oldBpm || 120);
    const newSecs = 60.0 / (newBpm || 120);
    const now = audioContextRef.current.currentTime;
    const timeSinceLast = now - (nextNoteTimeRef.current - oldSecs);
    nextNoteTimeRef.current = now + newSecs * (1 - timeSinceLast / oldSecs);
    sectionTimingRef.current = {
      ...sectionTimingRef.current,
      bpm: newBpm,
    };
  }, []);

  // 60fps Hardware-Clock Progress Loop (Smooth Section Pad & Header Bars, Zero React Re-renders)
  useEffect(() => {
    if (!isPlaying) {
      workspaceContainerRef.current?.style.setProperty("--live-section-progress", "0");
      return;
    }
    let rafId = 0;
    const tick = () => {
      const ctx = audioContextRef.current;
      const { startAudioTime, totalBeats, bpm } = sectionTimingRef.current;
      if (ctx && !isCountingInRef.current && !isClickOnlyModeRef.current && totalBeats > 0 && bpm > 0) {
        const beatDuration = 60 / bpm;
        const elapsedBeats = (ctx.currentTime - startAudioTime) / beatDuration;
        const ratio = Math.max(0, Math.min(1, elapsedBeats / totalBeats));
        workspaceContainerRef.current?.style.setProperty("--live-section-progress", ratio.toFixed(4));
      } else {
        workspaceContainerRef.current?.style.setProperty("--live-section-progress", "0");
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, workspaceContainerRef]);

  useEffect(() => {
    return () => {
      stopWorkerClock();
      clearScheduledUiTimers();
      cancelFutureAudio();
      stopBackingAudio();
      if (audioContextRef.current && audioContextRef.current.state !== "closed") {
        audioContextRef.current.suspend();
      }
    };
  }, [cancelFutureAudio, clearScheduledUiTimers, stopBackingAudio, stopWorkerClock]);

  return {
    isPlayingRef,
    activeSequenceIndexRef,
    startEngine,
    stopEngine,
    triggerNextSong,
    navigateSequenceStep,
    adjustLiveTempo,
  };
}
