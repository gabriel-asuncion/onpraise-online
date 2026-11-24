import { useEffect, useRef } from "react";
import { SongRecord, ArrangementSection, CompiledBeatMap, CompiledSectionToken } from "../types/setlist";
import { getMetronomePulse, getMetronomeStep, getMissedClickSteps, type MetronomePattern, type MetronomeSpeed } from "../../../../../lib/metronome";
import { getOffsetMidiBeat } from "./midiInput";
import {
  getTimelineCalloutEvents,
  getTimelineDurationBeats,
  getTimelineMeasureBeat,
  getTimelineMeter,
  getYoutubeTimeForTimeline
} from "../utils/timeline";

export interface HardwareClockConfig {
  isPlayingFlow: boolean;
  playbackSessionId?: number;
  isPlayingRef: React.MutableRefObject<boolean>;
  activeSongRef: React.MutableRefObject<SongRecord | null>;
  playingSongRef: React.MutableRefObject<SongRecord | null>;
  sectionsRef: React.MutableRefObject<ArrangementSection[]>;
  playingSectionsRef: React.MutableRefObject<ArrangementSection[]>;
  currentSectionIndexRef: React.MutableRefObject<number>;
  setCurrentSectionIndex: (idx: number) => void;
  beatMapRef: React.MutableRefObject<CompiledBeatMap>;
  astTreeRef: React.MutableRefObject<CompiledSectionToken[]>;
  mdSectionStartTimeRef: React.MutableRefObject<number | null>;
  audioLatencyOffsetMs: number;
  localClickOffsetMsRef?: React.MutableRefObject<number>;
  isYtBackingTrackStartRef: React.MutableRefObject<boolean>;
  backdropProgressRef: React.MutableRefObject<HTMLDivElement | null>;
  accentProgressBarRef: React.MutableRefObject<HTMLDivElement | null>;
  simplifiedProgressBarRef: React.MutableRefObject<HTMLDivElement | null>;
  hasPlayedCueRef: React.MutableRefObject<boolean>;
  queuedSectionIndexRef: React.MutableRefObject<number | null>;
  queuedTrackIndexRef: React.MutableRefObject<number | null>;
  tracksListRef?: React.MutableRefObject<any[]>;
  isYtBufferingRef?: React.MutableRefObject<boolean>;
  isDoubleMetronomeEnabledRef: React.MutableRefObject<boolean>;
  metronomeSpeedRef?: React.MutableRefObject<MetronomeSpeed>;
  metronomePatternRef?: React.MutableRefObject<MetronomePattern>;
  onMidiBeat?: (beat: number | null) => void;
  lastAudioBeatRef: React.MutableRefObject<number>;
  lastVisualBeatRef: React.MutableRefObject<number>;
  lastBeatRef: React.MutableRefObject<number>;
  lastVisualMeasureLengthRef: React.MutableRefObject<number>;
  setCurrentMeasureLength: (len: number) => void;
  pendingQuantizedJumpRef: React.MutableRefObject<any>;
  pendingSongCrossfadeRef?: React.MutableRefObject<{
    nextTrackIndex: number;
    targetSectionIndex: number;
    fadeStartTime: number;
    songEndTime: number;
  } | null>;
  onTriggerSongCrossfade?: (
    nextTrackIndex: number,
    targetSectionIndex: number,
    fadeStartGlobalTime: number,
    songEndGlobalTime: number,
    fadeDurationSecs: number,
  ) => boolean;
  onCompleteSongCrossfade?: (
    nextTrackIndex: number,
    targetSectionIndex: number,
    songEndGlobalTime: number,
  ) => void;
  getGlobalTime: () => number;
  getYoutubeTime?: () => number | null;
  seekYoutubeTo?: (seconds: number) => void;
  executeJumpNow: (
    trackIdx: number,
    secIdx: number,
    time: number,
    isInitialStart?: boolean,
    youtubeSyncMode?: "explicit-jump"
  ) => void;
  localPresenceUserRef: React.MutableRefObject<any>;
  sendSupabaseBroadcast: (payload: any) => void;
  updateMetronomeUI: (beat: number, isPlaying: boolean, measureLength?: number, absoluteBeat?: number) => void;
  activeLineIndexRef: React.MutableRefObject<number>;
  setActiveLineIndex: (idx: number) => void;
  activeRepeatIndexRef?: React.MutableRefObject<number>;
  setActiveRepeatIndex?: (idx: number) => void;
  pickNextTrackIndex?: () => number | null;
  useFullMediaDuration?: boolean;
  getRemainingMediaMs?: () => number | null;
  handleAdvanceToNextSetlistTrack: () => void;
  sectionStartTimeRef: React.MutableRefObject<number>;
  pauseOffsetMsRef: React.MutableRefObject<number>;
  animationFrameRef: React.MutableRefObject<number | null>;
  playingTrackIndexRef: React.MutableRefObject<number>;

  playGuideCue?: (name: string) => void;
  triggerCalloutSound?: (fileKey: string, time: number) => void;
  cancelFutureAudio?: () => void;
  getAudioContext?: () => AudioContext | null;
  triggerMetronomeSound?: (beat: number, time: number) => void;
  audioContextStartTimeRef?: React.MutableRefObject<number | null>;
  scheduledClicksRef?: React.MutableRefObject<{ source: AudioBufferSourceNode, audioTime: number }[]>;
  pendingAudioClockCorrectionRef?: React.MutableRefObject<{
    correctionMs: number;
    applyAtAudioTime: number | null;
  } | null>;
}

export function useHardwareClock(config: HardwareClockConfig) {
  const workerRef = useRef<Worker | null>(null);
  const workerUrlRef = useRef<string | null>(null);
  const fallbackTimerRef = useRef<NodeJS.Timeout | null>(null);

  const configRef = useRef(config);
  configRef.current = config;

  useEffect(() => {
    let isActive = true;
    const killEngine = () => {
      isActive = false;
      const worker = workerRef.current;
      const workerUrl = workerUrlRef.current;
      if (worker) {
        try {
          worker.postMessage('stop');
        } catch (error) {
          console.warn("Playback worker stop message failed; terminating it directly.", error);
        }
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
      }
      if (workerUrl && workerUrlRef.current === workerUrl) {
        URL.revokeObjectURL(workerUrl);
        workerUrlRef.current = null;
      }
      if (fallbackTimerRef.current) { clearInterval(fallbackTimerRef.current); fallbackTimerRef.current = null; }
    };

    if (!config.isPlayingFlow || !config.activeSongRef.current || config.sectionsRef.current.length === 0) {
      killEngine(); return;
    }

    if (config.pauseOffsetMsRef.current > 0) config.sectionStartTimeRef.current = performance.now() - config.pauseOffsetMsRef.current;
    else config.sectionStartTimeRef.current = performance.now();

    config.lastBeatRef.current = 0;
    let previousClickStep: number | null = null;
    let lastMidiBeat: number | null = null;
    const scheduledCalloutTimestamps = new Map<string, number>();
    let lastCalloutResetSignature = "";
    let announcedCueKey = "";
    let lastHeartbeatTime = 0;
    let lastYoutubeResyncTime = 0;
    let lastObservedYtTime = -1;
    let ytCalibrationSamples = 0;
    const clockExecutionTick = () => {
      if (!isActive) return;
      const c = configRef.current;

      if (!c.isPlayingRef.current || !c.activeSongRef.current || c.sectionsRef.current.length === 0) return;

      if (c.pendingSongCrossfadeRef?.current) {
        const { nextTrackIndex, targetSectionIndex, songEndTime } = c.pendingSongCrossfadeRef.current;
        if (c.getGlobalTime() >= songEndTime - 30) {
          c.pendingSongCrossfadeRef.current = null;
          c.onCompleteSongCrossfade?.(nextTrackIndex, targetSectionIndex, songEndTime);
          return;
        }
      }

      if (c.pendingQuantizedJumpRef.current) {
        const { trackIndex, sectionIndex, jumpTime } = c.pendingQuantizedJumpRef.current;
        if (c.getGlobalTime() >= jumpTime - 95) {
          c.pendingQuantizedJumpRef.current = null;
          c.executeJumpNow(trackIndex, sectionIndex, jumpTime, false, "explicit-jump");
          return;
        }
      }

      const isCurrentlyMD = c.localPresenceUserRef.current?.isMD === true;
      const song = c.playingSongRef.current || c.activeSongRef.current;
      const meter = getTimelineMeter(song.section_timings);
      const secs = c.playingSectionsRef.current;
      const idx = c.currentSectionIndexRef.current;
      const currentSection = secs[idx];

      if (!currentSection) { c.handleAdvanceToNextSetlistTrack(); return; }

      const beatSpeedMsCurrent = (60 / (song.tempo || 75)) * 1000;
      const isSpacer = currentSection.section_name.toLowerCase().startsWith("spacer");
      const spacerDurationBeats = isSpacer
        ? getTimelineDurationBeats(song.section_timings, idx, currentSection.id, song.default_structure) ?? 0.5
        : 0;
      const timings = isSpacer
        ? { measures: 0, beats: spacerDurationBeats, repeats: 0, head_m: 0, tail_m: 0 }
        : song.section_timings?.[currentSection.section_name] || { measures: 4, beats: 0, repeats: 0, head_m: 0, tail_m: 0 };
      const sectionMultiplier = (timings.repeats || 0) + 1;
      const headBeats = (timings.head_m || 0) * meter.quarterBeatsPerMeasure;
      const tailBeats = (timings.tail_m || 0) * meter.quarterBeatsPerMeasure;

      let baseLoopBeats = ((timings.measures || 0) * meter.quarterBeatsPerMeasure) + (timings.beats || 0);
      let totalCoreBeats = baseLoopBeats * sectionMultiplier;

      let lineTimingsObj = timings.line_timings;
      if (typeof lineTimingsObj === 'string') {
        try { lineTimingsObj = JSON.parse(lineTimingsObj); } catch(e){}
      }

      const currentAstNode = c.astTreeRef.current[idx];
      const parsedLinesCount = currentAstNode?.lines?.length || 1;

      let calculatedBaseLoopBeats = 0;
      const lineBeatsArray: number[] = [];

      if (lineTimingsObj && Object.keys(lineTimingsObj).length > 0) {
        for (let i = 0; i < parsedLinesCount; i++) {
          const t = lineTimingsObj[String(i)] || { measures: 0, beats: 0 };
          const lineMult = (t.repeats || 0) + 1;
          const base = (((Number(t.measures) || 0) * meter.quarterBeatsPerMeasure) + (Number(t.beats) || 0)) * lineMult;
          lineBeatsArray.push(base);
          calculatedBaseLoopBeats += base;
        }
        if (calculatedBaseLoopBeats > 0) {
          baseLoopBeats = calculatedBaseLoopBeats;
          totalCoreBeats = baseLoopBeats * sectionMultiplier;
        }
      }

      let totalBeats = totalCoreBeats + headBeats + tailBeats;
      const totalDurationMs = totalBeats * beatSpeedMsCurrent;

      if (!c.mdSectionStartTimeRef.current || isNaN(c.mdSectionStartTimeRef.current)) return;

      const globalNow = c.getGlobalTime();
      const sectionStartBeat = c.beatMapRef.current.sectionStartBeats[idx] || 0;
      if (isCurrentlyMD && globalNow - lastHeartbeatTime >= 1000) {
        lastHeartbeatTime = globalNow;
        const elapsedBeats = Math.floor(
          (globalNow - c.mdSectionStartTimeRef.current) / beatSpeedMsCurrent
        );
        c.sendSupabaseBroadcast({
          action: "HEARTBEAT",
          trackIndex: c.playingTrackIndexRef.current,
          sectionIndex: idx,
          mdSectionStartTime: c.mdSectionStartTimeRef.current,
          mdAbsoluteBeat: sectionStartBeat + elapsedBeats,
          mdGlobalBeatTime: c.mdSectionStartTimeRef.current + elapsedBeats * beatSpeedMsCurrent,
          isYtSource: c.isYtBackingTrackStartRef.current,
        });
      }

      let elapsedMs = 0;
      elapsedMs = globalNow - c.mdSectionStartTimeRef.current;

      if (c.isYtBackingTrackStartRef.current && !c.isYtBufferingRef?.current) {
        const ytTimeSecs = c.getYoutubeTime?.() ?? null;
        if (ytTimeSecs !== null && c.seekYoutubeTo && globalNow - lastYoutubeResyncTime >= 2000) {
          const expectedYoutubeTime = getYoutubeTimeForTimeline(
            sectionStartBeat,
            elapsedMs,
            song.tempo,
            song.youtube_sync_offset_ms || 0
          );
          if (Math.abs(ytTimeSecs - expectedYoutubeTime) > 0.75) {
            c.seekYoutubeTo(Math.max(0, expectedYoutubeTime));
            lastYoutubeResyncTime = globalNow;
          }
        }
      }

      const visualElapsedMs = Math.max(0, elapsedMs);

      const progressRatio = Math.min(1, visualElapsedMs / totalDurationMs);
      if (c.backdropProgressRef.current) c.backdropProgressRef.current.style.transform = `scaleX(${progressRatio})`;
      if (c.accentProgressBarRef.current) c.accentProgressBarRef.current.style.transform = `scaleX(${progressRatio})`;
      if (c.simplifiedProgressBarRef.current) c.simplifiedProgressBarRef.current.style.transform = `scaleX(${progressRatio})`;

      const msRemaining = totalDurationMs - visualElapsedMs;
      const measureDurationMs = beatSpeedMsCurrent * meter.quarterBeatsPerMeasure;

      // Trigger crossfade in the final beats leading up to a queued next-song section OR automatic song end
      const fourBeatsMs = beatSpeedMsCurrent * 4;
      const maxFadeWindowMs = Math.min(fourBeatsMs, Math.max(beatSpeedMsCurrent, totalDurationMs * 0.75));
      const hasQueuedCrossTrackJump =
        c.queuedSectionIndexRef.current !== null &&
        c.queuedTrackIndexRef.current !== null &&
        c.queuedTrackIndexRef.current !== c.playingTrackIndexRef.current;

      const canControlTransitions = isCurrentlyMD || !c.localPresenceUserRef.current;

      if (
        canControlTransitions &&
        !c.pendingQuantizedJumpRef.current &&
        !c.pendingSongCrossfadeRef?.current &&
        c.onTriggerSongCrossfade
      ) {
        if (hasQueuedCrossTrackJump) {
          // Double-click queued next-song section: wait until the final beats of the current section
          const queuedTrackIdx = c.queuedTrackIndexRef.current as number;
          const queuedSecIdx = c.queuedSectionIndexRef.current as number;
          if (msRemaining > 90 && msRemaining <= maxFadeWindowMs + 85) {
            const transitionTime = c.mdSectionStartTimeRef.current + totalDurationMs;
            const actualMsRemaining = Math.max(120, transitionTime - globalNow);
            const fadeDurationSecs = Math.max(0.12, actualMsRemaining / 1000);
            c.onTriggerSongCrossfade(queuedTrackIdx, queuedSecIdx, globalNow, transitionTime, fadeDurationSecs);
          }
        } else if (c.queuedSectionIndexRef.current === null && c.queuedTrackIndexRef.current === null) {
          // Automatic end-of-song transition into section 0 of the next song
          const computedSongBeats = Math.max(
            c.beatMapRef.current.totalBeats || 0,
            idx === secs.length - 1 ? sectionStartBeat + totalBeats : 0,
          );
          const totalSongDurationMs = computedSongBeats * beatSpeedMsCurrent;
          const elapsedInSongMs = (sectionStartBeat * beatSpeedMsCurrent) + visualElapsedMs;
          const timelineMsRemaining = totalSongDurationMs - elapsedInSongMs;
          const mediaMsRemaining = c.useFullMediaDuration ? (c.getRemainingMediaMs?.() ?? null) : null;
          const songMsRemaining = mediaMsRemaining !== null ? mediaMsRemaining : timelineMsRemaining;
          if (songMsRemaining > 120 && songMsRemaining <= maxFadeWindowMs + 110) {
            const nextTrackIdx = c.pickNextTrackIndex
              ? c.pickNextTrackIndex()
              : c.playingTrackIndexRef.current + 1;
            if (
              nextTrackIdx !== null &&
              nextTrackIdx >= 0 &&
              nextTrackIdx < (c.tracksListRef?.current?.length ?? 0)
            ) {
              const songEndGlobalTime = globalNow + songMsRemaining;
              const fadeDurationSecs = Math.max(0.15, songMsRemaining / 1000);
              c.onTriggerSongCrossfade(nextTrackIdx, 0, globalNow, songEndGlobalTime, fadeDurationSecs);
            }
          }
        }
      }

      if (elapsedMs >= 0 && msRemaining > 0 && msRemaining <= measureDurationMs && !c.pendingQuantizedJumpRef.current) {
        const hasQueuedTarget = c.queuedSectionIndexRef.current !== null && c.queuedTrackIndexRef.current !== null;
        const targetTrackIdx = hasQueuedTarget
          ? (c.queuedTrackIndexRef.current as number)
          : c.playingTrackIndexRef.current;
        let targetSecIdx = hasQueuedTarget
          ? (c.queuedSectionIndexRef.current as number)
          : idx + 1;

        let targetSections = secs;
        if (hasQueuedTarget && targetTrackIdx !== c.playingTrackIndexRef.current) {
          const queuedTrack = c.tracksListRef?.current?.[targetTrackIdx];
          targetSections =
            queuedTrack?.custom_structure && queuedTrack.custom_structure.length > 0
              ? queuedTrack.custom_structure
              : queuedTrack?.songs?.default_structure || [];
        } else if (!hasQueuedTarget) {
          while (
            targetSecIdx < targetSections.length &&
            targetSections[targetSecIdx]?.section_name?.toLowerCase().startsWith("spacer")
          ) {
            targetSecIdx += 1;
          }
        }

        const cueKey = `${c.playingTrackIndexRef.current}:${idx}->${targetTrackIdx}:${targetSecIdx}`;
        if (announcedCueKey !== cueKey) {
          announcedCueKey = cueKey;
          c.hasPlayedCueRef.current = true;
          const targetSec = targetSections[targetSecIdx];
          if (targetSec && c.playGuideCue) c.playGuideCue(targetSec.section_name);
        }
      }

      const audioCtx = c.getAudioContext ? c.getAudioContext() : null;
      const clickSpeed = c.metronomeSpeedRef?.current ?? (c.isDoubleMetronomeEnabledRef.current ? "double" : "default");

      if (
        c.isYtBackingTrackStartRef.current &&
        !c.isYtBufferingRef?.current &&
        c.audioContextStartTimeRef &&
        c.audioContextStartTimeRef.current !== null &&
        audioCtx &&
        audioCtx.state === "running"
      ) {
        const ytTimeSecs = c.getYoutubeTime?.() ?? null;
        const offsetSecs = (song.youtube_sync_offset_ms || 0) / 1000;
        const targetAudioStartIfZero = audioCtx.currentTime + offsetSecs;
        const isStillAtZero = ytTimeSecs === 0 && lastObservedYtTime <= 0 && (targetAudioStartIfZero - c.audioContextStartTimeRef.current) > 0.025;
        if (ytTimeSecs !== null && (isStillAtZero || (ytTimeSecs > 0 && Math.abs(ytTimeSecs - lastObservedYtTime) > 0.0005))) {
          if (ytTimeSecs > 0) {
            lastObservedYtTime = ytTimeSecs;
            ytCalibrationSamples++;
          }
          const targetAudioStart =
            audioCtx.currentTime - (ytTimeSecs - offsetSecs);
          const driftSecs = targetAudioStart - c.audioContextStartTimeRef.current;
          const isInitialDecoderLock = (isStillAtZero || ytCalibrationSamples <= 6) && Math.abs(driftSecs) > 0.015;

          if (isInitialDecoderLock || Math.abs(driftSecs) > 0.12) {
            c.audioContextStartTimeRef.current = targetAudioStart;
            const beatSpeedSecs = beatSpeedMsCurrent / 1000;
            const beatUnitQuarter = meter.unitQuarterBeats * getMetronomeStep(clickSpeed);
            const actualAbsoluteBeat = (ytTimeSecs - offsetSecs) / beatSpeedSecs;
            const sectionElapsedMs = (actualAbsoluteBeat - sectionStartBeat) * beatSpeedMsCurrent;
            c.mdSectionStartTimeRef.current = globalNow - sectionElapsedMs;
            elapsedMs = sectionElapsedMs;
            if (!isInitialDecoderLock || Math.abs(driftSecs) > 0.020) {
              c.cancelFutureAudio?.();
              c.lastAudioBeatRef.current =
                Math.max(0, Math.ceil((actualAbsoluteBeat - 0.0001) / beatUnitQuarter)) * beatUnitQuarter;
            }
          } else {
            const stepSecs = driftSecs * 0.15;
            c.audioContextStartTimeRef.current += stepSecs;
            c.mdSectionStartTimeRef.current += stepSecs * 1000;
            elapsedMs = globalNow - c.mdSectionStartTimeRef.current;
          }
        }
      }

      if (c.audioContextStartTimeRef && c.audioContextStartTimeRef.current !== null && audioCtx && audioCtx.state === "running") {
        const lookaheadSecs = 0.100;
        const beatSpeedSecs = beatSpeedMsCurrent / 1000;
        const beatUnitQuarter = meter.unitQuarterBeats * getMetronomeStep(clickSpeed);
        const currentAudioTime = audioCtx.currentTime;

        const calloutSignature = `${song.id}:${idx}:${Math.round(c.mdSectionStartTimeRef.current / 500)}`;
        if (calloutSignature !== lastCalloutResetSignature) {
          lastCalloutResetSignature = calloutSignature;
          for (const [id, playedAt] of scheduledCalloutTimestamps.entries()) {
            if (currentAudioTime - playedAt > 1.5) scheduledCalloutTimestamps.delete(id);
          }
        }

        if (c.triggerCalloutSound) {
          const calloutEvents = getTimelineCalloutEvents(song.section_timings);
          for (const event of calloutEvents) {
            const lastPlayedAt = scheduledCalloutTimestamps.get(event.eventId);
            if (lastPlayedAt !== undefined && currentAudioTime - lastPlayedAt < 1.5) continue;
            const targetAudioTime = c.audioContextStartTimeRef.current + (event.beat * beatSpeedSecs);
            if (targetAudioTime >= currentAudioTime - 0.025 && targetAudioTime < currentAudioTime + lookaheadSecs) {
              scheduledCalloutTimestamps.set(event.eventId, currentAudioTime);
              c.triggerCalloutSound(event.fileKey, Math.max(currentAudioTime, targetAudioTime));
            }
          }
        }

        const audioOffsetSecs = ((c.localClickOffsetMsRef?.current ?? 0) - c.audioLatencyOffsetMs) / 1000;

        c.lastAudioBeatRef.current = (previousClickStep !== null && previousClickStep !== beatUnitQuarter
          ? Math.ceil((c.lastAudioBeatRef.current - 0.000001) / beatUnitQuarter)
          : Math.floor((c.lastAudioBeatRef.current + 0.000001) / beatUnitQuarter)) * beatUnitQuarter;
        previousClickStep = beatUnitQuarter;

        let pendingAudioCorrection = c.pendingAudioClockCorrectionRef?.current ?? null;
        if (pendingAudioCorrection && pendingAudioCorrection.applyAtAudioTime === null) {
          pendingAudioCorrection.applyAtAudioTime =
            c.audioContextStartTimeRef.current + (c.lastAudioBeatRef.current * beatSpeedSecs);
        }
        let nextBeatTime = c.audioContextStartTimeRef.current + (c.lastAudioBeatRef.current * beatSpeedSecs);
        if (!pendingAudioCorrection) {
          const missed = getMissedClickSteps(nextBeatTime + audioOffsetSecs, currentAudioTime - 0.005, beatUnitQuarter * beatSpeedSecs);
          c.lastAudioBeatRef.current += missed * beatUnitQuarter;
          nextBeatTime = c.audioContextStartTimeRef.current + (c.lastAudioBeatRef.current * beatSpeedSecs);
        }
        let scheduledSteps = 0;
        while (nextBeatTime + audioOffsetSecs < currentAudioTime + lookaheadSecs && scheduledSteps < 256) {
          scheduledSteps++;
          if (
            pendingAudioCorrection?.applyAtAudioTime !== null &&
            pendingAudioCorrection?.applyAtAudioTime !== undefined &&
            nextBeatTime > pendingAudioCorrection.applyAtAudioTime + 0.000001
          ) {
            break;
          }

          // Match Edit page's 5ms boundary grace window so Beat 0 is never skipped
          if (nextBeatTime + audioOffsetSecs >= currentAudioTime - 0.005) {
            const absoluteBeatIndex = c.lastAudioBeatRef.current;

            if (c.pendingQuantizedJumpRef.current) {
              const timeUntilBeatSecs = nextBeatTime - currentAudioTime;
              const exactGlobalBeatTime = c.getGlobalTime() + (timeUntilBeatSecs * 1000);
              if (exactGlobalBeatTime >= c.pendingQuantizedJumpRef.current.jumpTime - 10) break;
            }

            // ✅ SURGICAL FIX: Infinite Audio Metronome Extension
            const clickIndex = Math.round(absoluteBeatIndex / beatUnitQuarter);
            const pulse = getMetronomePulse(clickIndex, clickSpeed, c.metronomePatternRef?.current ?? "default", meter.numerator);
            if (c.triggerMetronomeSound && pulse !== null) {
              c.triggerMetronomeSound(pulse, Math.max(currentAudioTime, nextBeatTime + audioOffsetSecs));
            }
          }

          const isCorrectionBoundary =
            pendingAudioCorrection?.applyAtAudioTime !== null &&
            pendingAudioCorrection?.applyAtAudioTime !== undefined &&
            Math.abs(nextBeatTime - pendingAudioCorrection.applyAtAudioTime) < 0.000001;
          c.lastAudioBeatRef.current += beatUnitQuarter;
          if (isCorrectionBoundary && c.audioContextStartTimeRef) {
            c.audioContextStartTimeRef.current += pendingAudioCorrection!.correctionMs / 1000;
            if (c.pendingAudioClockCorrectionRef) {
              c.pendingAudioClockCorrectionRef.current = null;
            }
            pendingAudioCorrection = null;
          }
          nextBeatTime = c.audioContextStartTimeRef.current + (c.lastAudioBeatRef.current * beatSpeedSecs);
        }

      }

      const localSectionElapsedBeats = elapsedMs / beatSpeedMsCurrent;
      const absoluteVisualBeatFloat = (c.beatMapRef.current.sectionStartBeats[idx] || 0) + localSectionElapsedBeats;
      const clockBeat = c.audioContextStartTimeRef?.current != null && audioCtx?.state === "running"
        ? (audioCtx.currentTime - c.audioContextStartTimeRef.current) / (beatSpeedMsCurrent / 1000)
        : absoluteVisualBeatFloat;
      const midiBeat = getOffsetMidiBeat(clockBeat, beatSpeedMsCurrent, meter.unitQuarterBeats * getMetronomeStep(clickSpeed),
        c.localClickOffsetMsRef?.current ?? 0, c.audioLatencyOffsetMs);
      if (midiBeat !== lastMidiBeat) {
        lastMidiBeat = midiBeat;
        c.onMidiBeat?.(midiBeat);
      }
      const { beatIndex: currentVisualBeatPulse, measureLength: activeMeasureLength } =
        getTimelineMeasureBeat(absoluteVisualBeatFloat, meter);

      if (activeMeasureLength !== c.lastVisualMeasureLengthRef.current) {
        c.lastVisualMeasureLengthRef.current = activeMeasureLength;
        c.setCurrentMeasureLength(activeMeasureLength);
      }
      if (elapsedMs >= -5 && currentVisualBeatPulse !== c.lastVisualBeatRef.current) {
        c.lastVisualBeatRef.current = currentVisualBeatPulse;
        c.updateMetronomeUI(currentVisualBeatPulse, true, activeMeasureLength, absoluteVisualBeatFloat);
      }

      const safeDuration = Math.max(1, totalDurationMs);
      const cappedElapsedMs = Math.max(0, Math.min(elapsedMs, safeDuration - 1));
      const sectionAbsoluteBeat = Math.floor(cappedElapsedMs / beatSpeedMsCurrent);
      const coreAbsoluteBeat = Math.max(0, sectionAbsoluteBeat - headBeats);
      const cappedCoreBeat = Math.min(coreAbsoluteBeat, Math.max(0, totalCoreBeats - 1));
      const safeBaseLoopBeats = Math.max(1, baseLoopBeats);

      let targetLineIdx = 0;
      if (calculatedBaseLoopBeats > 0 && lineBeatsArray.length > 0) {
        const beatWithinCurrentLoop = cappedCoreBeat % safeBaseLoopBeats;
        let beatAccumulator = 0;
        for (let i = 0; i < parsedLinesCount; i++) {
          beatAccumulator += lineBeatsArray[i] || 0;
          if (beatWithinCurrentLoop < beatAccumulator) { targetLineIdx = i; break; }
          targetLineIdx = i;
        }
      } else {
        const safeLinesCount = Math.max(1, parsedLinesCount);
        const beatsPerLine = safeBaseLoopBeats / safeLinesCount;
        const beatWithinCurrentLoop = cappedCoreBeat % safeBaseLoopBeats;

        targetLineIdx = Math.floor(beatWithinCurrentLoop / beatsPerLine);
        if (targetLineIdx >= safeLinesCount) targetLineIdx = safeLinesCount - 1;
      }

      const targetRepeatIdx = Math.min(
        Math.max(0, sectionMultiplier - 1),
        Math.floor(cappedCoreBeat / safeBaseLoopBeats),
      );
      if (
        c.activeRepeatIndexRef &&
        c.activeRepeatIndexRef.current !== targetRepeatIdx
      ) {
        c.activeRepeatIndexRef.current = targetRepeatIdx;
        c.setActiveRepeatIndex?.(targetRepeatIdx);
      }

      const isFinalSectionTail =
        c.useFullMediaDuration === true &&
        idx === secs.length - 1 &&
        elapsedMs >= totalDurationMs;
      const effectiveLineIdx = isFinalSectionTail ? -1 : targetLineIdx;

      if (c.activeLineIndexRef.current !== effectiveLineIdx) {
        c.activeLineIndexRef.current = effectiveLineIdx;
        c.setActiveLineIndex(effectiveLineIdx);
      }

      const mediaMsRemainingAtTick = c.useFullMediaDuration ? (c.getRemainingMediaMs?.() ?? null) : null;

      if (
        c.useFullMediaDuration &&
        mediaMsRemainingAtTick !== null &&
        mediaMsRemainingAtTick <= 120 &&
        !c.pendingSongCrossfadeRef?.current &&
        (isCurrentlyMD || !c.localPresenceUserRef.current)
      ) {
        c.handleAdvanceToNextSetlistTrack?.();
        return;
      }

      if (elapsedMs >= totalDurationMs && !c.pendingSongCrossfadeRef?.current) {
        const harmsActiveQueue = c.queuedSectionIndexRef.current !== null && c.queuedTrackIndexRef.current !== null;
        let nextTrackIdx = c.playingTrackIndexRef.current;
        let nextSectionIdx = idx + 1;

        if (harmsActiveQueue) {
          nextTrackIdx = c.queuedTrackIndexRef.current as number;
          nextSectionIdx = c.queuedSectionIndexRef.current as number;
          const jumpTime = c.mdSectionStartTimeRef.current + totalDurationMs;
          c.executeJumpNow(nextTrackIdx, nextSectionIdx, jumpTime, false, "explicit-jump");
          if (isCurrentlyMD) {
            c.sendSupabaseBroadcast({ action: "JUMP", trackIndex: nextTrackIdx, sectionIndex: nextSectionIdx, mdSectionStartTime: jumpTime });
          }
        } else if (nextSectionIdx < secs.length) {
          // Progress to the next valid section
          c.currentSectionIndexRef.current = nextSectionIdx;
          c.setCurrentSectionIndex(nextSectionIdx);
          c.hasPlayedCueRef.current = false;
          c.mdSectionStartTimeRef.current = c.mdSectionStartTimeRef.current + totalDurationMs;
        } else if (
          (!c.useFullMediaDuration || mediaMsRemainingAtTick === null || mediaMsRemainingAtTick <= 120) &&
          (isCurrentlyMD || !c.localPresenceUserRef.current)
        ) {
          // Final section ended: advance to the next song in the setlist or playlist
          c.handleAdvanceToNextSetlistTrack?.();
        }
      }
    };

    try {
      if (!workerRef.current) {
        const workerCode = `
          let timerID = null;
          self.onmessage = function(e) {
            if (e.data === 'start') {
              postMessage('tick');
              timerID = setInterval(() => postMessage('tick'), 25);
            } else if (e.data === 'stop') {
              clearInterval(timerID);
              timerID = null;
            }
          };
        `;
        const blob = new Blob([workerCode], { type: 'application/javascript' });
        const workerUrl = URL.createObjectURL(blob);
        workerUrlRef.current = workerUrl;
        const worker = new Worker(workerUrl);
        workerRef.current = worker;
        worker.onmessage = (e) => {
          if (isActive && e.data === 'tick') clockExecutionTick();
        };
        worker.postMessage('start');
      }
    } catch (err) {
      const worker = workerRef.current;
      if (worker) {
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
      }
      if (workerUrlRef.current) {
        URL.revokeObjectURL(workerUrlRef.current);
        workerUrlRef.current = null;
      }
      console.warn("Web Worker blocked. Falling back to main-thread interval.");
      if (!fallbackTimerRef.current) fallbackTimerRef.current = setInterval(clockExecutionTick, 25);
    }

    return killEngine;
  }, [config.isPlayingFlow, config.playbackSessionId]);
}