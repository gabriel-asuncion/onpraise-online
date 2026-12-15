"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import Sidebar from "./Sidebar";
import DevFab from "./DevFab";
import { useEngine } from "../app/context/EngineContext";
import PositionRequestsFab from "./PositionRequestsFab";
import PwaInstallPrompt from "./PwaInstallPrompt";
import GlobalHeader from "./GlobalHeader";

export default function ClientLayoutWrapper({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { isSuperAdmin } = useEngine();
  const [isChromeVisible, setIsChromeVisible] = useState(true);
  const isChromeVisibleRef = useRef(true);
  const ignoreScrollUntilRef = useRef(0);
  const scrollPositionsRef = useRef(new WeakMap<EventTarget, number>());

  useEffect(() => {
    let frameRequested = false;

    const updateChromeVisibility = (visible: boolean) => {
      if (isChromeVisibleRef.current === visible) return;
      isChromeVisibleRef.current = visible;
      ignoreScrollUntilRef.current = performance.now() + 350;
      setIsChromeVisible(visible);
    };

    const handleScroll = (event: Event) => {
      const rawTarget = event.target instanceof HTMLElement ? event.target : null;
      if (rawTarget?.closest("[data-no-nav-hide='true']")) return;

      const scrollTarget = (event.target as Document).scrollingElement || rawTarget;
      if (!scrollTarget) return;

      const currentScrollY = scrollTarget.scrollTop;
      const previousScrollY = scrollPositionsRef.current.get(scrollTarget) ?? currentScrollY;
      scrollPositionsRef.current.set(scrollTarget, currentScrollY);
      const scrollDelta = currentScrollY - previousScrollY;

      if (Math.abs(scrollDelta) < 2 || performance.now() < ignoreScrollUntilRef.current) return;
      if (frameRequested) return;

      frameRequested = true;
      window.requestAnimationFrame(() => {
        if (scrollDelta > 0 && currentScrollY > 50) updateChromeVisibility(false);
        else if (scrollDelta < 0) updateChromeVisibility(true);
        frameRequested = false;
      });
    };

    window.addEventListener("scroll", handleScroll, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", handleScroll, { capture: true });
  }, []);

  useEffect(() => {
    scrollPositionsRef.current = new WeakMap<EventTarget, number>();
    isChromeVisibleRef.current = true;
    ignoreScrollUntilRef.current = 0;
    const frame = window.requestAnimationFrame(() => setIsChromeVisible(true));
    return () => window.cancelAnimationFrame(frame);
  }, [pathname]);

  const normalizedPathname = pathname.replace(/\/+$/, "") || "/";
  const isFullscreenRoute =
    normalizedPathname === "/" ||
    normalizedPathname === "/login" ||
    normalizedPathname === "/onboarding";

  if (isFullscreenRoute) {
    return (
      <main className="min-h-screen w-full relative">
        {children}
        {isSuperAdmin && <DevFab />} 
      </main>
    );
  }

  return (
    <div className="flex h-full w-full relative overflow-hidden bg-surface">
      <Sidebar isNavVisible={isChromeVisible} />
      {/*
        ✅ SURGICAL FIX:
        Removed 'overflow-y-auto' and 'pb-20'.
        Changed to 'overflow-hidden flex flex-col h-full' so it acts as a rigid frame.
        The child pages now control their own internal scrolling perfectly.
      */}
      <main className="flex-1 flex flex-col relative min-w-0 h-full overflow-hidden">
        <GlobalHeader visible={isChromeVisible} />
        <div className="absolute right-4 top-[4.5rem] z-[150000]"><PwaInstallPrompt installedOnly /></div>
        {children}
      </main>
      
      <PositionRequestsFab />
      {isSuperAdmin && <DevFab />}
    </div>
  );
}