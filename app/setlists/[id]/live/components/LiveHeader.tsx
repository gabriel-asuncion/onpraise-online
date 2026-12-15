"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { SongRecord, SetlistTrackItem } from "../types/setlist";

interface LiveHeaderProps {
  activeSong: SongRecord | null;
  activeDisplayKey?: string;
  currentDriftMs?: number | null;
  localPresenceUser?: any;
  isPlayingFlow: boolean;
  currentBeat: number;
  currentMeasureLength: number;
  metronomeRefs?: React.MutableRefObject<(HTMLDivElement | null)[]>;
  setIsSettingsModalOpen?: (val: boolean) => void;
  handleToggleFlowPlaybackState: () => void;
  displayedOnlineUsers?: any[];
  tracksList?: SetlistTrackItem[];
  currentTrackIndex?: number;
  handleUserSelectTrackBadge?: (idx: number) => void;
  backdropProgressRef?: React.MutableRefObject<HTMLDivElement | null>;
  accentProgressBarRef?: React.MutableRefObject<HTMLDivElement | null>;
  isSoloMode?: boolean;
  isSimplifiedMode?: boolean;
  wakeUpAudioEngine?: () => void; 
  localClickVolume?: number; 
  metronomeSoundType?: string; 
  scrollContainerRef?: React.MutableRefObject<HTMLDivElement | null>;
  activeSectionName?: string;
  nextSectionName?: string;
  handleSyncBack?: () => void;
  showSyncBack?: boolean;
  setIsUserLobbyOpen?: (val: boolean) => void;
  unreadMessageCount?: number;
  setIsChaptersModalOpen?: (val: boolean) => void; // ✅ Add this
  isRecordingTelemetry?: boolean;
  isTelemetryPaused?: boolean;
  recordingStartTime?: number | null;
  recordingAccumulatedMs?: number;
  telemetrySaveError?: string | null;
  getGlobalTime?: () => number;
  isShuffleEnabled?: boolean;
  onToggleShuffle?: () => void;
}

export function LiveHeader({
  activeSong, activeDisplayKey, localPresenceUser,
  isPlayingFlow, currentBeat, currentMeasureLength, metronomeRefs,
  setIsSettingsModalOpen, handleToggleFlowPlaybackState, displayedOnlineUsers = [],
  tracksList = [], currentTrackIndex = 0, handleUserSelectTrackBadge,
  accentProgressBarRef, isSoloMode = false,
  wakeUpAudioEngine, 
  scrollContainerRef, activeSectionName, nextSectionName, handleSyncBack,
  showSyncBack, setIsUserLobbyOpen, unreadMessageCount = 0, setIsChaptersModalOpen,
  isRecordingTelemetry = false, isTelemetryPaused = false, recordingStartTime,
  recordingAccumulatedMs = 0, telemetrySaveError, getGlobalTime,
  isShuffleEnabled = false, onToggleShuffle
}: LiveHeaderProps) {
  
  const [isExpanded, setIsExpanded] = useState(false);
  const [isNavVisible, setIsNavVisible] = useState(true);
  const [isSidebarHidden, setIsSidebarHidden] = useState(false);
  
  const [mounted, setMounted] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [hasInitiallyMounted, setHasInitiallyMounted] = useState(false);
  const [telemetryNow, setTelemetryNow] = useState(() => getGlobalTime?.() ?? Date.now());
  const lastPointerStopTimeRef = React.useRef(0);

  const triggerPlaybackToggle = (e: React.SyntheticEvent, source: "pointer" | "click") => {
    e.stopPropagation();
    const now = Date.now();
    if (source === "click" && now - lastPointerStopTimeRef.current < 400) {
      return;
    }
    if (source === "pointer" && isPlayingFlow) {
      lastPointerStopTimeRef.current = now;
    }
    if (wakeUpAudioEngine) wakeUpAudioEngine();
    handleToggleFlowPlaybackState();
  };

  useEffect(() => {
    const handlePlaymode = (e: Event) => {
      setIsSidebarHidden(Boolean((e as CustomEvent<boolean>).detail));
    };
    window.addEventListener("onpraise-playmode", handlePlaymode);
    return () => window.removeEventListener("onpraise-playmode", handlePlaymode);
  }, []);

  useEffect(() => {
    if (!isRecordingTelemetry || isTelemetryPaused || !recordingStartTime) return;
    const timer = window.setInterval(() => setTelemetryNow(getGlobalTime?.() ?? Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRecordingTelemetry, isTelemetryPaused, recordingStartTime, getGlobalTime]);

  useEffect(() => {
    setMounted(true);
    const timer = setTimeout(() => setHasInitiallyMounted(true), 350);
    
    const checkMobile = () => setIsMobile(window.innerWidth < 768);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => {
      window.removeEventListener('resize', checkMobile);
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const scrollEl = scrollContainerRef?.current;
    if (!scrollEl) return;

    let lastScrollY = scrollEl.scrollTop;
    
    const handleScroll = () => {
      const currentScrollY = scrollEl.scrollTop;
      let nextNavVisible = isNavVisible;
      if (currentScrollY <= 0) nextNavVisible = true;
      else if (currentScrollY > lastScrollY) nextNavVisible = false;
      else if (currentScrollY < lastScrollY) nextNavVisible = true;
      
      if (nextNavVisible !== isNavVisible) {
        setIsNavVisible(nextNavVisible);
      }
      lastScrollY = currentScrollY;
    };

    scrollEl.addEventListener("scroll", handleScroll, { passive: true });
    return () => scrollEl.removeEventListener("scroll", handleScroll);
  }, [scrollContainerRef, isNavVisible]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      const isDesktop = window.innerWidth >= 768;
      if (isDesktop) {
        document.documentElement.style.setProperty('--stage-bottom-offset', 'calc(4.75rem + env(safe-area-inset-bottom))');
      } else {
        const offset = isNavVisible ? 'calc(8.5rem + env(safe-area-inset-bottom))' : 'calc(4.5rem + env(safe-area-inset-bottom))';
        document.documentElement.style.setProperty('--stage-bottom-offset', offset);
      }
    }
  }, [isNavVisible, isPlayingFlow]);

  const PlayIcon = () => (
    <svg viewBox="0 0 24 24" className="w-8 h-8 fill-white ml-1">
      <path d="M8 5v14l11-7z" />
    </svg>
  );
  
  const StopIcon = () => (
    <svg viewBox="0 0 24 24" className="w-8 h-8 fill-white">
      <path d="M6 6h12v12H6z" />
    </svg>
  );

  const telemetryElapsedMs = recordingAccumulatedMs + (
    isRecordingTelemetry && !isTelemetryPaused && recordingStartTime && telemetryNow
      ? Math.max(0, telemetryNow - recordingStartTime)
      : 0
  );
  const telemetrySeconds = Math.floor(telemetryElapsedMs / 1000);
  const telemetryTime = [
    Math.floor(telemetrySeconds / 3600).toString().padStart(2, "0"),
    Math.floor((telemetrySeconds % 3600) / 60).toString().padStart(2, "0"),
    (telemetrySeconds % 60).toString().padStart(2, "0"),
  ].join(":");

  // =========================================
  // 1. COLLAPSED VIEW (Mobile Docked Player)
  // =========================================
  const renderCollapsedPlayer = () => (
    <div 
      onClick={() => setIsExpanded(true)}
      className="flex items-center justify-between w-full h-[64px] px-4 cursor-pointer bg-[#18181A] rounded-t-2xl shadow-lg transition-transform active:scale-[0.99] border-t border-outline-variant/10 relative overflow-hidden"
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <div className="w-10 h-10 rounded-md bg-surface-container flex items-center justify-center shrink-0 overflow-hidden shadow-sm">
          {activeSong?.youtube_url ? (
            <img 
              src={`https://img.youtube.com/vi/${activeSong.youtube_url.match(/(?:v=|\/)([a-zA-Z0-9_-]{11})/)?.[1]}/default.jpg`} 
              alt="thumbnail" 
              className="w-full h-full object-cover opacity-90" 
            />
          ) : (
            <span className="material-symbols-outlined text-outline-variant text-[20px]">music_note</span>
          )}
        </div>
        
        <div className="flex flex-col min-w-0 pr-2 pb-0.5">
          <h2 className="font-extrabold text-[14px] text-white truncate tracking-tight leading-tight">
            {activeSong?.title || "No Track Selected"}
          </h2>
          <div className="flex items-center gap-1.5 mt-0.5">
            <span className="text-[11px] font-semibold text-zinc-400 truncate">
              {activeSong?.artist || "Unknown"}
            </span>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0 z-10">
        {showSyncBack && handleSyncBack && (
          <button 
            onClick={(e) => { e.stopPropagation(); handleSyncBack(); }}
            className="w-8 h-8 flex items-center justify-center rounded-full border border-amber-500/50 text-amber-500 hover:bg-amber-500/10 active:scale-95 transition-all animate-in fade-in"
            title="Sync Back to Band"
          >
            <span className="material-symbols-outlined text-[16px]">my_location</span>
          </button>
        )}

        {/* ✅ SURGICAL FIX: Mobile Lobby Button with Badge */}
        {!isSoloMode && (
          <button 
            onClick={(e) => { e.stopPropagation(); setIsUserLobbyOpen?.(true); }}
            className="relative w-8 h-8 flex items-center justify-center rounded-full text-zinc-400 hover:text-white hover:bg-white/10 active:scale-95 transition-colors cursor-pointer"
            title="Lobby"
          >
            <span className="material-symbols-outlined text-[18px]">group</span>
            {unreadMessageCount > 0 && (
              <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[9px] font-black text-white shadow-sm border border-[#18181A]">
                {unreadMessageCount > 9 ? '9+' : unreadMessageCount}
              </span>
            )}
          </button>
        )}

        {/* ✅ SURGICAL ADDITION: Mobile Chapters Button */}
        <button 
          onClick={(e) => { e.stopPropagation(); setIsChaptersModalOpen?.(true); }}
          className="w-8 h-8 flex items-center justify-center rounded-full text-zinc-400 hover:text-white hover:bg-white/10 active:scale-95 transition-colors"
          title="Chapters"
        >
          <span className="material-symbols-outlined text-[18px]">format_list_bulleted</span>
        </button>

        <button 
          onClick={(e) => { e.stopPropagation(); setIsSettingsModalOpen?.(true); }}
          className="w-8 h-8 flex items-center justify-center rounded-full text-zinc-400 hover:text-white hover:bg-white/10 active:scale-95 transition-colors"
          title="Settings & Mixer"
        >
          <span className="material-symbols-outlined text-[18px]">settings</span>
        </button>

        {onToggleShuffle && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onToggleShuffle(); }}
            aria-pressed={isShuffleEnabled}
            aria-label={isShuffleEnabled ? "Disable random play" : "Enable random play"}
            title={isShuffleEnabled ? "Random Play: On" : "Random Play: Off"}
            className={`w-8 h-8 flex items-center justify-center rounded-full transition-colors active:scale-95 cursor-pointer ${
              isShuffleEnabled
                ? "bg-primary/20 text-primary border border-primary/40"
                : "text-zinc-400 hover:text-white hover:bg-white/10"
            }`}
          >
            <span className="material-symbols-outlined text-[18px]">shuffle</span>
          </button>
        )}

        <button 
          type="button"
          onPointerDown={(e) => {
            if (isPlayingFlow) triggerPlaybackToggle(e, "pointer");
          }}
          onClick={(e) => triggerPlaybackToggle(e, "click")}
          className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-90 shadow-sm cursor-pointer z-[100] relative touch-manipulation ${isPlayingFlow ? 'bg-primary-container text-primary' : (localPresenceUser?.isMD ? 'bg-primary text-on-primary shadow-md' : 'bg-transparent text-white')}`}
        >
          {isPlayingFlow ? <StopIcon /> : <PlayIcon />}
        </button>
      </div>

      {/* ✅ SURGICAL FIX: Callback ref ensures standard inline scaling, z-50 prevents overlapping cutoff */}
      <div className="absolute bottom-0 left-0 w-full h-[2px] bg-surface-container-highest z-50">
        <div 
          ref={(el) => { if (accentProgressBarRef) accentProgressBarRef.current = el; }} 
          className="h-full bg-primary origin-left transition-transform duration-100 ease-linear" 
          style={{ transform: 'scaleX(0)' }}
        />
      </div>
    </div>
  );

  // =========================================
  // 2. EXPANDED VIEW (Mobile Full Screen)
  // =========================================
  const renderExpandedPlayer = () => (
    <div 
      className={`fixed inset-0 z-[200000] bg-surface flex flex-col p-6 ${
        !hasInitiallyMounted ? "animate-in slide-in-from-bottom-full duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]" : ""
      }`}
    >
      <div className="flex items-center justify-between w-full shrink-0 mb-6 pt-safe mt-4">
        <button 
          onClick={() => {
            setHasInitiallyMounted(false); 
            setIsExpanded(false);
          }} 
          className="w-10 h-10 flex items-center justify-center bg-surface-container-high rounded-full hover:bg-surface-bright transition-colors shadow-sm active:scale-95 cursor-pointer"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="text-on-surface"><polyline points="6 9 12 15 18 9"></polyline></svg>
        </button>
        
        <div className="flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-1.5 bg-surface-container p-1.5 rounded-[14px] shadow-inner">
              {[1, 2, 3, 4, 5, 6, 7, 8].map((beatNum) => (
                <div
                  key={beatNum}
                  ref={(el) => { if (metronomeRefs?.current) metronomeRefs.current[beatNum - 1] = el; }}
                  style={{ display: beatNum <= currentMeasureLength ? 'flex' : 'none' }}
                  className={`w-8 h-8 items-center justify-center font-mono font-black text-sm rounded-lg border transition-all duration-75 select-none ${
                    isPlayingFlow && currentBeat === beatNum
                      ? beatNum === 1
                        ? "bg-[#faba37] text-white border-[#e0a22b]"
                        : "bg-primary text-on-primary border-primary/50"
                      : "bg-surface-container-high text-on-surface-variant border-outline-variant/30"
                  }`}
                >
                  {beatNum}
                </div>
              ))}
          </div>
          {!isSoloMode && (
            <>
              <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold tabular-nums text-on-surface-variant" aria-live="off">
                <span className={`w-1.5 h-1.5 rounded-full ${isRecordingTelemetry && !isTelemetryPaused ? "bg-red-500 animate-pulse" : "bg-outline-variant"}`} />
                <span>{isTelemetryPaused ? "PAUSED" : "REHEARSAL"} {telemetryTime}</span>
              </div>
              {telemetrySaveError && (
                <span role="alert" className="max-w-40 text-center text-[9px] font-semibold text-red-600">
                  {telemetrySaveError}
                </span>
              )}
            </>
          )}
        </div>
        
        <div className="w-10 h-10 pointer-events-none" />
      </div>

      <div className="flex gap-4 mb-6 shrink-0 bg-surface-container-low shadow-md rounded-3xl p-4 border border-outline-variant/20">
         <div className="flex-1 flex flex-col relative pb-2 border-b-2 border-primary">
           <span className="text-[11px] font-black text-on-surface uppercase tracking-widest mb-2.5">Current</span>
           <div className="flex items-center gap-2">
             <span className="bg-primary text-on-primary text-[10px] font-black w-6 h-6 flex items-center justify-center rounded-full uppercase tracking-tighter shrink-0 shadow-sm">
               {activeSectionName?.substring(0, 2) || "In"}
             </span>
             <span className="font-extrabold text-primary text-sm tracking-tight truncate uppercase">
               {activeSectionName || "---"}
             </span>
           </div>
         </div>

         <div className="flex-1 flex flex-col relative pb-2">
           <span className="text-[11px] font-black text-on-surface uppercase tracking-widest mb-2.5">Next</span>
           <div className="flex items-center gap-2">
             <span className="bg-primary-container/20 text-primary border border-primary/20 text-[10px] font-black w-6 h-6 flex items-center justify-center rounded-full uppercase tracking-tighter shrink-0">
               {nextSectionName?.substring(0, 2) || "In"}
             </span>
             <span className="font-extrabold text-primary text-sm tracking-tight truncate uppercase">
               {nextSectionName || "---"}
             </span>
           </div>
         </div>
      </div>

      <div className="flex-1 overflow-y-auto custom-scrollbar flex flex-col gap-4 pb-4">
        {(() => {
          const groupedTracks: { name: string, color: string, tracks: { track: SetlistTrackItem, originalIndex: number }[] }[] = [];
          let currentGroup: any = null;
          
          tracksList.forEach((track, originalIndex) => {
            const groupName = (track as any).group_name || ""; 
            const groupColor = (track as any).group_color || "zinc"; 
            if (!currentGroup || currentGroup.name !== groupName) {
              currentGroup = { name: groupName, color: groupColor, tracks: [] };
              groupedTracks.push(currentGroup);
            }
            currentGroup.tracks.push({ track, originalIndex });
          });

          return groupedTracks.map((group, gIdx) => {
            const hasName = Boolean(group.name);
            const colorMaps: Record<string, string> = {
              zinc: "border-outline-variant/30 bg-surface-container text-on-surface-variant",
              blue: "border-primary/30 bg-primary-container/10 text-primary",
            };
            const activeColorString = colorMaps[group.color] || colorMaps.zinc;

            return (
              <div key={gIdx} className={hasName ? `rounded-[28px] border p-2 flex flex-col gap-2 ${activeColorString.split(" text-")[0]}` : `flex flex-col gap-2`}>
                {hasName && (
                  <span className={`text-[10px] font-black uppercase tracking-[0.2em] px-3 pt-2 pb-1 ${activeColorString.split(" ")[2]}`}>
                    {group.name}
                  </span>
                )}
                {group.tracks.map(({ track, originalIndex }) => {
                  const isSelected = currentTrackIndex === originalIndex;
                  const keySig = track.custom_key || track.songs?.original_key || "-";
                  
                  return (
                    <button 
                      key={track.id}
                      onClick={() => handleUserSelectTrackBadge?.(originalIndex)}
                      className={`px-4 py-3.5 rounded-2xl border text-left flex flex-col gap-1.5 transition-all outline-none active:scale-[0.98] ${
                        isSelected 
                          ? "border-primary bg-surface-container-high shadow-md relative overflow-hidden" 
                          : "border-outline-variant/30 bg-surface-container-low hover:border-outline-variant/50 shadow-sm"
                      }`}
                    >
                      {isSelected && <div className="absolute right-0 top-1/2 -translate-y-1/2 w-1 h-8 bg-primary rounded-l-full opacity-60" />}
                      
                      <div className="flex items-center gap-2">
                        <span className="flex items-center justify-center w-[22px] h-[22px] rounded-full bg-surface-container-highest text-[9px] font-black text-on-surface-variant shadow-inner">
                          {keySig.charAt(0)}
                        </span>
                        <span className="text-[9px] font-black bg-surface-container-highest text-on-surface-variant px-2 py-0.5 rounded-full tracking-widest uppercase shadow-inner">
                          {track.songs?.tempo || "--"} BPM
                        </span>
                      </div>
                      <span className={`font-extrabold text-[16px] tracking-tight ${isSelected ? "text-on-surface" : "text-on-surface-variant"}`}>
                        {track.songs?.title}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          });
        })()}
      </div>

      {/* ✅ SURGICAL FIX: Callback ref ensures inline scaling works reliably after DOM swaps */}
      <div className="w-full h-[2px] bg-surface-container-highest shrink-0 my-2">
        <div 
          ref={(el) => { if (accentProgressBarRef) accentProgressBarRef.current = el; }} 
          className="h-full bg-primary origin-left transition-transform duration-100 ease-linear" 
          style={{ transform: 'scaleX(0)' }}
        />
      </div>

      <div className="mt-auto shrink-0 flex justify-center pb-safe pt-2">
         <button 
            type="button"
            onPointerDown={(e) => {
              if (isPlayingFlow) triggerPlaybackToggle(e, "pointer");
            }}
            onClick={(e) => triggerPlaybackToggle(e, "click")}
            className="w-16 h-16 bg-primary rounded-full flex items-center justify-center text-on-primary shadow-[0_8px_24px_rgba(37,99,235,0.4)] transition-transform active:scale-90 cursor-pointer touch-manipulation"
         >
           {isPlayingFlow ? (
             <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>
           ) : (
             <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" className="ml-1"><path d="M6 4l15 8-15 8z"/></svg>
           )}
         </button>
      </div>
    </div>
  );

  // =========================================
  // 3. DESKTOP VIEW (Bottom-Docked Transport Bar)
  // =========================================
  const isFullWidthDesktop = isSidebarHidden || isPlayingFlow;
  const renderDesktopHeader = () => (
    <header
      className={`fixed bottom-0 ${isFullWidthDesktop ? "left-0" : "left-20"} right-0 bg-[#18181A]/95 backdrop-blur-xl z-50 overflow-hidden border-t border-outline-variant/20 shadow-[0_-8px_32px_rgba(0,0,0,0.65)] select-none hidden md:block transition-[left] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]`}
    >
      {/* Top accent progress bar along the docked transport */}
      <div className="absolute top-0 left-0 w-full h-[2px] bg-surface-container-highest z-20">
        <div 
          ref={(el) => { if (accentProgressBarRef) accentProgressBarRef.current = el; }} 
          className="h-full bg-primary origin-left transition-transform duration-100 ease-linear" 
          style={{ transform: 'scaleX(0)' }}
        />
      </div>

      <div className={`flex items-center justify-between h-[72px] px-6 relative z-10 w-full mx-auto transition-[max-width] duration-300 ${isFullWidthDesktop ? "max-w-6xl" : "max-w-5xl"}`}>
        <div className="flex items-center gap-3.5 min-w-0 flex-1 cursor-pointer group" onClick={() => setIsSettingsModalOpen?.(true)}>
          <div className="w-11 h-11 rounded-lg bg-surface-container flex items-center justify-center border border-outline-variant/30 shadow-sm shrink-0 overflow-hidden">
            {activeSong?.youtube_url ? (
              <img src={`https://img.youtube.com/vi/${activeSong.youtube_url.match(/(?:v=|\/)([a-zA-Z0-9_-]{11})/)?.[1]}/default.jpg`} alt="thumbnail" className="w-full h-full object-cover opacity-90 group-hover:opacity-100 transition-opacity" />
            ) : (
              <span className="material-symbols-outlined text-outline-variant text-[20px]">music_note</span>
            )}
          </div>
          
          <div className="flex flex-col min-w-0 pr-2">
            <h2 className="font-extrabold text-[17px] text-white truncate tracking-tight leading-tight group-hover:text-primary transition-colors">
              {activeSong?.title || "No Track Selected"}
            </h2>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="text-[11px] font-bold text-zinc-400 truncate max-w-[180px]">
                {activeSong?.artist || "Unknown Artist"}
              </span>
              <span className="w-1 h-1 rounded-full bg-zinc-600"></span>
              <span className="text-[10px] font-black text-primary bg-primary-container/20 px-1.5 rounded uppercase tracking-widest border border-primary/20">
                {activeDisplayKey || activeSong?.original_key || "C"}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {showSyncBack && handleSyncBack && (
            <button onClick={handleSyncBack} className="flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-amber-500/50 bg-amber-500/10 text-amber-500 hover:bg-amber-500/20 active:scale-95 transition-all cursor-pointer animate-in fade-in">
              <span className="w-1.5 h-1.5 rounded-full border border-amber-500 bg-transparent"></span>
              <span className="font-black text-[10px] uppercase tracking-widest">Sync Back</span>
            </button>
          )}

          {!isSoloMode && (
            <button 
              onClick={() => setIsUserLobbyOpen?.(true)}
              className="relative w-10 h-10 rounded-full flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer border border-white/10"
              title="View Lobby"
            >
              <span className="material-symbols-outlined text-[20px]">group</span>
              {unreadMessageCount > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[10px] font-black text-white shadow-sm border border-[#18181A]">
                  {unreadMessageCount > 9 ? '9+' : unreadMessageCount}
                </span>
              )}
            </button>
          )}

          <button 
            onClick={() => setIsChaptersModalOpen?.(true)}
            className="w-10 h-10 rounded-full flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer border border-white/10"
            title="Chapters"
          >
            <span className="material-symbols-outlined text-[20px]">format_list_bulleted</span>
          </button>

          <button 
            onClick={() => setIsSettingsModalOpen?.(true)}
            className="w-10 h-10 rounded-full flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer border border-white/10"
            title="Settings & Mixer"
          >
            <span className="material-symbols-outlined text-[20px]">settings</span>
          </button>

          {onToggleShuffle && (
            <button
              type="button"
              onClick={onToggleShuffle}
              aria-pressed={isShuffleEnabled}
              aria-label={isShuffleEnabled ? "Disable random play" : "Enable random play"}
              title={isShuffleEnabled ? "Random Play: On (Infinite)" : "Random Play: Off"}
              className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer border ${
                isShuffleEnabled
                  ? "bg-primary/20 text-primary border-primary/40"
                  : "text-zinc-300 hover:text-white hover:bg-white/10 border-white/10"
              }`}
            >
              <span className="material-symbols-outlined text-[20px]">shuffle</span>
            </button>
          )}

          <button 
            type="button"
            onPointerDown={(e) => {
              if (isPlayingFlow) triggerPlaybackToggle(e, "pointer");
            }}
            onClick={(e) => triggerPlaybackToggle(e, "click")}
            className={`w-12 h-12 rounded-full flex items-center justify-center transition-transform active:scale-90 cursor-pointer shadow-sm touch-manipulation ${isPlayingFlow ? 'bg-primary-container text-primary' : (localPresenceUser?.isMD ? 'bg-primary text-on-primary shadow-md' : 'bg-white/10 text-white hover:bg-white/15')}`}
          >
            {isPlayingFlow ? <StopIcon /> : <PlayIcon />}
          </button>        </div>
      </div>
    </header>
  );

  // =========================================
  // RENDER LOGIC: PORTAL MOUNTING ENGINE
  // =========================================
  if (!mounted) return null;

  if (isMobile) {
    const portalSlot = document.getElementById("media-player-portal-slot");
    return (
      <>
        {portalSlot && !isExpanded ? createPortal(renderCollapsedPlayer(), portalSlot) : null}
        {isExpanded ? renderExpandedPlayer() : null}
      </>
    );
  }

  return renderDesktopHeader();
}