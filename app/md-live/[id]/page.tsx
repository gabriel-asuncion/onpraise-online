"use client";

import React, { useEffect, useState, useRef, useCallback, useMemo } from "react";
import { useRouter, useParams } from "next/navigation";
import { createClient } from "../../../utils/supabase/client";
import { useEngine } from "../../context/EngineContext";
import { useOnlineStatus } from "../../context/NetworkContext";
import { useWebAudioEngine } from "../../setlists/[id]/live/hooks/useWebAudioEngine";
import { useHardPanRightPreference } from "../../setlists/[id]/live/hooks/useLocalPreferences";
import { useMultitrackEngine } from "../../../hooks/useMultitrackEngine";
import { extractYoutubeVideoId, useYouTubeSync } from "../../setlists/[id]/live/hooks/useYouTubeSync";
import {
  useMdLiveHardwareClock,
  type MDTrack,
  type MDTrackSequenceItem,
} from "./hooks/useMdLiveHardwareClock";
import {
  useKeyboardMidiControls,
  type ControlActionId,
  type MixerLedActionId,
} from "../../setlists/[id]/live/hooks/useKeyboardMidiControls";
import { STEM_MIDI_ACTION_GROUPS } from "../../setlists/[id]/live/hooks/midiProfiles";
import { groupStemSlots } from "../../../lib/stem-slots";
import {
  findSongAudioFiles,
  getLinkedFallbackFolderName,
  getSavedAudioFolderHandle,
  getSongAudioStems,
  inferStemRole,
  isDirectoryHandlePickerSupported,
  pickAndSaveRootAudioFolder,
  preloadLibraryStemsFromDirectoryHandle,
  preloadLibraryStemsFromFileList,
  removeSongAudioStem,
  saveLinkedFallbackFolderName,
  saveSongAudioStem,
  saveStemsZipToLinkedFolderOrDownloads,
  verifyFolderPermission,
  type AudioDirectoryHandle,
  type StemRole,
  type StoredAudioStem,
} from "../../../lib/offline-audio";
import {
  downloadPublicDriveStemFile,
  findMatchingDriveStemFiles,
  formatDriveFileSize,
  isGoogleDriveConfigured,
  listPublicDriveStems,
  type DriveDownloadProgress,
  type DriveStemFile,
} from "../../../lib/google-drive-stems";
import { extractAudioFilesFromZip, isZipFile } from "../../../lib/zip-audio";
import MidiProfileSwitcher from "../../components/MidiProfileSwitcher";

// ============================================================================
// AUDIO ASSETS & CONSTANTS
// ============================================================================
const MASTER_NORMAL_CUES = [
  { id: "Intro", label: "Intro", file: "Intro.wav", color: "text-emerald-400", tag: "OPEN" },
  { id: "Verse 1", label: "Verse 1", file: "Verse 1.wav", color: "text-sky-400", tag: "VERSE" },
  { id: "Verse 2", label: "Verse 2", file: "Verse 2.wav", color: "text-sky-400", tag: "VERSE" },
  { id: "Verse 3", label: "Verse 3", file: "Verse 3.wav", color: "text-sky-400", tag: "VERSE" },
  { id: "Verse 4", label: "Verse 4", file: "Verse 4.wav", color: "text-sky-400", tag: "VERSE" },
  { id: "Pre Chorus", label: "Pre Chorus", file: "Pre Chorus.wav", color: "text-orange-400", tag: "LIFT" },
  { id: "Chorus", label: "Chorus", file: "Chorus.wav", color: "text-orange-500", tag: "ANTHEM" },
  { id: "Refrain", label: "Refrain", file: "Refrain.wav", color: "text-amber-400", tag: "HOOK" },
  { id: "Bridge", label: "Bridge", file: "Bridge.wav", color: "text-blue-400", tag: "BUILD" },
  { id: "Instrumental", label: "Instrumental", file: "Instrumental.wav", color: "text-emerald-500", tag: "INST" },
  { id: "Interlude", label: "Interlude", file: "Interlude.wav", color: "text-teal-400", tag: "FLOW" },
  { id: "Turnaround", label: "Turnaround", file: "Turnaround.wav", color: "text-lime-400", tag: "TURN" },
  { id: "Tag", label: "Tag", file: "tag.wav", color: "text-cyan-400", tag: "TAG" },
  { id: "Outro", label: "Outro", file: "Outro.wav", color: "text-purple-400", tag: "OUTRO" },
  { id: "Ending", label: "Ending", file: "Ending.wav", color: "text-rose-400", tag: "END" },
  { id: "Ad Lib", label: "Ad Lib", file: "Ad Lib.wav", color: "text-pink-400", tag: "FREE" },
  { id: "Vamp", label: "Vamp", file: "Vamp.wav", color: "text-indigo-400", tag: "LOOP" },
  { id: "Breakdown", label: "Breakdown", file: "Breakdown.wav", color: "text-cyan-400", tag: "DROP" },
  { id: "Build", label: "Build", file: "Build.wav", color: "text-blue-400", tag: "SWELL" },
  { id: "Solo", label: "Solo", file: "Solo.wav", color: "text-yellow-400", tag: "SOLO" },
  { id: "Acapella", label: "Acapella", file: "Acapella.wav", color: "text-zinc-400", tag: "VOX" },
  { id: "Post Chorus", label: "Post Chorus", file: "Post Chorus.wav", color: "text-orange-300", tag: "POST" },
];

const MASTER_DYNAMIC_CUES = [
  { id: "D_Next Song", label: "Next Song", file: "count_4.wav", color: "text-purple-400", tag: "TRANSITION" },
  { id: "D_All In", label: "All In", file: "D_All In.wav", color: "text-red-400", tag: "FULL BAND" },
  { id: "D_Bass", label: "Bass", file: "D_Bass.wav", color: "text-sky-400", tag: "LOW END" },
  { id: "D_Big Ending", label: "Big Ending", file: "D_Big Ending.wav", color: "text-amber-400", tag: "CLIMAX" },
  { id: "D_Break", label: "Break", file: "D_Break.wav", color: "text-cyan-400", tag: "CUT" },
  { id: "D_Build", label: "Build", file: "D_Build.wav", color: "text-blue-400", tag: "CRESCENDO" },
  { id: "D_Drums In", label: "Drums In", file: "D_Drums In.wav", color: "text-emerald-400", tag: "GROOVE" },
  { id: "D_Drums", label: "Drums", file: "D_Drums.wav", color: "text-emerald-400", tag: "KIT" },
  { id: "D_Hits", label: "Hits", file: "D_Hits.wav", color: "text-orange-400", tag: "ACCENTS" },
  { id: "D_Hold", label: "Hold", file: "D_Hold.wav", color: "text-violet-400", tag: "RING OUT" },
  { id: "D_Key Change Down", label: "Key Down", file: "D_Key Change Down.wav", color: "text-rose-400", tag: "MOD -" },
  { id: "D_Key Change Up", label: "Key Up", file: "D_Key Change Up.wav", color: "text-emerald-400", tag: "MOD +" },
  { id: "D_Keys", label: "Keys", file: "D_Keys.wav", color: "text-indigo-400", tag: "PAD / PIANO" },
  { id: "D_Last Time", label: "Last Time", file: "D_Last Time.wav", color: "text-amber-400", tag: "FINAL" },
  { id: "D_Slowly Build", label: "Slow Build", file: "D_Slowly Build.wav", color: "text-blue-400", tag: "GRADUAL" },
  { id: "D_Softly", label: "Softly", file: "D_Softly.wav", color: "text-teal-400", tag: "DYNAMICS" },
  { id: "D_Swell", label: "Swell", file: "D_Swell.wav", color: "text-purple-400", tag: "WASH" },
  { id: "D_Worship Freely", label: "Worship Free", file: "D_Worship Freely.wav", color: "text-cyan-400", tag: "SPONTANEOUS" },
];

const ALL_CUES = [...MASTER_NORMAL_CUES, ...MASTER_DYNAMIC_CUES];
const COUNT_CUES = ["count_1", "count_2", "count_3", "count_4"];

const DEFAULT_PAGE_1 = ["Intro", "Verse 1", "Verse 2", "Pre Chorus", "Chorus", "Bridge", "Instrumental", "Tag", "Outro"];
const DEFAULT_PAGE_2 = MASTER_DYNAMIC_CUES.map((cue) => cue.id);

function mergeAllDynamicCueIds(savedPads?: string[] | null): string[] {
  const validIds = new Set(MASTER_DYNAMIC_CUES.map((c) => c.id));
  const ordered: string[] = [];
  if (Array.isArray(savedPads)) {
    for (const id of savedPads) {
      if (validIds.has(id) && !ordered.includes(id)) {
        ordered.push(id);
      }
    }
  }
  for (const cue of MASTER_DYNAMIC_CUES) {
    if (!ordered.includes(cue.id)) {
      ordered.push(cue.id);
    }
  }
  return ordered;
}

const STEM_ROLE_OPTIONS: { value: StemRole; label: string }[] = [
  { value: "track", label: "Backing Track" },
  { value: "drums", label: "Drums" },
  { value: "bass", label: "Bass" },
  { value: "keys", label: "Keys" },
  { value: "guitars", label: "Guitars" },
  { value: "vocals", label: "Vocals" },
  { value: "guide", label: "Guide" },
  { value: "other", label: "Other" },
];

const MD_LIVE_MIDI_SECTIONS: Array<{
  key: string;
  title: string;
  subtitle?: string;
  actions: Array<{ id: ControlActionId; label: string; hint: string; isFader?: boolean }>;
}> = [
  {
    key: "transport",
    title: "Transport & Track Navigation",
    actions: [
      { id: "playStop", label: "Play / Stop", hint: "Space" },
      { id: "stopAndReturn", label: "Stop & Rewind to Bar 1", hint: "Button" },
      { id: "previousSong", label: "Previous Track", hint: ", / <" },
      { id: "nextSong", label: "Next Track / Queue Next Song", hint: ". / >" },
      { id: "previousSection", label: "Previous Sequence Cue", hint: "; / :" },
      { id: "nextSection", label: "Next Sequence Cue", hint: "' / \"" },
      { id: "clickPattern", label: "Toggle Loop / Hold Section", hint: "Button" },
      { id: "clickSpeed", label: "Switch Pad Bank (Bank 1 / 2)", hint: "Button" },
    ],
  },
  {
    key: "handsoff",
    title: "Hands-Off Custom Track & Cue Builder",
    subtitle: "Control tempo and build/edit automated sequence cues directly from your SMC Mixer or MIDI controller.",
    actions: [
      { id: "transpose", label: "Hands-Off Tap Tempo (Tap BPM)", hint: "Button / Pad" },
      { id: "resetTranspose", label: "Add Cue to Sequence", hint: "Button / Pad" },
      { id: "timelineZoom", label: "Cycle Active Cue Section", hint: "Button / Encoder" },
      { id: "jogScrub", label: "Cue Measures (+1 Bar / Encoder)", hint: "Button / Encoder" },
      { id: "clickOffset", label: "Cue Beats (+1 Beat / Encoder)", hint: "Button / Encoder" },
    ],
  },
  {
    key: "shared",
    title: "Click & Guide (Strips 1–2)",
    actions: [
      { id: "clickVolume", label: "Click Level", hint: "Fader 1", isFader: true },
      { id: "clickMute", label: "Click Mute", hint: "Button" },
      { id: "clickSolo", label: "Click Solo", hint: "Button" },
      { id: "guideVolume", label: "Guide Level", hint: "Fader 2", isFader: true },
      { id: "guideMute", label: "Guide Mute", hint: "Button" },
      { id: "guideSolo", label: "Guide Solo", hint: "Button" },
      { id: "clickSound", label: "Cycle Click Sound", hint: "Button" },
    ],
  },
  {
    key: "youtube",
    title: "YouTube Backing Track",
    actions: [
      { id: "youtubeVolume", label: "YouTube Level", hint: "Fader", isFader: true },
      { id: "youtubeMute", label: "YouTube Mute", hint: "Button" },
      { id: "youtubeSolo", label: "YouTube Solo", hint: "Button" },
      { id: "youtubeSync", label: "YouTube Sync Toggle", hint: "Button" },
    ],
  },
];

interface StemChannelRow {
  stem: StoredAudioStem;
  folder: boolean;
  volume: number;
  muted: boolean;
  solo: boolean;
}

function formatSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function MDLiveStudioPage() {
  const router = useRouter();
  const params = useParams();
  const projectId = params?.id as string;

  const supabase = useMemo(() => createClient(), []);
  const { realUserId } = useEngine();
  const { isOnline, openNoConnectionModal } = useOnlineStatus();
  const {
    initAudioContext,
    fetchAndDecodeAudio,
    playZeroLatencyAudio,
    getAudioContext,
    setAudioPanRight,
    cancelFutureAudio,
  } = useWebAudioEngine();

  // ============================================================================
  // STATE MANAGEMENT
  // ============================================================================
  const [mounted, setMounted] = useState(false);
  const [mobileTab, setMobileTab] = useState<"pads" | "sequence">("pads");
  const [projectTitle, setProjectTitle] = useState("Loading...");
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [tracks, setTracks] = useState<MDTrack[]>([]);
  const [activeTrackId, setActiveTrackId] = useState<string>("");
  const [isSaving, setIsSaving] = useState(false);

  // Manual Pad Engine States
  const [activePadPage, setActivePadPage] = useState<1 | 2>(1);
  const [isClickOnlyMode, setIsClickOnlyMode] = useState(false);
  const [page1Pads, setPage1Pads] = useState<string[]>(DEFAULT_PAGE_1);
  const [page2Pads, setPage2Pads] = useState<string[]>(DEFAULT_PAGE_2);
  const [hotSwapTarget, setHotSwapTarget] = useState<{ id: string; page: 1 | 2 } | null>(null);

  // Playback States (visualBeat 0 while stopped so Beat 1 lights up crisply on start)
  const [isPlaying, setIsPlaying] = useState(false);
  const [visualBeat, setVisualBeat] = useState(0);
  const [isCountingIn, setIsCountingIn] = useState(false);
  const [sectionBeats, setSectionBeats] = useState({ current: 0, total: 0 });
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isHolding, setIsHolding] = useState(false);

  // Audio Source (Stems vs YouTube) & 8-Channel Mixer States
  const [audioSource, setAudioSource] = useState<"youtube" | "local">("local");
  const [hasLocalStems, setHasLocalStems] = useState(false);
  const [isYoutubeSyncEnabled, setIsYoutubeSyncEnabled] = useState(true);
  const [isMixerOpen, setIsMixerOpen] = useState(false);
  const [stemsMasterVolume, setStemsMasterVolume] = useState(1);
  const [isStemMasterMuted, setIsStemMasterMuted] = useState(false);
  const [clickVolume, setClickVolume] = useState(0.85);
  const [guideVolume, setGuideVolume] = useState(0.8);
  const [youtubeVolume, setYoutubeVolume] = useState(0.85);
  const [isClickMuted, setIsClickMuted] = useState(false);
  const [isClickSolo, setIsClickSolo] = useState(false);
  const [isGuideMuted, setIsGuideMuted] = useState(false);
  const [isGuideSolo, setIsGuideSolo] = useState(false);
  const [isYoutubeMuted, setIsYoutubeMuted] = useState(false);
  const [isYoutubeSolo, setIsYoutubeSolo] = useState(false);
  const [isHardPanRight, setIsHardPanRight] = useHardPanRightPreference();
  const [clickSound, setClickSound] = useState<"blip" | "bell" | "block" | "glass">("blip");

  // Stems Folder & Google Drive State
  const [stemChannels, setStemChannels] = useState<StemChannelRow[]>([]);
  const [folderState, setFolderState] = useState<"unsupported" | "unlinked" | "reconnect" | "ready">("unsupported");
  const [folderName, setFolderName] = useState("");
  const [stemsBusy, setStemsBusy] = useState(false);
  const [stemsError, setStemsError] = useState<string | null>(null);
  const [stemsStatus, setStemsStatus] = useState<string | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveStemFile[]>([]);
  const [isDriveOpen, setIsDriveOpen] = useState(false);
  const [isListingDrive, setIsListingDrive] = useState(false);
  const [driveSearchQuery, setDriveSearchQuery] = useState("");
  const [driveDownloadingId, setDriveDownloadingId] = useState<string | null>(null);
  const [driveProgress, setDriveProgress] = useState<DriveDownloadProgress | null>(null);
  const [driveStatus, setDriveStatus] = useState<string | null>(null);

  // Interaction States
  const [idleArmedGuideId, setIdleArmedGuideId] = useState<string | null>(null);
  const [queuedGuideId, setQueuedGuideId] = useState<string | null>(null);
  const [dynamicFlashId, setDynamicFlashId] = useState<string | null>(null);
  const [isNextSongQueued, setIsNextSongQueued] = useState(false);

  // Sequence Tracker States
  const [activeSequenceIndex, setActiveSequenceIndex] = useState(0);
  const [queuedSequenceIndex, setQueuedSequenceIndex] = useState<number | null>(null);
  const [idleArmedSequenceIndex, setIdleArmedSequenceIndex] = useState<number | null>(null);

  // Track Wizard States
  const [trackWizardStep, setTrackWizardStep] = useState<"none" | "choice" | "custom" | "database" | "import_prompt">("none");
  const [customTrackTitle, setCustomTrackTitle] = useState("");
  const [customTrackBpm, setCustomTrackBpm] = useState("120");
  const [pendingDbSong, setPendingDbSong] = useState<any>(null);
  const [dbSearchQuery, setDbSearchQuery] = useState("");
  const [dbSearchResults, setDbSearchResults] = useState<any[]>([]);
  const [isSearchingDb, setIsSearchingDb] = useState(false);

  // Tap Tempo States
  const [isTapBpmModalOpen, setIsTapBpmModalOpen] = useState(false);
  const [tapTimestamps, setTapTimestamps] = useState<number[]>([]);

  // Physics-Based Drag Engine States (Mouse + Touch)
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const [swipeTransition, setSwipeTransition] = useState(false);
  const dragStartX = useRef<number | null>(null);
  const dragStartY = useRef<number | null>(null);
  const isDraggingRef = useRef(false);
  const isSwipingRef = useRef(false);

  // Smart Long-Press Engine
  const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  const hasJustLongPressedRef = useRef(false);

  // ============================================================================
  // MULTITRACK STEMS & YOUTUBE BACKING TRACK ENGINES
  // ============================================================================
  const multitrack = useMultitrackEngine(getAudioContext);
  const activeTrack = useMemo(
    () => tracks.find((t) => t.id === activeTrackId) || tracks[0],
    [tracks, activeTrackId],
  );
  const activeStemSongId = activeTrack?.songId || activeTrack?.id || "";

  const activeSongRecord = useMemo(() => {
    if (!activeTrack) return null;
    return {
      id: activeStemSongId,
      title: activeTrack.title,
      tempo: activeTrack.bpm || 120,
      youtube_url: activeTrack.youtubeUrl || null,
      youtube_sync_offset_ms: activeTrack.youtubeSyncOffsetMs || 0,
      original_key: "C",
    } as any;
  }, [activeTrack, activeStemSongId]);

  const setlistSongRecords = useMemo(
    () =>
      tracks.map((t) => ({
        id: t.songId || t.id,
        title: t.title,
        tempo: t.bpm || 120,
        youtube_url: t.youtubeUrl || null,
        youtube_sync_offset_ms: t.youtubeSyncOffsetMs || 0,
        original_key: "C",
      })) as any[],
    [tracks],
  );

  const effectiveClickVolume = isClickMuted || isGuideSolo || isYoutubeSolo ? 0 : clickVolume;
  const effectiveGuideVolume = isGuideMuted || isClickSolo || isYoutubeSolo ? 0 : guideVolume;
  const effectiveYoutubeVolume = isYoutubeMuted || isClickSolo || isGuideSolo ? 0 : youtubeVolume;

  const youtubeVolumeRef = useRef(effectiveYoutubeVolume);
  youtubeVolumeRef.current = effectiveYoutubeVolume;

  const {
    youtubeVideoId,
    isYtBuffering,
    isYtPlayerReady,
    ytPlayerRef,
    isYtPlayerReadyRef,
    isYtBufferingRef,
    selectYoutubeVideoId,
  } = useYouTubeSync({
    activeSong: activeSongRecord,
    setlistSongs: setlistSongRecords,
    youtubeVolumeRef,
    isYoutubeSyncEnabled: isYoutubeSyncEnabled && audioSource === "youtube",
  });

  // ============================================================================
  // STEMS LOADER (LINKED FOLDER, LOCAL FILES/ZIP, & GOOGLE DRIVE)
  // ============================================================================
  const {
    clear: clearMultitrack,
    load: loadMultitrack,
    cancelLoad: cancelMultitrackLoad,
    getEngine: getMultitrackEngine,
  } = multitrack;
  const stemFolderHandleRef = useRef<AudioDirectoryHandle | null>(null);
  const savedFolderHandleRef = useRef<AudioDirectoryHandle | null>(null);
  const stemLoadRevisionRef = useRef(0);
  const stemChannelsRef = useRef<StemChannelRow[]>([]);
  const hiddenFolderFilesRef = useRef<Set<string>>(new Set());
  const stemFileInputRef = useRef<HTMLInputElement>(null);
  const folderFallbackInputRef = useRef<HTMLInputElement>(null);
  const stemsMasterVolumeRef = useRef(stemsMasterVolume);
  stemsMasterVolumeRef.current = stemsMasterVolume;

  const reloadTrackStems = useCallback(
    async (handle: AudioDirectoryHandle | null, revision: number) => {
      const ownerId = realUserId;
      const trackTitle = activeTrack?.title || "";
      if (!ownerId || !activeStemSongId) {
        clearMultitrack();
        stemChannelsRef.current = [];
        setStemChannels([]);
        setHasLocalStems(false);
        return;
      }

      const saved = await getSongAudioStems(ownerId, activeStemSongId);
      const folderFiles = handle ? await findSongAudioFiles(handle, activeStemSongId, trackTitle) : [];
      if (revision !== stemLoadRevisionRef.current) return;

      const previous = new Map(stemChannelsRef.current.map((ch) => [ch.stem.stemId, ch]));
      const next: StemChannelRow[] = saved.map((stem) => ({
        stem,
        folder: false,
        volume: previous.get(stem.stemId)?.volume ?? 1,
        muted: previous.get(stem.stemId)?.muted ?? false,
        solo: previous.get(stem.stemId)?.solo ?? false,
      }));

      for (const file of folderFiles) {
        if (hiddenFolderFilesRef.current.has(file.name) || saved.some((s) => s.fileName === file.name)) continue;
        const stemId = `folder:${file.name}`;
        next.push({
          folder: true,
          volume: previous.get(stemId)?.volume ?? 1,
          muted: previous.get(stemId)?.muted ?? false,
          solo: previous.get(stemId)?.solo ?? false,
          stem: {
            key: `${ownerId}:${activeStemSongId}:${stemId}`,
            ownerId,
            songId: activeStemSongId,
            stemId,
            label: file.name,
            role: inferStemRole(file.name),
            fileName: file.name,
            mimeType: file.type,
            blob: file,
            updatedAt: new Date().toISOString(),
          },
        });
      }

      if (next.length > 0) {
        initAudioContext();
        const loaded = await loadMultitrack(
          next.map(({ stem }) => ({
            id: stem.stemId,
            blob: stem.blob,
            role: stem.role,
            sourceVersion: stem.updatedAt,
          })),
        );
        if (!loaded || revision !== stemLoadRevisionRef.current) return;
        const engine = getMultitrackEngine();
        engine.setMasterVolume(stemsMasterVolumeRef.current);
        for (const ch of next) {
          engine.setStemMix(ch.stem.stemId, { volume: ch.volume, muted: ch.muted, solo: ch.solo });
        }
      } else {
        clearMultitrack();
      }

      stemChannelsRef.current = next;
      setStemChannels(next);
      setHasLocalStems(next.length > 0);
    },
    [
      activeStemSongId,
      activeTrack?.title,
      clearMultitrack,
      getMultitrackEngine,
      initAudioContext,
      loadMultitrack,
      realUserId,
    ],
  );

  useEffect(() => {
    const revision = ++stemLoadRevisionRef.current;
    clearMultitrack();
    stemChannelsRef.current = [];
    hiddenFolderFilesRef.current.clear();

    const initStemsForTrack = async () => {
      setStemsBusy(true);
      setStemsError(null);
      setStemsStatus(null);
      setStemChannels([]);
      setHasLocalStems(false);
      if (!realUserId || !activeStemSongId) {
        setStemsBusy(false);
        return;
      }
      try {
        const supported = isDirectoryHandlePickerSupported();
        const saved = supported ? await getSavedAudioFolderHandle(realUserId) : null;
        if (revision !== stemLoadRevisionRef.current) return;
        const fallbackName = getLinkedFallbackFolderName(realUserId);
        let handle: AudioDirectoryHandle | null = null;
        if (saved) {
          setFolderName(saved.folderName);
          if ((await saved.handle.queryPermission({ mode: "read" })) === "granted") {
            handle = saved.handle;
          }
        } else if (fallbackName) {
          setFolderName(fallbackName);
        }
        if (revision !== stemLoadRevisionRef.current) return;
        savedFolderHandleRef.current = saved?.handle ?? null;
        stemFolderHandleRef.current = handle;
        setFolderState(
          saved
            ? handle
              ? "ready"
              : "reconnect"
            : fallbackName
              ? "ready"
              : "unlinked",
        );
        await reloadTrackStems(handle, revision);
      } catch (err) {
        if (revision === stemLoadRevisionRef.current) {
          setStemsError(err instanceof Error ? err.message : "Could not load local stems.");
        }
      } finally {
        if (revision === stemLoadRevisionRef.current) setStemsBusy(false);
      }
    };

    void initStemsForTrack();
    return () => {
      stemLoadRevisionRef.current += 1;
      cancelMultitrackLoad();
    };
  }, [activeStemSongId, cancelMultitrackLoad, clearMultitrack, realUserId, reloadTrackStems]);

  const handleLinkOrReconnectStemsFolder = async () => {
    if (!realUserId) {
      setStemsError("Sign in first to link your stems folder.");
      return;
    }
    if (!isDirectoryHandlePickerSupported()) {
      folderFallbackInputRef.current?.click();
      return;
    }
    const revision = ++stemLoadRevisionRef.current;
    cancelMultitrackLoad();
    setStemsBusy(true);
    setStemsError(null);
    setStemsStatus(null);
    try {
      let saved = null;
      if (folderState === "reconnect" && savedFolderHandleRef.current) {
        saved = { handle: savedFolderHandleRef.current, folderName: folderName || savedFolderHandleRef.current.name };
      } else {
        try {
          saved = await pickAndSaveRootAudioFolder(realUserId);
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            return;
          }
          if (err instanceof DOMException && err.name === "SecurityError") {
            folderFallbackInputRef.current?.click();
            return;
          }
          throw err;
        }
      }
      const handle = saved.handle;
      if (!(await verifyFolderPermission(handle))) throw new Error("Folder permission was not granted.");
      if (revision !== stemLoadRevisionRef.current) return;
      stemFolderHandleRef.current = handle;
      savedFolderHandleRef.current = handle;
      setFolderName(saved.folderName);
      setFolderState("ready");
      setStemsStatus(`Scanning "${saved.folderName}" & mounting stems...`);
      if (activeStemSongId) {
        const { matchedSongCount } = await preloadLibraryStemsFromDirectoryHandle(
          realUserId,
          handle,
          { id: activeStemSongId, title: activeTrack?.title ?? "" },
        );
        if (revision !== stemLoadRevisionRef.current) return;
        await reloadTrackStems(handle, revision);
        setAudioSource("local");
        setStemsStatus(
          `Folder Linked ("${saved.folderName}") — ${matchedSongCount} song${matchedSongCount === 1 ? "" : "s"} indexed.`,
        );
      } else {
        await reloadTrackStems(handle, revision);
      }
    } catch (err) {
      if (revision === stemLoadRevisionRef.current) {
        setStemsError(err instanceof Error ? err.message : "Could not link folder.");
      }
    } finally {
      if (revision === stemLoadRevisionRef.current) setStemsBusy(false);
    }
  };

  const handleFallbackFolderSelected = async (files: File[]) => {
    if (!files.length) return;
    if (!realUserId || !activeStemSongId) {
      setStemsError("Select a song and sign in first.");
      return;
    }
    const pickedFolderName = files[0]?.webkitRelativePath?.split(/[\\/]/)[0] || "Stems";
    const revision = ++stemLoadRevisionRef.current;
    cancelMultitrackLoad();
    setStemsBusy(true);
    setStemsError(null);
    setStemsStatus(`Scanning "${pickedFolderName}" & preloading stems...`);
    try {
      saveLinkedFallbackFolderName(realUserId, pickedFolderName);
      setFolderName(pickedFolderName);
      setFolderState("ready");
      const { matchedSongCount } = await preloadLibraryStemsFromFileList(
        realUserId,
        files,
        { id: activeStemSongId, title: activeTrack?.title ?? "" },
      );
      if (revision !== stemLoadRevisionRef.current) return;
      await reloadTrackStems(stemFolderHandleRef.current, revision);
      setAudioSource("local");
      setStemsStatus(
        `Folder Linked ("${pickedFolderName}") — ${matchedSongCount} song${matchedSongCount === 1 ? "" : "s"} indexed.`,
      );
    } catch (err) {
      if (revision === stemLoadRevisionRef.current) {
        setStemsError(err instanceof Error ? err.message : "Could not scan selected folder.");
      }
    } finally {
      if (revision === stemLoadRevisionRef.current) setStemsBusy(false);
    }
  };

  const ingestAudioFilesForTrack = async (files: File[]) => {
    if (!files.length || !realUserId || !activeStemSongId) return;
    const revision = ++stemLoadRevisionRef.current;
    cancelMultitrackLoad();
    setStemsBusy(true);
    setStemsError(null);
    try {
      for (const file of files) {
        if (isZipFile(file)) {
          const extracted = await extractAudioFilesFromZip(file);
          for (const item of extracted) {
            const stemId = crypto.randomUUID();
            await saveSongAudioStem({
              key: `${realUserId}:${activeStemSongId}:${stemId}`,
              ownerId: realUserId,
              songId: activeStemSongId,
              stemId,
              label: item.name,
              role: inferStemRole(item.name),
              fileName: item.name,
              mimeType: item.type || "audio/mpeg",
              blob: item,
              updatedAt: new Date().toISOString(),
            });
          }
        } else {
          const stemId = crypto.randomUUID();
          await saveSongAudioStem({
            key: `${realUserId}:${activeStemSongId}:${stemId}`,
            ownerId: realUserId,
            songId: activeStemSongId,
            stemId,
            label: file.name,
            role: inferStemRole(file.name),
            fileName: file.name,
            mimeType: file.type,
            blob: file,
            updatedAt: new Date().toISOString(),
          });
        }
      }
      if (revision === stemLoadRevisionRef.current) {
        await reloadTrackStems(stemFolderHandleRef.current, revision);
        setAudioSource("local");
      }
    } catch (err) {
      if (revision === stemLoadRevisionRef.current) {
        setStemsError(err instanceof Error ? err.message : "Failed to import audio stems.");
      }
    } finally {
      if (revision === stemLoadRevisionRef.current) setStemsBusy(false);
    }
  };

  const handleOpenGoogleDriveStems = async (forceRefresh = false) => {
    if (!isOnline) {
      openNoConnectionModal("Google Drive stems");
      return;
    }
    setIsDriveOpen(true);
    setStemsError(null);
    setDriveStatus(null);
    if (!isGoogleDriveConfigured()) {
      setStemsError(
        "Google Drive Stems folder is not configured. Set NEXT_PUBLIC_GOOGLE_DRIVE_API_KEY and NEXT_PUBLIC_GOOGLE_DRIVE_STEMS_FOLDER_ID.",
      );
      return;
    }
    if (!forceRefresh && driveFiles.length > 0) return;
    setIsListingDrive(true);
    try {
      const files = await listPublicDriveStems();
      setDriveFiles(files);
    } catch (err) {
      setStemsError(err instanceof Error ? err.message : "Could not list Google Drive stems.");
    } finally {
      setIsListingDrive(false);
    }
  };

  const handleDownloadDriveStem = async (file: DriveStemFile) => {
    if (!realUserId || !activeStemSongId) {
      setStemsError("Sign in and select a track before downloading stems.");
      return;
    }
    setDriveDownloadingId(file.id);
    setDriveProgress({ loadedBytes: 0, totalBytes: Number(file.size) || null, percent: 0 });
    setDriveStatus(`Downloading "${file.name}" from Google Drive...`);
    setStemsError(null);
    try {
      const downloaded = await downloadPublicDriveStemFile(file, undefined, setDriveProgress);
      if (isZipFile(downloaded)) {
        setDriveStatus(
          folderState === "ready"
            ? `Extracting stems & saving ZIP to "${folderName || "linked folder"}"...`
            : "Extracting stems & saving ZIP to Downloads...",
        );
        setDriveProgress({ loadedBytes: downloaded.size, totalBytes: downloaded.size, percent: 100 });
        const extracted = await extractAudioFilesFromZip(downloaded);
        const savedTarget = await saveStemsZipToLinkedFolderOrDownloads(
          realUserId,
          [downloaded],
          extracted,
          activeTrack?.title,
        );
        setStemsStatus(
          savedTarget === "linked-folder"
            ? `Saved "${file.name}" to linked folder "${folderName || "Stems"}".`
            : `Saved "${file.name}" to Downloads.`,
        );
        await ingestAudioFilesForTrack(extracted);
      } else {
        await ingestAudioFilesForTrack([downloaded]);
      }
      setIsDriveOpen(false);
      setDriveStatus(null);
    } catch (err) {
      setStemsError(err instanceof Error ? err.message : "Failed to download from Google Drive.");
    } finally {
      setDriveDownloadingId(null);
      setDriveProgress(null);
    }
  };

  useEffect(() => {
    if (!hasLocalStems && youtubeVideoId && isOnline) {
      setAudioSource("youtube");
    } else if (hasLocalStems) {
      setAudioSource("local");
    }
  }, [hasLocalStems, youtubeVideoId, isOnline]);

  useEffect(() => {
    try {
      const engine = getMultitrackEngine();
      const shouldMuteStems = audioSource !== "local" || isStemMasterMuted || isClickSolo || isYoutubeSolo;
      if (engine.isMasterMuted !== shouldMuteStems) {
        engine.toggleMasterMute();
      }
    } catch {}
  }, [audioSource, getMultitrackEngine, isClickSolo, isStemMasterMuted, isYoutubeSolo]);

  // ============================================================================
  // HARDWARE CLOCK, WEB WORKER SCHEDULER & BACKING AUDIO SYNC
  // ============================================================================
  const workspaceContainerRef = useRef<HTMLDivElement | null>(null);
  const tracksRef = useRef<MDTrack[]>(tracks);
  const activeTrackIdRef = useRef<string>(activeTrackId);
  const activeTrackRef = useRef<MDTrack | undefined>(activeTrack);

  useEffect(() => {
    tracksRef.current = tracks;
    activeTrackIdRef.current = activeTrackId;
    activeTrackRef.current = activeTrack;
  }, [tracks, activeTrackId, activeTrack]);

  useEffect(() => {
    setAudioPanRight(isHardPanRight);
  }, [isHardPanRight, setAudioPanRight]);

  const {
    isPlayingRef,
    activeSequenceIndexRef,
    startEngine,
    stopEngine,
    triggerNextSong,
    navigateSequenceStep,
    adjustLiveTempo,
  } = useMdLiveHardwareClock({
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
    activeSequenceIndex,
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
  });

  // ============================================================================
  // DATABASE SYNC ENGINE (FETCH & AUTO-SAVE)
  // ============================================================================
  useEffect(() => {
    if (!projectId) return;
    const fetchProject = async () => {
      const { data, error } = await supabase
        .from("md_live_projects")
        .select("*")
        .eq("id", projectId)
        .single();
      if (!error && data) {
        setProjectTitle(data.title);
        const loadedTracks: MDTrack[] = data.tracks_data || [];
        setTracks(loadedTracks);
        if (loadedTracks.length > 0) {
          setActiveTrackId(loadedTracks[0].id);
        } else {
          setActiveTrackId("");
        }
        if (data.pad_layout_1 && data.pad_layout_1.length > 0) setPage1Pads(data.pad_layout_1);
        setPage2Pads(mergeAllDynamicCueIds(data.pad_layout_2));
      }
    };
    fetchProject();
  }, [projectId, supabase]);

  useEffect(() => {
    if (!mounted || !projectId) return;
    setIsSaving(true);
    const saveTimer = setTimeout(async () => {
      await supabase
        .from("md_live_projects")
        .update({
          tracks_data: tracks,
          title: projectTitle,
          pad_layout_1: page1Pads,
          pad_layout_2: page2Pads,
        })
        .eq("id", projectId);
      setIsSaving(false);
    }, 1500);
    return () => clearTimeout(saveTimer);
  }, [tracks, projectTitle, page1Pads, page2Pads, projectId, mounted, supabase]);

  // ============================================================================
  // AUDIO PRELOADING & LIFECYCLE
  // ============================================================================
  useEffect(() => {
    setMounted(true);
    if (typeof window !== "undefined") {
      MASTER_NORMAL_CUES.forEach((cue) => fetchAndDecodeAudio(`/sound_files/${cue.file}`, cue.id));
      MASTER_DYNAMIC_CUES.forEach((cue) => fetchAndDecodeAudio(`/sound_files/${cue.file}`, cue.id));
      COUNT_CUES.forEach((count) => fetchAndDecodeAudio(`/sound_files/${count}.wav`, count));
      (["blip", "bell", "block", "glass"] as const).forEach((sound) => {
        fetchAndDecodeAudio(`/sound_files/metronome_${sound}_1.wav`, `metronome_${sound}_1`);
        fetchAndDecodeAudio(`/sound_files/metronome_${sound}_2.wav`, `metronome_${sound}_2`);
      });
    }
  }, [fetchAndDecodeAudio]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("onpraise-playmode", { detail: isPlaying }));
    }
    return () => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("onpraise-playmode", { detail: false }));
      }
    };
  }, [isPlaying]);


  useEffect(() => {
    if (tapTimestamps.length > 0) {
      const idleTimer = setTimeout(() => setTapTimestamps([]), 3000);
      return () => clearTimeout(idleTimer);
    }
  }, [tapTimestamps]);

  useEffect(() => {
    if (!dbSearchQuery.trim()) {
      setDbSearchResults([]);
      return;
    }
    const fetchResults = async () => {
      setIsSearchingDb(true);
      try {
        const { data, error } = await supabase
          .from("songs")
          .select("*, song_sections(section_name)")
          .ilike("title", `%${dbSearchQuery}%`)
          .limit(15);
        if (!error && data) setDbSearchResults(data);
      } catch (err) {
        console.error(err);
      }
      setIsSearchingDb(false);
    };
    const debounceTimer = setTimeout(fetchResults, 300);
    return () => clearTimeout(debounceTimer);
  }, [dbSearchQuery, supabase]);

  // ============================================================================
  // PLAYBACK & INTERACTION CONTROLS
  // ============================================================================

  const togglePlayback = useCallback(() => {
    if (isPlayingRef.current) {
      stopEngine();
    } else if (idleArmedSequenceIndex !== null) {
      startEngine(true, null, idleArmedSequenceIndex);
      setIdleArmedSequenceIndex(null);
    } else if (idleArmedGuideId) {
      startEngine(true, idleArmedGuideId);
      setIdleArmedGuideId(null);
    } else {
      startEngine(true, null, activeSequenceIndexRef.current);
    }
  }, [idleArmedGuideId, idleArmedSequenceIndex, startEngine, stopEngine]);

  const stopAndReturnToStart = useCallback(() => {
    stopEngine();
    setActiveSequenceIndex(0);
    activeSequenceIndexRef.current = 0;
    setIdleArmedSequenceIndex(null);
    setIdleArmedGuideId(null);
  }, [stopEngine]);


  const selectTrackByDirection = useCallback(
    (dir: -1 | 1) => {
      const currentIdx = tracksRef.current.findIndex((t) => t.id === activeTrackIdRef.current);
      if (currentIdx === -1) return;
      if (dir === 1 && isPlayingRef.current && currentIdx < tracksRef.current.length - 1) {
        triggerNextSong();
        return;
      }
      const nextIdx = Math.max(0, Math.min(tracksRef.current.length - 1, currentIdx + dir));
      const target = tracksRef.current[nextIdx];
      if (!target || target.id === activeTrackIdRef.current) return;
      if (isPlayingRef.current) stopEngine();
      setActiveTrackId(target.id);
      setActiveSequenceIndex(0);
      activeSequenceIndexRef.current = 0;
    },
    [stopEngine, triggerNextSong],
  );

  const handleManualPadClick = (guideId: string, page: 1 | 2) => {
    initAudioContext();
    if (!isPlaying) {
      setIdleArmedGuideId((prev) => (prev === guideId ? null : guideId));
    } else {
      if (guideId === "D_Next Song") {
        triggerNextSong();
        return;
      }
      if (page === 2) {
        playZeroLatencyAudio(guideId, effectiveGuideVolume);
        setDynamicFlashId(guideId);
        setTimeout(() => setDynamicFlashId(null), 150);
      } else {
        playZeroLatencyAudio(guideId, effectiveGuideVolume);
        setQueuedGuideId(guideId);
      }
    }
  };

  const handleSequencePadClick = (seqIdx: number) => {
    initAudioContext();
    if (!isPlaying) {
      setIdleArmedSequenceIndex((prev) => (prev === seqIdx ? null : seqIdx));
      setActiveSequenceIndex(seqIdx);
      activeSequenceIndexRef.current = seqIdx;
    } else {
      setQueuedSequenceIndex(seqIdx);
    }
  };

  const handleNavigateSequenceStep = useCallback(
    (dir: -1 | 1) => {
      const nextIdx = navigateSequenceStep(dir);
      if (nextIdx !== undefined && !isPlayingRef.current) {
        setIdleArmedSequenceIndex(nextIdx);
      }
    },
    [navigateSequenceStep],
  );

  // ============================================================================
  // MIDI & KEYBOARD HARDWARE CONTROLLER INTEGRATION
  // ============================================================================
  const stemMixes = multitrack.mixes;

  const updateStemSlotMix = useCallback(
    (slot: string, mode: "vol" | "mute" | "solo", value?: number) => {
      const items = stemMixes.map((mix) => ({
        ...mix,
        role: stemChannelsRef.current.find((c) => c.stem.stemId === mix.id)?.stem.role ?? inferStemRole(mix.id),
      }));
      const grouped = groupStemSlots(items);
      const targets = grouped[slot as keyof typeof grouped] || [];
      if (targets.length === 0) return;
      const engine = multitrack.getEngine();
      for (const stem of targets) {
        if (mode === "vol" && typeof value === "number") {
          engine.setStemMix(stem.id, { volume: Math.max(0, Math.min(1, value)) });
        } else if (mode === "mute") {
          engine.toggleStemMute(stem.id);
        } else if (mode === "solo") {
          engine.toggleStemSolo(stem.id);
        }
      }
    },
    [multitrack, stemMixes],
  );

  const updateStemMidi = useCallback(
    (slot: string, mode: "vol" | "mute" | "solo", value?: number) => {
      if (audioSource !== "local") return;
      updateStemSlotMix(slot, mode, value);
    },
    [audioSource, updateStemSlotMix],
  );

  const stemMidiActions = useMemo(() => {
    const actions: Record<string, (val?: number) => void> = {};
    for (const group of STEM_MIDI_ACTION_GROUPS) {
      actions[group.vol] = (value) => updateStemMidi(group.slot, "vol", value);
      actions[group.mute] = () => updateStemMidi(group.slot, "mute");
      actions[group.solo] = () => updateStemMidi(group.slot, "solo");
    }
    return actions;
  }, [updateStemMidi]);

  const mixerLedStates = useMemo(() => {
    const states: Partial<Record<MixerLedActionId, boolean>> = {
      clickMute: isClickMuted,
      clickSolo: isClickSolo,
      guideMute: isGuideMuted,
      guideSolo: isGuideSolo,
      youtubeMute: isYoutubeMuted,
      youtubeSolo: isYoutubeSolo,
      youtubeSync: isYoutubeSyncEnabled,
    };
    if (audioSource === "local") {
      const items = stemMixes.map((mix) => ({
        ...mix,
        role: stemChannelsRef.current.find((c) => c.stem.stemId === mix.id)?.stem.role ?? inferStemRole(mix.id),
      }));
      const grouped = groupStemSlots(items);
      for (const group of STEM_MIDI_ACTION_GROUPS) {
        const first = grouped[group.slot][0];
        states[group.mute] = Boolean(first?.muted);
        states[group.solo] = Boolean(first?.solo);
      }
    }
    return states;
  }, [
    audioSource,
    isClickMuted,
    isClickSolo,
    isGuideMuted,
    isGuideSolo,
    isYoutubeMuted,
    isYoutubeSolo,
    isYoutubeSyncEnabled,
    stemMixes,
  ]);

  const faderValues = useMemo(() => {
    const values: Partial<Record<ControlActionId, number>> = {
      clickVolume,
      guideVolume,
      youtubeVolume,
    };
    if (audioSource === "local") {
      const items = stemMixes.map((mix) => ({
        ...mix,
        role: stemChannelsRef.current.find((c) => c.stem.stemId === mix.id)?.stem.role ?? inferStemRole(mix.id),
      }));
      const grouped = groupStemSlots(items);
      for (const group of STEM_MIDI_ACTION_GROUPS) {
        const first = grouped[group.slot][0];
        if (first) values[group.vol] = first.volume;
      }
    }
    return values;
  }, [audioSource, clickVolume, guideVolume, youtubeVolume, stemMixes]);

  // Hands-off MIDI Tap Tempo & Sequence Builder Handlers
  const midiTapHistoryRef = useRef<number[]>([]);
  const handleMidiTapTempo = useCallback(() => {
    const track = activeTrackRef.current;
    if (!track) return;
    const now = Date.now();
    const prev = midiTapHistoryRef.current;
    const next = prev.length > 0 && now - prev[prev.length - 1] > 2500 ? [now] : [...prev, now];
    midiTapHistoryRef.current = next;
    if (next.length >= 2) {
      const intervals: number[] = [];
      for (let i = 1; i < next.length; i++) intervals.push(next[i] - next[i - 1]);
      const avg = intervals.reduce((s, v) => s + v, 0) / intervals.length;
      const newBpm = Math.max(40, Math.min(300, Math.round(60000 / avg)));
      setTracks((curr) => curr.map((t) => (t.id === track.id ? { ...t, bpm: newBpm } : t)));
      adjustLiveTempo(track.bpm || 120, newBpm);
    }
  }, []);

  const handleMidiAddCue = useCallback(() => {
    const track = activeTrackRef.current;
    if (!track) return;
    const defaultOrder = ["Intro", "Verse 1", "Chorus", "Verse 2", "Chorus", "Bridge", "Chorus", "Outro"];
    const nextCue = defaultOrder[track.sequence.length % defaultOrder.length] || "Intro";
    setTracks((curr) =>
      curr.map((t) =>
        t.id === track.id
          ? {
              ...t,
              sequence: [
                ...t.sequence,
                { id: `seq-${Date.now()}`, cueId: nextCue, measures: 4, beats: 0, repeats: 0, head_m: 0, tail_m: 0 },
              ],
            }
          : t,
      ),
    );
    const newIdx = track.sequence.length;
    setActiveSequenceIndex(newIdx);
    activeSequenceIndexRef.current = newIdx;
  }, []);

  const handleMidiCycleCueSection = useCallback((delta = 1) => {
    const track = activeTrackRef.current;
    if (!track || track.sequence.length === 0) return;
    const targetIdx = Math.max(0, Math.min(track.sequence.length - 1, activeSequenceIndexRef.current));
    const step = delta < 0 ? -1 : 1;
    setTracks((curr) =>
      curr.map((t) => {
        if (t.id !== track.id) return t;
        const seq = [...t.sequence];
        const curCueIdx = MASTER_NORMAL_CUES.findIndex((c) => c.id === seq[targetIdx].cueId);
        const nextCueIdx = (curCueIdx + step + MASTER_NORMAL_CUES.length) % MASTER_NORMAL_CUES.length;
        seq[targetIdx] = { ...seq[targetIdx], cueId: MASTER_NORMAL_CUES[nextCueIdx].id };
        return { ...t, sequence: seq };
      }),
    );
  }, []);

  const handleMidiAdjustCueField = useCallback((field: "measures" | "beats", delta = 1) => {
    const track = activeTrackRef.current;
    if (!track || track.sequence.length === 0) return;
    const targetIdx = Math.max(0, Math.min(track.sequence.length - 1, activeSequenceIndexRef.current));
    const step = delta < 0 ? -1 : 1;
    setTracks((curr) =>
      curr.map((t) => {
        if (t.id !== track.id) return t;
        const seq = [...t.sequence];
        const minVal = field === "measures" ? 1 : 0;
        const maxVal = field === "beats" ? 3 : 64;
        const nextVal = Math.max(minVal, Math.min(maxVal, (Number(seq[targetIdx][field]) || 0) + step));
        seq[targetIdx] = { ...seq[targetIdx], [field]: nextVal };
        return { ...t, sequence: seq };
      }),
    );
  }, []);

  const midiActions = useMemo(
    () => ({
      ...stemMidiActions,
      playStop: togglePlayback,
      stopAndReturn: stopAndReturnToStart,
      previousSong: () => selectTrackByDirection(-1),
      nextSong: () => selectTrackByDirection(1),
      previousSection: () => handleNavigateSequenceStep(-1),
      nextSection: () => handleNavigateSequenceStep(1),
      clickPattern: () => setIsHolding((h) => !h),
      clickSpeed: () => {
        if (isClickOnlyMode) {
          setIsClickOnlyMode(false);
          setActivePadPage(1);
        } else {
          setActivePadPage((p) => (p === 1 ? 2 : 1));
        }
      },
      transpose: handleMidiTapTempo,
      resetTranspose: handleMidiAddCue,
      timelineZoom: (delta?: number) => handleMidiCycleCueSection(typeof delta === "number" ? delta : 1),
      jogScrub: (delta?: number) => handleMidiAdjustCueField("measures", typeof delta === "number" ? delta : 1),
      clickOffset: (delta?: number) => handleMidiAdjustCueField("beats", typeof delta === "number" ? delta : 1),
      clickSound: () => {
        const sounds = ["blip", "bell", "block", "glass"] as const;
        setClickSound((prev) => sounds[(sounds.indexOf(prev) + 1) % sounds.length]);
      },
      youtubeSync: () => setIsYoutubeSyncEnabled((v) => !v),
      clickMute: () => setIsClickMuted((v) => !v),
      clickSolo: () => setIsClickSolo((v) => !v),
      clickVolume: (val?: number) => {
        if (typeof val === "number") {
          setClickVolume(val);
          setIsClickMuted(val <= 0.01);
        }
      },
      guideMute: () => setIsGuideMuted((v) => !v),
      guideSolo: () => setIsGuideSolo((v) => !v),
      guideVolume: (val?: number) => {
        if (typeof val === "number") {
          setGuideVolume(val);
          setIsGuideMuted(val <= 0.01);
        }
      },
      youtubeMute: () => setIsYoutubeMuted((v) => !v),
      youtubeSolo: () => setIsYoutubeSolo((v) => !v),
      youtubeVolume: (val?: number) => {
        if (typeof val === "number") {
          setYoutubeVolume(val);
          setIsYoutubeMuted(val <= 0.01);
        }
      },
    }),
    [
      handleMidiAddCue,
      handleMidiAdjustCueField,
      handleMidiCycleCueSection,
      handleMidiTapTempo,
      handleNavigateSequenceStep,
      isClickOnlyMode,
      selectTrackByDirection,
      stemMidiActions,
      stopAndReturnToStart,
      togglePlayback,
    ],
  );

  const keyboardMidiControls = useKeyboardMidiControls(
    supabase,
    midiActions as any,
    isPlaying ? visualBeat - 1 : null,
    "live",
    {
      isPlaying,
      beat: isPlaying ? visualBeat - 1 : 0,
      tempo: activeTrack?.bpm || 120,
      quarterBeatsPerMeasure: 4,
      unitQuarterBeats: 1,
    },
    audioSource,
    mixerLedStates,
    faderValues,
  );

  // ============================================================================
  // GESTURE & HOT-SWAP HELPERS
  // ============================================================================
  const getClientPos = (e: React.TouchEvent | React.MouseEvent) => {
    if ("touches" in e) return { x: e.touches[0].clientX, y: e.touches[0].clientY };
    return { x: (e as React.MouseEvent).clientX, y: (e as React.MouseEvent).clientY };
  };

  const startLongPress = (cueId: string, page: 1 | 2) => {
    hasJustLongPressedRef.current = false;
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      hasJustLongPressedRef.current = true;
      setHotSwapTarget({ id: cueId, page });
      if (typeof window !== "undefined" && window.navigator?.vibrate) {
        window.navigator.vibrate(50);
      }
    }, 400);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleDragStart = (e: React.TouchEvent | React.MouseEvent) => {
    const { x, y } = getClientPos(e);
    dragStartX.current = x;
    dragStartY.current = y;
    isDraggingRef.current = true;
    isSwipingRef.current = false;
    setSwipeTransition(false);
  };

  const handleDragMove = (e: React.TouchEvent | React.MouseEvent) => {
    if (!isDraggingRef.current || dragStartX.current === null || dragStartY.current === null) return;
    const { x, y } = getClientPos(e);
    const deltaX = x - dragStartX.current;
    const deltaY = y - dragStartY.current;

    if (Math.abs(deltaX) > 5 || Math.abs(deltaY) > 5) cancelLongPress();

    if (!isSwipingRef.current && Math.abs(deltaX) > 16 && Math.abs(deltaX) > Math.abs(deltaY)) {
      isSwipingRef.current = true;
    }

    if (isSwipingRef.current) {
      let resistanceDelta = deltaX;
      if ((activePadPage === 1 && deltaX > 0) || (activePadPage === 2 && deltaX < 0)) {
        resistanceDelta = deltaX * 0.25;
      }
      setSwipeOffsetX(resistanceDelta);
    }
  };

  const handleDragEnd = () => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    setSwipeTransition(true);
    if (isSwipingRef.current) {
      if (swipeOffsetX > 50 && activePadPage === 2) setActivePadPage(1);
      else if (swipeOffsetX < -50 && activePadPage === 1) setActivePadPage(2);
      setSwipeOffsetX(0);
    }
    isSwipingRef.current = false;
    dragStartX.current = null;
    dragStartY.current = null;
  };

  const executeHotSwap = (newCueId: string) => {
    if (!hotSwapTarget) return;
    const { id: oldId, page } = hotSwapTarget;
    const isPage1 = page === 1;
    const currentPads = isPage1 ? [...page1Pads] : [...page2Pads];
    const existingIndex = currentPads.indexOf(newCueId);
    const targetIndex = currentPads.indexOf(oldId);
    if (existingIndex !== -1) {
      currentPads[existingIndex] = oldId;
      currentPads[targetIndex] = newCueId;
    } else {
      currentPads[targetIndex] = newCueId;
    }
    if (isPage1) setPage1Pads(currentPads);
    else setPage2Pads(currentPads);
    setHotSwapTarget(null);
  };

  // ============================================================================
  // TRACK WIZARD & SEQUENCE EDITOR ACTIONS
  // ============================================================================
  const handleConfirmImport = (useTimings: boolean) => {
    const newId = `trk-${Date.now()}`;
    let newSeq: MDTrackSequenceItem[] = [];

    if (useTimings) {
      try {
        let structureArray: any[] = [];
        if (pendingDbSong.default_structure) {
          const rawStructure =
            typeof pendingDbSong.default_structure === "string"
              ? JSON.parse(pendingDbSong.default_structure)
              : pendingDbSong.default_structure;
          structureArray = Array.isArray(rawStructure) ? rawStructure : [];
        } else if (pendingDbSong.song_sections && Array.isArray(pendingDbSong.song_sections)) {
          structureArray = pendingDbSong.song_sections;
        }

        if (structureArray.length > 0) {
          const rawTimings =
            typeof pendingDbSong.section_timings === "string"
              ? JSON.parse(pendingDbSong.section_timings)
              : pendingDbSong.section_timings || {};

          newSeq = structureArray.map((ds: any, i: number) => {
            const secName = typeof ds === "string" ? ds : ds.section_name || "Intro";
            const timings = rawTimings[secName] || { measures: 4, beats: 0, repeats: 0, head_m: 0, tail_m: 0 };
            const matchedCue = ALL_CUES.find(
              (c) => c.label.toLowerCase() === secName.toLowerCase() || c.id.toLowerCase() === secName.toLowerCase(),
            );
            let cueId = "Intro";
            if (matchedCue) cueId = matchedCue.id;
            else if (secName.toLowerCase().includes("verse")) cueId = "Verse 1";
            else if (secName.toLowerCase().includes("chorus")) cueId = "Chorus";
            else if (secName.toLowerCase().includes("inst")) cueId = "Instrumental";
            else if (secName.toLowerCase().includes("bridge")) cueId = "Bridge";

            const m = timings.measures !== undefined ? Number(timings.measures) : 4;
            const b = timings.beats !== undefined ? Number(timings.beats) : 0;
            const r = timings.repeats !== undefined ? Number(timings.repeats) : 0;
            const hm = timings.head_m !== undefined ? Number(timings.head_m) : 0;
            const tm = timings.tail_m !== undefined ? Number(timings.tail_m) : 0;

            return {
              id: `seq-${Date.now()}-${i}`,
              cueId,
              measures: isNaN(m) ? 4 : m,
              beats: isNaN(b) ? 0 : b,
              repeats: isNaN(r) ? 0 : r,
              head_m: isNaN(hm) ? 0 : hm,
              tail_m: isNaN(tm) ? 0 : tm,
            };
          });
        }
      } catch {}
    }

    setTracks([
      ...tracks,
      {
        id: newId,
        title: pendingDbSong.title,
        bpm: pendingDbSong.tempo || 120,
        songId: pendingDbSong.id,
        youtubeUrl: pendingDbSong.youtube_url || null,
        youtubeSyncOffsetMs: pendingDbSong.youtube_sync_offset_ms || 0,
        sequence: newSeq,
      },
    ]);
    setActiveTrackId(newId);
    setTrackWizardStep("none");
    setPendingDbSong(null);
  };

  const confirmAddCustomTrack = () => {
    const newId = `trk-${Date.now()}`;
    setTracks([
      ...tracks,
      {
        id: newId,
        title: customTrackTitle || "Untitled Track",
        bpm: parseInt(customTrackBpm) || 120,
        sequence: [],
      },
    ]);
    setActiveTrackId(newId);
    setTrackWizardStep("none");
    setCustomTrackTitle("");
    setCustomTrackBpm("120");
  };

  const updateActiveTrack = (field: keyof MDTrack, value: any) => {
    setTracks(tracks.map((t) => (t.id === activeTrackId ? { ...t, [field]: value } : t)));
    if (field === "bpm" && activeTrack) {
      adjustLiveTempo(activeTrack.bpm || 120, Number(value) || 120);
    }
  };

  const deleteTrack = (id: string) => {
    if (tracks.length <= 1) return;
    const newTracks = tracks.filter((t) => t.id !== id);
    setTracks(newTracks);
    if (activeTrackId === id) setActiveTrackId(newTracks[0].id);
  };

  const addSequenceItem = (trackId: string) => {
    setTracks(
      tracks.map((t) =>
        t.id === trackId
          ? {
              ...t,
              sequence: [
                ...t.sequence,
                { id: `seq-${Date.now()}`, cueId: "Intro", measures: 4, beats: 0, repeats: 0, head_m: 0, tail_m: 0 },
              ],
            }
          : t,
      ),
    );
  };

  const updateSequenceItem = (trackId: string, seqIdx: number, field: string, value: any) => {
    setTracks(
      tracks.map((t) => {
        if (t.id !== trackId) return t;
        const newSeq = [...t.sequence];
        newSeq[seqIdx] = { ...newSeq[seqIdx], [field]: value };
        return { ...t, sequence: newSeq };
      }),
    );
  };

  const removeSequenceItem = (trackId: string, seqIdx: number) => {
    setTracks(
      tracks.map((t) => {
        if (t.id !== trackId) return t;
        const newSeq = [...t.sequence];
        newSeq.splice(seqIdx, 1);
        return { ...t, sequence: newSeq };
      }),
    );
  };

  const moveSequenceItem = (trackId: string, seqIdx: number, dir: -1 | 1) => {
    setTracks(
      tracks.map((t) => {
        if (t.id !== trackId) return t;
        const s = [...t.sequence];
        if (dir === -1 && seqIdx > 0) [s[seqIdx - 1], s[seqIdx]] = [s[seqIdx], s[seqIdx - 1]];
        if (dir === 1 && seqIdx < s.length - 1) [s[seqIdx + 1], s[seqIdx]] = [s[seqIdx], s[seqIdx + 1]];
        return { ...t, sequence: s };
      }),
    );
  };

  const duplicateSequenceItem = (trackId: string, seqIdx: number, dir: -1 | 1) => {
    setTracks(
      tracks.map((t) => {
        if (t.id !== trackId) return t;
        const s = [...t.sequence];
        const copy = { ...s[seqIdx], id: `seq-${Date.now()}-${Math.random()}` };
        s.splice(dir === -1 ? seqIdx : seqIdx + 1, 0, copy);
        return { ...t, sequence: s };
      }),
    );
  };

  const sequencedPads = useMemo(() => {
    if (!activeTrack) return [];
    const counts: Record<string, number> = {};
    const seen: Record<string, number> = {};
    activeTrack.sequence.forEach((s) => {
      counts[s.cueId] = (counts[s.cueId] || 0) + 1;
    });
    return activeTrack.sequence.map((s, idx) => {
      const cueMeta = ALL_CUES.find((c) => c.id === s.cueId);
      const totalMeasures =
        ((Number(s.measures) || 0) + (Number(s.head_m) || 0) + (Number(s.tail_m) || 0)) *
        ((Number(s.repeats) || 0) + 1);
      if (counts[s.cueId] > 1) {
        seen[s.cueId] = (seen[s.cueId] || 0) + 1;
        return {
          ...s,
          occurrenceBadge: `[${seen[s.cueId]}]`,
          label: cueMeta?.label || s.cueId,
          tag: cueMeta?.tag || `SEC ${String(idx + 1).padStart(2, "0")}`,
          totalMeasures,
        };
      }
      return {
        ...s,
        occurrenceBadge: `SEC ${String(idx + 1).padStart(2, "0")}`,
        label: cueMeta?.label || s.cueId,
        tag: cueMeta?.tag || "CUE",
        totalMeasures,
      };
    });
  }, [activeTrack]);

  // Waveform preview bars (real peaks from loaded stems, or rhythmic stage bars)
  const previewWaveformBars = useMemo(() => {
    const firstWaveform = multitrack.waveforms[0];
    if (firstWaveform && firstWaveform.peaks.length > 0) {
      const targetBars = 24;
      const step = Math.max(1, Math.floor(firstWaveform.peaks.length / targetBars));
      return Array.from({ length: targetBars }, (_, i) => {
        const val = firstWaveform.peaks[i * step] ?? 0.25;
        return Math.max(0.18, Math.min(1, val));
      });
    }
    return [0.3, 0.65, 0.45, 0.85, 1, 0.6, 0.8, 0.45, 0.35, 0.7, 0.95, 0.75, 0.4, 0.3, 0.6, 0.8, 0.5, 0.3, 0.45, 0.25, 0.55, 0.7, 0.4, 0.25];
  }, [multitrack.waveforms]);

  const totalSongDurationSeconds = useMemo(() => {
    if (multitrack.durationSeconds > 0) return multitrack.durationSeconds;
    if (!activeTrack) return 0;
    const totalBeats = activeTrack.sequence.reduce((sum, s) => {
      const m = Number(s.measures) || 0;
      const b = Number(s.beats) || 0;
      const r = Number(s.repeats) || 0;
      const h = Number(s.head_m) || 0;
      const t = Number(s.tail_m) || 0;
      return sum + ((m * 4) + b) * (r + 1) + (h * 4) + (t * 4);
    }, 0);
    return (totalBeats * 60) / (activeTrack.bpm || 120);
  }, [activeTrack, multitrack.durationSeconds]);

  const activeTrackIndex = tracks.findIndex((t) => t.id === activeTrackId);
  const hasNextTrack = activeTrackIndex !== -1 && activeTrackIndex < tracks.length - 1;
  const currentCuesList = activePadPage === 1 ? page1Pads : page2Pads;
  const currentMasterDictionary = activePadPage === 1 ? MASTER_NORMAL_CUES : MASTER_DYNAMIC_CUES;

  const activeSectionTitle =
    activeTrack && activeTrack.sequence.length > 0
      ? ALL_CUES.find((c) => c.id === activeTrack.sequence[activeSequenceIndex]?.cueId)?.label ||
        activeTrack.sequence[activeSequenceIndex]?.cueId ||
        "---"
      : idleArmedGuideId
        ? ALL_CUES.find((c) => c.id === idleArmedGuideId)?.label || idleArmedGuideId
        : "MANUAL PAD MODE";

  const nextSectionTitle =
    activeTrack && activeTrack.sequence.length > 0
      ? queuedSequenceIndex !== null
        ? ALL_CUES.find((c) => c.id === activeTrack.sequence[queuedSequenceIndex]?.cueId)?.label || "---"
        : activeTrack.sequence[activeSequenceIndex + 1]
          ? ALL_CUES.find((c) => c.id === activeTrack.sequence[activeSequenceIndex + 1]?.cueId)?.label || "---"
          : hasNextTrack
            ? `Next: ${tracks[activeTrackIndex + 1]?.title}`
            : "End of Set"
      : queuedGuideId
        ? ALL_CUES.find((c) => c.id === queuedGuideId)?.label || queuedGuideId
        : "Tap any pad";

  if (!mounted) return null;

  // ============================================================================
  // SUB-PANELS (REUSED ACROSS MOBILE TABS & DESKTOP DUAL-PANE SPLIT)
  // ============================================================================
  const renderPadMatrixPanel = () => (
    <section className="flex flex-col bg-[#0e0e10] border border-white/10 rounded-2xl p-3 sm:p-4 shadow-xl md:min-h-0 md:flex-1">
      {/* Bank Switcher Header (Bank 1 / Bank 2 / None for Click Only) */}
      <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-white/5 shrink-0">
        <span className="text-[10px] font-black uppercase tracking-[0.16em] text-[#8d90a0]">
          {isClickOnlyMode ? "Click Only" : activePadPage === 1 ? "Section Pads" : "Dynamic Cues"}
        </span>
        <div className="flex items-center bg-[#1c1b1d] p-0.5 rounded-lg border border-white/10 shrink-0">
          <button
            type="button"
            onClick={() => {
              setIsClickOnlyMode(false);
              setActivePadPage(1);
            }}
            className={`px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${
              !isClickOnlyMode && activePadPage === 1
                ? "bg-[#2563eb] text-white shadow-[0_0_12px_rgba(37,99,235,0.45)]"
                : "text-[#8d90a0] hover:text-white"
            }`}
          >
            Bank 1
          </button>
          <button
            type="button"
            onClick={() => {
              setIsClickOnlyMode(false);
              setActivePadPage(2);
            }}
            className={`px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${
              !isClickOnlyMode && activePadPage === 2
                ? "bg-[#2563eb] text-white shadow-[0_0_12px_rgba(37,99,235,0.45)]"
                : "text-[#8d90a0] hover:text-white"
            }`}
          >
            Bank 2
          </button>
          <button
            type="button"
            onClick={() => setIsClickOnlyMode(true)}
            className={`px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${
              isClickOnlyMode
                ? "bg-[#7bd0ff] text-[#0e0e10] shadow-[0_0_12px_rgba(123,208,255,0.45)]"
                : "text-[#8d90a0] hover:text-white"
            }`}
          >
            None
          </button>
        </div>
      </div>

      {/* Swipeable 2-Bank Pad Viewport (or Click-Only Mode) */}
      {isClickOnlyMode ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-6 rounded-xl bg-[#131315] border border-dashed border-white/10 gap-2">
          <span className="px-2.5 py-1 rounded-full bg-[#7bd0ff]/15 text-[#7bd0ff] text-[10px] font-black uppercase tracking-widest">
            Click Only Mode
          </span>
          <p className="text-sm font-extrabold text-white">
            {activeTrack?.bpm || 120} BPM • 4/4 Metronome Active
          </p>
          <p className="text-xs text-[#8d90a0] max-w-xs">
            Sequence cues and guide callouts are bypassed. Select Bank 1 or Bank 2 anytime to re-enable pads.
          </p>
        </div>
      ) : (
        <div className="overflow-x-hidden md:overflow-hidden md:flex-1 flex flex-col md:min-h-0">
          <div
            className="flex items-start md:items-stretch w-full md:flex-1 md:min-h-0"
            style={{
              transform: `translateX(calc(${activePadPage === 1 ? "0%" : "-100%"} + ${swipeOffsetX}px))`,
              transition: swipeTransition ? "transform 0.32s cubic-bezier(0.32, 0.72, 0, 1)" : "none",
              touchAction: "pan-y",
            }}
            onMouseDown={handleDragStart}
            onMouseMove={handleDragMove}
            onMouseUp={handleDragEnd}
            onMouseLeave={handleDragEnd}
            onTouchStart={handleDragStart}
            onTouchMove={handleDragMove}
            onTouchEnd={handleDragEnd}
            onTouchCancel={handleDragEnd}
          >
            {/* BANK 1: Automated Sequence Pads or Manual Cues */}
            <div
              data-no-nav-hide="true"
              className={`w-full shrink-0 md:overflow-y-auto flex flex-col pr-0.5 ${
                activePadPage !== 1 ? "max-h-0 overflow-hidden md:max-h-none" : ""
              }`}
            >
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 md:auto-rows-fr gap-2.5 md:flex-1">
              {activeTrack?.sequence.length ? (
                sequencedPads.map((seq, idx) => {
                  const isLive = isPlaying && activeSequenceIndex === idx;
                  const isQueued = isPlaying && queuedSequenceIndex === idx;
                  const isArmed = !isPlaying && idleArmedSequenceIndex === idx;
                  const sectionPct =
                    isLive && sectionBeats.total > 0
                      ? Math.min(100, Math.max(4, Math.round((sectionBeats.current / sectionBeats.total) * 100)))
                      : 0;

                  return (
                    <button
                      key={seq.id}
                      type="button"
                      onClick={() => {
                        if (!isSwipingRef.current) handleSequencePadClick(idx);
                      }}
                      className={`group relative min-h-[84px] md:min-h-[76px] rounded-xl p-2.5 flex flex-col justify-between text-left transition-all active:scale-95 cursor-pointer select-none ${
                        isLive
                          ? "bg-[#1a2634] ring-2 ring-[#7bd0ff] shadow-[0_0_18px_rgba(123,208,255,0.35)]"
                          : isQueued || isArmed
                            ? "bg-[#1a2033] ring-1 ring-[#2563eb] shadow-[0_0_14px_rgba(37,99,235,0.3)]"
                            : "bg-[#201f22] hover:bg-[#2a2a2c] border border-white/5"
                      }`}
                    >
                      <div className="flex items-center justify-between w-full gap-1">
                        {isLive ? (
                          <span className="px-1.5 py-0.5 rounded bg-[#7bd0ff] text-[#0e0e10] text-[9px] font-black tracking-wider uppercase">
                            LIVE
                          </span>
                        ) : isQueued || isArmed ? (
                          <span className="px-1.5 py-0.5 rounded bg-[#2563eb] text-white text-[9px] font-black tracking-wider uppercase animate-pulse">
                            {isQueued ? "QUEUED" : "ARMED"}
                          </span>
                        ) : (
                          <span className="text-[9px] font-black tracking-wider text-[#8d90a0] uppercase truncate">
                            {seq.occurrenceBadge}
                          </span>
                        )}
                        <span
                          className={`text-[9px] font-mono font-bold shrink-0 tabular-nums ${
                            isLive ? "text-[#7bd0ff]" : "text-[#8d90a0]"
                          }`}
                        >
                          {seq.totalMeasures} BAR
                        </span>
                      </div>

                      <div className="my-1 min-w-0">
                        <div className="text-[14px] sm:text-[16px] font-black text-[#e5e1e4] leading-tight truncate">
                          {seq.label}
                        </div>
                        <div className="flex items-center gap-1 mt-0.5">
                          <span className="text-[9px] font-black tracking-[0.14em] text-[#8d90a0] uppercase truncate">
                            {seq.tag}
                          </span>
                          {Number(seq.repeats) > 0 && (
                            <span className="px-1 rounded bg-[#2f1f4d] text-[#d0bcff] text-[8px] font-black">
                              {Number(seq.repeats) + 1}x LOOP
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Section Duration Progress Bar (60fps Smooth Hardware Clock) */}
                      <div className="w-full h-1.5 bg-[#353437] rounded-full overflow-hidden">
                        <div
                          className={`w-full h-full rounded-full origin-left will-change-transform ${
                            isLive ? "bg-[#7bd0ff]" : isQueued || isArmed ? "bg-[#2563eb]" : "bg-transparent"
                          }`}
                          style={{
                            transform: isLive
                              ? "scaleX(var(--live-section-progress, 0))"
                              : isQueued || isArmed
                                ? "scaleX(1)"
                                : "scaleX(0)",
                          }}
                        />
                      </div>
                    </button>
                  );
                })
              ) : (
                page1Pads.map((cueId, idx) => {
                  const cue = MASTER_NORMAL_CUES.find((c) => c.id === cueId) || MASTER_NORMAL_CUES[0];
                  const isArmed = !isPlaying && idleArmedGuideId === cue.id;
                  const isQueued = isPlaying && queuedGuideId === cue.id;
                  const isFlashing = dynamicFlashId === cue.id;

                  return (
                    <button
                      key={cue.id}
                      type="button"
                      onMouseDown={() => startLongPress(cue.id, 1)}
                      onTouchStart={() => startLongPress(cue.id, 1)}
                      onMouseUp={cancelLongPress}
                      onTouchEnd={cancelLongPress}
                      onMouseLeave={cancelLongPress}
                      onTouchCancel={cancelLongPress}
                      onClick={() => {
                        cancelLongPress();
                        if (!isSwipingRef.current && !hasJustLongPressedRef.current) {
                          handleManualPadClick(cue.id, 1);
                        }
                      }}
                      className={`group relative min-h-[86px] sm:min-h-[96px] rounded-xl p-2.5 flex flex-col justify-between text-left transition-all active:scale-95 cursor-pointer select-none ${
                        isFlashing
                          ? "bg-[#7bd0ff]/20 ring-2 ring-[#7bd0ff]"
                          : isQueued || isArmed
                            ? "bg-[#2563eb]/15 ring-1 ring-[#2563eb]"
                            : "bg-[#201f22] hover:bg-[#2a2a2c] border border-white/5"
                      }`}
                    >
                      <div className="flex items-center justify-between w-full">
                        <span className="text-[9px] font-black tracking-wider text-[#8d90a0] uppercase">
                          PAD {String(idx + 1).padStart(2, "0")}
                        </span>
                        {(isQueued || isArmed) && (
                          <span className="px-1.5 py-0.5 rounded bg-[#2563eb] text-white text-[8px] font-black uppercase">
                            {isQueued ? "NEXT" : "ARMED"}
                          </span>
                        )}
                      </div>
                      <div className="my-1">
                        <div className="text-[14px] sm:text-[16px] font-black text-[#e5e1e4] leading-tight">
                          {cue.label}
                        </div>
                        <div className={`text-[9px] font-black tracking-[0.14em] uppercase mt-0.5 ${cue.color}`}>
                          {cue.tag}
                        </div>
                      </div>
                      <div className="w-full h-1 bg-[#353437] rounded-full overflow-hidden">
                        <div className={`h-full ${isQueued || isArmed ? "w-full bg-[#2563eb]" : "w-0"}`} />
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* BANK 2: All Dynamic Conductor Cues (Hold any pad to reorder/swap) */}
          <div
            data-no-nav-hide="true"
            className={`w-full shrink-0 md:overflow-y-auto flex flex-col pr-0.5 ${
              activePadPage !== 2 ? "max-h-0 overflow-hidden md:max-h-none" : ""
            }`}
          >
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5 md:flex-1">
              {page2Pads.map((cueId, idx) => {
                const cue = MASTER_DYNAMIC_CUES.find((c) => c.id === cueId) || MASTER_DYNAMIC_CUES[1];
                const isFlashing = dynamicFlashId === cue.id;
                return (
                  <button
                    key={cue.id}
                    type="button"
                    onMouseDown={() => startLongPress(cue.id, 2)}
                    onTouchStart={() => startLongPress(cue.id, 2)}
                    onMouseUp={cancelLongPress}
                    onTouchEnd={cancelLongPress}
                    onMouseLeave={cancelLongPress}
                    onTouchCancel={cancelLongPress}
                    onClick={() => {
                      cancelLongPress();
                      if (!isSwipingRef.current && !hasJustLongPressedRef.current) {
                        handleManualPadClick(cue.id, 2);
                      }
                    }}
                    className={`group relative min-h-[76px] rounded-xl p-2 flex flex-col justify-between text-left transition-all active:scale-95 cursor-pointer select-none ${
                      isFlashing
                        ? "bg-[#7bd0ff]/20 ring-2 ring-[#7bd0ff] shadow-[0_0_16px_rgba(123,208,255,0.4)]"
                        : "bg-[#201f22] hover:bg-[#2a2a2c] border border-white/5"
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span className="text-[9px] font-black tracking-wider text-[#8d90a0] uppercase">
                        DYN {String(idx + 1).padStart(2, "0")}
                      </span>
                      {isFlashing && (
                        <span className="px-1.5 py-0.5 rounded bg-[#7bd0ff] text-[#0e0e10] text-[8px] font-black uppercase">
                          FIRED
                        </span>
                      )}
                    </div>
                    <div className="my-0.5 min-w-0">
                      <div className="text-[13px] sm:text-[14px] font-black text-[#e5e1e4] leading-tight truncate">
                        {cue.label}
                      </div>
                      <div className={`text-[8px] font-black tracking-[0.14em] uppercase mt-0.5 truncate ${cue.color}`}>
                        {cue.tag}
                      </div>
                    </div>
                    <div className="w-full h-1 bg-[#353437] rounded-full overflow-hidden">
                      <div className={`h-full ${isFlashing ? "w-full bg-[#7bd0ff]" : "w-0"}`} />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
          </div>
        </div>
      )}
    </section>
  );

  const renderSequenceManagerPanel = () => (
    <section className="flex flex-col bg-[#0e0e10] border border-white/10 rounded-2xl p-3 sm:p-4 shadow-xl md:min-h-0 md:flex-1">
      {/* Track Carousel Row (full height, zero clipping) */}
      <div className="flex items-center gap-2 pt-1 pb-2.5 px-0.5 min-h-[58px] overflow-x-auto no-scrollbar shrink-0">
        {tracks.map((track, idx) => {
          const isSelected = track.id === activeTrack?.id;
          return (
            <button
              key={track.id}
              type="button"
              onClick={() => {
                if (!isPlaying) {
                  setActiveTrackId(track.id);
                  setActiveSequenceIndex(0);
                  activeSequenceIndexRef.current = 0;
                } else if (idx === activeTrackIndex + 1) {
                  triggerNextSong();
                }
              }}
              className={`flex items-center gap-2.5 px-3.5 py-2 rounded-2xl text-left shrink-0 transition-all cursor-pointer ${
                isSelected
                  ? "bg-[#2563eb] text-white shadow-[0_0_16px_rgba(37,99,235,0.45)]"
                  : "bg-[#201f22] text-[#c3c6d7] hover:bg-[#2a2a2c] border border-white/5"
              }`}
            >
              <div className="flex flex-col min-w-0 max-w-[120px]">
                <span
                  className={`text-[9px] font-black tracking-[0.14em] uppercase leading-none mb-1 ${
                    isSelected ? "text-[#dbe1ff]" : "text-[#8d90a0]"
                  }`}
                >
                  TRACK {String(idx + 1).padStart(2, "0")}
                </span>
                <span className="text-[13px] font-black leading-tight truncate">{track.title}</span>
              </div>
              <span
                className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-bold tabular-nums ${
                  isSelected ? "bg-white/20 text-white" : "bg-[#131315] text-[#8d90a0]"
                }`}
              >
                {track.bpm}
              </span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setTrackWizardStep("choice")}
          disabled={isPlaying}
          className="w-11 h-11 rounded-2xl bg-[#201f22] hover:bg-[#2a2a2c] border border-white/10 text-[#c3c6d7] hover:text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-40"
          title="Add Track"
        >
          <span className="material-symbols-outlined text-[20px]">add</span>
        </button>
      </div>

      {/* Active Track Title + Clean Stems / YouTube Source Switcher + Add Cue */}
      {activeTrack && (
        <div className="bg-[#1c1b1d] border border-white/5 rounded-xl p-3 my-1.5 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <input
              type="text"
              value={activeTrack.title}
              onChange={(e) => updateActiveTrack("title", e.target.value)}
              className="text-base sm:text-lg font-black text-white bg-transparent border-b border-dashed border-white/15 focus:border-[#2563eb] outline-none pb-0.5 flex-1 min-w-0"
            />
            <button
              type="button"
              onClick={() => addSequenceItem(activeTrack.id)}
              title="Add Cue to Sequence"
              className="w-8 h-8 rounded-lg bg-[#2563eb] hover:bg-blue-500 text-white flex items-center justify-center active:scale-95 transition-all cursor-pointer shrink-0"
            >
              <span className="material-symbols-outlined text-[18px]">add</span>
            </button>
          </div>

          <div className="flex items-center gap-1 bg-[#0e0e10] p-1 rounded-xl border border-white/10">
            <button
              type="button"
              onClick={() => setAudioSource("local")}
              className={`flex-1 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider cursor-pointer transition-colors ${
                audioSource === "local" ? "bg-[#2563eb] text-white" : "text-[#8d90a0] hover:text-white"
              }`}
            >
              Stems ({stemChannels.length})
            </button>
            <button
              type="button"
              onClick={() =>
                isOnline ? setAudioSource("youtube") : openNoConnectionModal("YouTube playback")
              }
              className={`flex-1 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider cursor-pointer transition-colors ${
                audioSource === "youtube" ? "bg-[#2563eb] text-white" : "text-[#8d90a0] hover:text-white"
              }`}
            >
              YouTube
            </button>
          </div>
        </div>
      )}

      {/* Sequence Cue List (expands naturally inside card on vertical mobile, scrolls cleanly on desktop) */}
      <div
        data-no-nav-hide="true"
        className="bg-[#131315] border border-white/5 rounded-xl p-2 flex flex-col gap-1.5 md:flex-1 md:min-h-0 md:overflow-y-auto"
      >
        {activeTrack?.sequence.map((seq, sIdx) => {
          const isCurrentlyPlaying = isPlaying && activeSequenceIndex === sIdx;
          const isQueued = isPlaying && queuedSequenceIndex === sIdx;
          return (
            <div
              key={seq.id}
              className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2 gap-y-1.5 px-3 py-2 rounded-xl transition-colors ${
                isCurrentlyPlaying
                  ? "bg-[#1a2634] border-l-[3px] border-[#7bd0ff]"
                  : isQueued
                    ? "bg-[#1e2136] border-l-[3px] border-[#93a5ff]"
                    : "bg-[#18181b] hover:bg-[#201f22]"
              }`}
            >
              {/* Status Indicator + Full-Width Readable Section Name */}
              <div className="flex items-center gap-2 min-w-0 flex-1 sm:min-w-[110px]">
                {isCurrentlyPlaying ? (
                  <span className="material-symbols-outlined text-[16px] text-[#7bd0ff] shrink-0">
                    play_arrow
                  </span>
                ) : isQueued ? (
                  <span className="material-symbols-outlined text-[16px] text-[#93a5ff] shrink-0">
                    schedule
                  </span>
                ) : (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#6e7180] mx-1 shrink-0" />
                )}
                <select
                  value={seq.cueId}
                  onChange={(e) => updateSequenceItem(activeTrack.id, sIdx, "cueId", e.target.value)}
                  className="w-full min-w-0 bg-transparent text-[13px] font-extrabold text-white outline-none cursor-pointer appearance-none"
                  title="Change section cue"
                >
                  {ALL_CUES.map((c) => (
                    <option key={c.id} value={c.id} className="bg-[#18181b] text-white">
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Minimal Reorder & Delete Controls (top-right on mobile, far-right on desktop) */}
              <div className="flex items-center gap-0.5 shrink-0 sm:order-3">
                <button
                  type="button"
                  onClick={() => moveSequenceItem(activeTrack.id, sIdx, -1)}
                  disabled={sIdx === 0}
                  className="w-6 h-6 rounded-md text-[#8d90a0] hover:text-white hover:bg-white/5 disabled:opacity-25 flex items-center justify-center cursor-pointer"
                  title="Move Up"
                >
                  <span className="material-symbols-outlined text-[15px]">arrow_upward</span>
                </button>
                <button
                  type="button"
                  onClick={() => moveSequenceItem(activeTrack.id, sIdx, 1)}
                  disabled={sIdx === activeTrack.sequence.length - 1}
                  className="w-6 h-6 rounded-md text-[#8d90a0] hover:text-white hover:bg-white/5 disabled:opacity-25 flex items-center justify-center cursor-pointer"
                  title="Move Down"
                >
                  <span className="material-symbols-outlined text-[15px]">arrow_downward</span>
                </button>
                <button
                  type="button"
                  onClick={() => removeSequenceItem(activeTrack.id, sIdx)}
                  className="w-6 h-6 rounded-md text-[#8d90a0] hover:text-[#ffb4ab] hover:bg-[#93000a]/30 flex items-center justify-center cursor-pointer"
                  title="Remove Cue"
                >
                  <span className="material-symbols-outlined text-[14px]">close</span>
                </button>
              </div>

              {/* Compact M / B / R / H Pills (clean second row on vertical phone, inline on desktop) */}
              <div className="w-full sm:w-auto pl-5 sm:pl-0 flex items-center gap-1.5 font-mono text-[11px] shrink-0 sm:order-2">
                {(
                  [
                    ["M", "measures"],
                    ["B", "beats"],
                    ["R", "repeats"],
                    ["H", "head_m"],
                  ] as const
                ).map(([abbr, field]) => {
                  const isActiveRepeat = field === "repeats" && Number(seq.repeats) > 0;
                  return (
                    <label
                      key={field}
                      className={`flex items-center gap-0.5 px-2 py-1 rounded-md ${
                        isActiveRepeat
                          ? "bg-[#3b2d63] text-[#e9d5ff]"
                          : "bg-[#26262a] text-[#e5e1e4]"
                      }`}
                    >
                      <span className={isActiveRepeat ? "text-[#d8b4fe] font-semibold" : "text-[#8d90a0] font-semibold"}>
                        {abbr}:
                      </span>
                      <input
                        type="number"
                        min={0}
                        value={seq[field]}
                        onChange={(e) => updateSequenceItem(activeTrack.id, sIdx, field, Math.max(0, +e.target.value))}
                        className="w-5 bg-transparent text-white font-bold text-center outline-none tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      />
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
        {(!activeTrack || activeTrack.sequence.length === 0) && (
          <div className="flex-1 flex flex-col items-center justify-center py-8 text-center px-4 border border-dashed border-white/10 rounded-xl">
            <span className="text-xs font-bold text-[#8d90a0]">No automated sequence cues yet</span>
            <span className="text-[11px] text-[#8d90a0]/70 mt-1">
              Trigger cues manually via the Pad Matrix or tap + Add Cue to automate.
            </span>
          </div>
        )}
      </div>

      {/* Track Management Footer */}
      <div className="pt-2.5 mt-2 border-t border-white/5 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setTrackWizardStep("choice")}
          disabled={isPlaying}
          className="flex-1 py-2 px-3 rounded-xl border border-dashed border-[#434655] hover:border-[#8d90a0] text-[#c3c6d7] hover:text-white text-[10px] font-black tracking-[0.16em] uppercase flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40"
        >
          <span className="material-symbols-outlined text-[16px]">add_circle</span>
          <span>Add Next Track</span>
        </button>
        {activeTrack && (
          <button
            type="button"
            onClick={() => deleteTrack(activeTrack.id)}
            disabled={tracks.length <= 1 || isPlaying}
            className="py-2 px-3 rounded-xl bg-[#93000a]/25 text-[#ffb4ab] hover:bg-[#93000a]/45 text-[10px] font-black tracking-[0.16em] uppercase flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-35"
          >
            <span className="material-symbols-outlined text-[16px]">delete</span>
            <span>Delete</span>
          </button>
        )}
      </div>
    </section>
  );

  // ============================================================================
  // MAIN RENDER (MOBILE VERTICAL WORKSTATION + TABLET/DESKTOP DUAL-PANE CONSOLE)
  // ============================================================================
  return (
    <div
      ref={workspaceContainerRef}
      data-no-nav-hide="true"
      className={`h-full overflow-y-auto md:overflow-hidden bg-[#131315] text-[#e5e1e4] flex flex-col select-none ${
        isPlaying ? "pb-24 md:pb-16" : "pb-40 md:pb-16"
      }`}
    >
      {/* TOP STAGE HUD HEADER (Solid Dark Stage Surface) */}
      <header className="sticky top-0 z-30 bg-[#1c1b1d] border-b border-white/10 px-3 md:px-5 py-2.5 shrink-0">
        <div className="max-w-[1600px] mx-auto flex items-center justify-between gap-3">
          {/* Left: Back + Workstation Console Title + Session Telemetry Pill */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => router.push("/md-live")}
              className="w-9 h-9 rounded-full bg-[#2a2a2c] hover:bg-[#353437] border border-white/10 flex items-center justify-center text-[#c3c6d7] hover:text-white active:scale-95 transition-all shrink-0 cursor-pointer"
              title="Back to MD Live Sessions"
            >
              <span className="material-symbols-outlined text-[19px]">arrow_back</span>
            </button>

            <div className="min-w-0">
              {isEditingTitle ? (
                <input
                  autoFocus
                  type="text"
                  value={projectTitle}
                  onChange={(e) => setProjectTitle(e.target.value)}
                  onBlur={() => setIsEditingTitle(false)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") setIsEditingTitle(false);
                  }}
                  className="text-sm md:text-base font-black text-white bg-[#0e0e10] border border-[#2563eb] rounded px-2 py-0.5 outline-none max-w-[180px] md:max-w-[280px]"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setIsEditingTitle(true)}
                  className="text-left flex items-center gap-1.5 group cursor-pointer max-w-[180px] md:max-w-[300px]"
                  title="Tap to rename session"
                >
                  <h1 className="text-sm md:text-base font-black text-white tracking-tight truncate">
                    {projectTitle}
                  </h1>
                  <span className="material-symbols-outlined text-[14px] text-[#8d90a0] opacity-70 group-hover:opacity-100 shrink-0">
                    edit
                  </span>
                </button>
              )}
              <div className="hidden md:block text-[11px] font-semibold text-[#8d90a0] truncate">
                MD Live Studio — Workstation Console
              </div>
            </div>

            {/* Desktop/Tablet Telemetry Pill */}
            {activeTrack && (
              <div className="hidden lg:flex items-center gap-2 bg-[#0e0e10] border border-white/10 px-3 py-1.5 rounded-full ml-2">
                <span className="text-xs font-black text-[#b4c5ff] truncate max-w-[160px]">
                  {activeTrack.title}
                </span>
                <span className="w-1 h-1 rounded-full bg-[#8d90a0]" />
                <span className="px-2 py-0.5 rounded-full bg-[#00374d] text-[#7bd0ff] text-[10px] font-mono font-black tabular-nums">
                  {activeTrack.bpm} BPM
                </span>
                <span className="px-2 py-0.5 rounded-full bg-[#2a2a2c] text-[#e5e1e4] text-[10px] font-black">
                  4/4
                </span>
              </div>
            )}
          </div>

          {/* Right: Live Sync Status + 4-Step Desktop Beat Strip + Mixer & MIDI */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Compact 4-Beat Visualizer in Header on Tablet/Desktop */}
            <div className="hidden md:flex items-center gap-1 bg-[#0e0e10] border border-white/10 p-1 rounded-xl">
              {[1, 2, 3, 4].map((beat) => {
                const isActive = isPlaying && visualBeat === beat;
                const isDownbeat = beat === 1;
                return (
                  <div
                    key={beat}
                    className={`w-7 h-7 rounded-lg flex items-center justify-center font-mono text-[11px] font-black transition-all duration-75 ${
                      isActive
                        ? isDownbeat
                          ? "bg-[#FABA37] text-[#0e0e10] shadow-[0_0_12px_rgba(250,186,55,0.85)]"
                          : "bg-[#2563eb] text-white shadow-[0_0_10px_rgba(37,99,235,0.7)]"
                        : "bg-[#27272A] text-[#8d90a0]"
                    }`}
                  >
                    {beat}
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 bg-[#0e0e10] border border-white/10 px-2.5 py-1.5 rounded-full">
              <span
                className={`w-2 h-2 rounded-full ${
                  isCountingIn
                    ? "bg-[#FABA37] animate-ping"
                    : isNextSongQueued || queuedGuideId || queuedSequenceIndex !== null
                      ? "bg-[#8b5cf6]"
                      : isPlaying
                        ? "bg-[#7bd0ff] animate-pulse shadow-[0_0_8px_#7bd0ff]"
                        : "bg-[#8d90a0]"
                }`}
              />
              <span
                className={`text-[9px] font-black tracking-[0.16em] uppercase ${
                  isCountingIn
                    ? "text-[#FABA37]"
                    : isNextSongQueued || queuedGuideId || queuedSequenceIndex !== null
                      ? "text-[#d0bcff]"
                      : isPlaying
                        ? "text-[#7bd0ff]"
                        : "text-[#8d90a0]"
                }`}
              >
                {isCountingIn
                  ? "COUNT IN"
                  : isNextSongQueued
                    ? "NEXT QUEUED"
                    : queuedGuideId || queuedSequenceIndex !== null
                      ? "QUEUED"
                      : isPlaying
                        ? "LIVE SYNC"
                        : "READY"}
              </span>
              {isSaving && (
                <span className="hidden sm:inline text-[9px] font-bold text-emerald-400 uppercase ml-1">
                  • Saved
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setIsMixerOpen(true)}
              className="flex items-center gap-1.5 px-2.5 md:px-3 py-1.5 rounded-xl bg-[#201f22] hover:bg-[#2a2a2c] border border-white/10 text-[10px] font-black tracking-wider uppercase text-[#e5e1e4] active:scale-95 transition-all cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px] text-[#7bd0ff]">tune</span>
              <span>{audioSource === "local" && hasLocalStems ? "Stems" : youtubeVideoId ? "YouTube" : "Mixer"}</span>
            </button>

            <button
              type="button"
              onClick={() => keyboardMidiControls.setSetupOpen(true)}
              className="flex items-center gap-1.5 px-2.5 md:px-3 py-1.5 rounded-xl bg-[#201f22] hover:bg-[#2a2a2c] border border-white/10 text-[10px] font-black tracking-wider uppercase text-[#e5e1e4] active:scale-95 transition-all cursor-pointer"
              title="MIDI Controller Setup"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  keyboardMidiControls.preferences.pairedDeviceId ? "bg-emerald-400" : "bg-[#8d90a0]"
                }`}
              />
              <span>MIDI</span>
            </button>
          </div>
        </div>
      </header>

      {/* MAIN WORKSPACE CONTAINER */}
      <main className="w-full max-w-[1600px] mx-auto px-3 md:px-4 pt-3 md:pb-3 md:flex-1 flex flex-col gap-3 md:min-h-0">
        {/* MOBILE-ONLY TRACK STRIP + TELEMETRY & 4-BEAT VISUALIZER */}
        <section className="md:hidden bg-[#1c1b1d] border border-white/10 rounded-2xl p-3 shadow-lg flex flex-col gap-2.5">
          {/* Quick Track Switcher Strip */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {tracks.map((track, idx) => {
                const isSelected = track.id === activeTrack?.id;
                return (
                  <button
                    key={track.id}
                    type="button"
                    onClick={() => {
                      if (!isPlaying) {
                        setActiveTrackId(track.id);
                        setActiveSequenceIndex(0);
                        activeSequenceIndexRef.current = 0;
                      } else if (idx === activeTrackIndex + 1) {
                        triggerNextSong();
                      }
                    }}
                    className={`px-2.5 py-1 rounded-full text-[10px] font-black tracking-wider uppercase flex items-center gap-1.5 shrink-0 transition-all cursor-pointer ${
                      isSelected
                        ? "bg-[#2563eb] text-white shadow-[0_0_12px_rgba(37,99,235,0.4)]"
                        : "bg-[#2a2a2c] text-[#8d90a0] hover:text-white"
                    }`}
                  >
                    <span>{String(idx + 1).padStart(2, "0")}</span>
                    <span className="truncate max-w-[90px]">{track.title}</span>
                    <span className="font-mono opacity-80 tabular-nums">{track.bpm}</span>
                  </button>
                );
              })}
            </div>

            <span className="px-2 py-0.5 rounded-full bg-[#2a2a2c] text-[#7bd0ff] text-[10px] font-mono font-bold tabular-nums shrink-0">
              {activeTrack?.bpm || 120} BPM • 4/4
            </span>
          </div>

          {/* Current / Next Section Readout + 4-Beat Hardware Visualizer */}
          <div className="grid grid-cols-1 gap-2.5 items-center">
            <div className="flex items-center justify-between bg-[#0e0e10] border border-white/5 rounded-xl px-3 py-2 gap-2">
              <div className="min-w-0">
                <div className="text-[9px] font-black tracking-[0.18em] text-[#8d90a0] uppercase">
                  {isCountingIn ? "COUNTING IN TO" : "CURRENT SECTION"}
                </div>
                <div className="text-base font-black text-[#7bd0ff] truncate leading-tight">
                  {activeSectionTitle}
                </div>
              </div>

              <div className="text-right min-w-0">
                <div className="text-[9px] font-black tracking-[0.18em] text-[#8d90a0] uppercase">NEXT</div>
                <div className="text-xs font-extrabold text-[#e5e1e4] truncate leading-tight">
                  {nextSectionTitle}
                </div>
              </div>
            </div>

            {/* 4-Step Metronome Pulse Blocks (Amber Downbeat 1, Cobalt Beats 2-4) */}
            <div className="grid grid-cols-4 gap-1.5">
              {[1, 2, 3, 4].map((beat) => {
                const isActive = isPlaying && visualBeat === beat;
                const isDownbeat = beat === 1;
                return (
                  <div
                    key={beat}
                    className={`h-10 rounded-xl flex items-center justify-center font-mono text-xs font-black transition-all duration-75 ${
                      isActive
                        ? isDownbeat
                          ? "bg-[#FABA37] text-[#0e0e10] shadow-[0_0_16px_rgba(250,186,55,0.75)] scale-[1.03]"
                          : "bg-[#2563eb] text-white shadow-[0_0_14px_rgba(37,99,235,0.65)] scale-[1.02]"
                        : "bg-[#27272A] text-[#8d90a0] border border-white/5"
                    }`}
                  >
                    {beat}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section Duration Progress Bar */}
          {activeTrack?.sequence.length ? (
            <div className="w-full flex flex-col gap-1">
              <div className="flex items-center justify-between text-[9px] font-black tracking-[0.16em] text-[#8d90a0] uppercase">
                <span className="flex items-center gap-1.5">
                  <span>Section Duration</span>
                  {isHolding && <span className="text-[#FABA37] animate-pulse">• LOOP HOLD ACTIVE</span>}
                </span>
                {sectionBeats.total > 0 && (
                  <span className="font-mono tabular-nums text-[#7bd0ff]">
                    Bar {Math.min(Math.ceil(sectionBeats.total / 4), Math.floor(Math.max(0, sectionBeats.current - 1) / 4) + 1)}/{Math.ceil(sectionBeats.total / 4)} • Beat {sectionBeats.current}/{sectionBeats.total}
                  </span>
                )}
              </div>
              <div className="w-full h-1.5 bg-[#0e0e10] rounded-full overflow-hidden">
                <div
                  className="w-full h-full bg-[#7bd0ff] origin-left will-change-transform"
                  style={{
                    transform: "scaleX(var(--live-section-progress, 0))",
                  }}
                />
              </div>
            </div>
          ) : null}
        </section>

        {/* MOBILE VIEW SWITCHER (Vertical Portrait Phones < md) */}
        <div className="md:hidden grid grid-cols-2 gap-1.5 bg-[#1c1b1d] p-1 rounded-xl border border-white/10">
          <button
            type="button"
            onClick={() => setMobileTab("pads")}
            className={`py-2 rounded-lg text-[10px] font-black tracking-[0.16em] uppercase flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              mobileTab === "pads"
                ? "bg-[#2563eb] text-white shadow-[0_0_12px_rgba(37,99,235,0.4)]"
                : "text-[#8d90a0] hover:text-white"
            }`}
          >
            <span className="material-symbols-outlined text-[16px]">grid_view</span>
            <span>Pad Matrix</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("sequence")}
            className={`py-2 rounded-lg text-[10px] font-black tracking-[0.16em] uppercase flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              mobileTab === "sequence"
                ? "bg-[#2563eb] text-white shadow-[0_0_12px_rgba(37,99,235,0.4)]"
                : "text-[#8d90a0] hover:text-white"
            }`}
          >
            <span className="material-symbols-outlined text-[16px]">playlist_play</span>
            <span>Tracks & Cues ({activeTrack?.sequence.length || 0})</span>
          </button>
        </div>

        {/* RESPONSIVE WORKSPACE: Stacked Mobile Tabs -> Dual-Pane Tablet/PC Workstation */}
        <div className="md:flex-1 flex flex-col md:grid md:grid-cols-12 gap-3 md:min-h-0">
          <div className={`${mobileTab === "pads" ? "flex" : "hidden"} md:flex md:col-span-7 flex-col md:min-h-0`}>
            {renderPadMatrixPanel()}
          </div>
          <div className={`${mobileTab === "sequence" ? "flex" : "hidden"} md:flex md:col-span-5 flex-col md:min-h-0`}>
            {renderSequenceManagerPanel()}
          </div>
        </div>
      </main>

      {/* FIXED BOTTOM MASTER TRANSPORT DECK (Wrapped inside PC side nav, moves above mobile nav when stopped) */}
      <footer
        className={`fixed left-0 right-0 z-30 bg-[#18181B] border-t border-white/10 px-3 sm:px-6 py-2.5 shadow-[0_-16px_36px_rgba(0,0,0,0.85)] transition-all duration-200 ${
          isPlaying ? "md:left-0 bottom-0" : "md:left-20 bottom-[68px] md:bottom-0"
        }`}
      >
        <div className="max-w-[1600px] mx-auto flex items-center justify-between gap-3">
          {/* Primary Transport Play/Pause/Stop/Hold Cluster */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={stopAndReturnToStart}
              className="w-10 h-11 rounded-xl bg-[#27272A] hover:bg-[#353437] text-white flex items-center justify-center active:scale-95 transition-all cursor-pointer"
              title="Stop & Rewind to Bar 1"
            >
              <span className="material-symbols-outlined text-[20px]">first_page</span>
            </button>

            <button
              type="button"
              onClick={togglePlayback}
              className={`w-14 h-11 rounded-xl flex items-center justify-center text-white active:scale-95 transition-all cursor-pointer ${
                isPlaying
                  ? "bg-emerald-600 shadow-[0_0_20px_rgba(16,185,129,0.5)]"
                  : "bg-[#2563eb] shadow-[0_0_20px_rgba(37,99,235,0.55)]"
              }`}
              title="Play / Stop (Space)"
            >
              <span className="material-symbols-outlined text-[26px]">
                {isPlaying ? "pause" : "play_arrow"}
              </span>
            </button>

            <button
              type="button"
              onClick={stopEngine}
              className="w-10 h-11 rounded-xl bg-[#27272A] hover:bg-[#353437] text-[#ffb4ab] flex items-center justify-center active:scale-95 transition-all cursor-pointer"
              title="Stop"
            >
              <span className="material-symbols-outlined text-[20px]">stop</span>
            </button>

            <button
              type="button"
              onClick={() => setIsHolding((h) => !h)}
              disabled={!isPlaying || !activeTrack?.sequence.length}
              className={`w-10 h-11 rounded-xl flex items-center justify-center active:scale-95 transition-all cursor-pointer disabled:opacity-35 ${
                isHolding
                  ? "bg-[#FABA37]/20 border border-[#FABA37] text-[#FABA37]"
                  : "bg-[#27272A] hover:bg-[#353437] text-[#7bd0ff]"
              }`}
              title="Loop / Hold Current Section"
            >
              <span className="material-symbols-outlined text-[20px]">
                {isHolding ? "lock" : "repeat"}
              </span>
            </button>
          </div>

          {/* Quick Inline Click & Guide Faders (Tablet & Desktop) */}
          <div className="hidden md:flex items-center gap-5 bg-[#0e0e10] border border-white/5 px-4 py-2 rounded-xl">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsClickMuted((m) => !m)}
                className={`text-[10px] font-black tracking-wider uppercase cursor-pointer ${
                  isClickMuted ? "text-[#ffb4ab] line-through" : "text-[#7bd0ff]"
                }`}
              >
                CLICK
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={clickVolume}
                onChange={(e) => setClickVolume(parseFloat(e.target.value))}
                className="w-24 accent-[#7bd0ff] h-1.5 bg-[#353437] rounded-lg cursor-pointer"
              />
              <span className="text-[11px] font-mono text-white tabular-nums w-9">
                {Math.round(clickVolume * 100)}%
              </span>
            </div>

            <div className="w-px h-4 bg-white/10" />

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsGuideMuted((m) => !m)}
                className={`text-[10px] font-black tracking-wider uppercase cursor-pointer ${
                  isGuideMuted ? "text-[#ffb4ab] line-through" : "text-[#b4c5ff]"
                }`}
              >
                GUIDE
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={guideVolume}
                onChange={(e) => setGuideVolume(parseFloat(e.target.value))}
                className="w-24 accent-[#2563eb] h-1.5 bg-[#353437] rounded-lg cursor-pointer"
              />
              <span className="text-[11px] font-mono text-white tabular-nums w-9">
                {Math.round(guideVolume * 100)}%
              </span>
            </div>
          </div>

        </div>
      </footer>

      {/* ========================================================================
          8-FADER STAGE CONSOLE, STEMS FOLDER, GOOGLE DRIVE & YOUTUBE MIXER MODAL
      ======================================================================== */}
      {isMixerOpen && (
        <div className="fixed inset-0 z-[350000] bg-[#09090B] sm:bg-[#09090B]/95 flex items-end sm:items-center justify-center sm:p-4">
          <div className="bg-[#18181B] border border-white/10 rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-4xl max-h-[92dvh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b border-white/10 bg-[#131315] shrink-0">
              <div className="flex items-center gap-2.5">
                <span className="material-symbols-outlined text-[#7bd0ff]">sliders</span>
                <div>
                  <h3 className="text-base font-black text-white tracking-tight">
                    {audioSource === "local" ? "8-Channel Stage Console & Stems Manager" : "3-Channel YouTube Backing Console"}
                  </h3>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-[#8d90a0]">
                    {activeTrack?.title || "Active Track"} • {audioSource === "local" ? "Local / Stems (8 Ch)" : "YouTube Backing (3 Ch)"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsMixerOpen(false)}
                className="w-9 h-9 rounded-full bg-[#27272A] flex items-center justify-center text-[#c3c6d7] hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
              {/* Source Switcher + Stems/ZIP Folder Linker + Google Drive */}
              {activeTrack && (
                <div className="bg-[#131315] border border-white/10 rounded-2xl p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1 bg-[#0e0e10] p-1 rounded-xl border border-white/10">
                      <button
                        type="button"
                        onClick={() => setAudioSource("local")}
                        className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider cursor-pointer ${
                          audioSource === "local" ? "bg-[#2563eb] text-white" : "text-[#8d90a0] hover:text-white"
                        }`}
                      >
                        Local / Stems ({stemChannels.length})
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          isOnline ? setAudioSource("youtube") : openNoConnectionModal("YouTube playback")
                        }
                        className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider cursor-pointer ${
                          audioSource === "youtube" ? "bg-[#2563eb] text-white" : "text-[#8d90a0] hover:text-white"
                        }`}
                      >
                        YouTube Backing
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={(el) => {
                          folderFallbackInputRef.current = el;
                          if (el) {
                            el.setAttribute("webkitdirectory", "");
                            el.setAttribute("directory", "");
                          }
                        }}
                        type="file"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          const files = Array.from(e.currentTarget.files || []);
                          e.currentTarget.value = "";
                          void handleFallbackFolderSelected(files);
                        }}
                      />

                      <input
                        ref={stemFileInputRef}
                        type="file"
                        accept="audio/*,.zip,application/zip"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          const files = Array.from(e.currentTarget.files || []);
                          e.currentTarget.value = "";
                          void ingestAudioFilesForTrack(files);
                        }}
                      />

                      <button
                        type="button"
                        disabled={stemsBusy || !realUserId}
                        onClick={() => {
                          if (folderState !== "ready") {
                            void handleLinkOrReconnectStemsFolder();
                          } else {
                            stemFileInputRef.current?.click();
                          }
                        }}
                        title={
                          folderState === "ready"
                            ? `Linked folder: ${folderName || "Stems"} — click to import Stems or ZIP files`
                            : "Link your local Stems / ZIP folder first"
                        }
                        className={`px-3 py-1.5 rounded-xl border text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer disabled:opacity-40 ${
                          folderState === "ready"
                            ? "bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-400/40 text-emerald-300"
                            : "bg-[#27272A] hover:bg-[#353437] border-white/10 text-[#7bd0ff]"
                        }`}
                      >
                        <span className="material-symbols-outlined text-[15px]">
                          {folderState === "ready" ? "upload_file" : "folder_open"}
                        </span>
                        <span>
                          {folderState === "reconnect"
                            ? "Reconnect Stems / ZIP Folder"
                            : folderState === "ready"
                              ? "Stems / ZIP"
                              : "Link Stems / ZIP Folder"}
                        </span>
                      </button>

                      {folderState === "ready" && (
                        <button
                          type="button"
                          disabled={stemsBusy || !realUserId}
                          onClick={() => void handleLinkOrReconnectStemsFolder()}
                          title={`Linked folder: ${folderName || "Stems"} — click to change folder`}
                          className="px-2.5 py-1.5 rounded-xl bg-[#27272A] hover:bg-[#353437] border border-white/10 text-[10px] font-black uppercase tracking-wider text-[#c3c6d7] flex items-center gap-1 cursor-pointer disabled:opacity-40"
                        >
                          <span className="material-symbols-outlined text-[14px] text-emerald-400">folder</span>
                          <span className="max-w-[110px] truncate">{folderName || "Linked"}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={stemsBusy}
                        onClick={() => void handleOpenGoogleDriveStems(false)}
                        className="px-3 py-1.5 rounded-xl bg-[#2563eb] hover:bg-blue-500 text-[10px] font-black uppercase tracking-wider text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                      >
                        <span className="material-symbols-outlined text-[15px]">cloud_download</span>
                        <span>Google Drive</span>
                      </button>
                    </div>
                  </div>

                  {stemsBusy && (
                    <div className="text-xs font-bold text-[#7bd0ff] bg-[#0e0e10] px-3 py-2 rounded-xl border border-[#7bd0ff]/20">
                      Loading and decoding multitrack stems...
                    </div>
                  )}
                  {stemsStatus && !stemsError && (
                    <div className="text-xs font-bold text-emerald-300 bg-emerald-500/10 px-3 py-2 rounded-xl border border-emerald-400/25">
                      {stemsStatus}
                    </div>
                  )}
                  {stemsError && (
                    <div className="text-xs font-bold text-[#ffb4ab] bg-[#93000a]/30 px-3 py-2 rounded-xl border border-[#ffb4ab]/30">
                      {stemsError}
                    </div>
                  )}

                  {/* Track Tempo (BPM / Tap) + YouTube URL & Sync Offset */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-white/5">
                    <div>
                      <label className="text-[9px] font-black uppercase tracking-widest text-[#8d90a0] block mb-1">
                        Track Tempo (BPM)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateActiveTrack("bpm", Math.max(40, (activeTrack.bpm || 120) - 1))}
                          className="w-8 h-8 rounded-lg bg-[#2a2a2c] hover:bg-[#353437] text-white flex items-center justify-center active:scale-95 cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[16px]">remove</span>
                        </button>
                        <input
                          type="number"
                          min={40}
                          max={300}
                          value={activeTrack.bpm || 120}
                          onChange={(e) =>
                            updateActiveTrack("bpm", Math.max(40, Math.min(300, Number(e.target.value) || 120)))
                          }
                          className="w-16 h-8 bg-[#0e0e10] border border-white/10 rounded-lg text-center text-xs font-mono font-black text-white outline-none focus:border-[#2563eb] tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() => updateActiveTrack("bpm", Math.min(300, (activeTrack.bpm || 120) + 1))}
                          className="w-8 h-8 rounded-lg bg-[#2a2a2c] hover:bg-[#353437] text-white flex items-center justify-center active:scale-95 cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[16px]">add</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCustomTrackBpm(String(activeTrack.bpm || 120));
                            setTapTimestamps([]);
                            setIsTapBpmModalOpen(true);
                          }}
                          className="px-2.5 h-8 rounded-lg bg-[#353437] hover:bg-[#434655] text-[#7bd0ff] text-[10px] font-black tracking-wider uppercase active:scale-95 cursor-pointer"
                        >
                          TAP
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="text-[9px] font-black uppercase tracking-widest text-[#8d90a0] block mb-1">
                        YouTube URL
                      </label>
                      <input
                        type="text"
                        value={activeTrack.youtubeUrl || ""}
                        onChange={(e) => updateActiveTrack("youtubeUrl", e.target.value)}
                        placeholder="https://youtube.com/watch?v=..."
                        className="w-full h-8 bg-[#0e0e10] border border-white/10 rounded-lg px-2.5 text-xs text-white outline-none focus:border-[#2563eb]"
                      />
                    </div>
                    <div>
                      <label className="text-[9px] font-black uppercase tracking-widest text-[#8d90a0] block mb-1">
                        YT Sync Offset (ms)
                      </label>
                      <input
                        type="number"
                        step={10}
                        value={activeTrack.youtubeSyncOffsetMs || 0}
                        onChange={(e) => updateActiveTrack("youtubeSyncOffsetMs", Number(e.target.value) || 0)}
                        className="w-full h-8 bg-[#0e0e10] border border-white/10 rounded-lg px-2.5 text-xs font-mono text-white outline-none focus:border-[#2563eb]"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* DYNAMIC CONSOLE STRIPS: 8 Channels in Local/Stems Mode, 3 Channels in YouTube Mode */}
              <div className="bg-[#131315] border border-white/10 rounded-2xl p-3.5">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-[10px] font-black uppercase tracking-[0.18em] text-[#e5e1e4]">
                    {audioSource === "local"
                      ? "8-Channel Console Strips (Local / Stems)"
                      : "3-Channel Console Strips (YouTube Backing)"}
                  </span>
                  <span className="text-[10px] font-mono text-[#8d90a0]">
                    {audioSource === "local"
                      ? "Ch 1: Click & Guide • Ch 2: Stem Master • Ch 3–8: Stems"
                      : "Ch 1: Click • Ch 2: Guide • Ch 3: YouTube"}
                  </span>
                </div>

                {audioSource === "local" ? (
                  <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
                    {/* Strip 1: CLICK & GUIDE */}
                    <div className="bg-[#201f22] border border-white/10 rounded-xl p-2 flex flex-col items-center gap-2">
                      <span className="text-[9px] font-black tracking-wider uppercase text-[#7bd0ff] truncate max-w-full">
                        CLICK & GUIDE
                      </span>
                      <span className="text-[10px] font-mono font-bold text-white tabular-nums">
                        {Math.round(((clickVolume + guideVolume) / 2) * 100)}%
                      </span>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.02"
                        value={(clickVolume + guideVolume) / 2}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          setClickVolume(v);
                          setGuideVolume(v);
                        }}
                        className="w-full accent-[#7bd0ff] h-2 bg-[#353437] rounded-lg cursor-pointer"
                      />
                      <div className="flex items-center gap-1 w-full">
                        <button
                          type="button"
                          title="Mute / Unmute Click"
                          onClick={() => setIsClickMuted((m) => !m)}
                          className={`flex-1 py-1 rounded text-[9px] font-black uppercase cursor-pointer ${
                            isClickMuted ? "bg-[#93000a] text-[#ffb4ab] line-through" : "bg-[#7bd0ff] text-[#0e0e10]"
                          }`}
                        >
                          CLK
                        </button>
                        <button
                          type="button"
                          title="Mute / Unmute Guide"
                          onClick={() => setIsGuideMuted((m) => !m)}
                          className={`flex-1 py-1 rounded text-[9px] font-black uppercase cursor-pointer ${
                            isGuideMuted ? "bg-[#93000a] text-[#ffb4ab] line-through" : "bg-[#b4c5ff] text-[#0e0e10]"
                          }`}
                        >
                          GDE
                        </button>
                      </div>
                    </div>

                    {/* Strip 2: STEM MASTER */}
                    <div className="bg-[#201f22] border border-emerald-400/25 rounded-xl p-2 flex flex-col items-center gap-2">
                      <span className="text-[9px] font-black tracking-wider uppercase text-emerald-300 truncate max-w-full">
                        STEM MASTER
                      </span>
                      <span className="text-[10px] font-mono font-bold text-white tabular-nums">
                        {Math.round(stemsMasterVolume * 100)}%
                      </span>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.02"
                        value={stemsMasterVolume}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          setStemsMasterVolume(v);
                          try {
                            getMultitrackEngine().setMasterVolume(v);
                          } catch {}
                        }}
                        className="w-full accent-emerald-400 h-2 bg-[#353437] rounded-lg cursor-pointer"
                      />
                      <div className="flex items-center gap-1 w-full">
                        <button
                          type="button"
                          onClick={() => setIsStemMasterMuted((m) => !m)}
                          className={`flex-1 py-1 rounded text-[9px] font-black uppercase cursor-pointer ${
                            isStemMasterMuted ? "bg-emerald-400 text-[#0e0e10]" : "bg-[#2a2a2c] text-[#c3c6d7]"
                          }`}
                        >
                          M
                        </button>
                      </div>
                    </div>

                    {/* Strips 3–8: STEM SLOTS (Drums, Bass, Keys, Other, Guitar, Vocals) */}
                    {STEM_MIDI_ACTION_GROUPS.map((group) => {
                      const items = stemMixes.map((mix) => ({
                        ...mix,
                        role:
                          stemChannels.find((c) => c.stem.stemId === mix.id)?.stem.role ??
                          inferStemRole(mix.id),
                      }));
                      const grouped = groupStemSlots(items);
                      const slotStems = grouped[group.slot];
                      const first = slotStems[0];
                      const vol = first ? first.volume : 1;
                      const muted = Boolean(first?.muted);
                      const solo = Boolean(first?.solo);
                      const hasSlotStems = slotStems.length > 0;

                      return (
                        <div
                          key={group.slot}
                          className={`bg-[#201f22] border rounded-xl p-2 flex flex-col items-center gap-2 ${
                            hasSlotStems ? "border-white/15" : "border-white/5 opacity-55"
                          }`}
                        >
                          <span className="text-[9px] font-black tracking-wider uppercase text-[#e5e1e4] truncate max-w-full">
                            {group.label}
                          </span>
                          <span className="text-[10px] font-mono font-bold text-white tabular-nums">
                            {hasSlotStems ? `${Math.round(vol * 100)}%` : "--"}
                          </span>
                          <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.02"
                            disabled={!hasSlotStems}
                            value={vol}
                            onChange={(e) => updateStemSlotMix(group.slot, "vol", parseFloat(e.target.value))}
                            className="w-full accent-[#7bd0ff] h-2 bg-[#353437] rounded-lg cursor-pointer disabled:opacity-40"
                          />
                          <div className="flex items-center gap-1 w-full">
                            <button
                              type="button"
                              disabled={!hasSlotStems}
                              onClick={() => updateStemSlotMix(group.slot, "mute")}
                              className={`flex-1 py-1 rounded text-[9px] font-black uppercase cursor-pointer disabled:opacity-40 ${
                                muted ? "bg-[#7bd0ff] text-[#0e0e10]" : "bg-[#2a2a2c] text-[#c3c6d7]"
                              }`}
                            >
                              M
                            </button>
                            <button
                              type="button"
                              disabled={!hasSlotStems}
                              onClick={() => updateStemSlotMix(group.slot, "solo")}
                              className={`flex-1 py-1 rounded text-[9px] font-black uppercase cursor-pointer disabled:opacity-40 ${
                                solo ? "bg-[#FABA37] text-[#0e0e10]" : "bg-[#2a2a2c] text-[#c3c6d7]"
                              }`}
                            >
                              S
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-3 max-w-xl mx-auto">
                    {/* Strip 1: CLICK */}
                    <div className="bg-[#201f22] border border-white/10 rounded-xl p-3 flex flex-col items-center gap-2">
                      <span className="text-[9px] font-black tracking-wider uppercase text-[#7bd0ff]">CLICK</span>
                      <span className="text-[10px] font-mono font-bold text-white tabular-nums">
                        {Math.round(clickVolume * 100)}%
                      </span>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.02"
                        value={clickVolume}
                        onChange={(e) => setClickVolume(parseFloat(e.target.value))}
                        className="w-full accent-[#7bd0ff] h-2 bg-[#353437] rounded-lg cursor-pointer"
                      />
                      <div className="flex items-center gap-1 w-full">
                        <button
                          type="button"
                          onClick={() => setIsClickMuted((m) => !m)}
                          className={`flex-1 py-1 rounded text-[9px] font-black uppercase cursor-pointer ${
                            isClickMuted ? "bg-[#7bd0ff] text-[#0e0e10]" : "bg-[#2a2a2c] text-[#c3c6d7]"
                          }`}
                        >
                          M
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsClickSolo((s) => !s)}
                          className={`flex-1 py-1 rounded text-[9px] font-black uppercase cursor-pointer ${
                            isClickSolo ? "bg-[#FABA37] text-[#0e0e10]" : "bg-[#2a2a2c] text-[#c3c6d7]"
                          }`}
                        >
                          S
                        </button>
                      </div>
                    </div>

                    {/* Strip 2: GUIDE */}
                    <div className="bg-[#201f22] border border-white/10 rounded-xl p-3 flex flex-col items-center gap-2">
                      <span className="text-[9px] font-black tracking-wider uppercase text-[#b4c5ff]">GUIDE</span>
                      <span className="text-[10px] font-mono font-bold text-white tabular-nums">
                        {Math.round(guideVolume * 100)}%
                      </span>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.02"
                        value={guideVolume}
                        onChange={(e) => setGuideVolume(parseFloat(e.target.value))}
                        className="w-full accent-[#2563eb] h-2 bg-[#353437] rounded-lg cursor-pointer"
                      />
                      <div className="flex items-center gap-1 w-full">
                        <button
                          type="button"
                          onClick={() => setIsGuideMuted((m) => !m)}
                          className={`flex-1 py-1 rounded text-[9px] font-black uppercase cursor-pointer ${
                            isGuideMuted ? "bg-[#7bd0ff] text-[#0e0e10]" : "bg-[#2a2a2c] text-[#c3c6d7]"
                          }`}
                        >
                          M
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsGuideSolo((s) => !s)}
                          className={`flex-1 py-1 rounded text-[9px] font-black uppercase cursor-pointer ${
                            isGuideSolo ? "bg-[#FABA37] text-[#0e0e10]" : "bg-[#2a2a2c] text-[#c3c6d7]"
                          }`}
                        >
                          S
                        </button>
                      </div>
                    </div>

                    {/* Strip 3: YOUTUBE */}
                    <div className="bg-[#201f22] border border-rose-500/25 rounded-xl p-3 flex flex-col items-center gap-2">
                      <span className="text-[9px] font-black tracking-wider uppercase text-rose-400">YOUTUBE</span>
                      <span className="text-[10px] font-mono font-bold text-white tabular-nums">
                        {Math.round(youtubeVolume * 100)}%
                      </span>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.02"
                        value={youtubeVolume}
                        onChange={(e) => setYoutubeVolume(parseFloat(e.target.value))}
                        className="w-full accent-rose-500 h-2 bg-[#353437] rounded-lg cursor-pointer"
                      />
                      <div className="flex items-center gap-1 w-full">
                        <button
                          type="button"
                          onClick={() => setIsYoutubeMuted((m) => !m)}
                          className={`flex-1 py-1 rounded text-[9px] font-black uppercase cursor-pointer ${
                            isYoutubeMuted ? "bg-[#7bd0ff] text-[#0e0e10]" : "bg-[#2a2a2c] text-[#c3c6d7]"
                          }`}
                        >
                          M
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsYoutubeSolo((s) => !s)}
                          className={`flex-1 py-1 rounded text-[9px] font-black uppercase cursor-pointer ${
                            isYoutubeSolo ? "bg-[#FABA37] text-[#0e0e10]" : "bg-[#2a2a2c] text-[#c3c6d7]"
                          }`}
                        >
                          S
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Loaded Individual Stem Files (Role Assignment & Removal) */}
              {audioSource === "local" && stemChannels.length > 0 && (
                <div className="bg-[#131315] border border-white/10 rounded-2xl p-3.5 space-y-2">
                  <div className="text-[10px] font-black uppercase tracking-[0.18em] text-[#8d90a0]">
                    Loaded Stem Tracks ({stemChannels.length})
                  </div>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {stemChannels.map((ch) => (
                      <div
                        key={ch.stem.stemId}
                        className="flex items-center justify-between gap-2 bg-[#201f22] px-3 py-2 rounded-xl border border-white/5"
                      >
                        <span className="text-xs font-bold text-white truncate flex-1">{ch.stem.label}</span>
                        <select
                          value={ch.stem.role}
                          onChange={(e) => {
                            const nextRole = e.target.value as StemRole;
                            const updatedStem = {
                              ...ch.stem,
                              role: nextRole,
                              updatedAt: new Date().toISOString(),
                            };
                            setStemChannels((prev) =>
                              prev.map((item) =>
                                item.stem.stemId === ch.stem.stemId ? { ...item, stem: updatedStem } : item,
                              ),
                            );
                            if (!ch.folder) void saveSongAudioStem(updatedStem);
                          }}
                          className="bg-[#0e0e10] border border-white/10 rounded-lg px-2 py-1 text-[10px] font-bold text-[#7bd0ff] outline-none cursor-pointer"
                        >
                          {STEM_ROLE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={async () => {
                            hiddenFolderFilesRef.current.add(ch.stem.fileName);
                            if (!ch.folder) {
                              await removeSongAudioStem(ch.stem.ownerId, ch.stem.songId, ch.stem.stemId);
                            }
                            const rev = ++stemLoadRevisionRef.current;
                            await reloadTrackStems(stemFolderHandleRef.current, rev);
                          }}
                          className="w-7 h-7 rounded-lg bg-[#93000a]/30 text-[#ffb4ab] hover:bg-[#93000a] hover:text-white flex items-center justify-center cursor-pointer"
                          title="Remove Stem"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Pan Right + Click Timbre */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#131315] border border-white/10 rounded-2xl p-3.5">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[10px] font-black uppercase tracking-widest text-white">
                      Hard Pan Right (IEM Split)
                    </div>
                    <div className="text-[10px] text-[#8d90a0]">
                      {isHardPanRight ? "Click/Guide Right • Music Left" : "Center Stereo"}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isHardPanRight}
                    onClick={() => setIsHardPanRight(!isHardPanRight)}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                      isHardPanRight ? "border-[#2563eb] bg-[#2563eb]" : "border-white/15 bg-[#2a2a2c]"
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                        isHardPanRight ? "translate-x-5" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>

                <div className="flex flex-col justify-between space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[#8d90a0]">
                    Metronome Timbre
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(["blip", "bell", "block", "glass"] as const).map((sound) => (
                      <button
                        key={sound}
                        type="button"
                        onClick={() => {
                          setClickSound(sound);
                          playZeroLatencyAudio(`metronome_${sound}_1`, clickVolume);
                        }}
                        className={`py-2.5 rounded-xl border text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${
                          clickSound === sound
                            ? "bg-[#2563eb] border-[#2563eb] text-white"
                            : "bg-[#201f22] border-white/10 text-[#8d90a0] hover:text-white"
                        }`}
                      >
                        {sound}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-white/10 bg-[#131315] shrink-0">
              <button
                type="button"
                onClick={() => setIsMixerOpen(false)}
                className="w-full py-3 bg-[#2563eb] hover:bg-blue-500 text-white font-black text-xs uppercase tracking-widest rounded-xl cursor-pointer transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================
          SEPARATE GOOGLE DRIVE STEMS BROWSER & DOWNLOADER MODAL
      ======================================================================== */}
      {isDriveOpen && (
        <div className="fixed inset-0 z-[450000] flex items-end justify-center p-0 sm:items-center sm:p-4">
          <div
            className="absolute inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => {
              if (!driveDownloadingId) setIsDriveOpen(false);
            }}
          />
          <div className="relative z-10 flex w-full max-h-[88dvh] flex-col overflow-hidden rounded-t-3xl border border-white/15 bg-[#18181B] shadow-2xl sm:max-w-xl sm:rounded-3xl">
            <div className="flex items-center justify-between border-b border-white/10 bg-[#131315] px-5 py-4 shrink-0">
              <div>
                <h4 className="text-sm font-black uppercase tracking-wider text-white">
                  Google Drive Stems Browser
                </h4>
                <p className="text-[11px] font-medium text-[#8d90a0]">
                  Select a song ZIP or stem audio file to download &amp; load for{" "}
                  <span className="text-white font-semibold">{activeTrack?.title || "this track"}</span>.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isListingDrive || Boolean(driveDownloadingId)}
                  onClick={() => void handleOpenGoogleDriveStems(true)}
                  className="rounded-lg border border-white/10 bg-[#27272A] px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-[#e5e1e4] hover:bg-[#353437] cursor-pointer disabled:opacity-40"
                >
                  {isListingDrive ? "Refreshing..." : "Refresh"}
                </button>
                <button
                  type="button"
                  disabled={Boolean(driveDownloadingId)}
                  onClick={() => setIsDriveOpen(false)}
                  className="w-8 h-8 rounded-full bg-[#27272A] text-[#c3c6d7] hover:text-white flex items-center justify-center cursor-pointer disabled:opacity-40"
                >
                  ✕
                </button>
              </div>
            </div>

            {(() => {
              const matchedFiles = findMatchingDriveStemFiles(driveFiles, activeTrack?.title);
              const primaryZipMatch = matchedFiles.find((f) => /\.zip$/i.test(f.name));
              const quickTargets = primaryZipMatch ? [primaryZipMatch] : matchedFiles;
              const filteredFiles = driveFiles.filter((file) =>
                file.name.toLowerCase().includes(driveSearchQuery.trim().toLowerCase()),
              );
              const loadedLabel = driveProgress ? formatDriveFileSize(String(driveProgress.loadedBytes)) : null;
              const totalLabel = driveProgress?.totalBytes ? formatDriveFileSize(String(driveProgress.totalBytes)) : null;

              return (
                <div className="flex flex-1 flex-col overflow-hidden p-4 sm:p-5 gap-3">
                  {stemsError && (
                    <div className="rounded-xl border border-[#ffb4ab]/30 bg-[#93000a]/30 px-3.5 py-2.5 text-xs font-bold text-[#ffb4ab]">
                      {stemsError}
                    </div>
                  )}

                  {quickTargets.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3.5 py-2.5">
                      <div className="min-w-0">
                        <div className="text-[10px] font-black uppercase tracking-wider text-emerald-300">
                          Matched for {activeTrack?.title}
                        </div>
                        <div className="truncate text-xs font-semibold text-white">
                          {quickTargets[0].name}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(driveDownloadingId) || isListingDrive}
                        onClick={() => void handleDownloadDriveStem(quickTargets[0])}
                        className="shrink-0 rounded-lg bg-emerald-500 px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-zinc-950 hover:bg-emerald-400 cursor-pointer disabled:opacity-40"
                      >
                        {driveDownloadingId === quickTargets[0].id ? "Downloading..." : "Download & Load"}
                      </button>
                    </div>
                  )}

                  {(driveStatus || driveProgress) && (
                    <div className="rounded-xl border border-[#7bd0ff]/30 bg-[#0e0e10] px-3.5 py-2.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="truncate font-semibold text-[#7bd0ff]">
                          {driveStatus ?? "Downloading..."}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] font-bold tabular-nums text-white">
                          {driveProgress?.percent !== null && driveProgress?.percent !== undefined
                            ? `${driveProgress.percent}%${loadedLabel && totalLabel ? ` • ${loadedLabel} / ${totalLabel}` : ""}`
                            : loadedLabel ?? ""}
                        </span>
                      </div>
                      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#27272A]">
                        <div
                          className="h-full rounded-full bg-[#2563eb] transition-all duration-150"
                          style={
                            driveProgress?.percent !== null && driveProgress?.percent !== undefined
                              ? { width: `${driveProgress.percent}%` }
                              : { width: "50%" }
                          }
                        />
                      </div>
                    </div>
                  )}

                  <input
                    type="search"
                    value={driveSearchQuery}
                    onChange={(e) => setDriveSearchQuery(e.target.value)}
                    placeholder="Search song ZIP or stem in Google Drive..."
                    className="w-full rounded-xl border border-white/10 bg-[#0e0e10] px-3 py-2 text-xs font-medium text-white placeholder:text-[#8d90a0] focus:border-[#2563eb] focus:outline-none"
                  />

                  <div className="flex-1 overflow-y-auto divide-y divide-white/5 rounded-xl border border-white/10 bg-[#131315]">
                    {isListingDrive ? (
                      <div className="p-6 text-center text-xs font-medium text-[#8d90a0]">
                        Scanning Google Drive stems folder...
                      </div>
                    ) : filteredFiles.length === 0 ? (
                      <div className="p-6 text-center text-xs font-medium text-[#8d90a0]">
                        {driveFiles.length === 0
                          ? "No .zip or stem audio files found in Google Drive."
                          : "No files match your search."}
                      </div>
                    ) : (
                      filteredFiles.map((file) => {
                        const isDownloading = driveDownloadingId === file.id;
                        const sizeLabel = formatDriveFileSize(file.size);
                        return (
                          <div
                            key={file.id}
                            className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-white/[0.03]"
                          >
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-white">{file.name}</div>
                              {sizeLabel && (
                                <div className="text-[10px] font-mono text-[#8d90a0]">{sizeLabel}</div>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={Boolean(driveDownloadingId)}
                              onClick={() => void handleDownloadDriveStem(file)}
                              className="shrink-0 rounded-lg bg-[#2563eb] hover:bg-blue-500 px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-white cursor-pointer disabled:opacity-40"
                            >
                              {isDownloading ? `${driveProgress?.percent ?? 0}%` : "Download"}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ========================================================================
          SEPARATE GOOGLE DRIVE STEMS BROWSER & DOWNLOADER MODAL
      ======================================================================== */}
      {isDriveOpen && (
        <div className="fixed inset-0 z-[450000] flex items-end justify-center p-0 sm:items-center sm:p-4">
          <div
            className="absolute inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => {
              if (!driveDownloadingId) setIsDriveOpen(false);
            }}
          />
          <div className="relative z-10 flex w-full max-h-[88dvh] flex-col overflow-hidden rounded-t-3xl border border-white/15 bg-[#18181B] shadow-2xl sm:max-w-xl sm:rounded-3xl">
            <div className="flex items-center justify-between border-b border-white/10 bg-[#131315] px-5 py-4 shrink-0">
              <div>
                <h4 className="text-sm font-black uppercase tracking-wider text-white">
                  Google Drive Stems Browser
                </h4>
                <p className="text-[11px] font-medium text-[#8d90a0]">
                  Select a song ZIP or stem audio file to download &amp; load for{" "}
                  <span className="text-white font-semibold">{activeTrack?.title || "this track"}</span>.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isListingDrive || Boolean(driveDownloadingId)}
                  onClick={() => void handleOpenGoogleDriveStems(true)}
                  className="rounded-lg border border-white/10 bg-[#27272A] px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-[#e5e1e4] hover:bg-[#353437] cursor-pointer disabled:opacity-40"
                >
                  {isListingDrive ? "Refreshing..." : "Refresh"}
                </button>
                <button
                  type="button"
                  disabled={Boolean(driveDownloadingId)}
                  onClick={() => setIsDriveOpen(false)}
                  className="w-8 h-8 rounded-full bg-[#27272A] text-[#c3c6d7] hover:text-white flex items-center justify-center cursor-pointer disabled:opacity-40"
                >
                  ✕
                </button>
              </div>
            </div>

            {(() => {
              const matchedFiles = findMatchingDriveStemFiles(driveFiles, activeTrack?.title);
              const primaryZipMatch = matchedFiles.find((f) => /\.zip$/i.test(f.name));
              const quickTargets = primaryZipMatch ? [primaryZipMatch] : matchedFiles;
              const filteredFiles = driveFiles.filter((file) =>
                file.name.toLowerCase().includes(driveSearchQuery.trim().toLowerCase()),
              );
              const loadedLabel = driveProgress ? formatDriveFileSize(String(driveProgress.loadedBytes)) : null;
              const totalLabel = driveProgress?.totalBytes ? formatDriveFileSize(String(driveProgress.totalBytes)) : null;

              return (
                <div className="flex flex-1 flex-col overflow-hidden p-4 sm:p-5 gap-3">
                  {stemsError && (
                    <div className="rounded-xl border border-[#ffb4ab]/30 bg-[#93000a]/30 px-3.5 py-2.5 text-xs font-bold text-[#ffb4ab]">
                      {stemsError}
                    </div>
                  )}

                  {quickTargets.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3.5 py-2.5">
                      <div className="min-w-0">
                        <div className="text-[10px] font-black uppercase tracking-wider text-emerald-300">
                          Matched for {activeTrack?.title}
                        </div>
                        <div className="truncate text-xs font-semibold text-white">
                          {quickTargets[0].name}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(driveDownloadingId) || isListingDrive}
                        onClick={() => void handleDownloadDriveStem(quickTargets[0])}
                        className="shrink-0 rounded-lg bg-emerald-500 px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-zinc-950 hover:bg-emerald-400 cursor-pointer disabled:opacity-40"
                      >
                        {driveDownloadingId === quickTargets[0].id ? "Downloading..." : "Download & Load"}
                      </button>
                    </div>
                  )}

                  {(driveStatus || driveProgress) && (
                    <div className="rounded-xl border border-[#7bd0ff]/30 bg-[#0e0e10] px-3.5 py-2.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="truncate font-semibold text-[#7bd0ff]">
                          {driveStatus ?? "Downloading..."}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] font-bold tabular-nums text-white">
                          {driveProgress?.percent !== null && driveProgress?.percent !== undefined
                            ? `${driveProgress.percent}%${loadedLabel && totalLabel ? ` • ${loadedLabel} / ${totalLabel}` : ""}`
                            : loadedLabel ?? ""}
                        </span>
                      </div>
                      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#27272A]">
                        <div
                          className="h-full rounded-full bg-[#2563eb] transition-all duration-150"
                          style={
                            driveProgress?.percent !== null && driveProgress?.percent !== undefined
                              ? { width: `${driveProgress.percent}%` }
                              : { width: "50%" }
                          }
                        />
                      </div>
                    </div>
                  )}

                  <input
                    type="search"
                    value={driveSearchQuery}
                    onChange={(e) => setDriveSearchQuery(e.target.value)}
                    placeholder="Search song ZIP or stem in Google Drive..."
                    className="w-full rounded-xl border border-white/10 bg-[#0e0e10] px-3 py-2 text-xs font-medium text-white placeholder:text-[#8d90a0] focus:border-[#2563eb] focus:outline-none"
                  />

                  <div className="flex-1 overflow-y-auto divide-y divide-white/5 rounded-xl border border-white/10 bg-[#131315]">
                    {isListingDrive ? (
                      <div className="p-6 text-center text-xs font-medium text-[#8d90a0]">
                        Scanning Google Drive stems folder...
                      </div>
                    ) : filteredFiles.length === 0 ? (
                      <div className="p-6 text-center text-xs font-medium text-[#8d90a0]">
                        {driveFiles.length === 0
                          ? "No .zip or stem audio files found in Google Drive."
                          : "No files match your search."}
                      </div>
                    ) : (
                      filteredFiles.map((file) => {
                        const isDownloading = driveDownloadingId === file.id;
                        const sizeLabel = formatDriveFileSize(file.size);
                        return (
                          <div
                            key={file.id}
                            className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-white/[0.03]"
                          >
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-white">{file.name}</div>
                              {sizeLabel && (
                                <div className="text-[10px] font-mono text-[#8d90a0]">{sizeLabel}</div>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={Boolean(driveDownloadingId)}
                              onClick={() => void handleDownloadDriveStem(file)}
                              className="shrink-0 rounded-lg bg-[#2563eb] hover:bg-blue-500 px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-white cursor-pointer disabled:opacity-40"
                            >
                              {isDownloading ? `${driveProgress?.percent ?? 0}%` : "Download"}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ========================================================================
          DEDICATED MD-LIVE MIDI SETUP MODAL (SOLID DARK + HANDS-OFF CONTROLS)
      ======================================================================== */}
      {keyboardMidiControls.isSetupOpen && (
        <div
          className="fixed inset-0 z-[350000] bg-[#09090B] sm:bg-[#09090B]/95 flex items-end sm:items-center justify-center sm:p-4"
          data-shortcuts-disabled="true"
        >
          <div className="bg-[#18181B] border border-white/10 rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden text-[#e5e1e4]">
            <header className="flex items-center justify-between border-b border-white/10 bg-[#131315] px-5 py-4 shrink-0">
              <div>
                <h2 className="text-base font-black text-white">MD Live MIDI & SMC Controller Setup</h2>
                <p className="mt-0.5 text-xs text-[#8d90a0]">
                  Pair your MIDI controller for hands-off tempo, cue building, and 8-fader stem mixing.
                </p>
              </div>
              <button
                type="button"
                onClick={() => keyboardMidiControls.setSetupOpen(false)}
                className="w-9 h-9 rounded-full bg-[#27272A] text-[#c3c6d7] hover:text-white flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </header>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
              <MidiProfileSwitcher
                profiles={keyboardMidiControls.profileDocument.profiles}
                activeProfileId={keyboardMidiControls.activeProfileId}
                onSelect={keyboardMidiControls.selectMidiProfile}
                onCreate={keyboardMidiControls.createMidiProfile}
                onRename={keyboardMidiControls.renameMidiProfile}
                onDelete={keyboardMidiControls.deleteMidiProfile}
                disabled={keyboardMidiControls.isLoading}
              />

              {/* Device Pairing */}
              <section className="space-y-3 rounded-2xl border border-white/10 bg-[#131315] p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">Controller Pairing</h3>
                    <p className="mt-0.5 text-xs text-[#8d90a0]">
                      {keyboardMidiControls.preferences.pairedDeviceId
                        ? `Paired: ${keyboardMidiControls.preferences.pairedDeviceName || "MIDI Controller"}`
                        : "No controller paired"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={!keyboardMidiControls.preferences.pairedDeviceId || keyboardMidiControls.isLoading}
                      onClick={keyboardMidiControls.applySmcStemPreset}
                      className="rounded-xl bg-[#27272A] border border-[#7bd0ff]/40 px-3 py-2 text-xs font-black text-[#7bd0ff] hover:bg-[#353437] disabled:opacity-40 cursor-pointer"
                    >
                      Auto-Map SMC Strips 1–8
                    </button>
                    <button
                      type="button"
                      onClick={keyboardMidiControls.scanMidiDevices}
                      className="rounded-xl bg-[#2563eb] px-3 py-2 text-xs font-black text-white hover:bg-blue-500 cursor-pointer"
                    >
                      Scan MIDI
                    </button>
                  </div>
                </div>

                {keyboardMidiControls.devices.length > 0 && (
                  <select
                    value={keyboardMidiControls.preferences.pairedDeviceId ?? ""}
                    onChange={(e) => keyboardMidiControls.pairDevice(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-[#0e0e10] px-3 py-2 text-sm text-white outline-none"
                  >
                    <option value="">Unpair controller</option>
                    {keyboardMidiControls.devices.map((device) => (
                      <option key={device.id} value={device.id}>
                        {device.name}
                      </option>
                    ))}
                  </select>
                )}

                <p className="text-xs text-[#8d90a0]">
                  Last MIDI input: <span className="text-white font-mono">{keyboardMidiControls.lastMidiMessage ?? "Waiting for input..."}</span>
                </p>
              </section>

              {keyboardMidiControls.learningAction && (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#2563eb] bg-[#1a2033] px-4 py-3 text-sm">
                  <span>
                    Move a fader or press a button on your controller to assign{" "}
                    <strong className="text-[#7bd0ff]">{keyboardMidiControls.learningAction}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={keyboardMidiControls.cancelMidiLearn}
                    className="px-3 py-1 rounded-lg bg-[#2563eb] text-xs font-black text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}

              {/* MD-Live Action Mapping Sections */}
              {MD_LIVE_MIDI_SECTIONS.map((sec) => (
                <section key={sec.key} className="space-y-2">
                  <div className="px-1">
                    <h3 className="text-xs font-black uppercase tracking-widest text-[#b4c5ff]">{sec.title}</h3>
                    {sec.subtitle && <p className="text-[11px] text-[#8d90a0] mt-0.5">{sec.subtitle}</p>}
                  </div>
                  <div className="rounded-2xl border border-white/10 bg-[#131315] divide-y divide-white/5 overflow-hidden">
                    {sec.actions.map((act) => {
                      const mapping = keyboardMidiControls.preferences.mappings[act.id];
                      const isLearning = keyboardMidiControls.learningAction === act.id;
                      return (
                        <div key={act.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-white">{act.label}</div>
                            <div className="text-[10px] font-mono text-[#8d90a0]">
                              {mapping
                                ? `${mapping.messageType.toUpperCase()} Ch ${mapping.channel + 1} #${mapping.number}`
                                : act.hint}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={!keyboardMidiControls.preferences.pairedDeviceId}
                              onClick={() =>
                                isLearning
                                  ? keyboardMidiControls.cancelMidiLearn()
                                  : keyboardMidiControls.learnMidiAction(act.id)
                              }
                              className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider cursor-pointer disabled:opacity-40 ${
                                isLearning
                                  ? "bg-[#FABA37] text-[#0e0e10]"
                                  : "bg-[#27272A] hover:bg-[#353437] text-white"
                              }`}
                            >
                              {isLearning ? "Listening..." : mapping ? "Remap" : "Learn"}
                            </button>
                            {mapping && (
                              <button
                                type="button"
                                onClick={() => keyboardMidiControls.clearMidiMapping(act.id)}
                                className="px-2 py-1.5 rounded-lg bg-[#93000a]/30 text-[#ffb4ab] text-[10px] font-black uppercase cursor-pointer"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}

              {/* Stems Strips 3–8 Mappings */}
              <section className="space-y-2">
                <div className="px-1">
                  <h3 className="text-xs font-black uppercase tracking-widest text-[#7bd0ff]">
                    Stems Mixer Strips 3–8
                  </h3>
                </div>
                <div className="rounded-2xl border border-white/10 bg-[#131315] divide-y divide-white/5 overflow-hidden">
                  {STEM_MIDI_ACTION_GROUPS.flatMap((group) => [
                    { id: group.vol as ControlActionId, label: `${group.label} Fader` },
                    { id: group.mute as ControlActionId, label: `${group.label} Mute` },
                    { id: group.solo as ControlActionId, label: `${group.label} Solo` },
                  ]).map((act) => {
                    const mapping = keyboardMidiControls.preferences.mappings[act.id];
                    const isLearning = keyboardMidiControls.learningAction === act.id;
                    return (
                      <div key={act.id} className="flex items-center justify-between gap-3 px-4 py-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white">{act.label}</div>
                          <div className="text-[10px] font-mono text-[#8d90a0]">
                            {mapping
                              ? `${mapping.messageType.toUpperCase()} Ch ${mapping.channel + 1} #${mapping.number}`
                              : "Unassigned"}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={!keyboardMidiControls.preferences.pairedDeviceId}
                            onClick={() =>
                              isLearning
                                ? keyboardMidiControls.cancelMidiLearn()
                                : keyboardMidiControls.learnMidiAction(act.id)
                            }
                            className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider cursor-pointer disabled:opacity-40 ${
                              isLearning
                                ? "bg-[#FABA37] text-[#0e0e10]"
                                : "bg-[#27272A] hover:bg-[#353437] text-white"
                            }`}
                          >
                            {isLearning ? "Listening..." : mapping ? "Remap" : "Learn"}
                          </button>
                          {mapping && (
                            <button
                              type="button"
                              onClick={() => keyboardMidiControls.clearMidiMapping(act.id)}
                              className="px-2 py-1 rounded-lg bg-[#93000a]/30 text-[#ffb4ab] text-[10px] font-black uppercase cursor-pointer"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>

            <footer className="flex items-center justify-between gap-3 border-t border-white/10 bg-[#131315] px-5 py-3.5 shrink-0">
              <button
                type="button"
                onClick={keyboardMidiControls.clearAllMidiMappings}
                className="px-3 py-2 rounded-xl bg-[#93000a]/30 text-[#ffb4ab] text-xs font-black uppercase tracking-wider cursor-pointer"
              >
                Clear All
              </button>
              <button
                type="button"
                onClick={() => keyboardMidiControls.setSetupOpen(false)}
                className="px-6 py-2.5 rounded-xl bg-[#2563eb] hover:bg-blue-500 text-xs font-black uppercase tracking-widest text-white cursor-pointer"
              >
                Done
              </button>
            </footer>
          </div>
        </div>
      )}

      {/* ========================================================================
          HOT SWAP PAD MODAL (SOLID DARK)
      ======================================================================== */}
      {hotSwapTarget !== null && (
        <div className="fixed inset-0 z-[350000] bg-[#09090B] sm:bg-[#09090B]/95 flex items-end sm:items-center justify-center sm:p-4">
          <div className="bg-[#18181B] rounded-t-3xl sm:rounded-3xl border border-white/10 shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between p-4 border-b border-white/10 bg-[#131315]">
              <div>
                <h3 className="font-extrabold text-white tracking-tight">Hot Swap Pad</h3>
                <p className="text-[10px] font-bold text-[#8d90a0] uppercase tracking-widest">
                  Replacing: {currentMasterDictionary.find((c) => c.id === hotSwapTarget.id)?.label}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHotSwapTarget(null)}
                className="w-9 h-9 rounded-full bg-[#27272A] flex items-center justify-center text-[#c3c6d7] cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {currentMasterDictionary.map((cue) => {
                  const isCurrentlyMapped = currentCuesList.includes(cue.id);
                  const isTarget = cue.id === hotSwapTarget.id;
                  return (
                    <button
                      key={`hs-${cue.id}`}
                      type="button"
                      onClick={() => executeHotSwap(cue.id)}
                      disabled={isTarget}
                      className={`flex flex-col items-center justify-center p-3.5 rounded-2xl border text-center transition-all cursor-pointer ${
                        isTarget
                          ? "bg-[#1a2033] border-[#2563eb] opacity-50 cursor-not-allowed"
                          : isCurrentlyMapped
                            ? "bg-[#27272A] border-[#7bd0ff]/40 hover:bg-[#353437]"
                            : "bg-[#201f22] border-white/5 hover:border-white/20"
                      }`}
                    >
                      <span className={`font-black text-xs uppercase tracking-wider ${cue.color}`}>
                        {cue.label}
                      </span>
                      {isCurrentlyMapped && !isTarget && (
                        <span className="text-[8px] font-black uppercase text-[#7bd0ff] tracking-widest mt-1">
                          Swap Places
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================
          TRACK WIZARD MODAL (SOLID DARK + YOUTUBE & STEMS IMPORT)
      ======================================================================== */}
      {trackWizardStep !== "none" && (
        <div className="fixed inset-0 z-[300000] bg-[#09090B] sm:bg-[#09090B]/95 flex items-center justify-center p-4">
          <div className="bg-[#18181B] rounded-3xl border border-white/10 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b border-white/10 bg-[#131315]">
              <h3 className="font-extrabold text-white tracking-tight ml-1">Add Track to Session</h3>
              <button
                type="button"
                onClick={() => {
                  setTrackWizardStep("none");
                  setPendingDbSong(null);
                }}
                className="w-8 h-8 rounded-full bg-[#27272A] flex items-center justify-center text-[#c3c6d7] cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-5">
              {trackWizardStep === "choice" && (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => setTrackWizardStep("database")}
                    className="w-full p-4 rounded-2xl bg-[#201f22] border border-white/10 hover:border-[#2563eb] text-left flex items-center gap-4 transition-all cursor-pointer"
                  >
                    <div className="w-11 h-11 rounded-xl bg-[#1a2033] text-[#b4c5ff] flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined text-[24px]">library_music</span>
                    </div>
                    <div>
                      <div className="font-bold text-sm text-white">Import From Repertoire</div>
                      <div className="text-[11px] text-[#8d90a0]">
                        Loads BPM, Sequence Timings, Stems & YouTube Link
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTrackWizardStep("custom")}
                    className="w-full p-4 rounded-2xl bg-[#201f22] border border-white/10 hover:border-[#7bd0ff] text-left flex items-center gap-4 transition-all cursor-pointer"
                  >
                    <div className="w-11 h-11 rounded-xl bg-[#1a2634] text-[#7bd0ff] flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined text-[24px]">tune</span>
                    </div>
                    <div>
                      <div className="font-bold text-sm text-white">Custom Click / Flow Track</div>
                      <div className="text-[11px] text-[#8d90a0]">
                        Set title, tap tempo, and attach stems or YouTube
                      </div>
                    </div>
                  </button>
                </div>
              )}

              {trackWizardStep === "custom" && (
                <div className="space-y-4">
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-[#8d90a0] mb-1.5 block">
                      Track Title
                    </label>
                    <input
                      type="text"
                      value={customTrackTitle}
                      onChange={(e) => setCustomTrackTitle(e.target.value)}
                      placeholder="e.g. Spontaneous Worship"
                      className="w-full bg-[#0e0e10] border border-white/10 rounded-xl p-3 text-sm font-bold outline-none focus:border-[#2563eb] text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-[#8d90a0] mb-1.5 block">
                      BPM / Tempo
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        value={customTrackBpm}
                        onChange={(e) => setCustomTrackBpm(e.target.value)}
                        className="w-24 bg-[#0e0e10] border border-white/10 rounded-xl p-3 text-center text-lg font-black outline-none focus:border-[#2563eb] tabular-nums text-white"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setTapTimestamps([]);
                          setIsTapBpmModalOpen(true);
                        }}
                        className="flex-1 bg-[#27272A] hover:bg-[#353437] border border-white/10 rounded-xl text-[11px] font-black uppercase tracking-widest cursor-pointer text-[#7bd0ff]"
                      >
                        Tap Tempo
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={confirmAddCustomTrack}
                    disabled={!customTrackBpm}
                    className="w-full py-3.5 bg-[#2563eb] hover:bg-blue-500 text-white rounded-xl font-black text-xs uppercase tracking-widest disabled:opacity-50 cursor-pointer"
                  >
                    Add Custom Track
                  </button>
                </div>
              )}

              {trackWizardStep === "database" && (
                <div className="space-y-4">
                  <div className="relative flex items-center">
                    <span className="material-symbols-outlined absolute left-3 text-[#8d90a0] text-[20px]">
                      search
                    </span>
                    <input
                      type="text"
                      value={dbSearchQuery}
                      onChange={(e) => setDbSearchQuery(e.target.value)}
                      placeholder="Search songs..."
                      className="w-full bg-[#0e0e10] border border-white/10 rounded-xl pl-10 pr-4 py-3 text-sm font-bold outline-none focus:border-[#2563eb] text-white"
                    />
                  </div>
                  <div className="max-h-60 overflow-y-auto space-y-2 pt-2 border-t border-white/10">
                    {dbSearchResults.length > 0
                      ? dbSearchResults.map((song) => (
                          <div
                            key={song.id}
                            onClick={() => {
                              setPendingDbSong(song);
                              setTrackWizardStep("import_prompt");
                            }}
                            className="p-3 bg-[#201f22] border border-white/5 hover:border-[#2563eb] rounded-xl cursor-pointer transition-colors"
                          >
                            <div className="flex justify-between items-center gap-2 mb-1">
                              <span className="font-bold text-sm text-white truncate">{song.title}</span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {song.youtube_url && (
                                  <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-rose-950 text-rose-300 border border-rose-500/30">
                                    YT
                                  </span>
                                )}
                                <span className="text-[10px] font-mono font-bold text-[#7bd0ff] bg-[#0e0e10] px-2 py-0.5 rounded tabular-nums">
                                  {song.tempo || 120} BPM
                                </span>
                              </div>
                            </div>
                            <span className="text-[11px] text-[#8d90a0] truncate block">
                              {song.artist || "Unknown Artist"}
                            </span>
                          </div>
                        ))
                      : dbSearchQuery &&
                        !isSearchingDb && (
                          <div className="text-center py-8 text-[11px] font-bold text-[#8d90a0] uppercase tracking-widest">
                            No matching songs found
                          </div>
                        )}
                  </div>
                </div>
              )}

              {trackWizardStep === "import_prompt" && pendingDbSong && (
                <div className="space-y-5 text-center">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-[#1a2033] flex items-center justify-center text-[#b4c5ff]">
                    <span className="material-symbols-outlined text-[30px]">linear_scale</span>
                  </div>
                  <div>
                    <div className="font-black text-lg text-white">{pendingDbSong.title}</div>
                    <div className="text-[11px] font-mono font-bold text-[#7bd0ff] uppercase tracking-widest">
                      {pendingDbSong.tempo || 120} BPM {pendingDbSong.youtube_url ? "• YouTube Audio Included" : ""}
                    </div>
                  </div>
                  <p className="text-xs text-[#c3c6d7]">
                    Import section timings to auto-build the automated sequence timeline?
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => handleConfirmImport(false)}
                      className="py-3 rounded-xl bg-[#27272A] text-[11px] font-black uppercase tracking-widest text-[#c3c6d7] hover:text-white cursor-pointer"
                    >
                      Manual Pads Only
                    </button>
                    <button
                      type="button"
                      onClick={() => handleConfirmImport(true)}
                      className="py-3 rounded-xl bg-[#2563eb] hover:bg-blue-500 text-[11px] font-black uppercase tracking-widest text-white cursor-pointer"
                    >
                      Auto-Build Timeline
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================
          TAP TEMPO MODAL (SOLID DARK + VISUAL * BEAT FEEDBACK)
      ======================================================================== */}
      {isTapBpmModalOpen && (
        <div className="fixed inset-0 bg-[#09090B] sm:bg-[#09090B]/95 z-[350000] flex items-center justify-center p-4 select-none">
          <div className="bg-[#18181B] border border-white/10 rounded-3xl shadow-2xl max-w-sm w-full p-6 space-y-5 text-center">
            <div>
              <h3 className="text-xl font-black text-white tracking-tight">Tap Tempo</h3>
              <p className="text-[11px] font-bold text-[#8d90a0]">Tap the button to the beat to calculate BPM.</p>
            </div>

            {/* Visual * Tap Indicator Box */}
            <div
              onClick={() => setTapTimestamps([])}
              title="Tap box to clear"
              className="bg-[#0e0e10] border border-white/10 rounded-2xl p-4 h-28 w-full flex items-center justify-center overflow-hidden cursor-pointer hover:bg-[#131315] transition-colors"
            >
              {tapTimestamps.length === 0 ? (
                <span className="text-[#8d90a0] text-sm font-bold italic">Start tapping...</span>
              ) : (
                <div className="flex flex-wrap items-center justify-center gap-y-2 gap-x-4 w-full">
                  {Array.from({ length: Math.ceil(Math.min(tapTimestamps.length, 48) / 4) }).map((_, groupIdx) => {
                    const totalTaps = Math.min(tapTimestamps.length, 48);
                    const starsInGroup = Math.min(4, totalTaps - groupIdx * 4);
                    let tapSizeClass = "text-4xl";
                    if (totalTaps > 36) tapSizeClass = "text-xl";
                    else if (totalTaps > 24) tapSizeClass = "text-2xl";
                    else if (totalTaps > 12) tapSizeClass = "text-3xl";
                    return (
                      <div key={groupIdx} className="flex gap-1.5 flex-nowrap shrink-0">
                        {Array.from({ length: starsInGroup }).map((_, starIdx) => (
                          <span key={starIdx} className={`text-[#7bd0ff] font-black leading-none ${tapSizeClass}`}>
                            *
                          </span>
                        ))}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="text-5xl font-black text-white tracking-tighter tabular-nums font-mono">
              {customTrackBpm || "--"} <span className="text-sm font-bold text-[#7bd0ff]">BPM</span>
            </div>

            <button
              type="button"
              onClick={() => {
                const now = Date.now();
                setTapTimestamps((prev) => {
                  if (prev.length > 0 && now - prev[prev.length - 1] > 2500) return [now];
                  const newTaps = [...prev, now];
                  if (newTaps.length >= 2) {
                    const intervals = [];
                    for (let i = 1; i < newTaps.length; i++) intervals.push(newTaps[i] - newTaps[i - 1]);
                    const avg = intervals.reduce((s, v) => s + v, 0) / intervals.length;
                    const calculated = Math.max(40, Math.min(300, Math.round(60000 / avg)));
                    setCustomTrackBpm(String(calculated));
                    if (trackWizardStep === "none" && activeTrack) {
                      updateActiveTrack("bpm", calculated);
                    }
                  }
                  return newTaps;
                });
              }}
              className="w-full h-32 bg-[#2563eb] hover:bg-blue-500 text-white font-black text-3xl rounded-3xl shadow-[0_10px_40px_rgba(37,99,235,0.45)] flex items-center justify-center cursor-pointer active:scale-[0.97] transition-transform"
            >
              TAP
            </button>

            <button
              type="button"
              onClick={() => setIsTapBpmModalOpen(false)}
              className="w-full py-3 bg-[#27272A] hover:bg-[#353437] text-white font-black text-[11px] uppercase tracking-widest rounded-xl cursor-pointer border border-white/10"
            >
              Confirm & Close
            </button>
          </div>
        </div>
      )}

      {/* Hidden YouTube IFrame API Host for Backing Track Sync */}
      <div className="fixed bottom-0 right-0 w-[200px] h-[200px] opacity-[0.001] pointer-events-none -z-50 overflow-hidden">
        <div id="yt-live-player-container" />
      </div>
    </div>
  );
}
