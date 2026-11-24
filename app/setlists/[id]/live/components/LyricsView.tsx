"use client";

import React, { useEffect, useMemo, useRef } from "react";
import { CompiledSectionToken } from "../types/setlist";

interface LyricsViewProps {
  songAst: CompiledSectionToken[];
  sectionTimings?: Record<string, any> | null;
  currentSectionIndex: number;
  activeLineIndex: number;
  activeRepeatIndex?: number;
  onSelectLine?: (
    sectionIndex: number,
    lineIndex: number,
    repeatIndex?: number,
  ) => void;
}

interface FlatLyricLine {
  key: string;
  sectionIndex: number;
  repeatIndex: number;
  lineIndex: number;
  text: string;
}

export function LyricsView({
  songAst,
  sectionTimings,
  currentSectionIndex,
  activeLineIndex,
  activeRepeatIndex = 0,
  onSelectLine,
}: LyricsViewProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const targetLineRef = useRef<HTMLParagraphElement>(null);
  const previousSongAstRef = useRef<CompiledSectionToken[] | null>(null);

  const flatLines = useMemo<FlatLyricLine[]>(() => {
    const items: FlatLyricLine[] = [];
    songAst.forEach((section, sIdx) => {
      const normalizedSection = section.section_name.trim().toLowerCase();
      if (
        section.lines.length === 0 ||
        normalizedSection.startsWith("spacer") ||
        normalizedSection.startsWith("instrumental")
      ) {
        return;
      }

      const rawRepeats = Number(
        sectionTimings?.[section.section_name]?.repeats ?? 0,
      );
      const totalPasses =
        Number.isFinite(rawRepeats) && rawRepeats > 0
          ? Math.floor(rawRepeats) + 1
          : 1;

      const cleanedSectionLines: Array<{ lineIndex: number; text: string }> = [];
      section.lines.forEach((line, lIdx) => {
        const cleanText = line.words
          .map((w) => w.word)
          .join(" ")
          .replace(/\[[^\]]*\]|\{[^}]*\}/g, "")
          .replace(/\s+/g, " ")
          .trim();

        if (!cleanText || /^instrumentals?$/i.test(cleanText)) return;
        cleanedSectionLines.push({ lineIndex: lIdx, text: cleanText });
      });

      if (cleanedSectionLines.length === 0) return;

      for (let pass = 0; pass < totalPasses; pass++) {
        cleanedSectionLines.forEach(({ lineIndex, text }) => {
          items.push({
            key: `${section.id || sIdx}-r${pass}-${lineIndex}`,
            sectionIndex: sIdx,
            repeatIndex: pass,
            lineIndex,
            text,
          });
        });
      }
    });
    return items;
  }, [songAst, sectionTimings]);

  const { activeFlatIndex, scrollTargetFlatIndex } = useMemo(() => {
    if (flatLines.length === 0) {
      return { activeFlatIndex: -1, scrollTargetFlatIndex: -1 };
    }

    if (activeLineIndex < 0) {
      return {
        activeFlatIndex: -1,
        scrollTargetFlatIndex: flatLines.length - 1,
      };
    }

    const exactIdx = flatLines.findIndex(
      (item) =>
        item.sectionIndex === currentSectionIndex &&
        item.repeatIndex === activeRepeatIndex &&
        item.lineIndex === activeLineIndex,
    );
    if (exactIdx !== -1) {
      return { activeFlatIndex: exactIdx, scrollTargetFlatIndex: exactIdx };
    }

    const fallbackSectionIdx = flatLines.findIndex(
      (item) =>
        item.sectionIndex === currentSectionIndex &&
        item.lineIndex === activeLineIndex,
    );
    if (fallbackSectionIdx !== -1) {
      return {
        activeFlatIndex: fallbackSectionIdx,
        scrollTargetFlatIndex: fallbackSectionIdx,
      };
    }

    // Anchor scroll target to the upcoming sung line (or first line at song start)
    const upcomingIdx = flatLines.findIndex(
      (item) =>
        item.sectionIndex > currentSectionIndex ||
        (item.sectionIndex === currentSectionIndex &&
          (item.repeatIndex > activeRepeatIndex ||
            (item.repeatIndex === activeRepeatIndex &&
              item.lineIndex >= activeLineIndex))),
    );
    return {
      activeFlatIndex: -1,
      scrollTargetFlatIndex:
        upcomingIdx !== -1 ? upcomingIdx : flatLines.length - 1,
    };
  }, [flatLines, currentSectionIndex, activeRepeatIndex, activeLineIndex]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    const targetEl = targetLineRef.current;
    if (!container || !targetEl) return;

    const isSongChange = previousSongAstRef.current !== songAst;
    previousSongAstRef.current = songAst;

    const frameId = requestAnimationFrame(() => {
      const containerRect = container.getBoundingClientRect();
      const lineRect = targetEl.getBoundingClientRect();
      const focalOffset = container.clientHeight * 0.42;
      const targetTop =
        container.scrollTop +
        (lineRect.top - containerRect.top) -
        focalOffset +
        lineRect.height / 2;

      container.scrollTo({
        top: Math.max(0, targetTop),
        behavior: isSongChange ? "auto" : "smooth",
      });
    });

    return () => cancelAnimationFrame(frameId);
  }, [songAst, scrollTargetFlatIndex]);

  return (
    <div
      ref={scrollContainerRef}
      className="flex-1 w-full h-[calc(100dvh-64px)] md:h-[calc(100dvh-72px)] overflow-y-auto bg-zinc-950 px-6 md:px-12 custom-scrollbar relative select-none"
    >
      <div className="w-full max-w-4xl mx-auto flex flex-col items-center text-center gap-6">
        {/* Top empty space so the first lyric line starts at the follow point */}
        <div
          aria-hidden="true"
          className="w-full shrink-0"
          style={{ height: "42vh" }}
        />

        {flatLines.map((item, idx) => {
          const isActive = idx === activeFlatIndex;
          const isScrollTarget = idx === scrollTargetFlatIndex;

          return (
            <p
              key={item.key}
              ref={isScrollTarget ? targetLineRef : null}
              onClick={() =>
                onSelectLine?.(
                  item.sectionIndex,
                  item.lineIndex,
                  item.repeatIndex,
                )
              }
              style={{
                fontFamily: "'Roboto Condensed', sans-serif",
                opacity: isActive ? 1 : 0.32,
              }}
              className={`w-full text-center text-[28px] sm:text-[34px] md:text-[42px] font-bold tracking-tight leading-[1.25] text-white transition-all duration-300 origin-center ${
                isActive
                  ? "scale-[1.03] drop-shadow-[0_4px_28px_rgba(255,255,255,0.22)]"
                  : "hover:!opacity-60 cursor-pointer"
              }`}
            >
              {item.text}
            </p>
          );
        })}

        {/* Bottom empty space so the final lyric line can scroll up to the follow point */}
        <div
          aria-hidden="true"
          className="w-full shrink-0"
          style={{ height: "58vh" }}
        />
      </div>
    </div>
  );
}
