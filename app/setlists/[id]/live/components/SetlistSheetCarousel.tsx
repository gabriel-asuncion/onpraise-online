"use client";

import React, { useEffect, useRef, useState } from "react";
import { CompiledSectionToken, SetlistTrackItem } from "../types/setlist";
import { StandardSheetView } from "./StandardSheetView";

export interface SetlistCarouselTrackAst {
  trackId: string;
  trackIndex?: number;
  title?: string;
  displayKey: string;
  ast: CompiledSectionToken[];
}

interface SetlistSheetCarouselProps {
  setlistAst: SetlistCarouselTrackAst[];
  tracksList: SetlistTrackItem[];
  memoizedSongAstTree: CompiledSectionToken[];
  isPlayingFlow: boolean;
  playingTrackIndex: number;
  currentTrackIndex: number;
  currentSectionIndex: number;
  queuedTrackIndex: number | null;
  queuedSectionIndex: number | null;
  activeLineIndex: number;
  activeDisplayKey: string;
  showChords: boolean;
  lyricsFontSize: number;
  onChangeLyricsFontSize?: (size: number) => void;
  lineSpacing: number;
  chordFormat: "Key" | "Numbers";
  getSectionDurationString: (sectionName: string, sectionIdx?: number) => string;
  handleSectionInteractiveSelection: (idx: number, trackIdx?: number) => void;
  handleUserSelectTrackBadge: (trackIdx: number) => void;
  trackScrollRefs: React.MutableRefObject<Array<React.MutableRefObject<HTMLDivElement | null>>>;
  trackSectionRefs: React.MutableRefObject<Array<React.MutableRefObject<{ [key: string]: HTMLDivElement | null }>>>;
  isAutoScrollingRef: React.MutableRefObject<boolean>;
  setShowSyncBack: (val: boolean) => void;
}

export function SetlistSheetCarousel({
  setlistAst,
  tracksList,
  memoizedSongAstTree,
  isPlayingFlow,
  playingTrackIndex,
  currentTrackIndex,
  currentSectionIndex,
  queuedTrackIndex,
  queuedSectionIndex,
  activeLineIndex,
  activeDisplayKey,
  showChords,
  lyricsFontSize,
  onChangeLyricsFontSize,
  lineSpacing,
  chordFormat,
  getSectionDurationString,
  handleSectionInteractiveSelection,
  handleUserSelectTrackBadge,
  trackScrollRefs,
  trackSectionRefs,
  isAutoScrollingRef,
  setShowSyncBack,
}: SetlistSheetCarouselProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [browsedIndex, setBrowsedIndex] = useState<number>(currentTrackIndex);
  const [dragOffsetPx, setDragOffsetPx] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const gestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    startTime: number;
    axis: "undecided" | "horizontal" | "vertical";
    swiped: boolean;
  } | null>(null);
  const suppressClickRef = useRef<boolean>(false);
  const wheelLockUntilRef = useRef<number>(0);
  const wheelAccumRef = useRef<number>(0);

  const trackCount = setlistAst.length;
  const clampedBrowsedIndex = trackCount > 0 ? Math.max(0, Math.min(trackCount - 1, browsedIndex)) : 0;

  // Keep viewport locked to the active song whenever currentTrackIndex changes externally
  useEffect(() => {
    setBrowsedIndex(currentTrackIndex);
    setDragOffsetPx(0);
    setIsDragging(false);
    gestureRef.current = null;
  }, [currentTrackIndex]);

  const goToSlide = (nextIdx: number) => {
    if (trackCount === 0) return;
    const clamped = Math.max(0, Math.min(trackCount - 1, nextIdx));
    setBrowsedIndex(clamped);
    setDragOffsetPx(0);
    setIsDragging(false);
  };

  // Keyboard Left/Right navigation when not typing in an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowRight") {
        setBrowsedIndex((prev) => Math.min(Math.max(0, trackCount - 1), prev + 1));
      } else if (e.key === "ArrowLeft") {
        setBrowsedIndex((prev) => Math.max(0, prev - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [trackCount]);

  const handlePointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (trackCount <= 1) return;
    suppressClickRef.current = false;
    gestureRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      startTime: performance.now(),
      axis: "undecided",
      swiped: false,
    };
  };

  const handlePointerMoveCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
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
      g.axis = "horizontal";
      g.swiped = true;
      suppressClickRef.current = true;
      setIsDragging(true);
    }

    if (g.axis !== "horizontal") return;

    const atStartEdge = clampedBrowsedIndex === 0 && dx > 0;
    const atEndEdge = clampedBrowsedIndex === trackCount - 1 && dx < 0;
    const dampedDx = atStartEdge || atEndEdge ? dx * 0.32 : dx;
    setDragOffsetPx(dampedDx);
  };

  const finishPointerGesture = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gestureRef.current = null;

    if (g.axis !== "horizontal") {
      setIsDragging(false);
      setDragOffsetPx(0);
      return;
    }

    const dx = g.lastX - g.startX;
    const elapsedMs = Math.max(16, performance.now() - g.startTime);
    const velocityPxPerMs = dx / elapsedMs;
    const width = viewportRef.current?.clientWidth || window.innerWidth || 1;
    const thresholdPx = width * 0.2;

    let targetIndex = clampedBrowsedIndex;
    if (dx < -thresholdPx || velocityPxPerMs < -0.35) {
      targetIndex = Math.min(trackCount - 1, clampedBrowsedIndex + 1);
    } else if (dx > thresholdPx || velocityPxPerMs > 0.35) {
      targetIndex = Math.max(0, clampedBrowsedIndex - 1);
    }

    goToSlide(targetIndex);
  };

  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    suppressClickRef.current = false;
  };

  // Support two-finger horizontal trackpad swipes cleanly without overshooting
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (trackCount <= 1) return;
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.35 || Math.abs(e.deltaX) < 12) {
      wheelAccumRef.current = 0;
      return;
    }
    const now = performance.now();
    if (now < wheelLockUntilRef.current) return;

    wheelAccumRef.current += e.deltaX;
    if (Math.abs(wheelAccumRef.current) >= 65) {
      const dir = wheelAccumRef.current > 0 ? 1 : -1;
      wheelAccumRef.current = 0;
      wheelLockUntilRef.current = now + 380;
      goToSlide(clampedBrowsedIndex + dir);
    }
  };

  const isPreviewingOtherSong = clampedBrowsedIndex !== currentTrackIndex;
  const activeTrackTitle = tracksList[currentTrackIndex]?.songs?.title || `Song ${currentTrackIndex + 1}`;

  return (
    <div
      ref={viewportRef}
      onPointerDownCapture={handlePointerDownCapture}
      onPointerMoveCapture={handlePointerMoveCapture}
      onPointerUpCapture={finishPointerGesture}
      onPointerCancelCapture={finishPointerGesture}
      onClickCapture={handleClickCapture}
      onWheel={handleWheel}
      className="flex-1 w-full h-full relative overflow-hidden bg-surface select-none touch-pan-y"
    >
      <div
        className="flex flex-row w-full h-full will-change-transform"
        style={{
          transform: `translate3d(calc(${-clampedBrowsedIndex * 100}% + ${dragOffsetPx}px), 0, 0)`,
          transition: isDragging ? "none" : "transform 300ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      >
        {setlistAst.map((trackAst, idx) => {
          const isActive = idx === currentTrackIndex;
          const localScrollRef = trackScrollRefs.current[idx];
          const localSectionRefs = trackSectionRefs.current[idx];

          return (
            <div
              key={trackAst.trackId}
              aria-hidden={idx !== clampedBrowsedIndex}
              className="w-full min-w-full max-w-full h-full shrink-0 relative flex flex-col overflow-hidden"
            >
              <StandardSheetView
                memoizedSongAstTree={isActive ? memoizedSongAstTree : trackAst.ast}
                isPlayingFlow={isActive ? isPlayingFlow : false}
                isInteractive={isActive}
                playingTrackIndex={playingTrackIndex}
                currentTrackIndex={idx}
                currentSectionIndex={isActive ? currentSectionIndex : 0}
                queuedTrackIndex={queuedTrackIndex}
                queuedSectionIndex={queuedSectionIndex}
                getSectionDurationString={getSectionDurationString}
                handleSectionInteractiveSelection={handleSectionInteractiveSelection}
                activeLineIndex={isActive ? activeLineIndex : 0}
                showChords={showChords}
                lyricsFontSize={lyricsFontSize}
                onChangeLyricsFontSize={onChangeLyricsFontSize}
                lineSpacing={lineSpacing}
                chordFormat={chordFormat}
                activeDisplayKey={isActive ? activeDisplayKey : trackAst.displayKey}
                upcomingTrackItem={tracksList[idx + 1] || null}
                handleUserSelectTrackBadge={handleUserSelectTrackBadge}
                isAutoScrollingRef={isActive ? isAutoScrollingRef : { current: false }}
                setShowSyncBack={isActive ? setShowSyncBack : () => {}}
                sectionRefs={localSectionRefs}
                scrollContainerRef={localScrollRef}
              />
            </div>
          );
        })}
      </div>

      {/* Floating indicator when previewing another song in the setlist */}
      {isPreviewingOtherSong && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 bg-surface-container-highest/95 backdrop-blur-md border border-outline-variant/40 px-3.5 py-1.5 rounded-full shadow-lg">
          <span className="text-[11px] font-bold text-on-surface-variant whitespace-nowrap">
            Previewing {clampedBrowsedIndex + 1} / {trackCount}
          </span>
          <button
            type="button"
            onClick={() => goToSlide(currentTrackIndex)}
            className="text-[11px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full bg-primary text-on-primary hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
          >
            Back to {activeTrackTitle}
          </button>
        </div>
      )}
    </div>
  );
}