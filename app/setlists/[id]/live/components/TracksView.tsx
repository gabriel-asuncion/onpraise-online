import React, { useEffect, useRef, useState, useMemo, type ReactElement } from "react";
import { CompiledSectionToken, ArrangementSection, SongRecord } from "../types/setlist";
import { MemoizedLyricLine } from "./MemoizedLyricLine";
import type { StoredAudioStem } from "../../../../../lib/offline-audio";
import { groupStemSlots, type StemSlot } from "../../../../../lib/stem-slots";
import { useStemLoadProgress } from "../../../../../lib/stem-load-progress";
import type { StemWaveform } from "../../../../../lib/multitrack-engine";

interface TracksViewProps {
  isStemsLoading?: boolean;
  activeSong: SongRecord | null;
  sections: ArrangementSection[];
  songAst: CompiledSectionToken[];
  sectionStarts: number[];
  sectionDurations: number[];
  totalBeats: number;
  quarterBeatsPerMeasure: number;
  activeSectionIndex: number;
  queuedSectionIndex: number | null;
  activeLineIndex: number;
  playheadBeat: number;
  isPlaying: boolean;
  tempo: number;
  showChords: boolean;
  lyricsFontSize: number;
  lineSpacing: number;
  chordFormat: "Key" | "Numbers";
  activeDisplayKey: string;
  handleSectionInteractiveSelection: (idx: number, trackIdx?: number, exactBeat?: number) => void;
  isMD?: boolean;
  midiZoomSteps?: number;
  audioSource?: "youtube" | "local";
  storedStems?: StoredAudioStem[];
  stemMixes?: Array<{ id: string; volume: number; muted: boolean; solo: boolean; sourceVersion?: string }>;
  stemWaveforms?: StemWaveform[];
  onToggleStemMute?: (stemId: string) => void;
  onToggleStemSolo?: (stemId: string) => void;
  onSetStemVolume?: (stemId: string, volume: number) => void;
  onChangeLyricsFontSize?: (size: number) => void;
  onSwipeTrack?: (direction: -1 | 1) => void;
  canSwipePrevTrack?: boolean;
  canSwipeNextTrack?: boolean;
}

const STEM_LANE_STYLES: ReadonlyArray<{
  slot: StemSlot;
  label: string;
  accent: string;
  clipBg: string;
  clipBorder: string;
  waveColor: string;
  badgeText: string;
}> = [
  {
    slot: "drums",
    label: "Drums",
    accent: "#22c55e",
    clipBg: "rgba(34, 197, 94, 0.22)",
    clipBorder: "rgba(74, 222, 128, 0.55)",
    waveColor: "#4ade80",
    badgeText: "text-emerald-300",
  },
  {
    slot: "bass",
    label: "Bass",
    accent: "#f59e0b",
    clipBg: "rgba(245, 158, 11, 0.22)",
    clipBorder: "rgba(251, 191, 36, 0.55)",
    waveColor: "#fbbf24",
    badgeText: "text-amber-300",
  },
  {
    slot: "keys",
    label: "Keys",
    accent: "#0ea5e9",
    clipBg: "rgba(14, 165, 233, 0.22)",
    clipBorder: "rgba(56, 189, 248, 0.55)",
    waveColor: "#38bdf8",
    badgeText: "text-sky-300",
  },
  {
    slot: "other",
    label: "Other",
    accent: "#f97316",
    clipBg: "rgba(249, 115, 22, 0.22)",
    clipBorder: "rgba(251, 146, 60, 0.55)",
    waveColor: "#fb923c",
    badgeText: "text-orange-300",
  },
  {
    slot: "guitars",
    label: "Guitar",
    accent: "#ec4899",
    clipBg: "rgba(236, 72, 153, 0.22)",
    clipBorder: "rgba(244, 114, 182, 0.55)",
    waveColor: "#f472b6",
    badgeText: "text-pink-300",
  },
  {
    slot: "vocals",
    label: "Vocals",
    accent: "#8b5cf6",
    clipBg: "rgba(139, 92, 246, 0.22)",
    clipBorder: "rgba(167, 139, 250, 0.55)",
    waveColor: "#a78bfa",
    badgeText: "text-violet-300",
  },
];

const WAVE_BAR_STEP = 5;
const WAVE_MAX_BARS = 2400;

function StemWaveformSvg({ peaks, color, widthPx }: { peaks: number[]; color: string; widthPx: number }) {
  const barCount = Math.max(8, Math.min(peaks.length, WAVE_MAX_BARS, Math.floor(widthPx / WAVE_BAR_STEP)));
  const d = useMemo(() => {
    if (!peaks.length) return "";
    const h = 44;
    const mid = h / 2;
    const barWidth = WAVE_BAR_STEP * 0.55;
    let path = "";
    for (let i = 0; i < barCount; i++) {
      const from = Math.floor((i * peaks.length) / barCount);
      const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / barCount));
      let peak = 0;
      for (let j = from; j < to; j++) peak = Math.max(peak, peaks[j] ?? 0);
      const amp = Math.max(barWidth / 2, peak * (mid - 2));
      const x = i * WAVE_BAR_STEP + (WAVE_BAR_STEP - barWidth) / 2;
      path += `M${x.toFixed(2)} ${(mid - amp).toFixed(2)}h${barWidth.toFixed(2)}v${(amp * 2).toFixed(2)}h${(-barWidth).toFixed(2)}z`;
    }
    return path;
  }, [peaks, barCount]);

  if (!d) return null;
  return (
    <svg
      viewBox={`0 0 ${barCount * WAVE_BAR_STEP} 44`}
      preserveAspectRatio="none"
      className="h-full w-full pointer-events-none"
      aria-hidden="true"
    >
      <path d={d} fill={color} fillOpacity="0.9" />
    </svg>
  );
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

export function TracksView(props: TracksViewProps) {
  const {
    activeSong, sections, songAst, sectionStarts, sectionDurations, totalBeats, quarterBeatsPerMeasure,
    activeSectionIndex, queuedSectionIndex, activeLineIndex, playheadBeat, isPlaying, tempo, showChords, lyricsFontSize,
    lineSpacing, chordFormat, activeDisplayKey, handleSectionInteractiveSelection, isMD, midiZoomSteps = 0,
    audioSource = "youtube", storedStems = [], stemMixes = [], stemWaveforms = [],
    onToggleStemMute, onToggleStemSolo, onSetStemVolume, onChangeLyricsFontSize, isStemsLoading = false,
    onSwipeTrack, canSwipePrevTrack = false, canSwipeNextTrack = false,
  } = props;

  const timelineRowRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const resizeDragRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);

  // Gesture refs (timeline pinch/2-finger seek, section double-tap zoom, lyrics pinch/swipe, slider double-tap)
  const timelinePointersRef = useRef(new Map<number, { x: number; y: number }>());
  const timelinePinchRef = useRef<{
    mode: "undecided" | "zoom" | "seek";
    startDist: number;
    startPpb: number;
    anchorBeat: number;
    startMidX: number;
    startBeat: number;
    pendingSeekBeat: number | null;
  } | null>(null);
  const suppressCanvasClickRef = useRef(false);
  const lastSectionTapRef = useRef<{ idx: number; time: number } | null>(null);
  const lyricsPointersRef = useRef(new Map<number, { x: number; y: number }>());
  const lyricsPinchRef = useRef<{ startDist: number; startFontSize: number } | null>(null);
  const lastSliderTapRef = useRef<{ stemId: string; time: number } | null>(null);

  const [zoomedSectionIdx, setZoomedSectionIdx] = useState<number | null>(null);
  const [laneHeaderWidth, setLaneHeaderWidth] = useState(144);
  const [isResizingHeader, setIsResizingHeader] = useState(false);
  const [pixelsPerBeat, setPixelsPerBeat] = useState(40);
  const lastMidiZoomRef = useRef(0);
  const [visualActiveIndex, setVisualActiveIndex] = useState(0);
  const [lyricsHidden, setLyricsHidden] = useState(false);
  const [lyricsSwipeOffsetPx, setLyricsSwipeOffsetPx] = useState(0);
  const [isSwipingLyrics, setIsSwipingLyrics] = useState(false);
  const lyricsSwipeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    startTime: number;
    axis: "undecided" | "horizontal" | "vertical";
  } | null>(null);
  const loadProgress = useStemLoadProgress(activeSong?.id);

  const handleLyricsPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    lyricsPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (lyricsPointersRef.current.size === 2 && onChangeLyricsFontSize) {
      const pts = Array.from(lyricsPointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      lyricsPinchRef.current = { startDist: Math.max(10, dist), startFontSize: lyricsFontSize };
      lyricsSwipeRef.current = null;
      setIsSwipingLyrics(false);
      setLyricsSwipeOffsetPx(0);
      return;
    }

    lyricsSwipeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      startTime: performance.now(),
      axis: "undecided",
    };
  };

  const handleLyricsPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lyricsPointersRef.current.has(e.pointerId)) {
      lyricsPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (lyricsPointersRef.current.size === 2 && lyricsPinchRef.current && onChangeLyricsFontSize) {
      const pts = Array.from(lyricsPointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const scale = dist / lyricsPinchRef.current.startDist;
      const nextSize = Math.round(Math.max(12, Math.min(36, lyricsPinchRef.current.startFontSize * scale)));
      onChangeLyricsFontSize(nextSize);
      return;
    }

    const g = lyricsSwipeRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    g.lastX = e.clientX;

    if (g.axis === "undecided") {
      if (Math.hypot(dx, dy) < 10) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        g.axis = "vertical";
        return;
      }
      if (!onSwipeTrack || (!canSwipePrevTrack && !canSwipeNextTrack)) return;
      g.axis = "horizontal";
      setIsSwipingLyrics(true);
    }

    if (g.axis === "vertical") {
      if (dy < -55) {
        lyricsSwipeRef.current = null;
        setLyricsHidden(true);
      }
      return;
    }

    if (g.axis !== "horizontal") return;
    const blockedEdge = (dx > 0 && !canSwipePrevTrack) || (dx < 0 && !canSwipeNextTrack);
    setLyricsSwipeOffsetPx(blockedEdge ? dx * 0.28 : Math.max(-140, Math.min(140, dx)));
  };

  const finishLyricsSwipe = (e: React.PointerEvent<HTMLDivElement>) => {
    lyricsPointersRef.current.delete(e.pointerId);
    if (lyricsPointersRef.current.size < 2) {
      lyricsPinchRef.current = null;
    }

    const g = lyricsSwipeRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    lyricsSwipeRef.current = null;
    setIsSwipingLyrics(false);
    setLyricsSwipeOffsetPx(0);

    if (g.axis !== "horizontal" || !onSwipeTrack) return;
    const dx = g.lastX - g.startX;
    const elapsedMs = Math.max(16, performance.now() - g.startTime);
    const velocityPxPerMs = dx / elapsedMs;

    if ((dx < -55 || velocityPxPerMs < -0.35) && canSwipeNextTrack) {
      onSwipeTrack(1);
    } else if ((dx > 55 || velocityPxPerMs > 0.35) && canSwipePrevTrack) {
      onSwipeTrack(-1);
    }
  };

  // 1. Responsive Zoom & Offset Calculation
  const offsetMs = activeSong?.youtube_sync_offset_ms || 0;
  const offsetBeats = Math.max(0, (offsetMs / 1000) / (60 / (tempo || 75)));
  const totalCanvasBeats = totalBeats + offsetBeats;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handleResize = () => {
      const width = el.clientWidth;
      if (width > 0) {
        const optimal = width / Math.max(1, totalCanvasBeats);
        setPixelsPerBeat(optimal);
      }
    };
    handleResize();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(handleResize) : null;
    observer?.observe(el);
    window.addEventListener("resize", handleResize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", handleResize);
    };
  }, [totalBeats, totalCanvasBeats, audioSource, storedStems.length]);

  useEffect(() => {
    const delta = midiZoomSteps - lastMidiZoomRef.current;
    lastMidiZoomRef.current = midiZoomSteps;
    if (!delta || !containerRef.current) return;
    const minimum = containerRef.current.clientWidth / Math.max(1, totalCanvasBeats);
    setPixelsPerBeat((current) => Math.min(Math.max(200, minimum), Math.max(minimum, current + delta * 10)));
  }, [midiZoomSteps, totalCanvasBeats]);

  // 2. Exact Line Parsing Engine
  const getLineBeats = (secName: string, expectedLineCount: number, durationBeats: number) => {
    const st = activeSong?.section_timings as Record<string, any> | undefined;
    let rawTimings = st?.[secName];

    if (typeof rawTimings === 'string') {
      try { rawTimings = JSON.parse(rawTimings); } catch(e){}
    }
    const timings = rawTimings || {};

    let lt = timings.line_timings;
    if (typeof lt === 'string') {
      try { lt = JSON.parse(lt); } catch(e){}
    }

    if (!lt || typeof lt !== 'object' || Object.keys(lt).length === 0) {
      return Array(expectedLineCount).fill(durationBeats / expectedLineCount);
    }

    const beatsArray = [];
    for (let i = 0; i < expectedLineCount; i++) {
      const line = lt[String(i)] || {};
      const m = Number(line.measures) || 0;
      const b = Number(line.beats) || 0;
      const r = Number(line.repeats) || 0;
      const dur = (m * quarterBeatsPerMeasure + b) * (r + 1);
      beatsArray.push(dur > 0 ? dur : (durationBeats / expectedLineCount));
    }
    return beatsArray;
  };

  const flatLines = useMemo(() => {
    const list: { sec: CompiledSectionToken, sIdx: number, line: any, lIdx: number, startBeat: number, endBeat: number }[] = [];
    songAst.forEach((sec, sIdx) => {
      const startBeat = sectionStarts[sIdx] ?? 0;
      const duration = sectionDurations[sIdx] ?? 0;
      const lineCount = Math.max(1, sec.lines.length);

      if (sec.lines.length === 0) {
        list.push({ sec, sIdx, line: null, lIdx: 0, startBeat, endBeat: startBeat + duration });
      } else {
        const lineBeats = getLineBeats(sec.section_name, lineCount, duration);
        let currentLineStart = startBeat;

        sec.lines.forEach((line, lIdx) => {
          const lineDur = lineBeats[lIdx];
          list.push({
            sec, sIdx, line, lIdx,
            startBeat: currentLineStart,
            endBeat: currentLineStart + lineDur
          });
          currentLineStart += lineDur;
        });
      }
    });
    return list;
  }, [songAst, sectionStarts, sectionDurations, activeSong, quarterBeatsPerMeasure]);

  // 3. Helper to find Section by Exact Beat
  const getSectionIndex = (beat: number) => {
    const target = sectionStarts.findIndex((start, i) => {
      const nextStart = sectionStarts[i + 1] ?? totalBeats;
      return beat >= start && beat < nextStart;
    });
    return target !== -1 ? target : 0;
  };

  // 4. Smooth 60FPS Hardware Synchronization
  const stateRef = useRef({ isPlaying, tempo, playheadBeat, pixelsPerBeat, offsetBeats });
  stateRef.current = { isPlaying, tempo, playheadBeat, pixelsPerBeat, offsetBeats };

  const lastBeatRef = useRef(playheadBeat);
  const lastBeatTimeRef = useRef(performance.now());
  const visualLineRef = useRef(0);

  if (playheadBeat !== lastBeatRef.current) {
    lastBeatRef.current = playheadBeat;
    lastBeatTimeRef.current = performance.now();
  }

  useEffect(() => {
    if (!isPlaying && playheadRef.current) {
      const x = Math.max(0, (playheadBeat + offsetBeats) * pixelsPerBeat);
      playheadRef.current.style.transform = `translate3d(${x}px, 0, 0)`;
    }
  }, [isPlaying, playheadBeat, offsetBeats, pixelsPerBeat]);

  useEffect(() => {
    let rAF: number;
    const loop = () => {
      const container = containerRef.current;
      if (container) {
        const { isPlaying, tempo, pixelsPerBeat, offsetBeats, playheadBeat } = stateRef.current;
        let exactFloatBeat = lastBeatRef.current;

        if (isPlaying) {
          const beatDurationMs = 60000 / (tempo || 75);
          const elapsed = performance.now() - lastBeatTimeRef.current;
          exactFloatBeat = lastBeatRef.current + elapsed / beatDurationMs;
        } else {
          exactFloatBeat = playheadBeat;
        }

        const playheadX = Math.max(0, (exactFloatBeat + offsetBeats) * pixelsPerBeat);
        if (playheadRef.current) {
          playheadRef.current.style.transform = `translate3d(${playheadX}px, 0, 0)`;
        }

        let newVisualIdx = !isPlaying
          ? flatLines.findIndex((line) => line.sIdx === activeSectionIndex && line.lIdx === activeLineIndex)
          : flatLines.length - 1;
        if (isPlaying) {
          for (let i = 0; i < flatLines.length; i++) {
            if (exactFloatBeat < flatLines[i].endBeat - 1.0) {
              newVisualIdx = i;
              break;
            }
          }
        }

        if (newVisualIdx !== visualLineRef.current && newVisualIdx >= 0) {
          visualLineRef.current = newVisualIdx;
          setVisualActiveIndex(newVisualIdx);
        }
      }
      rAF = requestAnimationFrame(loop);
    };
    rAF = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rAF);
  }, [flatLines, activeSectionIndex, activeLineIndex]);

  // 5. Interactive Timeline Gestures (Pinch-to-Zoom, Two-Finger Playhead Seek, Section Double-Tap Zoom, & Tap-to-Seek)
  const resetTimelineZoom = () => {
    const container = containerRef.current;
    if (!container) return;
    const optimal = container.clientWidth / Math.max(1, totalCanvasBeats);
    setPixelsPerBeat(optimal);
    setZoomedSectionIdx(null);
    container.scrollLeft = 0;
  };

  const handleSectionDoubleTapToggle = (idx: number, startBeat: number, durationBeats: number) => {
    const container = containerRef.current;
    if (!container || durationBeats <= 0) return;

    if (zoomedSectionIdx === idx) {
      resetTimelineZoom();
      return;
    }

    const minPpb = container.clientWidth / Math.max(1, totalCanvasBeats);
    const maxPpb = Math.max(200, minPpb);
    const targetPpb = Math.min(maxPpb, Math.max(minPpb, container.clientWidth / durationBeats));
    setPixelsPerBeat(targetPpb);
    setZoomedSectionIdx(idx);
    requestAnimationFrame(() => {
      if (containerRef.current) {
        containerRef.current.scrollLeft = Math.max(0, (startBeat + offsetBeats) * targetPpb);
      }
    });
  };

  const handleTimelinePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") return;
    timelinePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (timelinePointersRef.current.size === 2 && containerRef.current) {
      suppressCanvasClickRef.current = true;
      const pts = Array.from(timelinePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const rect = containerRef.current.getBoundingClientRect();
      const midCanvasX = (midX - rect.left) + containerRef.current.scrollLeft;
      timelinePinchRef.current = {
        mode: "undecided",
        startDist: Math.max(10, dist),
        startPpb: pixelsPerBeat,
        anchorBeat: midCanvasX / Math.max(0.001, pixelsPerBeat),
        startMidX: midX,
        startBeat: stateRef.current.playheadBeat,
        pendingSeekBeat: null,
      };
    }
  };

  const handleTimelinePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!timelinePointersRef.current.has(e.pointerId)) return;
    timelinePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (timelinePointersRef.current.size === 2 && timelinePinchRef.current && containerRef.current) {
      const container = containerRef.current;
      const pinch = timelinePinchRef.current;
      const pts = Array.from(timelinePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const distDelta = Math.abs(dist - pinch.startDist);
      const midDelta = midX - pinch.startMidX;

      if (pinch.mode === "undecided") {
        if (distDelta < 12 && Math.abs(midDelta) < 12) return;
        pinch.mode = distDelta >= Math.abs(midDelta) * 0.9 ? "zoom" : "seek";
      }

      if (pinch.mode === "seek") {
        if (!isMD) return;
        const deltaBeats = midDelta / Math.max(0.001, pixelsPerBeat);
        const nextBeat = Math.max(-offsetBeats, Math.min(totalBeats, pinch.startBeat + deltaBeats));
        pinch.pendingSeekBeat = nextBeat;
        if (playheadRef.current) {
          const x = Math.max(0, (nextBeat + offsetBeats) * pixelsPerBeat);
          playheadRef.current.style.transform = `translate3d(${x}px, 0, 0)`;
        }
        return;
      }

      const rect = container.getBoundingClientRect();
      const minPpb = container.clientWidth / Math.max(1, totalCanvasBeats);
      const maxPpb = Math.max(200, minPpb);
      const scale = dist / pinch.startDist;
      const nextPpb = Math.min(maxPpb, Math.max(minPpb, pinch.startPpb * scale));

      setPixelsPerBeat(nextPpb);
      setZoomedSectionIdx(null);
      const targetScrollLeft = (pinch.anchorBeat * nextPpb) - (midX - rect.left);
      container.scrollLeft = Math.max(0, targetScrollLeft);
    }
  };

  const handleTimelinePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    timelinePointersRef.current.delete(e.pointerId);
    if (timelinePointersRef.current.size < 2 && timelinePinchRef.current) {
      const pendingBeat = timelinePinchRef.current.pendingSeekBeat;
      timelinePinchRef.current = null;
      if (pendingBeat !== null && isMD) {
        const targetSecIdx = getSectionIndex(pendingBeat);
        handleSectionInteractiveSelection(targetSecIdx, undefined, pendingBeat);
      }
    }
    if (timelinePointersRef.current.size === 0 && suppressCanvasClickRef.current) {
      window.setTimeout(() => {
        suppressCanvasClickRef.current = false;
      }, 120);
    }
  };

  const handleTimelineWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    const container = containerRef.current;
    if (!container) return;
    e.preventDefault();
    const rect = container.getBoundingClientRect();
    const pointerX = e.clientX - rect.left;
    const anchorBeat = (pointerX + container.scrollLeft) / Math.max(0.001, pixelsPerBeat);
    const minPpb = container.clientWidth / Math.max(1, totalCanvasBeats);
    const maxPpb = Math.max(200, minPpb);
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextPpb = Math.min(maxPpb, Math.max(minPpb, pixelsPerBeat * factor));
    setPixelsPerBeat(nextPpb);
    setZoomedSectionIdx(null);
    container.scrollLeft = Math.max(0, (anchorBeat * nextPpb) - pointerX);
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressCanvasClickRef.current) return;
    if (!isMD || !containerRef.current) return;

    const rect = containerRef.current.getBoundingClientRect();
    const clickXInCanvas = (e.clientX - rect.left) + containerRef.current.scrollLeft;
    const clickedBeat = Math.max(-offsetBeats, (clickXInCanvas / pixelsPerBeat) - offsetBeats);
    const targetSecIdx = getSectionIndex(clickedBeat);

    if (playheadRef.current) {
      playheadRef.current.style.transform = `translate3d(${Math.max(0, clickXInCanvas)}px, 0, 0)`;
    }

    handleSectionInteractiveSelection(targetSecIdx, undefined, clickedBeat);
  };

  const totalMeasures = Math.ceil(totalBeats / quarterBeatsPerMeasure);
  const preRollMeasures = Math.ceil(offsetBeats / quarterBeatsPerMeasure);
  const totalRenderMeasures = preRollMeasures + totalMeasures;

  return (
    <div 
      className="flex-1 flex flex-col bg-[#09090b] h-full relative overflow-hidden font-sans transition-[padding-bottom] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
      style={{ paddingBottom: 'var(--stage-bottom-offset, 0px)' }}
    >
      {/* --- TELEPROMPTER LYRIC GLIDER --- */}
      {(loadProgress || isStemsLoading) && (
        <div className="absolute inset-0 z-[60] flex items-center justify-center bg-[#09090b]/95 backdrop-blur-sm">
          <div className="flex w-[min(86%,340px)] flex-col items-center gap-4 text-center">
            <span className="h-12 w-12 animate-spin rounded-full border-4 border-white/15 border-t-primary" />
            <div className="text-xs font-black uppercase tracking-widest text-white">
              {loadProgress && loadProgress.total > 0 ? `Loading stems ${loadProgress.done}/${loadProgress.total}` : "Preparing stem audio…"}
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className={`h-full rounded-full bg-primary transition-[width] duration-300 ${loadProgress && loadProgress.total > 0 ? "" : "w-1/3 animate-pulse"}`}
                style={loadProgress && loadProgress.total > 0 ? { width: `${Math.max(6, (loadProgress.done / loadProgress.total) * 100)}%` } : undefined}
              />
            </div>
          </div>
        </div>
      )}
      {!lyricsHidden && (
        <button
          type="button"
          aria-label="Hide lyrics"
          onClick={() => setLyricsHidden(true)}
          className="absolute left-1/2 top-1 z-50 -translate-x-1/2 flex h-8 w-12 items-center justify-center rounded-full border border-white/10 bg-[#18181b]/85 text-white shadow-xl backdrop-blur-md cursor-pointer"
        >
          <span className="material-symbols-outlined text-[22px]">keyboard_arrow_up</span>
        </button>
      )}
      {lyricsHidden ? (
        <button
          type="button"
          aria-label="Show lyrics"
          onClick={() => setLyricsHidden(false)}
          className="absolute left-1/2 top-1 z-50 -translate-x-1/2 flex h-8 w-12 items-center justify-center rounded-full border border-white/10 bg-[#18181b]/85 text-white shadow-xl backdrop-blur-md cursor-pointer"
        >
          <span className="material-symbols-outlined text-[22px]">keyboard_arrow_down</span>
        </button>
      ) : (
      <div
        onPointerDown={handleLyricsPointerDown}
        onPointerMove={handleLyricsPointerMove}
        onPointerUp={finishLyricsSwipe}
        onPointerCancel={finishLyricsSwipe}
        className="flex-1 flex flex-col justify-center px-4 md:px-8 relative z-10 overflow-hidden min-h-[96px] max-h-[40dvh] md:max-h-none touch-pan-y select-none"
      >
        <div
          className="w-full max-w-4xl mx-auto h-[240px] md:h-[320px] relative flex items-center justify-center pointer-events-none transform scale-90 md:scale-100"
          style={{
            transform: `translate3d(${lyricsSwipeOffsetPx}px, 0, 0)`,
            transition: isSwipingLyrics ? "none" : "transform 240ms cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        >

          {flatLines.map((item, idx) => {
            const offset = idx - visualActiveIndex;
            if (offset < -1 || offset > 2) return null;

            const isActive = offset === 0;
            const yPos = offset === 0 ? 0 : offset === 1 ? 120 : offset === 2 ? 180 : -90;
            const opacity = isActive ? 1 : offset === 1 ? 0.6 : 0;
            const scale = isActive ? 1 : offset === 1 ? 0.95 : 0.9;

            return (
              <div
                key={`${item.sIdx}-${item.lIdx}`}
                className="absolute w-full transition-all duration-[700ms] ease-[cubic-bezier(0.25,1,0.5,1)]"
                style={{
                  transform: `translate3d(0, ${yPos}px, 0) scale(${scale})`,
                  opacity,
                  zIndex: isActive ? 20 : 10 - Math.abs(offset)
                }}
              >
                {isActive ? (
                  <div className="bg-[#18181b] rounded-[20px] border border-[#27272a] shadow-[0_12px_40px_rgba(0,0,0,0.5)] relative overflow-hidden flex flex-col mx-auto w-full max-w-4xl">
                    <div className="absolute left-0 top-0 bottom-0 w-[6px] bg-blue-500 shadow-[0_0_12px_rgba(59,130,246,0.8)]" />
                    <div className="px-6 pt-5 pb-7 pl-8">
                      <div className="flex items-center gap-2 mb-3">
                        <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest text-white shadow-sm ${getSectionColor(item.sec.section_name)}`}>
                          {item.sec.section_name}
                        </span>
                        <span className="text-blue-400 font-black text-[10px] tracking-widest uppercase">
                          LINE {item.lIdx + 1}/{Math.max(1, item.sec.lines.length)}
                        </span>
                      </div>

                      {item.line ? (
                        <MemoizedLyricLine
                          line={item.line} sectionIndex={item.sIdx} lineIndex={item.lIdx} isCurrentlyPlayingLine={true}
                          showChords={showChords} lyricsFontSize={Math.min(lyricsFontSize + 8, 48)} lineSpacing={lineSpacing}
                          chordFormat={chordFormat} activeDisplayKey={activeDisplayKey}
                        />
                      ) : (
                        <div className="h-10 text-zinc-600 font-black italic uppercase text-sm flex items-center">Instrumental</div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="bg-transparent px-6 pl-8 flex flex-col mx-auto w-full max-w-4xl">
                     {item.line ? (
                       <MemoizedLyricLine
                         line={item.line} sectionIndex={item.sIdx} lineIndex={item.lIdx} isCurrentlyPlayingLine={false}
                         showChords={showChords} lyricsFontSize={Math.min(lyricsFontSize, 32)} lineSpacing={lineSpacing}
                         chordFormat={chordFormat} activeDisplayKey={activeDisplayKey}
                       />
                     ) : (
                       <div className="h-6 text-zinc-700 font-black italic uppercase text-[12px] flex items-center">Instrumental</div>
                     )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      )}

      {(() => {
        const groupedStems = groupStemSlots(storedStems);
        const activeStemLanes = audioSource === "local"
          ? STEM_LANE_STYLES.map((style) => {
              const stem = groupedStems[style.slot].length === 1 ? groupedStems[style.slot][0] : undefined;
              const mix = stem ? stemMixes.find((m) => m.id === stem.stemId) : undefined;
              const waveform = stem ? stemWaveforms.find((w) => w.id === stem.stemId) : undefined;
              return { ...style, stem, mix, waveform };
            }).filter((lane) => Boolean(lane.stem))
          : [];
        const hasStemLanes = activeStemLanes.length > 0;
        const secPerBeat = 60 / (tempo || 75);
        const ribbonHeight = 120;

        return (
          <>
            {/* --- TIMELINE RIBBON & MULTI-LANE STEMS --- */}
            <div
              ref={timelineRowRef}
              className={`bg-[#18181b] border-y border-[#27272a] shadow-[0_0_40px_rgba(0,0,0,0.5)] relative flex flex-row ${hasStemLanes ? "flex-1 min-h-[150px]" : "shrink-0"}`}
              style={hasStemLanes ? undefined : { height: `${ribbonHeight}px` }}
            >
              {/* LEFT LANE HEADERS (when multi-lane stems are active) */}
              {hasStemLanes && (
                <div
                  className="relative shrink-0 z-40 bg-[#121215] border-r border-white/10 flex flex-col pointer-events-auto select-none"
                  style={{ width: `${laneHeaderWidth}px`, maxWidth: "50%" }}
                >
                  <div className="h-6 shrink-0 border-b border-[#27272a] px-2.5 flex items-center">
                    <span className="text-[8px] font-mono font-bold uppercase tracking-widest text-zinc-500">Bars</span>
                  </div>
                  <div className="h-[56px] shrink-0 border-b border-white/10 px-2.5 flex items-center">
                    <span className="text-[9px] font-black uppercase tracking-widest text-zinc-400">Sections</span>
                  </div>
                  <div className="flex-1 min-h-0 flex flex-col divide-y divide-white/5">
                    {activeStemLanes.map((lane) => {
                      const isMuted = lane.mix?.muted ?? false;
                      const isSoloed = lane.mix?.solo ?? false;
                      const volume = lane.mix?.volume ?? 1;
                      return (
                        <div key={lane.slot} className="flex-1 min-h-0 px-2 py-1 flex flex-col justify-center gap-1 bg-[#141418]">
                          <div className="flex items-center justify-between gap-1 min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="w-1.5 h-4 rounded-full shrink-0" style={{ backgroundColor: lane.accent }} />
                              <span className={`text-[10px] font-black uppercase tracking-wider truncate ${lane.badgeText}`}>
                                {lane.label}
                              </span>
                            </div>
                            {lane.stem && (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  aria-label={`Mute ${lane.label}`}
                                  onClick={(e) => { e.stopPropagation(); onToggleStemMute?.(lane.stem!.stemId); }}
                                  className={`w-5 h-5 rounded text-[9px] font-black transition-colors cursor-pointer ${
                                    isMuted ? "bg-amber-500 text-white" : "bg-zinc-800 text-zinc-400 hover:bg-zinc-700"
                                  }`}
                                >
                                  M
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Solo ${lane.label}`}
                                  onClick={(e) => { e.stopPropagation(); onToggleStemSolo?.(lane.stem!.stemId); }}
                                  className={`w-5 h-5 rounded text-[9px] font-black transition-colors cursor-pointer ${
                                    isSoloed ? "bg-cyan-500 text-zinc-950" : "bg-zinc-800 text-zinc-400 hover:bg-zinc-700"
                                  }`}
                                >
                                  S
                                </button>
                              </div>
                            )}
                          </div>
                          {lane.stem && (
                            <div
                              className="flex items-center gap-1.5 min-w-0"
                              onClick={(e) => e.stopPropagation()}
                              onPointerDown={(e) => e.stopPropagation()}
                            >
                              <input
                                type="range"
                                min={0}
                                max={1}
                                step={0.01}
                                value={isMuted ? 0 : volume}
                                aria-label={`${lane.label} volume`}
                                title="Double-tap to reset to 100%"
                                onDoubleClick={() => onSetStemVolume?.(lane.stem!.stemId, 1)}
                                onPointerUp={() => {
                                  const now = performance.now();
                                  const prev = lastSliderTapRef.current;
                                  if (prev && prev.stemId === lane.stem!.stemId && now - prev.time < 280) {
                                    lastSliderTapRef.current = null;
                                    onSetStemVolume?.(lane.stem!.stemId, 1);
                                  } else {
                                    lastSliderTapRef.current = { stemId: lane.stem!.stemId, time: now };
                                  }
                                }}
                                onChange={(e) => onSetStemVolume?.(lane.stem!.stemId, parseFloat(e.target.value))}
                                className="w-full h-1.5 rounded-full appearance-none bg-zinc-800 cursor-pointer"
                                style={{ accentColor: lane.accent }}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* DRAGGABLE RIGHT EDGE HANDLE (extends up to 50% of screen width) */}
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize stem lane header width"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      resizeDragRef.current = {
                        pointerId: e.pointerId,
                        startX: e.clientX,
                        startWidth: laneHeaderWidth,
                      };
                      setIsResizingHeader(true);
                    }}
                    onPointerMove={(e) => {
                      const drag = resizeDragRef.current;
                      if (!drag || drag.pointerId !== e.pointerId) return;
                      const totalWidth = timelineRowRef.current?.clientWidth || window.innerWidth;
                      const maxWidth = Math.max(120, Math.floor(totalWidth * 0.5));
                      const nextWidth = Math.max(108, Math.min(maxWidth, drag.startWidth + (e.clientX - drag.startX)));
                      setLaneHeaderWidth(nextWidth);
                    }}
                    onPointerUp={(e) => {
                      if (resizeDragRef.current?.pointerId === e.pointerId) {
                        resizeDragRef.current = null;
                        setIsResizingHeader(false);
                      }
                    }}
                    onPointerCancel={() => {
                      resizeDragRef.current = null;
                      setIsResizingHeader(false);
                    }}
                    className={`absolute top-0 bottom-0 -right-1.5 w-3 z-50 cursor-col-resize touch-none flex items-center justify-center group ${
                      isResizingHeader ? "bg-white/15" : "hover:bg-white/10"
                    }`}
                  >
                    <div className={`w-[2px] h-10 rounded-full transition-colors ${isResizingHeader ? "bg-white" : "bg-white/25 group-hover:bg-white/70"}`} />
                  </div>
                </div>
              )}

              {/* NATIVE SCROLL CANVAS (starts flush at the edge of the lane names) */}
              <div
                ref={containerRef}
                onPointerDown={handleTimelinePointerDown}
                onPointerMove={handleTimelinePointerMove}
                onPointerUp={handleTimelinePointerUp}
                onPointerCancel={handleTimelinePointerUp}
                onWheel={handleTimelineWheel}
                className={`relative flex-1 min-w-0 h-full overflow-x-auto overflow-y-hidden custom-scrollbar touch-pan-x ${isMD ? "cursor-pointer" : ""}`}
                style={{ scrollBehavior: "auto" }}
              >
                <div
                  className="h-full relative min-w-full"
                  style={{ width: `${totalCanvasBeats * pixelsPerBeat}px` }}
                  onClick={handleCanvasClick}
                >
                  {/* MOVING PLAYHEAD GUIDE (crisp high-contrast white, no blur) */}
                  <div
                    ref={playheadRef}
                    className="absolute top-0 bottom-0 left-0 w-[2px] bg-white z-50 pointer-events-none will-change-transform"
                    style={{ transform: `translate3d(${Math.max(0, (playheadBeat + offsetBeats) * pixelsPerBeat)}px, 0, 0)` }}
                  >
                    <div className="absolute top-0 left-1/2 -translate-x-1/2 w-0 h-0 border-l-[6px] border-r-[6px] border-t-[8px] border-l-transparent border-r-transparent border-t-white" />
                    <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-0 h-0 border-l-[6px] border-r-[6px] border-b-[8px] border-l-transparent border-r-transparent border-b-white" />
                  </div>

                  {/* 1. Bar Numbers Layer */}
                  <div className="absolute top-0 left-0 h-6 border-b border-[#27272a] flex items-end" style={{ width: `${totalCanvasBeats * pixelsPerBeat}px` }}>
                    {Array.from({ length: totalRenderMeasures }).map((_, i) => {
                      const mIdx = i - preRollMeasures;
                      const beatPos = mIdx * quarterBeatsPerMeasure;
                      if (beatPos + quarterBeatsPerMeasure < -offsetBeats || beatPos > totalBeats) return null;

                      return (
                        <div
                          key={`measure-${mIdx}`}
                          className="absolute h-full border-l border-[#3f3f46] text-[#71717a] font-mono text-[9px] font-bold pl-1 pt-1 pointer-events-none"
                          style={{ left: `${(beatPos + offsetBeats) * pixelsPerBeat}px`, width: `${quarterBeatsPerMeasure * pixelsPerBeat}px` }}
                        >
                          {mIdx < 0 ? mIdx : mIdx + 1}
                        </div>
                      );
                    })}
                  </div>

                  {/* 2. Section Blocks Layer */}
                  <div
                    className={`absolute top-6 left-0 ${hasStemLanes ? "h-[56px] border-b border-white/10" : "bottom-4"}`}
                    style={{ width: `${totalCanvasBeats * pixelsPerBeat}px` }}
                  >
                    {/* 🟡 Empty Offset Pre-Roll Lane */}
                    {offsetBeats > 0 && (
                      <div
                        className="absolute top-1 bottom-1 rounded-md border border-white/5 opacity-40 bg-zinc-800/20"
                        style={{ left: `0px`, width: `${offsetBeats * pixelsPerBeat}px` }}
                      >
                        <div className="absolute top-1 right-2 font-black text-[9px] tracking-widest uppercase text-zinc-500 pointer-events-none">
                          PRE-ROLL
                        </div>
                      </div>
                    )}

                    {sections.map((sec, idx) => {
                      const startBeat = sectionStarts[idx] ?? 0;
                      const durationBeats = sectionDurations[idx] ?? 0;
                      if (durationBeats <= 0) return null;

                      const isSecActive = idx === activeSectionIndex;
                      const isSecQueued = idx === queuedSectionIndex;
                      const leftPx = (startBeat + offsetBeats) * pixelsPerBeat;
                      const widthPx = durationBeats * pixelsPerBeat;
                      const bgColor = getSectionColor(sec.section_name);

                      const lineCount = Math.max(1, songAst[idx]?.lines.length || 1);
                      const lineBeats = getLineBeats(sec.section_name, lineCount, durationBeats);
                      let accumPartPx = 0;

                      return (
                        <div
                          key={`track-sec-${idx}`}
                          onClick={(e) => {
                            const now = performance.now();
                            const prev = lastSectionTapRef.current;
                            if (prev && prev.idx === idx && now - prev.time < 300) {
                              e.stopPropagation();
                              lastSectionTapRef.current = null;
                              handleSectionDoubleTapToggle(idx, startBeat, durationBeats);
                              return;
                            }
                            lastSectionTapRef.current = { idx, time: now };
                          }}
                          className={`absolute top-1 bottom-1 rounded-md overflow-hidden transition-all duration-200 border ${
                            isSecActive
                              ? 'opacity-100 z-20 shadow-[0_0_15px_rgba(255,255,255,0.15)] scale-y-[1.05] border-white/50'
                              : isSecQueued
                              ? 'opacity-95 z-20 border-[#9333ea] ring-1 ring-[#9333ea] shadow-[0_0_14px_rgba(147,51,234,0.45)]'
                              : `opacity-60 z-10 border-white/10 ${isMD ? 'hover:opacity-80 hover:border-white/30 cursor-pointer' : ''}`
                          } ${bgColor}`}
                          style={{
                            left: `${leftPx}px`,
                            width: `${Math.max(4, widthPx - 1)}px`,
                            backgroundImage: 'linear-gradient(to bottom, rgba(255,255,255,0.1), rgba(0,0,0,0.3))'
                          }}
                        >
                          {Array.from({ length: lineCount - 1 }).map((_, lIdx) => {
                            accumPartPx += lineBeats[lIdx] * pixelsPerBeat;
                            return (
                              <div
                                key={`line-part-${lIdx}`}
                                className="absolute top-0 bottom-0 border-l border-white/30 pointer-events-none shadow-[1px_0_3px_rgba(0,0,0,0.2)]"
                                style={{ left: `${accumPartPx}px` }}
                              />
                            );
                          })}

                          <div className="absolute top-1 left-2 flex items-center gap-1.5 font-black text-[10px] tracking-widest uppercase text-white drop-shadow-md whitespace-nowrap overflow-hidden pointer-events-none">
                            <span>{sec.section_name}</span>
                            {isSecQueued && (
                              <span className="text-[8px] font-black bg-[#9333ea] text-white uppercase tracking-widest px-1.5 py-0.5 rounded shadow-sm border border-[#7e22ce]">
                                ⚡ QUEUED
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* 3. Multi-Lane Stems with Waveforms (up to 6 lanes) */}
                  {hasStemLanes && (
                    <div
                      className="absolute top-[80px] left-0 bottom-0 flex flex-col divide-y divide-white/5"
                      style={{ width: `${totalCanvasBeats * pixelsPerBeat}px` }}
                    >
                      {activeStemLanes.map((lane) => {
                        const stemDurationSecs = lane.waveform?.durationSeconds ?? 0;
                        const stemWidthPx = Math.max(12, (stemDurationSecs / secPerBeat) * pixelsPerBeat);
                        const isMuted = lane.mix?.muted ?? false;
                        return (
                          <div key={`lane-track-${lane.slot}`} className="flex-1 min-h-0 relative bg-[#111114]/70">
                            <div
                              className={`absolute top-1 bottom-1 rounded-md overflow-hidden border transition-opacity ${isMuted ? "opacity-35" : "opacity-95"}`}
                              style={{
                                left: "0px",
                                width: `${stemWidthPx}px`,
                                backgroundColor: lane.clipBg,
                                borderColor: lane.clipBorder,
                              }}
                            >
                              <div className="absolute top-0.5 left-2 z-10 text-[8px] font-bold tracking-wider text-white/90 truncate max-w-[240px] pointer-events-none drop-shadow">
                                {lane.stem?.fileName}
                              </div>
                              {lane.waveform && (
                                <StemWaveformSvg peaks={lane.waveform.peaks} color={lane.waveColor} widthPx={stemWidthPx} />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* ✅ ZOOM CONTROLS */}
            <div className="absolute right-4 top-16 z-50 flex flex-col gap-1 bg-[#18181b]/80 backdrop-blur-md border border-white/10 p-1 rounded-lg shadow-xl">
              <button onClick={() => setPixelsPerBeat(p => Math.min(Math.max(200, (containerRef.current?.clientWidth || 0) / Math.max(1, totalCanvasBeats)), p + 10))} className="w-8 h-8 flex items-center justify-center text-white hover:bg-white/10 rounded cursor-pointer transition-colors"><span className="material-symbols-outlined text-[18px]">add</span></button>
              <button onClick={() => setPixelsPerBeat(p => Math.max((containerRef.current?.clientWidth || 0) / Math.max(1, totalCanvasBeats), p - 10))} className="w-8 h-8 flex items-center justify-center text-white hover:bg-white/10 rounded cursor-pointer transition-colors"><span className="material-symbols-outlined text-[18px]">remove</span></button>
            </div>
          </>
        );
      })()}
    </div>
  );
}