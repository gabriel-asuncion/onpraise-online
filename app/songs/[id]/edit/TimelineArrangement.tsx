"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getMidiLaneIndex } from "./midiTimeline";

export interface TimelineSection {
  id: string;
  type: string;
  label: string;
  content: string;
  repetitions: number;
}

export type TimelineSnap = "eighth" | "sixteenth" | "thirtysecond";

export interface TimelineLyricPreview {
  sectionId: string;
  sectionType: string;
  sectionLabel: string;
  rawText: string;
  lineIndex: number;
  lineCount: number;
}

export interface MidiControlFeedback {
  label: string;
  value: string;
}

export interface TimelineCallout {
  id: string;
  cueId: string;
  label: string;
  startBeat: number;
}

export interface CalloutCatalogItem {
  id: string;
  label: string;
  category: "count-in" | "director";
  durationBeats: number;
  steps: ReadonlyArray<{ beatOffset: number; fileKey: string; badge: string }>;
}

export const CALLOUT_CATALOG: readonly CalloutCatalogItem[] = [
  {
    id: "short_count_in",
    label: "Short Count in",
    category: "count-in",
    durationBeats: 3,
    steps: [
      { beatOffset: 0, fileKey: "count_3", badge: "3" },
      { beatOffset: 1, fileKey: "count_2", badge: "2" },
      { beatOffset: 2, fileKey: "count_1", badge: "1" },
    ],
  },
  {
    id: "long_count_in",
    label: "Long Count in",
    category: "count-in",
    durationBeats: 8,
    steps: [
      { beatOffset: 0, fileKey: "count_4", badge: "4" },
      { beatOffset: 2, fileKey: "count_3", badge: "3" },
      { beatOffset: 4, fileKey: "count_4", badge: "4" },
      { beatOffset: 5, fileKey: "count_3", badge: "3" },
      { beatOffset: 6, fileKey: "count_2", badge: "2" },
      { beatOffset: 7, fileKey: "count_1", badge: "1" },
    ],
  },
  { id: "D_All In", label: "All in", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_All In", badge: "All in" }] },
  { id: "D_Bass", label: "Bass", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Bass", badge: "Bass" }] },
  { id: "D_Big Ending", label: "Big Ending", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Big Ending", badge: "Big Ending" }] },
  { id: "D_Break", label: "Break", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Break", badge: "Break" }] },
  { id: "D_Build", label: "Build", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Build", badge: "Build" }] },
  { id: "D_Drums In", label: "Drums in", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Drums In", badge: "Drums in" }] },
  { id: "D_Drums", label: "Drums", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Drums", badge: "Drums" }] },
  { id: "D_Hits", label: "Hits", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Hits", badge: "Hits" }] },
  { id: "D_Hold", label: "Hold", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Hold", badge: "Hold" }] },
  { id: "D_Key Change Up", label: "Key up", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Key Change Up", badge: "Key up" }] },
  { id: "D_Key Change Down", label: "Key down", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Key Change Down", badge: "Key down" }] },
  { id: "D_Keys", label: "Keys", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Keys", badge: "Keys" }] },
  { id: "D_Last Time", label: "Last time", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Last Time", badge: "Last time" }] },
  { id: "D_Slowly Build", label: "Slow Build", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Slowly Build", badge: "Slow Build" }] },
  { id: "D_Softly", label: "Softly", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Softly", badge: "Softly" }] },
  { id: "D_Swell", label: "Swell", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Swell", badge: "Swell" }] },
  { id: "D_Worship Freely", label: "Worship Freely", category: "director", durationBeats: 2, steps: [{ beatOffset: 0, fileKey: "D_Worship Freely", badge: "Worship Freely" }] },
];

export const getCalloutCatalogItem = (cueId: string): CalloutCatalogItem =>
  CALLOUT_CATALOG.find((item) => item.id === cueId) ?? CALLOUT_CATALOG[2];

interface TimelineArrangementProps {
  sections: TimelineSection[];
  callouts?: TimelineCallout[];
  onChangeCallouts?: (nextCallouts: TimelineCallout[]) => void;
  onPreviewCallout?: (cueId: string) => void;
  lineDurationsBySectionId: Record<string, number[]>;
  repeatCountBySectionId: Record<string, number>;
  paddingBeatsBySectionId: Record<string, number>;
  headPaddingBeatsBySectionId: Record<string, number>;
  storageKey: string;
  durationOverrides: Record<string, number>;
  gapOverrides: Record<string, number>;
  defaultDurationForType: (type: string) => number;
  meterNumerator: number;
  meterDenominator: number;
  snap: TimelineSnap;
  tempo: number;
  downbeatOffsetMs: number;
  playheadTime: number;
  lyricPreview: TimelineLyricPreview | null;
  focusedSectionId: string | null;
  isMetronomeMuted: boolean;
  midiPixelsPerBeat: number | null;
  midiControlFeedback: MidiControlFeedback | null;
  midiScrubFollowRequest: number;
  midiLaneRequest: { rawValue: number; delta?: number } | null;
  midiToggleSectionRequest: { sectionId: string | null } | null;
  addSectionButtonRef: React.RefObject<HTMLButtonElement | null>;
  onEffectiveZoomChange: (pixelsPerBeat: number) => void;
  onClearMidiPixelsPerBeat: () => void;
  onOpenMidiMappings: () => void;
  onAddSection: (type: string, insertionIndex: number) => void;
  onOpenAddSectionModal: (insertionIndex?: number, sourceSectionId?: string, destinationSectionId?: string) => void;
  onFocusedSectionHandled: () => void;
  onReorder: (sectionId: string, insertionIndex: number, gapBeforeBeats: number, consumedSpacerId?: string) => void;
  hasCutSection: boolean;
  onCut: (sectionId: string) => void;
  onPaste: () => void;
  onResize: (sectionId: string, durationBeats: number) => void;
  onRemove: (sectionId: string) => void;
  onMeterChange: (numerator: number, denominator: number) => void;
  onSnapChange: (snap: TimelineSnap) => void;
  onDownbeatOffsetChange: (offsetMs: number) => void;
  onCaptureDownbeat: () => number | null;
  onPlayFromDownbeat: (overrideOffsetMs?: number) => void;
  onSeekToZero: () => void;
  onToggleMetronome: () => void;
  onNavigateToContentSection: (sectionId: string) => void;
  onSeekTime: (time: number) => void;
  onUpdateLineDurations: (sectionId: string, sectionType: string, lineDurations: number[]) => void;
  canUndo: boolean;
  onUndo: () => void;
}

type Gesture =
  | { kind: "callout-move"; pointerId: number; calloutId: string; startX: number; initialBeat: number; hasMoved: boolean }
  | { kind: "callout-lane-pan"; pointerId: number; startX: number; startY: number; startScrollLeft: number; clickBeat: number; hasMoved: boolean }
  | { kind: "move-pending"; pointerId: number; sectionId: string; startX: number; startY: number; grabOffsetBeats: number }
  | { kind: "move"; pointerId: number; sectionId: string; grabOffsetBeats: number }
  | { kind: "resize"; pointerId: number; sectionId: string; startBeat: number; durationBeats: number }
  | { kind: "insert-pending"; pointerId: number; sectionType: string; startX: number; startY: number; startScrollLeft: number; hasMoved: boolean }
  | { kind: "partition-resize"; pointerId: number; sectionId: string; sectionType: string; partitionIndex: number; initialLineDurations: number[]; sectionStartBeat: number; totalSectionBeats: number };

interface MovePreview {
  sectionId: string;
  insertionIndex: number;
  gapBeforeBeats: number;
  consumedSpacerId?: string;
}

const SNAP_BEATS: Record<TimelineSnap, number> = {
  eighth: 0.5,
  sixteenth: 0.25,
  thirtysecond: 0.125,
};
const MIN_PIXELS_PER_BEAT = 0.1;

const CLIP_COLORS = [
  "border-sky-300 bg-sky-600 text-white",
  "border-amber-300 bg-amber-600 text-white",
  "border-emerald-300 bg-emerald-600 text-white",
  "border-violet-300 bg-violet-600 text-white",
  "border-rose-300 bg-rose-600 text-white",
  "border-cyan-300 bg-cyan-600 text-white",
  "border-orange-300 bg-orange-600 text-white",
  "border-indigo-300 bg-indigo-600 text-white",
];

const snapBeat = (beat: number, step: number) => Math.max(0, Math.round(beat / step) * step);
const snapSignedBeat = (beat: number, step: number, minBeat: number) =>
  Math.max(minBeat, Math.round(beat / step) * step);
const formatTimelineBarBeat = (beat: number, beatsPerBar: number) => {
  const barIndex = Math.floor(beat / beatsPerBar);
  const barNumber = barIndex < 0 ? barIndex : barIndex + 1;
  const beatInBar = (((beat % beatsPerBar) + beatsPerBar) % beatsPerBar) + 1;
  return { barNumber, beatInBar: Number(beatInBar.toFixed(2)) };
};
const formatMeasureBeat = (beats: number) => {
  const safeBeats = Math.max(0, beats);
  const measures = Math.floor(safeBeats / 4);
  const remainingBeats = Number((safeBeats - measures * 4).toFixed(3));
  return `M${measures}, B${remainingBeats}`;
};

export default function TimelineArrangement({
  sections,
  callouts = [],
  onChangeCallouts,
  onPreviewCallout,
  lineDurationsBySectionId,
  repeatCountBySectionId,
  paddingBeatsBySectionId,
  headPaddingBeatsBySectionId,
  storageKey,
  durationOverrides,
  gapOverrides,
  defaultDurationForType,
  meterNumerator,
  meterDenominator,
  snap,
  tempo,
  downbeatOffsetMs,
  playheadTime,
  lyricPreview,
  focusedSectionId,
  isMetronomeMuted,
  midiPixelsPerBeat,
  midiControlFeedback,
  midiScrubFollowRequest,
  midiLaneRequest,
  midiToggleSectionRequest,
  addSectionButtonRef,
  onEffectiveZoomChange,
  onClearMidiPixelsPerBeat,
  onOpenMidiMappings,
  onAddSection,
  onOpenAddSectionModal,
  onFocusedSectionHandled,
  onReorder,
  hasCutSection,
  onCut,
  onPaste,
  onResize,
  onRemove,
  onMeterChange,
  onSnapChange,
  onDownbeatOffsetChange,
  onCaptureDownbeat,
  onPlayFromDownbeat,
  onSeekToZero,
  onToggleMetronome,
  onNavigateToContentSection,
  onSeekTime,
  onUpdateLineDurations,
  canUndo,
  onUndo,
}: TimelineArrangementProps) {
  const [isLyricPreviewHidden, setIsLyricPreviewHidden] = useState(false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const rulerViewportRef = useRef<HTMLDivElement>(null);
  const rulerDragRef = useRef<{
    pointerId: number;
    startX: number;
    startScrollLeft: number;
    hasMoved: boolean;
  } | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const insertHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sequenceHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sequencePointerRef = useRef<{ pointerId: number; sectionId: string; sourceIndex: number; startX: number; startY: number } | null>(null);
  const sequenceDragRef = useRef<{ pointerId: number; sectionId: string; sourceIndex: number } | null>(null);
  const sequenceDragJustFinishedRef = useRef(false);
  const pendingZoomAnchorRef = useRef<number | null>(null);
  const handledMidiScrubFollowRef = useRef(midiScrubFollowRequest);
  const handledMidiToggleRef = useRef(midiToggleSectionRequest);
  const handledMidiLaneRef = useRef(midiLaneRequest);
  const followScrollTargetRef = useRef<number | null>(null);
  const followScrollFrameRef = useRef<number | null>(null);
  const draggedJustFinishedRef = useRef(false);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [selectedCalloutId, setSelectedCalloutId] = useState<string | null>(null);
  const [calloutDragPreview, setCalloutDragPreview] = useState<{ id: string; startBeat: number } | null>(null);
  const [calloutPickerTargetBeat, setCalloutPickerTargetBeat] = useState<number | null>(null);
  const [selectedLaneType, setSelectedLaneType] = useState<string | null>(null);
  const [draggingSectionId, setDraggingSectionId] = useState<string | null>(null);
  const [movePreview, setMovePreview] = useState<MovePreview | null>(null);
  const [insertionLaneType, setInsertionLaneType] = useState<string | null>(null);
  const [insertionIndex, setInsertionIndex] = useState<number | null>(null);
  const [laneNamesCollapsed, setLaneNamesCollapsed] = useState(false);
  const [laneStateLoaded, setLaneStateLoaded] = useState(false);
  const laneColumnWidth = laneNamesCollapsed ? 24 : 144;
  const [isSingleLaneView, setIsSingleLaneView] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [followPlayhead, setFollowPlayhead] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isSequenceOpen, setIsSequenceOpen] = useState(false);
  const [resizePreview, setResizePreview] = useState<{ id: string; duration: number } | null>(null);
  const [partitionPreview, setPartitionPreview] = useState<{ sectionId: string; lineDurations: number[]; activeHandle: number; handleBeat: number } | null>(null);
  const [offsetDraft, setOffsetDraft] = useState((downbeatOffsetMs / 1000).toFixed(2));
  const [isEditingOffset, setIsEditingOffset] = useState(false);
  const latestOffsetMsRef = useRef(downbeatOffsetMs);
  latestOffsetMsRef.current = downbeatOffsetMs;
  const offsetHoldIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [offsetHoldStage, setOffsetHoldStage] = useState<null | { direction: -1 | 1; stepMs: 10 | 100 | 1000 }>(null);
  const [sequenceDraggingId, setSequenceDraggingId] = useState<string | null>(null);

  const stopOffsetHold = useCallback(() => {
    if (offsetHoldIntervalRef.current !== null) {
      clearInterval(offsetHoldIntervalRef.current);
      offsetHoldIntervalRef.current = null;
    }
    setOffsetHoldStage(null);
  }, []);

  useEffect(() => () => stopOffsetHold(), [stopOffsetHold]);

  useEffect(() => {
    if (!isEditingOffset && offsetHoldIntervalRef.current === null) {
      setOffsetDraft((downbeatOffsetMs / 1000).toFixed(2));
    }
  }, [downbeatOffsetMs, isEditingOffset]);

  const commitOffsetDraft = useCallback((raw = offsetDraft): number => {
    const parsed = Number(raw);
    const nextMs = Number.isFinite(parsed) ? Math.round(parsed * 1000) : latestOffsetMsRef.current;
    latestOffsetMsRef.current = nextMs;
    setOffsetDraft((nextMs / 1000).toFixed(2));
    if (nextMs !== downbeatOffsetMs) {
      onDownbeatOffsetChange(nextMs);
    }
    return nextMs;
  }, [downbeatOffsetMs, offsetDraft, onDownbeatOffsetChange]);

  const stepOffsetMs = useCallback((deltaMs: number) => {
    const parsed = Number(offsetDraft);
    const baseMs = isEditingOffset && Number.isFinite(parsed) ? Math.round(parsed * 1000) : latestOffsetMsRef.current;
    const nextMs = baseMs + deltaMs;
    latestOffsetMsRef.current = nextMs;
    setIsEditingOffset(false);
    setOffsetDraft((nextMs / 1000).toFixed(2));
    onDownbeatOffsetChange(nextMs);
  }, [isEditingOffset, offsetDraft, onDownbeatOffsetChange]);

  const startOffsetHold = useCallback((direction: -1 | 1) => {
    stopOffsetHold();
    stepOffsetMs(direction * 10);
    setOffsetHoldStage({ direction, stepMs: 10 });
    const startedAt = performance.now();
    offsetHoldIntervalRef.current = setInterval(() => {
      const elapsed = performance.now() - startedAt;
      if (elapsed < 1500) return;
      const stepMs: 100 | 1000 = elapsed >= 2000 ? 1000 : 100;
      setOffsetHoldStage({ direction, stepMs });
      stepOffsetMs(direction * stepMs);
    }, 120);
  }, [stepOffsetMs, stopOffsetHold]);

  useEffect(() => {
    if (!isSettingsOpen || !isEditingOffset) return;
    const timer = setTimeout(() => {
      const parsed = Number(offsetDraft);
      if (!Number.isFinite(parsed)) return;
      const nextMs = Math.round(parsed * 1000);
      latestOffsetMsRef.current = nextMs;
      if (nextMs !== downbeatOffsetMs) {
        onDownbeatOffsetChange(nextMs);
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [downbeatOffsetMs, isEditingOffset, isSettingsOpen, offsetDraft, onDownbeatOffsetChange]);
  const [sequenceDropIndex, setSequenceDropIndex] = useState<number | null>(null);
  const portalTarget = typeof document === "undefined" ? null : document.body;

  useEffect(() => {
    let isCollapsed = false;
    try {
      isCollapsed = window.localStorage.getItem(`song-timeline-lanes-collapsed:${storageKey}`) === "true";
    } catch (error) {
      console.error("Failed to restore timeline lane display state.", error);
    }
    const frameId = window.requestAnimationFrame(() => {
      setLaneNamesCollapsed(isCollapsed);
      setLaneStateLoaded(true);
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [storageKey]);

  useEffect(() => {
    if (!laneStateLoaded) return;
    try {
      window.localStorage.setItem(`song-timeline-lanes-collapsed:${storageKey}`, String(laneNamesCollapsed));
    } catch (error) {
      console.error("Failed to save timeline lane display state.", error);
    }
  }, [laneNamesCollapsed, laneStateLoaded, storageKey]);

  const snapStep = SNAP_BEATS[snap];
  const quarterBeatsPerBar = 4;
  const rawPreRollBeats = downbeatOffsetMs > 0 ? (downbeatOffsetMs / 1000) * (Math.max(1, tempo) / 60) : 0;
  const minCalloutBeat = callouts.reduce((min, item) => Math.min(min, item.startBeat), 0);
  const requiredPreRollBeats = Math.max(rawPreRollBeats, minCalloutBeat < 0 ? Math.abs(minCalloutBeat) : 0);
  const preRollBars = requiredPreRollBeats > 0 ? Math.ceil(requiredPreRollBeats / quarterBeatsPerBar) : 0;
  const preRollBeats = preRollBars * quarterBeatsPerBar;
  const pixelsPerBeat = midiPixelsPerBeat ?? 18 * zoom;
  useEffect(() => {
    onEffectiveZoomChange(pixelsPerBeat);
  }, [onEffectiveZoomChange, pixelsPerBeat]);
  const durations = useMemo(
    () => sections.map((section) => Math.max(0.001, resizePreview?.id === section.id
      ? resizePreview.duration
      : durationOverrides[section.id] ?? defaultDurationForType(section.type))),
    [defaultDurationForType, durationOverrides, resizePreview, sections],
  );
  const starts = useMemo(
    () => durations.map((_, index) => sections.slice(0, index).reduce(
      (total, section, sectionIndex) => total + (gapOverrides[section.id] ?? 0) + durations[sectionIndex],
      0,
    ) + (gapOverrides[sections[index].id] ?? 0)),
    [durations, gapOverrides, sections],
  );
  const totalBeats = sections.reduce((total, section, index) => total + (gapOverrides[section.id] ?? 0) + durations[index], 0);
  const laneTypes = useMemo(() => {
    const lanes = Array.from(new Set(sections.map((section) => section.type)));
    if (movePreview && movePreview.gapBeforeBeats > 0 && !lanes.includes("Spacer")) lanes.push("Spacer");
    return lanes;
  }, [sections, movePreview]);
  const displayLaneTypes = isSingleLaneView ? ["All Sections"] : laneTypes;
  const playheadBeat = ((playheadTime - downbeatOffsetMs / 1000) * Math.max(1, tempo)) / 60;
  useEffect(() => {
    if (!midiLaneRequest || handledMidiLaneRef.current === midiLaneRequest) return;
    const frame = window.requestAnimationFrame(() => {
      handledMidiLaneRef.current = midiLaneRequest;
      if (!laneTypes.length) return;
      setIsSingleLaneView(false);
      setSelectedSectionId(null);
      const currentIndex = laneTypes.indexOf(selectedLaneType ?? "");
      const index = getMidiLaneIndex(laneTypes.length, currentIndex, midiLaneRequest.rawValue, midiLaneRequest.delta);
      setSelectedLaneType(laneTypes[index]);
      const viewport = viewportRef.current;
      if (viewport) viewport.scrollTo({ top: Math.max(0, index * 40 - (viewport.clientHeight - 40) / 2), behavior: "smooth" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selectedLaneType, midiLaneRequest, laneTypes]);

  useEffect(() => {
    if (!midiToggleSectionRequest || handledMidiToggleRef.current === midiToggleSectionRequest) return;
    const frame = window.requestAnimationFrame(() => {
      handledMidiToggleRef.current = midiToggleSectionRequest;

      // 1. Pressing again when a section is already selected clears both section and lane selection
      if (selectedSectionId !== null) {
        setSelectedSectionId(null);
        setSelectedLaneType(null);
        return;
      }

      // 2. When a lane was selected via knob, select the section inside that lane
      if (selectedLaneType !== null) {
        const laneIndices = sections
          .map((item, index) => (item.type === selectedLaneType ? index : -1))
          .filter((index) => index >= 0);
        if (laneIndices.length === 0) {
          setSelectedLaneType(null);
          return;
        }
        const atPlayheadIndex = laneIndices.find(
          (index) => playheadBeat >= starts[index] && playheadBeat < starts[index] + durations[index],
        );
        const targetIndex = atPlayheadIndex ?? laneIndices.reduce((closest, index) =>
          Math.abs(starts[index] - playheadBeat) < Math.abs(starts[closest] - playheadBeat) ? index : closest,
        );
        const targetSection = sections[targetIndex];
        if (!targetSection) return;
        setSelectedSectionId(targetSection.id);
        setSelectedLaneType(targetSection.type);
        document.getElementById(`timeline-clip-${targetSection.id}`)?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
          inline: "nearest",
        });
        return;
      }

      // 3. Fallback when no lane is selected: select the section at the playhead
      const section = sections.find((item) => item.id === midiToggleSectionRequest.sectionId);
      if (!section) return;
      setSelectedSectionId(section.id);
      setSelectedLaneType(section.type);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [durations, midiToggleSectionRequest, playheadBeat, sections, selectedLaneType, selectedSectionId, starts]);
  const setZoomKeepingPlayheadVisible = useCallback((nextZoom: number) => {
    onClearMidiPixelsPerBeat();
    const viewport = viewportRef.current;
    if (viewport) {
      const currentOffset = (playheadBeat + preRollBeats) * pixelsPerBeat - viewport.scrollLeft;
      pendingZoomAnchorRef.current = Math.max(8, Math.min(viewport.clientWidth - 8, currentOffset));
    }
    setZoom(Number(Math.max(MIN_PIXELS_PER_BEAT / 18, Math.min(200 / 18, nextZoom)).toFixed(3)));
  }, [onClearMidiPixelsPerBeat, pixelsPerBeat, playheadBeat, preRollBeats]);
  const getPlayingSectionIndex = useCallback(() => sections.findIndex((section, index) =>
    playheadBeat >= starts[index] && playheadBeat < starts[index] + durations[index],
  ), [durations, playheadBeat, sections, starts]);
  const getInsertionAnchorIndex = useCallback(() => {
    const selectedIndex = sections.findIndex((section) => section.id === selectedSectionId);
    if (selectedIndex >= 0) return selectedIndex;
    const laneIndices = sections
      .map((section, index) => section.type === selectedLaneType ? index : -1)
      .filter((index) => index >= 0);
    if (laneIndices.length > 0) {
      return laneIndices.reduce((closest, index) =>
        Math.abs(starts[index] - playheadBeat) < Math.abs(starts[closest] - playheadBeat) ? index : closest,
      );
    }
    const playingIndex = getPlayingSectionIndex();
    if (playingIndex >= 0) return playingIndex;
    return -1;
  }, [getPlayingSectionIndex, playheadBeat, sections, selectedLaneType, selectedSectionId, starts]);
  const getDuplicateSourceIndex = useCallback(() => {
    const selectedIndex = sections.findIndex((section) => section.id === selectedSectionId);
    if (selectedIndex >= 0) return selectedIndex;
    const laneIndices = sections
      .map((section, index) => section.type === selectedLaneType ? index : -1)
      .filter((index) => index >= 0);
    if (laneIndices.length > 0) {
      return laneIndices.reduce((closest, index) =>
        Math.abs(starts[index] - playheadBeat) < Math.abs(starts[closest] - playheadBeat) ? index : closest,
      );
    }
    return getPlayingSectionIndex();
  }, [getPlayingSectionIndex, playheadBeat, sections, selectedLaneType, selectedSectionId, starts]);

  useEffect(() => {
    if (!focusedSectionId) return;
    const frameId = window.requestAnimationFrame(() => {
      const section = sections.find((item) => item.id === focusedSectionId);
      if (section) {
        setSelectedSectionId(section.id);
        setSelectedLaneType(section.type);
        document.getElementById(`timeline-clip-${section.id}`)?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
          inline: "center",
        });
      }
      onFocusedSectionHandled();
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [focusedSectionId, onFocusedSectionHandled, sections]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const updateWidth = () => setViewportWidth(viewport.clientWidth);
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(viewport);
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => () => {
    if (insertHoldTimerRef.current) clearTimeout(insertHoldTimerRef.current);
    if (sequenceHoldTimerRef.current) clearTimeout(sequenceHoldTimerRef.current);
  }, []);

  useEffect(() => {
    if (!isSequenceOpen && !isSettingsOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (isSettingsOpen) {
        stopOffsetHold();
        setIsEditingOffset(false);
        commitOffsetDraft();
      }
      setIsSequenceOpen(false);
      setIsSettingsOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [commitOffsetDraft, isSequenceOpen, isSettingsOpen, stopOffsetHold]);

  useEffect(() => {
    const handleTimelineShortcuts = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable ||
        document.querySelector('[role="dialog"][aria-modal="true"]')
      ) return;

      if (isSingleLaneView && ["+", "-", "[", "]", ";", "'"].includes(event.key)) {
        event.preventDefault();
        setIsSingleLaneView(false);
        return;
      }

      if (selectedCalloutId && (event.key === "Backspace" || event.key === "Delete")) {
        event.preventDefault();
        onChangeCallouts?.(callouts.filter((item) => item.id !== selectedCalloutId));
        setSelectedCalloutId(null);
        return;
      }

      if (selectedSectionId && ["+", "-", "[", "]"].includes(event.key)) {
        event.preventDefault();
        const sectionIndex = sections.findIndex((section) => section.id === selectedSectionId);
        if (sectionIndex < 0) return;
        const measureBeats = meterNumerator * (4 / meterDenominator);
        const delta = event.key === "[" ? -measureBeats
          : event.key === "]" ? measureBeats
            : event.key === "-" ? -1 : 1;
        onResize(selectedSectionId, Math.max(0.125, durations[sectionIndex] + delta));
      } else if (event.key.toLowerCase() === "a") {
        event.preventDefault();
        setFollowPlayhead((following) => !following);
      } else if (event.key === "=" || event.key === "+") {
        event.preventDefault();
        setZoomKeepingPlayheadVisible(zoom + 0.1);
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        setZoomKeepingPlayheadVisible(zoom - 0.1);
      } else if (event.key === "[" || event.key === "]") {
        event.preventDefault();
        const anchorIndex = getInsertionAnchorIndex();
        const insertionIndex = anchorIndex < 0
          ? event.key === "[" ? 0 : sections.length
          : anchorIndex + (event.key === "]" ? 1 : 0);
        const sourceIndex = getDuplicateSourceIndex();
        const source = sourceIndex >= 0 ? sections[sourceIndex] : undefined;
        const destination = anchorIndex >= 0 ? sections[anchorIndex] : undefined;
        onOpenAddSectionModal(insertionIndex, source?.id, destination?.id);
      } else if (event.key === ";" || event.key === "'") {
        event.preventDefault();
        const anchorIndex = getInsertionAnchorIndex();
        const insertionIndex = anchorIndex < 0
          ? event.key === ";" ? 0 : sections.length
          : anchorIndex + (event.key === "'" ? 1 : 0);
        onAddSection("Spacer", insertionIndex);
      }
    };
    window.addEventListener("keydown", handleTimelineShortcuts);
    return () => window.removeEventListener("keydown", handleTimelineShortcuts);
  }, [
    durations,
    isSingleLaneView,
    meterDenominator,
    meterNumerator,
    onAddSection,
    getDuplicateSourceIndex,
    getInsertionAnchorIndex,
    onOpenAddSectionModal,
    onResize,
    playheadBeat,
    sections,
    selectedLaneType,
    selectedSectionId,
    setZoomKeepingPlayheadVisible,
    starts,
    zoom,
  ]);

  useLayoutEffect(() => {
    const playheadOffset = pendingZoomAnchorRef.current;
    const viewport = viewportRef.current;
    if (playheadOffset === null || !viewport) return;
    pendingZoomAnchorRef.current = null;
    const maxScroll = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    const nextScroll = (playheadBeat + preRollBeats) * pixelsPerBeat - playheadOffset;
    viewport.scrollLeft = Math.max(0, Math.min(maxScroll, nextScroll));
  }, [pixelsPerBeat, playheadBeat, preRollBeats]);

  useEffect(() => {
    const viewport = viewportRef.current;
    const scrubRequested = handledMidiScrubFollowRef.current !== midiScrubFollowRequest;
    handledMidiScrubFollowRef.current = midiScrubFollowRequest;
    if ((!followPlayhead && !scrubRequested) || !viewport || playheadBeat < -preRollBeats) {
      if (!followPlayhead && !scrubRequested) return;
      if (followScrollFrameRef.current !== null) {
        window.cancelAnimationFrame(followScrollFrameRef.current);
        followScrollFrameRef.current = null;
      }
      followScrollTargetRef.current = null;
      return;
    }
    const visibleCanvasWidth = Math.max(0, viewport.clientWidth - laneColumnWidth);
    const targetScroll = (playheadBeat + preRollBeats) * pixelsPerBeat - visibleCanvasWidth / 2;
    const maxScroll = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    followScrollTargetRef.current = Math.max(0, Math.min(maxScroll, targetScroll));
    if (followScrollFrameRef.current !== null) return;

    const animateScroll = () => {
      followScrollFrameRef.current = null;
      const currentViewport = viewportRef.current;
      const target = followScrollTargetRef.current;
      if (!currentViewport || target === null) return;
      const distance = target - currentViewport.scrollLeft;
      if (Math.abs(distance) < 0.6) {
        currentViewport.scrollLeft = target;
        return;
      }
      currentViewport.scrollLeft += distance * 0.18;
      followScrollFrameRef.current = window.requestAnimationFrame(animateScroll);
    };
    followScrollFrameRef.current = window.requestAnimationFrame(animateScroll);
  }, [followPlayhead, laneColumnWidth, midiScrubFollowRequest, pixelsPerBeat, playheadBeat, preRollBeats, viewportWidth]);

  useEffect(() => () => {
    if (followScrollFrameRef.current !== null) {
      window.cancelAnimationFrame(followScrollFrameRef.current);
    }
  }, []);

  const getRawBeatAtX = (clientX: number) => {
    const canvasRect = canvasRef.current?.getBoundingClientRect();
    if (!canvasRect) return 0;
    return Math.max(-preRollBeats, (clientX - canvasRect.left) / pixelsPerBeat - preRollBeats);
  };

  const getBeatAtX = (clientX: number) => Math.max(0, getRawBeatAtX(clientX));

  // ✅ Swiping on the ruler navigates horizontally across the timeline
  const handleRulerPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    rulerDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: viewportRef.current?.scrollLeft ?? 0,
      hasMoved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleRulerPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = rulerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.startX;
    if (Math.abs(deltaX) > 4) {
      drag.hasMoved = true;
      if (viewportRef.current) {
        viewportRef.current.scrollLeft = drag.startScrollLeft - deltaX;
      }
    }
  };

  const handleRulerPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = rulerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const hasMoved = drag.hasMoved;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch (_) {}
    rulerDragRef.current = null;

    // Only seek if the user tapped rather than swiped
    if (!hasMoved) {
      // ✅ SURGICAL FIX: Allow tapping negative preroll bars as well as positive bars
      const beat = getRawBeatAtX(event.clientX);
      onSeekTime(Math.max(0, downbeatOffsetMs / 1000 + (beat * 60) / Math.max(1, tempo)));
    }
  };

  const handleRulerPointerCancel = (event: React.PointerEvent<HTMLDivElement>) => {
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch (_) {}
    rulerDragRef.current = null;
  };

  const getInsertionIndex = (beat: number, skippedSectionId?: string) => {
    let index = 0;
    let position = 0;
    for (const section of sections) {
      if (section.id === skippedSectionId) continue;
      const duration = Math.max(0.001, durationOverrides[section.id] ?? defaultDurationForType(section.type));
      const gap = gapOverrides[section.id] ?? 0;
      if (beat < position + gap + duration) return index;
      position += gap + duration;
      index += 1;
    }
    return index;
  };

  const getMovePreview = (sectionId: string, targetStartBeat: number): MovePreview => {
    const remainingSections = sections.filter((section) => section.id !== sectionId);
    let cursorBeat = 0;
    for (let index = 0; index < remainingSections.length; index += 1) {
      const section = remainingSections[index];
      const duration = Math.max(0.001, durationOverrides[section.id] ?? defaultDurationForType(section.type));
      const start = cursorBeat + (gapOverrides[section.id] ?? 0);
      if (section.type.startsWith("Spacer") && targetStartBeat >= start && targetStartBeat < start + duration) {
        return {
          sectionId,
          insertionIndex: index,
          gapBeforeBeats: 0,
          consumedSpacerId: section.id,
        };
      }
      cursorBeat = start + duration;
    }
    const insertionIndex = Math.max(0, Math.min(getInsertionIndex(targetStartBeat, sectionId), remainingSections.length));
    const precedingEnd = remainingSections.slice(0, insertionIndex).reduce(
      (total, section) => total + (gapOverrides[section.id] ?? 0) + Math.max(0.001, durationOverrides[section.id] ?? defaultDurationForType(section.type)),
      0,
    );
    const gapBeforeBeats = snapBeat(Math.max(0, targetStartBeat - precedingEnd), snapStep);
    return { sectionId, insertionIndex, gapBeforeBeats };
  };

  const layout = useMemo(() => {
    if (!movePreview || movePreview.sectionId !== draggingSectionId) {
      return {
        starts,
        gaps: gapOverrides,
        totalBeats,
      };
    }

    const sectionToMove = sections.find((section) => section.id === movePreview.sectionId);
    if (!sectionToMove) return { starts, gaps: gapOverrides, totalBeats };
    const orderedSections = sections.filter((section) => section.id !== movePreview.sectionId && section.id !== movePreview.consumedSpacerId);
    orderedSections.splice(movePreview.insertionIndex, 0, sectionToMove);
    const previewGaps = { ...gapOverrides, [sectionToMove.id]: movePreview.gapBeforeBeats };
    if (movePreview.consumedSpacerId) delete previewGaps[movePreview.consumedSpacerId];
    let beatCursor = 0;
    const previewStarts: number[] = [];
    for (const section of orderedSections) {
      beatCursor += previewGaps[section.id] ?? 0;
      previewStarts.push(beatCursor);
      beatCursor += Math.max(0.001, resizePreview?.id === section.id
        ? resizePreview.duration
        : durationOverrides[section.id] ?? defaultDurationForType(section.type));
    }
    const startsById = new Map(orderedSections.map((section, index) => [section.id, previewStarts[index]]));
    return {
      starts: sections.map((section) => startsById.get(section.id) ?? 0),
      gaps: previewGaps,
      totalBeats: beatCursor,
    };
  }, [defaultDurationForType, draggingSectionId, durationOverrides, gapOverrides, movePreview, resizePreview, sections, starts, totalBeats]);
  const canvasBeats = Math.max(quarterBeatsPerBar * 16, layout.totalBeats + quarterBeatsPerBar * 16);
  const totalCanvasBeats = preRollBeats + canvasBeats;
  const canvasWidth = Math.max(320, totalCanvasBeats * pixelsPerBeat + 36);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (isSingleLaneView) {
      setIsSingleLaneView(false);
      return;
    }
    const target = event.target as HTMLElement;
    const calloutId = target.closest<HTMLElement>("[data-callout-id]")?.dataset.calloutId;
    if (calloutId) {
      event.stopPropagation();
      const existing = callouts.find((item) => item.id === calloutId);
      if (!existing) return;
      setSelectedCalloutId(calloutId);
      setSelectedSectionId(null);
      setSelectedLaneType("Callouts");
      gestureRef.current = {
        kind: "callout-move",
        pointerId: event.pointerId,
        calloutId,
        startX: event.clientX,
        initialBeat: existing.startBeat,
        hasMoved: false,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    if (target.closest<HTMLElement>("[data-callout-lane]")) {
      const clickBeat = snapSignedBeat(getRawBeatAtX(event.clientX), snapStep, -preRollBeats);
      gestureRef.current = {
        kind: "callout-lane-pan",
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startScrollLeft: viewportRef.current?.scrollLeft ?? 0,
        clickBeat,
        hasMoved: false,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    const partitionHandle = target.closest<HTMLElement>("[data-partition-handle]");
    const sectionId = target.closest<HTMLElement>("[data-section-id]")?.dataset.sectionId;
    const resizeHandle = target.closest<HTMLElement>("[data-resize-section]")?.dataset.resizeSection;
    const moveHandle = target.closest<HTMLElement>("[data-move-section]")?.dataset.moveSection;

    if (partitionHandle) {
      const lineIndex = Number(partitionHandle.dataset.partitionHandle);
      const partitionSectionId = partitionHandle.dataset.partitionSection;
      const sectionIndex = sections.findIndex((section) => section.id === partitionSectionId);
      if (sectionIndex >= 0 && !isNaN(lineIndex) && partitionSectionId) {
        event.preventDefault();
        const currentLineDurations = lineDurationsBySectionId[partitionSectionId] ?? [];
        const basePassBeats = currentLineDurations.reduce((total, duration) => total + duration, 0);
        gestureRef.current = {
          kind: "partition-resize",
          pointerId: event.pointerId,
          sectionId: partitionSectionId,
          sectionType: sections[sectionIndex].type,
          partitionIndex: lineIndex,
          initialLineDurations: [...currentLineDurations],
          sectionStartBeat: layout.starts[sectionIndex] + (headPaddingBeatsBySectionId[partitionSectionId] ?? 0),
          totalSectionBeats: basePassBeats || durations[sectionIndex] / (Math.max(0, repeatCountBySectionId[partitionSectionId] ?? 0) + 1),
        };
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
    }

    if (resizeHandle) {
      const sectionIndex = sections.findIndex((section) => section.id === resizeHandle);
      if (sectionIndex < 0) return;
      event.preventDefault();
      setSelectedSectionId(resizeHandle);
      gestureRef.current = {
        kind: "resize",
        pointerId: event.pointerId,
        sectionId: resizeHandle,
        startBeat: starts[sectionIndex],
        durationBeats: durations[sectionIndex],
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    if (sectionId) {
      if (moveHandle !== sectionId || selectedSectionId !== sectionId) return;
      event.preventDefault();
      const sectionIndex = sections.findIndex((section) => section.id === sectionId);
      const grabOffsetBeats = sectionIndex < 0 ? 0 : getBeatAtX(event.clientX) - starts[sectionIndex];
      gestureRef.current = {
        kind: "move-pending",
        pointerId: event.pointerId,
        sectionId,
        startX: event.clientX,
        startY: event.clientY,
        grabOffsetBeats,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    const laneType = target.closest<HTMLElement>("[data-lane-canvas]")?.dataset.laneType;
    if (!laneType) return;
    
    // ✅ SURGICAL FIX: Allow initial insert gesture to transition seamlessly into a timeline pan/swipe
    gestureRef.current = { 
      kind: "insert-pending", 
      pointerId: event.pointerId, 
      sectionType: laneType,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: viewportRef.current?.scrollLeft ?? 0,
      hasMoved: false
    };
    
    const insertionStartBeat = snapBeat(getBeatAtX(event.clientX), snapStep);
    if (insertHoldTimerRef.current) clearTimeout(insertHoldTimerRef.current);
    insertHoldTimerRef.current = setTimeout(() => {
      if (gestureRef.current?.kind !== "insert-pending") return;
      setInsertionLaneType(laneType);
      setInsertionIndex(getInsertionIndex(insertionStartBeat));
    }, 450);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (insertHoldTimerRef.current) clearTimeout(insertHoldTimerRef.current);

    if (gesture.kind === "callout-move") {
      const deltaX = event.clientX - gesture.startX;
      if (!gesture.hasMoved && Math.abs(deltaX) < 4) return;
      gesture.hasMoved = true;
      const deltaBeats = deltaX / Math.max(1, pixelsPerBeat);
      const nextBeat = snapSignedBeat(gesture.initialBeat + deltaBeats, snapStep, -preRollBeats);
      setCalloutDragPreview({ id: gesture.calloutId, startBeat: nextBeat });
      return;
    }

    if (gesture.kind === "callout-lane-pan") {
      const deltaX = event.clientX - gesture.startX;
      const deltaY = event.clientY - gesture.startY;
      if (Math.abs(deltaX) > 5 || Math.abs(deltaY) > 5) {
        gesture.hasMoved = true;
        if (viewportRef.current) {
          viewportRef.current.scrollLeft = gesture.startScrollLeft - deltaX;
        }
      }
      return;
    }

    if (gesture.kind === "move-pending") {
      if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < 5) return;
      gestureRef.current = { kind: "move", pointerId: gesture.pointerId, sectionId: gesture.sectionId, grabOffsetBeats: gesture.grabOffsetBeats };
      setDraggingSectionId(gesture.sectionId);
      setSelectedSectionId(gesture.sectionId);
      const movedSection = sections.find((section) => section.id === gesture.sectionId);
      if (movedSection) setSelectedLaneType(movedSection.type);
      const targetStart = snapBeat(getBeatAtX(event.clientX) - gesture.grabOffsetBeats, snapStep);
      const nextPreview = getMovePreview(gesture.sectionId, targetStart);
      setMovePreview(nextPreview);
      setInsertionIndex(nextPreview.insertionIndex);
    } else if (gesture.kind === "move") {
      const targetStart = snapBeat(getBeatAtX(event.clientX) - gesture.grabOffsetBeats, snapStep);
      const nextPreview = getMovePreview(gesture.sectionId, targetStart);
      setMovePreview(nextPreview);
      setInsertionIndex(nextPreview.insertionIndex);
    } else if (gesture.kind === "resize") {
      const lineDurs = lineDurationsBySectionId[gesture.sectionId] ?? [];
      const hasLines = lineDurs.length > 0;
      // When clip has lyrics lines, snap to integer beats with a floor of 1 beat per line
      const step = hasLines ? 1 : snapStep;
      const minDuration = hasLines
        ? Math.max(1, lineDurs.length) * (Math.max(0, repeatCountBySectionId[gesture.sectionId] ?? 0) + 1)
          + (paddingBeatsBySectionId[gesture.sectionId] ?? 0)
        : snapStep;
      const duration = Math.max(minDuration, snapBeat(getBeatAtX(event.clientX) - gesture.startBeat, step));
      setResizePreview({ id: gesture.sectionId, duration });
    } else if (gesture.kind === "partition-resize") {
      const { sectionId, partitionIndex, initialLineDurations, sectionStartBeat, totalSectionBeats } = gesture;
      const relativeBeat = getBeatAtX(event.clientX) - sectionStartBeat;
      const totalLineBeats = initialLineDurations.reduce((sum, d) => sum + d, 0);
      const fraction = totalSectionBeats > 0 ? Math.max(0, Math.min(1, relativeBeat / totalSectionBeats)) : 0;
      const targetLineBeat = fraction * totalLineBeats;

      const cumBeats = [0];
      for (let i = 0; i < initialLineDurations.length; i++) {
        cumBeats.push(cumBeats[i] + initialLineDurations[i]);
      }

      // Minimum 1-beat floor for both adjacent lines
      const minBeat = cumBeats[partitionIndex] + 1;
      const maxBeat = cumBeats[partitionIndex + 2] - 1;

      if (minBeat <= maxBeat) {
        const targetSnapped = Math.round(targetLineBeat);
        const clampedBeat = Math.max(minBeat, Math.min(maxBeat, targetSnapped));

        const newLineDurations = [...initialLineDurations];
        newLineDurations[partitionIndex] = clampedBeat - cumBeats[partitionIndex];
        newLineDurations[partitionIndex + 1] = cumBeats[partitionIndex + 2] - clampedBeat;

        setPartitionPreview({
          sectionId,
          lineDurations: newLineDurations,
          activeHandle: partitionIndex,
          handleBeat: clampedBeat,
        });
      }
    } else if (gesture.kind === "insert-pending") {
      // ✅ SURGICAL FIX: Intercept movement to pan/scroll the timeline canvas
      const deltaX = event.clientX - gesture.startX;
      const deltaY = event.clientY - gesture.startY;
      if (Math.abs(deltaX) > 5 || Math.abs(deltaY) > 5) {
        gesture.hasMoved = true;
        if (insertHoldTimerRef.current) clearTimeout(insertHoldTimerRef.current);
        if (viewportRef.current) {
          viewportRef.current.scrollLeft = gesture.startScrollLeft - deltaX;
        }
        setInsertionLaneType(null);
        setInsertionIndex(null);
      } else if (insertionLaneType) {
        const targetBeat = snapBeat(getBeatAtX(event.clientX), snapStep);
        setInsertionIndex(getInsertionIndex(targetBeat));
      }
    }
  };

  const finishGesture = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (insertHoldTimerRef.current) clearTimeout(insertHoldTimerRef.current);

    if (gesture.kind === "callout-move") {
      if (gesture.hasMoved && calloutDragPreview && calloutDragPreview.id === gesture.calloutId) {
        draggedJustFinishedRef.current = true;
        onChangeCallouts?.(
          callouts.map((item) =>
            item.id === gesture.calloutId ? { ...item, startBeat: calloutDragPreview.startBeat } : item
          )
        );
      }
      setCalloutDragPreview(null);
      gestureRef.current = null;
      return;
    }

    if (gesture.kind === "callout-lane-pan") {
      if (!gesture.hasMoved) {
        setSelectedSectionId(null);
        setSelectedCalloutId(null);
        setSelectedLaneType("Callouts");
        setCalloutPickerTargetBeat(gesture.clickBeat);
      }
      gestureRef.current = null;
      return;
    }

    if (gesture.kind === "move") {
      draggedJustFinishedRef.current = true;
      const targetStart = snapBeat(getBeatAtX(event.clientX) - gesture.grabOffsetBeats, snapStep);
      const dropPreview = getMovePreview(gesture.sectionId, targetStart);
      onReorder(gesture.sectionId, dropPreview.insertionIndex, dropPreview.gapBeforeBeats, dropPreview.consumedSpacerId);
    } else if (gesture.kind === "resize") {
      const duration = resizePreview?.id === gesture.sectionId
        ? resizePreview.duration
        : gesture.durationBeats;
      if (duration !== gesture.durationBeats) onResize(gesture.sectionId, duration);
    } else if (gesture.kind === "partition-resize") {
      draggedJustFinishedRef.current = true;
      if (partitionPreview && partitionPreview.sectionId === gesture.sectionId) {
        onUpdateLineDurations(gesture.sectionId, gesture.sectionType, partitionPreview.lineDurations);
      }
      setPartitionPreview(null);
    } else if (gesture.kind === "insert-pending" && insertionLaneType && !gesture.hasMoved) {
      // ✅ SURGICAL FIX: Only drop a new section if they haven't swiped/panned
      const targetBeat = snapBeat(getBeatAtX(event.clientX), snapStep);
      onAddSection(gesture.sectionType, getInsertionIndex(targetBeat));
    }

    gestureRef.current = null;
    setDraggingSectionId(null);
    setMovePreview(null);
    setInsertionLaneType(null);
    setInsertionIndex(null);
    setResizePreview(null);
    setPartitionPreview(null);
    setCalloutDragPreview(null);
  };

  const cancelGesture = (event: React.PointerEvent<HTMLDivElement>) => {
    if (gestureRef.current?.pointerId !== event.pointerId) return;
    if (insertHoldTimerRef.current) clearTimeout(insertHoldTimerRef.current);
    gestureRef.current = null;
    setDraggingSectionId(null);
    setMovePreview(null);
    setInsertionLaneType(null);
    setInsertionIndex(null);
    setResizePreview(null);
    setPartitionPreview(null);
    setCalloutDragPreview(null);
  };

  const playheadVisible = playheadBeat >= -preRollBeats && playheadBeat <= canvasBeats;
  const selectedSection = sections.find((section) => section.id === selectedSectionId);
  const draggingSectionType = sections.find((section) => section.id === draggingSectionId)?.type;
  const insertionGuideType = insertionLaneType ?? draggingSectionType;
  const insertionGuideBeat = insertionIndex === null
    ? null
    : draggingSectionId
      ? layout.starts[sections.findIndex((section) => section.id === draggingSectionId)]
      : sections
        .slice(0, insertionIndex)
        .reduce((total, section) => total + (layout.gaps[section.id] ?? 0) + Math.max(0.001, durationOverrides[section.id] ?? defaultDurationForType(section.type)), 0);
  const showClipLabels = pixelsPerBeat >= 8;
  const showPartitionDividers = pixelsPerBeat >= 3;
  const rulerBarStride = Math.max(1, Math.ceil(24 / (4 * pixelsPerBeat)));
  const fitTimelineToViewport = () => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const availableWidth = Math.max(1, viewport.clientWidth - laneColumnWidth - 8);
    const fitPixelsPerBeat = Math.max(
      MIN_PIXELS_PER_BEAT,
      Math.min(200, availableWidth / Math.max(1, preRollBeats + layout.totalBeats)),
    );
    pendingZoomAnchorRef.current = null;
    setFollowPlayhead(false);
    onClearMidiPixelsPerBeat();
    setZoom(Number((fitPixelsPerBeat / 18).toFixed(3)));
    viewport.scrollLeft = 0;
    if (rulerViewportRef.current) rulerViewportRef.current.scrollLeft = 0;
  };
  const abbreviateLane = (type: string) => type
    .split(/[\s-]+/)
    .map((word) => word.match(/[A-Za-z0-9]/)?.[0] ?? "")
    .join("")
    .toUpperCase()
    .slice(0, 3);
  const colorForSection = (type: string) => {
    const hash = Array.from(type).reduce((total, character) => total + character.charCodeAt(0), 0);
    return CLIP_COLORS[hash % CLIP_COLORS.length];
  };
  const timelineToolbar = (
    <div className="flex h-9 items-center justify-between gap-2 px-1">
      <div className="flex items-center gap-2">
        <button type="button" data-timeline-overlay onClick={() => { if (isSingleLaneView) setIsSingleLaneView(false); else onUndo(); }} disabled={!canUndo} aria-label="Undo timeline change" title="Undo timeline change" className="flex h-7 w-7 items-center justify-center rounded-md border border-outline-variant/30 bg-surface-container-high text-on-surface hover:bg-surface-bright disabled:cursor-not-allowed disabled:opacity-40">
          <span className="material-symbols-outlined !text-[18px]">undo</span>
        </button>
        {hasCutSection && (
          <button type="button" data-timeline-overlay onClick={() => { if (isSingleLaneView) setIsSingleLaneView(false); else onPaste(); }} aria-label="Paste cut section at end" title="Paste section at end" className="flex h-7 items-center gap-1 rounded-md border border-outline-variant/30 bg-surface-container-high px-2 text-[10px] font-bold text-on-surface hover:bg-surface-bright">
            <span className="material-symbols-outlined !text-[17px]">content_paste</span>
            Paste
          </button>
        )}
        <button
          type="button"
          data-timeline-overlay
          onClick={() => setFollowPlayhead((following) => !following)}
          aria-label={followPlayhead ? "Disable follow playhead" : "Follow playhead"}
          aria-pressed={followPlayhead}
          title={followPlayhead ? "Disable follow playhead" : "Follow playhead"}
          className={`flex h-7 w-7 items-center justify-center rounded-md border border-outline-variant/30 ${followPlayhead ? "bg-primary/20 text-primary" : "bg-surface-container-high text-on-surface"} hover:bg-surface-bright`}
        >
          <span className="material-symbols-outlined !text-[18px]">my_location</span>
        </button>
      </div>

      <div className="flex items-center gap-1">
      <button
        type="button"
        data-timeline-overlay
        onClick={() => setIsSingleLaneView((view) => !view)}
        aria-label={isSingleLaneView ? "Show separate section lanes" : "Show all sections in one lane"}
        aria-pressed={isSingleLaneView}
        title={isSingleLaneView ? "Show separate section lanes" : "Show all sections in one lane"}
        className={`flex h-7 w-7 items-center justify-center rounded-md border border-outline-variant/30 ${isSingleLaneView ? "bg-primary/20 text-primary" : "bg-surface-container-high text-on-surface"} hover:bg-surface-bright`}
      >
        <span className="material-symbols-outlined !text-[18px]">view_stream</span>
      </button>
      <div data-timeline-overlay className="flex items-center gap-1 rounded-lg border border-outline-variant/30 bg-surface-container-high p-0.5">
        <button type="button" onClick={() => setZoomKeepingPlayheadVisible((pixelsPerBeat / 18) * 0.9)} disabled={pixelsPerBeat <= MIN_PIXELS_PER_BEAT} aria-label="Zoom out" title="Zoom out" className="flex h-7 w-7 items-center justify-center rounded-md text-on-surface hover:bg-surface-bright disabled:opacity-40">
          <span className="material-symbols-outlined !text-[18px]">remove</span>
        </button>
        <span className="min-w-16 text-center font-mono text-[9px] font-bold text-on-surface-variant">{pixelsPerBeat < 10 ? pixelsPerBeat.toFixed(1) : Math.round(pixelsPerBeat)}px/beat</span>
        <button type="button" onClick={() => setZoomKeepingPlayheadVisible((pixelsPerBeat / 18) * 1.1)} disabled={pixelsPerBeat >= 200} aria-label="Zoom in" title="Zoom in" className="flex h-7 w-7 items-center justify-center rounded-md text-on-surface hover:bg-surface-bright disabled:opacity-40">
          <span className="material-symbols-outlined !text-[18px]">add</span>
        </button>
        <button type="button" onClick={fitTimelineToViewport} aria-label="Fit entire timeline" title="Fit entire timeline" className="flex h-7 w-7 items-center justify-center rounded-md text-on-surface hover:bg-surface-bright">
          <span className="material-symbols-outlined !text-[17px]">fit_screen</span>
        </button>
      </div>
      </div>
    </div>
  );
  const movingSectionIndex = draggingSectionId
    ? sections.findIndex((section) => section.id === draggingSectionId)
    : -1;
  const movingSectionStartBeat = movingSectionIndex >= 0 ? layout.starts[movingSectionIndex] : null;
  const movingSectionBar = movingSectionStartBeat === null ? null : Math.floor(movingSectionStartBeat / quarterBeatsPerBar) + 1;
  const beatWithinBar = movingSectionStartBeat === null ? null : movingSectionStartBeat % quarterBeatsPerBar;
  const meterBeatUnit = 1;
  const beatNumber = beatWithinBar === null ? null : Math.floor(beatWithinBar / meterBeatUnit) + 1;
  const beatSubdivision = beatWithinBar === null ? 0 : (beatWithinBar % meterBeatUnit) / meterBeatUnit;
  const subdivisionNumerator = Math.round(beatSubdivision * 8);
  const subdivisionGcd = (left: number, right: number): number => right ? subdivisionGcd(right, left % right) : left;
  const subdivisionDivisor = subdivisionNumerator > 0 ? subdivisionGcd(subdivisionNumerator, 8) : 1;
  const beatSubdivisionLabel = subdivisionNumerator > 0
    ? `+ ${subdivisionNumerator / subdivisionDivisor}/${8 / subdivisionDivisor}`
    : "";
  const movingTime = movingSectionStartBeat === null
    ? null
    : Math.max(0, downbeatOffsetMs / 1000 + movingSectionStartBeat * 60 / Math.max(1, tempo));
  const movingTimeLabel = movingTime === null
    ? null
    : `${Math.floor(movingTime / 60).toString().padStart(2, "0")}:${(movingTime % 60).toFixed(2).padStart(5, "0")}`;
  const movingLaneIndex = movingSectionIndex >= 0
    ? laneTypes.indexOf(sections[movingSectionIndex].type)
    : -1;
  const meterBeatWidth = pixelsPerBeat;
  const meterBeatGridWidth = Math.min(1, Math.max(0.5, meterBeatWidth * 0.12));
  const barGridWidth = Math.min(1.5, Math.max(0.75, quarterBeatsPerBar * pixelsPerBeat * 0.025));
  const selectedSectionIndex = selectedSection ? sections.indexOf(selectedSection) : -1;
  const selectedSectionDuration = selectedSection ? durations[selectedSectionIndex] : null;
  const handleSequencePointerDown = (event: React.PointerEvent<HTMLButtonElement>, section: TimelineSection, sourceIndex: number) => {
    if (isSingleLaneView) {
      setIsSingleLaneView(false);
      return;
    }
    sequenceDragJustFinishedRef.current = false;
    sequencePointerRef.current = {
      pointerId: event.pointerId,
      sectionId: section.id,
      sourceIndex,
      startX: event.clientX,
      startY: event.clientY,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    if (sequenceHoldTimerRef.current) clearTimeout(sequenceHoldTimerRef.current);
    sequenceHoldTimerRef.current = setTimeout(() => {
      const pointer = sequencePointerRef.current;
      if (!pointer || pointer.pointerId !== event.pointerId) return;
      sequenceDragRef.current = { pointerId: event.pointerId, sectionId: section.id, sourceIndex };
      setSequenceDraggingId(section.id);
      setSequenceDropIndex(sourceIndex);
    }, 350);
  };
  const handleSequencePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const pointer = sequencePointerRef.current;
    if (!pointer || pointer.pointerId !== event.pointerId) return;
    const drag = sequenceDragRef.current;
    if (!drag) {
      if (Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) > 8) {
        if (sequenceHoldTimerRef.current) clearTimeout(sequenceHoldTimerRef.current);
        sequencePointerRef.current = null;
      }
      return;
    }
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-sequence-index]");
    if (!target) return;
    const targetIndex = Number(target.dataset.sequenceIndex);
    const bounds = target.getBoundingClientRect();
    setSequenceDropIndex(targetIndex + (event.clientY > bounds.top + bounds.height / 2 ? 1 : 0));
  };
  const finishSequencePointer = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (sequenceHoldTimerRef.current) clearTimeout(sequenceHoldTimerRef.current);
    const drag = sequenceDragRef.current;
    const pointer = sequencePointerRef.current;
    if (drag && pointer?.pointerId === event.pointerId) {
      const rawInsertionIndex = sequenceDropIndex ?? drag.sourceIndex;
      const insertionIndex = rawInsertionIndex > drag.sourceIndex ? rawInsertionIndex - 1 : rawInsertionIndex;
      if (insertionIndex !== drag.sourceIndex) {
        onReorder(drag.sectionId, insertionIndex, 0);
        sequenceDragJustFinishedRef.current = true;
      }
    }
    sequencePointerRef.current = null;
    sequenceDragRef.current = null;
    setSequenceDraggingId(null);
    setSequenceDropIndex(null);
  };
  const cancelSequencePointer = () => {
    if (sequenceHoldTimerRef.current) clearTimeout(sequenceHoldTimerRef.current);
    sequencePointerRef.current = null;
    sequenceDragRef.current = null;
    setSequenceDraggingId(null);
    setSequenceDropIndex(null);
  };
  const openAddSectionPicker = () => {
    if (isSingleLaneView) {
      setIsSingleLaneView(false);
      return;
    }
    const anchorIndex = getInsertionAnchorIndex();
    const sourceIndex = getDuplicateSourceIndex();
    const destinationSectionId = anchorIndex >= 0 ? sections[anchorIndex].id : undefined;
    const sourceSectionId = sourceIndex >= 0 ? sections[sourceIndex].id : undefined;
    onOpenAddSectionModal(anchorIndex >= 0 ? anchorIndex : undefined, sourceSectionId, destinationSectionId);
  };

  return (
    <section
      className="relative min-h-[calc(100vh-13rem)] w-full min-w-0 max-w-full animate-in fade-in"
      onClick={(event) => {
        if ((event.target as HTMLElement).closest("[data-timeline-overlay]")) return;
        if (isSingleLaneView) {
          setIsSingleLaneView(false);
          return;
        }
        if ((event.target as HTMLElement).closest("[data-callout-id], [data-callout-lane]")) return;
        const laneType = (event.target as HTMLElement).closest<HTMLElement>("[data-lane-type]")?.dataset.laneType;
        if (laneType) {
          setSelectedLaneType(laneType);
          setSelectedSectionId(null);
          setSelectedCalloutId(null);
        } else if (!(event.target as HTMLElement).closest("[data-section-id]")) {
          setSelectedSectionId(null);
          setSelectedCalloutId(null);
          setSelectedLaneType(null);
        }
      }}
    >
      <div className="sticky top-0 z-40 relative -mx-1 space-y-2 border-b border-outline-variant/30 bg-surface/95 px-1 pt-1 shadow-sm backdrop-blur">
        {timelineToolbar}
        <button
          type="button"
          data-timeline-overlay
          onClick={() => setIsLyricPreviewHidden((hidden) => !hidden)}
          aria-label={isLyricPreviewHidden ? "Show lyrics" : "Hide lyrics"}
          title={isLyricPreviewHidden ? "Show lyrics" : "Hide lyrics"}
          className="absolute left-1/2 top-1 z-50 flex h-7 w-10 -translate-x-1/2 items-center justify-center rounded-full border border-outline-variant/30 bg-surface-container-high text-on-surface shadow hover:bg-surface-bright"
        >
          <span className="material-symbols-outlined !text-[20px]">{isLyricPreviewHidden ? "keyboard_arrow_down" : "keyboard_arrow_up"}</span>
        </button>
        {!isLyricPreviewHidden && (
        <div data-timeline-overlay className="flex min-h-14 items-center gap-3 rounded-xl border border-outline-variant/30 border-l-4 border-l-primary bg-surface-container-low px-4 py-2 shadow-sm" aria-live="polite">
        {selectedCalloutId && (() => {
          const activeCallout = callouts.find((item) => item.id === selectedCalloutId);
          if (!activeCallout) return null;
          const catalogItem = getCalloutCatalogItem(activeCallout.cueId);
          const { barNumber: barNum, beatInBar } = formatTimelineBarBeat(activeCallout.startBeat, quarterBeatsPerBar);
          return (
            <>
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex items-center gap-2 text-[9px] font-black uppercase tracking-widest text-amber-400">
                  <span className="font-mono">
                    {activeCallout.startBeat < 0 ? "Preroll · " : ""}Bar {barNum} · Beat {beatInBar}
                  </span>
                  <span>·</span>
                  <span>{catalogItem.category === "count-in" ? "Count-in Sequence" : "Director Callout"}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-black text-on-surface">{activeCallout.label}</span>
                  {catalogItem.category === "count-in" && (
                    <span className="rounded bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                      {catalogItem.id === "short_count_in" ? "3, 2, 1" : "4 - 3 - 4 3 2 1"}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  title="Preview callout audio"
                  onClick={() => onPreviewCallout?.(activeCallout.cueId)}
                  className="flex h-8 items-center gap-1 rounded-full bg-amber-500/20 px-2.5 text-[11px] font-black text-amber-300 hover:bg-amber-500/30 cursor-pointer"
                >
                  <span className="material-symbols-outlined !text-[16px]">volume_up</span>
                  Preview
                </button>
                <button
                  type="button"
                  title="Nudge 1 beat earlier"
                  onClick={() => onChangeCallouts?.(callouts.map((c) => c.id === activeCallout.id ? { ...c, startBeat: Math.max(-preRollBeats, c.startBeat - 1) } : c))}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high cursor-pointer"
                >
                  <span className="material-symbols-outlined !text-[18px]">chevron_left</span>
                </button>
                <button
                  type="button"
                  title="Nudge 1 beat later"
                  onClick={() => onChangeCallouts?.(callouts.map((c) => c.id === activeCallout.id ? { ...c, startBeat: c.startBeat + 1 } : c))}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high cursor-pointer"
                >
                  <span className="material-symbols-outlined !text-[18px]">chevron_right</span>
                </button>
                <button
                  type="button"
                  title="Remove callout"
                  onClick={() => {
                    onChangeCallouts?.(callouts.filter((c) => c.id !== activeCallout.id));
                    setSelectedCalloutId(null);
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-error hover:bg-error/10 cursor-pointer"
                >
                  <span className="material-symbols-outlined !text-[18px]">delete</span>
                </button>
              </div>
            </>
          );
        })()}
        {!selectedCalloutId && (selectedSection ? (
          <>
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex items-center gap-2 truncate text-[9px] font-black uppercase tracking-widest text-primary">
                <span className="shrink-0 font-mono">{formatMeasureBeat(selectedSectionDuration ?? 0)}</span>
                <span className="truncate">{selectedSection.label}</span>
              </div>
              <div className="flex min-h-7 items-end gap-3 overflow-hidden">
                {lyricPreview?.sectionId === selectedSection.id ? (
                  <button type="button" onClick={() => onNavigateToContentSection(selectedSection.id)} className="group flex items-end gap-2 rounded-lg border border-primary/30 bg-primary/10 px-2 py-1 text-left transition-colors hover:border-primary hover:bg-primary/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" aria-label={`Click to open ${selectedSection.label} in Content`}>
                    {Array.from(lyricPreview.rawText.matchAll(/(?:\[([^\]]+)\])?([^\[]*)/g))
                      .filter((match) => match[1] || match[2])
                      .map((match, index) => (
                        <span key={`${index}-${match[1] ?? ""}`} className="flex shrink-0 flex-col justify-end">
                          <span className="min-h-3 text-[10px] font-bold leading-none text-sky-400">{match[1] ?? ""}</span>
                          <span className="whitespace-pre text-sm font-semibold leading-tight text-on-surface">{match[2] || " "}</span>
                        </span>
                      ))}
                    <span className="flex shrink-0 items-center gap-1 self-center text-[9px] font-bold text-primary">
                      <span className="material-symbols-outlined !text-[13px]">open_in_new</span>
                    </span>
                  </button>
                ) : (
                  <span className="text-xs text-on-surface-variant">
                    {selectedSection.content.trim() ? "Seek to this section to preview its current lyric line." : "No lyrics in this section."}
                  </span>
                )}
              </div>
            </div>
            <div className="shrink-0 items-center gap-1">
              <button type="button" aria-label={`Cut ${selectedSection.label}`} title="Cut section" onClick={() => { if (isSingleLaneView) setIsSingleLaneView(false); else onCut(selectedSection.id); }} className="flex h-8 w-8 items-center justify-center rounded-full text-primary hover:bg-primary/10">
                <span className="material-symbols-outlined !text-[18px]">content_cut</span>
              </button>
              <button type="button" aria-label={`Remove ${selectedSection.label}`} title="Remove section" onClick={() => { if (isSingleLaneView) setIsSingleLaneView(false); else onRemove(selectedSection.id); }} className="flex h-8 w-8 items-center justify-center rounded-full text-error hover:bg-error/10">
                <span className="material-symbols-outlined !text-[18px]">close</span>
              </button>
            </div>
          </>
        ) : lyricPreview ? (
          <>
            <div className="min-w-0 flex-1">
              <div className="mb-1 truncate text-[9px] font-black uppercase tracking-widest text-primary">
                {lyricPreview.sectionLabel} · Line {lyricPreview.lineIndex + 1}/{lyricPreview.lineCount}
              </div>
              <button type="button" onClick={() => onNavigateToContentSection(lyricPreview.sectionId)} className="group flex min-h-7 items-end gap-2 overflow-hidden rounded-lg px-2 py-1 text-left transition-colors hover:border-primary hover:bg-primary/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" aria-label={`Click to open ${lyricPreview.sectionLabel} in Content`}>
                {Array.from(lyricPreview.rawText.matchAll(/(?:\[([^\]]+)\])?([^\[]*)/g))
                  .filter((match) => match[1] || match[2])
                  .map((match, index) => (
                    <span key={`${index}-${match[1] ?? ""}`} className="flex shrink-0 flex-col justify-end">
                      <span className="min-h-3 text-[10px] font-bold leading-none text-sky-400">{match[1] ?? ""}</span>
                      <span className="whitespace-pre text-sm font-semibold leading-tight text-on-surface">{match[2] || " "}</span>
                    </span>
                  ))}
                <span className="flex shrink-0 items-center gap-1 self-center text-[9px] font-bold text-primary">
                  <span className="material-symbols-outlined !text-[13px]">open_in_new</span>
                </span>
              </button>
              </div>
          </>
        ) : (
          <span className="text-xs font-medium text-on-surface-variant">No lyric at the current playback position.</span>
        ))}
        </div>
        )}

        {/* ✅ DOCKED TIMELINE BAR RULER: Pinned to the sticky top section */}
        <div className="flex items-center overflow-hidden rounded-xl border border-outline-variant/30 bg-surface-container-low shadow-sm">
          {/* Section Column Header matching aside width */}
          <button
            type="button"
            onClick={() => setLaneNamesCollapsed((collapsed) => !collapsed)}
            title={laneNamesCollapsed ? "Expand section names" : "Collapse section names"}
            style={{ width: `${laneColumnWidth}px` }}
            className="flex h-8 shrink-0 select-none items-center justify-center border-r border-outline-variant/30 bg-surface-container text-[9px] font-black uppercase tracking-widest text-on-surface-variant hover:bg-surface-container-high transition-[width] duration-200 cursor-pointer"
          >
            {laneNamesCollapsed ? "»" : "SECTIONS"}
          </button>

          {/* Horizontally synced ruler viewport with touch-swipe navigation */}
          <div
            ref={rulerViewportRef}
            onPointerDown={handleRulerPointerDown}
            onPointerMove={handleRulerPointerMove}
            onPointerUp={handleRulerPointerUp}
            onPointerCancel={handleRulerPointerCancel}
            style={{ touchAction: "none" }}
            className="relative h-8 flex-1 overflow-hidden select-none cursor-ew-resize"
            aria-label="Timeline bar ruler"
          >
            <div
              className="relative h-full"
              style={{ width: `${canvasWidth}px` }}
            >
              {preRollBars > 0 && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-0 border-r-2 border-amber-400/70 bg-amber-500/10"
                  style={{ width: `${preRollBeats * pixelsPerBeat}px` }}
                >
                  {rawPreRollBeats > 0 && rawPreRollBeats < preRollBeats && (
                    <span
                      title="YouTube / Track 0:00 start"
                      className="absolute bottom-0.5 border-l border-dashed border-sky-400/80 pl-1 font-mono text-[8px] font-bold text-sky-300"
                      style={{ left: `${(preRollBeats - rawPreRollBeats) * pixelsPerBeat}px` }}
                    >
                      0:00
                    </span>
                  )}
                </div>
              )}
              {Array.from({ length: preRollBars }, (_, idx) => {
                const barNum = idx - preRollBars;
                const leftPx = idx * quarterBeatsPerBar * pixelsPerBeat;
                return (
                  <div
                    key={`preroll-bar-${barNum}`}
                    className="absolute inset-y-0"
                    style={{ left: `${leftPx}px`, width: `${quarterBeatsPerBar * pixelsPerBeat}px` }}
                  >
                    <span className="absolute inset-y-0 left-0 border-l border-amber-400/50 pl-1.5 pt-1 text-[9px] font-mono font-bold text-amber-300">
                      {barNum}
                    </span>
                    {pixelsPerBeat >= 24 && Array.from({ length: 4 }, (_, beatIndex) => (
                      <span
                        key={beatIndex}
                        aria-hidden="true"
                        className="absolute bottom-0 top-0 border-l border-amber-400/20"
                        style={{ left: `${beatIndex * meterBeatWidth}px` }}
                      >
                        {meterBeatWidth >= 24 && (
                          <span className="absolute bottom-0.5 left-1 text-[8px] font-mono font-medium text-amber-300/60">{beatIndex + 1}</span>
                        )}
                      </span>
                    ))}
                  </div>
                );
              })}
              {Array.from({ length: Math.ceil(canvasBeats / (quarterBeatsPerBar * rulerBarStride)) + 1 }, (_, index) => (
                <div key={index} className="absolute inset-y-0" style={{ left: `${(preRollBeats + index * quarterBeatsPerBar * rulerBarStride) * pixelsPerBeat}px`, width: `${quarterBeatsPerBar * rulerBarStride * pixelsPerBeat}px` }}>
                  <span className={`absolute inset-y-0 left-0 border-l pl-1.5 pt-1 text-[9px] font-mono font-bold ${index === 0 && preRollBars > 0 ? "border-amber-400 text-amber-200" : "border-outline-variant/60 text-on-surface-variant"}`}>
                    {index * rulerBarStride + 1}
                  </span>
                  {pixelsPerBeat >= 24 && Array.from({ length: 4 }, (_, beatIndex) => (
                    <span
                      key={beatIndex}
                      aria-hidden="true"
                      className="absolute bottom-0 top-0 border-l border-outline-variant/30"
                      style={{ left: `${beatIndex * meterBeatWidth}px` }}
                    >
                      {meterBeatWidth >= 24 && (
                        <span className="absolute bottom-0.5 left-1 text-[8px] font-mono font-medium text-on-surface-variant/70">{beatIndex + 1}</span>
                      )}
                    </span>
                  ))}
                </div>
              ))}
              {playheadVisible && (
                <div
                  className="pointer-events-none absolute bottom-0 top-0 z-20 w-0.75 bg-error"
                  style={{ left: `${(playheadBeat + preRollBeats) * pixelsPerBeat}px` }}
                >
                  <div className="absolute -bottom-1 -left-1 h-2.5 w-2.5 rotate-45 bg-error shadow-sm" />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      <div
        ref={viewportRef}
        className="relative h-[calc(100vh-14rem)] min-h-[360px] w-full min-w-0 max-w-full overflow-auto rounded-2xl border border-outline-variant/30 bg-surface-container-lowest shadow-inner touch-pan-x touch-pan-y [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]"
        onScroll={(e) => {
          if (rulerViewportRef.current) {
            rulerViewportRef.current.scrollLeft = e.currentTarget.scrollLeft;
          }
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishGesture}
        onPointerCancel={cancelGesture}
      >
        <div className="flex min-h-full w-max min-w-full">
          <aside
            className="sticky left-0 z-30 self-stretch shrink-0 border-r border-outline-variant/30 bg-surface-container-low shadow-[4px_0_10px_rgba(0,0,0,0.12)] transition-[width] duration-200"
            style={{ width: `${laneColumnWidth}px` }}
          >
            {/* Clicking any section in the column toggles expand/collapse */}
            {displayLaneTypes.map((type) => (
              <button
                key={type}
                type="button"
                data-lane-type={type}
                onClick={(event) => {
                  event.stopPropagation();
                  if (isSingleLaneView) {
                    setIsSingleLaneView(false);
                    return;
                  }
                  setLaneNamesCollapsed((collapsed) => !collapsed);
                  setSelectedLaneType(type);
                  setSelectedSectionId(null);
                }}
                title={laneNamesCollapsed ? `Click to expand (${type})` : `Click to collapse (${type})`}
                className={`flex h-10 w-full items-center border-b border-outline-variant/20 text-xs font-black uppercase tracking-wide text-on-surface transition-[padding,background-color] duration-200 cursor-pointer ${laneNamesCollapsed ? "justify-center px-1" : "px-3"} ${selectedLaneType === type ? "bg-primary/20 text-primary ring-1 ring-inset ring-primary/50" : "hover:bg-surface-container-high"}`}
              >
                {laneNamesCollapsed ? abbreviateLane(type) : <span className="truncate">{type}</span>}
              </button>
            ))}
            {displayLaneTypes.length === 0 && (
              <div className="flex h-16 items-center justify-center px-2 text-center text-[10px] font-semibold text-on-surface-variant">
                {laneNamesCollapsed ? "+" : "Add a section to start"}
              </div>
            )}
            <div
              className={`flex h-11 w-full items-center justify-between border-t-2 border-amber-500/40 bg-amber-500/10 text-xs font-black uppercase tracking-wide text-amber-300 ${laneNamesCollapsed ? "justify-center px-1" : "px-3"}`}
            >
              {laneNamesCollapsed ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCalloutPickerTargetBeat(snapSignedBeat(playheadBeat, snapStep, -preRollBeats));
                  }}
                  title="Add Guide Callout at playhead"
                  className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-amber-500/20 cursor-pointer"
                >
                  <span className="material-symbols-outlined !text-[16px]">campaign</span>
                </button>
              ) : (
                <>
                  <span className="flex items-center gap-1.5 truncate">
                    <span className="material-symbols-outlined !text-[15px] text-amber-400">campaign</span>
                    <span>Guides</span>
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setCalloutPickerTargetBeat(snapSignedBeat(playheadBeat, snapStep, -preRollBeats));
                    }}
                    title="Add Guide Callout at playhead"
                    className="flex h-6 w-6 items-center justify-center rounded-md border border-amber-400/40 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30 cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[15px]">add</span>
                  </button>
                </>
              )}
            </div>
          </aside>
          <div ref={canvasRef} className="relative shrink-0" style={{ width: `${canvasWidth}px` }}>
            {displayLaneTypes.map((type, laneIndex) => (
              <div
                key={type}
                data-lane-type={isSingleLaneView ? undefined : type}
                data-lane-canvas
                className={`relative border-b border-outline-variant/30 transition-colors ${isSingleLaneView ? "h-16" : "h-10"} ${laneIndex % 2 === 1 ? "bg-[#252529]" : "bg-[#111113]"} ${!isSingleLaneView && selectedLaneType === type ? "!bg-primary/15 ring-2 ring-inset ring-primary/70" : ""}`}
                style={{
                  touchAction: "pan-x pan-y",
                  backgroundColor: laneIndex % 2 === 1 ? "#252529" : "#111113",
                  backgroundImage: pixelsPerBeat < 2 ? "none" : [
                    `repeating-linear-gradient(to right, transparent 0, transparent ${Math.max(0, meterBeatWidth - meterBeatGridWidth)}px, rgba(220,220,230,0.32) ${Math.max(0, meterBeatWidth - meterBeatGridWidth)}px, rgba(220,220,230,0.32) ${meterBeatWidth}px)`,
                    `repeating-linear-gradient(to right, transparent 0, transparent ${Math.max(0, quarterBeatsPerBar * pixelsPerBeat - barGridWidth)}px, rgba(255,255,255,0.68) ${Math.max(0, quarterBeatsPerBar * pixelsPerBeat - barGridWidth)}px, rgba(255,255,255,0.68) ${quarterBeatsPerBar * pixelsPerBeat}px)`,
                  ].join(", "),
                }}
              >
                {preRollBars > 0 && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 flex items-center justify-end border-r-2 border-amber-400/50 bg-zinc-950/60 pr-2"
                    style={{ width: `${preRollBeats * pixelsPerBeat}px` }}
                  >
                    <span className="text-[8px] font-black uppercase tracking-widest text-zinc-500">PREROLL</span>
                  </div>
                )}
                {sections.map((section, index) => {
                  if (!isSingleLaneView && section.type !== type) return null;
                  if (movePreview?.consumedSpacerId === section.id) return null;
                  const isSelected = selectedSectionId === section.id;
                  const isDragging = draggingSectionId === section.id;
                  const clipColor = colorForSection(section.type);
                  const gapBefore = movePreview?.sectionId === section.id ? 0 : layout.gaps[section.id] ?? 0;
                  const clipLabel = section.type.startsWith("Spacer")
                    ? `Spacer · ${durations[index]} beats`
                    : section.label;
                  return (
                    <div key={section.id}>
                      {gapBefore > 0 && (
                        <div
                          className={`absolute ${isSingleLaneView ? "top-1 h-14" : "top-1 h-8"} border-y border-dashed border-primary/60 ${movePreview?.sectionId === section.id ? "bg-primary/20" : "bg-primary/10"}`}
                          title={`${gapBefore} beat spacer`}
                          style={{ left: `${(layout.starts[index] - gapBefore + preRollBeats) * pixelsPerBeat}px`, width: `${gapBefore * pixelsPerBeat}px` }}
                        />
                      )}
                      <div
                        id={`timeline-clip-${section.id}`}
                        data-section-id={section.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (isSingleLaneView) {
                            setIsSingleLaneView(false);
                            return;
                          }
                          if (draggedJustFinishedRef.current) {
                            draggedJustFinishedRef.current = false;
                            return;
                          }
                          setSelectedSectionId(section.id);
                          setSelectedLaneType(section.type);
                        }}
                        title={`${clipLabel} · ${formatMeasureBeat(durations[index])}`}
                        className={`absolute ${isSingleLaneView ? "top-1 h-14" : "top-1 h-8"} flex select-none items-center rounded-md border px-2 shadow-sm ${isDragging ? "z-20 opacity-85 shadow-xl" : "transition-[left,width,background-color] duration-200 ease-out"} ${clipColor} ${isSelected ? "ring-2 ring-white ring-offset-1 ring-offset-primary" : "hover:brightness-110"} cursor-pointer`}
                        style={{
                          left: `${(layout.starts[index] + preRollBeats) * pixelsPerBeat + 2}px`,
                          width: `${Math.max(20, durations[index] * pixelsPerBeat - 4)}px`,
                          touchAction: "none",
                          transition: isDragging ? "none" : undefined,
                        }}
                      >
                        {isSelected && !section.type.startsWith("Spacer") && (
                          <button
                            type="button"
                            data-move-section={section.id}
                            aria-label={`Drag to move ${section.label}`}
                            title="Drag to move"
                            onClick={(event) => event.stopPropagation()}
                            className="absolute -left-1 top-0 z-20 flex h-full w-4 cursor-grab touch-none items-center justify-center rounded-l-md bg-black/30 text-white/80 hover:bg-black/50 active:cursor-grabbing"
                          >
                            <span className="material-symbols-outlined !text-[13px]">drag_indicator</span>
                          </button>
                        )}
                        {showClipLabels && (
                          <span className="min-w-0 truncate text-[10px] font-black">{clipLabel}</span>
                        )}
                        {(() => {
                          // Helper to waterfall resize preview to line dividers
                          const getWaterfalledLineDurations = (baseLineDurs: number[], targetDuration: number) => {
                            if (baseLineDurs.length === 0) return baseLineDurs;
                            const durs = [...baseLineDurs];
                            const currentTotal = durs.reduce((a, b) => a + b, 0);
                            const target = Math.max(durs.length, Math.round(targetDuration));
                            const delta = target - currentTotal;
                            if (delta > 0) {
                              durs[durs.length - 1] += delta;
                            } else if (delta < 0) {
                              let deficit = -delta;
                              for (let i = durs.length - 1; i >= 0 && deficit > 0; i--) {
                                const canReduce = Math.max(0, durs[i] - 1);
                                const reduction = Math.min(canReduce, deficit);
                                durs[i] -= reduction;
                                deficit -= reduction;
                              }
                            }
                            return durs;
                          };

                          const repeatCount = Math.max(0, repeatCountBySectionId[section.id] ?? 0);
                          const headPadding = Math.max(0, headPaddingBeatsBySectionId[section.id] ?? 0);
                          const activeLineDurations = (partitionPreview && partitionPreview.sectionId === section.id)
                            ? partitionPreview.lineDurations
                            : (resizePreview && resizePreview.id === section.id)
                            ? getWaterfalledLineDurations(
                              lineDurationsBySectionId[section.id] ?? [],
                              (resizePreview.duration - (paddingBeatsBySectionId[section.id] ?? 0)) / (repeatCount + 1),
                            )
                            : (lineDurationsBySectionId[section.id] ?? []);
                          const activeTotal = headPadding + activeLineDurations.reduce((total, d) => total + d, 0);

                          if (activeTotal <= 0) return null;

                          return (
                            <>
                              {headPadding > 0 && (
                                <div
                                  aria-label="Head padding is not editable"
                                  className="pointer-events-none absolute inset-y-0 z-10 border-r border-white/30 bg-black/20"
                                  style={{
                                    left: "0%",
                                    width: `${(headPadding / durations[index]) * 100}%`,
                                    backgroundImage: "repeating-linear-gradient(135deg, transparent 0, transparent 5px, rgba(255,255,255,0.12) 5px, rgba(255,255,255,0.12) 7px)",
                                  }}
                                />
                              )}
                              {/* Background visible divider lines */}
                              {showPartitionDividers && <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-md">
                                {(() => {
                                  let cursor = headPadding;
                                  return activeLineDurations.slice(0, -1).map((ld, lIdx) => {
                                    cursor += ld;
                                    return (
                                      <span
                                        key={`${section.id}-part-${lIdx}`}
                                        className="absolute bottom-0 top-0 border-l border-white/70 shadow-[0_0_2px_rgba(0,0,0,0.8)]"
                                        style={{ left: `${(cursor / durations[index]) * 100}%` }}
                                      />
                                    );
                                  });
                                })()}
                              </div>}
                              {repeatCount > 0 && activeTotal < durations[index] && (
                                <div
                                  aria-label={`${repeatCount} repeated passes are not independently editable`}
                                  className="pointer-events-none absolute inset-y-0 z-10 flex items-center justify-center overflow-hidden border-l border-white/30 bg-black/20 text-[8px] font-black text-white/70"
                                  style={{
                                    left: `${(activeTotal / durations[index]) * 100}%`,
                                    width: `${((durations[index] - activeTotal) / durations[index]) * 100}%`,
                                    backgroundImage: "repeating-linear-gradient(135deg, transparent 0, transparent 5px, rgba(255,255,255,0.12) 5px, rgba(255,255,255,0.12) 7px)",
                                  }}
                                >
                                  {repeatCount > 0 && durations[index] - activeTotal > 8 && showClipLabels ? `REPEATS ×${repeatCount}` : null}
                                </div>
                              )}

                              {/* Interactive Draggable Handles when clip is selected */}
                              {showPartitionDividers && isSelected && !section.type.startsWith("Spacer") && (() => {
                                let cursor = headPadding;
                                return activeLineDurations.slice(0, -1).map((ld, lIdx) => {
                                  cursor += ld;
                                  const leftPercent = (cursor / durations[index]) * 100;
                                  return (
                                    <div
                                      key={`${section.id}-handle-${lIdx}`}
                                      data-partition-handle={lIdx}
                                      data-partition-section={section.id}
                                      onClick={(e) => e.stopPropagation()}
                                      title={`Drag to adjust split between Line ${lIdx + 1} and Line ${lIdx + 2}`}
                                      className="absolute top-0 bottom-0 z-30 flex w-4 -ml-2 cursor-col-resize items-center justify-center group/part-handle"
                                      style={{ left: `${leftPercent}%` }}
                                    >
                                      <div className="h-5 w-1 rounded-full bg-white shadow-md group-hover/part-handle:scale-125 group-hover/part-handle:bg-amber-300 transition-all" />
                                    </div>
                                  );
                                });
                              })()}

                              {/* Real-time Musical Tooltip Badge during Handle Drag */}
                              {partitionPreview && partitionPreview.sectionId === section.id && (
                                <div
                                  data-timeline-overlay
                                  className="pointer-events-none absolute -top-8 z-40 -translate-x-1/2 whitespace-nowrap rounded-md border border-amber-400 bg-surface-container-highest px-2 py-0.5 text-[10px] font-mono font-bold text-on-surface shadow-2xl backdrop-blur"
                                  style={{ left: `${((headPadding + partitionPreview.handleBeat) / durations[index]) * 100}%` }}
                                >
                                  L{partitionPreview.activeHandle + 1}: {partitionPreview.lineDurations[partitionPreview.activeHandle]}b (M{Math.floor(partitionPreview.lineDurations[partitionPreview.activeHandle] / 4)}, B{partitionPreview.lineDurations[partitionPreview.activeHandle] % 4})
                                  {" · "}
                                  L{partitionPreview.activeHandle + 2}: {partitionPreview.lineDurations[partitionPreview.activeHandle + 1]}b (M{Math.floor(partitionPreview.lineDurations[partitionPreview.activeHandle + 1] / 4)}, B{partitionPreview.lineDurations[partitionPreview.activeHandle + 1] % 4})
                                </div>
                              )}
                            </>
                          );
                        })()}
                        {isSelected && (
                          <div
                            data-resize-section={section.id}
                            className="absolute -right-1 top-0 z-20 flex h-full w-4 cursor-col-resize items-center justify-center"
                            aria-label={`Resize ${section.label}`}
                          >
                            <span className="h-5 w-1 rounded-full bg-primary" />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                {type === "Spacer" && movePreview && movePreview.gapBeforeBeats > 0 && (
                  <div
                    aria-label={`Spacer preview, ${movePreview.gapBeforeBeats} beats`}
                    className="pointer-events-none absolute top-1 flex h-8 items-center justify-center rounded border border-dashed border-sky-300 bg-sky-400/20 text-[9px] font-black text-sky-100 shadow-inner"
                    style={{
                      left: `${(layout.starts[sections.findIndex((section) => section.id === movePreview.sectionId)] - movePreview.gapBeforeBeats + preRollBeats) * pixelsPerBeat}px`,
                      width: `${movePreview.gapBeforeBeats * pixelsPerBeat}px`,
                    }}
                  >
                    {movePreview.gapBeforeBeats >= snapStep ? `${movePreview.gapBeforeBeats} beat${movePreview.gapBeforeBeats === 1 ? "" : "s"}` : ""}
                  </div>
                )}
                {insertionGuideType === type && insertionIndex !== null && (
                  <div
                    className="pointer-events-none absolute bottom-0 top-0 z-10 w-0.5 bg-primary shadow-[0_0_8px_rgba(59,130,246,0.8)] transition-[left] duration-150 ease-out"
                    style={{
                      left: `${((insertionGuideBeat ?? totalBeats) + preRollBeats) * pixelsPerBeat}px`,
                    }}
                  />
                )}
              </div>
            ))}
            {/* Persistent Bottom Callouts Lane */}
            <div
              data-callout-lane
              className="relative h-11 border-t-2 border-b border-amber-500/40 bg-[#1b1710]"
              style={{
                touchAction: "pan-x pan-y",
                backgroundImage: pixelsPerBeat < 2 ? "none" : [
                  `repeating-linear-gradient(to right, transparent 0, transparent ${Math.max(0, meterBeatWidth - meterBeatGridWidth)}px, rgba(245,158,11,0.18) ${Math.max(0, meterBeatWidth - meterBeatGridWidth)}px, rgba(245,158,11,0.18) ${meterBeatWidth}px)`,
                  `repeating-linear-gradient(to right, transparent 0, transparent ${Math.max(0, quarterBeatsPerBar * pixelsPerBeat - barGridWidth)}px, rgba(251,191,36,0.45) ${Math.max(0, quarterBeatsPerBar * pixelsPerBeat - barGridWidth)}px, rgba(251,191,36,0.45) ${quarterBeatsPerBar * pixelsPerBeat}px)`,
                ].join(", "),
              }}
            >
              {callouts.length === 0 && (
                <div className="pointer-events-none sticky left-4 inline-flex h-full items-center gap-1.5 text-[10px] font-bold tracking-wide text-amber-300/45">
                  <span className="material-symbols-outlined !text-[14px]">touch_app</span>
                  <span>Click anywhere on the Guides lane to place a callout or count-in</span>
                </div>
              )}
              {preRollBars > 0 && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-0 border-r-2 border-amber-400/70 bg-amber-500/10"
                  style={{ width: `${preRollBeats * pixelsPerBeat}px` }}
                >
                  <span className="absolute right-2 top-0.5 text-[8px] font-black uppercase tracking-widest text-amber-400/60">
                    PREROLL
                  </span>
                </div>
              )}
              {callouts.map((callout) => {
                const isDraggingThis = calloutDragPreview?.id === callout.id;
                const displayBeat = isDraggingThis ? calloutDragPreview.startBeat : callout.startBeat;
                const { barNumber: clipBar, beatInBar: clipBeat } = formatTimelineBarBeat(displayBeat, quarterBeatsPerBar);
                const isSelected = selectedCalloutId === callout.id;
                const catalogItem = getCalloutCatalogItem(callout.cueId);
                const isCountIn = catalogItem.category === "count-in";
                const clipWidth = Math.max(26, catalogItem.durationBeats * pixelsPerBeat - 3);
                return (
                  <div
                    key={callout.id}
                    data-callout-id={callout.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (draggedJustFinishedRef.current) {
                        draggedJustFinishedRef.current = false;
                        return;
                      }
                      setSelectedCalloutId(callout.id);
                      setSelectedSectionId(null);
                      setSelectedLaneType("Callouts");
                    }}
                    title={`${callout.label} · ${displayBeat < 0 ? "Preroll " : ""}Bar ${clipBar} Beat ${clipBeat} (drag to move)`}
                    className={`absolute top-1.5 h-8 flex select-none items-center gap-1 rounded-md border px-2 shadow-sm cursor-grab active:cursor-grabbing ${
                      isCountIn
                        ? "border-sky-400/70 bg-sky-500/25 text-sky-100"
                        : "border-amber-400/70 bg-amber-500/25 text-amber-100"
                    } ${isSelected ? "z-20 ring-2 ring-white ring-offset-1 ring-offset-amber-500" : "hover:brightness-115"}`}
                    style={{
                      left: `${(displayBeat + preRollBeats) * pixelsPerBeat + 1}px`,
                      width: `${clipWidth}px`,
                      touchAction: "none",
                    }}
                  >
                    <span className="material-symbols-outlined !text-[13px] shrink-0 opacity-80">
                      {isCountIn ? "timer" : "campaign"}
                    </span>
                    <span className="truncate text-[10px] font-black">{callout.label}</span>
                    {isCountIn && pixelsPerBeat >= 14 && (
                      <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-md">
                        {catalogItem.steps.map((step) => (
                          <span
                            key={step.beatOffset}
                            className="absolute bottom-0.5 font-mono text-[8px] font-black text-sky-200/90"
                            style={{ left: `${(step.beatOffset / catalogItem.durationBeats) * 100 + 3}%` }}
                          >
                            {step.badge}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div
              data-timeline-overlay
              className="sticky z-40 flex h-16 items-center justify-center"
              style={{
                left: `${laneColumnWidth}px`,
                width: `${Math.max(0, viewportWidth - laneColumnWidth)}px`,
              }}
            >
              <button
                type="button"
                ref={addSectionButtonRef}
                onClick={openAddSectionPicker}
                aria-label="Add section relative to the selected section or lane"
                title="Add section relative to selection"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-primary text-on-primary shadow-xl ring-4 ring-surface-container-lowest/80 transition-transform hover:scale-105 active:scale-95"
              >
                <span className="material-symbols-outlined !text-[25px]">add</span>
              </button>
            </div>
            <div aria-hidden="true" className="h-14" />
            {movingSectionStartBeat !== null && movingLaneIndex >= 0 && (
              <div
                data-timeline-overlay
                className="pointer-events-none absolute z-30 -translate-y-full whitespace-nowrap rounded-md border border-primary/60 bg-surface-container-highest px-2 py-1 text-[10px] font-black text-on-surface shadow-lg"
                style={{
                  left: `${(movingSectionStartBeat + preRollBeats) * pixelsPerBeat + 2}px`,
                  top: `${movingLaneIndex * 40 - 3}px`,
                }}
              >
                {movingTimeLabel} · Bar {movingSectionBar} · Beat {beatNumber} {beatSubdivisionLabel}
              </div>
            )}
            {playheadVisible && (
              <div
                className="pointer-events-none absolute bottom-0 top-0 z-10 w-0.75 bg-error"
                style={{ left: `${(playheadBeat + preRollBeats) * pixelsPerBeat}px` }}
                aria-label="Audio playhead"
              />
            )}
          </div>
        </div>
      </div>

      {portalTarget && createPortal(
        <>
          {calloutPickerTargetBeat !== null && (
            <div
              data-timeline-overlay
              className="fixed inset-0 z-[250005] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
              onClick={() => setCalloutPickerTargetBeat(null)}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Insert Callout"
                onClick={(e) => e.stopPropagation()}
                className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-outline-variant/30 bg-surface-container shadow-2xl"
              >
                <div className="flex items-center justify-between border-b border-outline-variant/30 bg-surface-container-low px-5 py-4">
                  <div>
                    <h3 className="text-base font-black text-on-surface">Add Timeline Callout</h3>
                    {(() => {
                      const { barNumber, beatInBar } = formatTimelineBarBeat(calloutPickerTargetBeat, quarterBeatsPerBar);
                      return (
                        <p className="text-[11px] font-bold text-amber-400 font-mono">
                          Position: {calloutPickerTargetBeat < 0 ? "Preroll · " : ""}Bar {barNumber} · Beat {beatInBar}
                        </p>
                      );
                    })()}
                  </div>
                  <button
                    type="button"
                    onClick={() => setCalloutPickerTargetBeat(null)}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-container-high text-on-surface-variant hover:bg-surface-bright cursor-pointer"
                  >
                    <span className="material-symbols-outlined !text-[18px]">close</span>
                  </button>
                </div>

                <div className="space-y-4 overflow-y-auto p-4 custom-scrollbar">
                  <div className="space-y-2">
                    <div className="text-[10px] font-black uppercase tracking-widest text-sky-400">Count-In Sequences (Beat-Synced)</div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {CALLOUT_CATALOG.filter((item) => item.category === "count-in").map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 p-2.5"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              const newCallout: TimelineCallout = {
                                id: `callout-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                                cueId: item.id,
                                label: item.label,
                                startBeat: calloutPickerTargetBeat,
                              };
                              onChangeCallouts?.([...callouts, newCallout].sort((a, b) => a.startBeat - b.startBeat));
                              setSelectedCalloutId(newCallout.id);
                              setCalloutPickerTargetBeat(null);
                            }}
                            className="min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <div className="text-xs font-black text-on-surface">{item.label}</div>
                            <div className="font-mono text-[10px] font-bold text-sky-300">
                              {item.id === "short_count_in" ? "3, 2, 1 (3 beats)" : "4 - 3 - 4 3 2 1 (8 beats)"}
                            </div>
                          </button>
                          <button
                            type="button"
                            title={`Preview ${item.label}`}
                            onClick={() => onPreviewCallout?.(item.id)}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/20 text-sky-200 hover:bg-sky-500/30 cursor-pointer"
                          >
                            <span className="material-symbols-outlined !text-[17px]">volume_up</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-[10px] font-black uppercase tracking-widest text-amber-400">Director Callouts</div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {CALLOUT_CATALOG.filter((item) => item.category === "director").map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-1 rounded-xl border border-outline-variant/30 bg-surface-container-lowest p-2 hover:border-amber-400/50 hover:bg-amber-500/10 transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              const newCallout: TimelineCallout = {
                                id: `callout-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                                cueId: item.id,
                                label: item.label,
                                startBeat: calloutPickerTargetBeat,
                              };
                              onChangeCallouts?.([...callouts, newCallout].sort((a, b) => a.startBeat - b.startBeat));
                              setSelectedCalloutId(newCallout.id);
                              setCalloutPickerTargetBeat(null);
                            }}
                            className="min-w-0 flex-1 truncate text-left text-xs font-black text-on-surface cursor-pointer"
                          >
                            {item.label}
                          </button>
                          <button
                            type="button"
                            title={`Preview ${item.label}`}
                            onClick={() => onPreviewCallout?.(item.id)}
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-amber-400 hover:bg-amber-500/20 cursor-pointer"
                          >
                            <span className="material-symbols-outlined !text-[15px]">volume_up</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
          {midiControlFeedback && (
            <div
              data-timeline-overlay
              role="status"
              aria-live="polite"
              className="fixed bottom-20 left-1/2 z-[250002] flex -translate-x-1/2 items-center gap-3 rounded-xl border border-primary/40 bg-surface-container-highest/95 px-4 py-2.5 text-xs text-on-surface shadow-2xl backdrop-blur"
            >
              <span className="font-semibold text-on-surface-variant">{midiControlFeedback.label}</span>
              <span className="font-mono text-sm font-black text-primary">{midiControlFeedback.value}</span>
            </div>
          )}
          <div data-timeline-overlay className="fixed right-3 top-1/2 z-[250001] flex -translate-y-1/2 flex-col gap-2">
            <button
              type="button"
              onClick={onOpenMidiMappings}
              aria-label="MIDI mappings"
              title="MIDI mappings"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-outline-variant/40 bg-surface-container-highest/95 text-on-surface shadow-lg backdrop-blur hover:bg-surface-bright"
            >
              <span className="material-symbols-outlined !text-[21px]">piano</span>
            </button>
            <button
              type="button"
              onClick={() => setIsSequenceOpen(true)}
              aria-label="Show timeline sequence"
              title="Timeline sequence"
              className={`flex h-10 w-10 items-center justify-center rounded-full border border-outline-variant/40 bg-surface-container-highest/95 text-on-surface shadow-lg backdrop-blur hover:bg-surface-bright ${isSequenceOpen ? "ring-2 ring-primary" : ""}`}
            >
              <span className="material-symbols-outlined !text-[21px]">view_agenda</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOffsetDraft((downbeatOffsetMs / 1000).toFixed(2));
                setIsSettingsOpen(true);
              }}
              aria-label="Timeline settings"
              title="Timeline settings"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-outline-variant/40 bg-surface-container-highest/95 text-on-surface shadow-lg backdrop-blur hover:bg-surface-bright"
            >
              <span className="material-symbols-outlined !text-[21px]">tune</span>
            </button>
          </div>

          {isSequenceOpen && (
            <div data-timeline-overlay role="dialog" aria-modal="true" aria-labelledby="timeline-sequence-title" className="fixed inset-0 z-[250000] flex items-end justify-center bg-black/60 backdrop-blur-sm md:items-center md:p-4" onMouseDown={(event) => {
              if (event.target === event.currentTarget) setIsSequenceOpen(false);
            }}>
              <aside className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-outline-variant/30 bg-surface-container shadow-2xl animate-in slide-in-from-bottom-full duration-300 md:rounded-3xl md:animate-in md:zoom-in-95">
                <div className="flex items-center justify-between border-b border-outline-variant/30 p-5">
                  <div>
                    <h3 id="timeline-sequence-title" className="text-base font-black text-on-surface">Timeline sequence</h3>
                    <p className="mt-1 text-[10px] font-semibold text-on-surface-variant">Hold and drag to rearrange · {sections.length} sections</p>
                  </div>
                  <button type="button" onClick={() => setIsSequenceOpen(false)} aria-label="Close timeline sequence" className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-container-high text-on-surface-variant hover:bg-surface-bright">
                    <span className="material-symbols-outlined !text-[18px]">close</span>
                  </button>
                </div>
                <div className="flex-1 space-y-1 overflow-y-auto p-3">
                  {sections.length === 0 ? (
                    <p className="px-2 py-4 text-center text-xs font-semibold text-on-surface-variant">Add a section to see the sequence.</p>
                  ) : sections.map((section, index) => (
                    <button
                      key={section.id}
                      type="button"
                      data-section-id={section.id}
                      data-sequence-index={index}
                      onPointerDown={(event) => handleSequencePointerDown(event, section, index)}
                      onPointerMove={handleSequencePointerMove}
                      onPointerUp={finishSequencePointer}
                      onPointerCancel={cancelSequencePointer}
                      onClick={() => {
                        if (sequenceDragJustFinishedRef.current) {
                          sequenceDragJustFinishedRef.current = false;
                          return;
                        }
                        setSelectedSectionId(section.id);
                        setSelectedLaneType(section.type);
                        document.getElementById(`timeline-clip-${section.id}`)?.scrollIntoView({
                          behavior: "smooth",
                          block: "nearest",
                          inline: "center",
                        });
                        setIsSequenceOpen(false);
                      }}
                      onKeyDown={(event) => {
                        if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
                        event.preventDefault();
                        const nextIndex = index + (event.key === "ArrowUp" ? -1 : 1);
                        if (isSingleLaneView) {
                          setIsSingleLaneView(false);
                          return;
                        }
                        if (nextIndex >= 0 && nextIndex < sections.length) onReorder(section.id, nextIndex, 0);
                      }}
                      aria-label={`${section.label}, ${formatMeasureBeat(durations[index])}. Hold and drag to reorder. Use Alt+Arrow keys to move.`}
                      className={`flex w-full items-center gap-3 rounded-xl border px-3 py-3 text-left touch-pan-y transition-colors ${sequenceDraggingId === section.id ? "border-primary bg-primary/15 opacity-70" : selectedSectionId === section.id ? "border-primary/50 bg-primary/10" : "border-transparent bg-surface-container-lowest hover:bg-surface-container-high"} ${sequenceDropIndex === index ? "ring-1 ring-inset ring-primary" : ""}`}
                    >
                      <span className="w-7 shrink-0 text-right font-mono text-[10px] font-bold text-on-surface-variant">{String(index + 1).padStart(2, "0")}</span>
                      <span className={`h-3 w-3 shrink-0 rounded-sm ${colorForSection(section.type).split(" ").find((className) => className.startsWith("bg-")) ?? "bg-primary"}`} />
                      <span className="min-w-0 flex-1 truncate text-xs font-black text-on-surface">{section.label}</span>
                      <span className="shrink-0 font-mono text-[10px] text-on-surface-variant">{formatMeasureBeat(durations[index])}</span>
                    </button>
                  ))}
                </div>
              </aside>
            </div>
          )}

          {isSettingsOpen && (
            <div
              data-timeline-overlay
              className="fixed inset-0 z-[250000] flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm md:items-center md:p-4"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) {
                  stopOffsetHold();
                  setIsEditingOffset(false);
                  commitOffsetDraft();
                  setIsSettingsOpen(false);
                }
              }}
            >
              <div role="dialog" aria-modal="true" aria-labelledby="timeline-settings-title" className="w-full max-w-sm space-y-5 rounded-t-3xl border border-outline-variant/40 bg-surface-container-lowest p-5 shadow-2xl animate-in slide-in-from-bottom-full duration-300 md:rounded-2xl md:animate-in md:zoom-in-95">
                <div className="flex items-center justify-between">
                  <h3 id="timeline-settings-title" className="text-sm font-black text-on-surface">Timeline settings</h3>
                  <button type="button" onClick={() => {
                    stopOffsetHold();
                    setIsEditingOffset(false);
                    commitOffsetDraft();
                    setIsSettingsOpen(false);
                  }} aria-label="Close timeline settings" className="flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high">
                    <span className="material-symbols-outlined !text-[19px]">close</span>
                  </button>
                </div>
                <label className="flex items-center justify-between gap-4 text-xs font-bold text-on-surface">
                  Time signature
                  <span className="flex items-center gap-1">
                    <select aria-label="Time signature numerator" value={meterNumerator} onChange={(event) => onMeterChange(Number(event.target.value), meterDenominator)} className="rounded-lg border border-outline-variant/40 bg-surface-container-low px-2 py-2">
                      {[2, 3, 4, 5, 6, 7, 9, 12].map((value) => <option key={value} value={value}>{value}</option>)}
                    </select>
                    <span>/</span>
                    <select aria-label="Time signature denominator" value={meterDenominator} onChange={(event) => onMeterChange(meterNumerator, Number(event.target.value))} className="rounded-lg border border-outline-variant/40 bg-surface-container-low px-2 py-2">
                      {[2, 4, 8, 16].map((value) => <option key={value} value={value}>{value}</option>)}
                    </select>
                  </span>
                </label>
                <label className="flex items-center justify-between gap-4 text-xs font-bold text-on-surface">
                  Snap subdivision
                  <select aria-label="Timeline snap" value={snap} onChange={(event) => onSnapChange(event.target.value as TimelineSnap)} className="rounded-lg border border-outline-variant/40 bg-surface-container-low px-2 py-2">
                    <option value="eighth">1/8 note</option>
                    <option value="sixteenth">1/16 note</option>
                    <option value="thirtysecond">1/32 note</option>
                  </select>
                </label>
                <div className="flex flex-col gap-2 text-xs font-bold text-on-surface">
                  <div className="flex items-center justify-between">
                    <label htmlFor="downbeat-offset-input">Downbeat offset (seconds)</label>
                    <span className="font-mono text-[10px] font-semibold text-on-surface-variant">
                      {offsetHoldStage
                        ? `${offsetHoldStage.direction > 0 ? "+" : "-"}${offsetHoldStage.stepMs}ms`
                        : `${latestOffsetMsRef.current} ms`}
                    </span>
                  </div>
                  <div className="flex items-stretch overflow-hidden rounded-xl border border-outline-variant/40 bg-surface-container-low focus-within:border-primary focus-within:ring-1 focus-within:ring-primary">
                    <button
                      type="button"
                      aria-label="Decrease downbeat offset"
                      title="Tap: -10ms · Hold 1.5s: -100ms · Hold 2s: -1000ms"
                      onPointerDown={(event) => {
                        event.preventDefault();
                        event.currentTarget.setPointerCapture(event.pointerId);
                        startOffsetHold(-1);
                      }}
                      onPointerUp={stopOffsetHold}
                      onPointerCancel={stopOffsetHold}
                      onLostPointerCapture={stopOffsetHold}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          stepOffsetMs(-10);
                        }
                      }}
                      className="flex w-11 shrink-0 select-none items-center justify-center border-r border-outline-variant/30 bg-surface-container text-base font-black text-on-surface hover:bg-surface-container-high active:bg-primary/20 active:text-primary touch-none cursor-pointer"
                    >
                      −
                    </button>
                    <input
                      id="downbeat-offset-input"
                      aria-label="Downbeat offset in seconds"
                      type="number"
                      step="0.01"
                      value={offsetDraft}
                      onFocus={() => setIsEditingOffset(true)}
                      onChange={(event) => {
                        setIsEditingOffset(true);
                        setOffsetDraft(event.target.value);
                      }}
                      onBlur={() => {
                        setIsEditingOffset(false);
                        commitOffsetDraft();
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          setIsEditingOffset(false);
                          commitOffsetDraft();
                        }
                      }}
                      className="min-w-0 flex-1 bg-transparent px-3 py-2 text-center font-mono text-sm font-bold text-on-surface outline-none"
                    />
                    <button
                      type="button"
                      aria-label="Increase downbeat offset"
                      title="Tap: +10ms · Hold 1.5s: +100ms · Hold 2s: +1000ms"
                      onPointerDown={(event) => {
                        event.preventDefault();
                        event.currentTarget.setPointerCapture(event.pointerId);
                        startOffsetHold(1);
                      }}
                      onPointerUp={stopOffsetHold}
                      onPointerCancel={stopOffsetHold}
                      onLostPointerCapture={stopOffsetHold}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          stepOffsetMs(10);
                        }
                      }}
                      className="flex w-11 shrink-0 select-none items-center justify-center border-l border-outline-variant/30 bg-surface-container text-base font-black text-on-surface hover:bg-surface-container-high active:bg-primary/20 active:text-primary touch-none cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => {
                    setIsEditingOffset(false);
                    const committedMs = commitOffsetDraft();
                    onPlayFromDownbeat(committedMs);
                  }} className="flex items-center justify-center gap-1 rounded-xl border border-outline-variant/40 bg-surface-container-low px-3 py-2.5 text-xs font-bold text-on-surface hover:bg-surface-container-high">
                    <span className="material-symbols-outlined !text-[16px]">play_arrow</span>
                    Play from offset
                  </button>
                  <button type="button" onClick={() => {
                    const capturedOffset = onCaptureDownbeat();
                    if (capturedOffset !== null) {
                      setIsEditingOffset(false);
                      latestOffsetMsRef.current = capturedOffset;
                      setOffsetDraft((capturedOffset / 1000).toFixed(2));
                    }
                  }} className="flex items-center justify-center gap-1 rounded-xl border border-outline-variant/40 bg-surface-container-low px-3 py-2.5 text-xs font-bold text-on-surface hover:bg-surface-container-high">
                    <span className="material-symbols-outlined !text-[16px]">pin_drop</span>
                    Capture current time
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={onSeekToZero} className="flex items-center justify-center gap-1 rounded-xl border border-outline-variant/40 bg-surface-container-low px-3 py-2.5 text-xs font-bold text-on-surface hover:bg-surface-container-high">
                    <span className="material-symbols-outlined !text-[16px]">skip_previous</span>
                    Seek to 0
                  </button>
                  <button
                    type="button"
                    onClick={onToggleMetronome}
                    aria-pressed={!isMetronomeMuted}
                    className={`flex items-center justify-center gap-1 rounded-xl border px-3 py-2.5 text-xs font-bold ${isMetronomeMuted ? "border-error/30 bg-error/10 text-error hover:bg-error/20" : "border-emerald-500/30 bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20"}`}
                  >
                    <span className="material-symbols-outlined !text-[16px]">{isMetronomeMuted ? "volume_off" : "volume_up"}</span>
                    {isMetronomeMuted ? "Metronome off" : "Metronome on"}
                  </button>
                </div>
                <button type="button" onClick={() => {
                  stopOffsetHold();
                  setIsEditingOffset(false);
                  commitOffsetDraft();
                  setIsSettingsOpen(false);
                }} className="w-full rounded-xl bg-primary px-4 py-2.5 text-xs font-black text-on-primary hover:bg-primary/90">
                  Done
                </button>
              </div>
            </div>
          )}
        </>,
        portalTarget
      )}
    </section>
  );
}
