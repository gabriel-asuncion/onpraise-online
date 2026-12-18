"use client";

import { useEffect, useMemo, useState } from "react";
import { useEngine } from "../app/context/EngineContext";
import { useOnlineStatus } from "../app/context/NetworkContext";
import {
  captureOfflineGeneration,
  computeSongVersionSignature,
  getOfflineSong,
  isCurrentOfflineGeneration,
  removeOfflineSong,
  saveOfflineSong,
  type OfflineSong,
  type SongVersionComparable,
} from "../lib/offline-db";
import { cacheOfflineRoutes } from "../lib/offline-shell";
import { getSongChordChart, getSongDetails } from "../utils/supabase/actions";
import { createClient } from "../utils/supabase/client";

export default function OfflineSongButton({
  songId,
  latestSong,
  variant = "default",
}: {
  songId: string;
  latestSong?: SongVersionComparable | null;
  variant?: "default" | "footer";
}) {
  const { realUserId } = useEngine();
  const { isOnline, openNoConnectionModal } = useOnlineStatus();
  const [downloadedSong, setDownloadedSong] = useState<OfflineSong | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!realUserId) return;
    let active = true;
    const refresh = () => {
      void getOfflineSong(songId, realUserId)
        .then((song) => {
          if (active) setDownloadedSong(song);
        })
        .catch((failure: unknown) => {
          console.error("Could not check the offline song.", failure);
          if (active) setError("Could not check offline storage.");
        });
    };
    refresh();
    window.addEventListener("onpraise-offline-data", refresh);
    return () => {
      active = false;
      window.removeEventListener("onpraise-offline-data", refresh);
    };
  }, [songId, realUserId]);

  const ready = Boolean(downloadedSong);

  const hasNewVersion = useMemo(() => {
    if (!isOnline || !downloadedSong || !latestSong) return false;
    // Prefer server updated_at comparison when both timestamps exist
    if (latestSong.updated_at && downloadedSong.updated_at) {
      if (latestSong.updated_at !== downloadedSong.updated_at) return true;
    }
    const localSig = downloadedSong.versionSignature || computeSongVersionSignature(downloadedSong);
    const remoteSig = computeSongVersionSignature(latestSong);
    return Boolean(localSig && remoteSig && localSig !== remoteSig);
  }, [isOnline, downloadedSong, latestSong]);

  const downloadOrUpdateSong = async (generation: ReturnType<typeof captureOfflineGeneration>) => {
    const [song, sections] = await Promise.all([
      getSongDetails(songId),
      getSongChordChart(songId),
    ]);
    // Best-effort route shell caching (no-op on native Android where routes are bundled)
    await cacheOfflineRoutes([
      `/songs/${encodeURIComponent(songId)}`,
      `/songs/${encodeURIComponent(songId)}/edit`,
    ]).catch((err) => console.warn("Route shell cache skipped:", err));

    const { data: { session } } = await createClient().auth.getSession().catch(() => ({
      data: { session: null },
    }));
    if (!isCurrentOfflineGeneration(generation)) return;
    if (session?.user?.id && session.user.id !== realUserId) {
      throw new Error("Your account changed while the song was downloading.");
    }

    const recordToSave: OfflineSong = {
      ...song,
      created_by: (song as { created_by?: string | null }).created_by ?? undefined,
      creator_name: (latestSong as { creator_name?: string } | null | undefined)?.creator_name ?? undefined,
      team_id: (song as { team_id?: string | null }).team_id ?? undefined,
      updated_at: (song as { updated_at?: string | null }).updated_at ?? undefined,
      song_sections: sections,
      ownerId: realUserId,
      downloadedAt: new Date().toISOString(),
    };
    recordToSave.versionSignature = computeSongVersionSignature(recordToSave);

    const saved = await saveOfflineSong(recordToSave, generation);
    if (!saved) {
      throw new Error("Could not save song to offline storage.");
    }
    setDownloadedSong(recordToSave);
  };

  const handlePress = async () => {
    if (busy) return;
    if (!realUserId) {
      setError("Your account is still loading. Try again in a moment.");
      return;
    }
    if ((!ready || hasNewVersion) && !isOnline) {
      openNoConnectionModal(hasNewVersion ? "Updating a downloaded song" : "Downloading a song");
      return;
    }

    const generation = captureOfflineGeneration(realUserId);
    setBusy(true);
    setError("");

    try {
      if (ready && !hasNewVersion) {
        await removeOfflineSong(songId, realUserId);
        setDownloadedSong(null);
      } else {
        await downloadOrUpdateSong(generation);
      }
      window.dispatchEvent(new CustomEvent("onpraise-offline-data"));
    } catch (failure) {
      if (!isCurrentOfflineGeneration(generation)) return;
      console.error("Could not update the offline song.", failure);
      const message = failure instanceof Error ? failure.message : "Could not download this song.";
      setError(message);
      if (variant === "footer" && typeof window !== "undefined") {
        window.alert(message);
      }
    } finally {
      setBusy(false);
    }
  };

  if (variant === "footer") {
    const isDisabled = busy || (!ready && !isOnline);
    const label = busy
      ? hasNewVersion
        ? "Updating..."
        : ready
          ? "Removing..."
          : "Saving..."
      : hasNewVersion
        ? "New Version"
        : ready
          ? "Downloaded"
          : "Download";

    const tooltip = error
      ? error
      : hasNewVersion
        ? "A newer version is available online · Tap to update"
        : ready
          ? "Available offline · Tap to remove download"
          : "Download song for offline access";

    const stateClasses = hasNewVersion
      ? "bg-zinc-600/80 text-zinc-100 border-zinc-400/40 hover:bg-zinc-500/90 cursor-pointer"
      : ready
        ? "bg-emerald-600 text-white border-emerald-400/50 hover:bg-emerald-500 cursor-pointer shadow-emerald-950/40"
        : "bg-surface-container-highest text-on-surface border-outline-variant/30 hover:bg-surface-bright cursor-pointer";

    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          void handlePress();
        }}
        aria-disabled={isDisabled}
        aria-label={tooltip}
        title={tooltip}
        className={`h-7 px-2.5 rounded-md text-[10px] font-bold flex items-center justify-center gap-1 border shadow-sm shrink-0 transition-colors active:scale-95 ${stateClasses} ${
          isDisabled ? "opacity-50 cursor-not-allowed" : ""
        }`}
      >
        <span
          className={`material-symbols-outlined ${busy ? "animate-spin" : ""}`}
          style={{ fontSize: "13px" }}
        >
          {busy ? "progress_activity" : hasNewVersion ? "sync" : ready ? "check_circle" : "download"}
        </span>
        <span>{label}</span>
      </button>
    );
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={() => void handlePress()}
        aria-disabled={busy || (!ready && !isOnline)}
        className={`rounded-lg border px-3 py-2 text-xs font-bold transition-colors ${
          hasNewVersion
            ? "bg-zinc-600/80 text-zinc-100 border-zinc-400/40 hover:bg-zinc-500/90"
            : ready
              ? "bg-emerald-600 text-white border-emerald-400/50 hover:bg-emerald-500"
              : "border-outline-variant/30 hover:bg-white/10"
        } ${busy || (!ready && !isOnline) ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
      >
        {busy
          ? hasNewVersion
            ? "Updating..."
            : "Preparing..."
          : hasNewVersion
            ? "New Version"
            : ready
              ? "Downloaded"
              : "Make Available Offline"}
      </button>
      {error && <span role="alert" className="text-xs text-red-400">{error}</span>}
    </div>
  );
}
