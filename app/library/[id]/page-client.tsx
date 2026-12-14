"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "../../../utils/supabase/client";
import { useEngine } from "../../context/EngineContext";
import PageSkeleton from "../../../components/PageSkeleton";
import { useRouteId } from "../../../lib/use-route-id";
import { toAppPath } from "../../../lib/app-url";

interface PlaylistRecord {
  id: string;
  owner_id: string;
  title: string;
  description: string | null;
  shared_by_user_id: string | null;
}

interface PlaylistTrackRow {
  id: string;
  playlist_id: string;
  song_id: string;
  sequence_order: number;
  custom_key: string | null;
  songs: {
    id: string;
    title: string;
    artist: string;
    original_key: string;
    tempo: number;
    youtube_url?: string | null;
  } | null;
}

interface TeammateOption {
  id: string;
  full_name: string;
  email: string;
  avatar_url?: string | null;
}

function extractYouTubeID(url?: string | null): string | null {
  if (!url) return null;
  const match = url.match(
    /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/,
  );
  return match && match[2].length === 11 ? match[2] : null;
}

export default function PlaylistDetailPage() {
  const playlistId = useRouteId();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const { realUserId, simulatedUserId, userTeamId, primaryTeamId, secondaryTeamIds } =
    useEngine();
  const activeUserId = realUserId || simulatedUserId;

  const [loading, setLoading] = useState(true);
  const [playlist, setPlaylist] = useState<PlaylistRecord | null>(null);
  const [sharedByName, setSharedByName] = useState<string | null>(null);
  const [tracks, setTracks] = useState<PlaylistTrackRow[]>([]);

  const [isAddSongsModalOpen, setIsAddSongsModalOpen] = useState(false);
  const [catalogSongs, setCatalogSongs] = useState<any[]>([]);
  const [songSearchQuery, setSongSearchQuery] = useState("");
  const [isAddingSongId, setIsAddingSongId] = useState<string | null>(null);
  const [openTrackMenuId, setOpenTrackMenuId] = useState<string | null>(null);

  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [teammates, setTeammates] = useState<TeammateOption[]>([]);
  const [teammateSearch, setTeammateSearch] = useState("");
  const [sharingToUserId, setSharingToUserId] = useState<string | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  const loadPlaylistData = useCallback(async () => {
    if (!playlistId || !activeUserId) return;
    try {
      const { data: pl, error: plError } = await supabase
        .from("user_playlists")
        .select("id, owner_id, title, description, shared_by_user_id")
        .eq("id", playlistId)
        .maybeSingle();

      if (plError || !pl) {
        setPlaylist(null);
        setLoading(false);
        return;
      }

      setPlaylist(pl);

      if (pl.shared_by_user_id) {
        const { data: sender } = await supabase
          .from("profiles")
          .select("full_name")
          .eq("id", pl.shared_by_user_id)
          .maybeSingle();
        setSharedByName(sender?.full_name || "Teammate");
      } else {
        setSharedByName(null);
      }

      const { data: rows, error: rowsError } = await supabase
        .from("user_playlist_songs")
        .select(
          "id, playlist_id, song_id, sequence_order, custom_key, songs(id, title, artist, original_key, tempo, youtube_url)",
        )
        .eq("playlist_id", playlistId)
        .order("sequence_order", { ascending: true });

      if (!rowsError && rows) {
        const normalized: PlaylistTrackRow[] = rows.map((r: any) => ({
          ...r,
          songs: Array.isArray(r.songs) ? r.songs[0] : r.songs,
        }));
        setTracks(normalized);
      }
    } catch (err) {
      console.error("Failed to load playlist:", err);
    } finally {
      setLoading(false);
    }
  }, [activeUserId, playlistId, supabase]);

  useEffect(() => {
    void loadPlaylistData();
  }, [loadPlaylistData]);

  const existingSongIds = useMemo(
    () => new Set(tracks.map((t) => t.song_id)),
    [tracks],
  );

  const openAddSongsModal = async () => {
    setSongSearchQuery("");
    setIsAddSongsModalOpen(true);
    if (catalogSongs.length > 0) return;
    const { data } = await supabase
      .from("songs")
      .select("id, title, artist, original_key, tempo, visibility_scope")
      .order("title", { ascending: true });
    setCatalogSongs(data || []);
  };

  const handleAddSong = async (song: any) => {
    if (!playlist || isAddingSongId) return;
    setIsAddingSongId(song.id);
    try {
      const nextOrder = tracks.length + 1;
      const { error } = await supabase.from("user_playlist_songs").insert({
        playlist_id: playlist.id,
        song_id: song.id,
        sequence_order: nextOrder,
        custom_key: null,
      });
      if (error) throw error;
      await supabase
        .from("user_playlists")
        .update({ updated_at: new Date().toISOString() })
        .eq("id", playlist.id);
      await loadPlaylistData();
    } catch (err: any) {
      alert(err?.message || "Could not add song.");
    } finally {
      setIsAddingSongId(null);
    }
  };

  const handleRemoveTrack = async (rowId: string) => {
    const remaining = tracks.filter((t) => t.id !== rowId);
    setTracks(remaining);
    await supabase.from("user_playlist_songs").delete().eq("id", rowId);
    for (let i = 0; i < remaining.length; i++) {
      if (remaining[i].sequence_order !== i + 1) {
        await supabase
          .from("user_playlist_songs")
          .update({ sequence_order: i + 1 })
          .eq("id", remaining[i].id);
      }
    }
  };

  const handleMoveTrack = async (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= tracks.length) return;
    const reordered = [...tracks];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);
    const updated = reordered.map((item, idx) => ({
      ...item,
      sequence_order: idx + 1,
    }));
    setTracks(updated);

    await Promise.all(
      updated.map((item) =>
        supabase
          .from("user_playlist_songs")
          .update({ sequence_order: item.sequence_order })
          .eq("id", item.id),
      ),
    );
  };

  const openShareModal = async () => {
    setShareFeedback(null);
    setTeammateSearch("");
    setIsShareModalOpen(true);

    const workspaceIds = Array.from(
      new Set(
        [userTeamId, primaryTeamId, ...(secondaryTeamIds || [])].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    );
    if (workspaceIds.length === 0) return;

    const { data: profilesData } = await supabase
      .from("profiles")
      .select("id, full_name, email, avatar_url, team_id, secondary_team_ids")
      .neq("id", activeUserId)
      .order("full_name", { ascending: true });

    const teamSet = new Set(workspaceIds);
    const matched = (profilesData || []).filter((p: any) => {
      if (p.team_id && teamSet.has(p.team_id)) return true;
      return Array.isArray(p.secondary_team_ids)
        ? p.secondary_team_ids.some((id: string) => teamSet.has(id))
        : false;
    });

    setTeammates(matched);
  };

  const handleShareWithTeammate = async (recipient: TeammateOption) => {
    if (!playlist || sharingToUserId) return;
    setSharingToUserId(recipient.id);
    setShareFeedback(null);
    try {
      const targetTeamId = userTeamId || primaryTeamId || null;
      const { error } = await supabase.rpc("share_playlist_with_teammate", {
        p_playlist_id: playlist.id,
        p_recipient_id: recipient.id,
        p_team_id: targetTeamId,
      });
      if (error) throw error;
      setShareFeedback(`Shared with ${recipient.full_name}!`);
    } catch (err: any) {
      alert(err?.message || "Could not share playlist.");
    } finally {
      setSharingToUserId(null);
    }
  };

  if (loading) {
    return <PageSkeleton message="LOADING PLAYLIST..." variant="dashboard" />;
  }

  if (!playlist) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-sm font-bold text-on-surface">
          Playlist not found or access denied.
        </p>
        <button
          type="button"
          onClick={() => router.push("/library")}
          className="rounded-xl bg-primary px-5 py-3 text-xs font-black uppercase text-on-primary cursor-pointer"
        >
          Back to Library
        </button>
      </div>
    );
  }

  const heroYoutubeId =
    tracks.map((t) => extractYouTubeID(t.songs?.youtube_url)).find(Boolean) ||
    null;

  const filteredCatalog = catalogSongs.filter(
    (s) =>
      !existingSongIds.has(s.id) &&
      (s.title?.toLowerCase().includes(songSearchQuery.toLowerCase()) ||
        s.artist?.toLowerCase().includes(songSearchQuery.toLowerCase())),
  );

  const filteredTeammates = teammates.filter(
    (t) =>
      t.full_name?.toLowerCase().includes(teammateSearch.toLowerCase()) ||
      t.email?.toLowerCase().includes(teammateSearch.toLowerCase()),
  );

  return (
    <div className="bg-surface text-on-surface flex flex-col h-full w-full overflow-hidden select-none">
      {/* TOP BAR */}
      <header className="shrink-0 w-full z-40 bg-surface/85 backdrop-blur-xl border-b border-outline-variant/20 pt-safe">
        <div className="h-14 px-4 md:px-8 max-w-4xl mx-auto flex items-center justify-between">
          <button
            type="button"
            onClick={() => router.push("/library")}
            className="w-10 h-10 rounded-full hover:bg-surface-container-high flex items-center justify-center text-on-surface cursor-pointer"
            aria-label="Back to Library"
          >
            <span className="material-symbols-outlined text-[24px]">
              arrow_back
            </span>
          </button>

          <span className="text-xs font-black uppercase tracking-widest text-on-surface-variant">
            Playlist
          </span>

          <div className="w-10" />
        </div>
      </header>

      <main className="flex-1 overflow-y-auto custom-scrollbar">
        <div className="max-w-4xl mx-auto px-4 md:px-8 pt-6 pb-36 space-y-6">
          {/* YOUTUBE MUSIC–STYLE HERO HEADER */}
          <div className="flex flex-col items-center text-center space-y-4">
            <div className="w-48 h-48 sm:w-56 sm:h-56 rounded-2xl bg-surface-container-highest border border-outline-variant/30 shadow-2xl overflow-hidden flex items-center justify-center">
              {heroYoutubeId ? (
                <img
                  src={`https://img.youtube.com/vi/${heroYoutubeId}/hqdefault.jpg`}
                  alt={playlist.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="material-symbols-outlined text-[72px] text-outline">
                  queue_music
                </span>
              )}
            </div>

            <div className="space-y-1 max-w-lg">
              <h1 className="text-2xl sm:text-3xl font-black text-on-surface tracking-tight">
                {playlist.title}
              </h1>
              <p className="text-xs font-bold text-on-surface-variant">
                Playlist • {tracks.length}{" "}
                {tracks.length === 1 ? "song" : "songs"}
                {sharedByName ? ` • Shared by ${sharedByName}` : ""}
              </p>
              {playlist.description && (
                <p className="text-xs text-on-surface-variant pt-1">
                  {playlist.description}
                </p>
              )}
            </div>

            {/* ACTION BUTTONS ROW (Share, Play) */}
            <div className="flex items-center justify-center gap-4 pt-1">
              <button
                type="button"
                onClick={() => void openShareModal()}
                title="Share Playlist"
                className="w-12 h-12 rounded-full bg-surface-container-high hover:bg-surface-bright border border-outline-variant/30 flex items-center justify-center text-on-surface active:scale-95 transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined text-[22px]">
                  share
                </span>
              </button>

              <button
                type="button"
                disabled={tracks.length === 0}
                onClick={() =>
                  router.push(toAppPath(`/library/${playlist.id}/play?autoplay=1`))
                }
                aria-label="Play playlist"
                title="Autoplay Playlist"
                className="w-16 h-16 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 disabled:opacity-40 flex items-center justify-center shadow-[0_8px_24px_rgba(255,255,255,0.2)] active:scale-95 transition-all cursor-pointer"
              >
                <span
                  className="material-symbols-outlined text-[34px] ml-0.5"
                  style={{ fontVariationSettings: "'FILL' 1" }}
                >
                  play_arrow
                </span>
              </button>

              <button
                type="button"
                disabled={tracks.length === 0}
                onClick={() =>
                  router.push(
                    toAppPath(`/library/${playlist.id}/play?autoplay=1&shuffle=1`),
                  )
                }
                aria-label="Random play"
                title="Random Play (Infinite Shuffle)"
                className="w-12 h-12 rounded-full bg-surface-container-high hover:bg-surface-bright disabled:opacity-40 border border-outline-variant/30 flex items-center justify-center text-on-surface active:scale-95 transition-all cursor-pointer"
              >
                <span className="material-symbols-outlined text-[22px]">
                  shuffle
                </span>
              </button>
            </div>
          </div>

          {/* NUMBERED TRACK LIST */}
          <div className="space-y-1.5 pt-2">
            {tracks.length === 0 ? (
              <div className="rounded-2xl bg-surface-container-low border border-dashed border-outline-variant/30 p-10 text-center space-y-3">
                <p className="text-sm font-bold text-on-surface-variant">
                  This playlist has no songs yet.
                </p>
                <button
                  type="button"
                  onClick={() => void openAddSongsModal()}
                  className="px-4 py-2.5 rounded-xl bg-primary text-on-primary text-xs font-black uppercase tracking-wider cursor-pointer"
                >
                  + Add Songs
                </button>
              </div>
            ) : (
              tracks.map((row, idx) => {
                const song = row.songs;
                if (!song) return null;
                const effectiveKey = song.original_key || "C";

                return (
                  <div
                    key={row.id}
                    onClick={() =>
                      router.push(toAppPath(`/library/${playlist.id}/play?track=${idx}`))
                    }
                    className="flex items-center justify-between gap-3 p-3 rounded-xl hover:bg-surface-container transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <span className="w-6 text-center font-mono text-xs font-bold text-on-surface-variant shrink-0">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <h3 className="text-[14px] font-extrabold text-on-surface truncate group-hover:text-primary transition-colors">
                          {song.title}
                        </h3>
                        <p className="text-xs font-semibold text-on-surface-variant truncate">
                          {song.artist || "Unknown Artist"} • Key{" "}
                          {effectiveKey} • {song.tempo || 75} BPM
                        </p>
                      </div>
                    </div>

                    <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => setOpenTrackMenuId(openTrackMenuId === row.id ? null : row.id)}
                        className="w-8 h-8 rounded-lg hover:bg-surface-container-high text-on-surface-variant flex items-center justify-center cursor-pointer"
                        title="Song options"
                        aria-label={`Options for ${song.title}`}
                      >
                        <span className="material-symbols-outlined text-[20px]">more_vert</span>
                      </button>
                      {openTrackMenuId === row.id && (
                        <div className="absolute right-0 top-10 z-30 w-44 rounded-xl border border-outline-variant/30 bg-surface-container-high p-1.5 shadow-2xl">
                          <button type="button" disabled={idx === 0} onClick={() => {
                            setOpenTrackMenuId(null);
                            void handleMoveTrack(idx, -1);
                          }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-bold text-on-surface hover:bg-surface-bright disabled:opacity-30">
                            <span className="material-symbols-outlined text-[17px]">arrow_upward</span>Move up
                          </button>
                          <button type="button" disabled={idx === tracks.length - 1} onClick={() => {
                            setOpenTrackMenuId(null);
                            void handleMoveTrack(idx, 1);
                          }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-bold text-on-surface hover:bg-surface-bright disabled:opacity-30">
                            <span className="material-symbols-outlined text-[17px]">arrow_downward</span>Move down
                          </button>
                          <button type="button" onClick={() => {
                            setOpenTrackMenuId(null);
                            void handleRemoveTrack(row.id);
                          }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-bold text-error hover:bg-error/10">
                            <span className="material-symbols-outlined text-[17px]">delete</span>Remove song
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            {tracks.length > 0 && (
              <button
                type="button"
                onClick={() => void openAddSongsModal()}
                className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-outline-variant/40 px-4 py-3 text-xs font-black uppercase tracking-wider text-primary hover:bg-primary/5"
              >
                <span className="material-symbols-outlined text-[18px]">add</span>
                Add song
              </button>
            )}
          </div>
        </div>
      </main>

      {/* ADD SONGS MODAL */}
      {isAddSongsModalOpen && (
        <div className="fixed inset-0 z-[250000] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-lg max-h-[85vh] rounded-t-3xl sm:rounded-3xl bg-surface-container border border-outline-variant/30 flex flex-col overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-outline-variant/20 flex items-center justify-between">
              <h2 className="text-base font-black text-on-surface">
                Add songs to playlist
              </h2>
              <button
                type="button"
                onClick={() => setIsAddSongsModalOpen(false)}
                className="w-8 h-8 rounded-full bg-surface-container-high text-on-surface-variant text-xs font-bold flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-4 border-b border-outline-variant/10">
              <input
                type="search"
                autoFocus
                value={songSearchQuery}
                onChange={(e) => setSongSearchQuery(e.target.value)}
                placeholder="Search workspace & global songs..."
                className="w-full bg-surface-container-lowest border border-outline-variant/40 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-on-surface focus:outline-none focus:border-primary"
              />
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-outline-variant/10">
              {filteredCatalog.length === 0 ? (
                <p className="p-8 text-center text-xs font-semibold text-on-surface-variant">
                  No matching songs left to add.
                </p>
              ) : (
                filteredCatalog.map((song) => (
                  <div
                    key={song.id}
                    className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface-container-high"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-on-surface truncate">
                        {song.title}
                      </p>
                      <p className="text-xs text-on-surface-variant truncate">
                        {song.artist || "Unknown Artist"} •{" "}
                        {song.original_key || "G"} • {song.tempo || 75} BPM
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isAddingSongId === song.id}
                      onClick={() => void handleAddSong(song)}
                      className="px-3.5 py-1.5 rounded-xl bg-primary text-on-primary text-xs font-black shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {isAddingSongId === song.id ? "Adding..." : "Add"}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* SHARE WITH TEAMMATE MODAL */}
      {isShareModalOpen && (
        <div className="fixed inset-0 z-[250000] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-md max-h-[80vh] rounded-t-3xl sm:rounded-3xl bg-surface-container border border-outline-variant/30 flex flex-col overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-outline-variant/20 flex items-center justify-between">
              <h2 className="text-base font-black text-on-surface">
                Share with teammate
              </h2>
              <button
                type="button"
                onClick={() => setIsShareModalOpen(false)}
                className="w-8 h-8 rounded-full bg-surface-container-high text-on-surface-variant text-xs font-bold flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-4 space-y-3 border-b border-outline-variant/10">
              {shareFeedback && (
                <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/30 px-3 py-2 text-xs font-bold text-emerald-300">
                  {shareFeedback}
                </div>
              )}
              <input
                type="search"
                autoFocus
                value={teammateSearch}
                onChange={(e) => setTeammateSearch(e.target.value)}
                placeholder="Search teammates..."
                className="w-full bg-surface-container-lowest border border-outline-variant/40 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-on-surface focus:outline-none focus:border-primary"
              />
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-outline-variant/10">
              {filteredTeammates.length === 0 ? (
                <p className="p-6 text-center text-xs font-semibold text-on-surface-variant">
                  No teammates found in your active workspace.
                </p>
              ) : (
                filteredTeammates.map((member) => (
                  <div
                    key={member.id}
                    className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface-container-high"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-on-surface truncate">
                        {member.full_name}
                      </p>
                      <p className="text-xs text-on-surface-variant truncate">
                        {member.email}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={sharingToUserId === member.id}
                      onClick={() => void handleShareWithTeammate(member)}
                      className="px-3.5 py-1.5 rounded-xl bg-primary text-on-primary text-xs font-black shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {sharingToUserId === member.id ? "Sending..." : "Share"}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}