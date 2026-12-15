import React from "react";
import { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SongRecord } from "../types/setlist";
import { useOnlineStatus } from "../../../../context/NetworkContext";

// ✅ Import the Mixer Component
import { VolumeMixerModal } from "./VolumeMixerModal";
import { UnifiedMidiSettingsModal, type UnifiedMidiLiveProps } from "../../../../../components/midi/UnifiedMidiSettingsModal";
import type { useMultitrackEngine } from "../../../../../hooks/useMultitrackEngine";
import type { ControlActionId, MidiControlMapping } from "../hooks/useKeyboardMidiControls";
import type { StoredAudioStem } from "../../../../../lib/offline-audio";
import { toAppPath } from "../../../../../lib/app-url";

interface LivePresenceUser {
  id: string;
  isMD: boolean;
  name?: string;
}

interface SettingsModalProps {
  loadedStems?: import("../../../../../lib/offline-audio").StoredAudioStem[];
  audioSource?: "youtube" | "local";
  onAudioSourceChange?: (next: "youtube" | "local") => void;
  isOnline?: boolean;
  openNoConnectionModal?: (featureName?: string) => void;
  multitrack?: ReturnType<typeof useMultitrackEngine>;
  songId?: string;
  songTitle?: string;
  userId?: string | null;
  midiBindings?: Partial<Record<ControlActionId, MidiControlMapping>>;
  learningActionId?: ControlActionId | null;
  onStartMidiLearn?: (actionId: ControlActionId) => void;
  onClearMidiBinding?: (actionId: ControlActionId) => void;
  onApplySmcStemPreset?: () => void;
  onStemsChanged?: (stems: StoredAudioStem[]) => void;
  isStemsLoading?: boolean;
  midiError?: string | null;
  isSettingsModalOpen: boolean;
  setIsSettingsModalOpen: (val: boolean) => void;
  localPresenceUser: LivePresenceUser | null;
  onlineUsers: LivePresenceUser[];
  handleToggleMusicDirectorMode: () => void;
  showChords: boolean;
  setShowChords: (val: boolean) => void;
  chordFormat: "Key" | "Numbers";
  setChordFormat: (val: "Key" | "Numbers") => void;
  isSimplifiedMode: boolean;
  setIsSimplifiedMode: (val: boolean) => void;
  isTracksMode: boolean;
  setIsTracksMode: (val: boolean) => void;
  isZenMode?: boolean;
  setIsZenMode?: (val: boolean) => void;
  isLyricsMode?: boolean;
  setIsLyricsMode?: (val: boolean) => void;
  isSoloMode?: boolean;
  lineSpacing: number;
  setLineSpacing: (val: number) => void;
  lyricsFontSize: number;
  setLyricsFontSize: (val: number) => void;
  isMetronomeSoundEnabled: boolean;
  setIsMetronomeSoundEnabled: (val: boolean) => void;
  isDoubleMetronomeEnabled?: boolean;
  setIsDoubleMetronomeEnabled?: (val: boolean) => void;
  localClickVolume: number;
  setLocalClickVolume: (val: number) => void;
  guideVolume: number;
  setGuideVolume: (val: number) => void;
  audioLatencyOffsetMs?: number;
  setAudioLatencyOffsetMs?: (val: number) => void;
  isTestingSync?: boolean;
  setIsTestingSync?: (val: boolean) => void;
  testVisualBeat?: number;
  activeSong: SongRecord | null;
  isYoutubeSyncEnabled: boolean;
  setIsYoutubeSyncEnabled: (val: boolean) => void;
  youtubeVolume: number;
  setYoutubeVolume: (val: number) => void;
  mixerMutes: { click: boolean; guide: boolean; yt: boolean };
  setMixerMutes: React.Dispatch<React.SetStateAction<{ click: boolean; guide: boolean; yt: boolean }>>;
  mixerSolos: { click: boolean; guide: boolean; yt: boolean };
  setMixerSolos: React.Dispatch<React.SetStateAction<{ click: boolean; guide: boolean; yt: boolean }>>;
  onToggleMixerMute?: (channel: "click" | "guide" | "yt") => void;
  onToggleMixerSolo?: (channel: "click" | "guide" | "yt") => void;
  midiSetup: Omit<UnifiedMidiLiveProps, "onClose"> & { setSetupOpen: (open: boolean) => void };
  isClickGuideHardPannedRight: boolean;
  setIsClickGuideHardPannedRight: (val: boolean) => void;
  onNoStemsFallbackToYoutube?: () => void;
  canEditSong: boolean;
  isPlayingFlow: boolean;
  router: AppRouterInstance;
  handleOpenTransposerModal: () => void;
  setIsStructureModalOpen: (val: boolean) => void;
  isRecording?: boolean;
  setIsRecordModalOpen?: (val: boolean) => void;
  recordingStartTime?: number | null;
  isPaused?: boolean;
  recordingAccumulatedMs?: number;
  getGlobalTime?: () => number;
  metronomeSoundType: "blip" | "bell" | "block" | "glass";
  setMetronomeSoundType: (val: "blip" | "bell" | "block" | "glass") => void;
}

export function SettingsModal(props: SettingsModalProps) {
  const network = useOnlineStatus();
  const isOnline = props.isOnline ?? network.isOnline;
  const openNoConnectionModal = props.openNoConnectionModal ?? network.openNoConnectionModal;
  const [elapsedStr, setElapsedStr] = React.useState("00:00:00");
  const [isMixerOpen, setIsMixerOpen] = React.useState(false);
  const [isMidiSetupOpen, setIsMidiSetupOpen] = React.useState(false);
  const [activeTab, setActiveTab] = React.useState<"audio" | "display" | "advanced">("audio");
  const [showApplyConfirm, setShowApplyConfirm] = React.useState(false);

  type DraftSettings = {
    showChords: boolean;
    chordFormat: "Key" | "Numbers";
    isSimplifiedMode: boolean;
    isTracksMode: boolean;
    isZenMode: boolean;
    isLyricsMode: boolean;
    lineSpacing: number;
    lyricsFontSize: number;
    isMetronomeSoundEnabled: boolean;
    isDoubleMetronomeEnabled: boolean;
    localClickVolume: number;
    guideVolume: number;
    youtubeVolume: number;
    isYoutubeSyncEnabled: boolean;
    metronomeSoundType: "blip" | "bell" | "block" | "glass";
    isClickGuideHardPannedRight: boolean;
    audioSource: "youtube" | "local";
    audioLatencyOffsetMs: number;
    mixerMutes: { click: boolean; guide: boolean; yt: boolean };
    mixerSolos: { click: boolean; guide: boolean; yt: boolean };
  };

  const snapshotSettings = (): DraftSettings => ({
    showChords: props.showChords,
    chordFormat: props.chordFormat,
    isSimplifiedMode: props.isSimplifiedMode,
    isTracksMode: props.isTracksMode,
    isZenMode: props.isZenMode ?? false,
    isLyricsMode: props.isLyricsMode ?? false,
    lineSpacing: props.lineSpacing,
    lyricsFontSize: props.lyricsFontSize,
    isMetronomeSoundEnabled: props.isMetronomeSoundEnabled,
    isDoubleMetronomeEnabled: props.isDoubleMetronomeEnabled ?? false,
    localClickVolume: props.localClickVolume,
    guideVolume: props.guideVolume,
    youtubeVolume: props.youtubeVolume,
    isYoutubeSyncEnabled: props.isYoutubeSyncEnabled,
    metronomeSoundType: props.metronomeSoundType,
    isClickGuideHardPannedRight: props.isClickGuideHardPannedRight,
    audioSource: props.audioSource ?? "youtube",
    audioLatencyOffsetMs: props.audioLatencyOffsetMs ?? 0,
    mixerMutes: { ...props.mixerMutes },
    mixerSolos: { ...props.mixerSolos },
  });

  const [draft, setDraft] = React.useState<DraftSettings>(snapshotSettings);
  const [initialDraft, setInitialDraft] = React.useState<DraftSettings>(snapshotSettings);
  const isDirty = JSON.stringify(draft) !== JSON.stringify(initialDraft);

  /* eslint-disable react-hooks/set-state-in-effect */
  React.useEffect(() => {
    if (!props.isSettingsModalOpen) return;
    const next = snapshotSettings();
    setInitialDraft(next);
    setDraft(next);
    setActiveTab("audio");
    setShowApplyConfirm(false);
  // Refresh only when the sheet transitions open; live prop changes must not overwrite staged edits.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.isSettingsModalOpen]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const updateDraft = <K extends keyof DraftSettings>(key: K, value: DraftSettings[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  // --- FLUID DISMISS ENGINE ---
  const [dragY, setDragY] = React.useState(0);
  const [isClosing, setIsClosing] = React.useState(false);
  const startY = React.useRef(0);

  const triggerClose = () => {
    if (isClosing) return;
    if (isDirty) {
      setShowApplyConfirm(true);
      return;
    }
    setIsClosing(true);
    setTimeout(() => {
      setIsClosing(false);
      setDragY(0);
      props.setIsSettingsModalOpen(false);
    }, 250);
  };

  const handleTouchStart = (e: React.TouchEvent) => { startY.current = e.touches[0].clientY; };
  const handleTouchMove = (e: React.TouchEvent) => {
    const diff = e.touches[0].clientY - startY.current;
    if (diff > 0) setDragY(diff);
  };
  const handleTouchEnd = () => {
    if (dragY > 100) triggerClose();
    else setDragY(0);
  };

  const timerStateRef = React.useRef({
    isRecording: props.isRecording,
    isPaused: props.isPaused,
    accumulatedMs: props.recordingAccumulatedMs || 0,
    startTime: props.recordingStartTime || 0
  });

  React.useEffect(() => {
    timerStateRef.current = {
      isRecording: props.isRecording,
      isPaused: props.isPaused,
      accumulatedMs: props.recordingAccumulatedMs || 0,
      startTime: props.recordingStartTime || props.getGlobalTime?.() || Date.now()
    };
  }, [props.isRecording, props.isPaused, props.recordingAccumulatedMs, props.recordingStartTime, props.getGlobalTime]);

  React.useEffect(() => {
    const formatTime = (ms: number) => {
      const diff = Math.floor(ms / 1000);
      const hrs = Math.floor(diff / 3600).toString().padStart(2, '0');
      const mins = Math.floor((diff % 3600) / 60).toString().padStart(2, '0');
      const secs = (diff % 60).toString().padStart(2, '0');
      return hrs !== "00" ? `${hrs}:${mins}:${secs}` : `${mins}:${secs}`;
    };

    const interval = setInterval(() => {
      const state = timerStateRef.current;
      if (!state.isRecording) {
        setElapsedStr("00:00:00");
        return;
      }
      if (state.isPaused) {
        setElapsedStr(formatTime(state.accumulatedMs));
      } else {
        setElapsedStr(formatTime(state.accumulatedMs + ((props.getGlobalTime?.() ?? Date.now()) - state.startTime)));
      }
    }, 250);

    return () => clearInterval(interval);
  }, [props.getGlobalTime]);

  if (!props.isSettingsModalOpen) return null;

  const {
    localPresenceUser, onlineUsers, handleToggleMusicDirectorMode,
    isSoloMode = false,
    activeSong,
    canEditSong, isPlayingFlow, router, handleOpenTransposerModal, setIsStructureModalOpen,
    setIsRecordModalOpen 
  } = props;

  const showChords = draft.showChords;
  const chordFormat = draft.chordFormat;
  const isSimplifiedMode = draft.isSimplifiedMode;
  const isTracksMode = draft.isTracksMode;
  const isZenMode = draft.isZenMode;
  const isLyricsMode = draft.isLyricsMode;
  const lineSpacing = draft.lineSpacing;
  const lyricsFontSize = draft.lyricsFontSize;
  const isMetronomeSoundEnabled = draft.isMetronomeSoundEnabled;
  const metronomeSoundType = draft.metronomeSoundType;
  const localClickVolume = draft.localClickVolume;
  const guideVolume = draft.guideVolume;
  const youtubeVolume = draft.youtubeVolume;
  const isYoutubeSyncEnabled = draft.isYoutubeSyncEnabled;
  const mixerMutes = draft.mixerMutes;
  const mixerSolos = draft.mixerSolos;
  const setShowChords = (value: boolean) => updateDraft("showChords", value);
  const setChordFormat = (value: "Key" | "Numbers") => updateDraft("chordFormat", value);
  const setIsSimplifiedMode = (value: boolean) => updateDraft("isSimplifiedMode", value);
  const setIsTracksMode = (value: boolean) => updateDraft("isTracksMode", value);
  const setIsZenMode = (value: boolean) => updateDraft("isZenMode", value);
  const setIsLyricsMode = (value: boolean) => updateDraft("isLyricsMode", value);
  const setLineSpacing = (value: number) => updateDraft("lineSpacing", value);
  const setLyricsFontSize = (value: number) => updateDraft("lyricsFontSize", value);
  const setIsMetronomeSoundEnabled = (value: boolean) => updateDraft("isMetronomeSoundEnabled", value);
  // Stage mixer edits take effect immediately so they are audible while adjusting.
  const updateLive = <K extends keyof DraftSettings>(key: K, value: DraftSettings[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setInitialDraft((current) => ({ ...current, [key]: value }));
  };
  const setMetronomeSoundType = (value: "blip" | "bell" | "block" | "glass") => {
    updateLive("metronomeSoundType", value);
    props.setMetronomeSoundType(value);
  };
  const setLocalClickVolume = (value: number) => {
    updateLive("localClickVolume", value);
    props.setLocalClickVolume(value);
  };
  const setGuideVolume = (value: number) => {
    updateLive("guideVolume", value);
    props.setGuideVolume(value);
  };
  const setYoutubeVolume = (value: number) => {
    updateLive("youtubeVolume", value);
    props.setYoutubeVolume(value);
  };
  const setIsYoutubeSyncEnabled = (value: boolean) => updateDraft("isYoutubeSyncEnabled", value);
  const setMixerMutes: React.Dispatch<React.SetStateAction<typeof mixerMutes>> = (value) => {
    const next = typeof value === "function" ? value(draft.mixerMutes) : value;
    updateLive("mixerMutes", next);
    props.setMixerMutes(next);
  };
  const setMixerSolos: React.Dispatch<React.SetStateAction<typeof mixerSolos>> = (value) => {
    const next = typeof value === "function" ? value(draft.mixerSolos) : value;
    updateLive("mixerSolos", next);
    props.setMixerSolos(next);
  };

  const closeWithoutApplying = () => {
    setShowApplyConfirm(false);
    setDraft(initialDraft);
    setIsClosing(true);
    setTimeout(() => {
      setIsClosing(false);
      setDragY(0);
      props.setIsSettingsModalOpen(false);
    }, 250);
  };

  const applyChanges = () => {
    props.setShowChords(draft.showChords);
    props.setChordFormat(draft.chordFormat);
    props.setIsSimplifiedMode(draft.isSimplifiedMode);
    props.setIsTracksMode(draft.isTracksMode);
    props.setIsZenMode?.(draft.isZenMode);
    props.setIsLyricsMode?.(draft.isLyricsMode);
    props.setLineSpacing(draft.lineSpacing);
    props.setLyricsFontSize(draft.lyricsFontSize);
    props.setIsMetronomeSoundEnabled(draft.isMetronomeSoundEnabled);
    props.setIsDoubleMetronomeEnabled?.(draft.isDoubleMetronomeEnabled);
    props.setLocalClickVolume(draft.localClickVolume);
    props.setGuideVolume(draft.guideVolume);
    props.setYoutubeVolume(draft.youtubeVolume);
    props.setIsYoutubeSyncEnabled(draft.isYoutubeSyncEnabled);
    props.setMetronomeSoundType(draft.metronomeSoundType);
    props.setIsClickGuideHardPannedRight(draft.isClickGuideHardPannedRight);
    props.setAudioLatencyOffsetMs?.(draft.audioLatencyOffsetMs);
    props.setMixerMutes(draft.mixerMutes);
    props.setMixerSolos(draft.mixerSolos);
    if (props.audioSource !== draft.audioSource) props.onAudioSourceChange?.(draft.audioSource);
    setInitialDraft(draft);
    closeWithoutApplying();
  };

  const alternateMD = onlineUsers.find(u => u.isMD && u.id !== localPresenceUser?.id);
  const isMDActive = localPresenceUser?.isMD;

  // Active state colors based on dark mode design
  const btnActive = "bg-[#2563eb] text-white shadow-md font-bold";
  const btnInactive = "text-on-surface-variant hover:text-on-surface font-semibold";

  return (
    <div data-shortcuts-disabled="true" className={`fixed inset-0 z-[200000] flex items-end sm:items-center justify-center select-none transition-opacity duration-250 ${isClosing ? "opacity-0" : "animate-in fade-in"} bg-surface text-on-surface font-sans`}>
      {/* Clickable Backdrop */}
      <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" onClick={triggerClose} />
      
      <div 
        className="bg-surface-container-low w-full sm:max-w-md max-h-[90vh] sm:max-h-[85vh] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col relative z-10 animate-in slide-in-from-bottom-full duration-300 border border-outline-variant/30"
        style={{ 
          transform: isClosing ? 'translateY(100vh)' : (dragY > 0 ? `translateY(${dragY}px)` : undefined), 
          transition: isClosing || dragY === 0 ? 'transform 0.25s cubic-bezier(0.32, 0.72, 0, 1)' : 'none' 
        }}
      >
        {/* DRAGGABLE HEADER */}
        <div 
          className="flex-shrink-0 relative flex items-center justify-center pt-5 pb-4 px-4 touch-none cursor-grab active:cursor-grabbing"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          <div className="absolute top-2 left-1/2 -translate-x-1/2 w-10 h-1 bg-surface-container-highest rounded-full sm:hidden" />
          <button type="button" onClick={triggerClose} className="absolute left-4 w-8 h-8 rounded-full bg-surface-container-highest text-on-surface flex items-center justify-center hover:bg-surface-bright transition-colors cursor-pointer border border-outline-variant/30">
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
          
          <h2 className="text-[18px] font-extrabold text-on-surface tracking-tight">Preferences</h2>

          {props.isRecording && (
            <div className={`absolute right-4 flex items-center gap-1.5 px-2.5 py-1 rounded-lg border shadow-sm ${props.isPaused ? 'bg-amber-900/40 border-amber-500/50' : 'bg-error/20 border-error/50'}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${props.isPaused ? 'bg-amber-500' : 'bg-error animate-pulse shadow-[0_0_8px_rgba(255,180,171,0.6)]'}`} />
              <span className={`text-[10px] font-mono font-black tabular-nums tracking-tight ${props.isPaused ? 'text-amber-400' : 'text-error'}`}>{elapsedStr}</span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1 border-b border-outline-variant/20 bg-surface-container-low px-4 py-2">
          {(["audio", "display", "advanced"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`rounded-lg py-2 text-xs font-black capitalize transition-colors ${
                activeTab === tab ? "bg-primary text-on-primary" : "text-on-surface-variant hover:bg-surface-container-high"
              }`}
            >
              {tab === "advanced" ? "Advanced" : tab}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6 custom-scrollbar pb-12">
          
          {activeTab === "audio" && (
            <>
          {/* ======================================= */}
          {/* PERFORMANCE AUTHORIZATION & MIXER       */}
          {/* ======================================= */}
          <div className="flex flex-col gap-3">
            <span className="text-[15px] font-extrabold text-on-surface tracking-tight">
              {isSoloMode ? "Audio & Mixer" : "Performance Authorization"}
            </span>
            <div className="w-full bg-surface-container rounded-xl p-3 flex flex-col gap-3 shadow-sm border border-outline-variant/20">
              {!isSoloMode && (
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-3">
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${isMDActive ? 'bg-primary-container text-primary' : alternateMD ? 'bg-surface-container-highest text-on-surface-variant' : 'bg-surface-container-high text-secondary'}`}>
                      <span className="material-symbols-outlined text-[20px]">{isMDActive ? "verified_user" : alternateMD ? "lock" : "stop_circle"}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-[13px] text-on-surface font-bold">{isMDActive ? "You are Music Director" : alternateMD ? `MD Mode Active (${alternateMD.name})` : "Take MD Control"}</span>
                      <span className="text-[11px] text-on-surface-variant">Master tempo & cue override</span>
                    </div>
                  </div>
                  
                  {/* Toggle Switch */}
                  <button 
                    onClick={handleToggleMusicDirectorMode} 
                    disabled={!!alternateMD}
                    className={`relative inline-flex h-7 w-12 items-center rounded-full p-0.5 transition-colors focus:outline-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${isMDActive ? 'bg-[#2563eb]' : 'bg-surface-container-highest'}`} 
                    type="button"
                  >
                    <span className={`inline-block h-6 w-6 transform rounded-full bg-white transition-transform duration-200 ease-in-out shadow-sm ${isMDActive ? 'translate-x-5' : 'translate-x-0 bg-outline'}`}></span>
                  </button>
                </div>
              )}

              <button 
                type="button" 
                onClick={() => setIsMixerOpen(true)}
                className="w-full py-3 px-3 bg-surface-container-high hover:bg-surface-bright active:scale-[0.98] transition-all rounded-lg flex items-center justify-between shadow-inner border border-outline-variant/30 cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[18px] text-secondary">tune</span>
                  <span className="text-[10px] uppercase tracking-widest font-black text-on-surface">Open Stage Mixer</span>
                </div>
                <span className="material-symbols-outlined text-[18px] text-on-surface-variant">chevron_right</span>
              </button>
              {props.onAudioSourceChange && <div className="grid grid-cols-2 gap-1 rounded-lg border border-outline-variant/20 bg-surface-container p-1" role="group" aria-label="Audio source">
                <button type="button" aria-pressed={draft.audioSource === "youtube"} aria-disabled={!isOnline}
                  className={`rounded-md py-2 text-xs ${draft.audioSource !== "local" ? btnActive : btnInactive} ${!isOnline ? "opacity-50 cursor-not-allowed" : ""}`}
                  onClick={() => isOnline ? updateDraft("audioSource", "youtube") : openNoConnectionModal("YouTube playback")}>YouTube</button>
                <button type="button" aria-pressed={draft.audioSource === "local"} className={`rounded-md py-2 text-xs ${draft.audioSource === "local" ? btnActive : btnInactive}`}
                  onClick={() => updateDraft("audioSource", "local")}>Local / Stems</button>
              </div>}
            </div>
          </div>
            </>
          )}

          {activeTab === "display" && (
            <>
          {/* ======================================= */}
          {/* DISPLAY OPTIONS                         */}
          {/* ======================================= */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-extrabold text-on-surface tracking-tight">Display Options</span>
              <span className="text-[11px] font-bold text-secondary flex items-center gap-1.5 bg-secondary-container/10 px-2 py-0.5 rounded-md border border-secondary/20 shadow-sm">
                <span className="w-1.5 h-1.5 rounded-full bg-secondary animate-ping"></span> Glance Opt
              </span>
            </div>
            
            <div className="space-y-3">
              <div className="flex flex-col gap-1.5">
                <label className="text-[11px] font-bold text-on-surface-variant">Chord Notation</label>
                <div className="grid grid-cols-2 p-1 bg-surface-container rounded-lg gap-1 border border-outline-variant/20">
                  <button onClick={() => setShowChords(true)} className={`py-2 rounded-md text-[12px] transition-all ${showChords ? btnActive : btnInactive}`}>Show</button>
                  <button onClick={() => setShowChords(false)} className={`py-2 rounded-md text-[12px] transition-all ${!showChords ? btnActive : btnInactive}`}>Hide</button>
                </div>
              </div>
              
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold text-on-surface-variant">Chord Format</label>
                  <span className="px-1.5 py-0.5 rounded text-[8px] font-black bg-secondary/15 text-secondary uppercase tracking-widest">Experimental</span>
                </div>
                <div className="grid grid-cols-2 p-1 bg-surface-container rounded-lg gap-1 border border-outline-variant/20">
                  <button onClick={() => setChordFormat("Key")} className={`py-2 rounded-md text-[12px] transition-all ${chordFormat === "Key" ? btnActive : btnInactive}`}>Key</button>
                  <button onClick={() => setChordFormat("Numbers")} className={`py-2 rounded-md text-[12px] transition-all ${chordFormat === "Numbers" ? btnActive : btnInactive}`}>Numbers</button>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold text-on-surface-variant">View Mode</label>
                  <span className="px-1.5 py-0.5 rounded text-[8px] font-black bg-tertiary/15 text-tertiary uppercase tracking-widest">Experimental</span>
                </div>
                <div className="grid grid-cols-4 p-1 bg-surface-container rounded-lg gap-1 border border-outline-variant/20">
                  <button onClick={() => { setIsZenMode?.(false); setIsLyricsMode?.(false); setIsTracksMode(false); setIsSimplifiedMode(false); }} className={`py-2 rounded-md text-[12px] transition-all ${!isSimplifiedMode && !isLyricsMode && !isZenMode && !isTracksMode ? btnActive : btnInactive}`}>Sheet</button>
                  <button onClick={() => { setIsZenMode?.(false); setIsLyricsMode?.(false); setIsTracksMode(false); setIsSimplifiedMode(true); }} className={`py-2 rounded-md text-[12px] transition-all ${isSimplifiedMode && !isLyricsMode && !isZenMode && !isTracksMode ? btnActive : btnInactive}`}>Stack</button>
                  <button onClick={() => { setIsZenMode?.(false); setIsLyricsMode?.(false); setIsSimplifiedMode(false); setIsTracksMode(true); }} className={`py-2 rounded-md text-[12px] transition-all ${isTracksMode && !isLyricsMode && !isZenMode ? btnActive : btnInactive}`}>Tracks</button>
                  <button onClick={() => { setIsZenMode?.(false); setIsTracksMode(false); setIsSimplifiedMode(false); setIsLyricsMode?.(true); }} className={`py-2 rounded-md text-[12px] transition-all ${isLyricsMode ? btnActive : btnInactive}`}>Lyrics</button>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[11px] font-bold text-on-surface-variant">Line Spacing</label>
                <div className="grid grid-cols-3 p-1 bg-surface-container rounded-lg gap-1 border border-outline-variant/20">
                  {([ { label: "Compact", spacing: 16 }, { label: "Comfort", spacing: 24 }, { label: "Spacious", spacing: 32 } ]).map((preset) => (
                    <button key={preset.label} onClick={() => setLineSpacing(preset.spacing)} className={`py-2 rounded-md text-[12px] transition-all ${lineSpacing === preset.spacing ? btnActive : btnInactive}`}>
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[11px] font-bold text-on-surface-variant">Lyrics Size</label>
                <div className="grid grid-cols-4 p-1 bg-surface-container rounded-lg gap-1 border border-outline-variant/20">
                  {([ { label: "Small", size: 14 }, { label: "Medium", size: 16 }, { label: "Large", size: 20 }, { label: "Huge", size: 24 } ]).map((preset) => (
                    <button key={preset.label} onClick={() => setLyricsFontSize(preset.size)} className={`py-2 rounded-md text-[11px] transition-all ${lyricsFontSize === preset.size ? btnActive : btnInactive}`}>
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
            </>
          )}

          {activeTab === "advanced" && (
            <>
          {/* ======================================= */}
          {/* STAGE AUTOMATION & SYNC                 */}
          {/* ======================================= */}
          <div className="flex flex-col gap-3">
            <span className="text-[15px] font-extrabold text-on-surface tracking-tight">Stage Automation & Sync</span>
            <div className="w-full bg-surface-container rounded-xl p-3 flex flex-col gap-3 shadow-sm border border-outline-variant/20">
              
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-3">
                  <span className="material-symbols-outlined text-[20px] text-secondary">motion_photos_auto</span>
                  <div className="flex flex-col">
                    <span className="text-[13px] text-on-surface font-bold">Auto-scroll with Metronome</span>
                    <span className="text-[11px] text-on-surface-variant">Sync sheet to active beat</span>
                  </div>
                </div>
                <button 
                  onClick={() => setIsMetronomeSoundEnabled(!isMetronomeSoundEnabled)} 
                  className={`relative inline-flex h-7 w-12 items-center rounded-full p-0.5 transition-colors focus:outline-none cursor-pointer ${isMetronomeSoundEnabled ? 'bg-[#2563eb]' : 'bg-surface-container-highest'}`} 
                  type="button"
                >
                  <span className={`inline-block h-6 w-6 transform rounded-full bg-white transition-transform duration-200 ease-in-out shadow-sm ${isMetronomeSoundEnabled ? 'translate-x-5' : 'translate-x-0 bg-outline'}`}></span>
                </button>
              </div>

              {activeSong?.youtube_url && activeSong?.youtube_sync_offset_ms !== undefined && (
                <div className="flex items-center justify-between px-1 pt-2 border-t border-outline-variant/10">
                  <div className="flex items-center gap-3">
                    <span className="material-symbols-outlined text-[20px] text-primary">smart_display</span>
                    <div className="flex flex-col">
                      <span className="text-[13px] text-on-surface font-bold">YouTube Telemetry Sync</span>
                      <span className="text-[11px] text-on-surface-variant">
                        {isMDActive
                          ? "Use playback start to anchor the shared metronome"
                          : alternateMD
                            ? "Only the Music Director's device loads the backing track"
                            : "Only the Music Director can enable this"}
                      </span>
                    </div>
                  </div>
                  <button 
                    disabled={isOnline && !isMDActive}
                    aria-disabled={!isOnline || !isMDActive}
                    onClick={() => !isOnline ? openNoConnectionModal("YouTube sync") : setIsYoutubeSyncEnabled(!isYoutubeSyncEnabled)}
                    className={`relative inline-flex h-7 w-12 items-center rounded-full p-0.5 transition-colors focus:outline-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${isYoutubeSyncEnabled && draft.audioSource !== "local" ? 'bg-[#2563eb]' : 'bg-surface-container-highest'}`}
                    type="button"
                  >
                    <span className={`inline-block h-6 w-6 transform rounded-full bg-white transition-transform duration-200 ease-in-out shadow-sm ${isYoutubeSyncEnabled && draft.audioSource !== "local" ? 'translate-x-5' : 'translate-x-0 bg-outline'}`}></span>
                  </button>
                </div>
              )}

              {!isSoloMode && setIsRecordModalOpen && (
                <button
                  type="button"
                  onClick={() => { triggerClose(); setIsRecordModalOpen(true); }}
                  className="w-full flex items-center justify-between px-1 pt-2 border-t border-outline-variant/10 text-left"
                >
                  <span className="flex items-center gap-3">
                    <span className="material-symbols-outlined text-[20px] text-error">mic</span>
                    <span className="flex flex-col">
                      <span className="text-[13px] font-bold text-on-surface">Rehearsal Telemetry</span>
                      <span className="text-[11px] text-on-surface-variant">
                        {props.isRecording
                          ? props.isPaused ? "Rehearsal paused" : "Rehearsal in progress"
                          : "View rehearsal session log"}
                      </span>
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    {props.isRecording && (
                      <span className={`font-mono text-xs font-bold tabular-nums ${props.isPaused ? "text-amber-500" : "text-error"}`}>
                        {elapsedStr}
                      </span>
                    )}
                    <span className="material-symbols-outlined text-[18px] text-outline">chevron_right</span>
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  props.midiSetup.setSetupOpen(true);
                  setIsMidiSetupOpen(true);
                }}
                className="w-full flex items-center justify-between border-t border-outline-variant/10 px-1 pt-3 text-left"
              >
                <span className="flex items-center gap-3">
                  <span className="material-symbols-outlined text-[20px] text-primary">piano</span>
                  <span className="flex flex-col">
                    <span className="text-[13px] font-bold text-on-surface">MIDI Setup</span>
                    <span className="text-[11px] text-on-surface-variant">Pair a controller and learn controls</span>
                  </span>
                </span>
                <span className="material-symbols-outlined text-[18px] text-outline">chevron_right</span>
              </button>

            </div>
          </div>

          {/* ======================================= */}
          {/* ACTIONS & EDITING                       */}
          {/* ======================================= */}
          <div className="flex flex-col gap-3">
            <span className="text-[15px] font-extrabold text-on-surface tracking-tight">Setlist Actions</span>
            <div className="bg-surface-container border border-outline-variant/20 rounded-xl overflow-hidden shadow-sm divide-y divide-outline-variant/10">
              
              {canEditSong && activeSong && (
                <button type="button" disabled={isOnline && isPlayingFlow} aria-disabled={!isOnline || isPlayingFlow} onClick={() => { if (!isOnline) { openNoConnectionModal("Editing an arrangement"); return; } triggerClose(); router.push(toAppPath(`/songs/${activeSong.id}/edit`)); }} className={`w-full py-4 px-4 flex justify-between items-center hover:bg-surface-container-high transition-colors disabled:opacity-40 cursor-pointer ${!isOnline ? "opacity-50 cursor-not-allowed" : ""}`}>
                  <div className="flex items-center gap-3">
                    <span className="material-symbols-outlined text-[20px] text-primary">edit_document</span>
                    <span className="text-[13px] font-bold text-on-surface">Edit Song</span>
                  </div>
                  <span className="material-symbols-outlined text-[18px] text-outline">chevron_right</span>
                </button>
              )}
              <button disabled={isPlayingFlow} onClick={() => { triggerClose(); handleOpenTransposerModal(); }} className="w-full py-4 px-4 flex justify-between items-center hover:bg-surface-container-high transition-colors disabled:opacity-40 cursor-pointer">
                <div className="flex items-center gap-3">
                  <span className="material-symbols-outlined text-[20px] text-primary">piano</span>
                  <span className="text-[13px] font-bold text-on-surface">Transpose Key</span>
                </div>
                <span className="material-symbols-outlined text-[18px] text-outline">chevron_right</span>
              </button>
              <button id="open-structure-editor" disabled={isOnline && isPlayingFlow} aria-disabled={!isOnline || isPlayingFlow} onClick={() => { if (!isOnline) { openNoConnectionModal("Editing a setlist arrangement"); return; } triggerClose(); setIsStructureModalOpen(true); }} className={`w-full py-4 px-4 flex justify-between items-center hover:bg-surface-container-high transition-colors disabled:opacity-40 cursor-pointer ${!isOnline ? "opacity-50 cursor-not-allowed" : ""}`}>
                <div className="flex items-center gap-3">
                  <span className="material-symbols-outlined text-[20px] text-primary">view_stream</span>
                  <span className="text-[13px] font-bold text-on-surface">Edit Structure</span>
                </div>
                <span className="material-symbols-outlined text-[18px] text-outline">chevron_right</span>
              </button>
            </div>
          </div>
            </>
          )}

          <div className="pt-2 flex flex-col gap-2">
            <button onClick={applyChanges} disabled={!isDirty} className="w-full py-3.5 px-4 bg-[#2563eb] hover:bg-blue-700 disabled:opacity-40 active:scale-[0.98] rounded-xl flex items-center justify-center gap-2 shadow-[0_4px_20px_rgba(37,99,235,0.4)] transition-all cursor-pointer border border-blue-500" type="button">
              <span className="material-symbols-outlined text-[20px] text-white">check_circle</span>
              <span className="text-[15px] text-white font-extrabold tracking-tight">Apply Settings</span>
            </button>
            <p className="text-center font-label-sm text-[10px] text-on-surface-variant">Changes are saved to your account after you apply them.</p>
          </div>

        </div>
      </div>

      {showApplyConfirm && (
        <div className="fixed inset-0 z-[220000] flex items-center justify-center bg-black/70 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="apply-settings-title" className="w-full max-w-xs rounded-2xl border border-outline-variant/30 bg-surface-container p-5 shadow-2xl">
            <h3 id="apply-settings-title" className="text-base font-black text-on-surface">Apply These Changes?</h3>
            <p className="mt-2 text-xs leading-relaxed text-on-surface-variant">Your previous settings remain active until you confirm.</p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button type="button" onClick={closeWithoutApplying} className="rounded-xl border border-outline-variant/30 px-4 py-2.5 text-xs font-black text-on-surface">No</button>
              <button type="button" onClick={applyChanges} className="rounded-xl bg-primary px-4 py-2.5 text-xs font-black text-on-primary">Yes</button>
            </div>
          </div>
        </div>
      )}

      <VolumeMixerModal
        loadedStems={props.loadedStems}
        isOpen={isMixerOpen} 
        audioSource={draft.audioSource}
        multitrack={props.multitrack}
        songId={props.songId}
        songTitle={props.songTitle}
        userId={props.userId}
        midiBindings={props.midiBindings}
        learningActionId={props.learningActionId}
        onStartMidiLearn={props.onStartMidiLearn}
        onClearMidiBinding={props.onClearMidiBinding}
        onApplySmcStemPreset={props.onApplySmcStemPreset}
        onStemsChanged={props.onStemsChanged}
        isStemsLoading={props.isStemsLoading}
        midiError={props.midiError}
        onClose={() => setIsMixerOpen(false)}
        localClickVolume={localClickVolume} 
        setLocalClickVolume={setLocalClickVolume}
        guideVolume={guideVolume}
        setGuideVolume={setGuideVolume}
        youtubeVolume={youtubeVolume} 
        setYoutubeVolume={setYoutubeVolume}
        mixerMutes={mixerMutes}
        setMixerMutes={setMixerMutes}
        mixerSolos={mixerSolos}
        setMixerSolos={setMixerSolos}
        isClickGuideHardPannedRight={draft.isClickGuideHardPannedRight}
        setIsClickGuideHardPannedRight={(value) => {
          updateLive("isClickGuideHardPannedRight", value);
          props.setIsClickGuideHardPannedRight(value);
        }}
        onNoStemsFallbackToYoutube={props.onNoStemsFallbackToYoutube}
        metronomeSoundType={metronomeSoundType}
        setMetronomeSoundType={setMetronomeSoundType}
      />
      {isMidiSetupOpen && props.midiSetup && (
        <UnifiedMidiSettingsModal
          mode="live"
          {...props.midiSetup}
          audioSource={draft.audioSource}
          onApplySmcStemPreset={props.onApplySmcStemPreset}
          onClose={() => {
            props.midiSetup.setSetupOpen(false);
            setIsMidiSetupOpen(false);
          }}
        />
      )}
    </div>
  );
}