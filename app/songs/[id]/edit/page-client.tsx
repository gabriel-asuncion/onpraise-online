"use client";

import { useCallback, useEffect, useState, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "../../../../utils/supabase/client";
import { extractYouTubeVideoId } from "../../../../lib/youtube-import";
import { useEngine } from "../../../context/EngineContext";
import { useOnlineStatus } from "../../../context/NetworkContext";
import { getSongChordChart } from "../../../../utils/supabase/actions";
import { getOfflineSong, type OfflineSong } from "../../../../lib/offline-db";
import { useWebAudioEngine } from "../../../setlists/[id]/live/hooks/useWebAudioEngine";
import { useMultitrackEngine } from "../../../../hooks/useMultitrackEngine";
import { useRouteId } from "../../../../lib/use-route-id";
import { apiFetch } from "../../../../lib/api-url";
import { getPublicEmbedOrigin, toAppPath } from "../../../../lib/app-url";
import { STEM_MIDI_ACTION_GROUPS } from "../../../setlists/[id]/live/hooks/midiProfiles";
import { groupStemSlots } from "../../../../lib/stem-slots";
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
} from "../../../../lib/offline-audio";
import { extractAudioFilesFromZip, isZipFile } from "../../../../lib/zip-audio";
import {
  downloadPublicDriveStemFile,
  findMatchingDriveStemFiles,
  formatDriveFileSize,
  isGoogleDriveConfigured,
  listPublicDriveStems,
  type DriveDownloadProgress,
  type DriveStemFile,
} from "../../../../lib/google-drive-stems";
import { getYoutubeTimeForTimeline } from "../../../setlists/[id]/live/utils/timeline";
import { parseAllowedGeniusSongUrl } from "../../../api/lyrics/url-validation";
import TimelineArrangement, { CALLOUT_CATALOG, getCalloutCatalogItem, type TimelineCallout, type TimelineSection, type TimelineLyricPreview, type TimelineSnap, type MidiControlFeedback } from "./TimelineArrangement";
import { UnifiedMidiSettingsModal } from "../../../../components/midi/UnifiedMidiSettingsModal";
import { useMidiLearn, type MidiActionId } from "./useMidiLearn";
import { adjustMidiLineBeats, getMidiScrubTime, getMidiSectionTimingValue } from "./midiTimeline";
import { getMetronomePulse, getMetronomeStep, isClickVolumeMuted, METRONOME_PATTERNS, METRONOME_SPEEDS, type MetronomePattern, type MetronomeSpeed } from "../../../../lib/metronome";

// =======================================================
// --- TRANSPOSTITION & DIATONIC CONSTANT BLUEPRINTS -----
// =======================================================
const DIATONIC_MODES_MAP: { [key: string]: { root: string; suffix: string }[] } = {
  "C":  [{root:"C",suffix:""}, {root:"D",suffix:"m"}, {root:"E",suffix:"m"}, {root:"F",suffix:""}, {root:"G",suffix:""}, {root:"A",suffix:"m"}, {root:"B",suffix:"dim"}],
  "Db": [{root:"Db",suffix:""},{root:"Eb",suffix:"m"},{root:"F",suffix:"m"},{root:"Gb",suffix:""},{root:"Ab",suffix:""},{root:"Bb",suffix:"m"},{root:"C",suffix:"dim"}],
  "D":  [{root:"D",suffix:""}, {root:"E",suffix:"m"}, {root:"F#",suffix:"m"},{root:"G",suffix:""}, {root:"A",suffix:""}, {root:"B",suffix:"m"}, {root:"C#",suffix:"dim"}],
  "Eb": [{root:"Eb",suffix:""},{root:"F",suffix:"m"}, {root:"G",suffix:"m"}, {root:"Ab",suffix:""},{root:"Bb",suffix:""},{root:"C",suffix:"m"}, {root:"D",suffix:"dim"}],
  "E":  [{root:"E",suffix:""}, {root:"F#",suffix:"m"},{root:"G#",suffix:"m"},{root:"A",suffix:""}, {root:"B",suffix:""}, {root:"C#",suffix:"m"},{root:"D#",suffix:"dim"}],
  "F":  [{root:"F",suffix:""}, {root:"G",suffix:"m"}, {root:"A",suffix:"m"}, {root:"Bb",suffix:""},{root:"C",suffix:""}, {root:"D",suffix:"m"}, {root:"E",suffix:"dim"}],
  "F#": [{root:"F#",suffix:""},{root:"G#",suffix:"m"},{root:"A#",suffix:"m"},{root:"B",suffix:""}, {root:"C#",suffix:""},{root:"D#",suffix:"m"}, {root:"F",suffix:"dim"}],
  "G":  [{root:"G",suffix:""}, {root:"A",suffix:"m"}, {root:"B",suffix:"m"}, {root:"C",suffix:""}, {root:"D",suffix:""}, {root:"E",suffix:"m"}, {root:"F#",suffix:"dim"}],
  "Ab": [{root:"Ab",suffix:""},{root:"Bb",suffix:"m"},{root:"C",suffix:"m"}, {root:"Db",suffix:""},{root:"Eb",suffix:""},{root:"F",suffix:"m"}, {root:"G",suffix:"dim"}],
  "A":  [{root:"A",suffix:""}, {root:"B",suffix:"m"}, {root:"C#",suffix:"m"},{root:"D",suffix:""}, {root:"E",suffix:""}, {root:"F#",suffix:"m"},{root:"G#",suffix:"dim"}],
  "Bb": [{root:"Bb",suffix:""},{root:"C",suffix:"m"}, {root:"D",suffix:"m"}, {root:"Eb",suffix:""},{root:"F",suffix:""}, {root:"G",suffix:"m"}, {root:"A",suffix:"dim"}],
  "B":  [{root:"B",suffix:""}, {root:"C#",suffix:"m"},{root:"D#",suffix:"m"},{root:"E",suffix:""}, {root:"F#",suffix:""},{root:"G#",suffix:"m"},{root:"A#",suffix:"dim"}],
  "Am": [{root:"A",suffix:"m"}, {root:"B",suffix:"dim"},{root:"C",suffix:""}, {root:"D",suffix:"m"}, {root:"E",suffix:"m"}, {root:"F",suffix:""}, {root:"G",suffix:""}],
  "Bm": [{root:"B",suffix:"m"}, {root:"C#",suffix:"dim"},{root:"D",suffix:""}, {root:"E",suffix:"m"}, {root:"F#",suffix:"m"},{root:"G",suffix:""}, {root:"A",suffix:""}]
};

const Blob = ({ 
  color, w, hasEyes, animClass, delay, top, left, right, bottom 
}: { 
  color: string, w: string, hasEyes: boolean, animClass: string, delay: string, top?: string, left?: string, right?: string, bottom?: string 
}) => (
  <div className={`absolute z-0 opacity-70 ${animClass}`} style={{ animationDelay: delay, top, left, right, bottom, width: w }}>
    <svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg">
      <path fill={color} d="M45.7,-76.3C58.9,-69.3,69.1,-55.3,77.5,-41.1C85.9,-26.9,92.5,-12.4,90.4,1.4C88.4,15.2,77.7,28.3,67.6,40.4C57.5,52.5,48,63.6,35.5,70.5C23,77.4,7.5,80.1,-6.9,78C-21.3,75.9,-34.5,69.1,-46.8,60.8C-59.1,52.5,-70.5,42.7,-78.6,30.3C-86.7,17.9,-91.5,2.9,-88.4,-10.8C-85.3,-24.5,-74.3,-36.9,-62,-46.1C-49.7,-55.3,-36.1,-61.3,-23.1,-68.2C-10.1,-75.1,2.3,-82.9,16.4,-82.6C30.5,-82.3,46,-73.9,45.7,-76.3Z" transform="translate(100 100)" />
      {hasEyes && (
        <><circle cx="85" cy="90" r="8" fill="white" className="animate-blink" /><circle cx="115" cy="90" r="8" fill="white" className="animate-blink" /></>
      )}
    </svg>
  </div>
);

type SongSectionBlock = TimelineSection;

interface SectionTimingMap {
  [sectionType: string]: {
    measures: number;
    beats: number;
    repeats?: number;
    head_m?: number;
    tail_m?: number;
    transpose?: number;
  };
}

interface TimelineUndoSnapshot {
  sections: SongSectionBlock[];
  callouts?: TimelineCallout[];
  sectionTimings: SectionTimingMap;
  durations: Record<string, number>;
  gaps: Record<string, number>;
  meterNumerator: number;
  meterDenominator: number;
  snap: TimelineSnap;
  downbeatOffsetMs: number;
  lineOverrides?: Record<string, Record<number, { measures: number; beats: number }>> | null;
}

interface TimelineClipboardItem {
  section: SongSectionBlock;
  durationBeats: number;
}

interface SongMetadataResult {
  title: string;
  artist: string;
  bpm: number;
  key: string;
}

interface WorkspaceChoice {
  id: string;
  name: string;
}

interface GeniusSongSource {
  title: string;
  artist: string;
  url: string;
  thumbnail?: string;
}

interface EditorStemChannelRow {
  stem: StoredAudioStem;
  folder: boolean;
  volume: number;
  muted: boolean;
  solo: boolean;
}

const EDITOR_STEM_ROLE_OPTIONS: { value: StemRole; label: string }[] = [
  { value: "drums", label: "Drums" },
  { value: "bass", label: "Bass" },
  { value: "keys", label: "Keys" },
  { value: "guitars", label: "Guitars" },
  { value: "vocals", label: "Vocals" },
  { value: "track", label: "Track / Backing" },
  { value: "guide", label: "Guide / Cues" },
  { value: "other", label: "Other" },
];

// ✅ SURGICAL FIX: Dark-mode ready section palette colors matching the dashboard aesthetic
const SECTION_BASE_CATALOG = [
  { id: "V", display: "Verse", abbr: "V", color: "text-sky-400 border-sky-500/30 bg-sky-500/10" },
  { id: "PC", display: "Pre-Chorus", abbr: "PC", color: "text-orange-400 border-orange-500/30 bg-orange-500/10" },
  { id: "C",  display: "Chorus", abbr: "C", color: "text-orange-400 border-orange-500/30 bg-orange-500/10" },
  { id: "PoC", display: "Post-Chorus", abbr: "PoC", color: "text-orange-400 border-orange-500/30 bg-orange-500/10" },
  { id: "R",  display: "Refrain", abbr: "R", color: "text-orange-400 border-orange-500/30 bg-orange-500/10" },
  { id: "B",  display: "Bridge", abbr: "B", color: "text-primary border-primary/30 bg-primary/10" },
  { id: "IN", display: "Intro", abbr: "IN", color: "text-emerald-400 border-emerald-500/30 bg-emerald-500/10" },
  { id: "I",  display: "Instrumental", abbr: "I", color: "text-emerald-400 border-emerald-500/30 bg-emerald-500/10" },
  { id: "IT", display: "Interlude", abbr: "IT", color: "text-emerald-400 border-emerald-500/30 bg-emerald-500/10" },
  { id: "O",  display: "Outro", abbr: "O", color: "text-purple-400 border-purple-500/30 bg-purple-500/10" },
  { id: "T",  display: "Tag", abbr: "T", color: "text-secondary border-secondary/30 bg-secondary/10" },
  { id: "AD", display: "Ad Lib", abbr: "AL", color: "text-rose-400 border-rose-500/30 bg-rose-500/10" },
  { id: "SP", display: "Spacer", abbr: "SP", color: "text-zinc-400 border-zinc-500/30 bg-zinc-500/10" } // ✅ ADDED SPACER
];

const CHRISTIAN_THEMES_PRESETS = [
  "Praise", "Worship", "Thanksgiving", "Grace", "Faith", "Love", "Hope", "Joy", 
  "Peace", "Salvation", "Redemption", "Resurrection", "The Cross", "Holy Spirit", 
  "God's Faithfulness", "Sovereignty", "Healing", "Deliverance", "Mercy", "Hymn", 
  "Gospel", "Contemporary Christian", "Prophetic", "Adoration", "Victory", "Brokenness"
];

const CHROMATIC_SCALE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const BASE_LETTER_ROOTS = ["C", "D", "E", "F", "G", "A", "B"];

const normalizeKeyNote = (note: string): string => {
  const flatMap: { [key: string]: string } = { "Db": "C#", "Eb": "D#", "Gb": "F#", "Ab": "G#", "Bb": "A#" };
  return flatMap[note] || note;
};

const parseImportedLyrics = (lyrics: string): SongSectionBlock[] => {
  const sections: SongSectionBlock[] = [];
  let sectionName = "Verse 1";
  let lines: string[] = [];
  let hasSectionHeader = false;
  const flush = () => {
    if (lines.length === 0) return;
    sections.push({
      id: `sec-import-${sections.length + 1}`,
      type: sectionName,
      label: sectionName,
      content: lines.join("\n").trim(),
      repetitions: 1,
    });
    lines = [];
  };

  lyrics.split(/\r?\n/).forEach((line) => {
    const header = line.trim().match(/^\[([^\]]+)\]$/);
    if (header) {
      flush();
      sectionName = header[1].trim();
      hasSectionHeader = true;
    } else {
      lines.push(line);
    }
  });
  flush();

  if (!hasSectionHeader && sections.length > 1) {
    return sections.map((section, index) => ({ ...section, type: `Verse ${index + 1}`, label: `Verse ${index + 1}` }));
  }
  return sections.length ? sections : [{
    id: "sec-import-1",
    type: "Verse 1",
    label: "Verse 1",
    content: lyrics.trim(),
    repetitions: 1,
  }];
};

const normalizeMetadataKey = (key: string): string => {
  const firstOption = key.replaceAll("♯", "#").replaceAll("♭", "b").split("/")[0].trim();
  const match = firstOption.match(/^([A-G])([#b]?)(?:\s*(m|minor|major))?$/i);
  if (!match) return "";
  const root = `${match[1].toUpperCase()}${match[2] ?? ""}`;
  const mode = match[3]?.toLowerCase();
  return `${root}${mode === "m" || mode === "minor" ? "m" : ""}`;
};

const transposeBracketContent = (contentStr: string, semitones: number): string => {
  return contentStr.replace(/([A-G][#b]?\S*)/g, (match) => {
    if (match.includes("/")) {
      return match.split("/").map(part => {
        const m = part.match(/^([A-G][#b]?)(.*)$/);
        return m ? `${transposeSingleNote(m[1], semitones)}${m[2]}` : part;
      }).join("/");
    }
    const matchResult = match.match(/^([A-G][#b]?)(.*)$/);
    if (!matchResult) return match;
    return `${transposeSingleNote(matchResult[1], semitones)}${matchResult[2]}`;
  });
};

const CHROMATIC_TO_KEY_ROOT = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

const clampSectionTranspose = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-11, Math.min(11, Math.trunc(value)));
};

const transposeKeySignature = (baseKey: string, semitones: number): string => {
  const trimmed = (baseKey || "G").trim();
  const isMinor = trimmed.endsWith("m");
  const rawRoot = isMinor ? trimmed.slice(0, -1) : trimmed;
  const normalized = normalizeKeyNote(rawRoot);
  const idx = CHROMATIC_SCALE.indexOf(normalized);
  if (idx === -1) return trimmed || "G";
  const nextIdx = (((idx + semitones) % 12) + 12) % 12;
  return `${CHROMATIC_TO_KEY_ROOT[nextIdx]}${isMinor ? "m" : ""}`;
};

const getDiatonicDeckForKey = (key: string): { root: string; suffix: string }[] => {
  if (DIATONIC_MODES_MAP[key]) return DIATONIC_MODES_MAP[key];
  const isMinor = key.endsWith("m");
  const rawRoot = isMinor ? key.slice(0, -1) : key;
  const normalized = normalizeKeyNote(rawRoot);
  const rootIdx = CHROMATIC_SCALE.indexOf(normalized);
  if (rootIdx === -1) return DIATONIC_MODES_MAP["G"];
  const intervals = isMinor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const suffixes = isMinor ? ["m", "dim", "", "m", "m", "", ""] : ["", "m", "m", "", "", "m", "dim"];
  return intervals.map((step, i) => ({
    root: CHROMATIC_TO_KEY_ROOT[(rootIdx + step) % 12],
    suffix: suffixes[i],
  }));
};

const transposeSingleNote = (note: string, semitones: number): string => {
  const normalized = normalizeKeyNote(note);
  const idx = CHROMATIC_SCALE.indexOf(normalized);
  if (idx === -1) return note;
  return CHROMATIC_SCALE[(((idx + semitones) % 12) + 12) % 12];
};

const ChordWheelOverlay = ({ config, deck, onSelect, onCancel }: { config: any, deck: any[], onSelect: (c: any) => void, onCancel: () => void }) => {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const activeIndexRef = useRef<number | null>(null);
  activeIndexRef.current = activeIndex;

  useEffect(() => {
    const handleMove = (e: TouchEvent | PointerEvent) => {
      if(e.cancelable) e.preventDefault(); 
      
      let cx, cy;
      if ('touches' in e && e.touches.length > 0) {
        cx = e.touches[0].clientX;
        cy = e.touches[0].clientY;
      } else {
        cx = (e as PointerEvent).clientX;
        cy = (e as PointerEvent).clientY;
      }

      const dx = cx - config.x;
      const dy = cy - config.y;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist < 40) { 
        setActiveIndex(null);
        return;
      }

      let angle = Math.atan2(dy, dx) * (180 / Math.PI);
      let idx = null;

      if (config.mode === "full") {
        let a = (angle + 90 + 360) % 360;
        let shiftedA = (a + (180 / 7)) % 360; 
        idx = Math.floor(shiftedA / (360 / 7));
      } else if (config.mode === "right") {
        if (angle >= -100 && angle <= 100) { 
          idx = Math.round((angle + 90) / 30);
        }
      } else if (config.mode === "left") {
        let a = (angle + 360) % 360; 
        if (a >= 80 && a <= 280) {
          idx = Math.round((270 - a) / 30);
        }
      }

      if (idx !== null && idx >= 0 && idx < 7) setActiveIndex(idx);
      else setActiveIndex(null);
    };

    const handleUp = (e: Event) => {
      if(e.cancelable) e.preventDefault();
      if (activeIndexRef.current !== null) onSelect(deck[activeIndexRef.current]);
      else onCancel();
    };

    window.addEventListener('pointermove', handleMove, { passive: false });
    window.addEventListener('pointerup', handleUp, { passive: false });
    window.addEventListener('touchmove', handleMove, { passive: false });
    window.addEventListener('touchend', handleUp, { passive: false });
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('touchmove', handleMove);
      window.removeEventListener('touchend', handleUp);
      window.removeEventListener('contextmenu', (e) => e.preventDefault());
    };
  }, [config, deck, onSelect, onCancel]);

  const getPos = (i: number) => {
    let theta = 0;
    if (config.mode === "full") theta = (i * (360 / 7)) - 90;
    else if (config.mode === "right") theta = -90 + (i * 30);
    else if (config.mode === "left") theta = 270 - (i * 30);
    
    const rad = 85; 
    return { x: Math.cos(theta * Math.PI / 180) * rad, y: Math.sin(theta * Math.PI / 180) * rad };
  };

  let clipStyle = 'none';
  if (config.mode === "right") clipStyle = 'inset(0 0 0 50%)';
  if (config.mode === "left") clipStyle = 'inset(0 50% 0 0)';

  return (
    <div className="fixed inset-0 z-[600000] touch-none select-none overflow-hidden animate-in fade-in duration-150">
      <div className="absolute inset-0 bg-[#111113]/40 backdrop-blur-[2px]" />
      
      <div 
        className="absolute shadow-2xl bg-surface-container/95 backdrop-blur-xl"
        style={{
           left: config.x, top: config.y, width: 260, height: 260,
           transform: 'translate(-50%, -50%)', borderRadius: '50%',
           clipPath: clipStyle, boxShadow: '0 30px 60px rgba(0,0,0,0.5), inset 0 0 0 1px rgba(255,255,255,0.05)'
        }}
      >
         <svg width="260" height="260" viewBox="-130 -130 260 260" className="absolute top-0 left-0 opacity-10 pointer-events-none">
           {Array.from({length: 7}).map((_, i) => {
              let lineTheta = 0;
              if (config.mode === "full") lineTheta = (i * (360 / 7)) - 90 + (180/7); 
              else if (config.mode === "right") lineTheta = -90 + (i * 30) + 15;
              else lineTheta = 270 - (i * 30) - 15;
              const lx = Math.cos(lineTheta * Math.PI / 180) * 130;
              const ly = Math.sin(lineTheta * Math.PI / 180) * 130;
              return <line key={i} x1="0" y1="0" x2={lx} y2={ly} stroke="#fff" strokeWidth="2.5" />;
           })}
         </svg>
      </div>

      {deck.map((chord, i) => {
         const pos = getPos(i);
         const isActive = activeIndex === i;
         return (
            <div 
              key={i}
              className={`absolute w-16 h-16 -ml-8 -mt-8 rounded-full flex flex-col items-center justify-center transition-all duration-150 leading-none ${isActive ? 'bg-primary text-on-primary scale-125 shadow-xl font-black' : 'bg-transparent text-on-surface font-bold'}`}
              style={{ left: config.x + pos.x, top: config.y + pos.y }}
            >
              <span className={isActive ? 'text-[22px]' : 'text-[18px]'}>{chord.root}</span>
              {chord.suffix && <span className={`text-[10px] mt-0.5 ${isActive ? 'text-primary-container' : 'text-on-surface-variant'}`}>{chord.suffix}</span>}
            </div>
         );
      })}

      <div 
        className={`absolute w-14 h-14 -ml-7 -mt-7 rounded-full shadow-lg border flex items-center justify-center font-black text-xl transition-all duration-150 ${activeIndex === null ? 'scale-110 bg-surface-container-high text-on-surface border-outline-variant/30' : 'scale-95 bg-surface-container text-on-surface-variant border-outline-variant/20'}`}
        style={{ left: config.x, top: config.y }}
      >
        <span className="material-symbols-outlined text-[20px]">close</span>
      </div>
    </div>
  );
};



export default function SongEditPage() {
  const { realUserId } = useEngine();
  const { isOnline, isNetworkReady, openNoConnectionModal } = useOnlineStatus();
  const routeId = useRouteId();
  const [offlineCheckDone, setOfflineCheckDone] = useState(false);
  const [offlineEditableSong, setOfflineEditableSong] = useState<OfflineSong | null>(null);

  useEffect(() => {
    let active = true;
    if (!routeId || routeId === "new" || !realUserId) {
      setOfflineEditableSong(null);
      setOfflineCheckDone(true);
      return;
    }
    setOfflineCheckDone(false);
    void getOfflineSong(routeId, realUserId)
      .then((song) => {
        if (!active) return;
        const isCreator = Boolean(song?.created_by && song.created_by === realUserId);
        setOfflineEditableSong(isCreator ? song : null);
        setOfflineCheckDone(true);
      })
      .catch(() => {
        if (!active) return;
        setOfflineEditableSong(null);
        setOfflineCheckDone(true);
      });
    return () => { active = false; };
  }, [routeId, realUserId]);

  const canEditOffline = !isOnline && Boolean(offlineEditableSong);

  useEffect(() => {
    if (isNetworkReady && offlineCheckDone && !isOnline && !canEditOffline) {
      openNoConnectionModal("Editing an arrangement");
    }
  }, [isNetworkReady, offlineCheckDone, isOnline, canEditOffline, openNoConnectionModal]);

  if (!isNetworkReady || (!isOnline && !offlineCheckDone)) {
    return <div className="flex h-full items-center justify-center">Checking connection...</div>;
  }
  if (!isOnline && !canEditOffline) {
    const id = routeId !== "new" ? routeId : null;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <p>Editing offline is only available for songs you created and downloaded.</p>
        <button type="button" className="rounded-xl bg-primary px-4 py-3 font-bold text-on-primary" onClick={() => window.location.assign(toAppPath(id ? `/songs/${encodeURIComponent(id)}` : "/songs"))}>Back to songs</button>
      </div>
    );
  }
  return <SongEditContent offlineInitialSong={canEditOffline ? offlineEditableSong : null} />;
}

function SongEditContent({ offlineInitialSong = null }: { offlineInitialSong?: OfflineSong | null }) {
  const supabase = createClient();
  const router = useRouter();
  const searchParams = useSearchParams(); 
  const searchParamsString = searchParams.toString();
  const editingSongId = useRouteId();

  const editorContentContainerRef = useRef<HTMLDivElement | null>(null);
  const { activeRole, simulatedUserId, realUserId, userTeamId, primaryTeamId } = useEngine();
  const { isOnline, openNoConnectionModal } = useOnlineStatus();
  const canSaveSong = ["admin", "moderator", "musician"].includes(activeRole) || (
    !isOnline && Boolean(offlineInitialSong && realUserId && offlineInitialSong.created_by === realUserId)
  );

  const canApproveSongs = ["admin", "moderator"].includes(activeRole);
  const [songApprovalStatus, setSongApprovalStatus] = useState<string | null>(null);
  const [isApprovingSong, setIsApprovingSong] = useState(false);

  useEffect(() => {
    if (activeRole === "member") {
      router.replace("/songs"); 
    }
  }, [activeRole, router]);

  const [loading, setLoading] = useState(true);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [isConfirmExitModalOpen, setIsConfirmExitModalOpen] = useState(false);
  const [pendingNavigationUrl, setPendingNavigationUrl] = useState<string | null>(null); 
  const [editorActiveTab, setEditorActiveTab] = useState<"details" | "content" | "track" | "structure" | "timeline">("details");
  const [pendingTimelineInsertionIndex, setPendingTimelineInsertionIndex] = useState<number | null>(null);
  const [pendingTimelineAnchorSectionId, setPendingTimelineAnchorSectionId] = useState<string | null>(null);
  const [pendingTimelineSourceSectionId, setPendingTimelineSourceSectionId] = useState<string | null>(null);
  const [pendingTimelineFocusSectionId, setPendingTimelineFocusSectionId] = useState<string | null>(null);
  const [pendingContentSectionScrollId, setPendingContentSectionScrollId] = useState<string | null>(null);

  const [formTitle, setFormTitle] = useState("");
  const [formTempo, setFormTempo] = useState("");
  const [formYoutubeUrl, setFormYoutubeUrl] = useState("");
  const youtubeVideoId = useMemo(() => extractYouTubeVideoId(formYoutubeUrl), [formYoutubeUrl]);
  const youtubeDuplicateCheckControllerRef = useRef<AbortController | null>(null);
  const [youtubeDuplicateCheck, setYoutubeDuplicateCheck] = useState<{
    status: "idle" | "checking" | "clear" | "duplicate" | "error";
    title: string | null;
    songId: string | null;
    visibility: "workspace" | "global" | null;
    message: string | null;
  }>({ status: "idle", title: null, songId: null, visibility: null, message: null });
  const [formYoutubeSyncOffset, setFormYoutubeSyncOffset] = useState<number>(0);
  const [isMidiMappingModalOpen, setIsMidiMappingModalOpen] = useState(false);
  const [midiClickVolume, setMidiClickVolume] = useState(100);
  const [metronomeSpeed, setMetronomeSpeed] = useState<MetronomeSpeed>("default");
  const [metronomePattern, setMetronomePattern] = useState<MetronomePattern>("default");
  const [midiBackingVolume, setMidiBackingVolume] = useState(100);
  const midiBackingVolumeRef = useRef(midiBackingVolume);
  const [midiPixelsPerBeat, setMidiPixelsPerBeat] = useState<number | null>(null);
  const midiPixelsPerBeatRef = useRef(18);
  const handleEffectiveMidiZoomChange = useCallback((pixelsPerBeat: number) => {
    midiPixelsPerBeatRef.current = pixelsPerBeat;
  }, []);
  const [midiLoopSectionId, setMidiLoopSectionId] = useState<string | null>(null);
  const [midiSelectedLine, setMidiSelectedLine] = useState<{ sectionId: string; lineIndex: number; time: number } | null>(null);
  const [midiControlFeedback, setMidiControlFeedback] = useState<MidiControlFeedback | null>(null);
  const [midiScrubFollowRequest, setMidiScrubFollowRequest] = useState(0);
  const [midiBeatLight, setMidiBeatLight] = useState<number | null>(null);
  const [midiLaneRequest, setMidiLaneRequest] = useState<{ rawValue: number; delta?: number } | null>(null);
  const [midiToggleSectionRequest, setMidiToggleSectionRequest] = useState<{ sectionId: string | null } | null>(null);
  const midiScrubSeekRef = useRef<{ time: number; timestamp: number } | null>(null);
  const timelineAddSectionButtonRef = useRef<HTMLButtonElement>(null);
  const midiFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showMidiControlFeedback = useCallback((label: string, value: string) => {
    setMidiControlFeedback({ label, value });
    if (midiFeedbackTimerRef.current) clearTimeout(midiFeedbackTimerRef.current);
    midiFeedbackTimerRef.current = setTimeout(() => {
      setMidiControlFeedback(null);
      midiFeedbackTimerRef.current = null;
    }, 1400);
  }, []);
  useEffect(() => () => {
    if (midiFeedbackTimerRef.current) clearTimeout(midiFeedbackTimerRef.current);
  }, []);
  const [formIsYoutubeSyncValidated, setFormIsYoutubeSyncValidated] = useState<boolean>(false);
  const [formArtist, setFormArtist] = useState("");
  const [formKey, setFormKey] = useState("");
  const [formVisibilityScope, setFormVisibilityScope] = useState<"workspace" | "global">("workspace");
  const [availableWorkspaces, setAvailableWorkspaces] = useState<WorkspaceChoice[]>([]);
  const [selectedWorkspaceIds, setSelectedWorkspaceIds] = useState<string[]>([]);
  const [workspaceLoadError, setWorkspaceLoadError] = useState("");
  const [workspaceOptionsLoaded, setWorkspaceOptionsLoaded] = useState(false);
  const workspaceDefaultsInitializedRef = useRef(false);
  const [songCreatorId, setSongCreatorId] = useState<string | null>(null);
  const [formThemes, setFormThemes] = useState<string[]>([]);
  const [formSections, setFormSections] = useState<SongSectionBlock[]>([]);
  const [timelineCallouts, setTimelineCallouts] = useState<TimelineCallout[]>([]);
  const timelineCalloutsRef = useRef<TimelineCallout[]>([]);
  useEffect(() => { timelineCalloutsRef.current = timelineCallouts; }, [timelineCallouts]);
  const scheduledCalloutTimestampsRef = useRef({} as Record<string, number>);
  const [sectionTimings, setSectionTimings] = useState<SectionTimingMap>({});
  const [lineOverrides, setLineOverrides] = useState<Record<string, Record<number, { measures: number; beats: number }>> | null>(null);
  const [timelineMeterNumerator, setTimelineMeterNumerator] = useState(4);
  const [timelineMeterDenominator, setTimelineMeterDenominator] = useState(4);
  const [timelineSnap, setTimelineSnap] = useState<TimelineSnap>("eighth");
  const [timelineDurationOverrides, setTimelineDurationOverrides] = useState<Record<string, number>>({});
  const [timelineGapOverrides, setTimelineGapOverrides] = useState<Record<string, number>>({});
  const [timelineClipboard, setTimelineClipboard] = useState<TimelineClipboardItem | null>(null);
  const timelineUndoStackRef = useRef<TimelineUndoSnapshot[]>([]);
  const [timelineUndoCount, setTimelineUndoCount] = useState(0);
  const [duplicateDurationPrompt, setDuplicateDurationPrompt] = useState<{
    sectionId: string;
    sectionType: string;
    durationBeats?: number;
    lineDurations?: number[];
    timingChange?: { field: keyof SectionTimingMap[string]; value: number };
    lineChange?: { sourceLineIndex: number; field: "measures" | "beats"; value: number };
  } | null>(null);
  const seekTimelineLineRef = useRef<(direction: "previous" | "next") => void>(() => {});

  useEffect(() => {
    let active = true;

    async function loadWorkspaceChoices() {
      try {
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (authError) throw authError;
        if (!user) throw new Error("You must be signed in to select workspaces.");

        const [{ data: profile, error: profileError }, { data: memberships, error: membershipsError }] = await Promise.all([
          supabase.from("profiles").select("team_id, secondary_team_ids").eq("id", user.id).maybeSingle(),
          supabase.from("team_members").select("team_id").eq("user_id", user.id),
        ]);
        if (profileError) throw profileError;
        if (membershipsError) throw membershipsError;

        const workspaceIds = Array.from(new Set([
          profile?.team_id,
          ...(profile?.secondary_team_ids || []),
          ...(memberships || []).map((membership) => membership.team_id),
        ].filter((id): id is string => typeof id === "string" && id.length > 0)));

        const { data: teams, error: teamsError } = workspaceIds.length
          ? await supabase.from("teams").select("id, name").in("id", workspaceIds)
          : { data: [], error: null };
        if (teamsError) throw teamsError;
        if (!active) return;

        const choices = (teams || [])
          .map((team) => ({ id: team.id, name: team.name || "Unnamed workspace" }))
          .sort((left, right) => left.name.localeCompare(right.name));
        setAvailableWorkspaces(choices);
        setWorkspaceLoadError("");

        if (editingSongId === "new" && !workspaceDefaultsInitializedRef.current) {
          const preferredWorkspaceId = userTeamId || primaryTeamId ||
            (typeof window !== "undefined" ? localStorage.getItem("active_workspace_id") : null) ||
            profile?.team_id;
          const defaultWorkspaceId = choices.some((workspace) => workspace.id === preferredWorkspaceId)
            ? preferredWorkspaceId
            : choices[0]?.id;
          setSelectedWorkspaceIds(defaultWorkspaceId ? [defaultWorkspaceId] : []);
          workspaceDefaultsInitializedRef.current = true;
        }
        setWorkspaceOptionsLoaded(true);
      } catch (error) {
        console.error("Could not load the user's workspace memberships for song sharing.", error);
        if (active) {
          if (!isOnline && offlineInitialSong) {
            const fallbackWorkspaceId = userTeamId || primaryTeamId || offlineInitialSong.team_id || null;
            if (fallbackWorkspaceId) {
              setAvailableWorkspaces([{ id: String(fallbackWorkspaceId), name: "Current workspace" }]);
              setSelectedWorkspaceIds([String(fallbackWorkspaceId)]);
            }
            setWorkspaceLoadError("");
            setWorkspaceOptionsLoaded(true);
          } else {
            setWorkspaceLoadError("Workspace memberships could not be loaded. Refresh before saving so song access is preserved.");
            setWorkspaceOptionsLoaded(false);
          }
        }
      }
    }

    loadWorkspaceChoices();
    return () => {
      active = false;
    };
  }, [editingSongId, primaryTeamId, supabase, userTeamId]);

  // ✅ SURGICAL ADDITION: Track Markers Engine
  interface TrackMarker { id: string; sectionId: string; time: number; type: string; label: string; color: string; }
  const [trackMarkers, setTrackMarkers] = useState<TrackMarker[]>([]);
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);
  const trackMarkersRef = useRef(trackMarkers);
  useEffect(() => { trackMarkersRef.current = trackMarkers; }, [trackMarkers]);

  // ✅ Boundary Drag Physics State
  const activeDragHandleRef = useRef<{ id: string, type: "start" | "end" } | null>(null);
  const trackWorkspaceRef = useRef<HTMLDivElement>(null);
  const isTimelineScrubbingRef = useRef(false);

  const sectionPreviewTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [sectionPreviewId, setSectionPreviewId] = useState<string | null>(null);
  const [timelineZoom, setTimelineZoom] = useState(1);
  
  const formSectionsRef = useRef(formSections);
  const sectionTimingsRef = useRef(sectionTimings);
  useEffect(() => { formSectionsRef.current = formSections; }, [formSections]);
  useEffect(() => { sectionTimingsRef.current = sectionTimings; }, [sectionTimings]);

  const isInternalTrackEditRef = useRef(false);
  const hasPendingTrackCommitRef = useRef(false);
  const prevOffsetVal = useRef(formYoutubeSyncOffset);

  // ✅ Global Offset Sync
  useEffect(() => {
    if (trackMarkers.length > 0 && Math.abs(formYoutubeSyncOffset - prevOffsetVal.current) > 10) {
       const deltaSecs = (formYoutubeSyncOffset - prevOffsetVal.current) / 1000;
       prevOffsetVal.current = formYoutubeSyncOffset;
       if (Math.abs(trackMarkers[0].time * 1000 - formYoutubeSyncOffset) > 10) {
          setTrackMarkers(prev => prev.map(m => ({ ...m, time: Math.max(0, m.time + deltaSecs) })));
       }
    } else {
       prevOffsetVal.current = formYoutubeSyncOffset;
    }
  }, [formYoutubeSyncOffset, trackMarkers]);

  // ✅ Master Auto-Sync Engine: Syncs Content Tab edits instantly back to the Timeline
  useEffect(() => {
    if (isInternalTrackEditRef.current) {
       isInternalTrackEditRef.current = false;
       return;
    }
    if (formSections.length === 0) return;

    const bpm = parseInt(formTempo) || 75;
    const secPerBeat = 60 / bpm;
    let cursorTime = (formYoutubeSyncOffset || 0) / 1000;

    const syncedMarkers: TrackMarker[] = [];
    const consumedMarkerIds = new Set<string>();
    
    formSections.forEach((sec) => {
       let existingMarker = trackMarkersRef.current.find(m => m.sectionId === sec.id && !consumedMarkerIds.has(m.id));
       if (!existingMarker) existingMarker = trackMarkersRef.current.find(m => m.type === sec.type && !consumedMarkerIds.has(m.id));

       const isSpacer = sec.type.toLowerCase().startsWith("spacer");
       const timings = sectionTimings[sec.type] || { measures: 4, beats: 0, repeats: 0, head_m: 0, tail_m: 0 };
       const sectionMultiplier = (Number(timings.repeats) || 0) + 1;
       const basePassBeats = ((Number(timings.measures) || 4) * 4) + (Number(timings.beats) || 0);
       const totalBeats = (basePassBeats * sectionMultiplier) + ((Number(timings.head_m) || 0) * 4) + ((Number(timings.tail_m) || 0) * 4);
       const durationBeats = isSpacer
         ? timelineDurationOverrides[sec.id] ?? getDefaultTimelineDuration(sec.type)
         : (totalBeats > 0 ? totalBeats : 16);
       const durationSecs = durationBeats * secPerBeat;

       const catalogItem = SECTION_BASE_CATALOG.find(c => sec.type.toLowerCase().startsWith(c.display.toLowerCase())) || SECTION_BASE_CATALOG[0];

       const finalMarkerId = existingMarker ? existingMarker.id : `mark-${Date.now()}-${Math.random().toString(36).substr(2,9)}`;
       consumedMarkerIds.add(finalMarkerId);

       syncedMarkers.push({
          id: finalMarkerId,
          sectionId: sec.id,
          time: cursorTime,
          type: sec.type,
          label: sec.label,
          color: catalogItem.color
       });

       cursorTime += durationSecs;
    });
    
    setTrackMarkers(syncedMarkers);
    if (syncedMarkers.length > 0) prevOffsetVal.current = Math.round(syncedMarkers[0].time * 1000);
  }, [formSections, sectionTimings, timelineDurationOverrides, formTempo, formYoutubeSyncOffset]);

  // ✅ Auto-Commit Engine: Locks in the Exact Float timestamps without snapping back
  const commitSequence = (markersArray: TrackMarker[]) => {
    if (markersArray.length === 0) {
      trackMarkersRef.current = [];
      setTrackMarkers([]);
      hasPendingTrackCommitRef.current = false;
      return;
    }
    
    const bpm = parseInt(formTempo) || 75;
    const secPerBeat = 60 / bpm;

    const newSections: SongSectionBlock[] = [];
    // Keep canonical Spacer N timing definitions as a duration-template cache,
    // but discard legacy duration-in-name keys from earlier versions.
    const newTimings: SectionTimingMap = Object.fromEntries(
      Object.entries(sectionTimingsRef.current).filter(([sectionType]) =>
        !/^spacer(?:\s|$)/i.test(sectionType) || /^spacer\s+\d+$/i.test(sectionType)
      )
    );
    const consumedSectionIds = new Set<string>();
    const spacerTypeByDuration = new Map<number, string>();
    let nextSpacerNumber = 1;

    Object.entries(sectionTimingsRef.current).forEach(([sectionType, timings]) => {
      const existingSpacerMatch = sectionType.match(/^spacer\s+(\d+)$/i);
      if (!existingSpacerMatch) return;
      const durationBeats = (Number(timings.measures) || 0) * 4 + (Number(timings.beats) || 0);
      if (durationBeats > 0 && !spacerTypeByDuration.has(durationBeats)) {
        spacerTypeByDuration.set(durationBeats, `Spacer ${existingSpacerMatch[1]}`);
      }
      nextSpacerNumber = Math.max(nextSpacerNumber, Number(existingSpacerMatch[1]) + 1);
    });

    const committedMarkers = markersArray
      .map(marker => ({ ...marker }))
      .sort((a, b) => a.time - b.time);

    committedMarkers.forEach((marker, idx) => {
      const nextMarker = committedMarkers[idx + 1];
      const durationSecs = nextMarker ? nextMarker.time - marker.time : ytDuration - marker.time;
      const physicalBeats = Math.max(1, Math.round(Math.max(0, durationSecs / secPerBeat)));
      const isSpacer = marker.type.toLowerCase().startsWith("spacer");
      let committedType = marker.type;
      if (isSpacer) {
        committedType = spacerTypeByDuration.get(physicalBeats) || `Spacer ${nextSpacerNumber++}`;
        spacerTypeByDuration.set(physicalBeats, committedType);
      }
      const committedLabel = isSpacer ? committedType : marker.label;

      if (isSpacer) {
        // Reuse one shared spacer definition for each rounded musical duration.
        // Each appearance remains a separate sequence item with its own section ID.
        newTimings[committedType] = {
          measures: Math.floor(physicalBeats / 4),
          beats: physicalBeats % 4,
          repeats: 0,
          head_m: 0,
          tail_m: 0,
        };
      } else {
        const existingTimings = newTimings[committedType] || { measures: 4, beats: 0, repeats: 0, head_m: 0, tail_m: 0 };
        const sectionMultiplier = (Number(existingTimings.repeats) || 0) + 1;
        const paddingBeats = (Number(existingTimings.head_m) || 0) * 4 + (Number(existingTimings.tail_m) || 0) * 4;
        const coreBeats = Math.max(0, Math.round((physicalBeats - paddingBeats) / sectionMultiplier));
        newTimings[committedType] = { ...existingTimings, measures: Math.floor(coreBeats / 4), beats: coreBeats % 4 };
      }

      const referenceSec = formSectionsRef.current.find(s => s.id === marker.sectionId)
        || formSectionsRef.current.find(s => s.type === committedType)
        || formSectionsRef.current.find(s => s.type === marker.type);
      let safeId = marker.sectionId || `sec-copy-${Date.now()}-${Math.random().toString(36).substring(7)}`;
      if (consumedSectionIds.has(safeId)) {
        safeId = `sec-copy-${Date.now()}-${Math.random().toString(36).substring(7)}`;
      }
      consumedSectionIds.add(safeId);

      const catalogItem = SECTION_BASE_CATALOG.find(item => committedType.toLowerCase().startsWith(item.display.toLowerCase())) || SECTION_BASE_CATALOG[0];
      newSections.push({
        id: safeId,
        type: committedType,
        label: committedLabel,
        content: isSpacer ? (referenceSec?.content || "") : (referenceSec ? referenceSec.content : ""),
        repetitions: 1,
      });
      marker.sectionId = safeId;
      marker.type = committedType;
      marker.label = committedLabel;
      marker.color = catalogItem.color;
    });

    isInternalTrackEditRef.current = true; // ✅ Prevent Auto-Sync from overwriting floats
    setFormSections(newSections);
    setSectionTimings(newTimings);
    setTrackMarkers(committedMarkers); // ✅ Retain exact dragged floats without mutating caller state
    trackMarkersRef.current = committedMarkers;
    hasPendingTrackCommitRef.current = false;
    
     if (committedMarkers.length > 0) {
       const newOffset = Math.round(committedMarkers[0].time * 1000);
       prevOffsetVal.current = newOffset;
       setFormYoutubeSyncOffset(newOffset);
    }
    setHasUnsavedChanges(true);
  };

  const stageTrackSequence = (markers: TrackMarker[]) => {
    const stagedMarkers = markers.map(marker => ({ ...marker })).sort((a, b) => a.time - b.time);
    trackMarkersRef.current = stagedMarkers;
    setTrackMarkers(stagedMarkers);
    hasPendingTrackCommitRef.current = true;
    setHasUnsavedChanges(true);
  };

  const handleEditorTabChange = (nextTab: typeof editorActiveTab) => {
    if (editorActiveTab === "track" && nextTab !== "track" && hasPendingTrackCommitRef.current) {
      commitSequence(trackMarkersRef.current);
    }
    setEditorActiveTab(nextTab);
  };

  useEffect(() => {
    if (editorActiveTab !== "content" || !pendingContentSectionScrollId) return;
    const frameId = window.requestAnimationFrame(() => {
      document.getElementById(`song-content-section-${pendingContentSectionScrollId}`)?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      setPendingContentSectionScrollId(null);
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [editorActiveTab, pendingContentSectionScrollId, formSections]);

  const navigateToContentSection = (sectionId: string) => {
    setPendingContentSectionScrollId(sectionId);
    handleEditorTabChange("content");
  };

  const navigateToTimelineSection = (sectionId: string) => {
    setPendingTimelineFocusSectionId(sectionId);
    handleEditorTabChange("timeline");
  };

  const clearPendingTimelineFocus = useCallback(() => {
    setPendingTimelineFocusSectionId(null);
  }, []);

  const openTimelineSectionPicker = (insertionIndex: number) => {
    setEditorActiveTab("timeline");
    setPendingTimelineInsertionIndex(insertionIndex);
    setSectionModalSearch("");
    setSectionModalSelected(null);
    setSectionModalConfig({ isOpen: true, mode: "add" });
  };

  const addTrackMarker = (sectionId: string, baseType: string, label: string, color: string) => {
    if (!ytPlayerRef.current) return;
    const time = ytCurrentTime;
    const bpm = parseInt(formTempo) || 75;
    const secPerBeat = 60 / bpm;
    const isSpacerMarker = baseType.toLowerCase().startsWith("spacer");
    
    const hasExistingContent = formSectionsRef.current.length > 1 || (formSectionsRef.current.length === 1 && formSectionsRef.current[0].content.trim() !== "");
    let finalLabel = label;
    let finalType = baseType;

    if (!hasExistingContent && !isSpacerMarker) {
        const regex = new RegExp(`^${baseType}\\s+(\\d+)$`, 'i');
        let maxNum = 0;
        trackMarkersRef.current.forEach(m => {
          const match = m.type.match(regex);
          if (match) {
            const num = parseInt(match[1], 10);
            if (num > maxNum) maxNum = num;
          }
        });
        finalType = `${baseType} ${maxNum + 1}`;
        finalLabel = finalType;
    } else if (baseType.toLowerCase() === "spacer") {
        const spCount = trackMarkersRef.current.filter(m => m.type.startsWith("Spacer")).length + 1;
        finalType = `Spacer ${spCount}`;
        finalLabel = finalType;
    }

    const uniqueMarkerId = `mark-${Date.now()}-${Math.random()}`;
    const newMarker = { id: uniqueMarkerId, sectionId, time, type: finalType, label: finalLabel, color };
    const newMarkers = [...trackMarkersRef.current, newMarker];

    if (hasExistingContent && !isSpacerMarker) {
      const timings = sectionTimingsRef.current[finalType];
      if (timings) {
         const totalBeats = (((timings.measures * 4) + timings.beats) * ((timings.repeats || 0) + 1))
           + ((timings.head_m || 0) * 4)
           + ((timings.tail_m || 0) * 4);
         if (totalBeats > 0) {
            const spCount = trackMarkersRef.current.filter(m => m.type.startsWith("Spacer")).length + 1;
            newMarkers.push({
              id: `spacer-${Date.now()}-${Math.random()}`,
              sectionId: `spacer-sec-${Date.now()}`,
              time: time + (totalBeats * secPerBeat),
              type: `Spacer ${spCount}`,
              label: `Spacer ${spCount}`,
              color: "text-zinc-400 border-zinc-500/30 bg-zinc-500/10"
            });
         }
      }
    }
    stageTrackSequence(newMarkers);
  };

  const getMarkerMetrics = (marker: TrackMarker, nextMarker?: TrackMarker) => {
    const bpm = parseInt(formTempo) || 75;
    const secPerBeat = 60 / bpm;
    const durationSecs = nextMarker ? nextMarker.time - marker.time : ytDuration - marker.time;
    const physicalBeats = Math.round(Math.max(0, durationSecs / secPerBeat));
    
    // ✅ SURGICAL FIX: Switched from sectionTimingsRef to live sectionTimings state
    const timings = sectionTimings[marker.type] || { measures: 4, beats: 0, repeats: 0, head_m: 0, tail_m: 0 };
    const sectionMultiplier = (Number(timings.repeats) || 0) + 1;
    const paddingBeats = (Number(timings.head_m) || 0) * 4 + (Number(timings.tail_m) || 0) * 4;
    
    const coreBeats = Math.max(0, Math.round((physicalBeats - paddingBeats) / sectionMultiplier));

    return { 
       measures: Math.floor(coreBeats / 4), 
       beats: coreBeats % 4, 
       repeats: timings.repeats || 0,
       head_m: timings.head_m || 0,
       tail_m: timings.tail_m || 0,
       durationSecs 
    };
  };

  // ✅ Cascading Push Physics applied perfectly through Auto-Commit
  const handleAdjustMarkerTime = (markerId: string, type: "start" | "end", deltaSecs: number) => {
    let targetTimeToSeek: number | null = null;
    let newSequenceArray: TrackMarker[] | null = null;

    const targetMarkerIdx = trackMarkersRef.current.findIndex(m => m.id === markerId);
    if (targetMarkerIdx === -1) return;

    const updated = [...trackMarkersRef.current];
    let delta = deltaSecs;

    if (type === "start") {
      if (delta < 0) {
        delta = Math.max(delta, -updated[0].time); 
      } else {
        if (targetMarkerIdx === 0) {
           const maxDelta = ytDuration - 0.1 - updated[updated.length - 1].time;
           if (delta > maxDelta) delta = maxDelta;
        } else {
           const maxTime = targetMarkerIdx < updated.length - 1 ? updated[targetMarkerIdx + 1].time - 0.1 : ytDuration - 0.1;
           if (updated[targetMarkerIdx].time + delta > maxTime) delta = maxTime - updated[targetMarkerIdx].time;
        }
      }
      if (delta === 0) return;
      
      if (targetMarkerIdx === 0) {
         for (let j = 0; j < updated.length; j++) {
            updated[j] = { ...updated[j], time: updated[j].time + delta };
         }
         const newOffset = Math.round(updated[0].time * 1000);
         prevOffsetVal.current = newOffset;
         setTimeout(() => setFormYoutubeSyncOffset(newOffset), 0);
      } else {
         for (let j = 0; j <= targetMarkerIdx; j++) {
            updated[j] = { ...updated[j], time: updated[j].time + delta };
         }
      }
      targetTimeToSeek = updated[targetMarkerIdx].time;
      newSequenceArray = updated;
      
    } else if (type === "end") {
      const nextIdx = targetMarkerIdx + 1;
      if (nextIdx >= updated.length) return; 

      if (delta > 0) {
        const lastIdx = updated.length - 1;
        if (updated[lastIdx].time + delta > ytDuration - 0.1) delta = (ytDuration - 0.1) - updated[lastIdx].time;
      } else {
        const minTime = updated[targetMarkerIdx].time + 0.1;
        if (updated[nextIdx].time + delta < minTime) delta = minTime - updated[nextIdx].time;
      }
      if (delta === 0) return;
      
      for (let j = nextIdx; j < updated.length; j++) {
         updated[j] = { ...updated[j], time: updated[j].time + delta };
      }
      targetTimeToSeek = updated[nextIdx].time;
      newSequenceArray = updated;
    }

    if (newSequenceArray) {
      stageTrackSequence(newSequenceArray);
    }

    if (targetTimeToSeek !== null) {
        setTimeout(() => {
          if (ytPlayerRef.current && typeof ytPlayerRef.current.seekTo === 'function') {
             ytPlayerRef.current.seekTo(targetTimeToSeek, true);
             setYtCurrentTime(targetTimeToSeek);
             if (!ytPlaying) ytPlayerRef.current.pauseVideo();
          }
        }, 0);
    }
  };

  // ✅ New Slip Edit Physics: Moves BOTH boundaries, carving space from adjacent blocks by dropping Spacers
  const handleMoveSection = (markerId: string, deltaSecs: number) => {
    let targetTimeToSeek: number | null = null;
    let newSequenceArray: TrackMarker[] | null = null;

    const targetMarkerIdx = trackMarkersRef.current.findIndex(m => m.id === markerId);
    if (targetMarkerIdx === -1) return;

    const updated = [...trackMarkersRef.current];
    let delta = deltaSecs;

    if (delta < 0) { // Move Left
      if (updated[0].time + delta < 0) delta = -updated[0].time;
      if (delta === 0) return;

      const oldTime = updated[targetMarkerIdx].time;
      const nextMarker = updated[targetMarkerIdx + 1];
      const oldDuration = nextMarker ? nextMarker.time - oldTime : ytDuration - oldTime;

      // Shift target and everything before it left
      for (let j = 0; j <= targetMarkerIdx; j++) {
         updated[j] = { ...updated[j], time: updated[j].time + delta };
      }

      const newEndTime = updated[targetMarkerIdx].time + oldDuration;

      if (nextMarker && nextMarker.type.startsWith("Spacer")) {
         updated[targetMarkerIdx + 1] = { ...updated[targetMarkerIdx + 1], time: newEndTime };
      } else {
         // Drop a padding spacer at the tail to prevent the section from stretching
         const spCount = updated.filter(m => m.type.startsWith("Spacer")).length + 1;
         const newSpacer: TrackMarker = {
           id: `spacer-${Date.now()}-${Math.random()}`,
           sectionId: `spacer-sec-${Date.now()}`,
           time: newEndTime,
           type: `Spacer ${spCount}`,
           label: `Spacer ${spCount}`,
           color: "text-zinc-400 border-zinc-500/30 bg-zinc-500/10"
         };
         updated.splice(targetMarkerIdx + 1, 0, newSpacer);
      }

      const newOffset = Math.round(updated[0].time * 1000);
      prevOffsetVal.current = newOffset;
      setTimeout(() => setFormYoutubeSyncOffset(newOffset), 0);
      
      targetTimeToSeek = updated[targetMarkerIdx].time;
      newSequenceArray = updated;

    } else if (delta > 0) { // Move Right
      const lastIdx = updated.length - 1;
      if (updated[lastIdx].time + delta > ytDuration - 0.1) delta = (ytDuration - 0.1) - updated[lastIdx].time;
      if (delta === 0) return;

      const oldTime = updated[targetMarkerIdx].time;
      const prevMarker = targetMarkerIdx > 0 ? updated[targetMarkerIdx - 1] : null;

      // Shift target and everything after it right
      for (let j = targetMarkerIdx; j < updated.length; j++) {
         updated[j] = { ...updated[j], time: updated[j].time + delta };
      }

      if (prevMarker && prevMarker.type.startsWith("Spacer")) {
         // Spacer naturally absorbs the gap, no action needed
      } else if (targetMarkerIdx > 0 || (targetMarkerIdx === 0 && oldTime > 0)) {
         // Drop a padding spacer at the old start time to absorb the void
         const spCount = updated.filter(m => m.type.startsWith("Spacer")).length + 1;
         const newSpacer: TrackMarker = {
           id: `spacer-${Date.now()}-${Math.random()}`,
           sectionId: `spacer-sec-${Date.now()}`,
           time: oldTime,
           type: `Spacer ${spCount}`,
           label: `Spacer ${spCount}`,
           color: "text-zinc-400 border-zinc-500/30 bg-zinc-500/10"
         };
         updated.splice(targetMarkerIdx, 0, newSpacer);
      }
      
      targetTimeToSeek = updated.find(m => m.id === markerId)!.time;
      newSequenceArray = updated;
    }

    if (newSequenceArray) {
      stageTrackSequence(newSequenceArray);
    }

    if (targetTimeToSeek !== null) {
        setTimeout(() => {
          if (ytPlayerRef.current && typeof ytPlayerRef.current.seekTo === 'function') {
             ytPlayerRef.current.seekTo(targetTimeToSeek, true);
             setYtCurrentTime(targetTimeToSeek);
             if (!ytPlaying) ytPlayerRef.current.pauseVideo();
          }
        }, 0);
    }
  };

  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "success" | "error">("idle");
  const [saveErrorMessage, setSaveErrorMessage] = useState("");
  const [isDeletingSong, setIsDeletingSong] = useState(false);
  const [isScrollingDown, setIsScrollingDown] = useState(false);
  const lastScrollY = useRef(0);

  const [mounted, setMounted] = useState(false);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    setMounted(true);
    const checkMobile = () => setIsMobile(window.innerWidth < 768);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  const { initAudioContext, playZeroLatencyAudio, playScheduledGuideCue, setGuideCueVolume, fetchAndDecodeAudio, getAudioContext, cancelFutureAudio } = useWebAudioEngine();
  const multitrack = useMultitrackEngine(getAudioContext);
  const {
    getEngine: getMultitrackEngine,
    load: loadMultitrack,
    cancelLoad: cancelMultitrackLoad,
    clear: clearMultitrack,
  } = multitrack;

  // ============================================================================
  // STEMS & GOOGLE DRIVE ENGINE (LOCAL MULTITRACK + FOLDER + DRIVE DOWNLOADER)
  // ============================================================================
  const draftStemSongIdRef = useRef<string>(`draft-song-${crypto.randomUUID()}`);
  const activeStemSongId = editingSongId && editingSongId !== "new" ? editingSongId : draftStemSongIdRef.current;

  const [audioSource, setAudioSource] = useState<"local" | "youtube">("youtube");
  const audioSourceRef = useRef<"local" | "youtube">("youtube");
  audioSourceRef.current = audioSource;
  const hasLocalStemsRef = useRef(false);
  const [stemChannels, setStemChannels] = useState<EditorStemChannelRow[]>([]);
  const stemChannelsRef = useRef<EditorStemChannelRow[]>([]);
  stemChannelsRef.current = stemChannels;
  const [hasLocalStems, setHasLocalStems] = useState(false);
  hasLocalStemsRef.current = hasLocalStems;
  const [stemsMasterVolume] = useState(1);
  const [isStemMasterMuted] = useState(false);
  const [folderState, setFolderState] = useState<"unlinked" | "reconnect" | "ready">("unlinked");
  const [folderName, setFolderName] = useState<string | null>(null);
  const [stemsBusy, setStemsBusy] = useState(false);
  const [stemsStatus, setStemsStatus] = useState<string | null>(null);
  const [stemsError, setStemsError] = useState<string | null>(null);
  const [isDriveOpen, setIsDriveOpen] = useState(false);
  const [driveFiles, setDriveFiles] = useState<DriveStemFile[]>([]);
  const [driveSearchQuery, setDriveSearchQuery] = useState("");
  const [isListingDrive, setIsListingDrive] = useState(false);
  const [driveDownloadingId, setDriveDownloadingId] = useState<string | null>(null);
  const [driveProgress, setDriveProgress] = useState<DriveDownloadProgress | null>(null);
  const [driveStatus, setDriveStatus] = useState<string | null>(null);

  const stemFolderHandleRef = useRef<AudioDirectoryHandle | null>(null);
  const savedFolderHandleRef = useRef<AudioDirectoryHandle | null>(null);
  const hiddenFolderFilesRef = useRef<Set<string>>(new Set());
  const stemLoadRevisionRef = useRef(0);
  const stemFileInputRef = useRef<HTMLInputElement | null>(null);
  const folderFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const formTitleRef = useRef(formTitle);
  formTitleRef.current = formTitle;
  const formArtistRef = useRef(formArtist);
  formArtistRef.current = formArtist;

  const reloadEditorStems = useCallback(
    async (handle: AudioDirectoryHandle | null, revision: number) => {
      const ownerId = realUserId;
      if (!ownerId || !activeStemSongId) {
        clearMultitrack();
        stemChannelsRef.current = [];
        setStemChannels([]);
        setHasLocalStems(false);
        return;
      }

      const saved = await getSongAudioStems(ownerId, activeStemSongId);
      let folderFiles: Awaited<ReturnType<typeof findSongAudioFiles>> = [];
      if (handle && editingSongId !== "new") {
        try {
          folderFiles = await findSongAudioFiles(handle, activeStemSongId, formTitleRef.current, formArtistRef.current);
        } catch (folderErr) {
          console.warn("Could not scan linked stems folder; using cached stems.", folderErr);
          folderFiles = [];
        }
      }
      if (revision !== stemLoadRevisionRef.current) return;

      const previous = new Map(stemChannelsRef.current.map((ch) => [ch.stem.stemId, ch]));
      const next: EditorStemChannelRow[] = saved.map((stem) => ({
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
        engine.setMasterVolume(stemsMasterVolume);
        for (const ch of next) {
          engine.setStemMix(ch.stem.stemId, { volume: ch.volume, muted: ch.muted, solo: ch.solo });
        }
      } else {
        clearMultitrack();
      }

      stemChannelsRef.current = next;
      setStemChannels(next);
      setHasLocalStems(next.length > 0);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("onpraise-offline-data"));
      }
    },
    [
      activeStemSongId,
      clearMultitrack,
      editingSongId,
      getMultitrackEngine,
      initAudioContext,
      loadMultitrack,
      realUserId,
      stemsMasterVolume,
    ],
  );

  useEffect(() => {
    const revision = ++stemLoadRevisionRef.current;
    clearMultitrack();
    stemChannelsRef.current = [];
    hiddenFolderFilesRef.current.clear();

    const initStemsForSong = async () => {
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
        await reloadEditorStems(handle, revision);
      } catch (err) {
        if (revision === stemLoadRevisionRef.current) {
          setStemsError(err instanceof Error ? err.message : "Could not load local stems.");
        }
      } finally {
        if (revision === stemLoadRevisionRef.current) setStemsBusy(false);
      }
    };

    void initStemsForSong();
    return () => {
      stemLoadRevisionRef.current += 1;
      cancelMultitrackLoad();
    };
  }, [activeStemSongId, cancelMultitrackLoad, clearMultitrack, realUserId, reloadEditorStems]);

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
      const { matchedSongCount } = await preloadLibraryStemsFromDirectoryHandle(
        realUserId,
        handle,
        { id: activeStemSongId, title: formTitleRef.current },
      );
      if (revision !== stemLoadRevisionRef.current) return;
      await reloadEditorStems(handle, revision);
      setAudioSource("local");
      setStemsStatus(
        `Folder Linked ("${saved.folderName}") — ${matchedSongCount} song${matchedSongCount === 1 ? "" : "s"} indexed.`,
      );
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
    if (!realUserId) {
      setStemsError("Sign in first to link a stems folder.");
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
        { id: activeStemSongId, title: formTitleRef.current },
      );
      if (revision !== stemLoadRevisionRef.current) return;
      await reloadEditorStems(stemFolderHandleRef.current, revision);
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

  const ingestAudioFilesForSong = async (files: File[]) => {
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
        await reloadEditorStems(stemFolderHandleRef.current, revision);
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
      setStemsError("Sign in before downloading stems.");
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
            : "Extracting stems & saving them to app data...",
        );
        setDriveProgress({ loadedBytes: downloaded.size, totalBytes: downloaded.size, percent: 100 });
        const extracted = await extractAudioFilesFromZip(downloaded);
        const savedTarget = await saveStemsZipToLinkedFolderOrDownloads(
          realUserId,
          [downloaded],
          extracted,
          formTitleRef.current,
          formArtistRef.current,
        );
        setStemsStatus(
          savedTarget === "linked-folder"
            ? `Saved "${file.name}" to linked folder "${folderName || "Stems"}".`
            : `Saved "${file.name}" to private app data.`,
        );
        await ingestAudioFilesForSong(extracted);
      } else {
        await ingestAudioFilesForSong([downloaded]);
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
    if (!hasLocalStems && youtubeVideoId) {
      setAudioSource("youtube");
    } else if (hasLocalStems) {
      setAudioSource("local");
    }
  }, [hasLocalStems, youtubeVideoId]);

  useEffect(() => {
    try {
      const engine = getMultitrackEngine();
      if (engine.isMasterMuted !== isStemMasterMuted) {
        engine.toggleMasterMute();
      }
    } catch {}
  }, [getMultitrackEngine, isStemMasterMuted]);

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
      const engine = getMultitrackEngine();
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
    [getMultitrackEngine, stemMixes],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const savedGuideVol = window.localStorage.getItem("wm_prefs_guideVolume");
    const parsedVol = savedGuideVol !== null ? Number(savedGuideVol) : 0.8;
    setGuideCueVolume(Number.isFinite(parsedVol) ? parsedVol : 0.8);
  }, [setGuideCueVolume]);
  const lastTickedBeatRef = useRef<number>(-1);
  const ytAudioAnchorRef = useRef<{
    audioTime: number;
    youtubeTime: number;
    lastObservedYtTime: number;
  } | null>(null);
  const nextClickIndexRef = useRef<number | null>(null);

  const resetMetronomeAnchorForSeek = useCallback((seekTime: number) => {
    cancelFutureAudio();
    nextClickIndexRef.current = null;
    lastTickedBeatRef.current = -1;
    const ctx = getAudioContext();
    if (ctx && ytAudioAnchorRef.current) {
      ytAudioAnchorRef.current = {
        audioTime: ctx.currentTime,
        youtubeTime: seekTime,
        lastObservedYtTime: -1,
      };
    } else {
      ytAudioAnchorRef.current = null;
    }
  }, [cancelFutureAudio, getAudioContext]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      fetchAndDecodeAudio(`/sound_files/metronome_blip_1.wav`, `metronome_blip_1`);
      fetchAndDecodeAudio(`/sound_files/metronome_blip_2.wav`, `metronome_blip_2`);
      ["count_1", "count_2", "count_3", "count_4"].forEach((key) => {
        fetchAndDecodeAudio(`/sound_files/${encodeURIComponent(key)}.wav`, key);
      });
      CALLOUT_CATALOG.forEach((item) => {
        if (item.category === "director") {
          fetchAndDecodeAudio(`/sound_files/${encodeURIComponent(item.id)}.wav`, item.id);
        }
      });
    }
  }, [fetchAndDecodeAudio]);

  const handleCanvasScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const currentScrollY = e.currentTarget.scrollTop;

    if (currentScrollY <= 0) {
      setIsScrollingDown(false);
    } else if (currentScrollY > lastScrollY.current) {
      setIsScrollingDown(true);
    } else if (currentScrollY < lastScrollY.current) {
      setIsScrollingDown(false);
    }
    
    lastScrollY.current = currentScrollY;
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("onpraise-scroll", { detail: false }));
    }
  }, []);
  
  const [isTapBpmModalOpen, setIsTapBpmModalOpen] = useState(false);
  const [tapTimestamps, setTapTimestamps] = useState<number[]>([]);

  
  const [ytPlaying, setYtPlaying] = useState(false);
  const [ytCurrentTime, setYtCurrentTime] = useState(0);
  const [ytDuration, setYtDuration] = useState(0);
  const [isTimelineChaptersOpen, setIsTimelineChaptersOpen] = useState(false);
  const ytTimeTrackerRef = useRef<number | null>(null);

  // ✅ SURGICAL ADDITION: Real-time Metronome Mute state
  const [metronomeMuteState, setMetronomeMuteState] = useState({ songId: editingSongId, muted: true });
  const isMetronomeMuted = metronomeMuteState.songId === editingSongId ? metronomeMuteState.muted : true;
  const setIsMetronomeMuted = (muted: boolean) => setMetronomeMuteState({ songId: editingSongId, muted });
  const isMetronomeMutedRef = useRef(false);
  useEffect(() => {
    isMetronomeMutedRef.current = isMetronomeMuted;
  }, [isMetronomeMuted]);
  useEffect(() => {
    midiBackingVolumeRef.current = midiBackingVolume;
  }, [midiBackingVolume]);

  const [isSongMetadataModalOpen, setIsSongMetadataModalOpen] = useState(false);
  const [isSongMetadataLoading, setIsSongMetadataLoading] = useState(false);
  const [songMetadataError, setSongMetadataError] = useState<string | null>(null);
  const [songMetadataResults, setSongMetadataResults] = useState<SongMetadataResult[]>([]);
  const [isImportDiscoveryModalOpen, setIsImportDiscoveryModalOpen] = useState(false);
  const [importDiscoveryTab, setImportDiscoveryTab] = useState<"bpm-key" | "lyrics">("bpm-key");
  const [importDiscoveryMetadataState, setImportDiscoveryMetadataState] = useState<"loading" | "found" | "empty" | "error">("loading");
  const [importDiscoveryMetadataError, setImportDiscoveryMetadataError] = useState("");
  const [importDiscoveryMetadataResults, setImportDiscoveryMetadataResults] = useState<SongMetadataResult[]>([]);
  const [importDiscoveryLyricsState, setImportDiscoveryLyricsState] = useState<"loading" | "found" | "empty" | "error">("loading");
  const [importDiscoveryLyricsError, setImportDiscoveryLyricsError] = useState("");
  const [importDiscoveryLyricsResults, setImportDiscoveryLyricsResults] = useState<GeniusSongSource[]>([]);
  const [importDiscoveryLyricsSelection, setImportDiscoveryLyricsSelection] = useState<string | null>(null);
  const importDiscoveryStartedRef = useRef(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("onpraise-playmode", { detail: ytPlaying }));
    }
    
    // ✅ SURGICAL FIX: Clean up and force playmode off when leaving/unmounting the Edit page!
    return () => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("onpraise-playmode", { detail: false }));
      }
    };
  }, [ytPlaying]);

  const [isPlayerExpanded, setIsPlayerExpanded] = useState(false);

  function formatTime(seconds: number) {
  if (!seconds || isNaN(seconds)) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

// ✅ SURGICAL FIX: Millisecond precision for the marker nudge UI
function formatTimeWithMs(seconds: number) {
  if (!seconds || isNaN(seconds)) return "0:00.0";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 10);
  return `${m}:${s.toString().padStart(2, '0')}.${ms}`;
}

  const ytPlayerRef = useRef<any>(null);
  const isYtPlayerReadyRef = useRef<boolean>(false);

  const checkYoutubeDuplicate = async () => {
    if (!formYoutubeUrl.trim() || !youtubeVideoId) return;
    youtubeDuplicateCheckControllerRef.current?.abort();
    const controller = new AbortController();
    youtubeDuplicateCheckControllerRef.current = controller;
    setYoutubeDuplicateCheck({ status: "checking", title: null, songId: null, visibility: null, message: null });
    try {
      const response = await apiFetch("/api/song-import/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: formYoutubeUrl.trim(),
          excludeSongId: editingSongId === "new" ? null : editingSongId,
          duplicateOnly: true,
        }),
        signal: controller.signal,
      });
      const data = await response.json() as {
        error?: string;
        duplicate?: boolean;
        existingSongId?: string | null;
        existingSongTitle?: string | null;
        existingSongVisibility?: "workspace" | "global" | null;
      };
      if (!response.ok) throw new Error(data.error || "The YouTube duplicate check could not be completed.");
      if (controller.signal.aborted) return;
      setYoutubeDuplicateCheck(data.duplicate ? {
        status: "duplicate",
        title: data.existingSongTitle || null,
        songId: data.existingSongId || null,
        visibility: data.existingSongVisibility || null,
        message: null,
      } : { status: "clear", title: null, songId: null, visibility: null, message: null });
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error("Could not check the song's YouTube URL for duplicates.", error);
      setYoutubeDuplicateCheck({
        status: "error",
        title: null,
        songId: null,
        visibility: null,
        message: error instanceof Error ? error.message : "The duplicate check could not be completed.",
      });
    }
  };

  useEffect(() => {
    if (tapTimestamps.length > 0) {
      const idleTimer = setTimeout(() => setTapTimestamps([]), 3000);
      return () => clearTimeout(idleTimer);
    }
  }, [tapTimestamps]);


  const [availableArtists, setAvailableArtists] = useState<string[]>([]);
  const filteredArtistSuggestions = availableArtists
    .filter(a => a.toLowerCase().includes(formArtist.toLowerCase()) && a.toLowerCase() !== formArtist.toLowerCase())
    .slice(0, 6);
  
  const [availableSongs, setAvailableSongs] = useState<{id: string, title: string, artist: string}[]>([]);
  const [isTitleDropdownFocused, setIsTitleDropdownFocused] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState<{id: string, title: string, artist: string} | null>(null);
  const [dismissedDuplicateIds, setDismissedDuplicateIds] = useState<string[]>([]);

  const filteredTitleSuggestions = availableSongs
    .filter(s => s.title.toLowerCase().includes(formTitle.toLowerCase()) && s.title.toLowerCase() !== formTitle.toLowerCase())
    .slice(0, 6);

  useEffect(() => {
    if (!formTitle.trim() || !formArtist.trim()) return;
    const duplicate = availableSongs.find(
      s => s.title.toLowerCase() === formTitle.trim().toLowerCase() &&
           s.artist.toLowerCase() === formArtist.trim().toLowerCase() &&
           s.id !== editingSongId
    );
    if (duplicate && !dismissedDuplicateIds.includes(duplicate.id) && duplicateWarning?.id !== duplicate.id) {
      setDuplicateWarning(duplicate);
    }
  }, [formTitle, formArtist, availableSongs, editingSongId, dismissedDuplicateIds]);

  const [themeInputSearchValue, setThemeInputSearchValue] = useState("");
  const [isArtistDropdownFocused, setIsArtistDropdownFocused] = useState(false);
  const [isThemeDropdownFocused, setIsThemeDropdownFocused] = useState(false);
  
  const [isKeyPopupOpen, setIsKeyPopupOpen] = useState(false);
  const [modalKeyRoot, setModalKeyRoot] = useState("G");
  const [modalKeyAccidental, setModalKeyAccidental] = useState<"" | "#" | "b">("");
  const [transposeChordsInText, setTransposeChordsInText] = useState(true); // ✅ SURGICAL FIX: Toggle State

  const [isRealtimePreviewActive, setIsRealtimePreviewActive] = useState(false);

  const [chordMode, setChordMode] = useState<"Off" | "Chords" | "Keyboard">("Off");
  const [isAddNotesModeActive, setIsAddNotesModeActive] = useState(false); 

  const [wheelState, setWheelState] = useState<{isOpen: boolean, x: number, y: number, sectionType: string, lineIdx: number, wordIdx: number, mode: "full"|"left"|"right"} | null>(null);
  const justClosedWheelRef = useRef(0);

  const handleWheelSelect = (chordObj: { root: string, suffix: string }) => {
    if (!wheelState) return;
    const chordStr = `${chordObj.root}${chordObj.suffix}`;
    const { sectionType, lineIdx, wordIdx } = wheelState;
    
    setHasUnsavedChanges(true);
    setFormSections(prev => prev.map(sec => {
      if (sec.type !== sectionType) return sec;
      const lines = sec.content.split("\n");
      let realWordCounter = 0;
      lines[lineIdx] = (lines[lineIdx] || "").replace(/(?:\[[^\]]+\]|\{\s*[^\}]+\s*\}|\S)+/g, (match) => {
        if (realWordCounter === wordIdx) {
          realWordCounter++;
          const cleanTextWord = match.replace(/\[[^\]]+\]/g, "").replace(/\{[^\}]+\}/g, "");
          return `[${chordStr}]${cleanTextWord}`;
        }
        realWordCounter++;
        return match;
      });
      return { ...sec, content: lines.join("\n") };
    }));

    setWheelState(null);
    justClosedWheelRef.current = Date.now(); 
  };

  const [multiSelectedChords, setMultiSelectedChords] = useState<{sectionType: string, lineIdx: number, wordIdx: number}[]>([]);
  const [selectedStagedChordIndices, setSelectedStagedChordIndices] = useState<number[]>([]);

  const [sectionAdjustmentsConfig, setSectionAdjustmentsConfig] = useState<{ isOpen: boolean; sectionType: string | null; sectionId: string | null }>({ isOpen: false, sectionType: null, sectionId: null });
  const [adjustmentsModalTab, setAdjustmentsModalTab] = useState<"section" | "lines">("section"); 
  const [chordPickerConfig, setChordPickerConfig] = useState<{ isOpen: boolean; sectionType: string | null; lineIdx: number; wordIdx: number; cleanWord: string }>({ isOpen: false, sectionType: null, lineIdx: -1, wordIdx: -1, cleanWord: "" });
  const [pickerLayoutView, setPickerLayoutView] = useState<"family" | "manual">("family");
  const [stagedChordsText, setStagedChordsText] = useState("");
  const [manualExtensionNumber, setManualExtensionNumber] = useState("");

  const [sectionModalConfig, setSectionModalConfig] = useState<{ isOpen: boolean, mode: "add" | "reassign", targetId?: string }>({ isOpen: false, mode: "add" });
  const [pendingTimelineSectionType, setPendingTimelineSectionType] = useState<string | null>(null);
  const [sectionModalSearch, setSectionModalSearch] = useState("");
  const [sectionModalSelected, setSectionModalSelected] = useState<string | null>(null);
  const sectionCatalogListRef = useRef<HTMLDivElement>(null);
  const [isExistingSectionModalOpen, setIsExistingSectionModalOpen] = useState(false);
  const [existingSectionModalSearch, setExistingSectionModalSearch] = useState("");
  const [existingSectionModalSelected, setExistingSectionModalSelected] = useState<string | null>(null);
  const existingSectionListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!sectionModalConfig.isOpen || !sectionModalSelected) return;
    const selected = sectionCatalogListRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    selected?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [sectionModalConfig.isOpen, sectionModalSelected]);

  useEffect(() => {
    if (!isExistingSectionModalOpen || !existingSectionModalSelected) return;
    const selected = existingSectionListRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    selected?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [isExistingSectionModalOpen, existingSectionModalSelected]);

  const [chordTargetCoordinate, setChordTargetCoordinate] = useState<{ sectionType: string; lineIdx: number; wordIdx: number } | null>(null);
  const [notesTargetCoordinate, setNotesTargetCoordinate] = useState<{ sectionType: string; lineIdx: number } | null>(null); 

  const [, setCustomChordInputValue] = useState("G");
  const [customCommentInputValue, setCustomCommentInputValue] = useState("");

  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [pastedRawLyricsText, setPastedRawLyricsText] = useState("");
  const [initialModalText, setInitialModalText] = useState(""); 

  const [isFetchingLyrics, setIsFetchingLyrics] = useState(false);
  const [isScrapingSelection, setIsScrapingSelection] = useState(false);
  const [fetchedLyricsOptions, setFetchedLyricsOptions] = useState<{
    title: string;
    artist: string;
    url?: string;
    lyrics?: string;
    type?: string;
    thumbnail?: string;
    sourceOnly?: boolean;
  }[] | null>(null);
  const [selectedGeniusSource, setSelectedGeniusSource] = useState<GeniusSongSource | null>(null);

  const handleSmartLyricsFetch = async () => {
    if (!formTitle.trim()) {
      alert("Please enter a Track Title first to search for lyrics.");
      return;
    }
    if (selectedGeniusSource) {
      setFetchedLyricsOptions([{
        ...selectedGeniusSource,
        type: "Selected for this song",
        sourceOnly: true,
      }]);
      return;
    }

    setIsFetchingLyrics(true);
    setFetchedLyricsOptions(null); 

    let cleanTitle = formTitle.replace(/\[.*?\]|\(.*?\)/g, ""); 
    cleanTitle = cleanTitle.replace(/(official|live|lyric|video|audio|music)/gi, "").trim(); 
    
    const searchQuery = cleanTitle;

    try {
      const res = await apiFetch(`/api/lyrics?q=${encodeURIComponent(searchQuery)}&action=search`);
      const data = await res.json();

      if (res.ok) {
        if (data.results && Array.isArray(data.results) && data.results.length > 0) {
          
          const targetArtist = formArtist.toLowerCase().trim();
          const targetTitle = cleanTitle.toLowerCase();

          const scoredResults = data.results.map((item: any) => {
            const itemArtist = (item.artist || "").toLowerCase();
            const itemTitle = (item.title || "").toLowerCase();
            let score = 0; let type = "Alternative Version";

            if (itemTitle === targetTitle) score += 10;
            else if (itemTitle.includes(targetTitle)) score += 5;

            if (targetArtist && itemArtist === targetArtist) {
              score += 50; type = "Top Result";
            } else if (targetArtist && (itemArtist.includes(targetArtist) || targetArtist.includes(itemArtist))) {
              score += 25; type = "Close Match";
            }

            return { ...item, score, type };
          });

          scoredResults.sort((a: any, b: any) => b.score - a.score);
          if (scoredResults.length > 0 && scoredResults[0].type === "Alternative Version") {
            scoredResults[0].type = "Top Result";
          }
          setFetchedLyricsOptions(scoredResults);
        } 
        else if (data.lyrics) {
          setFetchedLyricsOptions([{ title: cleanTitle, artist: formArtist || "Unknown", lyrics: data.lyrics, type: "Top Result" }]);
        } else {
          alert("No lyrics found for this track. Try simplifying the title.");
        }
      } else {
        alert(data.error || "Failed to fetch lyrics.");
      }
    } catch (err) {
      alert("Failed to connect to the Lyrics Engine.");
    } finally {
      setIsFetchingLyrics(false);
    }
  };

  const handleSongMetadataLookup = async () => {
    setIsSongMetadataModalOpen(true);
    setIsSongMetadataLoading(true);
    setSongMetadataError(null);
    setSongMetadataResults([]);
    if (!formTitle.trim() || !formArtist.trim()) {
      setSongMetadataError("Enter both the song title and artist before searching.");
      setIsSongMetadataLoading(false);
      return;
    }

    try {
      const response = await apiFetch("/api/song-metadata", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: formTitle, artist: formArtist }),
      });
      const data = await response.json() as { error?: string; results?: unknown };
      if (!response.ok) throw new Error(data.error || "Song metadata lookup failed.");
      if (!Array.isArray(data.results)) throw new Error("SongBPM returned an invalid response.");

      const results = data.results.flatMap((result): SongMetadataResult[] => {
        if (!result || typeof result !== "object") return [];
        const candidate = result as Partial<SongMetadataResult>;
        const key = typeof candidate.key === "string" ? normalizeMetadataKey(candidate.key) : "";
        if (
          typeof candidate.title !== "string" ||
          typeof candidate.artist !== "string" ||
          typeof candidate.bpm !== "number" ||
          !Number.isInteger(candidate.bpm) ||
          !key
        ) return [];
        return [{ title: candidate.title, artist: candidate.artist, bpm: candidate.bpm, key }];
      });
      setSongMetadataResults(results);
      if (results.length === 0) setSongMetadataError("No matching songs with BPM and key data were found.");
    } catch (error) {
      console.error("Failed to look up song BPM and key.", error);
      setSongMetadataError(error instanceof Error ? error.message : "Song metadata lookup failed.");
    } finally {
      setIsSongMetadataLoading(false);
    }
  };

  const runNewSongMetadataDiscovery = async (title: string, artist: string) => {
    setIsImportDiscoveryModalOpen(true);
    setImportDiscoveryTab("bpm-key");
    setImportDiscoveryMetadataState("loading");
    setImportDiscoveryMetadataError("");
    setImportDiscoveryMetadataResults([]);
    setImportDiscoveryLyricsState("loading");
    setImportDiscoveryLyricsError("");
    setImportDiscoveryLyricsResults([]);
    setImportDiscoveryLyricsSelection(null);

    const metadataSearch = apiFetch("/api/song-metadata", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, artist }),
    }).then(async (response) => {
      const data = await response.json() as { error?: string; results?: unknown };
      if (!response.ok) throw new Error(data.error || "BPM and key search failed.");
      if (!Array.isArray(data.results)) throw new Error("SongBPM returned an invalid response.");

      const results = data.results.flatMap((result): SongMetadataResult[] => {
        if (!result || typeof result !== "object") return [];
        const candidate = result as Partial<SongMetadataResult>;
        const key = typeof candidate.key === "string" ? normalizeMetadataKey(candidate.key) : "";
        if (
          typeof candidate.title !== "string" ||
          typeof candidate.artist !== "string" ||
          typeof candidate.bpm !== "number" ||
          !Number.isInteger(candidate.bpm) ||
          !key
        ) return [];
        return [{ title: candidate.title, artist: candidate.artist, bpm: candidate.bpm, key }];
      });
      setImportDiscoveryMetadataResults(results);
      setImportDiscoveryMetadataState(results.length ? "found" : "empty");
    }).catch((error: unknown) => {
      console.error("New-song BPM and key discovery failed.", error);
      setImportDiscoveryMetadataError(error instanceof Error ? error.message : "BPM and key search failed.");
      setImportDiscoveryMetadataState("error");
    });

    const lyricsSearch = apiFetch(`/api/lyrics?action=search&q=${encodeURIComponent(`${title} ${artist}`)}`)
      .then(async (response) => {
        const data = await response.json() as {
          error?: string;
          results?: { title?: unknown; artist?: unknown; url?: unknown; thumbnail?: unknown }[];
        };
        if (response.status === 404) {
          setImportDiscoveryLyricsState("empty");
          return;
        }
        if (!response.ok) throw new Error(data.error || "Lyrics search failed.");
        const results = (Array.isArray(data.results) ? data.results : []).flatMap((result): GeniusSongSource[] => {
          if (
            typeof result.title !== "string" ||
            typeof result.artist !== "string" ||
            typeof result.url !== "string" ||
            !parseAllowedGeniusSongUrl(result.url)
          ) return [];
          return [{
            title: result.title,
            artist: result.artist,
            url: result.url,
            ...(typeof result.thumbnail === "string" ? { thumbnail: result.thumbnail } : {}),
          }];
        });
        setImportDiscoveryLyricsResults(results);
        setImportDiscoveryLyricsState(results.length ? "found" : "empty");
      }).catch((error: unknown) => {
        console.error("New-song lyrics discovery failed.", error);
        setImportDiscoveryLyricsError(error instanceof Error ? error.message : "Lyrics search failed.");
        setImportDiscoveryLyricsState("error");
      });

    await Promise.all([metadataSearch, lyricsSearch]);
  };

  const handleSelectSongMetadata = (result: SongMetadataResult) => {
    setFormTempo(String(result.bpm));
    setFormKey(result.key);
    setHasUnsavedChanges(true);
    setIsSongMetadataModalOpen(false);
  };

  const handleSelectLyricsCard = async (opt: any) => {
    let baseLyrics = opt.lyrics || "";
    setIsScrapingSelection(true);

    try {
      if (!baseLyrics) {
        if (!opt.url) {
          alert("Missing URL to scrape lyrics from.");
          setIsScrapingSelection(false); return;
        }
        
        const res = await apiFetch(`/api/lyrics?url=${encodeURIComponent(opt.url)}&action=scrape`);
        const data = await res.json();
        
        if (res.ok && data.lyrics) {
          baseLyrics = data.lyrics;
        } else {
          alert(data.error || "Failed to extract Genius lyrics.");
          setIsScrapingSelection(false); return;
        }
      }

      setPastedRawLyricsText(baseLyrics);
      setFetchedLyricsOptions(null); 
      
    } catch (err) {
      alert("A critical error occurred processing the song data. Check console.");
    } finally {
      setIsScrapingSelection(false);
    }
  };

  const [selectedSequenceId, setSelectedSequenceId] = useState<string | null>(null);
  const [draggedStructureIndex, setDraggedStructureIndex] = useState<number | null>(null);
  const [dragOverStructureIndex, setDragOverStructureIndex] = useState<number | null>(null);

  const [confirmClearSectionId, setConfirmClearSectionId] = useState<string | null>(null);

  const executeClearChords = () => {
    if (!confirmClearSectionId) return;
    setHasUnsavedChanges(true);
    setFormSections(prev => prev.map(sec => {
      if (sec.id !== confirmClearSectionId) return sec;
      const clearedContent = sec.content.replace(/\[[^\]]*\]/g, "");
      return { ...sec, content: clearedContent };
    }));
    setConfirmClearSectionId(null);
  };

  const dynamicCatalogOptions = useMemo(() => {
    return SECTION_BASE_CATALOG.map(base => {
      const regex = new RegExp(`^${base.display}\\s+(\\d+)$`, 'i');
      let maxNum = 0;
      formSections.forEach(sec => {
        const match = sec.type.match(regex);
        if (match) {
          const num = parseInt(match[1], 10);
          if (num > maxNum) maxNum = num;
        }
      });
      const nextName = `${base.display} ${maxNum + 1}`;
      return { ...base, computedId: nextName, computedDisplay: nextName };
    });
  }, [formSections]);

  const existingSectionOptions = useMemo(() => {
    const seenTypes = new Set<string>();
    return formSections.flatMap((section) => {
      if (section.type.toLowerCase().startsWith("spacer") || seenTypes.has(section.type)) return [];
      seenTypes.add(section.type);
      const catalogBase =
        SECTION_BASE_CATALOG.find((item) => section.type.toLowerCase().startsWith(item.display.toLowerCase())) ||
        SECTION_BASE_CATALOG[0];
      const previewLine = section.content
        .split("\n")
        .map((line) => line.replace(/\[[^\]]+\]/g, "").replace(/\{[^\}]+\}/g, "").trim())
        .find((line) => line.length > 0) || "";
      return [{
        id: section.id,
        type: section.type,
        label: section.label,
        abbr: catalogBase.abbr,
        color: catalogBase.color,
        previewLine,
      }];
    });
  }, [formSections]);

  const cycleChordMode = () => {
    if (chordMode === "Off") setChordMode("Chords");
    else if (chordMode === "Chords") setChordMode("Keyboard");
    else setChordMode("Off");
    setChordTargetCoordinate(null);
  };

  const handleSectionModalSubmit = () => {
    if (!sectionModalSelected) return;
    const tmpl = dynamicCatalogOptions.find(x => x.computedId === sectionModalSelected);
    if (!tmpl) return;

    if (sectionModalConfig.mode === "add") {
      if (editorActiveTab === "timeline") {
        if (pendingTimelineAnchorSectionId !== null) {
          setPendingTimelineSourceSectionId(null);
          setPendingTimelineSectionType(tmpl.computedDisplay);
        } else if (pendingTimelineInsertionIndex !== null) {
          handleAddTimelineSection(tmpl.computedDisplay, pendingTimelineInsertionIndex);
          setPendingTimelineInsertionIndex(null);
        } else {
          setPendingTimelineSectionType(tmpl.computedDisplay);
        }
        setSectionModalConfig({ isOpen: false, mode: "add" });
        return;
      }
      setHasUnsavedChanges(true);
      setFormSections([...formSections, { 
        id: `sec-add-${Date.now()}-${Math.random()}`, 
        type: tmpl.computedDisplay, 
        label: tmpl.computedDisplay, 
        content: "", 
        repetitions: 1 
      }]);
    } else if (sectionModalConfig.mode === "reassign" && sectionModalConfig.targetId) {
      setHasUnsavedChanges(true);
      setFormSections(formSections.map(item => 
        item.id === sectionModalConfig.targetId 
          ? { ...item, type: tmpl.computedDisplay, label: tmpl.computedDisplay } 
          : item
      ));
    }
    setPendingTimelineInsertionIndex(null);
    setPendingTimelineAnchorSectionId(null);
    setSectionModalConfig({ isOpen: false, mode: "add" });
  };

  const handleExistingSectionModalSubmit = () => {
    if (!existingSectionModalSelected) return;
    const selectedExisting = existingSectionOptions.find((item) => item.id === existingSectionModalSelected);
    if (!selectedExisting) return;

    if (pendingTimelineAnchorSectionId !== null) {
      setPendingTimelineSourceSectionId(selectedExisting.id);
      setPendingTimelineSectionType(selectedExisting.type);
    } else if (pendingTimelineInsertionIndex !== null) {
      handleDuplicateTimelineSection(selectedExisting.id, pendingTimelineInsertionIndex);
      setPendingTimelineInsertionIndex(null);
    } else {
      setPendingTimelineSourceSectionId(selectedExisting.id);
      setPendingTimelineSectionType(selectedExisting.type);
    }
    setIsExistingSectionModalOpen(false);
  };

  useEffect(() => {
    const fetchDictionary = async () => {
      if (!isOnline && offlineInitialSong) {
        const offlineMeta = offlineInitialSong as unknown as Record<string, unknown>;
        setSongCreatorId(offlineInitialSong.created_by || null);
        setFormTitle(offlineInitialSong.title || "");
        setFormArtist(offlineInitialSong.artist || "");
        setFormKey(offlineInitialSong.original_key || offlineInitialSong.key_signature || "G");
        setFormTempo(String(offlineInitialSong.tempo || 75));
        setFormYoutubeUrl(offlineInitialSong.youtube_url || "");
        setFormYoutubeSyncOffset(Number(offlineInitialSong.youtube_sync_offset_ms || 0));
        setFormIsYoutubeSyncValidated(Boolean(offlineMeta.is_youtube_sync_validated));
        setFormVisibilityScope(offlineMeta.visibility_scope === "global" ? "global" : "workspace");
        setFormThemes(
          String(offlineMeta.themes || "")
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
        );
        const offlineSections = (offlineInitialSong.song_sections || []).map((sec: OfflineSong["song_sections"][number], idx: number) => {
          const sectionName = sec.section_name || "Verse 1";
          return {
            id: sec.id || `sec-${idx}`,
            type: sectionName,
            label: sectionName,
            repetitions: 1,
            content: sec.content || "",
          };
        });

        setFormSections(offlineSections);
        setSectionTimings((offlineInitialSong.section_timings as SectionTimingMap) || {});
        setLoading(false);
        return;
      }

      try {
        const { data } = await supabase.from("songs").select("id, title, artist");
        if (data) {
          const uniqueArtists = Array.from(new Set(data.map(s => s.artist?.trim()).filter(Boolean)));
          setAvailableArtists(uniqueArtists as string[]);
          setAvailableSongs(data.map(s => ({ 
            id: s.id, 
            title: s.title?.trim() || "", 
            artist: s.artist?.trim() || "Unknown Artist" 
          })));
        }
      } catch (err) {        console.error("Failed to fetch dictionary", err);
      }
    };
    fetchDictionary();
  }, [supabase]);

  useEffect(() => {
    const hydrateArrangementWorkspace = async () => {
      if (!editingSongId) return;
      
      if (editingSongId === "new") {
        const routeSearchParams = new URLSearchParams(searchParamsString);
        const prefillTitle = routeSearchParams.get("title") || "";
        const prefillArtist = routeSearchParams.get("artist") || "";
        const prefillYoutubeUrl = routeSearchParams.get("youtube_url") || "";
        const prefillTempo = Number(routeSearchParams.get("tempo"));
        const prefillKey = normalizeMetadataKey(routeSearchParams.get("key") || "");
        const importedLyrics = window.sessionStorage.getItem("onpraise_song_import_lyrics") || "";
        const selectedGeniusSourceValue = window.sessionStorage.getItem("onpraise_song_import_genius_source");
        window.sessionStorage.removeItem("onpraise_song_import_lyrics");
        window.sessionStorage.removeItem("onpraise_song_import_genius_source");

        if (selectedGeniusSourceValue) {
          try {
            const candidate = JSON.parse(selectedGeniusSourceValue) as Partial<GeniusSongSource>;
            if (
              typeof candidate.title === "string" &&
              typeof candidate.artist === "string" &&
              typeof candidate.url === "string" &&
              parseAllowedGeniusSongUrl(candidate.url)
            ) {
              setSelectedGeniusSource({
                title: candidate.title,
                artist: candidate.artist,
                url: candidate.url,
                ...(typeof candidate.thumbnail === "string" ? { thumbnail: candidate.thumbnail } : {}),
              });
              setEditorActiveTab("content");
            }
          } catch (error) {
            console.error("Could not restore the selected Genius source.", error);
          }
        }

        if (prefillTitle) setFormTitle(prefillTitle);
        if (prefillArtist) setFormArtist(prefillArtist);
        if (prefillYoutubeUrl) setFormYoutubeUrl(prefillYoutubeUrl);
        if (Number.isInteger(prefillTempo) && prefillTempo >= 30 && prefillTempo <= 300) setFormTempo(String(prefillTempo));
        if (prefillKey) setFormKey(prefillKey);
        if (
          routeSearchParams.get("discover_metadata") === "1" &&
          !importDiscoveryStartedRef.current &&
          prefillTitle.trim() &&
          prefillArtist.trim()
        ) {
          importDiscoveryStartedRef.current = true;
          void runNewSongMetadataDiscovery(prefillTitle.trim(), prefillArtist.trim());
        }
        const prefillVisibility = routeSearchParams.get("visibility_scope");
        setFormVisibilityScope(prefillVisibility === "global" ? "global" : "workspace");
        if (importedLyrics.trim()) setFormSections(parseImportedLyrics(importedLyrics));
        if (importedLyrics.trim()) setEditorActiveTab("content");
        
        if (prefillTitle || prefillArtist || prefillYoutubeUrl || prefillTempo || prefillKey || importedLyrics.trim()) {
          setHasUnsavedChanges(true);
        }

        if (!importedLyrics.trim()) {
          setFormSections([{ id: "sec-1", type: "Verse 1", label: "Verse 1", content: "", repetitions: 1 }]);
        }
        setLoading(false);
        return;
      }
      try {
        setLoading(true);
        const { data: song, error: songFetchError } = await supabase
          .from("songs")
          .select("*")
          .eq("id", editingSongId)
          .single();

        if (songFetchError || !song) throw songFetchError;

        const { data: songWorkspaces, error: songWorkspacesError } = await supabase
          .from("song_workspace_access")
          .select("team_id")
          .eq("song_id", editingSongId);
        if (songWorkspacesError) throw songWorkspacesError;
        const assignedWorkspaceIds = Array.from(new Set((songWorkspaces || []).map((assignment) => assignment.team_id)));

        setFormTitle(song.title || "");
        setFormTempo(song.tempo || "");
        setFormKey(song.original_key || song.key_signature || "");
        setSongApprovalStatus(song.approval_status || null);
        setFormVisibilityScope(song.visibility_scope === "workspace" ? "workspace" : "global");
        setSelectedWorkspaceIds(assignedWorkspaceIds.length ? assignedWorkspaceIds : song.team_id ? [song.team_id] : []);
        setSongCreatorId(song.created_by || null);
        setFormArtist(song.artist || "");
        setFormYoutubeUrl(song.youtube_url || "");
        setFormYoutubeSyncOffset(song.youtube_sync_offset_ms || 0);
        setFormIsYoutubeSyncValidated(song.is_youtube_sync_validated || false);
        setFormThemes(song.themes ? song.themes.split(",").map((t: string) => t.trim()).filter(Boolean) : []);

        let dbTimings = song.section_timings || {};
        if (typeof dbTimings === 'string') {
          try { dbTimings = JSON.parse(dbTimings); } catch(e) { dbTimings = {}; }
        }
        setSectionTimings(dbTimings);
        let savedTimeline = dbTimings.__timeline || {};
        if (typeof savedTimeline === "string") {
          try { savedTimeline = JSON.parse(savedTimeline); } catch { savedTimeline = {}; }
        }
        const savedNumerator = Number(savedTimeline.meterNumerator);
        const savedDenominator = Number(savedTimeline.meterDenominator);
        setTimelineMeterNumerator([2, 3, 4, 5, 6, 7, 9, 12].includes(savedNumerator) ? savedNumerator : 4);
        setTimelineMeterDenominator([2, 4, 8, 16].includes(savedDenominator) ? savedDenominator : 4);
        setTimelineSnap(
          savedTimeline.snap === "sixteenth" || savedTimeline.snap === "thirtysecond"
            ? savedTimeline.snap
            : "eighth"
        );
        const savedTimelineDurations = Array.isArray(savedTimeline.durationBeats)
          ? savedTimeline.durationBeats.map((duration: unknown) => Number(duration))
          : [];
        const savedTimelineGaps = Array.isArray(savedTimeline.gapBeforeBeats)
          ? savedTimeline.gapBeforeBeats.map((gap: unknown) => Number(gap))
          : [];
        const savedCallouts: TimelineCallout[] = Array.isArray(savedTimeline.callouts)
          ? savedTimeline.callouts
              .filter((c: unknown): c is Record<string, unknown> => Boolean(c) && typeof c === "object")
              .map((c: Record<string, unknown>, idx: number) => {
                const cueId = typeof c.cueId === "string" ? c.cueId : "D_All In";
                const item = getCalloutCatalogItem(cueId);
                return {
                  id: typeof c.id === "string" ? c.id : `callout-${idx}-${Math.random().toString(36).slice(2, 7)}`,
                  cueId: item.id,
                  label: typeof c.label === "string" ? c.label : item.label,
                  startBeat: Number.isFinite(Number(c.startBeat)) ? Number(c.startBeat) : 0,
                };
              })
          : [];
        setTimelineCallouts(savedCallouts);

        const sectionsRaw = await getSongChordChart(editingSongId);
        if (sectionsRaw && sectionsRaw.length > 0) {
          const loadedBlocks: SongSectionBlock[] = [];
          const loadedDurations: Record<string, number> = {};
          sectionsRaw.forEach((s: any, idx: number) => {
            const legacyGap = savedTimelineGaps[idx];
            const isPersistedSpacer = String(s.section_name || "").toLowerCase().startsWith("spacer");
            if (!isPersistedSpacer && Number.isFinite(legacyGap) && legacyGap > 0) {
              const spacerId = `spacer-${s.id || idx}-${Math.random()}`;
              loadedBlocks.push({ id: spacerId, type: "Spacer", label: "Spacer", content: "", repetitions: 1 });
              loadedDurations[spacerId] = legacyGap;
            }
            const sectionId = s.id || `sec-${idx}-${Math.random()}`;
            loadedBlocks.push({
              id: sectionId,
              type: s.section_name || "Verse 1",
              label: s.section_name || "Verse 1",
              content: s.content || "",
              repetitions: 1,
            });
            const savedDuration = savedTimelineDurations[idx];
            if (Number.isFinite(savedDuration) && savedDuration > 0) loadedDurations[sectionId] = savedDuration;
          });
          setFormSections(loadedBlocks);
          setTimelineDurationOverrides(loadedDurations);
          setTimelineGapOverrides({});

          const hydratedOverrides: Record<string, any> = {};
          loadedBlocks.forEach((sec) => {
            const savedMetricsNode = dbTimings?.[sec.type];
            if (savedMetricsNode?.line_timings) {
              hydratedOverrides[sec.type] = savedMetricsNode.line_timings;
            }
          });
          setLineOverrides(hydratedOverrides);
        } else {
          setFormSections([{ id: "sec-1", type: "Verse 1", label: "Verse 1", content: "", repetitions: 1 }]);
          setTimelineDurationOverrides({});
          setTimelineGapOverrides({});
        }
      } catch (err) {
        console.error("Tracking hydration synced drop failure:", err);
      } finally {
        setLoading(false);
        setHasUnsavedChanges(false);
      }
    };
    hydrateArrangementWorkspace();
  }, [editingSongId, searchParamsString]);

  useEffect(() => {
    const handleModalHardwareEscapeKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (isImportDiscoveryModalOpen) {
        setIsImportDiscoveryModalOpen(false);
        return;
      }
      handleAttemptDismissal();
    };
    window.addEventListener("keydown", handleModalHardwareEscapeKey);
    return () => window.removeEventListener("keydown", handleModalHardwareEscapeKey);
  }, [hasUnsavedChanges, isImportDiscoveryModalOpen]);

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = ''; 
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (!hasUnsavedChanges) return;

    const handleNextJsLinkClick = (e: MouseEvent) => {
      const target = (e.target as HTMLElement).closest('a');
      
      if (target && target.href && target.target !== '_blank') {
        const targetUrl = new URL(target.href);
        if (targetUrl.origin === window.location.origin && targetUrl.pathname !== window.location.pathname) {
          e.preventDefault(); 
          e.stopPropagation(); 
          
          setPendingNavigationUrl(targetUrl.pathname + targetUrl.search);
          setIsConfirmExitModalOpen(true);
        }
      }
    };

    const handlePopState = () => {
      if (hasUnsavedChanges) {
        window.history.pushState(null, '', window.location.href);
        setPendingNavigationUrl(null); 
        setIsConfirmExitModalOpen(true);
      }
    };

    document.addEventListener('click', handleNextJsLinkClick, { capture: true });
    window.addEventListener('popstate', handlePopState);

    window.history.pushState(null, '', window.location.href);

    return () => {
      document.removeEventListener('click', handleNextJsLinkClick, { capture: true });
      window.removeEventListener('popstate', handlePopState);
    };
  }, [hasUnsavedChanges]);

  const getSectionEffectiveKey = useCallback((sectionType?: string | null): string => {
    const baseKey = formKey || "G";
    if (!sectionType) return baseKey;
    const offset = clampSectionTranspose(sectionTimings[sectionType]?.transpose ?? 0);
    return transposeKeySignature(baseKey, offset);
  }, [formKey, sectionTimings]);

  useEffect(() => {
    const handleNashvilleNumberKeyInjections = (e: KeyboardEvent) => {
      if (chordMode !== "Keyboard" || !chordTargetCoordinate || document.activeElement?.tagName === "INPUT" || document.activeElement?.tagName === "TEXTAREA") return;
      
      if (["1", "2", "3", "4", "5", "6", "7"].includes(e.key)) {
        e.preventDefault();
        const sectionDeck = getDiatonicDeckForKey(getSectionEffectiveKey(chordTargetCoordinate.sectionType));
        const targetedScaleChord = sectionDeck[parseInt(e.key, 10) - 1];
        if (targetedScaleChord) {
          const formattedFullChordStr = `${targetedScaleChord.root}${targetedScaleChord.suffix}`;
          const { sectionType, lineIdx, wordIdx = 0 } = chordTargetCoordinate;
          setHasUnsavedChanges(true);
          setFormSections(prev => prev.map(sec => {
            if (sec.type !== sectionType) return sec;
            const lines = sec.content.split("\n");
            let currentLine = lines[lineIdx] || "";
            const matchCount = (currentLine.match(/(?:\[[^\]]+\]|\{\s*[^\}]+\s*\}|\S)+/g) || []).length;

            if (wordIdx === -1) {
                currentLine = `[${formattedFullChordStr}] ${currentLine}`.trim();
            } else if (wordIdx === -2) {
                currentLine = `[${formattedFullChordStr}]`;
            } else if (wordIdx >= matchCount) {
                currentLine = `${currentLine} [${formattedFullChordStr}]`.trim();
            } else {
                let realWordCounter = 0;
                currentLine = currentLine.replace(/(?:\[[^\]]+\]|\{\s*[^\}]+\s*\}|\S)+/g, (match) => {
                  if (realWordCounter === wordIdx) { 
                    realWordCounter++; 
                    return `[${formattedFullChordStr}]${match.replace(/\[[^\]]+\]/g, "").replace(/\{[^\}]+\}/g, "")}`; 
                  }
                  realWordCounter++; return match;
                });
            }
            lines[lineIdx] = currentLine;
            return { ...sec, content: lines.join("\n") };
          }));
          setChordTargetCoordinate(null);
        }
      } else if (e.key === "Backspace") {
        e.preventDefault();
        const { sectionType, lineIdx, wordIdx = 0 } = chordTargetCoordinate;
        setHasUnsavedChanges(true);
        setFormSections(prev => prev.map(sec => {
          if (sec.type !== sectionType) return sec;
          const lines = sec.content.split("\n");
          let currentLine = lines[lineIdx] || "";
          const matchCount = (currentLine.match(/(?:\[[^\]]+\]|\{\s*[^\}]+\s*\}|\S)+/g) || []).length;

          if (wordIdx !== -1 && wordIdx !== -2 && wordIdx < matchCount) {
              let realWordCounter = 0;
              currentLine = currentLine.replace(/(?:\[[^\]]+\]|\{\s*[^\}]+\s*\}|\S)+/g, (match) => {
                if (realWordCounter === wordIdx) { realWordCounter++; return match.replace(/\[[^\]]+\]/g, ""); }
                realWordCounter++; return match;
              });
          }
          lines[lineIdx] = currentLine;
          return { ...sec, content: lines.join("\n") };
        }));
        setChordTargetCoordinate(null);
      }
    };
    window.addEventListener("keydown", handleNashvilleNumberKeyInjections);
    return () => window.removeEventListener("keydown", handleNashvilleNumberKeyInjections);
  }, [chordMode, chordTargetCoordinate, getSectionEffectiveKey]);

  const seekActiveAudio = useCallback(
    (seconds: number) => {
      const clamped = Math.max(0, seconds);
      setYtCurrentTime(clamped);
      resetMetronomeAnchorForSeek(clamped);
      if (audioSourceRef.current === "local" && hasLocalStems) {
        try {
          getMultitrackEngine().seek(clamped);
        } catch {}
        return;
      }
      if (ytPlayerRef.current && isYtPlayerReadyRef.current && typeof ytPlayerRef.current.seekTo === "function") {
        ytPlayerRef.current.seekTo(clamped, true);
        if (!ytPlaying && typeof ytPlayerRef.current.pauseVideo === "function") {
          ytPlayerRef.current.pauseVideo();
        }
      }
    },
    [getMultitrackEngine, hasLocalStems, resetMetronomeAnchorForSeek, ytPlaying],
  );

  const switchAudioSource = useCallback(
    (nextSource: "local" | "youtube") => {
      if (nextSource === audioSourceRef.current) return;
      const resumeTime = ytCurrentTime;
      ytAudioAnchorRef.current = null;
      nextClickIndexRef.current = null;
      cancelFutureAudio();
      try {
        getMultitrackEngine().pause();
      } catch {}
      if (ytPlayerRef.current && typeof ytPlayerRef.current.pauseVideo === "function") {
        try {
          ytPlayerRef.current.pauseVideo();
        } catch {}
      }
      setYtPlaying(false);
      setAudioSource(nextSource);
      if (nextSource === "local" && hasLocalStems) {
        try {
          const engine = getMultitrackEngine();
          setYtDuration(engine.durationSeconds);
          engine.seek(Math.min(resumeTime, engine.durationSeconds || resumeTime));
        } catch {}
      } else if (nextSource === "youtube" && ytPlayerRef.current && isYtPlayerReadyRef.current) {
        try {
          const dur = ytPlayerRef.current.getDuration?.() || 0;
          if (dur > 0) setYtDuration(dur);
          ytPlayerRef.current.seekTo?.(resumeTime, true);
          ytPlayerRef.current.pauseVideo?.();
        } catch {}
      }
    },
    [cancelFutureAudio, getMultitrackEngine, hasLocalStems, ytCurrentTime],
  );

  // ✅ Bulletproof Play/Pause toggle supporting both Local Stems and YouTube Backing
  const handleTogglePlayback = () => {
    initAudioContext();
    if (audioSourceRef.current === "local") {
      // Never allow YouTube to play alongside or out-of-sync with local stems
      try { ytPlayerRef.current?.pauseVideo?.(); } catch {}
      if (!hasLocalStems) return;
      const startStemPlayback = async () => {
        try {
          const engine = getMultitrackEngine();
          if (ytPlaying || engine.isPlaying) {
            ytAudioAnchorRef.current = null;
            nextClickIndexRef.current = null;
            cancelFutureAudio();
            engine.pause();
            setYtPlaying(false);
          } else {
            const ctx = getAudioContext();
            if (ctx && ctx.state !== "running") {
              await ctx.resume();
            }
            const startPos = engine.currentTimeSeconds >= Math.max(0, engine.durationSeconds - 0.1) ? 0 : ytCurrentTime;
            engine.play(startPos);
            setYtDuration(engine.durationSeconds);
            if (ctx) {
              ytAudioAnchorRef.current = {
                audioTime: ctx.currentTime,
                youtubeTime: startPos,
                lastObservedYtTime: startPos,
              };
            }
            nextClickIndexRef.current = null;
            setYtPlaying(true);
          }
        } catch (err) {
          console.error("Stem playback error:", err);
        }
      };
      void startStemPlayback();
      return;
    }

    // Ensure local stems are paused when YouTube is the active source
    try { getMultitrackEngine().pause(); } catch {}
    if (!ytPlayerRef.current || !isYtPlayerReadyRef.current) return;
    
    const playerState = typeof ytPlayerRef.current.getPlayerState === "function" 
      ? ytPlayerRef.current.getPlayerState() 
      : -1;
    
    if (ytPlaying || playerState === 1 || playerState === 3) {
      ytAudioAnchorRef.current = null;
      nextClickIndexRef.current = null;
      cancelFutureAudio();
      if (typeof ytPlayerRef.current.pauseVideo === "function") {
        ytPlayerRef.current.pauseVideo();
      }
      setYtPlaying(false);
    } else {
      if (typeof ytPlayerRef.current.playVideo === "function") {
        ytPlayerRef.current.playVideo();
      }
    }
  };

  // ✅ Media playback & seek keyboard shortcuts
  useEffect(() => {
    const handleMediaShortcuts = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }

      if (
        isConfirmExitModalOpen ||
        isImportModalOpen ||
        isKeyPopupOpen ||
        isTapBpmModalOpen ||
        isSongMetadataModalOpen ||
        isImportDiscoveryModalOpen ||
        isTimelineChaptersOpen ||
        sectionModalConfig.isOpen ||
        isExistingSectionModalOpen ||
        sectionAdjustmentsConfig.isOpen ||
        chordPickerConfig.isOpen ||
        pendingTimelineSectionType !== null
      ) {
        return;
      }

      if (e.key.toLowerCase() === "u" || e.key.toLowerCase() === "o") {
        if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
        e.preventDefault();
        seekTimelineLineRef.current(e.key.toLowerCase() === "u" ? "previous" : "next");
        return;
      }

      if (!ytPlayerRef.current && !(audioSourceRef.current === "local" && hasLocalStems)) return;

      // Spacebar: Play / Pause
      if (e.code === "Space" || e.key === " ") {
        e.preventDefault();
        handleTogglePlayback();
        return;
      }

      // Left Arrow: Seek -5s
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        seekActiveAudio(Math.max(0, ytCurrentTime - 5));
        return;
      }

      // Right Arrow: Seek +5s
      if (e.key === "ArrowRight") {
        e.preventDefault();
        seekActiveAudio(Math.min(ytDuration || 9999, ytCurrentTime + 5));
        return;
      }

      // J: Seek -10s
      if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        seekActiveAudio(Math.max(0, ytCurrentTime - 10));
        return;
      }

      // L: Seek +10s
      if (e.key === "l" || e.key === "L") {
        e.preventDefault();
        seekActiveAudio(Math.min(ytDuration || 9999, ytCurrentTime + 10));
        return;
      }
    };

    window.addEventListener("keydown", handleMediaShortcuts);
    return () => window.removeEventListener("keydown", handleMediaShortcuts);
  }, [
    ytPlaying,
    ytCurrentTime,
    ytDuration,
    initAudioContext,
    isConfirmExitModalOpen,
    isImportModalOpen,
    isKeyPopupOpen,
    isTapBpmModalOpen,
    isSongMetadataModalOpen,
    isImportDiscoveryModalOpen,
    isTimelineChaptersOpen,
    sectionModalConfig.isOpen,
    sectionAdjustmentsConfig.isOpen,
    chordPickerConfig.isOpen,
    isExistingSectionModalOpen,
    pendingTimelineSectionType,
  ]);

  useEffect(() => {
    if (!youtubeVideoId) {
      if (ytPlayerRef.current && typeof ytPlayerRef.current.destroy === 'function') {
        try { ytPlayerRef.current.destroy(); } catch(e) {}
        ytPlayerRef.current = null;
        isYtPlayerReadyRef.current = false;
      }
      return;
    }

    const initPlayer = () => {
      if (!(window as any).YT || !(window as any).YT.Player) {
        setTimeout(initPlayer, 200); return;
      }

      const container = document.getElementById('onpraise-persistent-yt');
      if (!container) {
          setTimeout(initPlayer, 200); return;
      }
      
      ytPlayerRef.current = new (window as any).YT.Player('onpraise-persistent-yt', {
        height: '360', 
        width: '640', 
        videoId: youtubeVideoId,
        playerVars: { 
            'playsinline': 1, 
            'controls': 0, 
            'disablekb': 1,
            'origin': getPublicEmbedOrigin()
        }, 
        events: {
          'onReady': (event: any) => {
            isYtPlayerReadyRef.current = true; 
            try {
              setYtDuration(event.target.getDuration() || 0);
              event.target.setVolume(midiBackingVolumeRef.current);
            } catch(e){}
          },
          'onStateChange': (event: any) => {
            // Only set playing to true when video is actually decoding frames (state 1)
            if (event.data === 1 && audioSourceRef.current === "local" && hasLocalStemsRef.current) {
              // Stems are the selected source; never let the YouTube audio play alongside them.
              try { event.target.pauseVideo(); } catch {}
              return;
            }
            if (event.data === 1) { 
              setYtPlaying(true);
              try {
                setYtDuration(event.target.getDuration() || 0);
                initAudioContext();
                const ctx = getAudioContext();
                const ytTime = typeof event.target.getCurrentTime === "function"
                  ? event.target.getCurrentTime()
                  : 0;
                if (ctx && Number.isFinite(ytTime)) {
                  ytAudioAnchorRef.current = {
                    audioTime: ctx.currentTime,
                    youtubeTime: ytTime,
                    lastObservedYtTime: ytTime === 0 ? -1 : ytTime,
                  };
                  cancelFutureAudio();
                  nextClickIndexRef.current = null;
                }
              } catch(e){}
            } else if (event.data === 2 || event.data === 0 || event.data === 3) { 
              ytAudioAnchorRef.current = null;
              nextClickIndexRef.current = null;
              cancelFutureAudio();
              if (event.data === 2 || event.data === 0) {
                setYtPlaying(false);
              }
            }
          },
          'onError': (error: any) => console.error("YT Error:", error.data)
        }
      });
    };

    if (!(window as any).YT) {
      const tag = document.createElement('script'); tag.src = "https://www.youtube.com/iframe_api";
      const firstScriptTag = document.getElementsByTagName('script')[0];
      firstScriptTag?.parentNode?.insertBefore(tag, firstScriptTag);
    }
    initPlayer();
    
    return () => {
      if (ytPlayerRef.current && typeof ytPlayerRef.current.destroy === 'function') {
        try { ytPlayerRef.current.destroy(); } catch(e) {}
        ytPlayerRef.current = null;
        isYtPlayerReadyRef.current = false;
      }
    };
  }, [youtubeVideoId]);

  useEffect(() => {
    const isEditingFocused = 
      chordMode !== "Off" || 
      chordPickerConfig.isOpen || 
      sectionAdjustmentsConfig.isOpen || 
      sectionModalConfig.isOpen ||
      isExistingSectionModalOpen ||
      pendingTimelineSectionType !== null ||
      isSongMetadataModalOpen ||
      isImportDiscoveryModalOpen;
    
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("onpraise-ui-focus", { detail: isEditingFocused }));
    }
    
    return () => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("onpraise-ui-focus", { detail: false }));
      }
    };
  }, [chordMode, chordPickerConfig.isOpen, isExistingSectionModalOpen, isImportDiscoveryModalOpen, isSongMetadataModalOpen, pendingTimelineSectionType, sectionAdjustmentsConfig.isOpen, sectionModalConfig.isOpen]);


  const handleCaptureSyncPoint = () => {
    if (isYtPlayerReadyRef.current && ytPlayerRef.current && typeof ytPlayerRef.current.getCurrentTime === 'function') {
      const currentTimeSecs = ytPlayerRef.current.getCurrentTime();
      const offsetMs = Math.round(currentTimeSecs * 1000);
      setFormYoutubeSyncOffset(offsetMs);
      setHasUnsavedChanges(true);
      return offsetMs;
    }
    return null;
  };

  const handlePlayFromSyncPoint = (overrideOffsetMs?: number) => {
    initAudioContext();
    const targetOffsetMs = typeof overrideOffsetMs === "number" ? overrideOffsetMs : formYoutubeSyncOffset;
    if (audioSourceRef.current === "local") {
      try { ytPlayerRef.current?.pauseVideo?.(); } catch {}
      if (!hasLocalStems) return;
      try {
        const engine = getMultitrackEngine();
        const startPos = getYoutubeTimeForTimeline(0, 0, parseInt(formTempo, 10) || 75, targetOffsetMs);
        engine.stop();
        engine.play(Math.max(0, startPos));
        setYtDuration(engine.durationSeconds);
        const ctx = getAudioContext();
        if (ctx) ytAudioAnchorRef.current = { audioTime: ctx.currentTime, youtubeTime: startPos, lastObservedYtTime: startPos };
        nextClickIndexRef.current = null;
        setYtPlaying(true);
      } catch (err) {
        console.error("Stem playback error:", err);
      }
      return;
    }
    try { getMultitrackEngine().pause(); } catch {}
    if (ytPlayerRef.current && isYtPlayerReadyRef.current && typeof ytPlayerRef.current.seekTo === "function") {
      ytPlayerRef.current.seekTo(
        getYoutubeTimeForTimeline(0, 0, parseInt(formTempo, 10) || 75, targetOffsetMs),
        true
      );
      ytPlayerRef.current.playVideo();
    }
  };

  const handleOpenKeySelectionPopup = () => {
    const cleanKeyBase = formKey.endsWith("m") ? formKey.slice(0, -1) : formKey;
    let baseLetter = cleanKeyBase.charAt(0);
    let accidentalSign: "" | "#" | "b" = "";
    if (cleanKeyBase.includes("#")) accidentalSign = "#";
    else if (cleanKeyBase.includes("b")) accidentalSign = "b";
    setModalKeyRoot(baseLetter);
    setModalKeyAccidental(accidentalSign);
    setIsKeyPopupOpen(true);
  };

  const handleSelectNewKeySignature = (newKey: string) => {
    if (newKey === formKey) return;
    
    // ✅ SURGICAL FIX: Only transpose the text content if the toggle is checked!
    if (transposeChordsInText && formKey) {
      const oldIdx = CHROMATIC_SCALE.indexOf(normalizeKeyNote(formKey.endsWith("m") ? formKey.slice(0, -1) : formKey));
      const newIdx = CHROMATIC_SCALE.indexOf(normalizeKeyNote(newKey.endsWith("m") ? newKey.slice(0, -1) : newKey));
      if (oldIdx !== -1 && newIdx !== -1) {
        const semitoneDelta = (newIdx - oldIdx + 12) % 12;
        if (semitoneDelta !== 0) {
          setHasUnsavedChanges(true);
          setFormSections(prev => prev.map(sec => ({ 
            ...sec, 
            content: sec.content.replace(/\[([^\]]+)\]/g, (m, inner) => `[${transposeBracketContent(inner, semitoneDelta)}]`) 
          })));
        }
      }
    }
    
    setFormKey(newKey); 
    setIsKeyPopupOpen(false);
  };

  const handleSaveModalKeySelection = (e: React.FormEvent) => {
    e.preventDefault();
    const isMinorSong = formKey.endsWith("m");
    const nextKeyComputedName = `${modalKeyRoot}${modalKeyAccidental}${isMinorSong ? "m" : ""}`;
    handleSelectNewKeySignature(nextKeyComputedName);
  };

  const handleSectionTransposeChange = (sectionType: string, rawNextTranspose: number) => {
    const nextTranspose = clampSectionTranspose(rawNextTranspose);
    const prevTranspose = clampSectionTranspose(sectionTimings[sectionType]?.transpose ?? 0);
    const semitoneDelta = nextTranspose - prevTranspose;
    if (semitoneDelta === 0) return;

    setHasUnsavedChanges(true);
    setSectionTimings((prev) => {
      const current = prev[sectionType] || getCentralizedMetricsTuple(sectionType);
      return {
        ...prev,
        [sectionType]: {
          ...current,
          transpose: nextTranspose,
        },
      };
    });

    setFormSections((prev) =>
      prev.map((sec) => {
        if (sec.type !== sectionType || !/\[[^\]]+\]/.test(sec.content)) return sec;
        return {
          ...sec,
          content: sec.content.replace(/\[([^\]]+)\]/g, (_m, inner) => `[${transposeBracketContent(inner, semitoneDelta)}]`),
        };
      })
    );
  };

  const getCentralizedMetricsTuple = (sectionType: string) => {
    const savedMetrics = sectionTimings[sectionType];
    const sectionLineCount = formSections.find((section) => section.type === sectionType)?.content
      .split("\n")
      .filter((line) => line.replace(/\[[^\]]+\]/g, "").replace(/\{[^\}]+\}/g, "").trim().length > 0)
      .length ?? 0;
    return {
      measures: savedMetrics?.measures ?? (sectionLineCount || 4),
      beats: savedMetrics?.beats ?? 0,
      repeats: savedMetrics?.repeats ?? 0,
      head_m: savedMetrics?.head_m ?? 0,
      tail_m: savedMetrics?.tail_m ?? 0
    };
  };

  const handleUpdateCentralizedMetrics = (sectionType: string, field: "measures" | "beats" | "repeats" | "head_m" | "tail_m", value: number) => {
    setHasUnsavedChanges(true);
    setSectionTimings(prev => {
      const currentTuple = prev[sectionType] || { measures: 4, beats: 0, repeats: 0, head_m: 0, tail_m: 0 };
      return { ...prev, [sectionType]: { ...currentTuple, [field]: value } };
    });
    const sectionIds = new Set(formSections.filter((section) => section.type === sectionType).map((section) => section.id));
    setTimelineDurationOverrides((previous) => Object.fromEntries(
      Object.entries(previous).filter(([sectionId]) => !sectionIds.has(sectionId)),
    ));
  };

  const isLaterDuplicateOccurrence = (sectionId: string, sectionType: string) => {
    const firstOccurrence = formSections.find((section) => section.type === sectionType);
    return Boolean(firstOccurrence && firstOccurrence.id !== sectionId);
  };

  const createSeparateSectionOccurrence = (sectionId: string, sectionType: string) => {
    const section = formSections.find((item) => item.id === sectionId);
    if (!section) return null;
    const baseType = sectionType.replace(/\s+\d+$/, "");
    const maxSuffix = formSections.reduce((max, item) => {
      if (item.type === baseType) return Math.max(max, 1);
      const match = item.type.match(new RegExp(`^${baseType.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+(\\d+)$`));
      return match ? Math.max(max, Number(match[1])) : max;
    }, 1);
    const nextType = `${baseType} ${maxSuffix + 1}`;
    setFormSections((previous) => previous.map((item) =>
      item.id === sectionId ? { ...item, type: nextType, label: nextType } : item,
    ));
    setSectionTimings((previous) => ({
      ...previous,
      [nextType]: { ...(previous[sectionType] ?? { measures: 4, beats: 0, repeats: 0, head_m: 0, tail_m: 0 }) },
    }));
    setLineOverrides((previous) => previous
      ? { ...previous, [nextType]: { ...(previous[sectionType] ?? {}) } }
      : previous);
    setHasUnsavedChanges(true);
    return nextType;
  };

  const handleContentTimingChange = (
    sectionId: string,
    sectionType: string,
    field: Exclude<keyof SectionTimingMap[string], "transpose">,
    value: number,
  ) => {

    if (isLaterDuplicateOccurrence(sectionId, sectionType)) {
      setDuplicateDurationPrompt({ sectionId, sectionType, timingChange: { field, value } });
      return;
    }
    handleUpdateCentralizedMetrics(sectionType, field, value);
    setLineOverrides((previous) => {
      if (!previous) return {};
      const next = { ...previous };
      delete next[sectionType];
      return next;
    });
  };

  const handleContentLineTimingChange = (
    sectionId: string,
    sectionType: string,
    sourceLineIndex: number,
    field: "measures" | "beats",
    value: number,
  ) => {
    if (isLaterDuplicateOccurrence(sectionId, sectionType)) {
      setDuplicateDurationPrompt({
        sectionId,
        sectionType,
        lineChange: { sourceLineIndex, field, value },
      });
      return;
    }
    const section = formSections.find((item) => item.id === sectionId);
    if (!section) return;
    const lyricLines = section.content
      .split("\n")
      .map((rawText, lineIndex) => ({ rawText, lineIndex }))
      .filter(({ rawText }) => rawText.replace(/\[[^\]]+\]/g, "").replace(/\{[^\}]+\}/g, "").trim().length > 0);
    const metrics = getCentralizedMetricsTuple(sectionType);
    const lineCount = Math.max(1, lyricLines.length);
    const spreadMeasures = Math.floor(metrics.measures / lineCount);
    const remainderMeasures = metrics.measures % lineCount;
    const spreadBeats = Math.floor(metrics.beats / lineCount);
    const remainderBeats = metrics.beats % lineCount;
    setLineOverrides((previous) => {
      const sectionOverrides = { ...(previous?.[sectionType] ?? {}) };
      lyricLines.forEach((line, ordinal) => {
        if (sectionOverrides[line.lineIndex] === undefined) {
          sectionOverrides[line.lineIndex] = {
            measures: spreadMeasures + (ordinal < remainderMeasures ? 1 : 0),
            beats: spreadBeats + (ordinal < remainderBeats ? 1 : 0),
          };
        }
      });
      sectionOverrides[sourceLineIndex] = {
        ...sectionOverrides[sourceLineIndex],
        [field]: value,
      };
      return { ...(previous ?? {}), [sectionType]: sectionOverrides };
    });
    setHasUnsavedChanges(true);
  };

  const getDefaultTimelineDuration = (sectionType: string) => {
    if (sectionType.startsWith("Spacer")) return 1;
    const metrics = getCentralizedMetricsTuple(sectionType);
    const quarterBeatsPerMeasure = timelineMeterNumerator * (4 / timelineMeterDenominator);
    const measures = Math.max(0, Number(metrics.measures ?? 4));
    const beats = Math.max(0, Number(metrics.beats ?? 0));
    const repeats = Math.max(0, Number(metrics.repeats ?? 0));
    const paddingMeasures = Math.max(0, Number(metrics.head_m ?? 0)) + Math.max(0, Number(metrics.tail_m ?? 0));
    const coreDuration = measures * quarterBeatsPerMeasure + beats;
    return Math.max(0.125, coreDuration * (repeats + 1) + paddingMeasures * quarterBeatsPerMeasure);
  };

  const recordTimelineUndo = () => {
    const snapshot: TimelineUndoSnapshot = {
      sections: formSections.map((section) => ({ ...section })),
      callouts: timelineCallouts.map((callout) => ({ ...callout })),
      sectionTimings: { ...sectionTimings },
      durations: { ...timelineDurationOverrides },
      gaps: { ...timelineGapOverrides },
      meterNumerator: timelineMeterNumerator,
      meterDenominator: timelineMeterDenominator,
      snap: timelineSnap,
      downbeatOffsetMs: formYoutubeSyncOffset,
      lineOverrides: lineOverrides ? JSON.parse(JSON.stringify(lineOverrides)) : null,
    };
    timelineUndoStackRef.current = [...timelineUndoStackRef.current.slice(-49), snapshot];
    setTimelineUndoCount(timelineUndoStackRef.current.length);
  };

  const handleTimelineUndo = () => {
    const previous = timelineUndoStackRef.current[timelineUndoStackRef.current.length - 1];
    if (!previous) return;
    timelineUndoStackRef.current = timelineUndoStackRef.current.slice(0, -1);
    setTimelineUndoCount(timelineUndoStackRef.current.length);
    setFormSections(previous.sections);
    if (previous.callouts) setTimelineCallouts(previous.callouts);
    setSectionTimings(previous.sectionTimings);
    setTimelineDurationOverrides(previous.durations);
    setTimelineGapOverrides(previous.gaps);
    setTimelineMeterNumerator(previous.meterNumerator);
    setTimelineMeterDenominator(previous.meterDenominator);
    setTimelineSnap(previous.snap);
    prevOffsetVal.current = previous.downbeatOffsetMs;
    setFormYoutubeSyncOffset(previous.downbeatOffsetMs);
    if (previous.lineOverrides !== undefined) {
      setLineOverrides(previous.lineOverrides);
    }
    setHasUnsavedChanges(true);
  };

  const applyTimelineLineDurations = (sectionId: string, sectionType: string, lineDurations: number[]) => {
    const newOverrides: Record<number, { measures: number; beats: number }> = {};
    const section = formSections.find((item) => item.id === sectionId);
    const lyricLines = section ? getTimelineLyrics(section) : [];
    lineDurations.forEach((duration, lineIndex) => {
      const sourceLineIndex = lyricLines[lineIndex]?.lineIndex;
      if (sourceLineIndex === undefined) return;
      newOverrides[sourceLineIndex] = {
        measures: Math.floor(duration / 4),
        beats: duration % 4,
      };
    });
    setLineOverrides((prev) => ({
      ...(prev || {}),
      [sectionType]: newOverrides,
    }));
    const totalBeats = lineDurations.reduce((total, duration) => total + duration, 0);
    setSectionTimings((previous) => ({
      ...previous,
      [sectionType]: {
        ...(previous[sectionType] ?? { measures: 0, beats: 0, repeats: 0, head_m: 0, tail_m: 0 }),
        measures: Math.floor(totalBeats / 4),
        beats: totalBeats % 4,
      },
    }));
    setTimelineDurationOverrides((previous) => Object.fromEntries(
      Object.entries(previous).filter(([id]) =>
        id !== sectionId && formSections.find((item) => item.id === id)?.type !== sectionType,
      ),
    ));
    setHasUnsavedChanges(true);
  };

  const handleTimelineUpdateLineDurations = (sectionId: string, sectionType: string, lineDurations: number[]) => {
    if (isLaterDuplicateOccurrence(sectionId, sectionType)) {
      setDuplicateDurationPrompt({ sectionId, sectionType, lineDurations });
      return;
    }
    recordTimelineUndo();
    applyTimelineLineDurations(sectionId, sectionType, lineDurations);
  };

  const handleAddTimelineSection = (sectionType: string, insertionIndex: number) => {
    recordTimelineUndo();
    const existingSection = formSections.find((section) => section.type === sectionType);
    const newSection: SongSectionBlock = existingSection
      ? { ...existingSection, id: `sec-${Date.now()}-${Math.random()}` }
      : { id: `sec-${Date.now()}-${Math.random()}`, type: sectionType, label: sectionType, content: "", repetitions: 1 };
    setFormSections((previous) => {
      const next = [...previous];
      next.splice(Math.max(0, Math.min(insertionIndex, next.length)), 0, newSection);
      return next;
    });
    setHasUnsavedChanges(true);
  };

  const handleDuplicateTimelineSection = (sectionId: string, insertionIndex: number) => {
    const sourceSection = formSections.find((section) => section.id === sectionId);
    if (!sourceSection) return;
    recordTimelineUndo();
    const duplicate: SongSectionBlock = {
      ...sourceSection,
      id: `sec-${crypto.randomUUID()}`,
    };
    setFormSections((previous) => {
      const next = [...previous];
      next.splice(Math.max(0, Math.min(insertionIndex, next.length)), 0, duplicate);
      return next;
    });
    const sourceDuration = timelineDurationOverrides[sourceSection.id];
    if (sourceDuration !== undefined) {
      setTimelineDurationOverrides((previous) => ({ ...previous, [duplicate.id]: sourceDuration }));
    }
    setHasUnsavedChanges(true);
  };

  const handleTimelineReorder = (sectionId: string, insertionIndex: number, gapBeforeBeats: number, consumedSpacerId?: string) => {
    const currentIndex = formSections.findIndex((section) => section.id === sectionId);
    if (currentIndex < 0) return;
    if (currentIndex === insertionIndex && gapBeforeBeats <= 0 && !consumedSpacerId) return;
    recordTimelineUndo();
    const spacerId = gapBeforeBeats > 0 ? `spacer-${Date.now()}-${Math.random()}` : null;
    const spacerSection: SongSectionBlock | null = spacerId
      ? { id: spacerId, type: "Spacer", label: "Spacer", content: "", repetitions: 1 }
      : null;
    setFormSections((previous) => {
      const currentIndex = previous.findIndex((section) => section.id === sectionId);
      if (currentIndex < 0) return previous;
      const next = [...previous];
      const [section] = next.splice(currentIndex, 1);
      if (consumedSpacerId) {
        const spacerIndex = next.findIndex((item) => item.id === consumedSpacerId);
        if (spacerIndex >= 0) next.splice(spacerIndex, 1);
      }
      const targetIndex = Math.max(0, Math.min(insertionIndex, next.length));
      if (spacerSection) next.splice(targetIndex, 0, spacerSection, section);
      else next.splice(targetIndex, 0, section);
      return next;
    });
    setTimelineDurationOverrides((previous) => {
      const next = { ...previous };
      if (consumedSpacerId) delete next[consumedSpacerId];
      if (spacerId) next[spacerId] = gapBeforeBeats;
      return next;
    });
    setTimelineGapOverrides({});
    setHasUnsavedChanges(true);
  };

  const handleTimelineCut = (sectionId: string) => {
    const section = formSections.find((item) => item.id === sectionId);
    if (!section) return;
    recordTimelineUndo();
    setTimelineClipboard({
      section: { ...section },
      durationBeats: timelineDurationOverrides[sectionId] ?? getDefaultTimelineDuration(section.type),
    });
    setFormSections((previous) => previous.filter((item) => item.id !== sectionId));
    setTimelineDurationOverrides((previous) => {
      const next = { ...previous };
      delete next[sectionId];
      return next;
    });
    setTimelineGapOverrides((previous) => {
      const next = { ...previous };
      delete next[sectionId];
      return next;
    });
    setHasUnsavedChanges(true);
  };

  const handleTimelinePaste = () => {
    if (!timelineClipboard) return;
    recordTimelineUndo();
    const section = { ...timelineClipboard.section, id: `sec-${Date.now()}-${Math.random()}` };
    setFormSections((previous) => [...previous, section]);
    setTimelineDurationOverrides((previous) => ({ ...previous, [section.id]: timelineClipboard.durationBeats }));
    setHasUnsavedChanges(true);
  };

  const applyTimelineResize = (
    sectionId: string,
    sectionType: string,
    durationBeats: number,
    currentLineDurs: number[],
    sourceSectionType = sectionType,
  ) => {
    const section = formSections.find((item) => item.id === sectionId);

    if (section && !section.type.toLowerCase().startsWith("spacer")) {
      const lyricLines = section ? getTimelineLyrics(section) : [];

      if (currentLineDurs.length > 0) {
        const existingTiming = sectionTimings[sourceSectionType] ?? { repeats: 0, head_m: 0, tail_m: 0 };
        const passes = Math.max(0, Number(existingTiming.repeats) || 0) + 1;
        const paddingBeats = (Number(existingTiming.head_m) || 0) * 4 + (Number(existingTiming.tail_m) || 0) * 4;
        const currentTotal = currentLineDurs.reduce((sum, d) => sum + d, 0);
        const minPossibleTotal = currentLineDurs.length;
        const targetTotal = Math.max(minPossibleTotal, Math.round((durationBeats - paddingBeats) / passes));
        const delta = targetTotal - currentTotal;

        if (delta > 0) {
          // Lengthen only the last line
          currentLineDurs[currentLineDurs.length - 1] += delta;
        } else if (delta < 0) {
          // Waterfall reduce backward from the last line, keeping a 1-beat floor per line
          let deficit = -delta;
          for (let i = currentLineDurs.length - 1; i >= 0 && deficit > 0; i--) {
            const canReduce = Math.max(0, currentLineDurs[i] - 1);
            const reduction = Math.min(canReduce, deficit);
            currentLineDurs[i] -= reduction;
            deficit -= reduction;
          }
        }

        // Write to lineOverrides
        const newOverrides: Record<number, { measures: number; beats: number }> = {};
        currentLineDurs.forEach((d, lineIndex) => {
          const sourceLineIndex = lyricLines[lineIndex]?.lineIndex;
          if (sourceLineIndex === undefined) return;
          newOverrides[sourceLineIndex] = {
            measures: Math.floor(d / 4),
            beats: d % 4,
          };
        });
        setLineOverrides((prev) => ({ ...(prev || {}), [sectionType]: newOverrides }));

        const finalBasePassDuration = currentLineDurs.reduce((sum, d) => sum + d, 0);

        setSectionTimings((prev) => {
           const existing = prev[sourceSectionType] || { repeats: 0, head_m: 0, tail_m: 0 };
           return {
             ...prev,
             [sectionType]: {
               ...existing,
               measures: Math.floor(finalBasePassDuration / 4),
               beats: finalBasePassDuration % 4,
             },
           };
        });
      } else {
        const timing = sectionTimings[sourceSectionType] ?? { repeats: 0, head_m: 0, tail_m: 0 };
        const passes = Math.max(0, Number(timing.repeats) || 0) + 1;
        const paddingBeats = ((Number(timing.head_m) || 0) + (Number(timing.tail_m) || 0)) * 4;
        const baseDuration = Math.max(0, (durationBeats - paddingBeats) / passes);
        setSectionTimings((previous) => ({
          ...previous,
          [sectionType]: {
            ...(previous[sourceSectionType] ?? { measures: 0, beats: 0, repeats: 0, head_m: 0, tail_m: 0 }),
            measures: Math.floor(baseDuration / 4),
            beats: Number((baseDuration % 4).toFixed(3)),
          },
        }));
      }
      setTimelineDurationOverrides((previous) => Object.fromEntries(
        Object.entries(previous).filter(([id]) =>
          id !== sectionId && formSections.find((item) => item.id === id)?.type !== sectionType,
        ),
      ));
    } else {
      setTimelineDurationOverrides((previous) => ({ ...previous, [sectionId]: Math.max(0.125, durationBeats) }));
    }
    setHasUnsavedChanges(true);
  };

  const handleTimelineResize = (sectionId: string, durationBeats: number) => {
    const section = formSections.find((item) => item.id === sectionId);
    if (!section) return;
    if (!section.type.toLowerCase().startsWith("spacer") && isLaterDuplicateOccurrence(sectionId, section.type)) {
      setDuplicateDurationPrompt({
        sectionId,
        sectionType: section.type,
        durationBeats,
      });
      return;
    }
    recordTimelineUndo();
    applyTimelineResize(
      sectionId,
      section.type,
      durationBeats,
      timelineLineDurationsBySectionId[sectionId] ?? [],
    );
  };

  const createSeparateOccurrenceAndApplyDurationChange = () => {
    const prompt = duplicateDurationPrompt;
    if (!prompt) return;
    const section = formSections.find((item) => item.id === prompt.sectionId);
    if (!section) {
      setDuplicateDurationPrompt(null);
      return;
    }

    recordTimelineUndo();
    const newType = createSeparateSectionOccurrence(prompt.sectionId, prompt.sectionType);
    if (!newType) {
      setDuplicateDurationPrompt(null);
      return;
    }

    if (prompt.lineDurations) {
      applyTimelineLineDurations(prompt.sectionId, newType, prompt.lineDurations);
    } else if (prompt.durationBeats !== undefined) {
      applyTimelineResize(
        prompt.sectionId,
        newType,
        prompt.durationBeats,
        timelineLineDurationsBySectionId[prompt.sectionId] ?? [],
        prompt.sectionType,
      );
    } else if (prompt.timingChange) {
      setSectionTimings((previous) => ({
        ...previous,
        [newType]: {
          ...(previous[newType] ?? previous[prompt.sectionType] ?? { measures: 4, beats: 0 }),
          [prompt.timingChange!.field]: prompt.timingChange!.value,
        },
      }));
      setLineOverrides((previous) => {
        if (!previous) return {};
        const next = { ...previous };
        delete next[newType];
        return next;
      });
      setTimelineDurationOverrides((previous) => {
        const next = { ...previous };
        delete next[prompt.sectionId];
        return next;
      });
    } else if (prompt.lineChange) {
      setLineOverrides((previous) => {
        const next = { ...(previous || {}) };
        const sectionOverrides = { ...(next[newType] ?? next[prompt.sectionType] ?? {}) };
        sectionOverrides[prompt.lineChange!.sourceLineIndex] = {
          ...sectionOverrides[prompt.lineChange!.sourceLineIndex],
          [prompt.lineChange!.field]: prompt.lineChange!.value,
        };
        next[newType] = sectionOverrides;
        return next;
      });
    }
    setHasUnsavedChanges(true);
    setDuplicateDurationPrompt(null);
  };

  const handleTimelineRemove = (sectionId: string) => {
    recordTimelineUndo();
    setFormSections((previous) => previous.filter((section) => section.id !== sectionId));
    setTimelineDurationOverrides((previous) => {
      const next = { ...previous };
      delete next[sectionId];
      return next;
    });
    setTimelineGapOverrides((previous) => {
      const next = { ...previous };
      delete next[sectionId];
      return next;
    });
    setHasUnsavedChanges(true);
  };

  const handleTimelineMeterChange = (numerator: number, denominator: number) => {
    if (numerator === timelineMeterNumerator && denominator === timelineMeterDenominator) return;
    recordTimelineUndo();
    setTimelineMeterNumerator(numerator);
    setTimelineMeterDenominator(denominator);
    setHasUnsavedChanges(true);
  };

  const handleTimelineSnapChange = (snap: TimelineSnap) => {
    if (snap === timelineSnap) return;
    recordTimelineUndo();
    setTimelineSnap(snap);
    setHasUnsavedChanges(true);
  };

  const handleTimelineDownbeatOffsetChange = (offset: number) => {
    if (offset === formYoutubeSyncOffset) return;
    recordTimelineUndo();
    prevOffsetVal.current = offset;
    setFormYoutubeSyncOffset(offset);
    setHasUnsavedChanges(true);
  };

  const handleAddSectionBelow = (tmpl: any) => {
    const newSection = { id: `sec-${Date.now()}-${Math.random()}`, type: tmpl.type, label: tmpl.label, content: tmpl.content, repetitions: 1 };
    const updatedSections = [...formSections];
    const selectedIndex = updatedSections.findIndex(s => s.id === selectedSequenceId);
    if (selectedIndex > -1) updatedSections.splice(selectedIndex + 1, 0, newSection);
    else updatedSections.push(newSection);
    setHasUnsavedChanges(true);
    setFormSections(updatedSections);
  };

  const handleStructureDropOverride = (e: React.DragEvent, targetIdx: number) => {
    e.preventDefault();
    if (draggedStructureIndex !== null && draggedStructureIndex !== targetIdx) {
      setHasUnsavedChanges(true);
      const reordered = [...formSections]; 
      const [removed] = reordered.splice(draggedStructureIndex, 1); 
      reordered.splice(targetIdx, 0, removed);
      setFormSections(reordered); 
    }
    setDraggedStructureIndex(null);
    setDragOverStructureIndex(null);
  };

  const executeChordPickerConfirm = () => {
    if (!chordPickerConfig.sectionType || chordPickerConfig.lineIdx === -1) return;

    setHasUnsavedChanges(true);
    setFormSections(prev => prev.map(sec => {
      if (sec.type !== chordPickerConfig.sectionType) return sec;
      const lines = sec.content.split("\n");
      let currentLine = lines[chordPickerConfig.lineIdx] || "";
      
      const compiledBrackets = stagedChordsText.trim().split(/\s+/).filter(Boolean).map(ch => `[${ch.trim()}]`).join("");
      const matchCount = (currentLine.match(/(?:\[[^\]]+\]|\{\s*[^\}]+\s*\}|\S)+/g) || []).length;

      if (chordPickerConfig.wordIdx === -1) {
          currentLine = `${compiledBrackets} ${currentLine}`.trim();
      } else if (chordPickerConfig.wordIdx === -2) {
          currentLine = compiledBrackets;
      } else if (chordPickerConfig.wordIdx >= matchCount) {
          currentLine = `${currentLine} ${compiledBrackets}`.trim();
      } else {
          let realWordCounter = 0;
          currentLine = currentLine.replace(/(?:\[[^\]]+\]|\{\s*[^\}]+\s*\}|\S)+/g, (match) => {
            if (realWordCounter === chordPickerConfig.wordIdx) {
              realWordCounter++;
              const cleanTextWord = match.replace(/\[[^\]]+\]/g, "").replace(/\{[^\}]+\}/g, "");
              return `${compiledBrackets}${cleanTextWord}`;
            }
            realWordCounter++;
            return match;
          });
      }
      lines[chordPickerConfig.lineIdx] = currentLine;
      return { ...sec, content: lines.join("\n") };
    }));

    setChordPickerConfig({ isOpen: false, sectionType: null, lineIdx: -1, wordIdx: -1, cleanWord: "" });
    setSelectedStagedChordIndices([]);
  };

  const executeChordPickerRemoval = () => {
    if (!chordPickerConfig.sectionType || chordPickerConfig.lineIdx === -1) return;

    setHasUnsavedChanges(true);
    setFormSections(prev => prev.map(sec => {
      if (sec.type !== chordPickerConfig.sectionType) return sec;
      const lines = sec.content.split("\n");
      let currentLine = lines[chordPickerConfig.lineIdx] || "";
      const matchCount = (currentLine.match(/(?:\[[^\]]+\]|\{\s*[^\}]+\s*\}|\S)+/g) || []).length;

      if (chordPickerConfig.wordIdx !== -1 && chordPickerConfig.wordIdx !== -2 && chordPickerConfig.wordIdx < matchCount) {
          let realWordCounter = 0;
          currentLine = currentLine.replace(/(?:\[[^\]]+\]|\{\s*[^\}]+\s*\}|\S)+/g, (match) => {
            if (realWordCounter === chordPickerConfig.wordIdx) {
              realWordCounter++;
              return match.replace(/\[[^\]]+\]/g, "");
            }
            realWordCounter++;
            return match;
          });
      }
      lines[chordPickerConfig.lineIdx] = currentLine;
      return { ...sec, content: lines.join("\n") };
    }));

    setChordPickerConfig({ isOpen: false, sectionType: null, lineIdx: -1, wordIdx: -1, cleanWord: "" });
    setSelectedStagedChordIndices([]);
  };

  const handlePickerChordTap = (chordComponent: string) => {
    if (selectedStagedChordIndices.length > 0) {
      setStagedChordsText(prev => {
        const arr = prev.split(/\s+/).filter(Boolean);
        selectedStagedChordIndices.forEach(idx => { if (arr[idx]) arr[idx] = chordComponent; });
        return arr.join(" ");
      });
      setSelectedStagedChordIndices([]);
    } else {
      setStagedChordsText(prev => {
        const cleanPrev = prev.trim();
        if (!cleanPrev || cleanPrev.endsWith("/")) return `${prev}${chordComponent}`;
        return `${cleanPrev} ${chordComponent}`;
      });
    }
  };

  const handlePickerModifierTap = (modifier: string) => {
    if (selectedStagedChordIndices.length > 0) {
      setStagedChordsText(prev => {
        const arr = prev.split(/\s+/).filter(Boolean);
        selectedStagedChordIndices.forEach(idx => { if (arr[idx]) arr[idx] += modifier; });
        return arr.join(" ");
      });
    } else {
      setStagedChordsText(prev => prev + modifier);
    }
  };

  const handleOpenImportModal = () => {
    setFetchedLyricsOptions(selectedGeniusSource ? [{
      ...selectedGeniusSource,
      type: "Selected in song setup",
      sourceOnly: true,
    }] : null);
    const hasRealContent = formSections.some(sec => sec.content.trim() !== "");
    if (hasRealContent) {
      const rawString = formSections.map((sec) => {
        const metrics = getCentralizedMetricsTuple(sec.type);
        const header = `[${sec.type}] (M: ${metrics.measures}, B: ${metrics.beats}, R: ${metrics.repeats}, H: ${metrics.head_m}, T: ${metrics.tail_m})`;
        
        const lines = sec.content.split("\n");
        const processedLines = lines.map(l => ({ rawText: l, cleanText: l.replace(/\[[^\]]+\]/g, "").replace(/\{[^\}]+\}/g, "").trim() }));
        const validLines = processedLines.filter(l => l.cleanText.length > 0);
        const totalLines = validLines.length;

        const autoSpreadMeasures = totalLines > 0 ? Math.floor(metrics.measures / totalLines) : 0;
        const remainderMeasures = totalLines > 0 ? metrics.measures % totalLines : 0;
        const autoSpreadBeats = totalLines > 0 ? Math.floor(metrics.beats / totalLines) : 0;
        const remainderBeats = totalLines > 0 ? metrics.beats % totalLines : 0;

        let validLineCounter = 0;
        const linesWithMetrics = lines.map((line, sourceLineIndex) => {
           const clean = line.replace(/\[[^\]]+\]/g, "").replace(/\{[^\}]+\}/g, "").trim();
           if (clean.length === 0) return line;

           const override = lineOverrides?.[sec.type]?.[sourceLineIndex];
           const lineOrdinal = validLineCounter++;
           const m = override?.measures ?? (autoSpreadMeasures + (lineOrdinal < remainderMeasures ? 1 : 0));
           const b = override?.beats ?? (autoSpreadBeats + (lineOrdinal < remainderBeats ? 1 : 0));

           return `${line} (M: ${m}, B: ${b})`;
        });

        return `${header}\n${linesWithMetrics.join('\n')}`.trim();
      }).join("\n\n");
      
      setPastedRawLyricsText(rawString);
      setInitialModalText(rawString);
    } else {
      setPastedRawLyricsText("");
      setInitialModalText("");
    }
    setIsImportModalOpen(true);
  };

  const executeRawLyricsImportAction = () => {
    if (!pastedRawLyricsText.trim()) return;
    setHasUnsavedChanges(true);
    const cleanLines = pastedRawLyricsText.split(/\r?\n/).map(l => l.trim());
    
    let currentSectionType = "";
    let currentBuffer: string[] = [];
    const parsedBlocks: SongSectionBlock[] = [];
    let unassignedCounter = 1;
    const newExtractedTimings: SectionTimingMap = {};
    let currentMeasureWasSpecified = false;
    
    const newLineOverrides: Record<string, Record<number, { measures: number; beats: number }>> = {};

    const flushBuffer = () => {
      if (currentBuffer.length === 0 && !currentSectionType) return;
      let finalType = currentSectionType;
      if (!finalType) {
        finalType = `Unassigned ${unassignedCounter}`;
        unassignedCounter++;
      }
      const lyricLineCount = currentBuffer.filter((line) =>
        line.replace(/\[[^\]]+\]/g, "").replace(/\{[^\}]+\}/g, "").trim().length > 0,
      ).length;
      const importedTiming = newExtractedTimings[finalType] ?? {
        measures: Math.max(1, lyricLineCount),
        beats: 0,
        repeats: 0,
        head_m: 0,
        tail_m: 0,
      };
      if (!currentMeasureWasSpecified) importedTiming.measures = Math.max(1, lyricLineCount);
      newExtractedTimings[finalType] = importedTiming;
      parsedBlocks.push({
        id: `sec-imp-${Date.now()}-${Math.random()}`,
        type: finalType,
        label: finalType,
        content: currentBuffer.join("\n"),
        repetitions: 1
      });
      currentBuffer = [];
      currentSectionType = "";
      currentMeasureWasSpecified = false;
    };

    cleanLines.forEach(line => {
      const match = line.match(/^\[([^\]]+)\](?:\s*\(([^)]+)\))?$/);
      if (match) {
        flushBuffer();
        currentSectionType = match[1].trim();
        currentMeasureWasSpecified = false;
        if (match[2]) {
          const metricsStr = match[2];
          const extractedMetrics = { measures: 4, beats: 0, repeats: 0, head_m: 0, tail_m: 0 };
          const mMatch = metricsStr.match(/M:\s*(\d+)/i);
          const bMatch = metricsStr.match(/B:\s*(\d+)/i);
          const rMatch = metricsStr.match(/R:\s*(\d+)/i);
          const hMatch = metricsStr.match(/H:\s*(\d+)/i);
          const tMatch = metricsStr.match(/T:\s*(\d+)/i);

          if (mMatch) {
            extractedMetrics.measures = parseInt(mMatch[1], 10);
            currentMeasureWasSpecified = true;
          }
          if (bMatch) extractedMetrics.beats = parseInt(bMatch[1], 10);
          if (rMatch) extractedMetrics.repeats = parseInt(rMatch[1], 10);
          if (hMatch) extractedMetrics.head_m = parseInt(hMatch[1], 10);
          if (tMatch) extractedMetrics.tail_m = parseInt(tMatch[1], 10);

          newExtractedTimings[currentSectionType] = extractedMetrics;
        }
      } else if (line === "") {
        if (currentBuffer.length > 0) flushBuffer(); 
      } else {
        const lineMetricMatch = line.match(/(.*?)\s*\(\s*M:\s*(\d+),\s*B:\s*(\d+)\s*\)$/i);
        let cleanLineForContent = line;
        
        if (lineMetricMatch) {
           cleanLineForContent = lineMetricMatch[1].trim();
        }

        const isContentLine = cleanLineForContent.replace(/\[[^\]]+\]/g, "").replace(/\{[^\}]+\}/g, "").trim().length > 0;
        
        if (isContentLine && lineMetricMatch && currentSectionType) {
           const m = parseInt(lineMetricMatch[2], 10);
           const b = parseInt(lineMetricMatch[3], 10);
           if (!newLineOverrides[currentSectionType]) newLineOverrides[currentSectionType] = {};
           
           newLineOverrides[currentSectionType][currentBuffer.length] = { measures: m, beats: b };
        }

        currentBuffer.push(cleanLineForContent);
      }
    });

    flushBuffer();
    if (parsedBlocks.length > 0) {
      setFormSections(parsedBlocks);
      setSectionTimings(prev => {
        const mergedTimings = { ...prev };
        Object.keys(newExtractedTimings).forEach(key => {
          mergedTimings[key] = { ...mergedTimings[key], ...newExtractedTimings[key] };
        });
        return mergedTimings;
      });
      const importedTypes = new Set(parsedBlocks.map((section) => section.type));
      setLineOverrides(prev => {
        const merged = { ...(prev || {}) };
        importedTypes.forEach((sectionType) => delete merged[sectionType]);
        Object.keys(newLineOverrides).forEach(key => {
          merged[key] = newLineOverrides[key];
        });
        return merged;
      });
      setTimelineDurationOverrides({});
      setTimelineGapOverrides({});
    }
    setIsImportModalOpen(false); 
    setPastedRawLyricsText("");
    setEditorActiveTab("content");
  };

  const handleAttemptDismissal = () => {
    if (hasUnsavedChanges) {
      setPendingNavigationUrl(null); 
      setIsConfirmExitModalOpen(true);
      return;
    }
    // ✅ SURGICAL FIX: Hard route to the song page instead of browser back
    if (editingSongId !== "new") {
      router.push(toAppPath(`/songs/${editingSongId}`));
    } else {
      router.push('/songs');
    }
  };

  const handleCommitSongChangesToDB = async () => {
    if (!editingSongId) return;
    if (!formTitle.trim()) {
      alert("⚠️ Track Title is required before saving.");
      return;
    }
    if (!workspaceOptionsLoaded) {
      alert(workspaceLoadError || "Workspace memberships are still loading. Please wait before saving.");
      return;
    }
    if (formVisibilityScope === "workspace" && selectedWorkspaceIds.length === 0) {
      alert("Select at least one workspace or choose Global visibility.");
      return;
    }
    setSaveStatus("saving");

    try {
      const updatedSectionTimings: Record<string, any> = {};
      
      formSections.forEach((sec) => {
        if (sec.type.toLowerCase().startsWith("spacer")) return;
        const metricsTuple = getCentralizedMetricsTuple(sec.type);
        let specificRowOverrides = lineOverrides?.[sec.type] || null;

        if (!specificRowOverrides) {
          const processedLines = sec.content.split("\n")
            .map((line, lineIndex) => ({ lineIndex, cleanLine: line.replace(/\[[^\]]+\]/g, "").replace(/\{[^\}]+\}/g, "").trim() }))
            .filter(({ cleanLine }) => cleanLine.length > 0);
          const totalLines = processedLines.length;
          
          const autoSpreadMeasures = totalLines > 0 ? Math.floor(metricsTuple.measures / totalLines) : 0;
          const remainderMeasures = totalLines > 0 ? metricsTuple.measures % totalLines : 0;
          const autoSpreadBeats = totalLines > 0 ? Math.floor(metricsTuple.beats / totalLines) : 0;
          const remainderBeats = totalLines > 0 ? metricsTuple.beats % totalLines : 0;

          specificRowOverrides = {};
          processedLines.forEach(({ lineIndex }, ordinal) => {
            specificRowOverrides![lineIndex] = {
              measures: autoSpreadMeasures + (ordinal < remainderMeasures ? 1 : 0),
              beats: autoSpreadBeats + (ordinal < remainderBeats ? 1 : 0)
            };
          });
        }

        const sectionTranspose = clampSectionTranspose(sectionTimings[sec.type]?.transpose ?? 0);
        updatedSectionTimings[sec.type] = {
          measures: metricsTuple.measures,
          beats: metricsTuple.beats,
          repeats: metricsTuple.repeats,
          head_m: metricsTuple.head_m,  
          tail_m: metricsTuple.tail_m,  
          ...(sectionTranspose !== 0 ? { transpose: sectionTranspose } : {}),
          line_timings: specificRowOverrides, 
          youtube_url: formYoutubeUrl.trim(),
          youtube_sync_offset_ms: formYoutubeSyncOffset
        };
      });
      updatedSectionTimings.__timeline = {
        version: 1,
        sectionIds: formSections.map((section) => section.id),
        meterNumerator: timelineMeterNumerator,
        meterDenominator: timelineMeterDenominator,
        snap: timelineSnap,
        durationBeats: formSections.map((section) =>
          timelineDurationOverrides[section.id] ?? getDefaultTimelineDuration(section.type)
        ),
        gapBeforeBeats: formSections.map((section) => timelineGapOverrides[section.id] ?? 0),
        callouts: timelineCallouts.map((callout) => ({
          id: callout.id,
          cueId: callout.cueId,
          label: callout.label,
          startBeat: callout.startBeat,
        })),
      };

      const compiledChordPro = formSections
        .filter((sec) => !sec.type.toLowerCase().startsWith("spacer"))
        .map((sec) => `[${sec.type}]\n${sec.content || ""}`)
        .join("\n\n");

      let finalSongId = editingSongId;
      const isNewSong = editingSongId === "new";

      const rpcPayload = {
        p_song_id: isNewSong ? null : editingSongId,
        p_song_data: {
          title: formTitle.trim(),
          artist: formArtist.trim() || "Unknown Artist",
          tempo: parseInt(formTempo, 10) || 75,
          original_key: formKey,
          key_signature: formKey,
          visibility_scope: formVisibilityScope,
          team_id: userTeamId || primaryTeamId || selectedWorkspaceIds[0] || null,
          workspace_ids: selectedWorkspaceIds,
          themes: formThemes.join(", "),
          section_timings: updatedSectionTimings,
          chordpro_content: compiledChordPro,
          youtube_url: formYoutubeUrl.trim(),
          youtube_sync_offset_ms: formYoutubeSyncOffset,
          is_youtube_sync_validated: formIsYoutubeSyncValidated,
        },
        p_sections: formSections.map((section) => ({
          section_name: section.type,
          content: section.content || "",
        })),
      };

      const {
        enqueuePendingMutation,
        removePendingMutation,
        updateOfflineSongLocalDraft,
      } = await import("../../../../lib/offline-db");
      const { emitOutboxChange, isLikelyNetworkError } = await import("../../../../lib/offline-sync");

      const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error(`${label} timed out.`)), ms);
          promise.then(
            (val) => {
              window.clearTimeout(timer);
              resolve(val);
            },
            (err) => {
              window.clearTimeout(timer);
              reject(err);
            },
          );
        });

      // 1. Commit locally to the IndexedDB outbox (and refresh any downloaded OfflineSong copy) first
      let queuedMutationId: string | null = null;
      if (realUserId) {
        try {
          const queued = await withTimeout(
            enqueuePendingMutation({
              id: crypto.randomUUID(),
              ownerId: realUserId,
              type: "save_song_with_sections",
              entityId: isNewSong ? activeStemSongId : editingSongId,
              payload: {
                ...rpcPayload,
                isNewSong,
                draftStemSongId: isNewSong ? activeStemSongId : null,
                songTitle: formTitle.trim(),
              },
              createdAt: Date.now(),
              updatedAt: Date.now(),
              attempts: 0,
              lastError: null,
            }),
            4000,
            "Local outbox queue",
          );
          queuedMutationId = queued.id;
        } catch (queueErr) {
          console.warn("Skipping local outbox queue due to timeout/error:", queueErr);
        }

        if (!isNewSong) {
          await withTimeout(
            updateOfflineSongLocalDraft(
              editingSongId,
              realUserId,
              rpcPayload.p_song_data,
              rpcPayload.p_sections,
            ),
            4000,
            "Offline draft update",
          ).catch(() => {});
          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("onpraise-offline-data"));
          }
        }
      }

      // 2. If currently offline, emit outbox change and finish optimistically
      if (!isOnline) {
        if (queuedMutationId) emitOutboxChange();
        setHasUnsavedChanges(false);
        setSaveStatus("success");
        setTimeout(() => setSaveStatus("idle"), 1500);
        return;
      }

      // 3. Attempt immediate upload (protected by 20s timeout guard)
      let savedSongId: unknown;
      try {
        const rpcResult = await withTimeout(
          Promise.resolve(supabase.rpc("save_song_with_sections", rpcPayload)),
          20000,
          "Save request",
        );
        if (rpcResult.error) throw rpcResult.error;
        savedSongId = rpcResult.data;
      } catch (uploadErr) {
        if (queuedMutationId && isLikelyNetworkError(uploadErr)) {
          // Keep in outbox for background sync instead of hanging or failing
          emitOutboxChange();
          setHasUnsavedChanges(false);
          setSaveStatus("success");
          setTimeout(() => setSaveStatus("idle"), 1500);
          return;
        }
        if (queuedMutationId) {
          await withTimeout(removePendingMutation(queuedMutationId), 3000, "Outbox cleanup").catch(() => {});
          emitOutboxChange();
        }
        throw uploadErr;
      }

      if (queuedMutationId) {
        await withTimeout(removePendingMutation(queuedMutationId), 3000, "Outbox cleanup").catch(() => {});
        emitOutboxChange();
      }

      if (typeof savedSongId !== "string") {
        throw new Error("The song save operation did not return an ID.");
      }
      finalSongId = savedSongId;

      // Migrate any stems staged under a temporary draft ID to the persisted song ID
      if (isNewSong && realUserId && activeStemSongId !== finalSongId) {
        try {
          const stagedStems = await getSongAudioStems(realUserId, activeStemSongId);
          for (const stem of stagedStems) {
            await saveSongAudioStem({
              ...stem,
              key: `${realUserId}:${finalSongId}:${stem.stemId}`,
              songId: finalSongId,
            });
            await removeSongAudioStem(realUserId, activeStemSongId, stem.stemId);
          }
          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("onpraise-offline-data"));
          }
        } catch (migrationErr) {
          console.warn("Could not migrate staged stems to saved song ID:", migrationErr);
        }
      }

      setSongApprovalStatus("pending");
      setHasUnsavedChanges(false);
      setSaveStatus("success");
      
      setTimeout(() => {
        // ✅ SURGICAL FIX: Force Next.js to flush its cache so the new "pending" status appears globally!
        router.refresh();
        setSaveStatus("idle");
        if (isNewSong) router.replace(toAppPath(`/songs/${finalSongId}/edit`));
      }, 1500);

    } catch (err: any) {
      setSaveErrorMessage(err?.message || JSON.stringify(err));
      setSaveStatus("error");
    }
  };

  const uniqueContentSectionsList = formSections.reduce((acc: SongSectionBlock[], curr) => { if (!acc.some(item => item.type === curr.type)) acc.push(curr); return acc; }, []);
  const getTimelineLyrics = (section: SongSectionBlock) => section.content
    .split("\n")
    .map((rawText, lineIndex) => ({ rawText, lineIndex }))
    .filter(({ rawText }) => rawText.replace(/\[[^\]]+\]/g, "").replace(/\{[^\}]+\}/g, "").trim().length > 0);

  const timelineLineDurationsBySectionId = Object.fromEntries(formSections.map((section) => {
    const lines = getTimelineLyrics(section);
    const lineCount = Math.max(1, lines.length);
    const timing = getCentralizedMetricsTuple(section.type);
    
    // ✅ SURGICAL FIX: The target must be the RAW base core duration WITHOUT repeats and padding!
    // The visual timeline automatically scales a single pass.
    const measureCount = Math.max(0, Number(timing.measures) || 0);
    const beatCount = Math.max(0, Number(timing.beats) || 0);
    
    const autoSpreadMeasures = Math.floor(measureCount / lineCount);
    const remainderMeasures = measureCount % lineCount;
    const autoSpreadBeats = Math.floor(beatCount / lineCount);
    const remainderBeats = beatCount % lineCount;
    
    const sectionOverrides = lineOverrides?.[section.type];
    const durations = lines.map((line, lineIndex) => {
      const saved = sectionOverrides?.[line.lineIndex];
      const lineMeasures = Number(saved?.measures ?? autoSpreadMeasures + (lineIndex < remainderMeasures ? 1 : 0));
      const lineBeats = Number(saved?.beats ?? autoSpreadBeats + (lineIndex < remainderBeats ? 1 : 0));
      return Math.max(0, lineMeasures * 4 + lineBeats);
    });
    
    return [section.id, durations.some((duration) => duration > 0) || sectionOverrides
      ? durations : durations.map(() => 1)];
  }));
  const timelineRepeatCountBySectionId = Object.fromEntries(formSections.map((section) => [
    section.id,
    Math.max(0, Number(sectionTimings[section.type]?.repeats) || 0),
  ]));
  const timelinePaddingBeatsBySectionId = Object.fromEntries(formSections.map((section) => [
    section.id,
    ((Number(sectionTimings[section.type]?.head_m) || 0) + (Number(sectionTimings[section.type]?.tail_m) || 0)) * 4,
  ]));
  const timelineHeadPaddingBeatsBySectionId = Object.fromEntries(formSections.map((section) => [
    section.id,
    (Number(sectionTimings[section.type]?.head_m) || 0) * 4,
  ]));
  const timelineChapters = useMemo(() => {
    const bpm = parseInt(formTempo, 10) || 75;
    return formSections.reduce((result, section) => {
      const start = Math.max(0, formYoutubeSyncOffset / 1000 + result.cursorBeats * 60 / bpm);
      const duration = timelineDurationOverrides[section.id] ?? getDefaultTimelineDuration(section.type);
      return {
        cursorBeats: result.cursorBeats + (timelineGapOverrides[section.id] ?? 0) + duration,
        chapters: section.type.startsWith("Spacer")
          ? result.chapters
          : [...result.chapters, { ...section, start, end: start + duration * 60 / bpm }],
      };
    }, { cursorBeats: 0, chapters: [] as Array<(typeof formSections)[number] & { start: number; end: number }> }).chapters;
  }, [
    formSections,
    formTempo,
    formYoutubeSyncOffset,
    timelineDurationOverrides,
    timelineGapOverrides,
    sectionTimings,
    timelineMeterNumerator,
    timelineMeterDenominator,
  ]);
  useEffect(() => {
    cancelFutureAudio();
    nextClickIndexRef.current = null;
  }, [cancelFutureAudio, formTempo, formYoutubeSyncOffset, metronomePattern, metronomeSpeed, timelineMeterDenominator, timelineMeterNumerator]);

  useEffect(() => {
    const updateScrubber = () => {
      const isLocalMode = audioSourceRef.current === "local" && hasLocalStems;
      let stemEngine: ReturnType<typeof getMultitrackEngine> | null = null;
      if (isLocalMode) {
        try {
          stemEngine = getMultitrackEngine();
        } catch {}
      }

      const isActiveSourcePlaying = isLocalMode
        ? Boolean(stemEngine?.isPlaying)
        : Boolean(
            ytPlayerRef.current &&
              typeof ytPlayerRef.current.getCurrentTime === "function" &&
              (typeof ytPlayerRef.current.getPlayerState === "function"
                ? ytPlayerRef.current.getPlayerState()
                : -1) === 1,
          );

      if (!isTimelineScrubbingRef.current && (isLocalMode ? Boolean(stemEngine) : Boolean(ytPlayerRef.current))) {
        if (isActiveSourcePlaying) {
          const audioCtx = getAudioContext();
          let currentTime = 0;

          if (isLocalMode && stemEngine) {
            currentTime = stemEngine.currentTimeSeconds;
            if (stemEngine.durationSeconds > 0 && ytDuration !== stemEngine.durationSeconds) {
              setYtDuration(stemEngine.durationSeconds);
            }
            if (audioCtx && audioCtx.state === "running") {
              ytAudioAnchorRef.current = {
                audioTime: audioCtx.currentTime,
                youtubeTime: currentTime,
                lastObservedYtTime: currentTime,
              };
            }
            if (stemEngine.durationSeconds > 0 && currentTime >= stemEngine.durationSeconds - 0.02) {
              stemEngine.pause();
              setYtPlaying(false);
              setYtCurrentTime(0);
              stemEngine.seek(0);
              ytTimeTrackerRef.current = requestAnimationFrame(updateScrubber);
              return;
            }
          } else if (ytPlayerRef.current) {
            const rawYtTime = ytPlayerRef.current.getCurrentTime();
            const pendingSeek = midiScrubSeekRef.current;
            if (pendingSeek && performance.now() - pendingSeek.timestamp < 350 && Math.abs(rawYtTime - pendingSeek.time) > 0.1) {
              ytTimeTrackerRef.current = requestAnimationFrame(updateScrubber);
              return;
            }

            currentTime = rawYtTime;

            if (audioCtx && audioCtx.state === "running") {
              let anchor = ytAudioAnchorRef.current;
              if (!anchor) {
                anchor = {
                  audioTime: audioCtx.currentTime,
                  youtubeTime: rawYtTime,
                  lastObservedYtTime: -1,
                };
                ytAudioAnchorRef.current = anchor;
                nextClickIndexRef.current = null;
              } else if (anchor.lastObservedYtTime < 0 && Math.abs(rawYtTime - anchor.youtubeTime) < 0.0005) {
                // Prevent metronome from racing ahead while YouTube buffers at any start/seek position
                anchor.audioTime = audioCtx.currentTime;
                anchor.youtubeTime = rawYtTime;
              } else if (Math.abs(rawYtTime - anchor.lastObservedYtTime) > 0.0005) {
                anchor.lastObservedYtTime = rawYtTime;
                const predictedYtTime = anchor.youtubeTime + (audioCtx.currentTime - anchor.audioTime);
                const drift = rawYtTime - predictedYtTime;
                if (Math.abs(drift) > 0.12) {
                  anchor.youtubeTime = rawYtTime;
                  anchor.audioTime = audioCtx.currentTime;
                  cancelFutureAudio();
                  nextClickIndexRef.current = null;
                } else {
                  anchor.youtubeTime += drift * 0.15;
                }
              }
              currentTime = Math.max(0, anchor.youtubeTime + (audioCtx.currentTime - anchor.audioTime));
            }
          }

          setYtCurrentTime(currentTime);
          const loopChapter = timelineChapters.find((chapter) => chapter.id === midiLoopSectionId);
          if (loopChapter && currentTime >= loopChapter.end) {
            if (isLocalMode && stemEngine) {
              stemEngine.seek(loopChapter.start);
            } else if (ytPlayerRef.current) {
              ytPlayerRef.current.seekTo(loopChapter.start, true);
            }
            setYtCurrentTime(loopChapter.start);
            resetMetronomeAnchorForSeek(loopChapter.start);
            ytTimeTrackerRef.current = requestAnimationFrame(updateScrubber);
            return;
          }

          const tempo = parseInt(formTempo, 10) || 0;
          if (tempo > 0) {
            const quarterBeatSecs = 60 / tempo;
            const beatStepSecs = quarterBeatSecs * (4 / timelineMeterDenominator) * getMetronomeStep(metronomeSpeed);
            const offsetSecs = formYoutubeSyncOffset / 1000;
            const elapsedSecs = currentTime - offsetSecs;

            if (elapsedSecs >= 0) {
              const currentBeat = Math.floor(elapsedSecs / beatStepSecs);
              if (currentBeat !== lastTickedBeatRef.current) {
                setMidiBeatLight(currentBeat % 4);
                lastTickedBeatRef.current = currentBeat;
              }
            } else {
              setMidiBeatLight(null);
              lastTickedBeatRef.current = -1;
            }

            const anchor = ytAudioAnchorRef.current;
            if (audioCtx && audioCtx.state === "running" && anchor) {
              const lookaheadSecs = 0.200;
              const currentAudioTime = audioCtx.currentTime;
              if (nextClickIndexRef.current === null) {
                const startFloat = (currentTime - offsetSecs) / beatStepSecs;
                nextClickIndexRef.current = Math.ceil(startFloat - 0.0001);
              }

              // Schedule placed timeline Callouts & beat-synced Count-in sequences on the Guide bus
              for (const callout of timelineCalloutsRef.current) {
                const catalogItem = getCalloutCatalogItem(callout.cueId);
                for (const step of catalogItem.steps) {
                  const eventId = `${callout.id}:${step.beatOffset}`;
                  const lastPlayedAt = scheduledCalloutTimestampsRef.current[eventId];
                  if (lastPlayedAt !== undefined && currentAudioTime - lastPlayedAt < 1.5) continue;
                  const eventBeat = callout.startBeat + step.beatOffset;
                  const targetYtTime = offsetSecs + eventBeat * quarterBeatSecs;
                  const targetAudioTime = anchor.audioTime + (targetYtTime - anchor.youtubeTime);
                  if (targetAudioTime >= currentAudioTime - 0.025 && targetAudioTime < currentAudioTime + lookaheadSecs) {
                    scheduledCalloutTimestampsRef.current[eventId] = currentAudioTime;
                    playScheduledGuideCue(
                      step.fileKey,
                      Math.max(currentAudioTime, targetAudioTime),
                    );
                  }
                }
              }

              let scheduledSteps = 0;
              while (scheduledSteps < 64) {
                scheduledSteps++;
                const clickIndex: number = nextClickIndexRef.current ?? 0;
                const targetYtTime = offsetSecs + clickIndex * beatStepSecs;
                const targetAudioTime = anchor.audioTime + (targetYtTime - anchor.youtubeTime);

                if (targetAudioTime >= currentAudioTime + lookaheadSecs) {
                  break;
                }

                if (targetAudioTime >= currentAudioTime - 0.005 && !isMetronomeMutedRef.current) {
                  const pulse = getMetronomePulse(clickIndex, metronomeSpeed, metronomePattern, timelineMeterNumerator);
                  if (pulse !== null) {
                    playZeroLatencyAudio(
                      `metronome_blip_${pulse}`,
                      midiClickVolume / 100,
                      Math.max(currentAudioTime, targetAudioTime),
                    );
                  }
                }

                nextClickIndexRef.current = clickIndex + 1;
              }
            }
          } else {
            setMidiBeatLight(null);
          }
        } else {
          ytAudioAnchorRef.current = null;
          nextClickIndexRef.current = null;
          scheduledCalloutTimestampsRef.current = {};
          setMidiBeatLight(null);
          lastTickedBeatRef.current = -1;
        }
      } else {
        setMidiBeatLight(null);
      }
      ytTimeTrackerRef.current = requestAnimationFrame(updateScrubber);
    };

    ytTimeTrackerRef.current = requestAnimationFrame(updateScrubber);
    return () => {
      if (ytTimeTrackerRef.current) cancelAnimationFrame(ytTimeTrackerRef.current);
    };
  }, [cancelFutureAudio, formTempo, formYoutubeSyncOffset, getAudioContext, getMultitrackEngine, hasLocalStems, metronomePattern, metronomeSpeed, midiClickVolume, midiLoopSectionId, playZeroLatencyAudio, resetMetronomeAnchorForSeek, timelineChapters, timelineMeterDenominator, timelineMeterNumerator, ytDuration]);
  const currentTimelineChapter = timelineChapters.find(
    (chapter) => ytCurrentTime >= chapter.start && ytCurrentTime < chapter.end,
  );
  const timelineLyricPreview: TimelineLyricPreview | null = (() => {
    const bpm = parseInt(formTempo, 10) || 75;
    const currentBeat = ((ytCurrentTime - formYoutubeSyncOffset / 1000) * bpm) / 60;
    let cursorBeat = 0;
    for (const section of formSections) {
      cursorBeat += timelineGapOverrides[section.id] ?? 0;
      const duration = timelineDurationOverrides[section.id] ?? getDefaultTimelineDuration(section.type);
      const sectionStart = cursorBeat;
      cursorBeat += duration;
      if (section.type.startsWith("Spacer") || currentBeat < sectionStart || currentBeat >= cursorBeat) continue;

      const timing = getCentralizedMetricsTuple(section.type);
      const lines = getTimelineLyrics(section);
      const lineDurations = timelineLineDurationsBySectionId[section.id] ?? [];
      const lineEntries = lines.map((line, index) => ({
        ...line,
        beats: lineDurations[index] ?? 0,
      }));
      if (lineEntries.length === 0) return null;

      const repeats = Math.max(0, Number(timing.repeats) || 0);
      const passes = repeats + 1;
      const headPaddingBeats = Math.max(0, Number(timing.head_m) || 0) * 4;
      let lineCursor = sectionStart + headPaddingBeats;
      for (let pass = 0; pass < passes; pass += 1) {
        for (const line of lineEntries) {
          const lineDuration = line.beats;
          if (currentBeat >= lineCursor && currentBeat < lineCursor + lineDuration) {
            return {
              sectionId: section.id,
              sectionType: section.type,
              sectionLabel: section.label,
              rawText: line.rawText,
              lineIndex: line.lineIndex,
              lineCount: lines.length,
            };
          }
          lineCursor += lineDuration;
        }
      }
      return null;
    }
    return null;
  })();
  const timelineLineTargets = (() => {
    const bpm = parseInt(formTempo, 10) || 75;
    const targets: Array<{ sectionId: string; lineIndex: number; lineOrdinal: number; label: string; time: number }> = [];
    let cursorBeat = 0;
    for (const section of formSections) {
      cursorBeat += timelineGapOverrides[section.id] ?? 0;
      const duration = timelineDurationOverrides[section.id] ?? getDefaultTimelineDuration(section.type);
      if (!section.type.startsWith("Spacer")) {
        const lines = getTimelineLyrics(section);
        const lineDurations = timelineLineDurationsBySectionId[section.id] ?? [];
        const repeats = timelineRepeatCountBySectionId[section.id] ?? 0;
        const passes = repeats + 1;
        const headPaddingBeats = timelineHeadPaddingBeatsBySectionId[section.id] ?? 0;
        let lineCursorBeat = cursorBeat + headPaddingBeats;
        for (let pass = 0; pass < passes; pass += 1) {
          for (let index = 0; index < lines.length; index += 1) {
            targets.push({
              sectionId: section.id,
              lineIndex: lines[index].lineIndex,
              lineOrdinal: index,
              label: `Line ${index + 1}`,
              time: getYoutubeTimeForTimeline(lineCursorBeat, 0, bpm, formYoutubeSyncOffset),
            });
            const lineDuration = lineDurations[index] ?? 0;
            lineCursorBeat += lineDuration;
          }
        }
      }
      cursorBeat += duration;
    }
    return targets;
  })();
  const seekToTimelineChapter = useCallback((time: number) => {
    const seekTime = Math.max(0, Math.min(ytDuration || time, time));
    setYtCurrentTime(seekTime);
    resetMetronomeAnchorForSeek(seekTime);
    initAudioContext();

    if (audioSourceRef.current === "local" && hasLocalStems) {
      try {
        getMultitrackEngine().seek(seekTime);
      } catch {}
      setIsTimelineChaptersOpen(false);
      return;
    }
    
    if (ytPlayerRef.current && isYtPlayerReadyRef.current && typeof ytPlayerRef.current.seekTo === "function") {
      ytPlayerRef.current.seekTo(seekTime, true);
      
      // ✅ SURGICAL FIX: Give YouTube 50ms to buffer the new chunk before playing
      setTimeout(() => {
        if (!ytPlaying && typeof ytPlayerRef.current.pauseVideo === "function") {
          ytPlayerRef.current.pauseVideo();
        } else if (ytPlaying && typeof ytPlayerRef.current.playVideo === "function") {
           ytPlayerRef.current.playVideo();
        }
      }, 50);
    }
    setIsTimelineChaptersOpen(false);
  }, [ytDuration, initAudioContext, hasLocalStems, getMultitrackEngine, resetMetronomeAnchorForSeek, ytPlaying]);

  const navigateToMidiLine = useCallback((direction: "previous" | "next", currentTime: number) => {
    let selectedIndex = -1;
    let selectedDistance = Number.POSITIVE_INFINITY;
    if (midiSelectedLine) {
      timelineLineTargets.forEach((target, index) => {
        if (target.sectionId !== midiSelectedLine.sectionId || target.lineIndex !== midiSelectedLine.lineIndex) return;
        const distance = Math.abs(target.time - midiSelectedLine.time);
        if (distance < selectedDistance) {
          selectedIndex = index;
          selectedDistance = distance;
        }
      });
    }
    const target = selectedIndex >= 0
      ? timelineLineTargets[selectedIndex + (direction === "previous" ? -1 : 1)]
      : direction === "previous"
        ? [...timelineLineTargets].reverse().find((item) => item.time < currentTime - 0.05)
        : timelineLineTargets.find((item) => item.time > currentTime + 0.05);
    if (!target) return;
    setMidiSelectedLine({ sectionId: target.sectionId, lineIndex: target.lineIndex, time: target.time });
    seekToTimelineChapter(target.time);
    showMidiControlFeedback(
      target.label,
      formSections.find((section) => section.id === target.sectionId)?.label ?? "Selected",
    );
  }, [formSections, midiSelectedLine, seekToTimelineChapter, showMidiControlFeedback, timelineLineTargets]);

  useEffect(() => {
    seekTimelineLineRef.current = (direction) => {
      const currentTime = ytPlayerRef.current && typeof ytPlayerRef.current.getCurrentTime === "function"
        ? ytPlayerRef.current.getCurrentTime()
        : ytCurrentTime;
      navigateToMidiLine(direction, currentTime);
    };
  }, [midiSelectedLine, navigateToMidiLine, ytCurrentTime]);

  useEffect(() => {
    const handleEditorShortcuts = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable ||
        document.querySelector('[role="dialog"][aria-modal="true"]') ||
        isConfirmExitModalOpen ||
        isImportModalOpen ||
        isKeyPopupOpen ||
        isTapBpmModalOpen ||
        isSongMetadataModalOpen ||
        isImportDiscoveryModalOpen ||
        isTimelineChaptersOpen ||
        chordPickerConfig.isOpen ||
        chordMode === "Keyboard" && chordTargetCoordinate !== null
      ) return;

      if (event.key === "8" || event.key === "9" || event.key === "0") {
        event.preventDefault();
        handleEditorTabChange(event.key === "8" ? "details" : event.key === "9" ? "content" : "timeline");
        return;
      }

      if (editorActiveTab === "timeline" && ["[", "]", ";", "'"].includes(event.key)) return;

      const currentIndex = currentTimelineChapter
        ? formSections.findIndex((section) => section.id === currentTimelineChapter.id)
        : -1;
      if (event.key === "[" || event.key === "]") {
        event.preventDefault();
        const insertionIndex = currentIndex < 0
          ? event.key === "[" ? 0 : formSections.length
          : currentIndex + (event.key === "]" ? 1 : 0);
        openTimelineSectionPicker(insertionIndex);
      } else if (event.key === ";" || event.key === "'") {
        event.preventDefault();
        const insertionIndex = event.key === ";"
          ? Math.max(0, currentIndex)
          : currentIndex >= 0 ? currentIndex + 1 : formSections.length;
        setEditorActiveTab("timeline");
        handleAddTimelineSection("Spacer", insertionIndex);
      }
    };

    window.addEventListener("keydown", handleEditorShortcuts);
    return () => window.removeEventListener("keydown", handleEditorShortcuts);
  }, [
    chordMode,
    chordPickerConfig.isOpen,
    chordTargetCoordinate,
    currentTimelineChapter,
    editorActiveTab,
    formSections,
    handleAddTimelineSection,
    handleEditorTabChange,
    isConfirmExitModalOpen,
    isImportDiscoveryModalOpen,
    isImportModalOpen,
    isKeyPopupOpen,
    isSongMetadataModalOpen,
    isTapBpmModalOpen,
    isTimelineChaptersOpen,
    openTimelineSectionPicker,
  ]);
  const filteredThemeCatalogSuggestions = CHRISTIAN_THEMES_PRESETS.filter(th => th.toLowerCase().includes(themeInputSearchValue.toLowerCase()) && !formThemes.includes(th));

  const isAnySectionMismatchedAcrossModal = formSections.some((checkSec) => {
    if (checkSec.type.toLowerCase().startsWith("spacer")) return false; 
    
    const checkTuple = getCentralizedMetricsTuple(checkSec.type);
    const checkLines = getTimelineLyrics(checkSec);
    if (checkLines.length === 0) return false;
    
    const basePassBeats = (Number(checkTuple.measures) * 4) + Number(checkTuple.beats);
    const targetAbsoluteBeats = basePassBeats; 
    
    // ✅ SURGICAL FIX: Safely pull the exact math the timeline uses
    const lineDurs = timelineLineDurationsBySectionId[checkSec.id] || [];
    
    if (lineDurs.length > 0) {
      const calculatedBeatsSum = lineDurs.reduce((sum, d) => sum + d, 0);
      return calculatedBeatsSum !== targetAbsoluteBeats;
    }

    // Fallback if the component hasn't computed timeline overrides yet
    const checkSpreadMeasures = Math.floor(checkTuple.measures / checkLines.length);
    const checkRemainderMeasures = checkTuple.measures % checkLines.length;
    const checkSpreadBeats = Math.floor(checkTuple.beats / checkLines.length);
    const checkRemainderBeats = checkTuple.beats % checkLines.length;

    const calculatedBeatsSum = checkLines.reduce((sum, line, lineIndex) => {
      const lineOverride = lineOverrides?.[checkSec.type]?.[line.lineIndex];
      const measures = lineOverride?.measures ?? (checkSpreadMeasures + (lineIndex < checkRemainderMeasures ? 1 : 0));
      const beats = lineOverride?.beats ?? (checkSpreadBeats + (lineIndex < checkRemainderBeats ? 1 : 0));
      return sum + (measures * 4) + beats;
    }, 0);

    return calculatedBeatsSum !== targetAbsoluteBeats;
  });

  const isMismatched = isRealtimePreviewActive && isAnySectionMismatchedAcrossModal; 
  const isSaveDisabled = isMismatched || !hasUnsavedChanges || isDeletingSong;
  const canDeleteSong = editingSongId !== "new" && (
    activeRole === "admin" ||
    activeRole === "moderator" ||
    (activeRole === "musician" && Boolean(simulatedUserId && songCreatorId === simulatedUserId))
  );

  const midiLearn = useMidiLearn((actionId: MidiActionId, payload) => {
    if (duplicateDurationPrompt) return;
    const bpm = Math.max(1, parseInt(formTempo, 10) || 75);
    const recentScrub = midiScrubSeekRef.current;
    const currentTime = recentScrub && performance.now() - recentScrub.timestamp < 350
      ? recentScrub.time
      : ytPlayerRef.current && typeof ytPlayerRef.current.getCurrentTime === "function"
        ? ytPlayerRef.current.getCurrentTime()
        : ytCurrentTime;
    const activeChapterIndex = timelineChapters.findIndex(
      (chapter) => currentTime >= chapter.start && currentTime < chapter.end,
    );
    const activeChapter = activeChapterIndex >= 0 ? timelineChapters[activeChapterIndex] : null;
    const quarterBeatsPerMeasure = timelineMeterNumerator * (4 / timelineMeterDenominator);
    const seekToMidiTime = (time: number) => {
      const maxTime = ytDuration > 0 ? ytDuration : Number.POSITIVE_INFINITY;
      const nextTime = Math.max(0, Math.min(maxTime, time));
      setYtCurrentTime(nextTime);
      resetMetronomeAnchorForSeek(nextTime);
      if (ytPlayerRef.current && isYtPlayerReadyRef.current && typeof ytPlayerRef.current.seekTo === "function") {
        ytPlayerRef.current.seekTo(nextTime, true);
      }
      const focusedChapter = timelineChapters.find(
        (chapter) => nextTime >= chapter.start && nextTime < chapter.end,
      );
      if (focusedChapter) setPendingTimelineFocusSectionId(focusedChapter.id);
    };
    const actionDelta = payload?.delta ?? 1;

    switch (actionId) {
      case "PLAY_PAUSE":
        if (sectionModalConfig.isOpen) handleSectionModalSubmit();
        else if (isExistingSectionModalOpen) handleExistingSectionModalSubmit();
        else if (!pendingTimelineSectionType) handleTogglePlayback();
        break;
      case "MODAL_CONFIRM":
        if (sectionModalConfig.isOpen) handleSectionModalSubmit();
        else if (isExistingSectionModalOpen) handleExistingSectionModalSubmit();
        break;
      case "OPEN_ADD_SECTION": {
        const anotherModalIsOpen = isMidiMappingModalOpen || sectionModalConfig.isOpen ||
          isExistingSectionModalOpen ||
          pendingTimelineSectionType !== null || sectionAdjustmentsConfig.isOpen ||
          chordPickerConfig.isOpen || chordMode === "Keyboard" && chordTargetCoordinate !== null ||
          isImportModalOpen || isSongMetadataModalOpen || isTimelineChaptersOpen ||
          isTapBpmModalOpen || isKeyPopupOpen || isImportDiscoveryModalOpen;
        if (anotherModalIsOpen) break;
        setEditorActiveTab("timeline");
        if (activeChapter) {
          setPendingTimelineInsertionIndex(null);
          setPendingTimelineAnchorSectionId(activeChapter.id);
          setPendingTimelineSourceSectionId(activeChapter.id);
          setPendingTimelineSectionType(activeChapter.type);
        } else {
          setPendingTimelineInsertionIndex(null);
          setPendingTimelineAnchorSectionId(null);
          setPendingTimelineSourceSectionId(null);
          setSectionModalSearch("");
          setSectionModalSelected(dynamicCatalogOptions[0]?.computedId ?? null);
          setSectionModalConfig({ isOpen: true, mode: "add" });
        }
        break;
      }
      case "MODAL_OPEN_ADD_SECTION":
        if (
          editorActiveTab === "timeline" &&
          !isMidiMappingModalOpen && !sectionModalConfig.isOpen && !isExistingSectionModalOpen && !pendingTimelineSectionType &&
          !sectionAdjustmentsConfig.isOpen && !chordPickerConfig.isOpen &&
          !(chordMode === "Keyboard" && chordTargetCoordinate !== null) &&
          !isImportModalOpen && !isSongMetadataModalOpen && !isTimelineChaptersOpen &&
          !isTapBpmModalOpen && !isKeyPopupOpen && !isImportDiscoveryModalOpen
        ) timelineAddSectionButtonRef.current?.click();
        break;
      case "MODAL_INSERT_BEFORE":
      case "MODAL_INSERT_AFTER": {
        if (!pendingTimelineSectionType) break;
        const anchorIndex = formSections.findIndex((section) => section.id === pendingTimelineAnchorSectionId);
        const fallbackIndex = activeChapter
          ? formSections.findIndex((section) => section.id === activeChapter.id)
          : -1;
        const currentIndex = anchorIndex >= 0 ? anchorIndex : fallbackIndex;
        const insertionIndex = currentIndex < 0
          ? actionId === "MODAL_INSERT_BEFORE" ? 0 : formSections.length
          : currentIndex + (actionId === "MODAL_INSERT_AFTER" ? 1 : 0);
        if (pendingTimelineSourceSectionId) {
          handleDuplicateTimelineSection(pendingTimelineSourceSectionId, insertionIndex);
        } else {
          handleAddTimelineSection(pendingTimelineSectionType, insertionIndex);
        }
        setPendingTimelineSectionType(null);
        setPendingTimelineAnchorSectionId(null);
        setPendingTimelineSourceSectionId(null);
        setPendingTimelineInsertionIndex(null);
        break;
      }
      case "MODAL_CANCEL":
        setPendingTimelineSectionType(null);
        setPendingTimelineAnchorSectionId(null);
        setPendingTimelineSourceSectionId(null);
        setPendingTimelineInsertionIndex(null);
        setSectionModalConfig({ isOpen: false, mode: "add" });
        setIsExistingSectionModalOpen(false);
        break;
      case "MODAL_ADD_NEW_OR_CYCLE":
        if (pendingTimelineSectionType || isExistingSectionModalOpen) {
          setPendingTimelineSectionType(null);
          setPendingTimelineSourceSectionId(null);
          setIsExistingSectionModalOpen(false);
          setSectionModalSearch("");
          setSectionModalSelected(dynamicCatalogOptions[0]?.computedId ?? null);
          setSectionModalConfig({ isOpen: true, mode: "add" });
        } else if (sectionModalConfig.isOpen) {
          const visibleOptions = dynamicCatalogOptions.filter((option) =>
            option.computedDisplay.toLowerCase().includes(sectionModalSearch.toLowerCase()));
          if (!visibleOptions.length) break;
          const currentIndex = visibleOptions.findIndex((option) => option.computedId === sectionModalSelected);
          const nextIndex = (currentIndex + 1) % visibleOptions.length;
          setSectionModalSelected(visibleOptions[nextIndex].computedId);
        }
        break;
      case "MODAL_ADD_EXISTING_OR_CYCLE":
        if (pendingTimelineSectionType || sectionModalConfig.isOpen) {
          if (existingSectionOptions.length === 0) {
            showMidiControlFeedback("Existing Section", "None in song");
            break;
          }
          setPendingTimelineSectionType(null);
          setPendingTimelineSourceSectionId(null);
          setSectionModalConfig({ isOpen: false, mode: "add" });
          setExistingSectionModalSearch("");
          setExistingSectionModalSelected(existingSectionOptions[0].id);
          setIsExistingSectionModalOpen(true);
        } else if (isExistingSectionModalOpen) {
          const visibleOptions = existingSectionOptions.filter((option) =>
            option.label.toLowerCase().includes(existingSectionModalSearch.toLowerCase()) ||
            option.previewLine.toLowerCase().includes(existingSectionModalSearch.toLowerCase()));
          if (!visibleOptions.length) break;
          const currentIndex = visibleOptions.findIndex((option) => option.id === existingSectionModalSelected);
          const nextIndex = (currentIndex + 1) % visibleOptions.length;
          setExistingSectionModalSelected(visibleOptions[nextIndex].id);
        }
        break;
      case "STOP_RETURN":
        if (ytPlayerRef.current && typeof ytPlayerRef.current.pauseVideo === "function") {
          ytPlayerRef.current.pauseVideo();
        }
        setYtPlaying(false);
        seekToMidiTime(activeChapter?.start ?? Math.max(0, formYoutubeSyncOffset / 1000));
        break;
      case "LOOP_ACTIVE_SECTION":
        if (activeChapter) {
          setMidiLoopSectionId((current) => current === activeChapter.id ? null : activeChapter.id);
        }
        break;
      case "JOG_SCRUB": {
        const now = performance.now();
        const nextTime = getMidiScrubTime(
          currentTime,
          midiScrubSeekRef.current,
          now,
          bpm,
          timelineChapters[0]?.start ?? 0,
          timelineChapters.at(-1)?.end ?? 0,
          ytDuration > 0 ? ytDuration : Number.POSITIVE_INFINITY,
          payload?.rawValue ?? 0,
          payload?.delta,
        );
        midiScrubSeekRef.current = { time: nextTime, timestamp: now };
        setMidiSelectedLine(null);
        setPendingTimelineFocusSectionId(null);
        setYtCurrentTime(nextTime);
        resetMetronomeAnchorForSeek(nextTime);
        if (ytPlayerRef.current && isYtPlayerReadyRef.current && typeof ytPlayerRef.current.seekTo === "function") {
          ytPlayerRef.current.seekTo(nextTime, true);
        }
        setMidiScrubFollowRequest((request) => request + 1);
        showMidiControlFeedback(
          "Jog Scrub",
          payload?.delta !== undefined
            ? `${actionDelta > 0 ? "+" : ""}${(actionDelta * 0.25).toFixed(2)} beats · ${nextTime.toFixed(2)}s`
            : `${nextTime.toFixed(2)}s`,
        );
        break;
      }
      case "NUDGE_MEASURE_PREV":
      case "NUDGE_MEASURE_NEXT":
        seekToMidiTime(currentTime + (actionId === "NUDGE_MEASURE_NEXT" ? 1 : -1) * quarterBeatsPerMeasure * 60 / bpm);
        break;
      case "SELECT_SECTION_AT_PLAYHEAD":
        setPendingTimelineFocusSectionId(null);
        setMidiToggleSectionRequest({ sectionId: activeChapter?.id ?? null });
        break;
      case "LANE_SCRUB":
        setMidiLaneRequest({ rawValue: payload?.rawValue ?? 0, delta: payload?.delta });
        break;
      case "PREV_SECTION":
      case "NEXT_SECTION": {
        const nextIndex = activeChapterIndex < 0
          ? (actionId === "PREV_SECTION" ? 0 : -1)
          : activeChapterIndex + (actionId === "PREV_SECTION" ? -1 : 1);
        const target = timelineChapters[Math.max(0, Math.min(timelineChapters.length - 1, nextIndex))];
        if (target) seekToMidiTime(target.start);
        break;
      }
      case "PREV_LINE":
      case "NEXT_LINE": {
        const direction = actionId === "PREV_LINE" ? "previous" : "next";
        navigateToMidiLine(direction, currentTime);
        break;
      }
      case "ADJUST_SECTION_MEASURES":
      case "ADJUST_SECTION_BEATS":
      case "ADJUST_SECTION_REPEATS": {
        if (!activeChapter) break;
        const field = actionId === "ADJUST_SECTION_MEASURES"
          ? "measures"
          : actionId === "ADJUST_SECTION_BEATS" ? "beats" : "repeats";
        const metrics = getCentralizedMetricsTuple(activeChapter.type);
        const currentValue = Number(metrics[field]) || 0;
        const nextValue = getMidiSectionTimingValue(field, currentValue, payload?.rawValue ?? 0, quarterBeatsPerMeasure, payload?.delta);
        if (isLaterDuplicateOccurrence(activeChapter.id, activeChapter.type)) {
          handleContentTimingChange(activeChapter.id, activeChapter.type, field, nextValue);
        } else {
          recordTimelineUndo();
          handleUpdateCentralizedMetrics(activeChapter.type, field, nextValue);
        }
        showMidiControlFeedback(
          field === "measures" ? "Section Measures" : field === "beats" ? "Section Beats" : "Section Repeats",
          String(nextValue),
        );
        break;
      }
      case "ADJUST_LINE_MEASURES": {
        const selectedLine = (midiSelectedLine?.sectionId === activeChapter?.id ? midiSelectedLine : null) ?? (timelineLyricPreview
          ? {
              sectionId: timelineLyricPreview.sectionId,
              lineIndex: timelineLyricPreview.lineIndex,
              time: currentTime,
            }
          : null);
        if (!selectedLine) break;
        const section = formSections.find((item) => item.id === selectedLine.sectionId);
        if (!section) break;
        const lines = getTimelineLyrics(section);
        const lineOrdinal = lines.findIndex((line) => line.lineIndex === selectedLine.lineIndex);
        if (lineOrdinal < 0) break;
        const durations = [...(timelineLineDurationsBySectionId[section.id] ?? [])];
        if (durations.length !== lines.length) break;
        const currentBeats = durations[lineOrdinal];
        const nextBeats = adjustMidiLineBeats(currentBeats, payload?.rawValue ?? 0, payload?.delta);
        durations[lineOrdinal] = nextBeats;
        handleTimelineUpdateLineDurations(section.id, section.type, durations);
        showMidiControlFeedback(
          `Line ${lineOrdinal + 1} Duration`,
          `${Math.floor(nextBeats / 4)} measures${nextBeats % 4 ? ` + ${nextBeats % 4} beats` : ""}`,
        );
        break;
      }
      case "TAP_TO_SPLIT_LINE": {
        if (!timelineLyricPreview) break;
        const section = formSections.find((item) => item.id === timelineLyricPreview.sectionId);
        const chapter = timelineChapters.find((item) => item.id === timelineLyricPreview.sectionId);
        if (!section || !chapter) break;
        const lines = getTimelineLyrics(section);
        const durations = [...(timelineLineDurationsBySectionId[section.id] ?? [])];
        if (durations.length < 2) break;
        const beatAtPlayhead = ((currentTime - chapter.start) * bpm) / 60;
        let boundary = 0;
        let boundaryIndex = 0;
        let closestDistance = Number.POSITIVE_INFINITY;
        for (let index = 1; index < durations.length; index += 1) {
          boundary += durations[index - 1];
          const distance = Math.abs(boundary - beatAtPlayhead);
          if (distance < closestDistance) {
            closestDistance = distance;
            boundaryIndex = index;
          }
        }
        if (boundaryIndex <= 0) break;
        const pairStart = durations.slice(0, boundaryIndex - 1).reduce((sum, duration) => sum + duration, 0);
        const pairTotal = durations[boundaryIndex - 1] + durations[boundaryIndex];
        const newLeftDuration = Math.max(1, Math.min(pairTotal - 1, Math.round(beatAtPlayhead - pairStart)));
        durations[boundaryIndex - 1] = newLeftDuration;
        durations[boundaryIndex] = pairTotal - newLeftDuration;
        if (lines.length === durations.length) {
          handleTimelineUpdateLineDurations(section.id, section.type, durations);
        }
        break;
      }
      case "ADJUST_YOUTUBE_OFFSET": {
        const nextOffset = payload?.delta !== undefined
          ? formYoutubeSyncOffset + actionDelta * 25
          : Math.round(((payload?.rawValue ?? 0) / 127) * 4000) - 2000;
        handleTimelineDownbeatOffsetChange(nextOffset);
        showMidiControlFeedback("YouTube Offset", `${nextOffset} ms`);
        break;
      }
      case "ADJUST_TEMPO_BPM": {
        const nextTempo = payload?.delta !== undefined
          ? bpm + actionDelta
          : Math.round(30 + ((payload?.rawValue ?? 0) / 127) * 270);
        const clampedTempo = Math.max(30, Math.min(300, nextTempo));
        setFormTempo(String(clampedTempo));
        setHasUnsavedChanges(true);
        showMidiControlFeedback("Tempo", `${clampedTempo} BPM`);
        break;
      }
      case "BACKING_TRACK_VOLUME": {
        const volume = Math.round(((payload?.rawValue ?? 0) / 127) * 100);
        midiBackingVolumeRef.current = volume;
        setMidiBackingVolume(volume);
        showMidiControlFeedback("Backing Track", `${volume}%`);
        if (ytPlayerRef.current && typeof ytPlayerRef.current.setVolume === "function") {
          ytPlayerRef.current.setVolume(volume);
        }
        break;
      }
      case "CLICK_VOLUME": {
        const volume = ((payload?.rawValue ?? 0) / 127) * 100;
        setMidiClickVolume(volume);
        setIsMetronomeMuted(isClickVolumeMuted(volume));
        showMidiControlFeedback("Click Volume", `${volume.toFixed(1)}%`);
        break;
      }
      case "CLICK_MUTE_TOGGLE":
        setIsMetronomeMuted(!isMetronomeMuted);
        break;
      case "CLICK_SPEED_CYCLE": {
        const next = METRONOME_SPEEDS[(METRONOME_SPEEDS.indexOf(metronomeSpeed) + 1) % METRONOME_SPEEDS.length];
        lastTickedBeatRef.current = -1;
        setMetronomeSpeed(next);
        showMidiControlFeedback("Click Speed", next);
        break;
      }
      case "CLICK_PATTERN_CYCLE": {
        const next = METRONOME_PATTERNS[(METRONOME_PATTERNS.indexOf(metronomePattern) + 1) % METRONOME_PATTERNS.length];
        setMetronomePattern(next);
        showMidiControlFeedback("Click Pattern", next);
        break;
      }
      case "TIMELINE_ZOOM": {
        const pixelsPerBeat = payload?.delta !== undefined
          ? midiPixelsPerBeatRef.current + actionDelta * 1.5
          : 0.1 + ((payload?.rawValue ?? 0) / 127) * 199.9;
        const clampedPixelsPerBeat = Math.max(0.1, Math.min(200, pixelsPerBeat));
        midiPixelsPerBeatRef.current = clampedPixelsPerBeat;
        setMidiPixelsPerBeat(clampedPixelsPerBeat);
        showMidiControlFeedback("Timeline Zoom", `${clampedPixelsPerBeat.toFixed(1)} px/beat`);
        break;
      }
      case "SAVE_STRUCTURE":
        void handleCommitSongChangesToDB();
        break;
      case "UNDO_CHANGES":
        handleTimelineUndo();
        break;
      case "DELETE_ACTIVE_SECTION":
        if (activeChapter) handleTimelineRemove(activeChapter.id);
        break;
    }
  }, supabase, isMidiMappingModalOpen);

  useEffect(() => {
    midiLearn.sendFeedbackScene(
      pendingTimelineSectionType !== null,
      sectionModalConfig.isOpen || isExistingSectionModalOpen,
      midiBeatLight,
      editorActiveTab === "timeline" && !duplicateDurationPrompt,
    );
  }, [
    midiLearn.sendFeedbackScene,
    midiLearn.bindings,
    midiLearn.activeProfileId,
    midiLearn.profileDocument,
    midiLearn.outputRevision,
    editorActiveTab,
    duplicateDurationPrompt,
    midiBeatLight,
    pendingTimelineSectionType,
    sectionModalConfig.isOpen,
    isExistingSectionModalOpen,
  ]);

  if (loading) {
    return (
      <div className="h-[100dvh] w-full overflow-hidden bg-surface flex flex-col relative animate-in slide-in-from-right-full fade-in duration-300 ease-out">
        <header className="sticky top-0 z-[100] w-full flex-shrink-0 bg-surface/90 border-b border-outline-variant/30 shadow-sm">
          <div className="flex items-center justify-between px-4 md:px-8 py-3.5 w-full">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-full bg-surface-container-high animate-pulse" />
              <div className="w-48 h-5 bg-surface-container-high rounded animate-pulse" />
            </div>
            <div className="hidden md:flex items-center gap-2">
              <div className="w-24 h-7 rounded-lg bg-surface-container-high animate-pulse" />
              <div className="w-32 h-7 rounded-lg bg-surface-container-high animate-pulse" />
            </div>
          </div>
          <div className="px-4 md:px-8 flex items-center border-t border-outline-variant/30 bg-surface-container-lowest/30">
            <div className="py-4 flex gap-4 w-full">
              <div className="w-16 h-3 bg-surface-container-high rounded animate-pulse" />
              <div className="w-16 h-3 bg-surface-container-high rounded animate-pulse" />
              <div className="w-20 h-3 bg-surface-container-high rounded animate-pulse" />
            </div>
          </div>
        </header>
        <div className="flex-1 p-4 md:p-8 space-y-4">
          <div className="w-full h-[250px] bg-surface-container-low border border-outline-variant/30 rounded-2xl animate-pulse shadow-sm" />
          <div className="w-full h-[400px] bg-surface-container-low border border-outline-variant/30 rounded-2xl animate-pulse shadow-sm" />
        </div>
      </div>
    );
  }

  const canApproveCurrentSong =
    canApproveSongs &&
    editingSongId !== "new" &&
    !hasUnsavedChanges &&
    songApprovalStatus !== "approved";

  const handleApproveSong = async () => {
    if (!canApproveCurrentSong || isApprovingSong) return;
    setIsApprovingSong(true);
    try {
      const { error } = await supabase
        .from("songs")
        .update({ approval_status: "approved" })
        .eq("id", editingSongId);
      if (error) throw error;
      setSongApprovalStatus("approved");
      router.refresh();
    } catch (error) {
      console.error("Could not approve the song.", error);
      const message = error instanceof Error ? error.message : "An unexpected error occurred.";
      window.alert(`Could not approve this song: ${message}`);
    } finally {
      setIsApprovingSong(false);
    }
  };

  const handleDeleteSong = async () => {
    if (!canDeleteSong || isDeletingSong) return;
    if (!window.confirm(`Permanently delete "${formTitle || "this song"}" and its arrangement sections?`)) return;

    setIsDeletingSong(true);
    try {
      const { error } = await supabase.rpc("delete_song_with_sections", {
        p_song_id: editingSongId,
      });
      if (error) throw error;
      router.replace("/songs");
      router.refresh();
    } catch (error) {
      console.error("Could not delete the song and its sections.", error);
      const message = error instanceof Error ? error.message : "An unexpected error occurred.";
      window.alert(`Could not delete this song: ${message}`);
      setIsDeletingSong(false);
    }
  };
  
  return (
    <div 
      ref={editorContentContainerRef} 
      // ✅ SURGICAL FIX: Applied slide-in-from-right-full to match the skeleton
      className="h-[100dvh] w-full overflow-hidden bg-surface flex flex-col relative animate-in slide-in-from-right-full fade-in duration-300 ease-out"
    >

      {/* --- UNIFIED SEMANTIC STICKY HEADER --- */}
      <header className="sticky top-0 z-[100] w-full flex-shrink-0 bg-surface/90 border-b border-outline-variant/30 shadow-sm supports-[backdrop-filter]:backdrop-blur-xl">
        <div className="flex items-center justify-between px-4 md:px-8 py-3.5 w-full">
          <div className="flex items-center gap-3">
            <button type="button" onClick={handleAttemptDismissal} className="w-8 h-8 rounded-full bg-surface-container-high hover:bg-surface-bright text-on-surface-variant font-bold flex items-center justify-center transition-colors">
              <span className="material-symbols-outlined !text-[18px]">arrow_back</span>
            </button>
            <h1 className="font-black text-base md:text-lg text-on-surface tracking-tight" style={{ fontFamily: "Georgia, serif" }}>
              Modify Worship Arrangement
            </h1>
          </div>
          
         {/* Desktop Control Panel */}
          <div className="hidden md:flex items-center gap-2 select-none">
           {canDeleteSong && (
             <button
               type="button"
               disabled={isDeletingSong}
               onClick={() => void handleDeleteSong()}
               className="h-8 px-3 rounded-lg border border-error/30 bg-error/10 text-error hover:bg-error/20 disabled:opacity-50 font-black text-[11px] uppercase tracking-wider transition-colors flex items-center justify-center cursor-pointer"
               title="Delete song"
             >
               <span className="material-symbols-outlined !text-[15px] mr-1">delete</span>
               {isDeletingSong ? "Deleting…" : "Delete"}
             </button>
           )}
           {editorActiveTab === "content" && (
              <>
                <button type="button" onClick={handleOpenImportModal} className="px-3 py-1.5 text-[11px] font-black text-primary bg-primary-container/20 border border-primary/20 hover:bg-primary-container/40 rounded-lg shadow-sm flex items-center transition-colors">
                  <span className="material-symbols-outlined !text-[14px] mr-1">download</span> Import Raw
                </button>
                <button type="button" onClick={() => { const nextState = !isRealtimePreviewActive; setIsRealtimePreviewActive(nextState); if (!nextState) { setChordMode("Off"); setIsAddNotesModeActive(false); } }} className={`px-3 py-1.5 text-[11px] font-black rounded-lg border transition-all flex items-center ${isRealtimePreviewActive ? 'bg-primary border-primary/50 text-on-primary shadow-md' : 'bg-surface-container border-outline-variant/30 text-on-surface-variant'}`}>
                  <span className="material-symbols-outlined !text-[14px] mr-1">{isRealtimePreviewActive ? 'visibility_off' : 'visibility'}</span> 
                  {isRealtimePreviewActive ? "Hide Preview" : "Show Preview"}
                </button>
          
                <button type="button" disabled={!isRealtimePreviewActive} onClick={cycleChordMode} className={`px-3 py-1.5 text-[11px] font-black rounded-lg border transition-all disabled:opacity-40 min-w-[110px] flex items-center ${chordMode !== "Off" ? 'bg-secondary border-secondary/50 text-on-secondary shadow-md' : 'bg-surface-container border-outline-variant/30 text-on-surface-variant'}`}> 
                  <span className="material-symbols-outlined !text-[14px] mr-1">music_note</span>
                  Chords: {chordMode}
                </button>
                
                <button type="button" disabled={!isRealtimePreviewActive} onClick={() => { setIsAddNotesModeActive(!isAddNotesModeActive); setChordMode("Off"); }} className={`px-3 py-1.5 text-[11px] font-black rounded-lg border transition-all disabled:opacity-40 flex items-center ${isAddNotesModeActive ? 'bg-purple-500 border-purple-400/50 text-white shadow-md' : 'bg-surface-container border-outline-variant/30 text-on-surface-variant'}`}>
                  <span className="material-symbols-outlined !text-[14px] mr-1">edit_note</span> Add Notes 
                </button>
              </>
            )}

            <div className="w-px h-6 bg-outline-variant/30 mx-1" />
            {canSaveSong && (
              <button
                type="button"
                disabled={isMismatched ? true : canApproveCurrentSong ? (isApprovingSong || isDeletingSong) : isSaveDisabled}
                className={`h-8 px-4 rounded-lg font-black text-[11px] uppercase tracking-wider transition-all flex items-center justify-center ${
                  isMismatched
                    ? "bg-surface-container-high text-on-surface-variant border border-outline-variant/30 cursor-not-allowed opacity-80"
                    : canApproveCurrentSong
                      ? "bg-emerald-500 hover:bg-emerald-600 text-white shadow-md cursor-pointer disabled:opacity-50"
                      : isSaveDisabled
                        ? "bg-surface-container-high text-on-surface-variant border border-outline-variant/30 cursor-not-allowed opacity-80"
                        : "bg-primary hover:bg-primary/90 text-on-primary shadow-md cursor-pointer"
                }`}
                onClick={() => {
                  if (canApproveCurrentSong) {
                    void handleApproveSong();
                  } else {
                    void handleCommitSongChangesToDB();
                  }
                }}
              >
                {isMismatched ? (
                  <><span className="material-symbols-outlined !text-[14px] mr-1">lock</span> Mismatch</>
                ) : canApproveCurrentSong ? (
                  <><span className="material-symbols-outlined !text-[15px] mr-1">check_circle</span> {isApprovingSong ? "Approving…" : "Approve"}</>
                ) : !hasUnsavedChanges ? (
                  "Saved"
                ) : (
                  "Save"
                )}
              </button>
            )}
          </div>
        </div>

        <nav className="flex flex-col select-none w-full border-t border-outline-variant/30">
          <div className="px-4 md:px-8 flex justify-between items-center bg-surface-container-lowest/30">
            <div className="flex gap-4 text-xs font-bold">
              {(["details", "content", "timeline"] as const).map(tab => (
                <button key={tab} type="button" onClick={() => handleEditorTabChange(tab)} className={`py-3 capitalize tracking-wide transition-all border-b-2 font-black ${editorActiveTab === tab ? 'border-primary text-primary' : 'border-transparent text-on-surface-variant hover:text-on-surface'}`}>{tab}</button>
              ))}
            </div>

            <div className="md:hidden flex items-center gap-1.5 py-1.5">
              {canDeleteSong && (
                <button
                  type="button"
                  disabled={isDeletingSong}
                  onClick={() => void handleDeleteSong()}
                  className="h-8 w-8 rounded-md border border-error/30 bg-error/10 text-error disabled:opacity-50 flex items-center justify-center shrink-0"
                  title="Delete song"
                  aria-label="Delete song"
                >
                  <span className="material-symbols-outlined !text-[16px] leading-none">delete</span>
                </button>
              )}
              {canSaveSong && (
                <button
                  type="button"
                  disabled={isMismatched ? true : canApproveCurrentSong ? (isApprovingSong || isDeletingSong) : isSaveDisabled}
                  className={`h-8 px-3 rounded-md font-black text-[9px] uppercase tracking-wider transition-all shadow-sm flex items-center justify-center gap-1 shrink-0 ${
                    isMismatched
                      ? "bg-surface-container-high text-on-surface-variant border border-outline-variant/30 cursor-not-allowed"
                      : canApproveCurrentSong
                        ? "bg-emerald-500 hover:bg-emerald-600 text-white cursor-pointer disabled:opacity-50"
                        : isSaveDisabled
                          ? "bg-surface-container-high text-on-surface-variant border border-outline-variant/30 cursor-not-allowed"
                          : "bg-primary hover:bg-primary/90 text-on-primary cursor-pointer"
                  }`}
                  onClick={() => {
                    if (canApproveCurrentSong) {
                      void handleApproveSong();
                    } else {
                      void handleCommitSongChangesToDB();
                    }
                  }}
                >
                  {isMismatched ? (
                    "Error"
                  ) : canApproveCurrentSong ? (
                    <>
                      <span className="material-symbols-outlined !text-[13px] leading-none">check_circle</span>
                      {isApprovingSong ? "…" : "Approve"}
                    </>
                  ) : !hasUnsavedChanges ? (
                    "Saved"
                  ) : (
                    "Save"
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Mobile Quick Action Action Row */}
          {editorActiveTab === "content" && (
            <div className="w-full bg-surface-container p-2 flex items-center gap-1.5 overflow-x-auto overflow-y-hidden flex-nowrap scrollbar-none border-t border-outline-variant/30 md:hidden">
              <button type="button" onClick={handleOpenImportModal} className="px-2.5 py-1.5 bg-surface-container-low border border-outline-variant/30 rounded-md text-[9px] font-black uppercase tracking-wider text-on-surface shrink-0 shadow-sm flex items-center">
                <span className="material-symbols-outlined !text-[14px] mr-1">download</span> Import
              </button>
              <button type="button" onClick={() => { const nextState = !isRealtimePreviewActive; setIsRealtimePreviewActive(nextState); if (!nextState) { setChordMode("Off"); setIsAddNotesModeActive(false); } }} className={`px-2.5 py-1.5 rounded-md text-[9px] font-black uppercase tracking-wider shrink-0 border shadow-sm transition-colors flex items-center ${isRealtimePreviewActive ? 'bg-primary border-primary/50 text-on-primary' : 'bg-surface-container-low border-outline-variant/30 text-on-surface'}`}>
                <span className="material-symbols-outlined !text-[14px] mr-1">{isRealtimePreviewActive ? 'visibility_off' : 'visibility'}</span> 
                {isRealtimePreviewActive ? "Hide Live" : "Preview"}
              </button>
              <button type="button" disabled={!isRealtimePreviewActive} onClick={cycleChordMode} className={`px-2.5 py-1.5 rounded-md text-[9px] font-black uppercase tracking-wider shrink-0 border transition-all disabled:opacity-40 flex items-center ${chordMode !== "Off" ? 'bg-secondary border-secondary/50 text-on-secondary shadow-sm' : 'bg-surface-container-low border-outline-variant/30 text-on-surface'}`}>
                <span className="material-symbols-outlined !text-[14px] mr-1">music_note</span>
                {chordMode === "Off" ? "Chords" : `Mode: ${chordMode}`}
              </button>
              <button type="button" disabled={!isRealtimePreviewActive} onClick={() => { setIsAddNotesModeActive(!isAddNotesModeActive); setChordMode("Off"); }} className={`px-2.5 py-1.5 rounded-md text-[9px] font-black uppercase tracking-wider shrink-0 border transition-all disabled:opacity-40 flex items-center ${isAddNotesModeActive ? 'bg-purple-500 border-purple-400/50 text-white shadow-sm' : 'bg-surface-container-low border-outline-variant/30 text-on-surface'}`}>
                <span className="material-symbols-outlined !text-[14px] mr-1">edit_note</span> Note Rows
              </button>
            </div>
          )}
        </nav>
      </header>

      {/* FULL-BLEED WORKSPACE CANVAS */}
      <div 
        className={`flex-1 min-w-0 overflow-y-auto p-4 md:p-8 custom-scrollbar space-y-3 w-full ${(youtubeVideoId || hasLocalStems) ? 'pb-40 md:pb-24' : 'pb-24 md:pb-12'}`}
        onScroll={handleCanvasScroll}
      >
        {editorActiveTab === "details" && (
          <div className="w-full animate-in fade-in">
            <div className="bg-surface-container-lowest p-4 md:p-6 rounded-xl md:rounded-2xl border border-outline-variant/30 space-y-4 shadow-sm">
              <div className="relative">
                <label className="text-[9px] font-black text-on-surface-variant uppercase tracking-widest block mb-1">Track Title Signature *</label>
                <input type="text" value={formTitle} onFocus={() => setIsTitleDropdownFocused(true)} onBlur={() => setTimeout(() => setIsTitleDropdownFocused(false), 200)} onChange={e => { setHasUnsavedChanges(true); setFormTitle(e.target.value); }} className="w-full border border-outline-variant/30 focus:border-primary rounded-xl p-2.5 text-xs font-bold text-on-surface bg-surface-container outline-none transition-all" placeholder="e.g. Washed" />
                {isTitleDropdownFocused && filteredTitleSuggestions.length > 0 && (
                  <div className="absolute top-full left-0 right-0 mt-1 bg-surface-container-high border border-outline-variant/50 rounded-xl max-h-48 overflow-y-auto z-[3000] shadow-xl custom-scrollbar">
                    {filteredTitleSuggestions.map(song => (
                      <button key={song.id} type="button" className="w-full px-3 py-2 text-left block border-b border-outline-variant/30 last:border-0 hover:bg-surface-bright transition-colors" onClick={() => { setHasUnsavedChanges(true); setFormTitle(song.title); if (song.artist && song.artist !== "Unknown Artist") setFormArtist(song.artist); }}>
                        <div className="text-xs font-bold text-on-surface">{song.title}</div>
                        <div className="text-[9px] font-bold text-on-surface-variant">{song.artist}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[9px] font-black text-on-surface-variant uppercase tracking-widest block mb-1">BPM Tempo Count</label>
                  <div className="relative flex items-center">
                    <input type="number" value={formTempo} className="w-full border border-outline-variant/30 focus:border-primary rounded-xl p-2.5 text-xs outline-none pr-28 bg-surface-container text-on-surface" onChange={e => { setHasUnsavedChanges(true); setFormTempo(e.target.value); }} />
                    <div className="absolute right-1.5 flex items-center gap-1">
                      <button type="button" onClick={handleSongMetadataLookup} disabled={isSongMetadataLoading} title="Find BPM and key from SongBPM" aria-label="Find BPM and key" className="flex items-center gap-1 rounded-lg bg-primary/10 px-2 py-1.5 text-primary hover:bg-primary/20 disabled:opacity-50">
                        <span className="material-symbols-outlined !text-[14px]">search</span>
                        <span className="text-[8px] font-black uppercase tracking-wide">Find</span>
                      </button>
                      <button type="button" onClick={() => { setTapTimestamps([]); setIsTapBpmModalOpen(true); }} className="rounded-lg bg-surface-container-highest px-3 py-1.5 text-[9px] font-black uppercase tracking-wider text-on-surface shadow-sm transition-colors hover:bg-surface-bright">TAP</button>
                    </div>
                  </div>
                </div>
                <div>
                  <label className="text-[9px] font-black text-on-surface-variant uppercase tracking-widest block mb-1">Original Target Key Signature *</label>
                  <button type="button" onClick={() => handleOpenKeySelectionPopup()} className={`w-full border focus:border-primary rounded-xl p-2.5 text-xs font-bold text-left flex justify-between items-center outline-none transition-colors ${formKey ? 'border-outline-variant/30 text-on-surface bg-surface-container' : 'border-error/50 bg-error/10 text-error'}`}>
                    <span>{formKey ? `Key of ${formKey}` : "Required: Select Key"}</span>
                    <span className="text-[10px] opacity-70">▼</span>
                  </button>
                </div>
              </div>
              
              <div className="relative">
                <label className="text-[9px] font-black text-on-surface-variant uppercase tracking-widest block mb-1">Artist / Author Label Signature *</label>
                <input type="text" value={formArtist} onFocus={() => setIsArtistDropdownFocused(true)} onBlur={() => setTimeout(() => setIsArtistDropdownFocused(false), 200)} onChange={e => { setHasUnsavedChanges(true); setFormArtist(e.target.value); }} className="w-full border border-outline-variant/30 focus:border-primary rounded-xl p-2.5 text-xs font-bold text-on-surface bg-surface-container outline-none transition-all" placeholder="e.g. Hillsong Worship" />
                {isArtistDropdownFocused && filteredArtistSuggestions.length > 0 && (
                  <div className="absolute top-full left-0 right-0 mt-1 bg-surface-container-high border border-outline-variant/50 rounded-xl max-h-36 overflow-y-auto z-[3000] shadow-xl custom-scrollbar">
                    {filteredArtistSuggestions.map(artist => (
                      <button key={artist} type="button" className="w-full px-3 py-2 text-left text-xs font-bold block border-b border-outline-variant/30 last:border-0 hover:bg-surface-bright transition-colors text-on-surface" onClick={() => { setHasUnsavedChanges(true); setFormArtist(artist); }}>{artist}</button>
                    ))}
                  </div>
                )}
              </div>
              <div className="relative">
                <label className="text-[9px] font-black text-on-surface-variant uppercase tracking-wider block mb-1">Themes / Set Categories</label>
                <div className="w-full border-outline-variant/30 border rounded-xl p-1.5 bg-surface-container flex flex-wrap gap-1.5 items-center shadow-inner">
                  {formThemes.map(tag => <span key={tag} className="px-2.5 py-0.5 bg-surface-container-highest text-on-surface border border-outline-variant/30 rounded-lg text-[10px] font-bold flex items-center gap-1">{tag}<button type="button" className="text-[9px] text-on-surface-variant hover:text-error transition-colors" onClick={() => { setHasUnsavedChanges(true); setFormThemes(prev => prev.filter(t => t !== tag)); }}>✕</button></span>)}
                  <input type="text" value={themeInputSearchValue} onFocus={() => setIsThemeDropdownFocused(true)} onBlur={() => setTimeout(() => setIsThemeDropdownFocused(false), 200)} placeholder="Add themes..." className="flex-1 bg-transparent border-0 outline-none text-xs font-bold p-1 text-on-surface" onChange={e => setThemeInputSearchValue(e.target.value)} />
                </div>
                {isThemeDropdownFocused && filteredThemeCatalogSuggestions.length > 0 && (
                  <div className="absolute top-full left-0 right-0 mt-0.5 bg-surface-container-high border border-outline-variant/50 rounded-xl max-h-36 overflow-y-auto z-[3000] shadow-xl">{filteredThemeCatalogSuggestions.map(th => <button key={th} type="button" className="w-full px-3 py-2 text-left text-xs font-bold block border-b border-outline-variant/30 text-on-surface hover:bg-surface-bright" onClick={() => { setHasUnsavedChanges(true); setFormThemes([...formThemes, th]); setThemeInputSearchValue(""); }}>{th}</button>)}</div>
                )}
              </div>
              <div className="rounded-xl border border-outline-variant/30 bg-surface-container p-3">
                <div className="grid gap-3">
                  <div>
                    <label htmlFor="song-visibility" className="text-[10px] font-black uppercase tracking-widest text-on-surface">Song Availability</label>
                    <p className="mt-1 text-[10px] leading-relaxed text-on-surface-variant">
                      {formVisibilityScope === "global"
                        ? "Global songs appear in every workspace's shared library. Approval status and review rules still apply."
                        : "Choose the workspaces whose members can access this song."}
                    </p>
                  </div>
                  <select
                    id="song-visibility"
                    value={formVisibilityScope}
                    disabled={editingSongId !== "new" && songCreatorId !== simulatedUserId && activeRole !== "admin" && activeRole !== "moderator"}
                    onChange={(event) => {
                      const nextScope = event.target.value as "workspace" | "global";
                      if (nextScope === formVisibilityScope) return;
                      setFormVisibilityScope(nextScope);
                      if (nextScope === "workspace" && selectedWorkspaceIds.length === 0) {
                        const defaultWorkspaceId = userTeamId || primaryTeamId || availableWorkspaces[0]?.id;
                        if (defaultWorkspaceId && availableWorkspaces.some((workspace) => workspace.id === defaultWorkspaceId)) {
                          setSelectedWorkspaceIds([defaultWorkspaceId]);
                        }
                      }
                      setHasUnsavedChanges(true);
                    }}
                    className="w-full rounded-lg border border-outline-variant/40 bg-surface-container-lowest px-3 py-2 text-xs font-bold text-on-surface outline-none focus:border-primary disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <option value="workspace">Selected workspaces</option>
                    <option value="global">Global library</option>
                  </select>

                  {formVisibilityScope === "workspace" && (
                    <details className="group relative">
                      <summary
                        aria-label="Choose workspaces for this song"
                        className="flex cursor-pointer list-none items-center justify-between rounded-lg border border-outline-variant/40 bg-surface-container-lowest px-3 py-2 text-xs font-bold text-on-surface"
                      >
                        <span>
                          {selectedWorkspaceIds.length
                            ? `${selectedWorkspaceIds.length} workspace${selectedWorkspaceIds.length === 1 ? "" : "s"} selected`
                            : "Select workspaces"}
                        </span>
                        <span className="material-symbols-outlined text-base transition-transform group-open:rotate-180">expand_more</span>
                      </summary>
                      <div className="absolute left-0 right-0 top-full z-[3000] mt-1 max-h-56 overflow-y-auto rounded-xl border border-outline-variant/40 bg-surface-container-high p-2 shadow-xl">
                        {!workspaceOptionsLoaded && !workspaceLoadError && (
                          <p className="px-2 py-2 text-[10px] text-on-surface-variant">Loading your workspace memberships…</p>
                        )}
                        {workspaceLoadError && (
                          <p role="alert" className="px-2 py-2 text-[10px] font-bold text-error">{workspaceLoadError}</p>
                        )}
                        {workspaceOptionsLoaded && availableWorkspaces.length === 0 && (
                          <p className="px-2 py-2 text-[10px] text-on-surface-variant">No workspace memberships were found.</p>
                        )}
                        {availableWorkspaces.map((workspace) => (
                          <label key={workspace.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-xs text-on-surface hover:bg-surface-container-highest">
                            <input
                              type="checkbox"
                              checked={selectedWorkspaceIds.includes(workspace.id)}
                              disabled={!workspaceOptionsLoaded || (editingSongId !== "new" && songCreatorId !== simulatedUserId && activeRole !== "admin" && activeRole !== "moderator")}
                              onChange={(event) => {
                                setSelectedWorkspaceIds((current) => event.target.checked
                                  ? Array.from(new Set([...current, workspace.id]))
                                  : current.filter((id) => id !== workspace.id));
                                setHasUnsavedChanges(true);
                              }}
                              className="accent-primary"
                            />
                            <span>{workspace.name}</span>
                            {workspace.id === (userTeamId || primaryTeamId) && (
                              <span className="ml-auto text-[9px] font-bold uppercase tracking-wide text-primary">Current</span>
                            )}
                          </label>
                        ))}
                      </div>
                    </details>
                  )}
                  {formVisibilityScope === "workspace" && selectedWorkspaceIds.length === 0 && (
                    <p className="text-[10px] font-bold text-error">Select at least one workspace.</p>
                  )}
                </div>
              </div>
              <div className="pt-4 mt-2 border-t border-outline-variant/30 space-y-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-error/10 text-error flex items-center justify-center font-black text-xs shrink-0 shadow-inner">
                    <span className="material-symbols-outlined !text-[18px]">play_arrow</span>
                  </div>
                  <div>
                    <h4 className="text-[13px] font-black text-on-surface tracking-tight">YouTube Live Sync Engine</h4>
                    <p className="text-[10px] font-bold text-on-surface-variant leading-tight">Lock the stage metronome to an absolute master track.</p>
                  </div>
                </div>

                <div className="flex items-center justify-between bg-surface-container-low p-3 rounded-xl border border-outline-variant/30 shadow-sm transition-all">
                  <div className="pr-4">
                    <span className="text-[11px] font-black text-on-surface uppercase tracking-widest block mb-0.5">Performance Ready</span>
                    <p className="text-[9px] font-bold text-on-surface-variant leading-tight">Toggle this ON to badge this track as Stage-Ready when the offset and chords are perfectly synced.</p>
                  </div>
                  <button 
                    type="button" 
                    onClick={() => { setHasUnsavedChanges(true); setFormIsYoutubeSyncValidated(!formIsYoutubeSyncValidated); }} 
                    className={`w-12 h-6 rounded-full flex items-center p-1 transition-colors shadow-inner shrink-0 ${formIsYoutubeSyncValidated ? 'bg-emerald-500' : 'bg-surface-container-highest border border-outline-variant/30'}`}
                  >
                    <div className={`w-4 h-4 bg-white rounded-full shadow-sm transition-transform ${formIsYoutubeSyncValidated ? 'translate-x-6' : 'translate-x-0'}`} />
                  </button>
                </div>

                <div className="space-y-3">
                  <div className="relative">
                    <label className="text-[9px] font-black text-on-surface-variant uppercase tracking-widest block mb-1">Source URL</label>
                    <input 
                      type="text" 
                      value={formYoutubeUrl} 
                      onChange={e => { youtubeDuplicateCheckControllerRef.current?.abort(); setHasUnsavedChanges(true); setYoutubeDuplicateCheck({ status: "idle", title: null, songId: null, visibility: null, message: null }); setFormYoutubeUrl(e.target.value); }} 
                      onBlur={() => void checkYoutubeDuplicate()}
                      className={`w-full border focus:border-error rounded-xl p-2.5 text-xs font-bold text-on-surface outline-none transition-all ${formYoutubeUrl && !youtubeVideoId ? 'border-error/50 bg-error/10' : 'border-outline-variant/30 bg-surface-container'}`} 
                      placeholder="https://youtu.be/..." 
                    />
                    {formYoutubeUrl && !youtubeVideoId && <span className="text-[9px] font-bold text-error absolute top-1 right-2">Invalid Link</span>}
                  </div>
                  {youtubeDuplicateCheck.status === "checking" && (
                    <p role="status" className="text-xs text-on-surface-variant">Checking whether this video is already used…</p>
                  )}
                  {youtubeDuplicateCheck.status === "clear" && (
                    <p role="status" className="text-xs text-emerald-500">No other song currently uses this YouTube video.</p>
                  )}
                  {youtubeDuplicateCheck.status === "duplicate" && (
                    <div className="rounded-xl border border-secondary/30 bg-secondary/5 p-3 text-xs text-on-surface">
                      <p className="font-bold">Another song already uses this video.</p>
                      <p className="mt-1 text-on-surface-variant">
                        {youtubeDuplicateCheck.title
                          ? `Existing ${youtubeDuplicateCheck.visibility === "global" ? "global" : "workspace"} song: ${youtubeDuplicateCheck.title}.`
                          : "The existing song is not available in your workspace, so its details are hidden."}
                        {" "}You can still save this song as a separate variant, such as a medley.
                      </p>
                      {youtubeDuplicateCheck.songId && (
                        <a href={toAppPath(`/songs/${youtubeDuplicateCheck.songId}`)} className="mt-2 inline-block font-bold text-secondary underline">
                          Open existing song
                        </a>
                      )}
                    </div>
                  )}
                  {youtubeDuplicateCheck.status === "error" && (
                    <p role="alert" className="text-xs text-error">
                      {youtubeDuplicateCheck.message} You can retry by leaving the URL field again.
                    </p>
                  )}

                  {/* MULTITRACK STEMS & AUDIO PREVIEW SOURCE SWITCHER (Mirrors md-live) */}
                  <div className="pt-3 border-t border-outline-variant/25 space-y-3">
                    <div className="flex items-center gap-1 bg-surface-container p-1 rounded-2xl border border-outline-variant/30">
                      <button
                        type="button"
                        disabled={stemChannels.length === 0 && !hasLocalStems}
                        onClick={() => {
                          switchAudioSource("local");
                          if (hasLocalStems && !ytPlaying) {
                            handleTogglePlayback();
                          }
                        }}
                        className={`flex-1 py-2.5 px-3 rounded-xl text-[10px] font-black uppercase tracking-wider cursor-pointer transition-all disabled:opacity-45 disabled:cursor-not-allowed ${
                          audioSource === "local"
                            ? "bg-[#2563eb] text-white shadow-[0_0_16px_rgba(37,99,235,0.4)]"
                            : "text-on-surface-variant hover:text-on-surface"
                        }`}
                      >
                        Local / Stems ({stemChannels.length})
                      </button>                      <button
                        type="button"
                        onClick={() =>
                          isOnline ? switchAudioSource("youtube") : openNoConnectionModal("YouTube playback")
                        }
                        className={`flex-1 py-2.5 px-3 rounded-xl text-[10px] font-black uppercase tracking-wider cursor-pointer transition-all ${
                          audioSource === "youtube"
                            ? "bg-[#2563eb] text-white shadow-[0_0_16px_rgba(37,99,235,0.4)]"
                            : "text-on-surface-variant hover:text-on-surface"
                        }`}
                      >
                        YouTube Backing
                      </button>
                    </div>

                    {/* Hidden File & Fallback Folder Inputs */}
                    <input
                      ref={folderFallbackInputRef}
                      type="file"
                      multiple
                      // @ts-expect-error webkitdirectory is supported on Safari/Chromium mobile & desktop pickers
                      webkitdirectory=""
                      directory=""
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
                        void ingestAudioFilesForSong(files);
                      }}
                    />

                    {/* Stems / ZIP + Linked Folder + Google Drive Action Buttons */}
                    <div className="flex flex-wrap items-center gap-2">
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
                        className={`px-3.5 py-2.5 rounded-2xl border text-[10px] font-black uppercase tracking-wider flex items-center gap-2 cursor-pointer transition-all active:scale-95 disabled:opacity-40 ${
                          folderState === "ready"
                            ? "bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-400/45 text-emerald-400"
                            : "bg-surface-container-high hover:bg-surface-bright border-outline-variant/30 text-primary"
                        }`}
                      >
                        <span className="material-symbols-outlined !text-[17px]">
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
                          className="px-3.5 py-2.5 rounded-2xl bg-surface-container-high hover:bg-surface-bright border border-outline-variant/30 text-[10px] font-black uppercase tracking-wider text-on-surface flex items-center gap-2 cursor-pointer transition-all active:scale-95 disabled:opacity-40"
                        >
                          <span className="material-symbols-outlined !text-[17px] text-emerald-400">folder</span>
                          <span className="max-w-[140px] truncate">{folderName || "Stems"}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={stemsBusy}
                        onClick={() => void handleOpenGoogleDriveStems(false)}
                        className="px-4 py-2.5 rounded-2xl bg-[#1e2942] hover:bg-[#253556] border border-[#3b82f6]/30 text-[10px] font-black uppercase tracking-wider text-white flex items-center gap-2 cursor-pointer transition-all active:scale-95 disabled:opacity-40"
                      >
                        <span className="material-symbols-outlined !text-[17px] text-[#7bd0ff]">cloud_download</span>
                        <span>Google Drive</span>
                      </button>
                    </div>

                    {stemsBusy && (
                      <div className="text-xs font-bold text-primary bg-surface-container px-3 py-2 rounded-xl border border-primary/25">
                        Loading and decoding multitrack stems...
                      </div>
                    )}
                    {stemsStatus && !stemsError && (
                      <div className="text-xs font-bold text-emerald-400 bg-emerald-500/10 px-3 py-2 rounded-xl border border-emerald-400/25">
                        {stemsStatus}
                      </div>
                    )}
                    {stemsError && (
                      <div className="text-xs font-bold text-error bg-error/10 px-3 py-2 rounded-xl border border-error/30">
                        {stemsError}
                      </div>
                    )}

                    {/* Loaded Stems Mixer & Role Assignment */}
                    {stemChannels.length > 0 && (
                      <div className="rounded-2xl border border-outline-variant/30 bg-surface-container p-3 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-black uppercase tracking-widest text-on-surface">
                            Loaded Stems ({stemChannels.length})
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              switchAudioSource("local");
                              handleTogglePlayback();
                            }}
                            className="px-3 py-1 rounded-lg bg-[#2563eb] hover:bg-blue-500 text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1 cursor-pointer active:scale-95"
                          >
                            <span className="material-symbols-outlined !text-[14px]">
                              {audioSource === "local" && ytPlaying ? "pause" : "play_arrow"}
                            </span>
                            <span>{audioSource === "local" && ytPlaying ? "Pause Stems" : "Preview Stems"}</span>
                          </button>
                        </div>

                        {/* Compact Stem Slot Mixer */}
                        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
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
                                className={`bg-surface-container-low border rounded-xl p-2 flex flex-col items-center gap-1.5 ${
                                  hasSlotStems ? "border-outline-variant/40" : "border-outline-variant/15 opacity-50"
                                }`}
                              >
                                <span className="text-[9px] font-black tracking-wider uppercase text-on-surface truncate max-w-full">
                                  {group.label}
                                </span>
                                <span className="text-[9px] font-mono font-bold text-on-surface-variant tabular-nums">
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
                                  className="w-full accent-[#2563eb] h-1.5 bg-surface-container-highest rounded-lg cursor-pointer disabled:opacity-40"
                                />
                                <div className="flex items-center gap-1 w-full">
                                  <button
                                    type="button"
                                    disabled={!hasSlotStems}
                                    onClick={() => updateStemSlotMix(group.slot, "mute")}
                                    className={`flex-1 py-0.5 rounded text-[9px] font-black uppercase cursor-pointer disabled:opacity-40 ${
                                      muted ? "bg-error text-white" : "bg-surface-container-highest text-on-surface-variant"
                                    }`}
                                  >
                                    M
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!hasSlotStems}
                                    onClick={() => updateStemSlotMix(group.slot, "solo")}
                                    className={`flex-1 py-0.5 rounded text-[9px] font-black uppercase cursor-pointer disabled:opacity-40 ${
                                      solo ? "bg-amber-400 text-zinc-950" : "bg-surface-container-highest text-on-surface-variant"
                                    }`}
                                  >
                                    S
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Individual Stem Files List (Collapsible) */}
                        <details className="group rounded-xl border border-outline-variant/25 bg-surface-container-low overflow-hidden">
                          <summary className="flex items-center justify-between gap-2 px-3 py-2 text-[10px] font-black uppercase tracking-wider text-on-surface-variant hover:text-on-surface cursor-pointer list-none select-none">
                            <span>Stem Files ({stemChannels.length})</span>
                            <span className="material-symbols-outlined !text-[16px] transition-transform group-open:rotate-180">
                              expand_more
                            </span>
                          </summary>
                          <div className="divide-y divide-outline-variant/20 border-t border-outline-variant/20">
                          {stemChannels.map((ch) => (
                            <div key={ch.stem.stemId} className="flex items-center justify-between gap-2 px-3 py-2">
                              <span className="text-xs font-bold text-on-surface truncate flex-1">{ch.stem.label}</span>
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
                                className="bg-surface-container border border-outline-variant/30 rounded-lg px-2 py-1 text-[10px] font-bold text-primary outline-none cursor-pointer"
                              >
                                {EDITOR_STEM_ROLE_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}                                  </option>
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
                                  await reloadEditorStems(stemFolderHandleRef.current, rev);
                                }}
                                className="w-7 h-7 rounded-lg bg-error/15 text-error hover:bg-error hover:text-white flex items-center justify-center cursor-pointer text-xs font-bold"
                                title="Remove Stem"
                              >
                                ✕
                              </button>
                            </div>
                          ))}
                          </div>
                        </details>
                      </div>
                    )}                  </div>

                </div>
              </div>
            </div>
          </div>
        )}

        {/* CONTENT TAB LAYER PANEL */}
        {editorActiveTab === "content" && (
          <div className="w-full space-y-3 pb-6 animate-in fade-in">
            <div className="space-y-3">
              {formSections.map((sec) => {
                const isSpacerSection = sec.type.toLowerCase().startsWith("spacer");
                const spacerDurationBeats = timelineDurationOverrides[sec.id] ?? getDefaultTimelineDuration(sec.type);
                const quarterBeatsPerBar = timelineMeterNumerator * (4 / timelineMeterDenominator);
                const timingTuple = isSpacerSection
                  ? {
                      measures: Math.floor(spacerDurationBeats / 4),
                      beats: Number((spacerDurationBeats % 4).toFixed(3)),
                      repeats: 0,
                      head_m: 0,
                      tail_m: 0,
                    }
                  : getCentralizedMetricsTuple(sec.type);
                const linesRaw = sec.content === "" ? [""] : sec.content.split("\n");
                const processedLines = linesRaw.map((line) => {
                  return {
                    rawText: line,
                    cleanText: line.replace(/\[[^\]]+\]/g, "").replace(/\{[^\}]+\}/g, "").trim()
                  };
                });

                const lyricLineIndices = processedLines.reduce<number[]>((indices, line, lineIndex) => {
                  if (line.cleanText.length > 0) indices.push(lineIndex);
                  return indices;
                }, []);
                const totalLines = lyricLineIndices.length;
                const sectionRepeats = timingTuple.repeats || 0;
                const masterTotalAbsoluteBeats = (timingTuple.measures * 4) + timingTuple.beats;

                const autoSpreadMeasures = totalLines > 0 ? Math.floor(timingTuple.measures / totalLines) : 0;
                const remainderMeasures = totalLines > 0 ? timingTuple.measures % totalLines : 0;
                const autoSpreadBeats = totalLines > 0 ? Math.floor(timingTuple.beats / totalLines) : 0;
                const remainderBeats = totalLines > 0 ? timingTuple.beats % totalLines : 0;

                const currentLinesMetrics = processedLines.map((line, lIdx) => {
                  if (!line.cleanText) return { measures: 0, beats: 0 };
                  const lineOrdinal = lyricLineIndices.indexOf(lIdx);
                  const explicitOverride = lineOverrides?.[sec.type]?.[lIdx];
                  if (explicitOverride) return explicitOverride;
                  return {
                    measures: autoSpreadMeasures + (lineOrdinal < remainderMeasures ? 1 : 0),
                    beats: autoSpreadBeats + (lineOrdinal < remainderBeats ? 1 : 0)
                  };
                });

                const totalManualLineMeasures = currentLinesMetrics.reduce((sum, l) => sum + l.measures, 0);
                const totalManualLineBeats = currentLinesMetrics.reduce((sum, l) => sum + l.beats, 0);
                const totalManualAbsoluteBeats = (totalManualLineMeasures * 4) + totalManualLineBeats;
                const isSectionMismatched = totalLines > 0 && totalManualAbsoluteBeats !== masterTotalAbsoluteBeats;

                return (
                  <div id={`song-content-section-${sec.id}`} key={sec.id} className={`border rounded-xl p-3.5 space-y-2 relative transition-all shadow-sm ${isRealtimePreviewActive && isSectionMismatched ? "bg-error/10 border-error/30 ring-4 ring-error/5" : "bg-surface-container-low border-outline-variant/30"}`}>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex flex-wrap items-center gap-1.5 w-full justify-between sm:justify-start">
                        
                        <div className="flex items-center gap-2">
                          <button 
                            type="button" 
                            className="px-2.5 py-1 bg-primary-container/20 border border-primary/30 hover:bg-primary-container/40 text-primary font-black text-[10px] rounded-full uppercase tracking-wider block shadow-sm flex items-center gap-1 transition-colors" 
                            onClick={() => {
                              setSectionModalSearch("");
                              setSectionModalSelected(null);
                              setSectionModalConfig({ isOpen: true, mode: "reassign", targetId: sec.id });
                            }}
                          >
                            <span>{sec.type}</span>
                            <span className="text-[8px] opacity-60">▼</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => navigateToTimelineSection(sec.id)}
                            aria-label={`Show ${sec.type} on Timeline`}
                            title="Show this section on Timeline"
                            className="flex h-7 w-7 items-center justify-center rounded-full border border-outline-variant/40 bg-surface-container text-on-surface-variant transition-colors hover:border-primary/50 hover:bg-primary/10 hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                          >
                            <span className="material-symbols-outlined !text-[16px]">timeline</span>
                          </button>
                          
                          {isRealtimePreviewActive && (
                            <button
                              type="button"
                              onClick={() => { 
                                setAdjustmentsModalTab("section"); 
                                setSectionAdjustmentsConfig({ isOpen: true, sectionType: sec.type, sectionId: sec.id });
                              }}
                              className="px-2.5 py-1 border border-outline-variant/30 bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface font-black text-[10px] rounded-lg tracking-wider shadow-sm flex items-center lg:hidden transition-all"
                            >
                              <span className="material-symbols-outlined !text-[14px] mr-1">tune</span> Adjustments
                            </button>
                          )}

                          {isRealtimePreviewActive && (() => {
                            const hasChords = /\[[^\]]*\]/.test(sec.content);
                            return (
                              <button
                                type="button"
                                disabled={!hasChords}
                                onClick={() => setConfirmClearSectionId(sec.id)}
                                className={`px-2 py-1 border rounded-lg font-black text-[10px] tracking-wider flex items-center transition-all ${
                                  hasChords 
                                    ? 'border-error/30 bg-error/10 text-error hover:bg-error/20 shadow-sm active:scale-95 cursor-pointer' 
                                    : 'border-outline-variant/30 bg-surface-container text-on-surface-variant opacity-60 cursor-not-allowed'
                                }`}
                              >
                                <span className="material-symbols-outlined !text-[14px] mr-1">backspace</span>
                                Clear
                              </button>
                            );
                          })()}
                        </div>

                        {!isSpacerSection && (() => {
                          const sectionTranspose = clampSectionTranspose(sectionTimings[sec.type]?.transpose ?? 0);
                          const effectiveSectionKey = getSectionEffectiveKey(sec.type);
                          return (
                            <div
                              className={`flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-bold shadow-inner transition-colors ${
                                sectionTranspose !== 0
                                  ? "border-primary/40 bg-primary/10 text-primary"
                                  : "border-outline-variant/30 bg-surface-container text-on-surface-variant"
                              }`}
                              title={`Section Transpose (-11 to +11 semitones). Effective key: ${effectiveSectionKey}`}
                            >
                              <span className="text-[8px] font-black uppercase opacity-70">Tr:</span>
                              <button
                                type="button"
                                aria-label={`Decrease transpose for ${sec.type}`}
                                disabled={sectionTranspose <= -11}
                                onClick={() => handleSectionTransposeChange(sec.type, sectionTranspose - 1)}
                                className="px-1 font-black hover:text-primary disabled:opacity-30 cursor-pointer"
                              >
                                -
                              </button>
                              <input
                                type="number"
                                min={-11}
                                max={11}
                                aria-label={`Transpose semitones for ${sec.type}`}
                                value={sectionTranspose}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  if (raw === "" || raw === "-") return;
                                  const parsed = parseInt(raw, 10);
                                  if (!Number.isNaN(parsed)) handleSectionTransposeChange(sec.type, parsed);
                                }}
                                className="w-7 bg-transparent text-center font-mono font-black text-on-surface outline-none"
                              />
                              <button
                                type="button"
                                aria-label={`Increase transpose for ${sec.type}`}
                                disabled={sectionTranspose >= 11}
                                onClick={() => handleSectionTransposeChange(sec.type, sectionTranspose + 1)}
                                className="px-1 font-black hover:text-primary disabled:opacity-30 cursor-pointer"
                              >
                                +
                              </button>
                              {sectionTranspose !== 0 && (
                                <span className="ml-0.5 rounded bg-primary/20 px-1.5 py-0.2 font-mono text-[9px] font-black text-primary">
                                  {effectiveSectionKey}
                                </span>
                              )}
                            </div>
                          );
                        })()}

                        {isSpacerSection ? (
                          <div className="flex items-center gap-1 rounded-lg border border-outline-variant/30 bg-surface-container px-2 py-1 text-[10px] font-bold text-on-surface-variant shadow-inner">
                            <span className="text-[8px] font-black uppercase opacity-60">Duration:</span>
                            <span className="font-mono text-on-surface">{Number(spacerDurationBeats.toFixed(3))} beats</span>
                            <span className="opacity-70">({(spacerDurationBeats / quarterBeatsPerBar).toFixed(2)} bars)</span>
                          </div>
                        ) : (
                        <div className={`flex-wrap items-center gap-1.5 ${isRealtimePreviewActive ? "hidden lg:flex" : "flex"}`}>
                          <div className="flex items-center gap-1 bg-surface-container border border-outline-variant/30 rounded-lg px-2 py-0.5 text-[10px] font-bold text-on-surface-variant shadow-inner">
                            <span className="text-[8px] font-black uppercase text-on-surface-variant opacity-60">M:</span>
                            <input type="number" min={0} value={timingTuple.measures} className="w-6 bg-transparent text-center font-black text-on-surface outline-none" onChange={(e) => handleContentTimingChange(sec.id, sec.type, "measures", Math.max(0, parseInt(e.target.value, 10) || 0))} />
                          </div>
                          <div className="flex items-center gap-1 bg-surface-container border border-outline-variant/30 rounded-lg px-2 py-0.5 text-[10px] font-bold text-on-surface-variant shadow-inner">
                            <span className="text-[8px] font-black uppercase text-on-surface-variant opacity-60">B:</span>
                            <input type="number" min={0} max={3} value={timingTuple.beats} className="w-5 bg-transparent text-center font-black text-on-surface outline-none" onChange={(e) => handleContentTimingChange(sec.id, sec.type, "beats", Math.min(3, Math.max(0, parseInt(e.target.value, 10) || 0)))} />
                          </div>
                          <div className="flex items-center gap-1 bg-surface-container border border-outline-variant/30 rounded-lg px-2 py-0.5 text-[10px] font-bold text-on-surface-variant shadow-inner">
                            <span className="text-[8px] font-black uppercase text-on-surface-variant opacity-60">R:</span>
                            <input type="number" min={0} value={sectionRepeats} className="w-5 bg-transparent text-center font-black text-on-surface outline-none" onChange={(e) => handleContentTimingChange(sec.id, sec.type, "repeats", Math.max(0, parseInt(e.target.value, 10) || 0))} />
                          </div>
                          <div className="flex items-center gap-1 bg-surface-container border border-outline-variant/30 rounded-lg px-2 py-0.5 text-[10px] font-bold text-on-surface-variant shadow-inner">
                            <span className="text-[8px] font-black uppercase text-on-surface-variant opacity-60">H:</span>
                            <input type="number" min={0} value={timingTuple.head_m} className="w-5 bg-transparent text-center font-black text-on-surface outline-none" onChange={(e) => handleContentTimingChange(sec.id, sec.type, "head_m", Math.max(0, parseInt(e.target.value, 10) || 0))} />
                          </div>
                          <div className="flex items-center gap-1 bg-surface-container border border-outline-variant/30 rounded-lg px-2 py-0.5 text-[10px] font-bold text-on-surface-variant shadow-inner">
                            <span className="text-[8px] font-black uppercase text-on-surface-variant opacity-60">T:</span>
                            <input type="number" min={0} value={timingTuple.tail_m} className="w-5 bg-transparent text-center font-black text-on-surface outline-none" onChange={(e) => handleContentTimingChange(sec.id, sec.type, "tail_m", Math.max(0, parseInt(e.target.value, 10) || 0))} />
                          </div>
                        </div>
                        )}

                        {activeRole === "admin" && !isRealtimePreviewActive && (
                          <button type="button" className="w-6 h-6 rounded-lg bg-surface-container hover:bg-error/20 text-on-surface-variant hover:text-error text-xs border border-outline-variant/30 flex items-center justify-center ml-auto sm:ml-2 transition-colors cursor-pointer" onClick={() => { setHasUnsavedChanges(true); setFormSections(prev => prev.filter(x => x.id !== sec.id)); }}>
                            <span className="material-symbols-outlined !text-[16px]">close</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {isSpacerSection ? (
                      <div className="w-full border border-dashed border-outline-variant/30 rounded-xl p-4 bg-surface-container/50 text-center text-on-surface-variant text-[11px] font-bold uppercase tracking-widest">
                        Spacer Block (Non-editable)
                      </div>
                    ) : isRealtimePreviewActive ? (
                      <div className="border border-dashed border-outline-variant/30 rounded-xl p-4 bg-surface-container/30 space-y-4">
                        {isSectionMismatched && (
                          <div className="text-[10px] font-black text-amber-400 bg-amber-500/10 border border-amber-500/30 p-2 rounded-lg leading-snug">
                            <span className="material-symbols-outlined !text-[14px] align-middle mr-1">warning</span> Alignment Warning: Line values sum up to <span className="font-mono">{Math.floor(totalManualAbsoluteBeats / 4)}m + {totalManualAbsoluteBeats % 4}b</span>. Please adjust properties to equal master total <span className="font-mono">{timingTuple.measures}m + {timingTuple.beats}b</span>.
                          </div>
                        )}

                        <div className="space-y-3">
                          {processedLines.map((line, lineIdx) => {
                            const lineMetrics = currentLinesMetrics[lineIdx] || { measures: 4, beats: 0 };
                            const wordsArray = line.rawText.replace(/\{([^\}]+)\}/g, "").match(/(?:\[[^\]]+\]|\S)+/g) || [];

                            const targetWordIdx = wordsArray.length;
                            const isGhostTargeted = (chordMode === "Keyboard" && chordTargetCoordinate?.sectionType === sec.type && chordTargetCoordinate?.lineIdx === lineIdx && chordTargetCoordinate?.wordIdx === targetWordIdx) ||
                                                    (chordMode === "Chords" && chordPickerConfig?.sectionType === sec.type && chordPickerConfig?.lineIdx === lineIdx && chordPickerConfig?.wordIdx === targetWordIdx);

                            return (
                              <div key={lineIdx} className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 py-1.5 border-b border-outline-variant/10 last:border-0 group min-h-[44px]">
                                <div className="flex flex-wrap items-end gap-x-1.5 gap-y-2 py-0.5 leading-none flex-1">
                                  
                                  {wordsArray.map((chunk, currentWordIdx) => {
                                    const chordRegex = /\[([^\]]+)\]/g;
                                    const extractedChordsList: string[] = [];
                                    let matchResult;
                                    while ((matchResult = chordRegex.exec(chunk)) !== null) { extractedChordsList.push(matchResult[1]); }
                                    const cleanWordDisplay = chunk.replace(/\[[^\]]+\]/g, "");
                                    
                                    const isTargetedCoordinate = (chordMode === "Keyboard" && chordTargetCoordinate?.sectionType === sec.type && chordTargetCoordinate?.lineIdx === lineIdx && chordTargetCoordinate?.wordIdx === currentWordIdx) ||
                                                                (chordMode === "Chords" && chordPickerConfig?.sectionType === sec.type && chordPickerConfig?.lineIdx === lineIdx && chordPickerConfig?.wordIdx === currentWordIdx);
                                    
                                    const hasNotation = extractedChordsList.length > 0;

                                    return (
                                      <div 
                                        key={currentWordIdx} 
                                        onClick={(e) => { 
                                          if (chordMode === "Keyboard") { 
                                            e.stopPropagation(); 
                                            setChordTargetCoordinate({ sectionType: sec.type, lineIdx, wordIdx: currentWordIdx }); 
                                            setCustomChordInputValue(hasNotation ? extractedChordsList[0] : ""); 
                                          } else if (chordMode === "Chords") {
                                            e.stopPropagation();
                                            setPickerLayoutView("family");
                                            setStagedChordsText(extractedChordsList.join(" "));
                                            setManualExtensionNumber("");
                                            setChordPickerConfig({
                                              isOpen: true,
                                              sectionType: sec.type,
                                              lineIdx,
                                              wordIdx: currentWordIdx,
                                              cleanWord: cleanWordDisplay || "$word"
                                            });
                                          }
                                        }} 
                                        className={`flex flex-col items-start relative select-none rounded-lg px-2 py-0.5 transition-all duration-150 cursor-pointer ${chordMode !== "Off" ? hasNotation ? 'border border-primary/50 bg-primary-container/20 ring-1 ring-primary/20 shadow-sm' : 'border border-outline-variant/30 bg-surface-container-lowest hover:bg-surface-container hover:border-outline-variant/50' : 'border border-transparent'} ${isTargetedCoordinate ? '!bg-primary !text-on-primary ring-2 ring-primary/30 !scale-105 z-10' : ''}`}
                                      >
                                        {hasNotation && (
                                          <div className="min-h-[1rem] text-[10px] font-mono font-black flex flex-wrap gap-0.5 mb-0.5 leading-none">
                                            {extractedChordsList.map((ch, cIndex) => {
                                              const isMultiSelected = multiSelectedChords.some(m => m.sectionType === sec.type && m.lineIdx === lineIdx && m.wordIdx === currentWordIdx);
                                              return (
                                                <span 
                                                  key={cIndex} 
                                                  onClick={(e) => {
                                                    if (chordMode === "Chords") {
                                                      e.stopPropagation(); 
                                                      setMultiSelectedChords(prev => {
                                                        const exists = prev.find(p => p.sectionType === sec.type && p.lineIdx === lineIdx && p.wordIdx === currentWordIdx);
                                                        const next = exists ? prev.filter(p => p !== exists) : [...prev, { sectionType: sec.type, lineIdx, wordIdx: currentWordIdx }];
                                                        
                                                        if (next.length > 0) {
                                                          if (!chordPickerConfig.isOpen) {
                                                            setPickerLayoutView("family");
                                                            setStagedChordsText(extractedChordsList.join(" "));
                                                            setManualExtensionNumber("");
                                                          }
                                                          setChordPickerConfig(cfg => ({...cfg, isOpen: true, sectionType: sec.type, lineIdx, wordIdx: currentWordIdx, cleanWord: "Multiple" }));
                                                        } else {
                                                          setChordPickerConfig(cfg => ({...cfg, isOpen: false}));
                                                        }
                                                        return next;
                                                      });
                                                    }
                                                  }}
                                                  className={`px-0.5 rounded border font-bold transition-all cursor-pointer ${isMultiSelected ? '!bg-secondary !text-on-secondary !border-secondary shadow-sm scale-110' : isTargetedCoordinate ? 'text-on-primary border-transparent' : 'text-primary bg-primary-container/30 border-primary/30 hover:bg-primary-container/50'}`}
                                                >
                                                  {ch}
                                                </span>
                                              );
                                            })}
                                          </div>
                                        )}
                                        <div className={`text-[13px] font-sans font-bold leading-tight ${isTargetedCoordinate ? 'text-on-primary' : 'text-on-surface'}`}>
                                          {cleanWordDisplay || " "}
                                        </div>
                                      </div>
                                    );
                                  })}

                                  {chordMode !== "Off" && (
                                    <div 
                                      key={`ghost-${targetWordIdx}`}
                                      onClick={(e) => { 
                                        e.stopPropagation();
                                        if (chordMode === "Keyboard") { 
                                          setChordTargetCoordinate({ sectionType: sec.type, lineIdx, wordIdx: targetWordIdx }); 
                                          setCustomChordInputValue(""); 
                                        } else if (chordMode === "Chords") {
                                          setMultiSelectedChords([]);
                                          setPickerLayoutView("family");
                                          setStagedChordsText("");
                                          setManualExtensionNumber("");
                                          setChordPickerConfig({
                                            isOpen: true,
                                            sectionType: sec.type,
                                            lineIdx,
                                            wordIdx: targetWordIdx,
                                            cleanWord: "Empty Slot"
                                          });
                                        }
                                      }}
                                      className={`flex items-center justify-center h-[26px] min-w-[44px] px-2 border-2 border-dashed rounded-lg transition-all duration-150 cursor-pointer ${
                                        isGhostTargeted 
                                          ? 'bg-primary-container/20 border-primary shadow-md scale-105 z-10 opacity-100' 
                                          : 'bg-transparent border-outline-variant/40 opacity-40 hover:opacity-100 hover:border-primary/50 hover:bg-primary-container/10'
                                      }`}
                                    >
                                      <span className={`text-[16px] font-black leading-none pb-0.5 ${isGhostTargeted ? 'text-primary' : 'text-on-surface-variant'}`}>+</span>
                                    </div>
                                  )}

                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <div>
                        <textarea rows={Math.max(4, sec.content.split("\n").length)} value={sec.content} className="w-full border border-outline-variant/30 rounded-xl p-2.5 font-mono text-xs resize-none outline-none focus:border-primary bg-surface-container/50 overflow-hidden text-on-surface transition-colors" onChange={(e) => { setHasUnsavedChanges(true); setFormSections(formSections.map(x => x.type === sec.type ? { ...x, content: e.target.value } : x)); }} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {activeRole === "admin" && (
              <button type="button" className="w-full border border-dashed border-outline-variant/50 py-3.5 text-center rounded-2xl text-primary hover:text-primary/80 font-black text-xs uppercase tracking-wider block hover:bg-surface-container-high transition-colors shadow-sm bg-surface-container-low flex items-center justify-center gap-1 cursor-pointer" onClick={() => { setPendingTimelineInsertionIndex(null); setPendingTimelineAnchorSectionId(null); setSectionModalSearch(""); setSectionModalSelected(null); setSectionModalConfig({ isOpen: true, mode: "add" }); }}>
                <span className="material-symbols-outlined !text-[18px]">add_circle</span> Add New Section Enclosures
              </button>
            )}
          </div>
        )}

        {editorActiveTab === "timeline" && (
          <>
          <TimelineArrangement
            key={editingSongId}
            sections={formSections}
            callouts={timelineCallouts}
            onChangeCallouts={(nextCallouts) => {
              recordTimelineUndo();
              scheduledCalloutTimestampsRef.current = {};
              setTimelineCallouts(nextCallouts);
              setHasUnsavedChanges(true);
            }}
            onPreviewCallout={(cueId) => {
              initAudioContext();
              cancelFutureAudio();
              const ctx = getAudioContext();
              const bpm = parseInt(formTempo, 10) || 75;
              const beatSecs = 60 / bpm;
              const item = getCalloutCatalogItem(cueId);
              const baseTime = ctx ? ctx.currentTime + 0.02 : 0;
              item.steps.forEach((step) => {
                playScheduledGuideCue(step.fileKey, baseTime + step.beatOffset * beatSecs);
              });
            }}
            lineDurationsBySectionId={timelineLineDurationsBySectionId}
            repeatCountBySectionId={timelineRepeatCountBySectionId}
            paddingBeatsBySectionId={timelinePaddingBeatsBySectionId}
            headPaddingBeatsBySectionId={timelineHeadPaddingBeatsBySectionId}
            storageKey={editingSongId}
            durationOverrides={timelineDurationOverrides}
            gapOverrides={timelineGapOverrides}
            defaultDurationForType={getDefaultTimelineDuration}
            meterNumerator={timelineMeterNumerator}
            meterDenominator={timelineMeterDenominator}
            snap={timelineSnap}
            tempo={parseInt(formTempo, 10) || 75}
            downbeatOffsetMs={formYoutubeSyncOffset}
            playheadTime={ytCurrentTime}
            lyricPreview={timelineLyricPreview}
            focusedSectionId={pendingTimelineFocusSectionId}
            onFocusedSectionHandled={clearPendingTimelineFocus}
            isMetronomeMuted={isMetronomeMuted}
            midiPixelsPerBeat={midiPixelsPerBeat}
            midiControlFeedback={midiControlFeedback}
            midiScrubFollowRequest={midiScrubFollowRequest}
            midiLaneRequest={midiLaneRequest}
            midiToggleSectionRequest={midiToggleSectionRequest}
            addSectionButtonRef={timelineAddSectionButtonRef}
            onEffectiveZoomChange={handleEffectiveMidiZoomChange}
            onClearMidiPixelsPerBeat={() => setMidiPixelsPerBeat(null)}
            onOpenMidiMappings={() => setIsMidiMappingModalOpen(true)}
            onSeekToZero={() => {
              seekActiveAudio(0);
            }}
            onToggleMetronome={() => setIsMetronomeMuted(!isMetronomeMuted)}
            onNavigateToContentSection={navigateToContentSection}
            onSeekTime={seekToTimelineChapter}
            onAddSection={handleAddTimelineSection}
            onOpenAddSectionModal={(insertionIndex, sourceSectionId, destinationSectionId) => {
              const sourceSection = sourceSectionId
                ? formSections.find((section) => section.id === sourceSectionId)
                : undefined;
              if (sourceSectionId && !sourceSection) return;
              setPendingTimelineInsertionIndex(insertionIndex ?? null);
              setPendingTimelineAnchorSectionId(destinationSectionId ?? null);
              setPendingTimelineSourceSectionId(sourceSection?.id ?? null);
              if (sourceSection) {
                setPendingTimelineSectionType(sourceSection.type);
                return;
              }
              setSectionModalSearch("");
              setSectionModalSelected(null);
              setSectionModalConfig({ isOpen: true, mode: "add" });
            }}
            onReorder={handleTimelineReorder}
            hasCutSection={timelineClipboard !== null}
            onCut={handleTimelineCut}
            onPaste={handleTimelinePaste}
            onResize={handleTimelineResize}
            onRemove={handleTimelineRemove}
            onMeterChange={handleTimelineMeterChange}
            onSnapChange={handleTimelineSnapChange}
            onDownbeatOffsetChange={handleTimelineDownbeatOffsetChange}
            onCaptureDownbeat={handleCaptureSyncPoint}
            onPlayFromDownbeat={handlePlayFromSyncPoint}
            onUpdateLineDurations={handleTimelineUpdateLineDurations}
            canUndo={timelineUndoCount > 0}
            onUndo={handleTimelineUndo}
          />
          <UnifiedMidiSettingsModal
            mode="edit"
            isOpen={isMidiMappingModalOpen}
            onClose={() => setIsMidiMappingModalOpen(false)}
            isSupported={midiLearn.isSupported}
            isConnected={midiLearn.isConnected}
            activeDeviceName={midiLearn.activeDeviceName}
            devices={midiLearn.devices}
            outputNames={midiLearn.outputNames}
            profileDocument={midiLearn.profileDocument}
            activeProfileId={midiLearn.activeProfileId}
            isProfileLoading={midiLearn.isProfileLoading}
            isProfileSaving={midiLearn.isProfileSaving}
            learningActionId={midiLearn.learningActionId}
            bindings={midiLearn.bindings}
            recentMessages={midiLearn.recentMessages}
            accessError={midiLearn.accessError}
            startListening={midiLearn.startListening}
            stopListening={midiLearn.stopListening}
            clearBinding={midiLearn.clearBinding}
            resetAllBindings={midiLearn.resetAllBindings}
            applyMcuPreset={midiLearn.applyMcuPreset}
            setBeatNoteCount={midiLearn.setBeatNoteCount}
            setBindingMode={midiLearn.setBindingMode}
            setBindingChannel={midiLearn.setBindingChannel}
            setRelativeEncoding={midiLearn.setRelativeEncoding}
            scanMidiDevices={midiLearn.scanMidiDevices}
            pairDevice={midiLearn.pairDevice}
            selectProfile={midiLearn.selectProfile}
            createProfile={midiLearn.createProfile}
            renameProfile={midiLearn.renameProfile}
            deleteProfile={midiLearn.deleteProfile}
          />
          </>
        )}

        {editorActiveTab === "track" && (
          <div className="w-full pb-6 animate-in fade-in space-y-4">
            {!youtubeVideoId && !hasLocalStems ? (
              <div className="p-8 text-center bg-surface-container-low rounded-2xl border border-outline-variant/30 text-on-surface-variant font-bold shadow-sm">
                <span className="material-symbols-outlined text-[42px] mb-2 opacity-50">smart_display</span>
                <p>Please link a YouTube backing track or load Stems in the Details tab first.</p>
              </div>
            ) : !formTempo ? (
              <div className="p-8 text-center bg-surface-container-low rounded-2xl border border-outline-variant/30 text-on-surface-variant font-bold shadow-sm">
                <span className="material-symbols-outlined text-[42px] mb-2 opacity-50">speed</span>
                <p>Please calculate the BPM in the Details tab first so measures can be mathematically mapped.</p>
              </div>
            ) : (
              <div className="bg-surface-container-lowest border border-outline-variant/30 rounded-2xl shadow-sm space-y-6">
                
                <div className="flex justify-between items-end">
                   <div>
                     <h3 className="font-black text-[16px] text-on-surface tracking-tight flex items-center gap-1.5">
                       <span className="material-symbols-outlined text-primary">linear_scale</span> Timeline Markers
                     </h3>
                   </div>
                   <button type="button" onClick={() => { trackMarkersRef.current = []; setTrackMarkers([]); hasPendingTrackCommitRef.current = false; }} className="text-[10px] font-black uppercase tracking-widest text-error hover:bg-error/10 px-3 py-1.5 rounded-lg transition-colors border border-error/20 cursor-pointer">Clear</button>
                </div>            
              <div className="relative mt-6" ref={trackWorkspaceRef}>
                  

                  {/* Horizontal Scroll Boundary for Timeline */}
                  <div className="w-full bg-surface-container-highest rounded-xl overflow-x-auto overflow-y-hidden shadow-inner border border-outline-variant/40 custom-scrollbar relative">
                    <div className="relative pb-3" style={{ width: `${timelineZoom * 100}%` }}>
                      <div 
                        className="h-40 relative flex flex-col z-10 touch-none"
                        onPointerDown={(e) => {
                        const target = e.target as HTMLElement;
                        if (target.dataset.dragHandle || target.closest('[data-marker-block="true"]')) return; 
                        
                        isTimelineScrubbingRef.current = true;
                        const rect = e.currentTarget.getBoundingClientRect();
                        const percent = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                        const seekTime = percent * ytDuration;
                        setYtCurrentTime(seekTime);
                        setSelectedMarkerId(null);
                        
                        setTimeout(() => {
                           if (ytPlayerRef.current && isYtPlayerReadyRef.current && typeof ytPlayerRef.current.seekTo === 'function') {
                              ytPlayerRef.current.seekTo(seekTime, true);
                              if (audioSourceRef.current === "local" && hasLocalStems) {
                                 ytPlayerRef.current.pauseVideo?.();
                              } else if (!ytPlaying && typeof ytPlayerRef.current.pauseVideo === 'function') {
                                 ytPlayerRef.current.pauseVideo();
                              } else if (ytPlaying && typeof ytPlayerRef.current.playVideo === 'function') {
                                 ytPlayerRef.current.playVideo();
                              }
                           }
                        }, 50);
                      }}
                        onPointerMove={(e) => {
                          if (e.buttons !== 1) return; 
                          const rect = e.currentTarget.getBoundingClientRect();
                          const percent = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));

                          const activeDrag = activeDragHandleRef.current;
                          if (activeDrag) {
                             const targetTimeSecs = percent * ytDuration;
                             
                             setTrackMarkers(prev => {
                                const targetMarkerIdx = prev.findIndex(m => m.id === activeDrag.id);
                                if (targetMarkerIdx === -1) return prev;

                                const updated = [...prev];
                                let delta = 0;

                                if (activeDrag.type === "start") {
                                   delta = targetTimeSecs - updated[targetMarkerIdx].time;
                                   if (delta < 0) {
                                      delta = Math.max(delta, -updated[0].time);
                                   } else {
                                      if (targetMarkerIdx === 0) {
                                         const maxDelta = ytDuration - 0.1 - updated[updated.length - 1].time;
                                         if (delta > maxDelta) delta = maxDelta;
                                      } else {
                                         const maxTime = targetMarkerIdx < updated.length - 1 ? updated[targetMarkerIdx + 1].time - 0.1 : ytDuration - 0.1;
                                         if (updated[targetMarkerIdx].time + delta > maxTime) delta = maxTime - updated[targetMarkerIdx].time;
                                      }
                                   }
                                   if (delta === 0) return prev;
                                   
                                   if (targetMarkerIdx === 0) {
                                      for (let j = 0; j < updated.length; j++) {
                                         updated[j] = { ...updated[j], time: updated[j].time + delta };
                                      }
                                      const newOffset = Math.round(updated[0].time * 1000);
                                      prevOffsetVal.current = newOffset;
                                      setTimeout(() => setFormYoutubeSyncOffset(newOffset), 0);
                                   } else {
                                      for (let j = 0; j <= targetMarkerIdx; j++) {
                                         updated[j] = { ...updated[j], time: updated[j].time + delta };
                                      }
                                   }
                                } else if (activeDrag.type === "end") {
                                   const nextIdx = targetMarkerIdx + 1;
                                   if (nextIdx >= updated.length) return prev;

                                   delta = targetTimeSecs - updated[nextIdx].time;
                                   if (delta > 0) {
                                      const lastIdx = updated.length - 1;
                                      if (updated[lastIdx].time + delta > ytDuration - 0.1) delta = (ytDuration - 0.1) - updated[lastIdx].time;
                                   } else {
                                      const minTime = updated[targetMarkerIdx].time + 0.1;
                                      if (updated[nextIdx].time + delta < minTime) delta = minTime - updated[nextIdx].time;
                                   }
                                   if (delta === 0) return prev;
                                   
                                   for (let j = nextIdx; j < updated.length; j++) {
                                      updated[j] = { ...updated[j], time: updated[j].time + delta };
                                   }
                                }
                                return updated;
                             });
                             return; 
                          }

                          if (ytPlayerRef.current && typeof ytPlayerRef.current.seekTo === 'function') {
                             ytPlayerRef.current.seekTo(percent * ytDuration, true);
                             if (!ytPlaying) ytPlayerRef.current.pauseVideo();
                          }
                          setYtCurrentTime(percent * ytDuration);
                        }}
                        onPointerUp={() => { 
                           isTimelineScrubbingRef.current = false;
                           activeDragHandleRef.current = null; 
                        }}
                        onPointerLeave={() => { 
                           isTimelineScrubbingRef.current = false;
                           activeDragHandleRef.current = null; 
                        }}
                      >
                         <div className="absolute inset-0 overflow-hidden pointer-events-none z-0">
                           <div className="absolute top-0 left-0 bottom-0 bg-primary/10 transition-all duration-75" style={{ width: `${(ytCurrentTime / ytDuration) * 100}%` }} />
                         </div>
                         
                         <div className="absolute inset-0 pointer-events-none z-20">
                           {trackMarkers.map((marker, i) => {
                              const nextMarker = trackMarkers[i + 1];
                              const leftPercent = (marker.time / ytDuration) * 100;
                              const widthPercent = nextMarker ? ((nextMarker.time - marker.time) / ytDuration) * 100 : 100 - leftPercent;
                              const isSelected = selectedMarkerId === marker.id;
                              const catalogItem = SECTION_BASE_CATALOG.find(c => marker.type.toLowerCase().startsWith(c.display.toLowerCase())) || SECTION_BASE_CATALOG[0];
                              const metrics = getMarkerMetrics(marker, nextMarker);

                              return (
                                 <div 
                                   key={`${marker.id}-${i}`} 
                                   data-marker-block="true" 
                                   className={`absolute top-0 bottom-0 border-l-[3px] transition-all pointer-events-auto ${isSelected ? 'border-primary z-30 bg-primary/10' : 'border-white/50 hover:border-white/80 z-20 cursor-pointer'} ${marker.color.split(' ')[2]}`} 
                                   style={{ left: `${leftPercent}%`, width: `${widthPercent}%` }}
                                   onClick={(e) => { 
                                     e.stopPropagation();
                                     if (!isSelected) {
                                       setSelectedMarkerId(marker.id); 
                                     }
                                   }}
                                 >
                                    {isSelected && (
                                      <>
                                         {/* Drag Handle START */}
                                         <div 
                                           className="absolute -left-2.5 top-0 bottom-0 w-5 cursor-col-resize z-[100] flex items-center justify-center group/handle"
                                           data-drag-handle="true"
                                           onPointerDown={(e) => { e.stopPropagation(); activeDragHandleRef.current = { id: marker.id, type: "start" }; hasPendingTrackCommitRef.current = true; }}
                                         >
                                           <div className="w-1.5 h-6 rounded-full bg-primary/0 group-hover/handle:bg-primary/50 transition-colors pointer-events-none" />
                                         </div>

                                         {/* Drag Handle END (If not last marker) */}
                                         {nextMarker && (
                                           <div 
                                             className="absolute -right-2.5 top-0 bottom-0 w-5 cursor-col-resize z-[100] flex items-center justify-center group/handle"
                                             data-drag-handle="true"
                                             onPointerDown={(e) => { e.stopPropagation(); activeDragHandleRef.current = { id: marker.id, type: "end" }; hasPendingTrackCommitRef.current = true; }}
                                           >
                                             <div className="w-1.5 h-6 rounded-full bg-primary/0 group-hover/handle:bg-primary/50 transition-colors pointer-events-none" />
                                           </div>
                                         )}
                                      </>
                                    )}

                                    <div className={`absolute bottom-2 left-1 px-1.5 py-1.5 rounded-lg backdrop-blur-md shadow-sm pointer-events-none flex flex-col items-start transition-colors ${isSelected ? 'bg-primary text-on-primary' : 'bg-black/70 text-white'}`}>
                                       <span className="text-[11px] font-black uppercase tracking-widest leading-none block">{catalogItem.abbr}</span>
                                       {/* <span className={`text-[9px] font-mono font-bold block mt-1 leading-none ${isSelected ? 'text-on-primary/80' : 'text-white/70'}`}>
                                         {isSelected ? "Selected" : `${metrics.measures}m ${metrics.beats}b`}
                                       </span> */}
                                    </div>
                                 </div>
                              );
                           })}
                         </div>
                         
                         {/* <div className="absolute top-0 bottom-0 w-[2px] bg-primary shadow-[0_0_10px_rgba(59,130,246,1)] z-40 pointer-events-none" style={{ left: `${(ytCurrentTime / ytDuration) * 100}%`, transition: 'left 0.1s linear' }}>
                           <div className="absolute -top-1.5 left-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-primary border-2 border-white shadow-[0_0_10px_rgba(59,130,246,1)]" />
                         </div> */}
                      </div>

                      {/* ✅ SURGICAL FIX: Independent Active Scrubber pinned to bottom edge */}
                      <input 
                        type="range" 
                        min={0} max={ytDuration || 100} step="0.01" 
                        value={ytCurrentTime} 
                        onChange={(e) => {
                          const t = parseFloat(e.target.value);
                          setYtCurrentTime(t);
                          if (ytPlayerRef.current && typeof ytPlayerRef.current.seekTo === 'function') {
                            ytPlayerRef.current.seekTo(t, true);
                            if (!ytPlaying) ytPlayerRef.current.pauseVideo();
                          }
                        }}
                        onMouseDown={() => { isTimelineScrubbingRef.current = true; }}
                        onMouseUp={() => { isTimelineScrubbingRef.current = false; }}
                        onTouchStart={() => { isTimelineScrubbingRef.current = true; }}
                        onTouchEnd={() => { isTimelineScrubbingRef.current = false; }}
                        onClick={() => setSelectedMarkerId(null)}
                        className="absolute bottom-0 left-0 w-full h-3 outline-none appearance-none cursor-pointer z-50 bg-outline-variant/30 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:rounded-full hover:[&::-webkit-slider-thumb]:scale-125 transition-all"
                        style={{ background: `linear-gradient(to right, rgba(59,130,246,0.6) ${ytDuration > 0 ? (ytCurrentTime / ytDuration) * 100 : 0}%, transparent ${ytDuration > 0 ? (ytCurrentTime / ytDuration) * 100 : 0}%)` }}
                      />
                    </div>
                  </div>
                  {/* Zoom Controls */}
                  <div className="absolute top-1.5 right-2 flex items-center gap-1.5 z-20">
                    <button type="button" onClick={() => setTimelineZoom(p => Math.max(1, p - 0.5))} className="w-6 h-6 rounded bg-surface-container border border-outline-variant/30 flex items-center justify-center text-on-surface hover:bg-surface-bright transition-colors shadow-sm cursor-pointer disabled:opacity-50" disabled={timelineZoom <= 1}>
                      <span className="material-symbols-outlined !text-[14px]">zoom_out</span>
                    </button>
                    <span className="text-[10px] font-mono font-bold text-on-surface-variant w-10 text-center">{Math.round(timelineZoom * 100)}%</span>
                    <button type="button" onClick={() => setTimelineZoom(p => Math.min(6, p + 0.5))} className="w-6 h-6 rounded bg-surface-container border border-outline-variant/30 flex items-center justify-center text-on-surface hover:bg-surface-bright transition-colors shadow-sm cursor-pointer disabled:opacity-50" disabled={timelineZoom >= 6}>
                      <span className="material-symbols-outlined !text-[14px]">zoom_in</span>
                    </button>
                  </div>  

                  {/* Anchored Editor Menu directly below the timeline (Un-clipped) */}
                  {selectedMarkerId && (() => {
                     const marker = trackMarkers.find(m => m.id === selectedMarkerId);
                     if (!marker) return null;
                     const idx = trackMarkers.findIndex(m => m.id === selectedMarkerId);
                     const nextMarker = trackMarkers[idx + 1];
                     const metrics = getMarkerMetrics(marker, nextMarker);

                     return (
                       <div className="w-full bg-surface-container-high rounded-xl border border-outline-variant/40 mt-3 p-4 shadow-sm animate-in fade-in slide-in-from-top-2 relative z-50">
                           <div className="flex items-center justify-between mb-3 border-b border-outline-variant/30 pb-3">
                             <div className="flex flex-col">
                               <span className="text-[14px] font-black text-on-surface uppercase tracking-widest leading-tight">{marker.label}</span>
                               <span className="text-[10px] font-bold text-on-surface-variant leading-none mt-1">
                                 Core Duration: {metrics.measures}m {metrics.beats}b 
                                 {metrics.repeats > 0 && <span className="ml-1 text-primary">(x{metrics.repeats + 1} repeats)</span>}
                                 {metrics.head_m > 0 && <span className="ml-1 text-amber-500">(+{metrics.head_m}m Head)</span>}
                                 {metrics.tail_m > 0 && <span className="ml-1 text-amber-500">(+{metrics.tail_m}m Tail)</span>}
                               </span>
                             </div>
                             <div className="flex items-center gap-2">
                               <button type="button" onClick={() => setSelectedMarkerId(null)} className="w-8 h-8 rounded-lg bg-surface-container hover:bg-surface-bright text-on-surface-variant flex items-center justify-center transition-colors border border-outline-variant/30 shadow-sm">
                                 <span className="material-symbols-outlined !text-[16px]">expand_less</span>
                               </button>
                               <button type="button" onClick={() => { 
                                   if (window.confirm("Are you sure you want to remove this section marker?")) {
                                     const updated = trackMarkersRef.current.filter(m => m.id !== marker.id);
                                     stageTrackSequence(updated); 
                                     setSelectedMarkerId(null); 
                                   }
                                 }} className="w-8 h-8 rounded-lg bg-error/10 text-error hover:bg-error/20 flex items-center justify-center transition-colors border border-error/20 shadow-sm" title="Delete Marker">
                                 <span className="material-symbols-outlined !text-[16px]">delete</span>
                               </button>
                             </div>
                           </div>

                           <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                               <div className="flex flex-col gap-1.5">
                                  <span className="text-[9px] font-black text-on-surface-variant uppercase tracking-widest">Start Boundary (Nudge 100ms)</span>
                                  <div className="flex items-center justify-between bg-surface-container-lowest rounded-lg border border-outline-variant/30 overflow-hidden h-9 shadow-sm">
                                    {/* ✅ NEW: Move Section Left */}
                                    <button type="button" onClick={() => handleMoveSection(marker.id, -0.1)} className="w-10 h-full hover:bg-surface-bright transition-colors text-on-surface-variant font-black flex items-center justify-center bg-primary/10 hover:bg-primary/20 text-primary" title="Move Entire Section Left">
                                      ◀
                                    </button>
                                    <div className="w-px h-5 bg-outline-variant/30" />

                                    <button type="button" onClick={() => { 
                                       initAudioContext();
                                       setTimeout(() => {
                                         if (ytPlayerRef.current && typeof ytPlayerRef.current.seekTo === 'function') { 
                                           ytPlayerRef.current.seekTo(marker.time, true); 
                                           setYtCurrentTime(marker.time);
                                           if (!ytPlaying) ytPlayerRef.current.pauseVideo();
                                         } 
                                       }, 0);
                                    }} className="flex-1 h-full hover:bg-primary/10 text-primary transition-colors flex items-center justify-center font-mono text-[11px] font-bold" title="Seek to Start">
                                       <span className="material-symbols-outlined !text-[14px] mr-1" style={{ fontVariationSettings: "'FILL' 1" }}>my_location</span>
                                       {formatTimeWithMs(marker.time)}
                                    </button>
                                    <div className="w-px h-5 bg-outline-variant/30" />
                                    
                                    {/* ✅ Trim Start Boundary */}
                                    <div className="flex w-16 h-full">
                                      <button type="button" onClick={() => handleAdjustMarkerTime(marker.id, "start", -0.1)} className="flex-1 h-full hover:bg-surface-bright transition-colors text-on-surface-variant font-black text-[12px] flex items-center justify-center" title="Trim Start Left">◀</button>
                                      <div className="w-px h-full bg-outline-variant/30" />
                                      <button type="button" onClick={() => handleAdjustMarkerTime(marker.id, "start", 0.1)} className="flex-1 h-full hover:bg-surface-bright transition-colors text-on-surface-variant font-black text-[12px] flex items-center justify-center" title="Trim Start Right">▶</button>
                                    </div>
                                  </div>
                               </div>
                               
                               {nextMarker ? (
                                 <div className="flex flex-col gap-1.5">
                                    <span className="text-[9px] font-black text-on-surface-variant uppercase tracking-widest">End Boundary (Nudge 100ms)</span>
                                    <div className="flex items-center justify-between bg-surface-container-lowest rounded-lg border border-outline-variant/30 overflow-hidden h-9 shadow-sm">
                                      {/* ✅ Trim End Boundary */}
                                      <div className="flex w-16 h-full">
                                        <button type="button" onClick={() => handleAdjustMarkerTime(marker.id, "end", -0.1)} className="flex-1 h-full hover:bg-surface-bright transition-colors text-on-surface-variant font-black text-[12px] flex items-center justify-center" title="Trim End Left">◀</button>
                                        <div className="w-px h-full bg-outline-variant/30" />
                                        <button type="button" onClick={() => handleAdjustMarkerTime(marker.id, "end", 0.1)} className="flex-1 h-full hover:bg-surface-bright transition-colors text-on-surface-variant font-black text-[12px] flex items-center justify-center" title="Trim End Right">▶</button>
                                      </div>
                                      <div className="w-px h-5 bg-outline-variant/30" />

                                      <button type="button" onClick={() => { 
                                         initAudioContext();
                                         setTimeout(() => {
                                           if (ytPlayerRef.current && typeof ytPlayerRef.current.seekTo === 'function') { 
                                             const targetTime = Math.max(0, nextMarker.time - 3); 
                                             ytPlayerRef.current.seekTo(targetTime, true); 
                                             setYtCurrentTime(targetTime);
                                             if (!ytPlaying) ytPlayerRef.current.pauseVideo();
                                           } 
                                         }, 0);
                                      }} className="flex-1 h-full hover:bg-primary/10 text-primary transition-colors flex items-center justify-center font-mono text-[11px] font-bold" title="Seek to End">
                                         <span className="material-symbols-outlined !text-[14px] mr-1" style={{ fontVariationSettings: "'FILL' 1" }}>my_location</span>
                                         {formatTimeWithMs(nextMarker.time)}
                                      </button>
                                      <div className="w-px h-5 bg-outline-variant/30" />

                                      {/* ✅ NEW: Move Section Right */}
                                      <button type="button" onClick={() => handleMoveSection(marker.id, 0.1)} className="w-10 h-full hover:bg-surface-bright transition-colors text-on-surface-variant font-black flex items-center justify-center bg-primary/10 hover:bg-primary/20 text-primary" title="Move Entire Section Right">
                                        ▶
                                      </button>
                                    </div>
                                 </div>
                               ) : (
                                  <div className="flex flex-col gap-1.5 opacity-50 pointer-events-none">
                                     <span className="text-[9px] font-black text-on-surface-variant uppercase tracking-widest">End Boundary</span>
                                     <div className="flex items-center justify-center bg-surface-container-lowest rounded-lg border border-outline-variant/30 overflow-hidden h-9 shadow-sm text-xs font-bold text-on-surface-variant">
                                        Track End
                                     </div>
                                  </div>
                               )}
                           </div>
                       </div>
                     );
                  })()}
                </div>

                {/* ✅ Clean 2-Row Engine Controls Block */}
                <div className="flex flex-col bg-surface-container p-3 rounded-xl border border-outline-variant/30 gap-3 mt-4">
                  {/* Row 1: Media Controls */}
                  <div className="flex items-center justify-center gap-2 w-full overflow-x-auto no-scrollbar pb-1">
                    <button type="button" onClick={() => { if (ytPlayerRef.current) ytPlayerRef.current.seekTo(Math.max(0, ytCurrentTime - 10), true); }} className="w-12 h-12 rounded-lg bg-surface-container-high hover:bg-surface-bright text-on-surface-variant flex items-center justify-center shadow-sm transition-colors shrink-0 cursor-pointer">
                      <span className="material-symbols-outlined !text-[24px]">replay_10</span>
                    </button>
                    <button type="button" onClick={() => { if (ytPlayerRef.current) ytPlayerRef.current.seekTo(Math.max(0, ytCurrentTime - 5), true); }} className="w-12 h-12 rounded-lg bg-surface-container-high hover:bg-surface-bright text-on-surface-variant flex items-center justify-center shadow-sm transition-colors shrink-0 cursor-pointer">
                      <span className="material-symbols-outlined !text-[24px]">replay_5</span>
                    </button>
                    
                    <button type="button" onClick={() => {
                        handleTogglePlayback();
                    }} className="w-14 h-14 rounded-full bg-primary text-on-primary flex items-center justify-center shadow-md hover:bg-primary/90 cursor-pointer transition-colors shrink-0 mx-2">
                      <span className="material-symbols-outlined !text-[32px]">{ytPlaying ? 'pause' : 'play_arrow'}</span>
                    </button>

                    <button type="button" onClick={() => { if (ytPlayerRef.current) ytPlayerRef.current.seekTo(Math.min(ytDuration, ytCurrentTime + 5), true); }} className="w-12 h-12 rounded-lg bg-surface-container-high hover:bg-surface-bright text-on-surface-variant flex items-center justify-center shadow-sm transition-colors shrink-0 cursor-pointer">
                      <span className="material-symbols-outlined !text-[24px]">forward_5</span>
                    </button>
                    <button type="button" onClick={() => { if (ytPlayerRef.current) ytPlayerRef.current.seekTo(Math.min(ytDuration, ytCurrentTime + 10), true); }} className="w-12 h-12 rounded-lg bg-surface-container-high hover:bg-surface-bright text-on-surface-variant flex items-center justify-center shadow-sm transition-colors shrink-0 cursor-pointer">
                      <span className="material-symbols-outlined !text-[24px]">forward_10</span>
                    </button>
                  </div>
                  
                  {/* Row 2: Timer & Actions */}
                  <div className="flex items-center gap-3 w-full">
                    <div className="flex-1 font-mono text-[14px] font-bold text-on-surface tracking-wider bg-surface-container-lowest px-4 py-3.5 rounded-xl border border-outline-variant/30 text-center shadow-inner flex justify-center items-center gap-1">
                      {formatTimeWithMs(ytCurrentTime)} <span className="opacity-40 font-medium">/ {formatTime(ytDuration)}</span>
                    </div>
                    <button 
                      type="button" 
                      onClick={() => addTrackMarker(`spacer-${Date.now()}`, "Spacer", "Unmarked", "text-zinc-300 border-zinc-400/30 bg-zinc-400/10")} 
                      className="h-[44px] px-6 flex items-center justify-center rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface text-[12px] font-black uppercase tracking-widest shadow-sm transition-colors border border-outline-variant/30 cursor-pointer shrink-0"
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* Preset Marker Injections */}
                <div className="pt-2 border-t border-outline-variant/30 relative">
                   <h4 className="text-[10px] font-black uppercase tracking-widest text-on-surface-variant mb-3 flex items-center justify-between">
                     <span>Tap to drop marker at playhead (Hold to preview)</span>
                   </h4>

                   {sectionPreviewId && (
                      <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-4 w-[280px] bg-surface-container-highest p-4 rounded-2xl shadow-2xl border border-outline-variant/50 z-[999999] pointer-events-none animate-in fade-in zoom-in-95">
                         <h4 className="text-[10px] font-black uppercase tracking-widest text-primary mb-2">Section Preview</h4>
                         <div className="text-[11px] font-mono font-bold text-on-surface whitespace-pre-wrap max-h-48 overflow-hidden">
                            {formSections.find(s => s.id === sectionPreviewId)?.content || <span className="italic opacity-50">Empty section</span>}
                         </div>
                      </div>
                   )}

                   <div className="flex flex-wrap gap-2.5">
                      {formSections.length > 1 || (formSections.length === 1 && formSections[0].content.trim() !== "") ? (
                         formSections.map(sec => {
                           const catalogItem = SECTION_BASE_CATALOG.find(c => sec.type.toLowerCase().startsWith(c.display.toLowerCase())) || SECTION_BASE_CATALOG[0];
                           return (
                             <button 
                               key={sec.id} 
                               type="button" 
                               onPointerDown={() => { sectionPreviewTimerRef.current = setTimeout(() => setSectionPreviewId(sec.id), 400); }}
                               onPointerUp={() => { if (sectionPreviewTimerRef.current) clearTimeout(sectionPreviewTimerRef.current); setSectionPreviewId(null); }}
                               onPointerLeave={() => { if (sectionPreviewTimerRef.current) clearTimeout(sectionPreviewTimerRef.current); setSectionPreviewId(null); }}
                               onClick={() => addTrackMarker(sec.id, sec.type, sec.label, catalogItem.color)} 
                               className={`px-4 py-3 rounded-full font-black text-[11px] uppercase tracking-wider shadow-sm transition-transform active:scale-95 border cursor-pointer select-none ${catalogItem.color}`}
                             >
                               {sec.label}
                             </button>
                           )
                         })
                      ) : (
                         SECTION_BASE_CATALOG.map(cat => (
                           <button 
                             key={cat.id} 
                             type="button" 
                             onClick={() => addTrackMarker(`mark-${Date.now()}-${Math.random()}`, cat.display, cat.display, cat.color)} 
                             className={`px-4 py-3 rounded-full font-black text-[11px] uppercase tracking-wider shadow-sm transition-transform active:scale-95 border cursor-pointer select-none ${cat.color}`}
                           >
                             {cat.display}
                           </button>
                         ))
                      )}
                   </div>
                </div>
              </div>
            )}
          </div>
        )}

        {editorActiveTab === "structure" && (
          <div className="w-full grid grid-cols-1 md:grid-cols-2 gap-4 pb-6 animate-in fade-in select-none">
            <div className="space-y-2">
              <h4 className="text-[10px] font-black text-on-surface-variant uppercase tracking-widest mb-1">Active Performance Sequence</h4>
              <div className="space-y-1.5 min-h-[220px] h-fit bg-surface-container p-3 rounded-xl border border-outline-variant/30 shadow-inner">
                {formSections.map((sec, idx) => {
                  const isBeingDragged = draggedStructureIndex === idx;
                  const isHoveredTarget = dragOverStructureIndex === idx;
                  const isSelectedNode = selectedSequenceId === sec.id;

                  return (
                    <div key={sec.id} draggable={activeRole === "admin"} onDragStart={() => setDraggedStructureIndex(idx)} onDragOver={(e) => { e.preventDefault(); if (dragOverStructureIndex !== idx) setDragOverStructureIndex(idx); }} onDragLeave={() => { if (dragOverStructureIndex === idx) setDragOverStructureIndex(null); }} onDragEnd={() => { setDraggedStructureIndex(null); setDragOverStructureIndex(null); }} onDrop={(e) => handleStructureDropOverride(e, idx)} onClick={() => setSelectedSequenceId(isSelectedNode ? null : sec.id)} className={`flex items-center justify-between p-3.5 border rounded-xl transition-all duration-150 ${isBeingDragged ? "opacity-30 bg-surface-container-high border-outline-variant/50 cursor-grabbing" : isHoveredTarget ? "border-primary bg-primary-container/20 scale-[1.01] ring-2 ring-primary/20 shadow-md cursor-pointer" : isSelectedNode ? "border-primary bg-primary-container/30 scale-[1.005] ring-2 ring-primary/30 shadow-md cursor-pointer" : "bg-surface-container-lowest border-outline-variant/30 shadow-sm cursor-grab hover:bg-surface-container-low"}`}>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-[11px] text-on-surface-variant font-mono font-bold shrink-0">#{idx + 1}</span>
                        <span className="text-xs font-black uppercase tracking-wider text-on-surface truncate">{sec.type}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {activeRole === "admin" && (
                          <button type="button" onClick={(e) => { e.stopPropagation(); setHasUnsavedChanges(true); setFormSections(prev => prev.filter(x => x.id !== sec.id)); if (isSelectedNode) setSelectedSequenceId(null); }} className="text-[10px] font-bold text-on-surface-variant hover:text-error px-1 transition-colors cursor-pointer flex items-center">
                            <span className="material-symbols-outlined !text-[14px]">close</span> Remove
                          </button>
                        )}
                        <span className="material-symbols-outlined text-outline text-[16px] select-none">drag_handle</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="space-y-2">
              <h4 className="text-[10px] font-black text-on-surface-variant uppercase tracking-widest mb-1">Add Block Element</h4>
              <div className="grid grid-cols-1 gap-1.5 bg-surface-container p-3 rounded-xl border border-outline-variant/30 shadow-inner h-fit">
                {uniqueContentSectionsList.map(tmpl => (
                  <div key={tmpl.id} className="p-2.5 border border-outline-variant/30 bg-surface-container-lowest hover:bg-primary-container/10 hover:border-primary/50 rounded-xl flex items-center justify-between shadow-sm transition-all group select-none">
                    <span className="text-xs font-black text-on-surface uppercase tracking-wider flex items-center gap-1.5">
                      <span className="material-symbols-outlined !text-[14px] opacity-60 shrink-0 text-on-surface-variant">label</span> 
                      {tmpl.type}
                    </span>
                    <button type="button" onClick={() => handleAddSectionBelow(tmpl)} className="w-6 h-6 rounded-lg bg-surface-container hover:bg-primary border border-outline-variant/30 hover:border-primary text-on-surface-variant group-hover:text-on-primary flex items-center justify-center font-black text-xs transition-colors cursor-pointer">
                      <span className="material-symbols-outlined !text-[16px]">add</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      <div 
        className={`fixed left-0 right-0 z-[100] px-4 md:px-8 transition-all duration-300 ease-out flex justify-center pointer-events-none ${
          hasUnsavedChanges || (editorActiveTab === "content" && chordMode === "Keyboard")
            ? (isScrollingDown ? "bottom-6 opacity-100" : "bottom-[85px] opacity-100") 
            : "-bottom-24 opacity-0"
        }`}
      >
      </div>

      {confirmClearSectionId && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[200000] flex items-center justify-center p-4 select-none animate-in fade-in duration-150">
          <div className="bg-surface-container border border-outline-variant/30 rounded-2xl shadow-2xl p-6 max-w-sm w-full space-y-4 text-center animate-in zoom-in-95 duration-200">
            <div className="w-12 h-12 bg-error/10 text-error rounded-full flex items-center justify-center text-xl mx-auto mb-2 shadow-sm border border-error/20">
              <span className="material-symbols-outlined text-[24px]">backspace</span>
            </div>
            <div className="space-y-1">
              <h4 className="font-extrabold text-base text-on-surface tracking-tight">Clear All Chords?</h4>
              <p className="text-[13px] text-on-surface-variant font-medium leading-relaxed">
                Are you sure you want to remove all chords from this section? This action cannot be undone.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-2">
              <button type="button" onClick={() => setConfirmClearSectionId(null)} className="py-3 bg-surface-container-high hover:bg-surface-bright text-on-surface text-[11px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer">Cancel</button>
              <button type="button" onClick={executeClearChords} className="py-3 bg-error hover:bg-error/90 text-on-error text-[11px] font-black uppercase tracking-wider rounded-xl shadow-md transition-all active:scale-95 cursor-pointer">Clear Chords</button>
            </div>
          </div>
        </div>
      )}

      {isConfirmExitModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[20000] flex items-center justify-center p-4 select-none animate-in fade-in duration-150">
          <div className="bg-surface-container border border-outline-variant/30 rounded-2xl shadow-2xl p-6 max-w-sm w-full space-y-4">
            <div className="space-y-1">
              <h4 className="font-extrabold text-base text-on-surface tracking-tight">Unsaved Modifications</h4>
              <p className="text-xs text-on-surface-variant font-medium leading-relaxed">You have active modifications inside your arrangement canvas layers. Discard changes and close workspace?</p>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button type="button" onClick={() => { setIsConfirmExitModalOpen(false); setPendingNavigationUrl(null); }} className="py-2.5 bg-surface-container-high hover:bg-surface-bright text-on-surface text-[11px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer">Keep Editing</button>
              <button type="button" onClick={() => { 
                  setHasUnsavedChanges(false); 
                  setIsConfirmExitModalOpen(false); 
                  // ✅ SURGICAL FIX: Hard route execution on discard
                  if (pendingNavigationUrl) {
                    router.push(pendingNavigationUrl);
                  } else if (editingSongId !== "new") {
                    router.push(toAppPath(`/songs/${editingSongId}`));
                  } else {
                    router.push('/songs');
                  }
                }} 
                className="py-2.5 bg-error hover:bg-error/90 text-on-error text-[11px] font-black uppercase tracking-wider rounded-xl shadow-md transition-all active:scale-95 cursor-pointer"
              >
                Discard & Exit
              </button>
            </div>
          </div>
        </div>
      )}

      {duplicateWarning && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[200000] flex items-center justify-center p-4 select-none animate-in fade-in duration-150">
          <div className="bg-surface-container border border-outline-variant/30 rounded-2xl shadow-2xl p-6 max-w-sm w-full space-y-4">
            <div className="w-12 h-12 bg-secondary-container/30 text-secondary rounded-full flex items-center justify-center text-2xl mb-2 shadow-sm border border-secondary/30">
              <span className="material-symbols-outlined text-[24px]">warning</span>
            </div>
            <div className="space-y-1">
              <h4 className="font-extrabold text-base text-on-surface tracking-tight">Duplicate Song Detected</h4>
              <p className="text-[13px] text-on-surface-variant font-medium leading-relaxed">
                <strong className="text-on-surface">"{duplicateWarning.title}"</strong> by <strong className="text-on-surface">{duplicateWarning.artist}</strong> is already in the database.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-2 pt-2">
              <button type="button" onClick={() => router.push(toAppPath(`/songs/${duplicateWarning.id}/edit`))} className="py-3 bg-primary hover:bg-primary/90 text-on-primary text-[11px] font-black uppercase tracking-wider rounded-xl shadow-md transition-all cursor-pointer">Open Existing Song</button>
              <button type="button" onClick={() => { setDismissedDuplicateIds(prev => [...prev, duplicateWarning.id]); setDuplicateWarning(null); }} className="py-3 bg-surface-container-high hover:bg-surface-bright text-on-surface text-[11px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer">Ignore & Create Anyway</button>
            </div>
          </div>
        </div>
      )}

     {sectionModalConfig.isOpen && (
        // ✅ SURGICAL FIX: Bumped from z-[12000] to z-[250000]
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[250000] flex items-end md:items-center justify-center md:p-4 animate-in fade-in duration-200">
          <div className="w-full bg-surface-container-low rounded-t-3xl md:rounded-3xl h-[85vh] md:h-[600px] max-w-lg flex flex-col shadow-2xl animate-in slide-in-from-bottom-full duration-200 overflow-hidden border border-outline-variant/20">
            <div className="relative flex items-center justify-center p-4 md:p-5 border-b border-outline-variant/30 bg-surface-container shrink-0">
              <button type="button" onClick={() => { setPendingTimelineInsertionIndex(null); setPendingTimelineAnchorSectionId(null); setPendingTimelineSourceSectionId(null); setSectionModalConfig({ isOpen: false, mode: "add" }); }} className="absolute right-4 w-8 h-8 flex items-center justify-center rounded-full bg-surface-container-high text-on-surface-variant hover:bg-surface-bright transition-colors cursor-pointer">
                <span className="material-symbols-outlined !text-[16px]">close</span>
              </button>
              <h3 className="text-base font-black text-on-surface tracking-tight">{sectionModalConfig.mode === "add" ? "Add New Sections" : "Reassign Section"}</h3>
            </div>
            <div className="p-4 bg-surface-container shrink-0">
              <input type="text" placeholder="Search for a new section" value={sectionModalSearch} onChange={e => setSectionModalSearch(e.target.value)} className="w-full bg-surface-container-highest rounded-xl py-2.5 px-4 text-[13px] font-bold text-on-surface placeholder:text-on-surface-variant outline-none border border-outline-variant/30 focus:border-primary transition-colors" />
            </div>
            <div ref={sectionCatalogListRef} className="flex-1 overflow-y-auto px-4 pb-4 space-y-2.5 custom-scrollbar bg-surface-container-low pt-2">
              {dynamicCatalogOptions.filter(tmpl => tmpl.computedDisplay.toLowerCase().includes(sectionModalSearch.toLowerCase())).map(tmpl => {
                const isSelected = sectionModalSelected === tmpl.computedId;
                return (
                  <button key={tmpl.computedId} type="button" aria-pressed={isSelected} onClick={() => setSectionModalSelected(tmpl.computedId)} className={`w-full flex items-center justify-between p-3 rounded-2xl transition-all cursor-pointer ${isSelected ? "bg-surface-container ring-2 ring-primary/50 shadow-sm" : "bg-surface-container border border-outline-variant/30 shadow-sm hover:bg-surface-container-high"}`}>
                    <div className="flex items-center gap-3.5">
                      <div className={`w-8 h-8 rounded-full border flex items-center justify-center text-[10px] font-black ${tmpl.color}`}>{tmpl.abbr}</div>
                      <span className="text-[14px] font-bold text-on-surface tracking-tight">{tmpl.computedDisplay}</span>
                    </div>
                    <div className={`w-5 h-5 rounded-full border-[2.5px] flex items-center justify-center ${isSelected ? "border-primary" : "border-outline-variant/40"}`}>{isSelected && <div className="w-2.5 h-2.5 rounded-full bg-primary" />}</div>
                  </button>
                );
              })}
            </div>
            <div className="p-4 bg-surface-container border-t border-outline-variant/30 shrink-0 pb-safe">
              <button type="button" disabled={!sectionModalSelected} onClick={handleSectionModalSubmit} className={`w-full py-3.5 rounded-xl text-[14px] font-black tracking-wide transition-colors ${sectionModalSelected ? "bg-primary text-on-primary hover:bg-primary/90 cursor-pointer shadow-md" : "bg-surface-container-highest text-on-surface-variant cursor-not-allowed"}`}>Select</button>
            </div>
          </div>
        </div>
      )}

      {pendingTimelineSectionType && (
        <div className="fixed inset-0 z-[250001] flex items-end justify-center bg-black/60 backdrop-blur-sm md:items-center md:p-4">
          {(() => {
            const anchor = formSections.find((section) => section.id === pendingTimelineAnchorSectionId);
            const source = formSections.find((section) => section.id === pendingTimelineSourceSectionId);
            const currentIndex = anchor
              ? formSections.findIndex((section) => section.id === anchor.id)
              : currentTimelineChapter
                ? formSections.findIndex((section) => section.id === currentTimelineChapter.id)
                : -1;
            const addAt = (index: number) => {
              if (source) handleDuplicateTimelineSection(source.id, index);
              else handleAddTimelineSection(pendingTimelineSectionType, index);
              setPendingTimelineSectionType(null);
              setPendingTimelineAnchorSectionId(null);
              setPendingTimelineSourceSectionId(null);
              setPendingTimelineInsertionIndex(null);
            };
            return (
          <div role="dialog" aria-modal="true" aria-labelledby="timeline-insert-title" className="w-full max-w-sm space-y-4 rounded-t-3xl border border-outline-variant/30 bg-surface-container p-5 shadow-2xl md:rounded-2xl">
            <div>
              <h3 id="timeline-insert-title" className="text-sm font-black text-on-surface">Where should this section go?</h3>
              <p className="mt-1 text-xs text-on-surface-variant">
                {source
                  ? `Place ${source.label} around ${anchor?.label ?? currentTimelineChapter?.label ?? "the selected position"}.`
                  : `Add ${pendingTimelineSectionType} before or after ${anchor?.label ?? (currentTimelineChapter ? `the current section (${currentTimelineChapter.label})` : "the selected position")}.`}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  if (currentIndex < 0) {
                    if (source && anchor) return;
                    addAt(0);
                  } else {
                    addAt(currentIndex);
                  }
                }}
                className="w-full rounded-xl bg-primary px-4 py-3 text-center text-xs font-black text-on-primary hover:bg-primary/90"
              >
                {anchor ? `Before ${anchor.label}` : currentTimelineChapter ? "Before current section" : "Add at the beginning"}
              </button>
              <button
                type="button"
                onClick={() => addAt(currentIndex < 0 ? formSections.length : currentIndex + 1)}
                className="w-full rounded-xl bg-primary px-4 py-3 text-center text-xs font-black text-on-primary hover:bg-primary/90"
              >
                {anchor ? `After ${anchor.label}` : currentTimelineChapter ? "After current section" : "Add at the end"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingTimelineSourceSectionId(null);
                  setPendingTimelineSectionType(null);
                  setSectionModalSearch("");
                  setSectionModalSelected(dynamicCatalogOptions[0]?.computedId ?? null);
                  setSectionModalConfig({ isOpen: true, mode: "add" });
                }}
                className="col-span-2 w-full rounded-xl border border-outline-variant/30 bg-surface-container-low px-4 py-3 text-xs font-bold text-on-surface hover:bg-surface-container-high"
              >
                Add a new section instead
              </button>
              <button
                type="button"
                disabled={existingSectionOptions.length === 0}
                onClick={() => {
                  setPendingTimelineSourceSectionId(null);
                  setPendingTimelineSectionType(null);
                  setExistingSectionModalSearch("");
                  setExistingSectionModalSelected(existingSectionOptions[0]?.id ?? null);
                  setIsExistingSectionModalOpen(true);
                }}
                className="col-span-2 w-full rounded-xl border border-outline-variant/30 bg-surface-container-low px-4 py-3 text-xs font-bold text-on-surface hover:bg-surface-container-high disabled:cursor-not-allowed disabled:opacity-40"
              >
                Add an existing section instead
              </button>
              <button type="button" onClick={() => { setPendingTimelineSectionType(null); setPendingTimelineAnchorSectionId(null); setPendingTimelineSourceSectionId(null); setPendingTimelineInsertionIndex(null); }} className="col-span-2 w-full rounded-xl px-4 py-2 text-xs font-bold text-on-surface-variant hover:bg-surface-container-high">
                Cancel
              </button>
            </div>
          </div>
            );
          })()}
        </div>
      )}

      {isExistingSectionModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[250000] flex items-end md:items-center justify-center md:p-4 animate-in fade-in duration-200">
          <div role="dialog" aria-modal="true" aria-labelledby="existing-section-modal-title" className="w-full bg-surface-container-low rounded-t-3xl md:rounded-3xl h-[85vh] md:h-[600px] max-w-lg flex flex-col shadow-2xl animate-in slide-in-from-bottom-full duration-200 overflow-hidden border border-outline-variant/20">
            <div className="relative flex items-center justify-center p-4 md:p-5 border-b border-outline-variant/30 bg-surface-container shrink-0">
              <button type="button" onClick={() => { setPendingTimelineInsertionIndex(null); setPendingTimelineAnchorSectionId(null); setPendingTimelineSourceSectionId(null); setIsExistingSectionModalOpen(false); }} className="absolute right-4 w-8 h-8 flex items-center justify-center rounded-full bg-surface-container-high text-on-surface-variant hover:bg-surface-bright transition-colors cursor-pointer">
                <span className="material-symbols-outlined !text-[16px]">close</span>
              </button>
              <h3 id="existing-section-modal-title" className="text-base font-black text-on-surface tracking-tight">Add Existing Section</h3>
            </div>
            <div className="p-4 bg-surface-container shrink-0">
              <input type="text" placeholder="Search existing sections" value={existingSectionModalSearch} onChange={e => setExistingSectionModalSearch(e.target.value)} className="w-full bg-surface-container-highest rounded-xl py-2.5 px-4 text-[13px] font-bold text-on-surface placeholder:text-on-surface-variant outline-none border border-outline-variant/30 focus:border-primary transition-colors" />
            </div>
            <div ref={existingSectionListRef} className="flex-1 overflow-y-auto px-4 pb-4 space-y-2.5 custom-scrollbar bg-surface-container-low pt-2">
              {existingSectionOptions.filter(opt => opt.label.toLowerCase().includes(existingSectionModalSearch.toLowerCase()) || opt.previewLine.toLowerCase().includes(existingSectionModalSearch.toLowerCase())).map(opt => {
                const isSelected = existingSectionModalSelected === opt.id;
                return (
                  <button key={opt.id} type="button" aria-pressed={isSelected} onClick={() => setExistingSectionModalSelected(opt.id)} className={`w-full flex items-center justify-between gap-3 p-3 rounded-2xl text-left transition-all cursor-pointer ${isSelected ? "bg-surface-container ring-2 ring-primary/50 shadow-sm" : "bg-surface-container border border-outline-variant/30 shadow-sm hover:bg-surface-container-high"}`}>
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <div className={`w-8 h-8 shrink-0 rounded-full border flex items-center justify-center text-[10px] font-black ${opt.color}`}>{opt.abbr}</div>
                      <div className="min-w-0 flex-1">
                        <span className="block text-[14px] font-bold text-on-surface tracking-tight truncate">{opt.label}</span>
                        {opt.previewLine && (
                          <span className="block text-[11px] font-medium text-on-surface-variant truncate">{opt.previewLine}</span>
                        )}
                      </div>
                    </div>
                    <div className={`w-5 h-5 shrink-0 rounded-full border-[2.5px] flex items-center justify-center ${isSelected ? "border-primary" : "border-outline-variant/40"}`}>{isSelected && <div className="w-2.5 h-2.5 rounded-full bg-primary" />}</div>
                  </button>
                );
              })}
            </div>
            <div className="p-4 bg-surface-container border-t border-outline-variant/30 shrink-0 pb-safe">
              <button type="button" disabled={!existingSectionModalSelected} onClick={handleExistingSectionModalSubmit} className={`w-full py-3.5 rounded-xl text-[14px] font-black tracking-wide transition-colors ${existingSectionModalSelected ? "bg-primary text-on-primary hover:bg-primary/90 cursor-pointer shadow-md" : "bg-surface-container-highest text-on-surface-variant cursor-not-allowed"}`}>Select</button>
            </div>
          </div>
        </div>
      )}

      {duplicateDurationPrompt && (
        <div className="fixed inset-0 z-[250002] flex items-end justify-center bg-black/60 p-4 backdrop-blur-sm md:items-center">
          <div role="dialog" aria-modal="true" aria-labelledby="duplicate-duration-title" className="w-full max-w-sm space-y-4 rounded-2xl border border-outline-variant/30 bg-surface-container p-5 shadow-2xl">
            <div>
              <h3 id="duplicate-duration-title" className="text-sm font-black text-on-surface">This section is duplicated</h3>
              <p className="mt-2 text-xs leading-relaxed text-on-surface-variant">
                This duration is already shared with the first {duplicateDurationPrompt.sectionType} iteration. Choose how to continue.
              </p>
            </div>
            <div className="grid gap-2">
              <button type="button" onClick={() => setDuplicateDurationPrompt(null)} className="w-full rounded-xl border border-outline-variant/40 bg-surface-container-low px-4 py-3 text-xs font-bold text-on-surface hover:bg-surface-container-high">
                Keep Duration
              </button>
              <button type="button" onClick={createSeparateOccurrenceAndApplyDurationChange} className="w-full rounded-xl bg-primary px-4 py-3 text-xs font-black text-on-primary hover:bg-primary/90">
                Create new section
              </button>
            </div>
          </div>
        </div>
      )}

      {sectionAdjustmentsConfig.isOpen && sectionAdjustmentsConfig.sectionType && (
        // ✅ SURGICAL FIX: Bumped from z-[13000] to z-[250000]
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[250000] flex items-end justify-center animate-in fade-in duration-200">
          {(() => {
            const sType = sectionAdjustmentsConfig.sectionType!;
            const timingTuple = getCentralizedMetricsTuple(sType);
            
            const sec = formSections.find(s => s.id === sectionAdjustmentsConfig.sectionId);
            const processedLines = sec ? sec.content.split("\n")
              .map((rawText, sourceLineIndex) => ({ rawText, sourceLineIndex, cleanText: rawText.replace(/\[[^\]]+\]/g, "").replace(/\{[^\}]+\}/g, "").trim() }))
              .filter(l => l.cleanText.length > 0) : [];
            const totalLines = processedLines.length;
            
            const autoSpreadMeasures = totalLines > 0 ? Math.floor(timingTuple.measures / totalLines) : 0;
            const remainderMeasures = totalLines > 0 ? timingTuple.measures % totalLines : 0;
            const autoSpreadBeats = totalLines > 0 ? Math.floor(timingTuple.beats / totalLines) : 0;
            const remainderBeats = totalLines > 0 ? timingTuple.beats % totalLines : 0;

            const currentLinesMetrics = processedLines.map((line, lIdx) => {
              const explicitOverride = lineOverrides?.[sType]?.[line.sourceLineIndex];
              if (explicitOverride) return explicitOverride;
              return {
                measures: autoSpreadMeasures + (lIdx < remainderMeasures ? 1 : 0),
                beats: autoSpreadBeats + (lIdx < remainderBeats ? 1 : 0)
              };
            });

            const handleAdjustLineMetricValueLocal = (lineIdx: number, field: "measures" | "beats", delta: number) => {
              const currentVal = currentLinesMetrics[lineIdx][field];
              const proposedVal = Math.max(0, currentVal + delta);
              if (field === "beats" && proposedVal > 3) return;

              const targetSectionId = sectionAdjustmentsConfig.sectionId;
              if (!targetSectionId) return;
              handleContentLineTimingChange(
                targetSectionId,
                sType,
                processedLines[lineIdx].sourceLineIndex,
                field,
                proposedVal,
              );
            };

            return (
              <div className="w-full bg-surface-container-low rounded-t-3xl max-w-lg flex flex-col shadow-2xl animate-in slide-in-from-bottom-full duration-200 overflow-hidden border border-outline-variant/20">
                <div className="relative flex flex-col items-center justify-center pt-4 border-b border-outline-variant/30 bg-surface-container shrink-0">
                  <div className="flex w-full px-4 items-center justify-center mb-4 relative">
                    <button type="button" onClick={() => setSectionAdjustmentsConfig({ isOpen: false, sectionType: null, sectionId: null })} className="absolute left-4 w-7 h-7 flex items-center justify-center rounded-full bg-surface-container-high text-on-surface-variant hover:bg-surface-bright font-bold transition-colors cursor-pointer">
                      <span className="material-symbols-outlined !text-[16px]">close</span>
                    </button>
                    <h3 className="text-[14px] font-black text-on-surface tracking-tight uppercase">{sType} Adjustments</h3>
                  </div>
                  
                  <div className="flex w-full px-4 gap-6 text-[11px] uppercase tracking-wider font-black select-none">
                    <button type="button" onClick={() => setAdjustmentsModalTab("section")} className={`pb-3 transition-all border-b-[3px] cursor-pointer ${adjustmentsModalTab === "section" ? 'border-primary text-primary' : 'border-transparent text-on-surface-variant hover:text-on-surface'}`}>Section Master</button>
                    <button type="button" onClick={() => setAdjustmentsModalTab("lines")} className={`pb-3 transition-all border-b-[3px] cursor-pointer ${adjustmentsModalTab === "lines" ? 'border-primary text-primary' : 'border-transparent text-on-surface-variant hover:text-on-surface'}`}>Line Measures</button>
                  </div>
                </div>
                
                <div className="p-4 md:p-5 space-y-3 flex-1 overflow-y-auto max-h-[55vh] custom-scrollbar">
                  {adjustmentsModalTab === "section" ? (
                    <>
                      {[
                        { label: "Total Measures (M)", field: "measures" as const },
                        { label: "Total Beats (B)", field: "beats" as const, max: 3 },
                        { label: "Repeat Block (R)", field: "repeats" as const },
                        { label: "Head Padding (H)", field: "head_m" as const },
                        { label: "Tail Padding (T)", field: "tail_m" as const },
                      ].map(item => (
                        <div key={item.field} className="flex items-center justify-between p-3.5 bg-surface-container border border-outline-variant/30 rounded-2xl shadow-sm">
                          <span className="text-xs font-black text-on-surface">{item.label}</span>
                          <div className="flex items-center bg-surface-container-highest rounded-xl overflow-hidden border border-outline-variant/40 h-9 transition-colors focus-within:border-primary focus-within:ring-1 focus-within:ring-primary">
                            <button type="button" onClick={() => sectionAdjustmentsConfig.sectionId && handleContentTimingChange(sectionAdjustmentsConfig.sectionId, sType, item.field, Math.max(0, (timingTuple[item.field] || 0) - 1))} className="w-10 h-full flex items-center justify-center text-on-surface-variant font-bold hover:bg-surface-bright hover:text-primary transition-colors cursor-pointer">－</button>
                            <span className="w-10 text-center font-mono font-black text-on-surface text-xs">{timingTuple[item.field] || 0}</span>
                            <button type="button" onClick={() => sectionAdjustmentsConfig.sectionId && handleContentTimingChange(sectionAdjustmentsConfig.sectionId, sType, item.field, Math.min(item.max ?? 999, (timingTuple[item.field] || 0) + 1))} className="w-10 h-full flex items-center justify-center text-on-surface-variant font-bold hover:bg-surface-bright hover:text-primary transition-colors cursor-pointer">＋</button>
                          </div>
                        </div>
                      ))}
                    </>
                  ) : (
                    <>
                      {processedLines.length > 0 ? processedLines.map((line, lineIdx) => {
                         const lineMetrics = currentLinesMetrics[lineIdx];
                         return (
                            <div key={lineIdx} className="flex flex-col sm:flex-row sm:items-center justify-between p-3.5 bg-surface-container border border-outline-variant/30 rounded-2xl shadow-sm gap-3">
                              <span className="text-[11px] font-bold text-on-surface truncate flex-1 leading-snug">
                                Line {lineIdx + 1}: <span className="font-medium text-on-surface-variant ml-1">{line.cleanText}</span>
                              </span>
                              
                              <div className="flex items-center gap-2 shrink-0">
                                  <div className="flex items-center bg-surface-container-highest rounded-xl overflow-hidden border border-outline-variant/40 h-8 transition-colors">
                                    <div className="px-1.5 text-[9px] font-black text-on-surface-variant opacity-70 bg-surface-container-lowest border-r border-outline-variant/30 flex items-center h-full">M</div>
                                    <button type="button" onClick={() => handleAdjustLineMetricValueLocal(lineIdx, "measures", -1)} className="w-7 h-full flex items-center justify-center text-on-surface-variant font-bold hover:bg-surface-bright cursor-pointer">－</button>
                                    <span className="w-5 text-center font-mono font-black text-on-surface text-[11px]">{lineMetrics.measures}</span>
                                    <button type="button" onClick={() => handleAdjustLineMetricValueLocal(lineIdx, "measures", 1)} className="w-7 h-full flex items-center justify-center text-on-surface-variant font-bold hover:bg-surface-bright cursor-pointer">＋</button>
                                  </div>
                                  <div className="flex items-center bg-surface-container-highest rounded-xl overflow-hidden border border-outline-variant/40 h-8 transition-colors">
                                    <div className="px-1.5 text-[9px] font-black text-on-surface-variant opacity-70 bg-surface-container-lowest border-r border-outline-variant/30 flex items-center h-full">B</div>
                                    <button type="button" onClick={() => handleAdjustLineMetricValueLocal(lineIdx, "beats", -1)} className="w-7 h-full flex items-center justify-center text-on-surface-variant font-bold hover:bg-surface-bright cursor-pointer">－</button>
                                    <span className="w-4 text-center font-mono font-black text-on-surface text-[11px]">{lineMetrics.beats}</span>
                                    <button type="button" onClick={() => handleAdjustLineMetricValueLocal(lineIdx, "beats", 1)} className="w-7 h-full flex items-center justify-center text-on-surface-variant font-bold hover:bg-surface-bright cursor-pointer">＋</button>
                                  </div>
                              </div>
                            </div>
                         );
                      }) : (
                        <div className="text-center py-8 text-on-surface-variant text-[11px] uppercase tracking-wider font-black">No lines available in this section</div>
                      )}
                    </>
                  )}
                </div>

                <div className="p-4 border-t border-outline-variant/30 bg-surface-container shrink-0 pb-safe">
                  <button type="button" onClick={() => { setSectionAdjustmentsConfig({ isOpen: false, sectionType: null, sectionId: null }); }} className="w-full py-3.5 bg-primary text-on-primary hover:bg-primary/90 rounded-xl font-black text-[14px] shadow-md tracking-wide active:scale-[0.98] transition-all cursor-pointer">
                    Apply Adjustments
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {chordPickerConfig.isOpen && chordPickerConfig.sectionType && (
        // ✅ SURGICAL FIX: Bumped from z-[14000] to z-[250000]
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[250000] flex items-end justify-center animate-in fade-in duration-200">
          <div className="w-full bg-surface-container-low rounded-t-3xl max-w-lg flex flex-col shadow-2xl animate-in slide-in-from-bottom-full duration-200 overflow-hidden border border-outline-variant/20">
            
            <div className="relative flex items-center justify-center p-4 border-b border-outline-variant/30 bg-surface-container shrink-0">
              <button type="button" onClick={() => { setMultiSelectedChords([]); setChordPickerConfig({ isOpen: false, sectionType: null, lineIdx: -1, wordIdx: -1, cleanWord: "" }); }} className="absolute left-4 w-7 h-7 flex items-center justify-center rounded-full bg-surface-container-high text-on-surface-variant hover:bg-surface-bright transition-colors cursor-pointer">
                <span className="material-symbols-outlined !text-[16px]">close</span>
              </button>
              <h3 className="text-[14px] font-black text-on-surface tracking-tight">Assign Notation</h3>
            </div>

            <div className="p-4 bg-surface-container border-b border-outline-variant/30 shrink-0">
              <div className="border border-outline-variant/30 rounded-xl p-3 bg-surface-container-lowest min-h-[56px] flex flex-col justify-center">
                {stagedChordsText ? (
                  <div className="flex flex-wrap gap-1 mb-1 font-mono font-black text-[10px] text-primary">
                    {stagedChordsText.split(/\s+/).filter(Boolean).map((c, i) => {
                      const isSelected = selectedStagedChordIndices.includes(i);
                      return (
                        <span 
                          key={i} 
                          onClick={() => setSelectedStagedChordIndices(prev => prev.includes(i) ? prev.filter(x => x !== i) : [...prev, i])}
                          className={`px-1.5 py-0.5 rounded cursor-pointer transition-all border ${isSelected ? 'bg-secondary text-on-secondary border-secondary shadow-sm scale-110' : 'bg-primary-container/30 border-primary/30 hover:bg-primary-container/50'}`}
                        >
                          {c}
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-[10px] font-mono font-bold text-on-surface-variant opacity-50 italic mb-1">[Staging...]</div>
                )}
                <div className="text-xs font-bold text-on-surface">
                  {chordPickerConfig.cleanWord}
                </div>
              </div>

              <div className="flex items-center justify-between mt-3 text-xs font-black text-on-surface-variant select-none">
                <span>{pickerLayoutView === "family" ? `Key of ${getSectionEffectiveKey(chordPickerConfig.sectionType)} Family` : "Manual Key Mode"}</span>
                <button type="button" onClick={() => setPickerLayoutView(pickerLayoutView === "family" ? "manual" : "family")} className="text-primary flex items-center gap-1.5 hover:opacity-80 transition-opacity cursor-pointer">
                  <span className="material-symbols-outlined !text-[14px]">{pickerLayoutView === "family" ? "keyboard" : "auto_awesome"}</span>
                  <span>{pickerLayoutView === "family" ? "Manual Input" : "Key Family"}</span>
                </button>
              </div>
            </div>

            <div className="p-4 space-y-3 flex-1 overflow-y-auto max-h-[45vh] bg-surface-container-low custom-scrollbar">
              {pickerLayoutView === "family" ? (
                <div className="grid grid-cols-4 gap-2">
                  {getDiatonicDeckForKey(getSectionEffectiveKey(chordPickerConfig.sectionType)).map((opt, i) => {
                    const fullLabel = `${opt.root}${opt.suffix}`;
                    return (
                      <button key={i} type="button" onClick={() => handlePickerChordTap(fullLabel)} className="h-12 bg-surface-container hover:bg-surface-container-high active:bg-surface-bright rounded-xl font-bold text-xs shadow-sm flex items-center justify-center border border-outline-variant/30 text-on-surface transition-all cursor-pointer">
                        {fullLabel}
                      </button>
                    );
                  })}
                  <button type="button" onClick={() => setStagedChordsText(p => p.trim() + "/")} className="h-12 bg-surface-container text-primary rounded-xl font-black text-sm shadow-sm flex items-center justify-center border border-outline-variant/30 cursor-pointer hover:bg-surface-container-high">
                    /
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-4 gap-2">
                    {["C", "D", "E", "F", "G", "A", "B"].map(letter => (
                      <button key={letter} type="button" onClick={() => handlePickerChordTap(letter)} className="h-11 bg-surface-container hover:bg-surface-container-high rounded-xl font-bold text-xs shadow-sm flex items-center justify-center border border-outline-variant/30 text-on-surface cursor-pointer">
                        {letter}
                      </button>
                    ))}
                    <button type="button" onClick={() => setStagedChordsText(p => p.trim() + "/")} className="h-11 bg-surface-container hover:bg-surface-container-high text-primary rounded-xl font-black text-sm shadow-sm flex items-center justify-center border border-outline-variant/30 cursor-pointer">
                      /
                    </button>
                  </div>

                  <div className="grid grid-cols-4 gap-2">
                    {["m", "dim", "#", "b"].map(modifier => (
                      <button key={modifier} type="button" onClick={() => handlePickerModifierTap(modifier)} className="h-11 bg-surface-container-highest hover:bg-surface-bright rounded-xl font-black text-xs shadow-sm flex items-center justify-center border border-outline-variant/20 text-on-surface cursor-pointer">
                        {modifier}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <button type="button" onClick={() => handlePickerModifierTap("add")} className="h-11 bg-surface-container hover:bg-surface-container-high rounded-xl font-bold text-xs shadow-sm flex items-center justify-center border border-outline-variant/30 text-on-surface-variant cursor-pointer">add</button>
                    <button type="button" onClick={() => handlePickerModifierTap("sus")} className="h-11 bg-surface-container hover:bg-surface-container-high rounded-xl font-bold text-xs shadow-sm flex items-center justify-center border border-outline-variant/30 text-on-surface-variant cursor-pointer">sus</button>
                    
                    <div className="bg-surface-container hover:bg-surface-container-high rounded-xl border border-outline-variant/30 shadow-sm flex items-center px-3 h-11 relative cursor-pointer">
                      <select 
                        value={manualExtensionNumber} 
                        onChange={e => {
                          const val = e.target.value;
                          setManualExtensionNumber(val);
                          if (val) handlePickerModifierTap(val);
                        }} 
                        className="w-full bg-transparent text-xs font-bold text-on-surface-variant outline-none appearance-none cursor-pointer"
                      >
                        <option value="">Number</option>
                        {["2","4","5","6","7","9","11","13"].map(n => <option key={n} value={n} className="bg-surface-container text-on-surface">{n}</option>)}
                      </select>
                      <span className="material-symbols-outlined !text-[14px] text-on-surface-variant absolute right-3 pointer-events-none">arrow_drop_down</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-outline-variant/30 bg-surface-container flex gap-2 shrink-0 pb-safe">
              <button 
                type="button" 
                onClick={() => {
                  if (selectedStagedChordIndices.length > 0) {
                    setStagedChordsText(prev => {
                      const arr = prev.split(/\s+/).filter(Boolean);
                      return arr.filter((_, i) => !selectedStagedChordIndices.includes(i)).join(" ");
                    });
                    setSelectedStagedChordIndices([]);
                  } else {
                    executeChordPickerRemoval();
                  }
                }} 
                className="flex-1 py-3.5 bg-error/10 hover:bg-error/20 text-error font-black text-xs uppercase tracking-wider rounded-xl transition-all cursor-pointer"
              >
                {selectedStagedChordIndices.length > 0 ? `Remove Selected (${selectedStagedChordIndices.length})` : "Remove All"}
              </button>
              <button type="button" onClick={executeChordPickerConfirm} className="flex-1 py-3.5 bg-primary hover:bg-primary/90 text-on-primary font-black text-xs uppercase tracking-wider rounded-xl shadow-md transition-all active:scale-[0.98] cursor-pointer">
                Confirm
              </button>
            </div>

          </div>
        </div>
      )}

      {isImportModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-md z-[200000] flex items-center justify-center p-4">
          <div className="bg-surface-container rounded-xl p-5 w-full max-w-xl border border-outline-variant/30 shadow-2xl space-y-4 text-on-surface">
            
            <div className="flex justify-between items-center">
              <h4 className="text-base font-black">
                {fetchedLyricsOptions?.some((option) => option.sourceOnly)
                  ? "Selected Genius Source"
                  : fetchedLyricsOptions ? "Select Lyrics Version" : "Import / Edit Plain Text"}
              </h4>
              
              {!fetchedLyricsOptions && (
                <button 
                  type="button" 
                  onClick={handleSmartLyricsFetch} 
                  disabled={isFetchingLyrics} 
                  className="px-3 py-1.5 text-[10px] font-black text-purple-400 bg-purple-500/10 border border-purple-500/20 hover:bg-purple-500/20 rounded-lg shadow-sm disabled:opacity-50 transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined !text-[14px]">
                    {isFetchingLyrics ? "hourglass_empty" : "auto_awesome"}
                  </span>
                  {isFetchingLyrics ? "Searching..." : "Smart Fetch"}
                </button>
              )}
            </div>

            {fetchedLyricsOptions ? (
              <div className="space-y-3 max-h-[55vh] overflow-y-auto custom-scrollbar pr-2 animate-in fade-in zoom-in-95 duration-200">
                {fetchedLyricsOptions.some((option) => option.sourceOnly) && (
                  <p className="text-xs text-on-surface-variant">
                    This is the exact Genius result selected during song setup. Lyrics are not copied into the editor; open the source and use text you have permission to enter.
                  </p>
                )}
                {fetchedLyricsOptions.map((opt, idx) => (
                  <button 
                    key={idx}
                    type="button"
                    disabled={isScrapingSelection && !opt.sourceOnly}
                    onClick={() => {
                      if (opt.sourceOnly && opt.url) {
                        window.open(opt.url, "_blank", "noopener,noreferrer");
                        return;
                      }
                      void handleSelectLyricsCard(opt);
                    }}
                    className={`w-full text-left p-3.5 border border-outline-variant/30 rounded-xl transition-all group shadow-sm bg-surface-container-lowest flex gap-4 items-center ${
                      isScrapingSelection && !opt.sourceOnly ? 'opacity-50 cursor-wait' : 'hover:bg-purple-500/10 hover:border-purple-500/30 cursor-pointer'
                    }`}
                  >
                    {opt.thumbnail ? (
                       <img src={opt.thumbnail} alt="cover" className="w-16 h-16 rounded-md object-cover shadow-sm shrink-0 bg-surface-container-highest border border-outline-variant/30" />
                    ) : (
                       <div className="w-16 h-16 rounded-md bg-surface-container-highest border border-outline-variant/30 flex items-center justify-center shrink-0 shadow-sm text-on-surface-variant text-xl">
                         <span className="material-symbols-outlined text-[24px]">music_note</span>
                       </div>
                    )}
                    
                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between items-start mb-0.5">
                        <span className={`text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded shadow-sm ${idx === 0 ? 'text-purple-400 bg-purple-500/20' : 'text-on-surface-variant bg-surface-container-high'}`}>
                        {opt.sourceOnly ? "Selected Genius source" : isScrapingSelection ? "Processing Plain Lyrics..." : opt.type || "Alternative Version"}
                      </span>
                      </div>
                      <h5 className="font-black text-on-surface text-[15px] tracking-tight truncate">{opt.title}</h5>
                      <p className="text-[11px] font-bold text-on-surface-variant truncate">{opt.artist}</p>
                    </div>
                    {opt.sourceOnly && (
                      <span className="shrink-0 rounded-lg border border-outline-variant/40 px-3 py-2 text-[10px] font-black text-on-surface-variant">
                        Open Genius
                      </span>
                    )}
                  </button>
                ))}
                
                <button 
                  type="button"
                  onClick={() => setFetchedLyricsOptions(null)}
                  className="w-full py-3.5 bg-surface-container-high text-on-surface font-black text-[11px] uppercase tracking-wider rounded-xl hover:bg-surface-bright transition-colors mt-2 cursor-pointer border border-outline-variant/30"
                >
                  Cancel Selection
                </button>
              </div>
            ) : (
              <>
                <textarea 
                  rows={16} 
                  value={pastedRawLyricsText} 
                  placeholder="Paste plain track text format layout sections (e.g. [Verse 1] lines)..." 
                  className="w-full text-[13px] leading-relaxed p-4 border border-outline-variant/30 bg-surface-container-lowest rounded-xl outline-none focus:border-primary text-on-surface font-mono resize-none transition-all shadow-inner custom-scrollbar" 
                  onChange={e => setPastedRawLyricsText(e.target.value)} 
                />
                
                <div className="grid grid-cols-2 gap-2">
                  <button 
                    type="button" 
                    className="py-3 bg-surface-container-high text-on-surface hover:bg-surface-bright transition-colors text-xs font-black rounded-lg cursor-pointer border border-outline-variant/30" 
                    onClick={() => {
                      if (pastedRawLyricsText !== initialModalText) {
                        if (!window.confirm("You have unsaved text changes. Discard?")) return;
                      }
                      setIsImportModalOpen(false);
                      setFetchedLyricsOptions(null);
                    }}
                  >
                    Cancel
                  </button>
                  
                  <button 
                    type="button" 
                    disabled={pastedRawLyricsText === initialModalText || !pastedRawLyricsText.trim()}
                    className="py-3 bg-primary text-on-primary hover:bg-primary/90 transition-colors text-xs font-black rounded-lg shadow-md disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer" 
                    onClick={executeRawLyricsImportAction}
                  >
                    {initialModalText.trim() ? "Apply Modifications" : "Parse & Import"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {isKeyPopupOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[200000] flex items-center justify-center p-4 select-none">
          <form onSubmit={handleSaveModalKeySelection} className="bg-surface-container border border-outline-variant/30 rounded-xl shadow-2xl max-w-md w-full p-5 space-y-4 text-left relative">
            {/* ✅ SURGICAL FIX: Close Button */}
            <button type="button" onClick={() => setIsKeyPopupOpen(false)} className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-full bg-surface-container-high hover:bg-surface-bright text-on-surface-variant transition-colors cursor-pointer">
              <span className="material-symbols-outlined !text-[18px]">close</span>
            </button>
            
            <div className="space-y-0.5">
              <h3 className="text-base font-black text-on-surface tracking-tight">Change Key</h3>
              <p className="text-[11px] font-black text-primary">{formKey ? `Original ${formKey}` : "No Key Assigned"}</p>
            </div>
            
            <div className="grid grid-cols-7 gap-1 bg-surface-container-lowest p-1 rounded-xl border border-outline-variant/30 shadow-inner">
              {BASE_LETTER_ROOTS.map((letter) => {
                const isSelected = modalKeyRoot === letter;
                return <button key={letter} type="button" className={`aspect-square rounded-lg text-center text-xs font-black flex items-center justify-center cursor-pointer ${isSelected ? "bg-primary text-on-primary shadow-sm scale-105" : "bg-surface-container hover:bg-surface-container-high text-on-surface"}`} onClick={() => setModalKeyRoot(letter)}>{letter}</button>;
              })}
            </div>
            
            <div className="grid grid-cols-2 divide-x divide-outline-variant/30 bg-surface-container-lowest rounded-xl border border-outline-variant/30 overflow-hidden shadow-inner h-10">
              <button type="button" className={`text-center text-sm font-black flex items-center justify-center h-full cursor-pointer ${modalKeyAccidental === "b" ? "bg-primary-container/30 text-primary" : "text-on-surface-variant hover:bg-surface-container"}`} onClick={() => setModalKeyAccidental(modalKeyAccidental === "b" ? "" : "b")}>♭</button>
              <button type="button" className={`text-center text-xs font-black flex items-center justify-center h-full cursor-pointer ${modalKeyAccidental === "#" ? "bg-primary-container/30 text-primary" : "text-on-surface-variant hover:bg-surface-container"}`} onClick={() => setModalKeyAccidental(modalKeyAccidental === "#" ? "" : "#")}>#</button>
            </div>

            {/* ✅ SURGICAL FIX: The Checkbox Toggle */}
            <div className="flex items-center gap-3 bg-surface-container-low border border-outline-variant/30 rounded-xl p-3 shadow-sm cursor-pointer" onClick={() => setTransposeChordsInText(!transposeChordsInText)}>
              <div className={`w-5 h-5 rounded border flex items-center justify-center transition-colors ${transposeChordsInText ? 'bg-primary border-primary text-on-primary' : 'bg-surface-container-highest border-outline-variant/50'}`}>
                {transposeChordsInText && <span className="material-symbols-outlined !text-[14px]">check</span>}
              </div>
              <div className="flex flex-col">
                <span className="text-[12px] font-black text-on-surface leading-none">Transpose text chords</span>
                <span className="text-[10px] font-bold text-on-surface-variant mt-0.5">Applies math to content layers</span>
              </div>
            </div>

            <div className="pt-1">
              <button type="submit" className="w-full py-3 bg-primary hover:bg-primary/90 text-on-primary font-black text-xs uppercase tracking-widest rounded-xl shadow-md text-center cursor-pointer">Save Key Change</button>
            </div>
          </form>
        </div>
      )}

      {isTapBpmModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[200000] flex items-center justify-center p-4 select-none">
          <div className="bg-surface-container border border-outline-variant/30 rounded-2xl shadow-2xl max-w-sm w-full p-6 space-y-6 text-center">
            <div className="space-y-1">
              <h3 className="text-xl font-black text-on-surface tracking-tight">Tap Tempo</h3>
              <p className="text-[11px] font-bold text-on-surface-variant">Tap the button to the beat to calculate the exact BPM.</p>
            </div>
            <div onClick={() => setTapTimestamps([])} className="bg-surface-container-lowest border border-outline-variant/30 rounded-xl p-4 shadow-inner h-28 w-full flex items-center justify-center overflow-hidden cursor-pointer hover:bg-surface-container-high transition-colors relative group">
              {tapTimestamps.length === 0 ? (
                <span className="text-on-surface-variant text-sm font-bold italic">Start tapping...</span>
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
                        {Array.from({ length: starsInGroup }).map((_, starIdx) => <span key={starIdx} className={`text-primary font-black leading-none ${tapSizeClass}`}>*</span>)}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="text-5xl font-black text-on-surface tracking-tighter">{formTempo || "--"} <span className="text-sm font-bold text-on-surface-variant tracking-normal">BPM</span></div>
            <button type="button" onClick={(e) => { e.preventDefault(); const now = Date.now(); setTapTimestamps(prev => { if (prev.length > 0 && now - prev[prev.length - 1] > 2500) return [now]; const newTaps = [...prev, now]; if (newTaps.length >= 2) { const intervals = []; for (let i = 1; i < newTaps.length; i++) intervals.push(newTaps[i] - newTaps[i - 1]); const averageInterval = intervals.reduce((sum, val) => sum + val, 0) / intervals.length; setFormTempo(Math.round(60000 / averageInterval).toString()); setHasUnsavedChanges(true); } return newTaps; }); }} className="w-full h-32 bg-primary hover:bg-primary/90 text-on-primary font-black text-3xl rounded-3xl shadow-lg flex items-center justify-center cursor-pointer active:scale-95 transition-transform">TAP</button>
            <button type="button" onClick={() => setIsTapBpmModalOpen(false)} className="w-full py-3.5 bg-surface-container-high hover:bg-surface-bright text-on-surface font-black text-[11px] uppercase rounded-xl cursor-pointer border border-outline-variant/30">Confirm & Close</button>
          </div>
        </div>
      )}

      {isImportDiscoveryModalOpen && (
        <div className="fixed inset-0 z-[200000] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-song-discovery-title"
            className="flex max-h-[88dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-outline-variant/30 bg-surface-container shadow-2xl"
          >
            <header className="border-b border-outline-variant/30 p-5">
              <h2 id="new-song-discovery-title" className="text-base font-black text-on-surface">Song metadata suggestions</h2>
              <p className="mt-1 text-xs text-on-surface-variant">
                Searching for {formTitle} — {formArtist}. Select only results that match this song version. You can continue without any result.
              </p>
            </header>
            <div className="grid grid-cols-2 gap-1 border-b border-outline-variant/30 bg-surface-container-low p-2" role="tablist" aria-label="New song metadata">
              <button
                type="button"
                role="tab"
                aria-selected={importDiscoveryTab === "bpm-key"}
                onClick={() => setImportDiscoveryTab("bpm-key")}
                className={`rounded-lg px-3 py-2 text-xs font-black ${importDiscoveryTab === "bpm-key" ? "bg-primary text-on-primary" : "text-on-surface-variant hover:bg-surface-container-high"}`}
              >
                Key &amp; BPM
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={importDiscoveryTab === "lyrics"}
                onClick={() => setImportDiscoveryTab("lyrics")}
                className={`rounded-lg px-3 py-2 text-xs font-black ${importDiscoveryTab === "lyrics" ? "bg-primary text-on-primary" : "text-on-surface-variant hover:bg-surface-container-high"}`}
              >
                Lyrics · Genius
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
              {importDiscoveryTab === "bpm-key" ? (
                <section role="tabpanel" className="space-y-3">
                  <p className="text-[11px] text-on-surface-variant">
                    BPM and key suggestions are from SongBPM. Choose them independently; selecting a suggestion fills the Details fields.
                  </p>
                  {importDiscoveryMetadataState === "loading" && <p role="status" className="py-4 text-center text-sm text-on-surface-variant">Searching SongBPM…</p>}
                  {importDiscoveryMetadataState === "empty" && <p className="text-sm text-on-surface-variant">No BPM/key results. You can enter these manually in Details.</p>}
                  {importDiscoveryMetadataState === "error" && <p role="alert" className="text-sm text-error">{importDiscoveryMetadataError} You can continue and fill these in later.</p>}
                  {importDiscoveryMetadataResults.map((result, index) => (
                    <div key={`${result.title}-${result.artist}-${result.bpm}-${index}`} className="rounded-xl border border-outline-variant/30 bg-surface-container-lowest p-3">
                      <p className="text-sm font-bold text-on-surface">{result.title} · {result.artist}</p>
                      <p className="mt-1 text-xs text-on-surface-variant">{result.bpm} BPM · Key {result.key}</p>
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          onClick={() => { setFormTempo(String(result.bpm)); setHasUnsavedChanges(true); }}
                          className={`rounded-lg px-3 py-1.5 text-xs font-bold ${formTempo === String(result.bpm) ? "bg-secondary text-on-secondary" : "bg-surface-container-high text-on-surface"}`}
                        >
                          Use {result.bpm} BPM
                        </button>
                        <button
                          type="button"
                          onClick={() => { setFormKey(result.key); setHasUnsavedChanges(true); }}
                          className={`rounded-lg px-3 py-1.5 text-xs font-bold ${formKey === result.key ? "bg-secondary text-on-secondary" : "bg-surface-container-high text-on-surface"}`}
                        >
                          Use key {result.key}
                        </button>
                      </div>
                    </div>
                  ))}
                  {importDiscoveryMetadataState !== "loading" && (
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-xs font-bold text-on-surface-variant">
                        BPM
                        <input
                          type="number"
                          min="30"
                          max="300"
                          value={formTempo}
                          onChange={(event) => { setFormTempo(event.target.value); setHasUnsavedChanges(true); }}
                          className="mt-1 w-full rounded-lg border border-outline-variant/40 bg-surface-container-lowest px-3 py-2 text-on-surface"
                        />
                      </label>
                      <label className="text-xs font-bold text-on-surface-variant">
                        Key
                        <input
                          value={formKey}
                          onChange={(event) => { setFormKey(event.target.value); setHasUnsavedChanges(true); }}
                          className="mt-1 w-full rounded-lg border border-outline-variant/40 bg-surface-container-lowest px-3 py-2 text-on-surface"
                        />
                      </label>
                    </div>
                  )}
                </section>
              ) : (
                <section role="tabpanel" className="space-y-3">
                  <p className="text-[11px] text-on-surface-variant">
                    Select the correct Genius source for this version. Lyrics are not copied automatically; use Genius to view the source and only enter text you are authorized to use.
                  </p>
                  {importDiscoveryLyricsState === "loading" && <p role="status" className="py-4 text-center text-sm text-on-surface-variant">Searching Genius…</p>}
                  {importDiscoveryLyricsState === "empty" && <p className="text-sm text-on-surface-variant">No Genius matches found. You can continue without selecting a source.</p>}
                  {importDiscoveryLyricsState === "error" && <p role="alert" className="text-sm text-error">{importDiscoveryLyricsError} You can continue without a lyrics source.</p>}
                  {importDiscoveryLyricsResults.map((result) => (
                    <div key={result.url} className={`flex items-center gap-3 rounded-xl border p-3 ${importDiscoveryLyricsSelection === result.url ? "border-secondary/50 bg-secondary/5" : "border-outline-variant/30 bg-surface-container-lowest"}`}>
                      {result.thumbnail && <img src={result.thumbnail} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-on-surface">{result.title}</p>
                        <p className="truncate text-xs text-on-surface-variant">{result.artist}</p>
                      </div>
                      <button
                        type="button"
                        aria-pressed={importDiscoveryLyricsSelection === result.url}
                        onClick={() => {
                          setSelectedGeniusSource(result);
                          setImportDiscoveryLyricsSelection(result.url);
                        }}
                        className={`shrink-0 rounded-lg px-3 py-2 text-xs font-bold ${importDiscoveryLyricsSelection === result.url ? "bg-secondary text-on-secondary" : "bg-surface-container-high text-on-surface"}`}
                      >
                        {importDiscoveryLyricsSelection === result.url ? "Selected" : "Select"}
                      </button>
                      <a href={result.url} target="_blank" rel="noreferrer" className="shrink-0 rounded-lg border border-outline-variant/40 px-3 py-2 text-xs font-bold text-on-surface-variant">
                        Open
                      </a>
                    </div>
                  ))}
                  {selectedGeniusSource && (
                    <p className="text-xs text-secondary">
                      Selected source: {selectedGeniusSource.title} · {selectedGeniusSource.artist}
                    </p>
                  )}
                </section>
              )}
            </div>
            <footer className="border-t border-outline-variant/30 p-4">
              <button
                type="button"
                onClick={() => setIsImportDiscoveryModalOpen(false)}
                className="w-full rounded-xl bg-primary px-4 py-3 text-xs font-black uppercase tracking-wide text-on-primary"
              >
                Continue to song editor
              </button>
            </footer>
          </div>
        </div>
      )}

      {isSongMetadataModalOpen && (
        <div className="fixed inset-0 z-[200000] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" aria-labelledby="song-metadata-title" className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-outline-variant/30 bg-surface-container shadow-2xl">
            <div className="flex items-start justify-between border-b border-outline-variant/30 p-5">
              <div>
                <h3 id="song-metadata-title" className="text-base font-black text-on-surface">Choose BPM and key</h3>
                <p className="mt-1 text-[10px] font-semibold text-on-surface-variant">
                  Results scraped from <a href="https://songbpm.com/" target="_blank" rel="noreferrer" className="text-primary underline">SongBPM.com</a> · {formTitle} — {formArtist}
                </p>
              </div>
              <button type="button" onClick={() => setIsSongMetadataModalOpen(false)} aria-label="Close BPM and key results" className="flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high">
                <span className="material-symbols-outlined !text-[18px]">close</span>
              </button>
            </div>
            <div className="space-y-2 overflow-y-auto p-4">
              {isSongMetadataLoading ? (
                <p role="status" className="py-8 text-center text-sm font-bold text-on-surface-variant">Searching SongBPM.com…</p>
              ) : songMetadataError ? (
                <p role="alert" className="py-8 text-center text-sm font-bold text-error">{songMetadataError}</p>
              ) : songMetadataResults.map((result, index) => (
                <button key={`${result.title}-${result.artist}-${result.bpm}-${index}`} type="button" onClick={() => handleSelectSongMetadata(result)} className="flex w-full items-center gap-3 rounded-xl border border-outline-variant/30 bg-surface-container-lowest p-3 text-left hover:border-primary/40 hover:bg-primary/5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 font-mono text-sm font-black text-primary">{result.bpm}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-black text-on-surface">{result.title}</span>
                    <span className="block truncate text-[11px] font-semibold text-on-surface-variant">{result.artist}</span>
                  </span>
                  <span className="shrink-0 rounded-lg bg-surface-container-high px-3 py-1.5 text-xs font-black text-on-surface">{result.key}</span>
                </button>
              ))}
            </div>
            <div className="border-t border-outline-variant/30 p-4">
              <button type="button" onClick={() => setIsSongMetadataModalOpen(false)} className="w-full rounded-xl bg-surface-container-high px-4 py-3 text-xs font-black uppercase tracking-wide text-on-surface hover:bg-surface-bright">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {saveStatus !== "idle" && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[300000] flex items-center justify-center p-4 select-none">
          <style dangerouslySetInnerHTML={{__html: `
            @keyframes dart-x { 0%, 100% { transform: translateX(0) scale(1); } 2%, 6% { transform: translateX(30px) scale(0.9, 1.1) rotate(5deg); } 8%, 50% { transform: translateX(30px) scale(1) rotate(5deg); } 52%, 56% { transform: translateX(-15px) scale(1.1, 0.9) rotate(-2deg); } 58%, 95% { transform: translateX(-15px) scale(1) rotate(-2deg); } }
            @keyframes morph-squish { 0%, 100% { transform: scale(1) rotate(0deg); } 25% { transform: scale(1.2, 0.8) rotate(10deg); } 50% { transform: scale(0.9, 1.15) rotate(-5deg); } 75% { transform: scale(1.05, 0.95) rotate(15deg); } }
            @keyframes float-spin { 0%, 100% { transform: translateY(0) rotate(0deg); } 50% { transform: translateY(-20px) rotate(180deg); } }
            @keyframes pulse-ghost { 0%, 100% { transform: scale(1); opacity: 0.7; } 30% { transform: scale(1.6); opacity: 0.1; } 40% { transform: scale(0.8); opacity: 0.9; } }
            @keyframes blink { 0%, 96%, 100% { transform: scaleY(1); opacity: 1; } 98% { transform: scaleY(0.1); opacity: 0; } }
            .animate-dart-x { animation: dart-x 7s cubic-bezier(0.34, 1.56, 0.64, 1) infinite; }
            .animate-morph-squish { animation: morph-squish 5s ease-in-out infinite; }
            .animate-float-spin { animation: float-spin 19s ease-in-out infinite; }
            .animate-pulse-ghost { animation: pulse-ghost 7s ease-in-out infinite; }
            .animate-blink { animation: blink 4s infinite; transform-origin: center; }
          `}} />
          <div className="absolute inset-0 overflow-hidden pointer-events-none">
            {saveStatus === "saving" && (
              <>
                <Blob color="#3B82F6" w="100px" hasEyes animClass="animate-dart-x" delay="0s" top="20%" left="30%" />
                <Blob color="#60A5FA" w="60px" hasEyes={false} animClass="animate-float-spin" delay="-2s" bottom="30%" right="25%" />
              </>
            )}
            {saveStatus === "success" && (
              <>
                <Blob color="#10B981" w="110px" hasEyes animClass="animate-morph-squish" delay="0s" top="30%" right="30%" />
                <Blob color="#34D399" w="50px" hasEyes={false} animClass="animate-pulse-ghost" delay="-1s" bottom="20%" left="20%" />
              </>
            )}
            {saveStatus === "error" && (
              <>
                <Blob color="#EF4444" w="90px" hasEyes animClass="animate-dart-x" delay="0s" bottom="25%" left="25%" />
                <Blob color="#F87171" w="70px" hasEyes={false} animClass="animate-float-spin" delay="-3s" top="20%" right="20%" />
              </>
            )}
          </div>
          <div className="bg-surface-container rounded-[2rem] shadow-2xl border border-outline-variant/30 p-8 max-w-sm w-full relative z-10 text-center animate-in zoom-in-95 duration-200">
            {saveStatus === "saving" && (
              <>
                <div className="w-16 h-16 border-4 border-primary/20 border-t-primary rounded-full animate-spin mx-auto mb-6" />
                <h3 className="text-xl font-black tracking-tight text-on-surface">Saving Matrix...</h3>
                <p className="text-[13px] font-bold text-on-surface-variant mt-2">Writing arrangement to secure database.</p>
              </>
            )}
            {saveStatus === "success" && (
              <div>
                <div className="w-16 h-16 bg-emerald-500/20 text-emerald-500 rounded-full flex items-center justify-center text-3xl mx-auto mb-6 border border-emerald-500/30">
                  <span className="material-symbols-outlined text-[32px]">check</span>
                </div>
                <h3 className="text-xl font-black tracking-tight text-on-surface">Saved Successfully</h3>
                <p className="text-[13px] font-bold text-on-surface-variant mt-2">Your changes have been safely logged.</p>
              </div>
            )}
            {saveStatus === "error" && (
              <div>
                <div className="w-16 h-16 bg-error/20 text-error rounded-full flex items-center justify-center text-3xl mx-auto mb-6 border border-error/30">
                  <span className="material-symbols-outlined text-[32px]">close</span>
                </div>
                <h3 className="text-xl font-black tracking-tight text-on-surface">Save Failed</h3>
                <div className="bg-error/10 border border-error/20 rounded-xl p-3 mt-4 mb-6">
                  <p className="text-[11px] font-bold text-error font-mono break-words">{saveErrorMessage}</p>
                </div>
                <button onClick={() => setSaveStatus("idle")} className="w-full py-3.5 bg-surface-container-high hover:bg-surface-bright text-on-surface rounded-xl font-black text-xs uppercase shadow-md border border-outline-variant/30 cursor-pointer">Close & Try Again</button>
              </div>
            )}
          </div>
        </div>
      )}
      
      {wheelState && (
        <ChordWheelOverlay 
          config={wheelState} 
          deck={getDiatonicDeckForKey(getSectionEffectiveKey(wheelState.sectionType))} 
          onSelect={handleWheelSelect} 
          onCancel={() => { setWheelState(null); justClosedWheelRef.current = Date.now(); }} 
        />
      )}
      
      {(youtubeVideoId || hasLocalStems) && mounted && (
        <>
          {/* ========================================= */}
          {/* MOBILE COLLAPSED (Portaled to Sidebar)    */}
          {/* ========================================= */}
          {isMobile && !isPlayerExpanded && document.getElementById("media-player-portal-slot") && createPortal(
            <div 
              onClick={() => setIsPlayerExpanded(true)}
              // ✅ SURGICAL FIX: Added dynamic translate-y-full based on modal visibility
              className={`flex items-center justify-between w-full h-[64px] px-4 cursor-pointer bg-[#18181A] rounded-t-2xl shadow-[0_-4px_20px_rgba(0,0,0,0.4)] transition-transform duration-300 ease-in-out border-t border-outline-variant/10 ${
                (chordPickerConfig.isOpen || sectionAdjustmentsConfig.isOpen || sectionModalConfig.isOpen || isExistingSectionModalOpen || pendingTimelineSectionType !== null || isKeyPopupOpen || isTapBpmModalOpen || isSongMetadataModalOpen || isImportModalOpen)
                  ? "translate-y-full pointer-events-none" 
                  : "translate-y-0 active:scale-[0.99]"
              }`}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-10 h-10 rounded-md bg-surface-container flex items-center justify-center shrink-0 overflow-hidden shadow-sm border border-outline-variant/20">
                  {audioSource === "local" || !youtubeVideoId ? (
                    <span className="material-symbols-outlined text-emerald-400 text-[22px]">graphic_eq</span>
                  ) : (
                    <img src={`https://img.youtube.com/vi/${youtubeVideoId}/default.jpg`} alt="thumbnail" className="w-full h-full object-cover opacity-90" />
                  )}
                </div>
                <div className="flex flex-col min-w-0 pr-2 pb-0.5">
                  <h2 className="font-extrabold text-[14px] text-white truncate tracking-tight leading-tight">
                    {formTitle || "Unknown Track"}
                  </h2>
                  <span className="text-[11px] font-semibold text-zinc-400 truncate mt-0.5">
                    {formArtist || "Unknown"}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  aria-label="Song chapters"
                  onClick={(e) => { e.stopPropagation(); setIsTimelineChaptersOpen(true); }}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10"
                >
                  <span className="material-symbols-outlined">format_list_numbered</span>
                </button>
                <button 
                  onClick={(e) => {
                    e.stopPropagation(); 
                    handleTogglePlayback();
                  }}
                  className={`w-10 h-10 flex items-center justify-center shrink-0 transition-transform active:scale-90 ${ytPlaying ? "text-primary" : "text-white"}`}
                >
                  {ytPlaying ? (
                    <svg viewBox="0 0 24 24" className="w-8 h-8 fill-white ml-1"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" /></svg>
                  ) : (
                    <svg viewBox="0 0 24 24" className="w-8 h-8 fill-white ml-1"><path d="M8 5v14l11-7z" /></svg>
                  )}
                </button>
              </div>
            </div>,
            document.getElementById("media-player-portal-slot")!
          )}

          {/* ========================================= */}
          {/* MOBILE EXPANDED                           */}
          {/* ========================================= */}
          {isMobile && isPlayerExpanded && (
            <div className="fixed inset-0 bg-surface z-[200000] overflow-hidden transition-all duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] select-none flex flex-col animate-in slide-in-from-bottom-full">
               <div className="flex items-center justify-between w-full shrink-0 mb-6 pt-safe px-6 mt-4">
                 <button type="button" onClick={() => setIsPlayerExpanded(false)} className="w-10 h-10 flex items-center justify-center bg-surface-container-high rounded-full hover:bg-surface-bright transition-colors shadow-sm active:scale-95 cursor-pointer border border-outline-variant/30 text-on-surface">
                   <span className="material-symbols-outlined text-[20px]">keyboard_arrow_down</span>
                 </button>
                 <span className="text-[10px] font-black uppercase tracking-widest text-on-surface-variant">Now Playing</span>
                 <button type="button" aria-label="Song chapters" onClick={() => setIsTimelineChaptersOpen(true)} className="w-10 h-10 flex items-center justify-center rounded-full bg-surface-container-high text-on-surface">
                   <span className="material-symbols-outlined">format_list_numbered</span>
                 </button>
               </div>

               <div className="flex flex-col items-center justify-center flex-1 px-8">
                  <div className="w-full aspect-square rounded-2xl overflow-hidden shadow-2xl mb-6 border border-outline-variant/20 max-w-[280px] bg-surface-container flex items-center justify-center">
                    {audioSource === "local" || !youtubeVideoId ? (
                      <div className="flex flex-col items-center gap-2 text-emerald-400">
                        <span className="material-symbols-outlined text-[64px]">graphic_eq</span>
                        <span className="text-[11px] font-black uppercase tracking-widest">
                          Multitrack Stems ({stemChannels.length})
                        </span>
                      </div>
                    ) : (
                      <img src={`https://img.youtube.com/vi/${youtubeVideoId}/hqdefault.jpg`} alt="cover" className="w-full h-full object-cover opacity-90" />
                    )}
                  </div>

                  {/* Mobile Expanded Audio Source Switcher */}
                  <div className="flex items-center gap-1 bg-surface-container-high p-1 rounded-xl border border-outline-variant/30 mb-5 w-full max-w-[300px]">
                    <button
                      type="button"
                      onClick={() => switchAudioSource("local")}
                      className={`flex-1 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider cursor-pointer ${
                        audioSource === "local" ? "bg-[#2563eb] text-white" : "text-on-surface-variant"
                      }`}
                    >
                      Stems ({stemChannels.length})
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        isOnline ? switchAudioSource("youtube") : openNoConnectionModal("YouTube playback")
                      }
                      className={`flex-1 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider cursor-pointer ${
                        audioSource === "youtube" ? "bg-[#2563eb] text-white" : "text-on-surface-variant"
                      }`}
                    >
                      YouTube
                    </button>
                  </div>
                  
                  <div className="w-full text-center mb-6">
                    <h2 className="font-black text-2xl text-white tracking-tight mb-1 truncate">{formTitle || "Unknown Track"}</h2>
                    <p className="font-bold text-sm text-zinc-400 truncate">{formArtist || "Unknown Artist"}</p>
                  </div>

                  {/* Scrubber & Time */}
                <div className="w-full max-w-[320px] mb-6">
                  <input 
                    type="range" 
                    min={0} max={ytDuration || 100} step="0.1"
                    value={ytCurrentTime}
                      onChange={(e) => {
                        const t = parseFloat(e.target.value);
                        seekActiveAudio(t);
                      }}
                      className="w-full h-1.5 bg-zinc-700 rounded-full appearance-none outline-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:rounded-full hover:[&::-webkit-slider-thumb]:scale-125 transition-all mb-2"
                    />
                    <div className="flex justify-between text-[11px] font-mono font-bold text-zinc-400 pointer-events-none">
                      <span>{formatTime(ytCurrentTime)}</span>
                      <span>-{formatTime(Math.max(0, ytDuration - ytCurrentTime))}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-center gap-4 sm:gap-6 mb-4 w-full px-4">
                    <button type="button" className="w-12 h-12 rounded-full flex items-center justify-center text-zinc-400 hover:text-white transition-colors cursor-pointer active:scale-90" onClick={(e) => { e.stopPropagation(); seekActiveAudio(Math.max(0, ytCurrentTime - 10)); }}>
                      <span className="material-symbols-outlined text-[28px]">replay_10</span>
                    </button>
                    <button type="button" className="w-12 h-12 rounded-full flex items-center justify-center text-zinc-400 hover:text-white transition-colors cursor-pointer active:scale-90" onClick={(e) => { e.stopPropagation(); seekActiveAudio(Math.max(0, ytCurrentTime - 5)); }}>
                      <span className="material-symbols-outlined text-[28px]">replay_5</span>
                    </button>
                    <button type="button" className="w-20 h-20 bg-white text-[#18181b] rounded-full flex items-center justify-center shadow-[0_0_40px_rgba(255,255,255,0.15)] active:scale-95 transition-transform cursor-pointer outline-none shrink-0" onClick={(e) => { e.stopPropagation(); handleTogglePlayback(); }}>
                      {ytPlaying ? <svg viewBox="0 0 24 24" className="w-10 h-10 fill-current"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" /></svg> : <svg viewBox="0 0 24 24" className="w-10 h-10 fill-current ml-1"><path d="M8 5v14l11-7z" /></svg>}
                    </button>
                    <button type="button" className="w-12 h-12 rounded-full flex items-center justify-center text-zinc-400 hover:text-white transition-colors cursor-pointer active:scale-90" onClick={(e) => { e.stopPropagation(); seekActiveAudio(Math.min(ytDuration || 9999, ytCurrentTime + 5)); }}>
                      <span className="material-symbols-outlined text-[28px]">forward_5</span>
                    </button>
                    <button type="button" className="w-12 h-12 rounded-full flex items-center justify-center text-zinc-400 hover:text-white transition-colors cursor-pointer active:scale-90" onClick={(e) => { e.stopPropagation(); seekActiveAudio(Math.min(ytDuration || 9999, ytCurrentTime + 10)); }}>
                      <span className="material-symbols-outlined text-[28px]">forward_10</span>
                    </button>
                  </div>
               </div>
            </div>
          )}

          {/* ========================================= */}
          {/* DESKTOP FIXED BOTTOM BAR                  */}
          {/* ========================================= */}
          {!isMobile && (
            <div className="fixed bottom-0 left-0 right-0 h-[52px] bg-[#16181d] border-t border-white/10 z-[200000] flex items-center justify-between pl-4 pr-16 gap-4 shadow-[0_-6px_24px_rgba(0,0,0,0.45)] animate-in slide-in-from-bottom-full duration-200 select-none">
              
              {/* LEFT: Compact Track Pill, Source Toggle & Utility Icons */}
              <div className="flex items-center gap-2.5 w-1/3 min-w-[220px]">
                <div className="w-8 h-8 rounded bg-surface-container flex items-center justify-center shrink-0 overflow-hidden border border-white/10">
                  {audioSource === "local" || !youtubeVideoId ? (
                    <span className="material-symbols-outlined text-emerald-400 !text-[18px]">graphic_eq</span>
                  ) : (
                    <img src={`https://img.youtube.com/vi/${youtubeVideoId}/default.jpg`} alt="thumbnail" className="w-full h-full object-cover opacity-90" />
                  )}
                </div>
                <div className="flex flex-col min-w-0">
                  <h2 className="font-extrabold text-[12px] text-zinc-100 truncate tracking-tight leading-none">
                    {formTitle || "Unknown Track"}
                  </h2>
                  <span className="text-[10px] font-medium text-zinc-400 truncate mt-0.5 leading-none">
                    {formArtist || "Unknown Artist"}
                  </span>
                </div>
                <div className="flex items-center bg-[#0e0e10] p-0.5 rounded-lg border border-white/10 shrink-0">
                  <button
                    type="button"
                    onClick={() => switchAudioSource("local")}
                    className={`px-2 py-1 rounded-md text-[9px] font-black uppercase tracking-wider cursor-pointer transition-colors ${
                      audioSource === "local" ? "bg-[#2563eb] text-white" : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    Stems ({stemChannels.length})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      isOnline ? switchAudioSource("youtube") : openNoConnectionModal("YouTube playback")
                    }
                    className={`px-2 py-1 rounded-md text-[9px] font-black uppercase tracking-wider cursor-pointer transition-colors ${
                      audioSource === "youtube" ? "bg-[#2563eb] text-white" : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    YT
                  </button>
                </div>
                <div className="h-5 w-px bg-white/10 mx-0.5 shrink-0" />
                <button
                  type="button"
                  aria-label="Song chapters"
                  title="Song chapters"
                  onClick={() => setIsTimelineChaptersOpen(true)}
                  className="flex flex-col items-center justify-center h-9 px-2 rounded-md text-zinc-300 hover:bg-white/10 hover:text-white transition-colors shrink-0 cursor-pointer"
                >
                  <span className="material-symbols-outlined !text-[17px] leading-none">format_list_numbered</span>
                  <span className="text-[7px] font-black uppercase tracking-widest text-zinc-400 mt-0.5 leading-none">Sections</span>
                </button>
              </div>

              {/* CENTER: FL Studio Mobile–Style DAW Transport */}
              <div className="flex items-center justify-center gap-3 w-1/3 min-w-[260px]">
                <button
                  type="button"
                  title="Rewind to start"
                  onClick={(e) => {
                    e.stopPropagation();
                    seekActiveAudio(0);
                  }}
                  className="flex flex-col items-center justify-center h-9 px-2 rounded-md text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer active:scale-90"
                >
                  <span className="material-symbols-outlined !text-[18px] leading-none">skip_previous</span>
                  <span className="text-[7px] font-black uppercase tracking-widest text-zinc-400 mt-0.5 leading-none">Rewind</span>
                </button>

                <button
                  type="button"
                  title="Back 5s"
                  onClick={(e) => {
                    e.stopPropagation();
                    seekActiveAudio(Math.max(0, ytCurrentTime - 5));
                  }}
                  className="flex items-center justify-center h-8 w-8 rounded-md text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer active:scale-90"
                >
                  <span className="material-symbols-outlined !text-[19px]">replay_5</span>
                </button>

                <button 
                  type="button"
                  aria-label={ytPlaying ? "Pause" : "Play"}
                  className={`w-9 h-9 rounded-full border flex items-center justify-center transition-all active:scale-95 cursor-pointer outline-none shrink-0 ${
                    ytPlaying
                      ? "border-sky-400 bg-sky-500/20 text-sky-300 shadow-[0_0_14px_rgba(56,189,248,0.28)]"
                      : "border-white/75 bg-white/10 text-white hover:bg-white/20"
                  }`}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleTogglePlayback();
                  }}
                >
                  {ytPlaying ? (
                    <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" /></svg>
                  ) : (
                    <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current ml-0.5"><path d="M8 5v14l11-7z" /></svg>
                  )}
                </button>

                <button
                  type="button"
                  title="Forward 5s"
                  onClick={(e) => {
                    e.stopPropagation();
                    seekActiveAudio(Math.min(ytDuration || 9999, ytCurrentTime + 5));
                  }}
                  className="flex items-center justify-center h-8 w-8 rounded-md text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer active:scale-90"
                >
                  <span className="material-symbols-outlined !text-[19px]">forward_5</span>
                </button>

                <div className="h-5 w-px bg-white/10 mx-0.5 shrink-0" />

                <button
                  type="button"
                  title="Tap Tempo"
                  onClick={() => { setTapTimestamps([]); setIsTapBpmModalOpen(true); }}
                  className="flex flex-col items-center justify-center h-9 px-2 rounded-md text-zinc-200 hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <span className="font-mono text-[12px] font-black leading-none">{formTempo || "75"}</span>
                  <span className="text-[7px] font-black uppercase tracking-widest text-zinc-400 mt-0.5 leading-none">BPM</span>
                </button>
              </div>

              {/* RIGHT: Compact Scrubber & Time */}
              <div className="flex items-center gap-2.5 w-1/3 justify-end min-w-[190px]">
                <span className="text-[10px] font-mono font-bold text-zinc-400 shrink-0 w-8 text-right">{formatTime(ytCurrentTime)}</span>
                <input 
                  type="range" 
                  min={0} max={ytDuration || 100} step="0.01"
                  value={ytCurrentTime}
                  onChange={(e) => {
                    const t = parseFloat(e.target.value);
                    seekActiveAudio(t);
                  }}
                  className="w-full max-w-[200px] h-1 bg-zinc-700 rounded-full appearance-none outline-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-2.5 [&::-webkit-slider-thumb]:h-2.5 [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:rounded-full hover:[&::-webkit-slider-thumb]:scale-125 transition-all"
                  style={{ background: `linear-gradient(to right, #38BDF8 ${ytDuration > 0 ? (ytCurrentTime / ytDuration) * 100 : 0}%, #333336 ${ytDuration > 0 ? (ytCurrentTime / ytDuration) * 100 : 0}%)` }}
                />
                <span className="text-[10px] font-mono font-bold text-zinc-400 shrink-0 w-9">-{formatTime(Math.max(0, ytDuration - ytCurrentTime))}</span>
              </div>
            </div>
          )}

          {isTimelineChaptersOpen && (
            <div className="fixed inset-0 z-[300000] flex items-end justify-center bg-black/60 backdrop-blur-sm md:items-center md:p-4" onMouseDown={(event) => {
              if (event.target === event.currentTarget) setIsTimelineChaptersOpen(false);
            }}>
              <section role="dialog" aria-modal="true" aria-labelledby="timeline-chapters-title" className="flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-outline-variant/30 bg-surface-container shadow-2xl animate-in slide-in-from-bottom-full duration-300 md:rounded-3xl">
                <div className="flex items-center justify-between border-b border-outline-variant/20 px-5 py-4">
                  <h2 id="timeline-chapters-title" className="text-sm font-black uppercase tracking-widest text-on-surface">Song Chapters</h2>
                  <button type="button" aria-label="Close chapters" onClick={() => setIsTimelineChaptersOpen(false)} className="flex h-9 w-9 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high">
                    <span className="material-symbols-outlined">close</span>
                  </button>
                </div>
                <div className="overflow-y-auto p-2">
                  {timelineChapters.length === 0 ? (
                    <p className="px-4 py-8 text-center text-sm text-on-surface-variant">Add sections to create song chapters.</p>
                  ) : timelineChapters.map((chapter) => (
                    <button key={chapter.id} type="button" onClick={() => seekToTimelineChapter(chapter.start)} className={`flex w-full items-center gap-3 rounded-xl border px-3 py-3 text-left transition-colors ${currentTimelineChapter?.id === chapter.id ? "border-primary/50 bg-primary/15" : "border-transparent hover:bg-surface-container-high"}`}>
                      <span className={`w-12 shrink-0 text-right font-mono text-xs font-bold ${currentTimelineChapter?.id === chapter.id ? "text-primary" : "text-on-surface-variant"}`}>{formatTime(chapter.start)}</span>
                      <span className={`min-w-0 flex-1 truncate text-sm font-bold ${currentTimelineChapter?.id === chapter.id ? "text-primary" : "text-on-surface"}`}>{chapter.type}</span>
                      <span className={`material-symbols-outlined text-[18px] ${currentTimelineChapter?.id === chapter.id ? "text-primary" : "text-on-surface-variant"}`}>{currentTimelineChapter?.id === chapter.id ? "graphic_eq" : "play_arrow"}</span>
                    </button>
                  ))}
                </div>
              </section>
            </div>
          )}
        </>
      )}

      {/* GOOGLE DRIVE STEMS BROWSER & DOWNLOADER MODAL */}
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
                  <span className="text-white font-semibold">{formTitle || "this song"}</span>.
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
              const matchedFiles = findMatchingDriveStemFiles(driveFiles, formTitle);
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
                          Matched for {formTitle}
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

      <div 
        key={youtubeVideoId || "empty"} 
        className="fixed bottom-0 right-0 w-[200px] h-[200px] opacity-[0.001] pointer-events-none -z-50 overflow-hidden"
      >
        <div id="onpraise-persistent-yt"></div>
      </div>
      
    </div>
  );
}
