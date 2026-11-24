"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "../../utils/supabase/client";
import { useEngine } from "../context/EngineContext";
import { getAllSongIdsWithStems } from "../../lib/offline-audio";
import PageSkeleton from "../../components/PageSkeleton";

interface PlaylistSummary {
  id: string;
  title: string;
  description: string | null;
  shared_by_user_id: string | null;
  updated_at: string;
  trackCount: number;
  coverYoutubeId: string | null;
  hasStemsReady: boolean;
}

interface PendingShareItem {
  id: string;
  playlist_id: string;
  playlist_title: string;
  track_count: number;
  sender_id: string;
  senderName: string;
  created_at: string;
}

function extractYouTubeID(url?: string | null): string | null {
  if (!url) return null;
  const match = url.match(
    /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/,
  );
  return match && match[2].length === 11 ? match[2] : null;
}

export default function LibraryPage() {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const { realUserId, simulatedUserId } = useEngine();
  const activeUserId = realUserId || simulatedUserId;

  const [loading, setLoading] = useState(true);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [pendingShares, setPendingShares] = useState<PendingShareItem[]>([]);
  const [bookmarkedSongs, setBookmarkedSongs] = useState<any[]>([]);
  const [stemSongIds, setStemSongIds] = useState<string[]>([]);

  const [activeFilter, setActiveFilter] = useState<
    "all" | "playlists" | "shared" | "bookmarked" | "stems"
  >("all");
  const [sortOrder, setSortOrder] = useState<"recent" | "alpha">("recent");
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");
  const [searchQuery, setSearchQuery] = useState("");

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [respondingShareId, setRespondingShareId] = useState<string | null>(
    null,
  );
  const [activeMenuPlaylistId, setActiveMenuPlaylistId] = useState<
    string | null
  >(null);

  const loadLibrary = useCallback(async () => {
    if (
      !activeUserId ||
      activeUserId === "00000000-0000-0000-0000-000000000000"
    ) {
      setLoading(false);
      return;
    }

    try {
      const [playlistsRes, sharesRes, profileRes, stemIds] = await Promise.all([
        supabase
          .from("user_playlists")
          .select(
            "id, title, description, shared_by_user_id, updated_at, user_playlist_songs(id, sequence_order, song_id, songs(youtube_url))",
          )
          .eq("owner_id", activeUserId)
          .order("updated_at", { ascending: false }),
        supabase
          .from("playlist_shares")
          .select(
            "id, playlist_id, playlist_title, track_count, sender_id, created_at",
          )
          .eq("recipient_id", activeUserId)
          .eq("status", "pending")
          .order("created_at", { ascending: false }),
        supabase
          .from("profiles")
          .select("bookmarked_songs")
          .eq("id", activeUserId)
          .maybeSingle(),
        getAllSongIdsWithStems(activeUserId).catch(() => [] as string[]),
      ]);

      setStemSongIds(stemIds);
      const stemSet = new Set(stemIds);

      if (playlistsRes.data) {
        const mapped: PlaylistSummary[] = playlistsRes.data.map((pl: any) => {
          const items = [...(pl.user_playlist_songs || [])].sort(
            (a, b) => (a.sequence_order || 0) - (b.sequence_order || 0),
          );
          let coverYoutubeId: string | null = null;
          let hasStemsReady = false;
          for (const item of items) {
            const songObj = Array.isArray(item.songs)
              ? item.songs[0]
              : item.songs;
            if (!coverYoutubeId && songObj?.youtube_url) {
              coverYoutubeId = extractYouTubeID(songObj.youtube_url);
            }
            if (item.song_id && stemSet.has(item.song_id)) {
              hasStemsReady = true;
            }
          }
          return {
            id: pl.id,
            title: pl.title,
            description: pl.description,
            shared_by_user_id: pl.shared_by_user_id,
            updated_at: pl.updated_at,
            trackCount: items.length,
            coverYoutubeId,
            hasStemsReady,
          };
        });
        setPlaylists(mapped);
      }

      if (sharesRes.data && sharesRes.data.length > 0) {
        const senderIds = Array.from(
          new Set(sharesRes.data.map((s: any) => s.sender_id).filter(Boolean)),
        );
        const { data: senderProfiles } = senderIds.length
          ? await supabase
              .from("profiles")
              .select("id, full_name")
              .in("id", senderIds)
          : { data: [] };
        const senderMap = new Map(
          (senderProfiles || []).map((p: any) => [p.id, p.full_name]),
        );

        setPendingShares(
          sharesRes.data.map((s: any) => ({
            id: s.id,
            playlist_id: s.playlist_id,
            playlist_title: s.playlist_title,
            track_count: s.track_count || 0,
            sender_id: s.sender_id,
            senderName: senderMap.get(s.sender_id) || "Teammate",
            created_at: s.created_at,
          })),
        );
      } else {
        setPendingShares([]);
      }

      const bookmarkIds: string[] = profileRes.data?.bookmarked_songs || [];
      if (bookmarkIds.length > 0) {
        const { data: bSongs } = await supabase
          .from("songs")
          .select("id, title, artist, original_key, tempo, youtube_url")
          .in("id", bookmarkIds);
        setBookmarkedSongs(bSongs || []);
      } else {
        setBookmarkedSongs([]);
      }
    } catch (err) {
      console.error("Failed to load Library:", err);
    } finally {
      setLoading(false);
    }
  }, [activeUserId, supabase]);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  const handleCreatePlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !activeUserId || isCreating) return;
    setIsCreating(true);
    try {
      const { data, error } = await supabase
        .from("user_playlists")
        .insert({
          owner_id: activeUserId,
          title: newTitle.trim(),
          description: newDescription.trim() || null,
        })
        .select("id")
        .single();
      if (error) throw error;
      setIsCreateModalOpen(false);
      setNewTitle("");
      setNewDescription("");
      router.push(`/library/${data.id}`);
    } catch (err: any) {
      alert(err?.message || "Could not create playlist.");
    } finally {
      setIsCreating(false);
    }
  };

  const handleRespondToShare = async (
    shareId: string,
    decision: "accepted" | "rejected",
  ) => {
    if (respondingShareId) return;
    setRespondingShareId(shareId);
    try {
      const { data: clonedId, error } = await supabase.rpc(
        "respond_to_playlist_share",
        {
          p_share_id: shareId,
          p_decision: decision,
        },
      );
      if (error) throw error;
      window.dispatchEvent(new Event("onpraise-library-shares-updated"));
      if (decision === "accepted" && typeof clonedId === "string") {
        router.push(`/library/${clonedId}`);
        return;
      }
      await loadLibrary();
    } catch (err: any) {
      alert(err?.message || "Could not process playlist share.");
    } finally {
      setRespondingShareId(null);
    }
  };

  const handleDeletePlaylist = async (playlistId: string) => {
    if (!window.confirm("Delete this playlist from your Library?")) return;
    setActiveMenuPlaylistId(null);
    const { error } = await supabase
      .from("user_playlists")
      .delete()
      .eq("id", playlistId);
    if (!error) {
      setPlaylists((prev) => prev.filter((p) => p.id !== playlistId));
    }
  };

  const filteredPlaylists = useMemo(() => {
    return playlists
      .filter((pl) => {
        if (activeFilter === "bookmarked") return false;
        if (activeFilter === "shared" && !pl.shared_by_user_id) return false;
        if (activeFilter === "stems" && !pl.hasStemsReady) return false;
        if (
          searchQuery.trim() &&
          !pl.title.toLowerCase().includes(searchQuery.toLowerCase())
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) =>
        sortOrder === "alpha"
          ? a.title.localeCompare(b.title)
          : b.updated_at.localeCompare(a.updated_at),
      );
  }, [playlists, activeFilter, searchQuery, sortOrder]);

  const filteredBookmarked = useMemo(() => {
    return bookmarkedSongs.filter((song) => {
      if (activeFilter === "stems" && !stemSongIds.includes(song.id)) {
        return false;
      }
      if (
        searchQuery.trim() &&
        !song.title?.toLowerCase().includes(searchQuery.toLowerCase()) &&
        !song.artist?.toLowerCase().includes(searchQuery.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [bookmarkedSongs, activeFilter, stemSongIds, searchQuery]);

  if (loading) {
    return <PageSkeleton message="LOADING LIBRARY..." variant="song-library" />;
  }

  const filterChips: Array<{
    id: typeof activeFilter;
    label: string;
  }> = [
    { id: "all", label: `All (${playlists.length + 1})` },
    { id: "playlists", label: `Playlists (${playlists.length})` },
    { id: "shared", label: "Shared" },
    { id: "bookmarked", label: `Bookmarked (${bookmarkedSongs.length})` },
    { id: "stems", label: "Stems Ready" },
  ];

  return (
    <div className="h-[100dvh] w-full overflow-hidden flex flex-col relative bg-surface font-sans text-on-surface select-none">
      {/* TOP NAV & QUICK FILTERS (Styled consistently with Songs & Events) */}
      <section className="px-4 md:px-6 pt-safe flex flex-col gap-3 bg-surface z-50 shrink-0 border-b border-outline-variant/30 pb-3">
        <div className="max-w-7xl mx-auto w-full flex flex-col gap-3">
          {/* Header Controls */}
          <div className="flex items-center justify-between gap-3 mt-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(true)}
                aria-label="New playlist"
                className="w-10 h-10 rounded-full bg-primary-container text-on-primary flex items-center justify-center shadow-lg active:scale-95 transition-transform cursor-pointer border border-primary/20"
              >
                <span className="material-symbols-outlined text-[24px]">
                  add
                </span>
              </button>
              <div className="flex flex-col">
                <div className="flex items-center gap-2">
                  <h1 className="text-[20px] font-extrabold tracking-tight leading-tight">
                    Library
                  </h1>
                  {pendingShares.length > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-error text-on-error text-[10px] font-black">
                      {pendingShares.length}
                    </span>
                  )}
                </div>
                <span className="font-label-sm text-[11px] text-on-surface-variant">
                  {playlists.length} Playlists · {bookmarkedSongs.length}{" "}
                  Bookmarked
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setSortOrder((prev) =>
                    prev === "recent" ? "alpha" : "recent",
                  )
                }
                className="px-3 py-1.5 rounded-full bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface text-[10px] font-bold flex items-center gap-1 border border-outline-variant/20 transition-colors cursor-pointer"
              >
                <span>{sortOrder === "recent" ? "Recent" : "A–Z"}</span>
                <span className="material-symbols-outlined text-[14px]">
                  swap_vert
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setViewMode((prev) => (prev === "list" ? "grid" : "list"))
                }
                aria-label="Toggle grid or list view"
                className="w-9 h-9 rounded-full bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface flex items-center justify-center border border-outline-variant/20 transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">
                  {viewMode === "list" ? "grid_view" : "view_list"}
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  window.dispatchEvent(new CustomEvent("onpraise-open-account"))
                }
                aria-label="Account"
                className="md:hidden w-9 h-9 rounded-full bg-surface-container-highest border border-outline-variant/30 flex items-center justify-center text-on-surface active:scale-95 transition-transform cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">
                  person
                </span>
              </button>
            </div>
          </div>

          {/* Search Input Well */}
          <div className="flex items-center w-full bg-surface-container-low rounded-xl px-4 py-2.5 shadow-inner border border-outline-variant/30 gap-2 focus-within:bg-surface-container focus-within:border-secondary transition-all">
            <span className="material-symbols-outlined text-outline !text-[18px]">
              search
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search playlists or bookmarked songs..."
              className="flex-1 bg-transparent text-[13px] font-semibold text-on-surface placeholder:text-outline focus:outline-none min-w-[140px]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="text-outline hover:text-on-surface transition-colors flex items-center cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">
                  close
                </span>
              </button>
            )}
          </div>

          {/* Quick Filter Scrollable Bar */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
            {filterChips.map((chip) => {
              const isActive = activeFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setActiveFilter(chip.id)}
                  className={`whitespace-nowrap px-3 py-1 rounded-full text-[10px] font-bold shadow-sm transition-all border cursor-pointer ${
                    isActive
                      ? "bg-primary-container text-on-primary border-primary/30"
                      : "bg-surface-container-high text-on-surface-variant hover:text-on-surface border-transparent"
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* MAIN CONTENT */}
      <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 md:p-6 pb-safe-bottom-stage custom-scrollbar w-full">
        <div className="max-w-7xl mx-auto w-full space-y-5">
          {/* PENDING SHARED PLAYLISTS INBOX */}
          {pendingShares.length > 0 && (
            <section className="rounded-2xl bg-primary-container/15 border border-primary/35 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-primary text-[18px]">
                  move_to_inbox
                </span>
                <h2 className="text-[11px] font-black uppercase tracking-widest text-primary">
                  Shared With You ({pendingShares.length})
                </h2>
              </div>

              <div className="space-y-2.5">
                {pendingShares.map((share) => {
                  const busy = respondingShareId === share.id;
                  return (
                    <div
                      key={share.id}
                      className="rounded-xl bg-surface-container-low p-3.5 border border-outline-variant/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold text-on-surface-variant">
                          <span className="text-on-surface font-extrabold">
                            {share.senderName}
                          </span>{" "}
                          shared a playlist with you
                        </p>
                        <h3 className="text-[15px] font-black text-on-surface truncate mt-0.5">
                          {share.playlist_title}
                        </h3>
                        <span className="text-[11px] font-semibold text-on-surface-variant">
                          {share.track_count}{" "}
                          {share.track_count === 1 ? "song" : "songs"}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleRespondToShare(share.id, "rejected")
                          }
                          className="px-3.5 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface-variant text-xs font-bold border border-outline-variant/30 cursor-pointer disabled:opacity-50"
                        >
                          Reject
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleRespondToShare(share.id, "accepted")
                          }
                          className="px-4 py-2 rounded-xl bg-primary hover:bg-primary/85 text-on-primary text-xs font-black cursor-pointer disabled:opacity-50 shadow-sm"
                        >
                          {busy ? "Adding..." : "Accept"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* PLAYLISTS & PINNED BOOKMARKED AUTO-PLAYLIST */}
          <div
            className={
              viewMode === "grid"
                ? "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 w-full"
                : "flex flex-col gap-3 w-full"
            }
          >
            {/* Pinned Bookmarked Songs Auto-Playlist */}
            {(activeFilter === "all" || activeFilter === "bookmarked") && (
              <div
                onClick={() => setActiveFilter("bookmarked")}
                className={
                  viewMode === "grid"
                    ? "bg-surface-container-low rounded-2xl p-4 shadow-sm border border-outline-variant/30 hover:border-primary/50 transition-all cursor-pointer flex flex-col gap-3"
                    : "bg-surface-container-low rounded-2xl p-3.5 shadow-sm border border-outline-variant/30 hover:border-primary/50 transition-all cursor-pointer flex items-center justify-between"
                }
              >
                <div
                  className={
                    viewMode === "grid"
                      ? "flex flex-col gap-3"
                      : "flex items-center gap-3.5 min-w-0"
                  }
                >
                  <div
                    className={`${
                      viewMode === "grid" ? "w-full aspect-video" : "w-14 h-14"
                    } rounded-xl bg-gradient-to-br from-indigo-500 via-purple-500 to-pink-500 flex items-center justify-center shrink-0 shadow-md`}
                  >
                    <span
                      className="material-symbols-outlined text-white text-[28px]"
                      style={{ fontVariationSettings: "'FILL' 1" }}
                    >
                      bookmark
                    </span>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-full bg-primary-container text-on-primary border border-primary/20 text-[9px] font-black uppercase tracking-wider">
                        Pinned
                      </span>
                    </div>
                    <h3 className="font-extrabold text-[15px] text-on-surface truncate mt-1">
                      Bookmarked Songs
                    </h3>
                    <p className="text-xs font-semibold text-on-surface-variant flex items-center gap-1 mt-0.5">
                      <span>
                        Auto playlist • {bookmarkedSongs.length}{" "}
                        {bookmarkedSongs.length === 1 ? "song" : "songs"}
                      </span>
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* User Playlists */}
            {filteredPlaylists.map((pl) => (
              <div
                key={pl.id}
                onClick={() => router.push(`/library/${pl.id}`)}
                className={
                  viewMode === "grid"
                    ? "bg-surface-container-low rounded-2xl p-4 shadow-sm border border-outline-variant/30 hover:border-primary/50 transition-all cursor-pointer flex flex-col justify-between gap-3 relative"
                    : "bg-surface-container-low rounded-2xl p-3.5 shadow-sm border border-outline-variant/30 hover:border-primary/50 transition-all cursor-pointer flex items-center justify-between relative"
                }
              >
                <div
                  className={
                    viewMode === "grid"
                      ? "flex flex-col gap-3"
                      : "flex items-center gap-3.5 min-w-0 flex-1"
                  }
                >
                  <div
                    className={`${
                      viewMode === "grid" ? "w-full aspect-video" : "w-14 h-14"
                    } rounded-xl bg-surface-container-highest border border-outline-variant/30 flex items-center justify-center shrink-0 overflow-hidden`}
                  >
                    {pl.coverYoutubeId ? (
                      <img
                        src={`https://img.youtube.com/vi/${pl.coverYoutubeId}/hqdefault.jpg`}
                        alt={pl.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="material-symbols-outlined text-outline text-[28px]">
                        queue_music
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 pr-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {pl.shared_by_user_id && (
                        <span className="px-2 py-0.5 rounded-full bg-secondary-container text-secondary border border-secondary/20 text-[9px] font-black uppercase tracking-wider">
                          Shared
                        </span>
                      )}
                      {pl.hasStemsReady && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-400/20 text-[9px] font-black uppercase tracking-wider">
                          Stems
                        </span>
                      )}
                    </div>
                    <h3 className="font-extrabold text-[15px] text-on-surface truncate mt-0.5">
                      {pl.title}
                    </h3>
                    <p className="text-xs font-semibold text-on-surface-variant truncate mt-0.5">
                      Playlist • {pl.trackCount}{" "}
                      {pl.trackCount === 1 ? "song" : "songs"}
                    </p>
                  </div>
                </div>

                <div
                  className="flex items-center gap-1.5 shrink-0 self-end sm:self-center"
                  onClick={(e) => e.stopPropagation()}
                >
                  {pl.trackCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        router.push(`/library/${pl.id}/play?autoplay=1`)
                      }
                      aria-label={`Play ${pl.title}`}
                      className="w-9 h-9 rounded-full bg-primary-container hover:bg-primary text-on-primary flex items-center justify-center transition-colors cursor-pointer border border-primary/20"
                    >
                      <span
                        className="material-symbols-outlined text-[20px]"
                        style={{ fontVariationSettings: "'FILL' 1" }}
                      >
                        play_arrow
                      </span>
                    </button>
                  )}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() =>
                        setActiveMenuPlaylistId((cur) =>
                          cur === pl.id ? null : pl.id,
                        )
                      }
                      aria-label="Playlist options"
                      className="w-9 h-9 rounded-full hover:bg-surface-container-high text-on-surface-variant flex items-center justify-center cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[20px]">
                        more_vert
                      </span>
                    </button>
                    {activeMenuPlaylistId === pl.id && (
                      <div className="absolute right-0 top-10 z-30 w-40 rounded-xl bg-surface-container-high border border-outline-variant/40 shadow-xl py-1">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveMenuPlaylistId(null);
                            router.push(`/library/${pl.id}`);
                          }}
                          className="w-full text-left px-3.5 py-2 text-xs font-bold text-on-surface hover:bg-surface-bright cursor-pointer"
                        >
                          Edit & Share
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeletePlaylist(pl.id)}
                          className="w-full text-left px-3.5 py-2 text-xs font-bold text-error hover:bg-error/10 cursor-pointer"
                        >
                          Delete Playlist
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* BOOKMARKED SONGS LIST WHEN FILTERED */}
          {activeFilter === "bookmarked" && (
            <section className="space-y-2.5 pt-1">
              <h2 className="text-[11px] font-black uppercase tracking-widest text-on-surface-variant px-1">
                Bookmarked Songs ({filteredBookmarked.length})
              </h2>
              {filteredBookmarked.length === 0 ? (
                <div className="rounded-2xl bg-surface-container-low border border-dashed border-outline-variant/30 p-8 text-center text-xs font-bold text-on-surface-variant">
                  No bookmarked songs yet. Bookmark songs from the Songs catalog
                  to pin them here.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {filteredBookmarked.map((song) => (
                    <div
                      key={song.id}
                      onClick={() => router.push(`/songs/${song.id}`)}
                      className="flex items-center justify-between p-4 rounded-2xl bg-surface-container-low hover:border-primary/50 border border-outline-variant/30 cursor-pointer transition-all shadow-sm"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-extrabold text-on-surface truncate">
                          {song.title}
                        </p>
                        <p className="text-xs font-semibold text-on-surface-variant truncate mt-0.5">
                          {song.artist || "Unknown Artist"} • Key{" "}
                          {song.original_key || "G"}
                        </p>
                      </div>
                      <span className="material-symbols-outlined text-on-surface-variant text-[18px]">
                        chevron_right
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {activeFilter !== "bookmarked" && filteredPlaylists.length === 0 && (
            <div className="rounded-2xl bg-surface-container-low border border-dashed border-outline-variant/30 p-10 text-center space-y-2">
              <span className="material-symbols-outlined text-[32px] text-outline">
                library_music
              </span>
              <h3 className="text-sm font-extrabold text-on-surface">
                No playlists yet
              </h3>
              <p className="text-xs font-semibold text-on-surface-variant max-w-xs mx-auto">
                Tap &ldquo;+ New playlist&rdquo; to build a solo rehearsal
                setlist or share one with your team.
              </p>
            </div>
          )}
        </div>
      </main>

      {/* FLOATING "+ NEW PLAYLIST" PILL BUTTON */}
      <button
        type="button"
        onClick={() => setIsCreateModalOpen(true)}
        className="fixed right-5 bottom-[92px] md:bottom-8 z-40 h-11 px-5 rounded-full bg-primary hover:bg-primary/90 text-on-primary font-black text-xs uppercase tracking-wider flex items-center gap-2 shadow-xl active:scale-95 transition-all cursor-pointer border border-primary/30"
      >
        <span className="material-symbols-outlined text-[20px]">add</span>
        <span>New playlist</span>
      </button>

      {/* CREATE PLAYLIST MODAL */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-[250000] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
          <form
            onSubmit={handleCreatePlaylist}
            className="w-full max-w-md rounded-3xl bg-surface-container border border-outline-variant/30 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-black text-on-surface tracking-tight">
                New playlist
              </h2>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="w-8 h-8 rounded-full bg-surface-container-high text-on-surface-variant flex items-center justify-center text-xs font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-[11px] font-black uppercase tracking-wider text-on-surface-variant block mb-1">
                  Title
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  autoFocus
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g., Sunday Morning Practice"
                  className="w-full bg-surface-container-lowest border border-outline-variant/40 rounded-xl px-3.5 py-2.5 text-sm font-bold text-on-surface focus:outline-none focus:border-primary"
                />
              </div>

              <div>
                <label className="text-[11px] font-black uppercase tracking-wider text-on-surface-variant block mb-1">
                  Description (optional)
                </label>
                <input
                  type="text"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Notes or service theme..."
                  className="w-full bg-surface-container-lowest border border-outline-variant/40 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-on-surface focus:outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="px-4 py-2.5 rounded-xl bg-surface-container-high text-on-surface-variant text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isCreating || !newTitle.trim()}
                className="px-5 py-2.5 rounded-xl bg-primary text-on-primary text-xs font-black uppercase tracking-wider disabled:opacity-50 cursor-pointer"
              >
                {isCreating ? "Creating..." : "Create"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
