import { useState, useEffect, useRef } from "react";
import { SongRecord, SetlistTrackItem, ArrangementSection } from "../types/setlist";
import { createClient } from "../../../../../utils/supabase/client";
import { loadSongSectionsBySongId } from "../utils/load-song-sections";
import { getOfflineSetlist } from "../../../../../lib/offline-db";
import { useEngine } from "../../../../context/EngineContext";

type SetlistSongRow = {
  id: string;
  sequence_order: number;
  start_time: string;
  custom_key: string | null;
  custom_structure?: ArrangementSection[] | null;
  songs: SongRecord | SongRecord[] | null;
};

type SetlistLoadState = "loading" | "ready" | "empty" | "error";

export function useSetlistData(setlistId: string, supabase: ReturnType<typeof createClient>, localMode = false) {
  const { realUserId } = useEngine();
  const [loadState, setLoadState] = useState<SetlistLoadState>("loading");
  const [retryCount, setRetryCount] = useState(0);
  const [refreshCount, setRefreshCount] = useState(0);
  const [loadedSetlistId, setLoadedSetlistId] = useState<string | null>(null);
  const loadedSetlistIdRef = useRef<string | null>(null);
  const processedRefreshCountRef = useRef(0);
  const [loadingStatus, setLoadingStatus] = useState("Initializing performance space...");
  const [setlistName, setNewSetlistName] = useState("Live Performance Setlist");
  const [setlistEventName, setSetlistEventName] = useState("Event");
  const [setlistTeamId, setSetlistTeamId] = useState<string | null>(null);
  const [setlistTrackTitles, setSetlistTrackTitles] = useState<string[]>([]);
  
  const [tracksList, setTracksList] = useState<SetlistTrackItem[]>([]);
  const tracksListRef = useRef<SetlistTrackItem[]>([]);
  
  const [currentTrackIndex, setCurrentTrackIndex] = useState<number>(0);
  const currentTrackIndexRef = useRef<number>(0);
  
  const [activeSong, setActiveSong] = useState<SongRecord | null>(null);
  const activeSongRef = useRef<SongRecord | null>(null);
  
  const [sections, setSections] = useState<ArrangementSection[]>([]);
  const sectionsRef = useRef<ArrangementSection[]>([]);
  
  const [activeDisplayKey, setActiveDisplayKey] = useState<string>("G");

  // Keep refs perfectly synced for the hardware clock
  useEffect(() => { tracksListRef.current = tracksList; }, [tracksList]);
  useEffect(() => { currentTrackIndexRef.current = currentTrackIndex; }, [currentTrackIndex]);
  useEffect(() => { activeSongRef.current = activeSong; }, [activeSong]);
  useEffect(() => { sectionsRef.current = sections; }, [sections]);

  useEffect(() => {
    let isCurrentActiveMount = true;
    const isBackgroundRefresh =
      refreshCount !== processedRefreshCountRef.current &&
      loadedSetlistIdRef.current === setlistId;
    processedRefreshCountRef.current = refreshCount;
    const previousTrackId = tracksListRef.current[currentTrackIndexRef.current]?.id;

    if (!isBackgroundRefresh) {
      setLoadState("loading");
      setLoadingStatus("Initializing performance space...");
      setLoadedSetlistId(null);
      loadedSetlistIdRef.current = null;
      setNewSetlistName("Live Performance Setlist");
      setSetlistTeamId(null);
      setSetlistEventName("Event");
      setSetlistTrackTitles([]);
      setTracksList([]);
      tracksListRef.current = [];
      setCurrentTrackIndex(0);
      currentTrackIndexRef.current = 0;
      setActiveSong(null);
      activeSongRef.current = null;
      setSections([]);
      sectionsRef.current = [];
      setActiveDisplayKey("G");
    }

    async function initializeEnvironment() {
      if (!setlistId) {
        setLoadingStatus("Waiting for Next.js route parameters to hydrate...");
        return;
      }

      try {
        if (!realUserId) return;
        if (localMode) {
          const cached = await getOfflineSetlist(setlistId, realUserId);
          if (!isCurrentActiveMount) return;
          setLoadedSetlistId(setlistId);
          loadedSetlistIdRef.current = setlistId;
          if (!cached || !cached.tracks.length) {
            setLoadingStatus("This setlist has not been downloaded for offline use.");
            setLoadState("error");
            return;
          }
          const first = cached.tracks[0];
          setNewSetlistName(cached.name);
          setSetlistEventName(cached.eventName);
          setSetlistTeamId(cached.teamId);
          setSetlistTrackTitles(cached.tracks.flatMap((track) => track.songs?.title ? [track.songs.title] : []));
          setTracksList(cached.tracks);
          tracksListRef.current = cached.tracks;
          setActiveSong(first.songs);
          activeSongRef.current = first.songs;
          setActiveDisplayKey(first.custom_key || first.songs?.original_key || "G");
          setSections(first.custom_structure || []);
          sectionsRef.current = first.custom_structure || [];
          setLoadState("ready");
          return;
        }
        const { data: setlistRow } = await supabase.from("setlists").select("name, event_id").eq("id", setlistId).maybeSingle();
        if (!isCurrentActiveMount) return;
        if (setlistRow?.name) setNewSetlistName(setlistRow.name);
        if (setlistRow?.event_id) {
          const { data: eventRow } = await supabase.from("events").select("team_id, title").eq("id", setlistRow.event_id).maybeSingle();
          if (isCurrentActiveMount && eventRow) {
            if (eventRow.team_id) setSetlistTeamId(eventRow.team_id);
            if (eventRow.title) setSetlistEventName(eventRow.title);
          }
        }

        const primaryResponse = await supabase
          .from("setlist_songs")
          .select("id, sequence_order, start_time, custom_key, custom_structure, group_name, group_color, songs (*)")
          .eq("setlist_id", setlistId)
          .order("sequence_order", { ascending: true });

        let rawQueryData = primaryResponse.data as SetlistSongRow[] | null;
        if (primaryResponse.error) {
          const fallbackResponse = await supabase
            .from("setlist_songs")
            .select("id, sequence_order, start_time, custom_key, group_name, group_color, songs (*)")
            .eq("setlist_id", setlistId)
            .order("sequence_order", { ascending: true });
          if (fallbackResponse.error) throw fallbackResponse.error;
          rawQueryData = fallbackResponse.data as SetlistSongRow[] | null;
        }

        if (rawQueryData && rawQueryData.length > 0) {
          const missingSongRows = rawQueryData.filter((row) => {
            const song = Array.isArray(row.songs) ? row.songs[0] : row.songs;
            return !song;
          });
          if (missingSongRows.length > 0) {
            throw new Error(
              "Some songs in this setlist are not available to your account. The setlist was not partially loaded."
            );
          }
          const songIds = [...new Set(rawQueryData.flatMap((row) => {
            const song = Array.isArray(row.songs) ? row.songs[0] : row.songs;
            return song?.id ? [song.id] : [];
          }))];
          const sectionsBySongId = await loadSongSectionsBySongId(supabase, songIds);

          const trackTitles = rawQueryData.flatMap((row) => {
            const song = Array.isArray(row.songs) ? row.songs[0] : row.songs;
            return song?.title ? [song.title] : [];
          });
          const formattedTracks = rawQueryData.map((t) => {
            const flattenedSongNode = Array.isArray(t.songs) ? t.songs[0] : t.songs;
            if (!flattenedSongNode) return null;

            const songSections = sectionsBySongId.get(flattenedSongNode.id) || [];
            const defaultStructure = Array.isArray(flattenedSongNode.default_structure)
              ? flattenedSongNode.default_structure
              : [];
            const originalStructure = defaultStructure.length > 0
              ? defaultStructure.map((section, index) => {
                  const matchingSection = songSections.find(
                    (item) => item.section_name === section.section_name
                  );
                  return {
                    id: section.id || matchingSection?.id || `default-${index}`,
                    section_name: section.section_name,
                    content: section.content || matchingSection?.content || "",
                  };
                })
              : songSections.map((section) => ({
                  id: section.id,
                  section_name: section.section_name,
                  content: section.content || "",
                }));
            const customStructure = Array.isArray(t.custom_structure)
              ? t.custom_structure
              : [];
            const loadedStructure = customStructure.length > 0
              ? customStructure.map((section) => {
                  const originalSection = originalStructure.find(
                    (item) => item.id === section.id
                  ) || originalStructure.find(
                    (item) => item.section_name === section.section_name
                  );
                  return {
                    ...section,
                    content: section.content?.trim()
                      ? section.content
                      : originalSection?.content || "",
                  };
                })
              : originalStructure;

            return {
              id: t.id,
              sequence_order: t.sequence_order,
              start_time: t.start_time,
              custom_key: t.custom_key || undefined,
              custom_structure: loadedStructure,
              original_structure: originalStructure,
              songs: flattenedSongNode as unknown as SongRecord
            };
          });

          const cleanTracks = formattedTracks.filter(t => t !== null) as SetlistTrackItem[];
          
          if (isCurrentActiveMount) {
            setLoadedSetlistId(setlistId);
            loadedSetlistIdRef.current = setlistId;
            setSetlistTrackTitles(trackTitles);
            setTracksList(cleanTracks);
            tracksListRef.current = cleanTracks;
            const preservedIndex = previousTrackId
              ? cleanTracks.findIndex((track) => track.id === previousTrackId)
              : -1;
            const nextIndex = preservedIndex >= 0
              ? preservedIndex
              : Math.min(currentTrackIndexRef.current, Math.max(0, cleanTracks.length - 1));
            const firstItem = cleanTracks[nextIndex];
            const firstSong = firstItem?.songs;
            if (firstItem && firstSong) {
              setActiveSong(firstSong);
              activeSongRef.current = firstSong;
              setCurrentTrackIndex(nextIndex);
              currentTrackIndexRef.current = nextIndex;
              setActiveDisplayKey(firstItem.custom_key || firstSong.original_key || "G");
              const initialSections = firstItem.custom_structure || [];
              setSections(initialSections);
              sectionsRef.current = initialSections;
              setLoadState("ready");
            } else {
              setLoadingStatus("No songs are available for this setlist.");
              setLoadState("empty");
            }
          }
        } else {
          if (isCurrentActiveMount) {
            setLoadingStatus("This setlist has no songs yet.");
            setLoadedSetlistId(setlistId);
            loadedSetlistIdRef.current = setlistId;
            setLoadState("empty");
          }
        }
      } catch (err: any) {
        if (isCurrentActiveMount) {
          setLoadingStatus(err instanceof Error ? err.message : "Unable to load this setlist. Check your connection and try again.");
          setLoadedSetlistId(setlistId);
          loadedSetlistIdRef.current = setlistId;
          setLoadState("error");
        }
      }
    }

    initializeEnvironment();
    return () => { isCurrentActiveMount = false; };
  }, [setlistId, retryCount, refreshCount, supabase, realUserId, localMode]);

  useEffect(() => {
    if (!setlistId || !realUserId || localMode) return;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        setRefreshCount((count) => count + 1);
      }, 120);
    };
    const isLoadedSong = (songId: unknown) =>
      typeof songId === "string" &&
      tracksListRef.current.some((track) => track.songs?.id === songId);

    const channel = supabase
      .channel(`setlist_data_${setlistId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "setlist_songs", filter: `setlist_id=eq.${setlistId}` },
        scheduleRefresh
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "setlists", filter: `id=eq.${setlistId}` },
        scheduleRefresh
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "songs" }, (payload) => {
        const row = (payload.new && typeof payload.new === "object" ? payload.new : {}) as { id?: unknown };
        const oldRow = (payload.old && typeof payload.old === "object" ? payload.old : {}) as { id?: unknown };
        if (isLoadedSong(row.id ?? oldRow.id)) scheduleRefresh();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "song_sections" }, (payload) => {
        const row = (payload.new && typeof payload.new === "object" ? payload.new : {}) as { song_id?: unknown };
        const oldRow = (payload.old && typeof payload.old === "object" ? payload.old : {}) as { song_id?: unknown };
        if (isLoadedSong(row.song_id ?? oldRow.song_id)) scheduleRefresh();
      })
      .subscribe();

    const handleReturn = () => scheduleRefresh();
    window.addEventListener("online", handleReturn);
    window.addEventListener("focus", handleReturn);
    const handleVisibility = () => {
      if (document.visibilityState === "visible") scheduleRefresh();
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      window.removeEventListener("online", handleReturn);
      window.removeEventListener("focus", handleReturn);
      document.removeEventListener("visibilitychange", handleVisibility);
      void supabase.removeChannel(channel);
    };
  }, [setlistId, supabase, realUserId, localMode]);

  // ✅ SURGICAL FIX: Return the newly mounted sections directly so the caller doesn't have to wait for React state!
  const mountTargetSetlistTrackIndex = (trackIndex: number) => {
    const targetTrackItem = tracksListRef.current[trackIndex];
    if (!targetTrackItem || !targetTrackItem.songs) return null;

    setActiveSong(targetTrackItem.songs);
    activeSongRef.current = targetTrackItem.songs; 

    setCurrentTrackIndex(trackIndex);
    currentTrackIndexRef.current = trackIndex; 

    setActiveDisplayKey(targetTrackItem.custom_key || targetTrackItem.songs.original_key || "G");

    const newSections = targetTrackItem.custom_structure || [];
    setSections(newSections);
    sectionsRef.current = newSections; 

    return { sections: newSections, song: targetTrackItem.songs }; 
  };

  return {
    loading: loadState === "loading" || loadedSetlistId !== setlistId,
    loadState,
    loadingStatus,
    retryLoad: () => setRetryCount((count) => count + 1),
    setlistName,
    setlistEventName,
    setlistTeamId,
    setlistTrackTitles,
    tracksList,
    setTracksList,
    tracksListRef,
    currentTrackIndex, setCurrentTrackIndex, currentTrackIndexRef,
    activeSong, setActiveSong, activeSongRef,
    sections, setSections, sectionsRef,
    activeDisplayKey, setActiveDisplayKey,
    mountTargetSetlistTrackIndex
  };
}