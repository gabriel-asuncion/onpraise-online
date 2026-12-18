"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "../../utils/supabase/client";
import { useEngine } from "../context/EngineContext";
import { getAllSongs } from "../../utils/supabase/actions";
import PageSkeleton from '../../components/PageSkeleton';
import OfflineSongButton from "../../components/OfflineSongButton";
import FloatingActionMenu from "../../components/FloatingActionMenu";
import { captureOfflineGeneration, getOfflineSongs, getSongIndex, saveSongIndex } from "../../lib/offline-db";
import { getAllSongIdsWithStems } from "../../lib/offline-audio";
import { useOnlineStatus } from "../context/NetworkContext";
import SongContentTypeBadge from "../../components/SongContentTypeBadge";
import { apiFetch } from "../../lib/api-url";
import { toAppPath } from "../../lib/app-url";

import { getSongContentType } from "../setlists/[id]/live/utils/setlist-helpers";
import {
  extractYouTubeVideoId,
  suggestSongFromYouTubeTitle,
} from "../../lib/youtube-import";
import { findKeyProgressionInSong, type ProgressionMatch } from "../../lib/chord-progression";

const KEYWORD_SUGGESTIONS_CATALOG = [
  { token: ":artist:", hint: "Filter by author or band name" },
  { token: ":key:", hint: "Filter by core song key signature (e.g., G, C#m)" },
  { token: ":key-progression:", hint: "Find Nashville chord progression (e.g., 4 5 3 6)" },
  { token: ":bpm:", hint: "Filter by exact tempo (e.g., 74)" },
  { token: ":bpm-range:", hint: "Filter by tempo range (e.g., 70-90)" },
  { token: ":theme:", hint: "Filter by set categories or preset themes" },
  { token: ":lyrics:", hint: "Scan song line rows for exact phrases" },
  // ✅ SURGICAL ADDITION: New Relational Commands
  { token: ":user:", hint: "Filter by a team member who played this song" },
  { token: ":role:", hint: "Filter by the role they played (e.g. Musician)" }
];

const PICKER_KEYWORD_META: Record<"user" | "role" | "theme" | "key" | "artist", { title: string; subtitle: string; icon: string }> = {
  user: { title: "Select Team Member", subtitle: "Members in your current team", icon: "person" },
  role: { title: "Select Role", subtitle: "Roles played in setlist rosters", icon: "badge" },
  theme: { title: "Select Theme", subtitle: "Song categories & worship themes", icon: "category" },
  key: { title: "Select Key", subtitle: "Keys available in your song library", icon: "music_note" },
  artist: { title: "Select Artist", subtitle: "Artists & bands in your song library", icon: "mic" },
};


const QUICK_FILTERS = [
  { id: "all", label: "All Songs", count: true },
  { id: "chords-lyrics", label: "Chords & Lyrics" },
  { id: "fast-praise", label: "Fast / Praise" },
  { id: "slow-worship", label: "Slow / Worship" },
  { id: "stems-included", label: "Stems Ready" },
  { id: "youtube-included", label: "YouTube Included" },
  { id: "youtube-sync", label: "YouTube Sync Validated" },
  { id: "bookmarked", label: "Bookmarked", count: true },
  { id: "pending", label: "Pending Review", count: true }
];

export default function SongsListPage() {
  const supabase = createClient();
  const router = useRouter();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const scrollContainerRef = useRef<HTMLElement>(null);
  
  const { simulatedUserId, realUserId, activeRole, userTeamId } = useEngine();
  const { isOnline, openNoConnectionModal } = useOnlineStatus();
  const [offlineSongIds, setOfflineSongIds] = useState<string[]>([]);
  const [stemSongIds, setStemSongIds] = useState<string[]>([]);
  const [offlineLoadError, setOfflineLoadError] = useState("");

  useEffect(() => {
    if (!isOnline && new URLSearchParams(window.location.search).has("offline_edit")) {
      openNoConnectionModal("Editing an arrangement");
      window.history.replaceState(window.history.state, "", "/songs");
    }
  }, [isOnline, openNoConnectionModal]);
  const canEditLibrary = ["admin", "moderator", "musician"].includes(activeRole);
  const canApproveSongs = ["admin", "moderator"].includes(activeRole);

  type SongRecordSummary = {
    id: string;
    updated_at?: string;
    title?: string;
    artist?: string;
    original_key?: string;
    key_signature?: string;
    tempo?: number | string;
    chordpro_content?: string;
    approval_status?: string;
    youtube_url?: string;
    youtube_sync_offset_ms?: number;
    is_youtube_sync_validated?: boolean;
    themes?: string;
    section_timings?: Record<string, unknown>;
    created_by?: string; // ✅ SURGICAL ADDITION: Needed to track ownership
    creator_name?: string;
    visibility_scope?: "workspace" | "global";
  };

  const resolveSongDisplayKey = (song: SongRecordSummary): string => {
    const orig = song.original_key?.trim();
    if (orig) return orig;
    const sig = song.key_signature?.trim();
    if (sig) return sig;
    const directiveMatch = song.chordpro_content?.match(/\{\s*(?:key|k)\s*:\s*([A-G][#b]?m?)\s*\}/i);
    if (directiveMatch?.[1]) return directiveMatch[1];
    return "";
  };

  const [loading, setLoading] = useState(true);
  const [allDatabaseSongs, setAllDatabaseSongs] = useState<SongRecordSummary[]>([]);
  const [songUsageData, setSongUsageData] = useState<Record<string, { activeEventTitle?: string; lastEventTitle?: string; lastEventDate?: string; pastEventCount: number }>>({});
  
  // Filtering States
  const [songSearchQuery, setSongSearchQuery] = useState("");
  const [activeFilterId, setActiveFilterId] = useState("all");
  const [bookmarkedSongIds, setBookmarkedSongIds] = useState<string[]>([]);
  
  // ✅ SURGICAL ADDITION: DOM Batching limits how many cards render at once
  const [visibleCount, setVisibleCount] = useState(24);

  // ✅ SURGICAL ADDITION: Local Storage Search History Engine
  const [searchHistory, setSearchHistory] = useState<string[]>([]);

  useEffect(() => {
    try {
      const hist = JSON.parse(localStorage.getItem("onpraise_search_history") || "[]");
      setSearchHistory(hist);
    } catch(e){}
  }, []);

  const saveSearchToHistory = () => {
    const currentFullString = [
      songSearchQuery.trim(),
      ...Object.entries(activeFilters).filter(([_, v]) => v).map(([k, v]) => `:${k}: ${v}`)
    ].filter(Boolean).join(" ").trim();
    
    if (!currentFullString) return;
    
    setSearchHistory(prev => {
      const next = [currentFullString, ...prev.filter(s => s !== currentFullString)].slice(0, 3);
      localStorage.setItem("onpraise_search_history", JSON.stringify(next));
      return next;
    });
  };

  
  
  // Interceptor Engine States
  const [activeFilters, setActiveFilters] = useState<Record<string, string>>({
    artist: "", key: "", keyProgression: "", lyrics: "", theme: "", bpm: "", bpmRange: "", user: "", role: ""
  });
  
  // ✅ SURGICAL ADDITION: Autofill Dictionaries & Picker Modal
  const [availableUsers, setAvailableUsers] = useState<string[]>([]);
  const [availableRoles, setAvailableRoles] = useState<string[]>([]);
  const [keywordPickerKey, setKeywordPickerKey] = useState<"user" | "role" | "theme" | "key" | "artist" | null>(null);
  const [keywordPickerSearch, setKeywordPickerSearch] = useState("");

  const [editingFilter, setEditingFilter] = useState<string | null>(null);

  // Reset the visible chunk back to 24 anytime the user searches or filters
  useEffect(() => {
    setVisibleCount(24);
  }, [songSearchQuery, activeFilterId, activeFilters]);

  // Add Modal States
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [ytUrlInput, setYtUrlInput] = useState("");
  const [ytLoading, setYtLoading] = useState(false);
  const [ytError, setYtError] = useState("");
  const [importStep, setImportStep] = useState<"url" | "confirm">("url");
  const [importVideo, setImportVideo] = useState<{
    id: string;
    url: string;
    title: string;
    thumbnailUrl: string | null;
    versionNote: string | null;
  } | null>(null);
  const [importTitle, setImportTitle] = useState("");
  const [importArtist, setImportArtist] = useState("");
  const [duplicateSong, setDuplicateSong] = useState<{
    id: string | null;
    title: string | null;
    visibility: "workspace" | "global" | null;
  } | null>(null);
  const importInspectionInFlight = useRef(false);
  const importGenerationRef = useRef(0);
  const importControllersRef = useRef<AbortController[]>([]);

  const resetSongImport = () => {
    importGenerationRef.current += 1;
    importControllersRef.current.forEach((controller) => controller.abort());
    importControllersRef.current = [];
    importInspectionInFlight.current = false;
    setYtUrlInput("");
    setYtLoading(false);
    setYtError("");
    setYtSearchQuery("");
    setYtResults([]);
    setIsSearchingYt(false);
    setIsYtDropdownOpen(false);
    setImportStep("url");
    setImportVideo(null);
    setImportTitle("");
    setImportArtist("");
    setDuplicateSong(null);
  };

  const openSongImport = () => {
    if (!isOnline) { openNoConnectionModal("Creating a song"); return; }
    resetSongImport();
    setIsAddModalOpen(true);
  };

  const closeSongImport = () => {
    setIsAddModalOpen(false);
    resetSongImport();
  };

  // YouTube Search Engine States
  const [ytSearchQuery, setYtSearchQuery] = useState("");
  const [ytResults, setYtResults] = useState<any[]>([]);
  const [isSearchingYt, setIsSearchingYt] = useState(false);
  const [isYtDropdownOpen, setIsYtDropdownOpen] = useState(false);
  
  // ✅ SURGICAL ADDITION: Ref to detect clicks outside the YouTube search dropdown
  const ytSearchContainerRef = useRef<HTMLDivElement>(null);

  // ✅ SURGICAL ADDITION: Unverified Song Warning State
  const [pendingWarningSongId, setPendingWarningSongId] = useState<string | null>(null);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (isYtDropdownOpen && ytSearchContainerRef.current && !ytSearchContainerRef.current.contains(e.target as Node)) {
        setIsYtDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [isYtDropdownOpen]);

  const pendingSongsCount = allDatabaseSongs.filter(song => song.approval_status === 'pending').length;

  const loadSongsData = async () => {
    const generation = captureOfflineGeneration(realUserId);
    setLoading(true);
    const withTimeout = <T,>(promise: PromiseLike<T>, ms: number, label: string): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error(`${label} timed out.`)), ms);
        Promise.resolve(promise).then(
          (value) => {
            window.clearTimeout(timer);
            resolve(value);
          },
          (err) => {
            window.clearTimeout(timer);
            reject(err);
          },
        );
      });

    try {
      if (!realUserId) {
        setLoading(false);
        return;
      }
      const [downloads, stemIds] = await Promise.all([
        getOfflineSongs(realUserId),
        getAllSongIdsWithStems(realUserId).catch(() => [] as string[]),
      ]);
      setOfflineSongIds(downloads.map((song) => song.id));
      setStemSongIds(stemIds);
      if (!isOnline) {
        const index = await getSongIndex(realUserId);
        const downloadMap = new Map(downloads.map((song) => [song.id, song]));
        const mergedIndex = index.map((indexedSong) => downloadMap.get(indexedSong.id) ?? indexedSong);
        const indexedIds = new Set(index.map((song) => song.id));
        setAllDatabaseSongs([...mergedIndex, ...downloads.filter((song) => !indexedIds.has(song.id))]);
        setOfflineLoadError("");
        return;
      }
      const songs = await withTimeout(getAllSongs(), 15000, "Songs list fetch");
      const downloadCreatorMap = new Map(
        downloads
          .filter((d) => d.created_by && d.creator_name)
          .map((d) => [d.created_by as string, d.creator_name as string]),
      );

      // Cross-Reference Matrix for Song Usage Footer
      let evtsQuery = supabase.from("events").select("id, title, event_date");
      if (userTeamId && userTeamId !== "00000000-0000-0000-0000-000000000000") {
        evtsQuery = evtsQuery.eq("team_id", userTeamId);
      }
      const { data: evts } = await evtsQuery;
      
      const { data: sls } = await supabase.from("setlists").select("id, event_id");
      const { data: slSongs } = await supabase.from("setlist_songs").select("song_id, setlist_id");
      
      // ✅ SURGICAL ADDITION: Fetch Roster and Team Profiles for User/Role commands
      const { data: profiles } = await supabase.from("profiles").select("id, full_name, team_id, secondary_team_ids");
      const { data: rosters } = await supabase.from("event_rosters").select("event_id, user_id, role");
      
      const profileMap = Object.fromEntries((profiles || []).map(p => [p.id, p.full_name]));
      const enrichedSongs: SongRecordSummary[] = (songs || []).map((song: SongRecordSummary) => {
        const creatorName =
          (song.created_by && profileMap[song.created_by]) ||
          (song.created_by && downloadCreatorMap.get(song.created_by)) ||
          song.creator_name;
        return creatorName ? { ...song, creator_name: creatorName } : song;
      });
      setAllDatabaseSongs(enrichedSongs);
      await saveSongIndex(enrichedSongs.map((song) => ({ ...song, ownerId: realUserId })), generation);
      setOfflineLoadError("");
      const eventRosterMap: Record<string, { userName: string, role: string }[]> = {};
      
      const uniqueUsers = new Set<string>();
      const uniqueRoles = new Set<string>();

      if (profiles) {
        profiles.forEach((p: any) => {
          const belongsToTeam =
            !userTeamId ||
            userTeamId === "00000000-0000-0000-0000-000000000000" ||
            p.team_id === userTeamId ||
            (Array.isArray(p.secondary_team_ids) && p.secondary_team_ids.includes(userTeamId));
          if (belongsToTeam && p.full_name) {
            uniqueUsers.add(p.full_name);
          }
        });
      }

      if (rosters) {
        rosters.forEach(r => {
          if (!eventRosterMap[r.event_id]) eventRosterMap[r.event_id] = [];
          const uName = profileMap[r.user_id] || "Unknown";
          const rName = r.role || "Unknown";
          
          eventRosterMap[r.event_id].push({ userName: uName, role: rName });
          if (uName !== "Unknown") uniqueUsers.add(uName);
          if (rName !== "Unknown") uniqueRoles.add(rName);
        });
      }
      
      setAvailableUsers(Array.from(uniqueUsers).sort((a, b) => a.localeCompare(b)));
      setAvailableRoles(Array.from(uniqueRoles).sort((a, b) => a.localeCompare(b)));

      const usageMap: Record<string, { activeEventTitle?: string; lastEventTitle?: string; lastEventDate?: string; pastEventCount: number; participants: {userName: string, role: string}[] }> = {};
      
      if (evts && sls && slSongs) {
        const todayString = new Date().toISOString().split("T")[0];
        const setlistToEvent: Record<string, any> = {};
        
        sls.forEach(sl => {
          const event = evts.find(e => e.id === sl.event_id);
          if (event) setlistToEvent[sl.id] = event;
        });
        
        slSongs.forEach(ss => {
          const songId = ss.song_id;
          const event = setlistToEvent[ss.setlist_id];
          
          if (!usageMap[songId]) usageMap[songId] = { pastEventCount: 0, participants: [] };
          
          if (event) {
            const eventDateStr = event.event_date ? event.event_date.split('T')[0] : "";
            const isFuture = (eventDateStr || "2026-06-12") >= todayString;
            if (isFuture) {
              usageMap[songId].activeEventTitle = event.title;
            } else {
              usageMap[songId].pastEventCount += 1;
              if (event.title && (!usageMap[songId].lastEventTitle || eventDateStr >= (usageMap[songId].lastEventDate || ""))) {
                usageMap[songId].lastEventTitle = event.title;
                usageMap[songId].lastEventDate = eventDateStr;
              }
            }
            // ✅ Append event participants to this song's historical matrix
            if (eventRosterMap[event.id]) {
              usageMap[songId].participants.push(...eventRosterMap[event.id]);
            }
          }
        });
      }
      setSongUsageData(usageMap);
    } catch (e) {
      console.error("Failed to load songs assets:", e);
      setOfflineLoadError("Could not load the song library. Check your connection or offline storage and try again.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    async function syncActiveUserBookmarksMatrix() {
      if (!simulatedUserId || simulatedUserId === "00000000-0000-0000-0000-000000000000") {
        setBookmarkedSongIds([]); return;
      }
      const { data, error } = await supabase.from("profiles").select("bookmarked_songs").eq("id", simulatedUserId).maybeSingle();
      if (!error && data?.bookmarked_songs) setBookmarkedSongIds(data.bookmarked_songs);
      else setBookmarkedSongIds([]);
    }
    syncActiveUserBookmarksMatrix();
  }, [simulatedUserId]);

  useEffect(() => { void loadSongsData(); }, [userTeamId, realUserId, isOnline]);

  useEffect(() => {
    if (!realUserId) return;
    const refresh = () => {
      void getOfflineSongs(realUserId).then((songs) => setOfflineSongIds(songs.map((song) => song.id)))
        .catch((error: unknown) => { console.error("Could not load offline song status.", error); setOfflineLoadError("Could not read offline storage."); });
      void getAllSongIdsWithStems(realUserId)
        .then((ids) => setStemSongIds(ids))
        .catch(() => {});
    };
    window.addEventListener("onpraise-offline-data", refresh);
    return () => window.removeEventListener("onpraise-offline-data", refresh);
  }, [realUserId]);

  useEffect(() => {
    if (activeFilterId === "downloaded" && offlineSongIds.length === 0) {
      setActiveFilterId("all");
    }
  }, [activeFilterId, offlineSongIds.length]);

  const openSong = (id: string) => {
    if (!isOnline && !offlineSongIds.includes(id)) {
      openNoConnectionModal("This song");
    } else {
      router.push(toAppPath(`/songs/${encodeURIComponent(id)}`));
    }
  };

  const editSong = (song: SongRecordSummary) => {
    const canEditThisOffline =
      offlineSongIds.includes(song.id) &&
      Boolean(realUserId && song.created_by && song.created_by === realUserId);
    if (!isOnline && !canEditThisOffline) {
      openNoConnectionModal("Editing an arrangement");
    } else {
      router.push(toAppPath(`/songs/${encodeURIComponent(song.id)}/edit`));
    }
  };

  const handleToggleBookmark = async (e: React.MouseEvent, songId: string) => {
    e.stopPropagation();
    if (!isOnline) { openNoConnectionModal("Updating bookmarks"); return; }
    if (!simulatedUserId || simulatedUserId === "00000000-0000-0000-0000-000000000000") return;
    const alreadyBookmarked = bookmarkedSongIds.includes(songId);
    const updatedBookmarks = alreadyBookmarked ? bookmarkedSongIds.filter(id => id !== songId) : [...bookmarkedSongIds, songId];
    try {
      const { error } = await supabase.from("profiles").update({ bookmarked_songs: updatedBookmarks }).eq("id", simulatedUserId);
      if (!error) setBookmarkedSongIds(updatedBookmarks);
      else alert(`Bookmark Update Failed: ${error.message}`);
    } catch (err) { console.error(err); }
  };

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setYtUrlInput(text);
    } catch (err) { alert("Clipboard access is blocked or not supported by your browser."); }
  };

  // ✅ FULLY RESTORED: Working YouTube Search Logic (Identical to Deployed Code + Safety Fallback)
  const handleSearchYouTube = async (e?: React.FormEvent | React.MouseEvent | React.KeyboardEvent) => {
    if (!isOnline) { e?.preventDefault(); openNoConnectionModal("Searching YouTube"); return; }
    if (e) e.preventDefault();
    if (!ytSearchQuery.trim()) return;
    
    setIsSearchingYt(true);
    setIsYtDropdownOpen(true);
    
    try {
      const res = await apiFetch(`/api/youtube/search?q=${encodeURIComponent(ytSearchQuery)}`);
      const data = await res.json();
      
      console.log("YouTube API Debug Response:", data); // Check your console to see what your local API is outputting
      
      // Safety fallback: if your local API wraps the array in an object, this safely resolves it so .map doesn't silently fail.
      const resolvedArray = Array.isArray(data) ? data : (data?.items || []);
      setYtResults(resolvedArray);
      
    } catch (err) {
      console.error("YouTube search failed", err);
    } finally {
      setIsSearchingYt(false);
    }
  };

  const handleSelectYouTubeVideo = (videoId: string) => {
    setYtUrlInput(`https://www.youtube.com/watch?v=${videoId}`);
    setYtSearchQuery("");
    setYtResults([]);
    setIsYtDropdownOpen(false);
  };

  const handleProcessYoutubeLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) { openNoConnectionModal("Checking a YouTube video"); return; }
    if (!ytUrlInput.trim() || importInspectionInFlight.current) return;
    const generation = importGenerationRef.current;
    const controller = new AbortController();
    importControllersRef.current.push(controller);
    importInspectionInFlight.current = true;
    setYtLoading(true);
    setYtError("");
    setDuplicateSong(null);
    try {
      const response = await apiFetch("/api/song-import/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: ytUrlInput }),
        signal: controller.signal,
      });
      if (generation !== importGenerationRef.current) return;
      const data = await response.json() as {
        error?: string;
        duplicate?: boolean;
        existingSongId?: string | null;
        existingSongTitle?: string | null;
        existingSongVisibility?: "workspace" | "global" | null;
        videoId?: string;
        youtubeUrl?: string;
        videoTitle?: string;
        thumbnailUrl?: string | null;
      };
      if (!response.ok) throw new Error(data.error || "The YouTube link could not be checked.");

      if (!data.videoId || !data.youtubeUrl || !data.videoTitle) {
        throw new Error("YouTube returned incomplete video details.");
      }

      setDuplicateSong(data.duplicate ? {
        id: data.existingSongId || null,
        title: data.existingSongTitle || null,
        visibility: data.existingSongVisibility || null,
      } : null);
      const suggestion = suggestSongFromYouTubeTitle(data.videoTitle);
      setImportVideo({
        id: data.videoId,
        url: data.youtubeUrl,
        title: data.videoTitle,
        thumbnailUrl: data.thumbnailUrl || null,
        versionNote: suggestion.versionNote,
      });
      setImportTitle(suggestion.title);
      setImportArtist(suggestion.artist === "Unknown Artist" ? "" : suggestion.artist);
      setImportStep("confirm");
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") return;
      if (generation !== importGenerationRef.current) return;
      const message = err instanceof Error ? err.message : "An unexpected error occurred.";
      setYtError(message);
    } finally {
      if (generation === importGenerationRef.current) {
        importInspectionInFlight.current = false;
        setYtLoading(false);
      }
    }
  };

  const continueToSongEditor = () => {
    if (!isOnline) { openNoConnectionModal("Creating a song"); return; }
    if (!importVideo || !importTitle.trim() || !importArtist.trim()) return;
    try {
      sessionStorage.removeItem("onpraise_song_import_lyrics");
      sessionStorage.removeItem("onpraise_song_import_genius_source");
    } catch (error) {
      console.error("Could not clear previous imported song metadata.", error);
    }

    const params = new URLSearchParams({
      title: importTitle.trim(),
      artist: importArtist.trim(),
      youtube_url: importVideo.url,
      imported: "1",
      discover_metadata: "1",
    });
    setIsAddModalOpen(false);
    router.push(toAppPath(`/songs/new/edit?${params.toString()}`));
  };

  const isPickerKeyword = (key: string): key is "user" | "role" | "theme" | "key" | "artist" =>
    ["user", "role", "theme", "key", "artist"].includes(key);

  const normalizeCommandKey = (rawKey: string) => {
    if (rawKey === "bpm-range") return "bpmRange";
    if (rawKey === "key-progression") return "keyProgression";
    return rawKey;
  };

  const handleSearchInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    const match = val.match(/:(artist|key-progression|key|lyrics|theme|bpm-range|bpm|user|role):/i);
    
    if (match) {
      const rawKey = match[1].toLowerCase();
      const filterKey = normalizeCommandKey(rawKey);
      const beforeToken = val.substring(0, match.index!).trim();
      const afterToken = val.substring(match.index! + match[0].length).trim();

      setActiveFilters(prev => ({ ...prev, [filterKey]: afterToken }));
      setSongSearchQuery(beforeToken);
      if (isPickerKeyword(filterKey) && !afterToken) {
        setKeywordPickerSearch("");
        setKeywordPickerKey(filterKey);
      } else {
        setEditingFilter(filterKey);
        setTimeout(() => document.getElementById(`edit-${filterKey}`)?.focus(), 50);
      }
      return;
    }
    setSongSearchQuery(val);
  };

  const typingWordsArray = songSearchQuery.split(/\s+/);
  const currentActiveWordFragment = typingWordsArray[typingWordsArray.length - 1] || "";
  const shouldShowHintsDropdown = currentActiveWordFragment.startsWith(":");
  const filteredKeywordSuggestions = KEYWORD_SUGGESTIONS_CATALOG.filter(item =>
    item.token.toLowerCase().includes(currentActiveWordFragment.toLowerCase())
  );

  const handleSelectKeywordSuggestion = (token: string) => {
    const rawKey = token.replace(/:/g, "").toLowerCase();
    const filterKey = normalizeCommandKey(rawKey);
    const tokensList = [...typingWordsArray];
    tokensList.pop();
    setSongSearchQuery(tokensList.join(" ").trim());

    if (isPickerKeyword(filterKey)) {
      setKeywordPickerSearch("");
      setKeywordPickerKey(filterKey);
    } else {
      setEditingFilter(filterKey);
      setTimeout(() => document.getElementById(`edit-${filterKey}`)?.focus(), 50);
    }
  };

  const keywordPickerOptions: Record<"user" | "role" | "theme" | "key" | "artist", string[]> = {
    user: availableUsers,
    role: availableRoles,
    theme: Array.from(
      new Set(
        allDatabaseSongs.flatMap((song) =>
          (song.themes || "")
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
        ),
      ),
    ).sort((a, b) => a.localeCompare(b)),
    key: Array.from(
      new Set(
        allDatabaseSongs
          .map((song) => resolveSongDisplayKey(song))
          .filter(Boolean),
      ),
    ).sort((a, b) => a.localeCompare(b)),
    artist: Array.from(
      new Set(
        allDatabaseSongs
          .map((song) => song.artist?.trim() || "")
          .filter(Boolean),
      ),
    ).sort((a, b) => a.localeCompare(b)),
  };

  const renderInteractiveChip = (tokenPrefix: string, filterKey: string, datalistId?: string) => {
    const isActive = activeFilters[filterKey] !== "" || editingFilter === filterKey;
    if (!isActive) return null;
    const isEditing = editingFilter === filterKey;

    return (
      <div 
        key={filterKey} 
        onClick={() => {
          if (isPickerKeyword(filterKey)) {
            setKeywordPickerSearch("");
            setKeywordPickerKey(filterKey);
          } else {
            setEditingFilter(filterKey);
            setTimeout(() => document.getElementById(`edit-${filterKey}`)?.focus(), 50);
          }
        }} 
        className={`inline-flex items-center gap-1 bg-surface-container-high border text-on-surface text-[10px] font-black px-2 py-0.5 rounded-full shadow-sm cursor-pointer transition-all ${isEditing ? 'ring-2 ring-primary/50 border-primary scale-105' : 'border-outline-variant/30 hover:border-primary/50'}`}
      >
        <span className="opacity-50 font-mono text-[9px]">{tokenPrefix}</span>
        {isEditing && filterKey === "bpmRange" ? (() => {
          const [minVal = "", maxVal = ""] = activeFilters.bpmRange.split("-");
          const updateRange = (nextMin: string, nextMax: string) => {
            const cleanMin = nextMin.replace(/\D/g, "");
            const cleanMax = nextMax.replace(/\D/g, "");
            const combined = cleanMin || cleanMax ? `${cleanMin}-${cleanMax}` : "";
            setActiveFilters(prev => ({ ...prev, bpmRange: combined }));
          };
          return (
            <div
              className="inline-flex items-center gap-1"
              onClick={(e) => e.stopPropagation()}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setEditingFilter(null);
                }
              }}
            >
              <input
                id="edit-bpmRange"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                enterKeyHint="next"
                placeholder="min"
                value={minVal}
                onChange={(e) => updateRange(e.target.value, maxVal)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === "-") {
                    e.preventDefault();
                    document.getElementById("edit-bpmRange-max")?.focus();
                  } else if (e.key === "Backspace" && minVal === "" && maxVal === "") {
                    setEditingFilter(null);
                    setActiveFilters(prev => ({ ...prev, bpmRange: "" }));
                    setTimeout(() => searchInputRef.current?.focus(), 50);
                  }
                }}
                className="bg-transparent outline-none min-w-[26px] max-w-[44px] text-on-surface placeholder:text-outline/60 text-center"
                style={{ width: `${Math.max(3, minVal.length)}ch` }}
              />
              <span className="opacity-50">-</span>
              <input
                id="edit-bpmRange-max"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                enterKeyHint="done"
                placeholder="max"
                value={maxVal}
                onChange={(e) => updateRange(minVal, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    setEditingFilter(null);
                    setTimeout(() => searchInputRef.current?.focus(), 50);
                  } else if (e.key === "Backspace" && maxVal === "") {
                    e.preventDefault();
                    document.getElementById("edit-bpmRange")?.focus();
                  }
                }}
                className="bg-transparent outline-none min-w-[26px] max-w-[44px] text-on-surface placeholder:text-outline/60 text-center"
                style={{ width: `${Math.max(3, maxVal.length)}ch` }}
              />
            </div>
          );
        })() : isEditing ? (() => {
          const isNumericChip = filterKey === "bpm" || filterKey === "keyProgression";
          return (
            <input
              id={`edit-${filterKey}`}
              type="text"
              inputMode={isNumericChip ? "numeric" : "text"}
              pattern={isNumericChip ? "[0-9 ]*" : undefined}
              enterKeyHint="done"
              list={datalistId} // ✅ Added datalist binding
              value={activeFilters[filterKey]}
              onChange={(e) => setActiveFilters(prev => ({ ...prev, [filterKey]: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); setEditingFilter(null); setTimeout(() => searchInputRef.current?.focus(), 50); } 
                else if (e.key === 'Backspace' && activeFilters[filterKey] === "") { setEditingFilter(null); setActiveFilters(prev => ({ ...prev, [filterKey]: "" })); setTimeout(() => searchInputRef.current?.focus(), 50); }
              }}
              onBlur={() => setEditingFilter(null)}
              className="bg-transparent outline-none min-w-[15px] max-w-[120px] text-on-surface"
              style={{ width: `${Math.max(1, activeFilters[filterKey].length)}ch` }}
            />
          );
        })() : (
          <span className="max-w-[70px] truncate">{activeFilters[filterKey]}</span>
        )}
        <button type="button" onClick={(e) => { e.stopPropagation(); setActiveFilters(prev => ({ ...prev, [filterKey]: "" })); setEditingFilter(null); setTimeout(() => searchInputRef.current?.focus(), 50); }} className="text-[10px] ml-0.5 font-bold text-outline hover:text-error">✕</button>
      </div>
    );
  };

  // Progression Match Map (populated when :key-progression: is active)
  const progressionMatchesBySongId: Record<string, ProgressionMatch> = {};

  // Filter Engine
  const filteredSongs = allDatabaseSongs.filter(song => {
    const q = songSearchQuery.replace(/:[a-z-]*$/i, "").trim().toLowerCase();
    const songKey = resolveSongDisplayKey(song);
    if (q && !(song.title?.toLowerCase().includes(q) || song.artist?.toLowerCase().includes(q) || songKey?.toLowerCase().includes(q))) return false;
    
    if (activeFilters.artist && !song.artist?.toLowerCase().includes(activeFilters.artist.toLowerCase())) return false;
    if (activeFilters.key && !songKey?.toLowerCase().includes(activeFilters.key.toLowerCase())) return false;
    if (activeFilters.keyProgression) {
      if (!songKey) return false;
      const match = findKeyProgressionInSong(song.chordpro_content, songKey, activeFilters.keyProgression);
      if (!match) return false;
      progressionMatchesBySongId[song.id] = match;
    }
    if (activeFilters.theme && !song.themes?.toLowerCase().includes(activeFilters.theme.toLowerCase())) return false;
    if (activeFilters.lyrics && !song.chordpro_content?.toLowerCase().includes(activeFilters.lyrics.toLowerCase())) return false;
    if (activeFilters.bpm && String(song.tempo) !== activeFilters.bpm) return false;
    if (activeFilters.bpmRange) {
      const [minStr, maxStr] = activeFilters.bpmRange.split("-");
      const min = Number.parseInt(minStr ?? "0", 10) || 0;
      const max = Number.parseInt(maxStr ?? "999", 10) || 999;
      const songTempo = Number.parseInt(String(song.tempo ?? 0), 10) || 0;
      if (songTempo < min || songTempo > max) return false;
    }

    if (activeFilterId === "downloaded" && !offlineSongIds.includes(song.id)) return false;

    const type = getSongContentType(song.chordpro_content);
    if (activeFilterId === "chords-lyrics" && type !== "Chords + Lyrics") return false;
    if (activeFilterId === "bookmarked" && !bookmarkedSongIds.includes(song.id)) return false;
    
    // ✅ SURGICAL FIX: If the active filter is exactly "pending", ONLY show pending songs.
    // Otherwise, allow pending songs to display in the main list natively.
    if (activeFilterId === "pending") {
      if (song.approval_status !== "pending") return false;
    }
    
    // Fast / Slow Presets
    if (activeFilterId === "fast-praise") {
      const tempo = parseInt(String(song.tempo || 0), 10);
      if (tempo < 110) return false; 
    }
    if (activeFilterId === "slow-worship") {
      const tempo = parseInt(String(song.tempo || 0), 10);
      if (tempo >= 110 || tempo === 0) return false; 
    }

    // Stems & YouTube Filters
    if (activeFilterId === "stems-included" && !stemSongIds.includes(song.id)) return false;
    if (activeFilterId === "youtube-included" && !song.youtube_url) return false;
    if (activeFilterId === "youtube-sync" && !song.is_youtube_sync_validated) return false;

    // Relational User/Role Matrix Scan
    if (activeFilters.user || activeFilters.role) {
      const usage = songUsageData[song.id] as any;
      if (!usage || !usage.participants || usage.participants.length === 0) return false;

      const targetUser = activeFilters.user.toLowerCase();
      const targetRole = activeFilters.role.toLowerCase();

      const hasMatch = usage.participants.some((p: any) => {
         const matchUser = targetUser ? p.userName.toLowerCase().includes(targetUser) : true;
         const matchRole = targetRole ? p.role.toLowerCase().includes(targetRole) : true;
         return matchUser && matchRole;
      });

      if (!hasMatch) return false;
    }

    return true;
  }).sort((a, b) => !isOnline ? Number(offlineSongIds.includes(b.id)) - Number(offlineSongIds.includes(a.id)) : 0);

  if (loading) {
    return <PageSkeleton message="LOADING SONGS LIBRARY..." variant="song-library" />;
  }

  return (
  <div className="h-full w-full overflow-hidden flex flex-col relative bg-surface font-sans text-on-surface">
    {offlineLoadError && <p role="alert" className="bg-red-950 p-3 text-center text-sm text-red-200">{offlineLoadError}</p>}

    {/* ========================================= */}
    {/* 1. TOP NAV & QUICK FILTERS                */}
    {/* ========================================= */}
    <section className="px-4 md:px-6 py-3 flex flex-col gap-3 bg-surface z-50 shrink-0 border-b border-outline-variant/30">
      {/* Search Input Well & Command Interceptor */}
      <div className="relative w-full mt-1 flex flex-col overflow-visible">
        
        {/* ✅ Datalists for native browser autofill */}
        <datalist id="user-suggestions">
          {availableUsers.map(u => <option key={u} value={u} />)}
        </datalist>
        <datalist id="role-suggestions">
          {availableRoles.map(r => <option key={r} value={r} />)}
        </datalist>

        <div className="flex flex-wrap items-center w-full bg-surface-container-low rounded-xl px-4 py-2.5 shadow-inner border border-outline-variant/30 gap-1.5 focus-within:bg-surface-container focus-within:border-secondary transition-all cursor-text" onClick={() => searchInputRef.current?.focus()}>
          <span className="material-symbols-outlined text-outline !text-[18px] mr-1">search</span>
          
          {/* Dynamic Typable Command Chips */}
          {renderInteractiveChip(":artist:", "artist")}
          {renderInteractiveChip(":key:", "key")}
          {renderInteractiveChip(":key-progression:", "keyProgression")}
          {renderInteractiveChip(":lyrics:", "lyrics")}
          {renderInteractiveChip(":theme:", "theme")}
          {renderInteractiveChip(":bpm:", "bpm")}
          {renderInteractiveChip(":bpm-range:", "bpmRange")}
          {/* ✅ Render the new chips with datalist IDs */}
          {renderInteractiveChip(":user:", "user", "user-suggestions")}
          {renderInteractiveChip(":role:", "role", "role-suggestions")}

          <input 
            ref={searchInputRef}
            type="text" 
            value={songSearchQuery}
            onChange={handleSearchInputChange}
            onKeyDown={(e) => {
              if (e.key === 'Enter') saveSearchToHistory();
            }}
            className="flex-1 bg-transparent text-[13px] font-semibold text-on-surface placeholder:text-outline focus:outline-none min-w-[140px]" 
            placeholder="Search titles, artists, or type a command... (e.g. :artist:)" 
          />
          {songSearchQuery && (
            <button onClick={() => setSongSearchQuery("")} className="text-outline hover:text-on-surface transition-colors flex items-center cursor-pointer ml-auto">
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          )}
        </div>

        {shouldShowHintsDropdown && filteredKeywordSuggestions.length > 0 && (
          <div className="absolute top-full left-0 right-0 mt-2 bg-surface-container-high border border-outline-variant/50 rounded-2xl shadow-2xl p-2 z-[99999] flex flex-col gap-0.5 max-h-48 overflow-y-auto custom-scrollbar animate-in slide-in-from-top-2 duration-150">
            {filteredKeywordSuggestions.map((item) => (
              <button
                key={item.token}
                type="button"
                onClick={() => handleSelectKeywordSuggestion(item.token)}
                className="w-full flex items-center justify-between text-left p-2 rounded-xl hover:bg-surface-bright transition-colors cursor-pointer group"
              >
                <span className="text-xs font-mono font-black text-secondary bg-secondary-container/20 border border-secondary/20 px-1.5 py-0.5 rounded-lg">{item.token}</span>
                <span className="text-[10px] font-bold text-on-surface-variant text-right group-hover:text-on-surface">{item.hint}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Keyword Options Picker Modal (:user:, :role:, :theme:, :key:, :artist:) */}
      {keywordPickerKey && (
        <div
          className="fixed inset-0 z-[250000] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4 animate-in fade-in duration-150"
          onClick={() => setKeywordPickerKey(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="keyword-picker-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[75vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-outline-variant bg-surface-container shadow-2xl overflow-hidden animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200"
          >
            <div className="flex items-center justify-between gap-3 border-b border-outline-variant/30 px-5 py-4 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="material-symbols-outlined text-[20px] text-primary">
                  {PICKER_KEYWORD_META[keywordPickerKey].icon}
                </span>
                <div className="min-w-0">
                  <h3 id="keyword-picker-title" className="text-sm font-black tracking-tight text-on-surface truncate">
                    {PICKER_KEYWORD_META[keywordPickerKey].title}
                  </h3>
                  <p className="text-[11px] font-semibold text-on-surface-variant truncate">
                    {PICKER_KEYWORD_META[keywordPickerKey].subtitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setKeywordPickerKey(null)}
                aria-label="Close options"
                className="w-8 h-8 rounded-full bg-surface-container-high text-on-surface-variant text-xs font-bold border border-outline-variant flex items-center justify-center hover:text-on-surface hover:bg-surface-bright transition-colors cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            <div className="px-4 pt-3 pb-2 shrink-0">
              <input
                type="search"
                autoFocus
                value={keywordPickerSearch}
                onChange={(e) => setKeywordPickerSearch(e.target.value)}
                placeholder={`Filter ${keywordPickerKey} options...`}
                className="w-full rounded-xl border border-outline-variant/40 bg-surface px-3.5 py-2 text-xs font-semibold text-on-surface placeholder:text-outline focus:border-primary focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar px-3 pb-4 space-y-1">
              {(() => {
                const options = keywordPickerOptions[keywordPickerKey].filter((opt) =>
                  opt.toLowerCase().includes(keywordPickerSearch.trim().toLowerCase()),
                );
                if (options.length === 0) {
                  return (
                    <p className="py-8 text-center text-xs font-semibold text-on-surface-variant">
                      No matching {keywordPickerKey} options found.
                    </p>
                  );
                }
                return options.map((opt) => {
                  const isSelected = activeFilters[keywordPickerKey]?.toLowerCase() === opt.toLowerCase();
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        setActiveFilters((prev) => ({ ...prev, [keywordPickerKey]: opt }));
                        setKeywordPickerKey(null);
                        setTimeout(() => searchInputRef.current?.focus(), 50);
                      }}
                      className={`w-full flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-left text-xs font-bold transition-colors cursor-pointer border ${
                        isSelected
                          ? "bg-primary/15 border-primary/40 text-primary"
                          : "bg-surface-container-low border-transparent text-on-surface hover:bg-surface-container-high"
                      }`}
                    >
                      <span className="truncate">{opt}</span>
                      {isSelected && <span className="material-symbols-outlined text-[16px]">check</span>}
                    </button>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Quick Filter Scrollable Bar */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar mt-1">
        <button 
          onClick={() => { setActiveFilterId("all"); setSongSearchQuery(""); setActiveFilters({ artist: "", key: "", keyProgression: "", lyrics: "", theme: "", bpm: "", bpmRange: "", user: "", role: "" }); }}
          className={`whitespace-nowrap px-3 py-1 rounded-full text-[10px] font-bold shadow-sm transition-all border cursor-pointer ${
            activeFilterId === "all" 
              ? 'bg-primary-container text-on-primary border-primary/30' 
              : 'bg-surface-container-high text-on-surface-variant hover:text-on-surface border-transparent'
          }`}
        >
          All Songs ({allDatabaseSongs.length})
        </button>

        {offlineSongIds.length > 0 && (
          <button
            type="button"
            onClick={() => setActiveFilterId("downloaded")}
            className={`whitespace-nowrap px-3 py-1 rounded-full text-[10px] font-bold shadow-sm transition-all border cursor-pointer flex items-center gap-1 ${
              activeFilterId === "downloaded"
                ? "bg-emerald-600 text-white border-emerald-400/50"
                : "bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 border-emerald-500/30"
            }`}
          >
            <span className="material-symbols-outlined leading-none" style={{ fontSize: "12px" }}>
              check_circle
            </span>
            Downloaded ({offlineSongIds.length})
          </button>
        )}

        {/* ✅ Dynamic Search History Pills */}
        {searchHistory.map((histStr, idx) => (
          <button 
            key={`hist-${idx}`}
            onClick={() => {
              let query = histStr;
              const newFilters = { artist: "", key: "", keyProgression: "", lyrics: "", theme: "", bpm: "", bpmRange: "", user: "", role: "" };
              const regex = /:(artist|key-progression|key|lyrics|theme|bpm-range|bpm|user|role):\s*([^\s:]+(?:\s+[^\s:]+)*)/gi;
              let match;
              while ((match = regex.exec(histStr)) !== null) {
                const filterKey = normalizeCommandKey(match[1].toLowerCase());
                newFilters[filterKey as keyof typeof newFilters] = match[2].trim();
                query = query.replace(match[0], "");
              }
              setSongSearchQuery(query.trim());
              setActiveFilters(newFilters);
              setActiveFilterId("all");
            }}
            className="whitespace-nowrap px-3 py-1 rounded-full text-[10px] font-bold shadow-sm transition-all border border-secondary/30 bg-secondary-container/10 text-secondary hover:bg-secondary-container/30 cursor-pointer flex items-center gap-1.5"
          >
            <span className="material-symbols-outlined leading-none" style={{ fontSize: '12px' }}>history</span>
            {histStr}
          </button>
        ))}

        {QUICK_FILTERS.filter(f => f.id !== "all").map(filter => {
          const isActive = activeFilterId === filter.id;
          let displayLabel = filter.label;
          
          if (filter.count) {
            if (filter.id === "pending") displayLabel += ` (${pendingSongsCount})`;
            if (filter.id === "bookmarked") displayLabel += ` (${bookmarkedSongIds.length})`;
          }

          return (
            <button 
              key={filter.id}
              onClick={() => setActiveFilterId(filter.id)}
              className={`whitespace-nowrap px-3 py-1 rounded-full text-[10px] font-bold shadow-sm transition-all border cursor-pointer ${
                isActive 
                  ? 'bg-primary-container text-on-primary border-primary/30' 
                  : 'bg-surface-container-high text-on-surface-variant hover:text-on-surface border-transparent'
              }`}
            >
              {displayLabel}
            </button>
          );
        })}
      </div>
    </section>

    {/* ========================================= */}
    {/* 2. SCROLLING CARDS                        */}
    {/* ========================================= */}
    <main 
      ref={scrollContainerRef} 
      // ✅ SURGICAL FIX: Listen for scroll. If they hit the bottom 400px, load 24 more cards!
      onScroll={(e) => {
        const target = e.currentTarget;
        if (target.scrollTop + target.clientHeight >= target.scrollHeight - 400) {
          if (visibleCount < filteredSongs.length) {
            setVisibleCount(prev => prev + 24);
          }
        }
      }}
      className="flex-1 overflow-y-auto overflow-x-hidden p-4 md:p-6 pb-safe-bottom-stage custom-scrollbar w-full"
    >
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 w-full">
        
        {/* ✅ SURGICAL FIX: Only render up to the visibleCount limit */}
        {filteredSongs.slice(0, visibleCount).map(song => {
          const isBookmarked = bookmarkedSongIds.includes(song.id);
          const contentType = getSongContentType(song.chordpro_content);
          const usageInfo = songUsageData[song.id] || { pastEventCount: 0 };
          const isOfflineCreatorEditable =
            offlineSongIds.includes(song.id) &&
            Boolean(realUserId && song.created_by && song.created_by === realUserId);
          const canEditThisSong = canEditLibrary && (
            song.visibility_scope !== "global" ||
            song.created_by === simulatedUserId ||
            canApproveSongs
          );
          const isEditDisabled = !isOnline && !isOfflineCreatorEditable;
          
          const ytId = song.youtube_url ? extractYouTubeVideoId(song.youtube_url) : null;
          const handleCardSelect = () => {
            if (song.approval_status === "pending") {
              if (!isOnline && !offlineSongIds.includes(song.id)) {
                openNoConnectionModal("This song");
              } else {
                setPendingWarningSongId(song.id);
              }
              return;
            }
            openSong(song.id);
          };

          return (
            <article 
              key={song.id} 
              role="link"
              tabIndex={0}
              aria-label={`Open ${song.title || "song"}`}
              onClick={handleCardSelect}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  handleCardSelect();
                }
              }}
              className={`relative overflow-hidden z-0 bg-surface-container-low rounded-2xl p-4 shadow-sm flex flex-col h-full transition-all duration-200 border border-outline-variant/30 hover:border-primary/50 cursor-pointer ${!isOnline && !offlineSongIds.includes(song.id) ? "opacity-50" : ""}`}
            >
              {/* YouTube Background Overlay */}
              {ytId && (
                <div 
                  className="absolute inset-0 z-[-1] opacity-[0.25] pointer-events-none bg-cover bg-center mix-blend-luminosity"
                  style={{ backgroundImage: `url('https://img.youtube.com/vi/${ytId}/hqdefault.jpg')` }}
                />
              )}

              {/* Absolute Bookmark Button */}
              <button 
                onClick={(e) => handleToggleBookmark(e, song.id)}
                className={`absolute top-4 right-4 z-10 cursor-pointer transition-transform active:scale-125 ${isBookmarked ? 'text-primary' : 'text-outline hover:text-primary'}`}
              >
                <span className="material-symbols-outlined text-[20px]" style={{ fontVariationSettings: isBookmarked ? "'FILL' 1" : "'FILL' 0" }}>bookmark</span>
              </button>

              {/* Badges Row */}
              <div className="flex flex-wrap items-center gap-1.5 mb-4 pr-8 relative z-10">
                {offlineSongIds.includes(song.id) && <span className="rounded-full bg-emerald-500/15 px-2 py-1 text-[9px] font-bold text-emerald-400">Offline Ready</span>}
                {song.visibility_scope === "global" && (
                  <span className="h-5 inline-flex items-center gap-1 rounded-full border border-secondary/30 bg-secondary/10 px-2 text-[8px] font-black uppercase tracking-widest text-secondary">
                    <span className="material-symbols-outlined leading-none" style={{ fontSize: "11px" }}>public</span>
                    Global
                  </span>
                )}
                <SongContentTypeBadge type={contentType} />

                {song.approval_status === 'pending' && (
                  <span className="h-5 inline-flex items-center justify-center gap-1 px-2 rounded-full bg-error/10 text-error text-[8px] font-black uppercase tracking-widest border border-error/20 shadow-sm">
                    <span className="material-symbols-outlined leading-none" style={{ fontSize: '11px' }}>schedule</span>
                    <span className="leading-none pt-px">Pending</span>
                  </span>
                )}
                
                {stemSongIds.includes(song.id) && (
                  <span className="h-5 inline-flex items-center justify-center gap-1 px-2 rounded-full bg-emerald-500/15 text-emerald-400 text-[8px] font-black uppercase tracking-widest border border-emerald-500/30 shadow-sm">
                    <span className="material-symbols-outlined leading-none" style={{ fontSize: "11px" }}>graphic_eq</span>
                    <span className="leading-none pt-px">Stems</span>
                  </span>
                )}

                {song.youtube_url && song.approval_status !== 'pending' && (
                  <span className="h-5 inline-flex items-center justify-center gap-1 px-2 rounded-full bg-red-500/10 text-red-500 text-[8px] font-black uppercase tracking-widest border border-red-500/30 shadow-sm">
                    <svg viewBox="0 0 24 24" className="w-[11px] h-[11px] fill-red-500 shrink-0">
                      <path d="M21.582,6.186c-0.23-0.86-0.908-1.538-1.768-1.768C18.254,4,12,4,12,4S5.746,4,4.186,4.418 c-0.86,0.23-1.538,0.908-1.768,1.768C2,7.746,2,12,2,12s0,4.254,0.418,5.814c0.23,0.86,0.908,1.538,1.768,1.768 C5.746,20,12,20,12,20s6.254,0,7.814-0.418c0.861-0.23,1.538-0.908,1.768-1.768C22,16.254,22,12,22,12S22,7.746,21.582,6.186z M9.996,15.505V8.495L15.993,12L9.996,15.505z" />
                    </svg>
                    <span className="leading-none pt-px">YouTube</span>
                  </span>
                )}

                {progressionMatchesBySongId[song.id] && (
                  <span
                    title={`Matched progression in ${progressionMatchesBySongId[song.id].label}`}
                    className="h-5 inline-flex items-center justify-center gap-1 px-2 rounded-full bg-primary/15 text-primary text-[8px] font-black uppercase tracking-widest border border-primary/40 shadow-sm"
                  >
                    <span className="material-symbols-outlined leading-none" style={{ fontSize: "11px" }}>queue_music</span>
                    <span className="leading-none pt-px">{progressionMatchesBySongId[song.id].label}</span>
                  </span>
                )}

                {song.themes && song.themes.split(",").length > 0 && (
                   <span className="h-5 inline-flex items-center justify-center px-2 rounded-full bg-surface-container-highest text-on-surface-variant text-[8px] font-black uppercase tracking-widest border border-outline-variant/30 shadow-sm">
                     <span className="leading-none pt-px">{song.themes.split(",")[0].trim()}</span>
                   </span>
                )}
              </div>

              {/* Title & Artist Row */}
              <div className="flex flex-col mb-4 relative z-10 pr-8">
                <h2 className="text-[20px] text-on-surface font-extrabold tracking-tight truncate leading-tight mb-1">{song.title}</h2>
                <div className="flex items-center gap-1.5 text-on-surface-variant">
                  <span className="material-symbols-outlined" style={{ fontSize: '14px' }}>mic</span>
                  <span className="text-[13px] font-semibold truncate">{song.artist || "Unknown Artist"}</span>
                </div>
                {(song.creator_name || song.created_by) && (
                  <div className="flex items-center gap-1.5 text-on-surface-variant/80 mt-0.5">
                    <span className="material-symbols-outlined" style={{ fontSize: '13px' }}>person</span>
                    <span className="text-[11px] font-medium truncate">
                      Created by {song.creator_name || (song.created_by === realUserId ? "You" : "Team member")}
                    </span>
                  </div>
                )}
              </div>

              {/* Metrics Row (Key & BPM) */}
              <div className="flex items-center gap-2.5 mb-5 relative z-10">
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant/30 text-primary font-medium text-[11px] shadow-sm">
                  <span className="material-symbols-outlined leading-none" style={{ fontSize: '12px' }}>music_note</span>
                  <span>Key: <span className="text-on-surface ml-0.5">{resolveSongDisplayKey(song) || "--"}</span></span>
                </div>
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant/30 text-on-surface-variant font-medium text-[11px] shadow-sm tnum">
                  <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="opacity-80">
                    <path d="m15.5 19-3-11.5a1.8 1.8 0 0 0-3.5 0L6 19h9.5z"/>
                    <path d="M12.5 11 11 16"/>
                  </svg>
                  <span>{song.tempo || "--"} BPM</span>
                </div>
              </div>

              {/* Dynamic Footer Actions */}
              <div className="mt-auto shrink-0 flex items-center justify-between bg-surface-container/75 backdrop-blur-md -mx-4 -mb-4 px-4 py-3 rounded-b-2xl border-t border-outline-variant/20 relative z-10 gap-2">
                {song.approval_status === 'pending' ? (
                  <>
                    <span className="text-[9px] font-bold text-error uppercase tracking-widest min-w-0 flex-1 pr-2 truncate">
                      For Review
                    </span>
                    <div className="flex items-center gap-1.5 justify-end shrink-0">
                      {canEditThisSong && (
                        <button 
                          onClick={(e) => { e.stopPropagation(); editSong(song); }}
                          aria-disabled={isEditDisabled}
                          className={`h-7 px-2.5 rounded-md bg-surface-container-highest text-on-surface text-[10px] font-bold hover:bg-surface-bright flex items-center justify-center gap-1 cursor-pointer border border-outline-variant/30 shadow-sm shrink-0 transition-colors active:scale-95 ${isEditDisabled ? "opacity-50 cursor-not-allowed" : ""}`}
                        >
                          <span className="material-symbols-outlined" style={{ fontSize: '12px' }}>edit</span>
                          <span className="hidden sm:inline">Edit</span>
                        </button>
                      )}
                      <OfflineSongButton songId={song.id} latestSong={song} variant="footer" />
                      <button 
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!isOnline && !offlineSongIds.includes(song.id)) openNoConnectionModal("This song");
                          else setPendingWarningSongId(song.id);
                        }}
                        className="h-7 px-2.5 rounded-md bg-primary text-on-primary text-[10px] font-bold shadow-sm active:scale-95 transition-colors flex items-center justify-center gap-1 cursor-pointer border border-primary/20 hover:bg-primary/90 shrink-0"
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: '12px' }}>library_music</span>
                        <span>Open</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <span
                      title={
                        usageInfo.activeEventTitle
                          ? `In ${usageInfo.activeEventTitle}`
                          : usageInfo.lastEventTitle
                          ? `Used in ${usageInfo.lastEventTitle}`
                          : usageInfo.pastEventCount > 0
                          ? `Used in ${usageInfo.pastEventCount} event${usageInfo.pastEventCount !== 1 ? "s" : ""}`
                          : "Newly Added"
                      }
                      className="text-[9px] font-bold flex items-center gap-1 min-w-0 flex-1 pr-2 truncate"
                    >
                      {usageInfo.activeEventTitle ? (
                        <>
                          <span className="material-symbols-outlined shrink-0" style={{ fontSize: '12px' }}>event_available</span>
                          <span className="text-secondary truncate">In {usageInfo.activeEventTitle}</span>
                        </>
                      ) : usageInfo.lastEventTitle ? (
                        <>
                          <span className="material-symbols-outlined shrink-0" style={{ fontSize: '12px' }}>history</span>
                          <span className="text-on-surface-variant truncate">Used in {usageInfo.lastEventTitle}</span>
                        </>
                      ) : usageInfo.pastEventCount > 0 ? (
                        <>
                          <span className="material-symbols-outlined shrink-0" style={{ fontSize: '12px' }}>history</span>
                          <span className="text-on-surface-variant truncate">Used in {usageInfo.pastEventCount} event{usageInfo.pastEventCount !== 1 && 's'}</span>
                        </>
                      ) : (
                        <>
                          <span className="material-symbols-outlined shrink-0" style={{ fontSize: '12px' }}>library_add</span>
                          <span className="text-on-surface-variant truncate">Newly Added</span>
                        </>
                      )}
                    </span>
                    <div className="flex items-center gap-1.5 justify-end shrink-0">
                      {canEditThisSong && (
                        <button 
                          onClick={(e) => { e.stopPropagation(); editSong(song); }}
                          aria-disabled={isEditDisabled}
                          className={`h-7 px-2.5 rounded-md bg-surface-container-highest text-on-surface text-[10px] font-bold active:bg-surface-bright transition-colors cursor-pointer border border-outline-variant/30 shadow-sm flex items-center justify-center gap-1 shrink-0 ${isEditDisabled ? "opacity-50 cursor-not-allowed" : ""}`}
                        >
                          <span className="material-symbols-outlined" style={{ fontSize: '12px' }}>edit</span>
                          <span className="hidden sm:inline">Edit</span>
                        </button>
                      )}
                      <OfflineSongButton songId={song.id} latestSong={song} variant="footer" />
                      <button 
                        onClick={(e) => { e.stopPropagation(); openSong(song.id); }}
                        className="h-7 px-2.5 rounded-md bg-primary text-on-primary text-[10px] font-bold shadow-sm active:scale-95 transition-transform flex items-center justify-center gap-1 cursor-pointer border border-primary/20 hover:bg-primary/90 shrink-0"
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: '12px' }}>library_music</span>
                        <span>Open</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </article>
          );
        })}

        {filteredSongs.length === 0 && (
          <div className="col-span-full flex flex-col items-center justify-center py-12 text-center gap-3">
            <div className="w-12 h-12 rounded-full bg-surface-container-high border border-outline-variant/30 flex items-center justify-center text-outline">
              <span className="material-symbols-outlined text-[28px]">music_off</span>
            </div>
            <h3 className="text-[15px] text-on-surface font-bold">No songs matching criteria</h3>
            <p className="text-[11px] text-on-surface-variant max-w-xs">
              Try checking typos or use the "+ Add Song" button to bring in chords via YouTube link.
            </p>
            <button 
              onClick={() => { setSongSearchQuery(""); setActiveFilterId("all"); setActiveFilters({ artist: "", key: "", lyrics: "", theme: "", bpm: "", bpmRange: "" })}}
              className="mt-2 px-4 py-1.5 rounded-full bg-primary-container text-on-primary text-[10px] font-bold cursor-pointer shadow-sm active:scale-95 transition-transform border border-primary/20"
            >
              Reset Filters
            </button>
          </div>
        )}
      </div>
    </main>

    <FloatingActionMenu
      label="Open song actions"
      actions={[
        ...(canEditLibrary ? [{
          label: "Add Song",
          icon: "music_note",
          onClick: openSongImport,
          disabled: !isOnline,
        }] : []),
        {
          label: "Pending",
          icon: "schedule",
          onClick: () => router.push("/songs/pending"),
        },
        ...(canApproveSongs ? [{
          label: "Approvals",
          icon: "task_alt",
          onClick: () => router.push("/songs/approvals"),
          badge: pendingSongsCount > 0
            ? <span className="min-w-5 h-5 px-1 rounded-full bg-secondary text-on-secondary flex items-center justify-center text-[9px]">{pendingSongsCount}</span>
            : undefined,
        }] : []),
      ]}
    />

    {/* ✅ SURGICAL ADDITION: Unverified Song Warning Modal */}
    {pendingWarningSongId && (
      <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200000] flex items-center justify-center p-4">
        <div className="bg-surface-container border border-outline-variant/30 rounded-[2rem] shadow-2xl p-6 max-w-sm w-full space-y-4 text-center animate-in zoom-in-95 duration-200">
          <div className="w-12 h-12 bg-amber-500/10 text-amber-500 rounded-full flex items-center justify-center mx-auto mb-2 shadow-sm border border-amber-500/20">
            <span className="material-symbols-outlined text-[24px]">warning</span>
          </div>
          <div className="space-y-1">
            <h4 className="font-extrabold text-[18px] text-on-surface tracking-tight">Unverified Track</h4>
            <p className="text-[13px] text-on-surface-variant font-medium leading-relaxed px-2">
              This song is still pending review and may contain inaccurate lyrics or chords. Do you still want to proceed?
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 pt-2">
            <button 
              type="button" 
              onClick={() => setPendingWarningSongId(null)} 
              className="py-3 bg-surface-container-high hover:bg-surface-bright text-on-surface text-[11px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer border border-outline-variant/30 shadow-sm"
            >
              Go Back
            </button>
            <button 
              type="button" 
              onClick={() => pendingWarningSongId && openSong(pendingWarningSongId)}
              className="py-3 bg-primary hover:bg-primary/90 text-on-primary text-[11px] font-black uppercase tracking-wider rounded-xl shadow-md transition-all active:scale-95 cursor-pointer border border-primary/20"
            >
              Proceed
            </button>
          </div>
        </div>
      </div>
    )}

    {/* ========================================= */}
    {/* 3. ADD NEW SONG MODAL                     */}
    {/* ========================================= */}
    {isAddModalOpen && (
      <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200000] flex items-center justify-center p-4">
        <div className="absolute inset-0" onClick={closeSongImport} />
        
        <div className="bg-surface-container-low border border-outline-variant/30 w-full max-w-2xl max-h-[92dvh] overflow-y-auto rounded-[2rem] shadow-2xl flex flex-col relative animate-in zoom-in-95 duration-200 p-6">
          
          <button 
            type="button" 
            onClick={closeSongImport} 
            className="absolute top-5 right-5 w-8 h-8 rounded-full bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface text-sm font-bold flex items-center justify-center transition-colors cursor-pointer border border-outline-variant/30"
          >
            ✕
          </button>

          <div className="mb-6">
            <h3 className="text-xl font-black text-on-surface tracking-tight flex items-center gap-2">
              <span className="text-primary material-symbols-outlined !text-[18px]">queue_music</span> Add New Song
            </h3>
            <p className="text-xs font-semibold text-on-surface-variant mt-1">
              Review the video, confirm the title and artist, then discover metadata in the song editor
            </p>
          </div>

          {importStep === "url" ? (
          <form onSubmit={handleProcessYoutubeLink} className="space-y-4">
            
            <div className="space-y-3 p-4 bg-surface-container border border-outline-variant/30 rounded-2xl relative z-50 shadow-inner">
              <label className="text-[11px] font-black uppercase tracking-wider text-secondary block flex justify-between">
                <span>1. Search YouTube</span>
                <span className="text-on-surface-variant">OR PASTE LINK BELOW</span>
              </label>

              {/* SEARCH ROW */}
              <div ref={ytSearchContainerRef} className="flex gap-2 relative mb-3">
                <input
                  type="text"
                  value={ytSearchQuery}
                  onChange={(e) => {
                    setYtSearchQuery(e.target.value);
                    if (!isYtDropdownOpen) setIsYtDropdownOpen(true);
                  }}
                  onFocus={() => {
                    // ✅ SURGICAL FIX: Re-open the dropdown if clicked and there are cached results
                    if (ytSearchQuery.trim() !== "" && ytResults.length > 0) setIsYtDropdownOpen(true);
                  }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleSearchYouTube(e); } }}
                  placeholder="e.g., 'Oceans Hillsong Live'..."
                  className="flex-1 w-full bg-surface-container-lowest border border-outline-variant/50 rounded-xl px-4 py-3 text-xs font-semibold text-on-surface outline-none focus:border-secondary shadow-inner transition-colors"
                />
                <button
                  type="button"
                  onClick={handleSearchYouTube}
                  disabled={isOnline && (isSearchingYt || !ytSearchQuery.trim())}
                  aria-disabled={!isOnline || isSearchingYt || !ytSearchQuery.trim()}
                  className={`bg-surface-container-high hover:bg-surface-bright disabled:opacity-50 text-on-surface px-4 py-3 rounded-xl font-black text-[10px] uppercase tracking-widest shadow-sm transition-colors shrink-0 border border-outline-variant/30 cursor-pointer ${!isOnline ? "opacity-50 cursor-not-allowed" : ""}`}
                >
                  {isSearchingYt ? "..." : "Search"}
                </button>

                {/* ✅ FULLY RESTORED ORIGINAL DROPDOWN CODE */}
                {isYtDropdownOpen && ytResults && ytResults.length > 0 && (
                  <div className="absolute top-full left-0 right-0 mt-2 bg-surface-container-high border border-outline-variant/50 rounded-2xl shadow-2xl overflow-hidden divide-y divide-outline-variant/20 max-h-64 overflow-y-auto custom-scrollbar z-[99999]">
                    {ytResults.map((video: any) => {
                      const videoId = video.id?.videoId || video.id || video.videoId;
                      const title = video.snippet?.title || video.title || "Unknown Title";
                      const thumbnail = video.snippet?.thumbnails?.default?.url || video.thumbnail;
                      const channelTitle = video.snippet?.channelTitle || video.channelTitle || "";

                      if (!videoId) return null;

                      return (
                        <button
                          key={videoId}
                          type="button"
                          onClick={() => handleSelectYouTubeVideo(videoId)}
                          className="w-full flex gap-3 p-3 hover:bg-surface-bright transition-colors text-left group cursor-pointer"
                        >
                          {thumbnail && (
                            <img
                              src={thumbnail}
                              alt="thumbnail"
                              className="w-20 h-14 object-cover rounded-lg bg-surface-container-lowest shrink-0 border border-outline-variant/30"
                            />
                          )}
                          <div className="flex flex-col justify-center overflow-hidden">
                            <span className="text-xs font-bold text-on-surface leading-tight line-clamp-2 group-hover:text-secondary transition-colors">{title}</span>
                            <span className="text-[9px] font-bold text-on-surface-variant mt-1 uppercase tracking-wider truncate">
                              {channelTitle}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <label className="text-[11px] font-black uppercase tracking-wider text-secondary block mt-2">
                2. Selected Link
              </label>

              <div className="flex gap-2">
                <input
                  type="url"
                  placeholder="https://youtube.com/watch?v=..."
                  value={ytUrlInput}
                  onChange={(e) => setYtUrlInput(e.target.value)}
                  disabled={ytLoading}
                  className="flex-1 w-full bg-surface-container-lowest border border-outline-variant/50 rounded-xl px-4 py-3 text-xs font-semibold text-on-surface outline-none focus:border-secondary shadow-inner disabled:opacity-50 transition-colors"
                />
                <button
                  type="button"
                  onClick={handlePasteClipboard}
                  disabled={ytLoading}
                  title="Paste from clipboard"
                  className="bg-surface-container-high border border-outline-variant/30 hover:bg-surface-bright text-on-surface px-4 py-3 rounded-xl flex items-center justify-center shadow-sm transition-colors disabled:opacity-50 shrink-0 cursor-pointer active:scale-95"
                >
                  <span className="material-symbols-outlined !text-[18px]">content_paste</span>
                </button>
              </div>

              <button
                type="submit"
                disabled={isOnline && (!ytUrlInput.trim() || ytLoading)}
                aria-disabled={!isOnline || !ytUrlInput.trim() || ytLoading}
                className={`w-full mt-2 bg-primary hover:bg-primary/90 disabled:bg-surface-container-highest disabled:text-on-surface-variant text-on-primary px-4 py-3.5 rounded-xl text-[12px] font-black uppercase tracking-widest shadow-md transition-colors active:scale-[0.98] cursor-pointer border border-primary/20 flex items-center justify-center gap-2 ${!isOnline ? "opacity-50 cursor-not-allowed" : ""}`}
              >
                <span className="material-symbols-outlined !text-[18px]">{ytLoading ? "hourglass_empty" : "auto_awesome"}</span>
                {ytLoading ? "CHECKING VIDEO..." : "REVIEW VIDEO"}
              </button>
              {ytError && <p role="alert" className="text-sm font-semibold text-error">{ytError}</p>}

            </div>

            <div className="flex items-center gap-4 my-2 text-outline-variant">
              <div className="flex-1 h-[1px] bg-outline-variant/30" />
              <span className="text-[10px] font-black uppercase tracking-widest">OR</span>
              <div className="flex-1 h-[1px] bg-outline-variant/30" />
            </div>

            <button 
              type="button" 
              onClick={() => {
                if (!isOnline) { openNoConnectionModal("Creating a song"); return; }
                sessionStorage.removeItem("onpraise_song_import_lyrics");
                setIsAddModalOpen(false);
                router.push("/songs/new/edit");
              }}
              aria-disabled={!isOnline}
              className={`w-full py-4 bg-surface-container-high border border-outline-variant/30 hover:bg-surface-bright hover:border-outline-variant/50 rounded-2xl text-on-surface text-[14px] font-bold shadow-sm transition-all flex items-center justify-between px-6 cursor-pointer active:scale-[0.99] ${!isOnline ? "opacity-50 cursor-not-allowed" : ""}`}
            >
              <div className="flex flex-col items-start gap-0.5">
                <span className="font-extrabold tracking-tight">Manual Entry</span>
                <span className="text-[10px] font-semibold text-on-surface-variant">Start from a blank chord template</span>
              </div>
              <span className="material-symbols-outlined text-primary text-[24px]">edit_note</span>
            </button>

          </form>
          ) : (
            <div className="space-y-4">
              {importVideo && (
                <div className="flex items-start gap-3 rounded-2xl border border-outline-variant/30 bg-surface-container p-3">
                  {importVideo.thumbnailUrl && (
                    <div
                      role="img"
                      aria-label="YouTube video thumbnail"
                      className="h-20 w-32 shrink-0 rounded-xl bg-cover bg-center"
                      style={{ backgroundImage: `url("${importVideo.thumbnailUrl}")` }}
                    />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-black uppercase tracking-wider text-secondary">YouTube video</div>
                    <div className="mt-1 text-sm font-bold text-on-surface">{importVideo.title}</div>
                    <a href={importVideo.url} target="_blank" rel="noreferrer" className="mt-1 block truncate text-xs text-on-surface-variant underline">
                      {importVideo.url}
                    </a>
                    {importVideo.versionNote && <p className="mt-1 text-xs text-on-surface-variant">Version note: {importVideo.versionNote}</p>}
                  </div>
                </div>
              )}

              {importStep === "confirm" ? (
                <>
                  {duplicateSong && (
                    <div className="rounded-xl border border-secondary/30 bg-secondary/5 p-3 text-sm text-on-surface">
                      <p className="font-bold">This YouTube video is already used by another song.</p>
                      <p className="mt-1 text-on-surface-variant">
                        {duplicateSong.title
                          ? `Existing ${duplicateSong.visibility === "global" ? "global" : "workspace"} song: ${duplicateSong.title}.`
                          : "The existing song is not available in your workspace, so its details are hidden."}
                        {" "}You can continue to create a separate variant, such as a medley arrangement.
                      </p>
                      {duplicateSong.id && (
                        <button
                          type="button"
                          onClick={() => {
                            closeSongImport();
                            router.push(toAppPath(`/songs/${duplicateSong.id}`));
                          }}
                          className="mt-2 text-xs font-bold text-secondary underline"
                        >
                          Open existing song
                        </button>
                      )}
                    </div>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-xs font-bold text-on-surface-variant">
                      Suggested song title
                      <input value={importTitle} onChange={(event) => setImportTitle(event.target.value)} className="w-full rounded-xl border border-outline-variant/40 bg-surface-container-lowest px-3 py-3 text-sm text-on-surface" />
                    </label>
                    <label className="space-y-1 text-xs font-bold text-on-surface-variant">
                      Artist (review before using)
                      <input value={importArtist} onChange={(event) => setImportArtist(event.target.value)} placeholder="Enter the original artist" className="w-full rounded-xl border border-outline-variant/40 bg-surface-container-lowest px-3 py-3 text-sm text-on-surface" />
                    </label>
                  </div>
                  <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                    <button type="button" onClick={() => setImportStep("url")} className="rounded-xl border border-outline-variant/40 px-4 py-3 text-sm font-bold text-on-surface">Back</button>
                    <button type="button" onClick={continueToSongEditor} aria-disabled={!isOnline || !importTitle.trim() || !importArtist.trim()} className={`rounded-xl bg-primary px-5 py-3 text-sm font-black text-on-primary disabled:opacity-50 ${!isOnline ? "opacity-50 cursor-not-allowed" : ""}`} disabled={isOnline && (!importTitle.trim() || !importArtist.trim())}>
                      Continue to song editor
                    </button>
                  </div>
                </>
              ) : null}

            </div>
          )}
        </div>
      </div>
    )}

  </div>
);
}