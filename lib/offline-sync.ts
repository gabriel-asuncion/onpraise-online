import { createClient } from "../utils/supabase/client";
import {
  getPendingMutations,
  removePendingMutation,
  updatePendingMutation,
  type PendingMutation,
} from "./offline-db";
import {
  getSongAudioStems,
  removeSongAudioStem,
  saveSongAudioStem,
} from "./offline-audio";

export const OUTBOX_CHANGE_EVENT = "onpraise-outbox-change";
export const OUTBOX_SYNCED_EVENT = "onpraise-outbox-synced";

let isFlushing = false;

export function emitOutboxChange() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OUTBOX_CHANGE_EVENT));
  }
}

export function isLikelyNetworkError(err: unknown): boolean {
  if (!err) return false;
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  if (err instanceof DOMException && err.name === "AbortError") return true;
  if (err instanceof TypeError) return true;
  const msg = (
    typeof err === "string"
      ? err
      : typeof err === "object" && "message" in err
        ? String((err as { message?: unknown }).message ?? "")
        : ""
  ).toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("load failed") ||
    msg.includes("timed out") ||
    msg.includes("timeout") ||
    msg.includes("aborted") ||
    msg.includes("offline")
  );
}

async function migrateStagedStems(ownerId: string, draftSongId: string, finalSongId: string) {
  if (!ownerId || !draftSongId || draftSongId === finalSongId) return;
  try {
    const stagedStems = await getSongAudioStems(ownerId, draftSongId);
    for (const stem of stagedStems) {
      await saveSongAudioStem({
        ...stem,
        key: `${ownerId}:${finalSongId}:${stem.stemId}`,
        songId: finalSongId,
      });
      await removeSongAudioStem(ownerId, draftSongId, stem.stemId);
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("onpraise-offline-data"));
    }
  } catch (err) {
    console.warn("Could not migrate staged stems during outbox sync:", err);
  }
}

export async function flushPendingMutations(ownerId?: string | null): Promise<{
  syncedCount: number;
  remainingCount: number;
}> {
  if (typeof window === "undefined" || isFlushing) {
    const remaining = await getPendingMutations(ownerId).catch(() => []);
    return { syncedCount: 0, remainingCount: remaining.length };
  }

  isFlushing = true;
  emitOutboxChange();
  let syncedCount = 0;

  try {
    const queue = await getPendingMutations(ownerId);
    if (queue.length === 0) return { syncedCount: 0, remainingCount: 0 };

    const supabase = createClient();

    for (const item of queue) {
      try {
        if (item.type === "save_song_with_sections") {
          const { p_song_id, p_song_data, p_sections, isNewSong, draftStemSongId } = item.payload;
          const { data: savedSongId, error } = await supabase.rpc("save_song_with_sections", {
            p_song_id,
            p_song_data,
            p_sections,
          });
          if (error) throw error;
          if (typeof savedSongId !== "string") {
            throw new Error("The song save operation did not return an ID.");
          }

          if (isNewSong && draftStemSongId) {
            await migrateStagedStems(item.ownerId, draftStemSongId, savedSongId);
          }

          await removePendingMutation(item.id);
          syncedCount += 1;
          window.dispatchEvent(
            new CustomEvent(OUTBOX_SYNCED_EVENT, {
              detail: { entityId: item.entityId, savedSongId, type: item.type },
            }),
          );
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await updatePendingMutation({
          ...item,
          attempts: item.attempts + 1,
          updatedAt: Date.now(),
          lastError: message,
        });
        // Stop draining on network/timeout failure so we don't spam a dead hotspot
        if (isLikelyNetworkError(err)) break;
      }
    }

    const remaining = await getPendingMutations(ownerId).catch(() => []);
    return { syncedCount, remainingCount: remaining.length };
  } finally {
    isFlushing = false;
    emitOutboxChange();
  }
}

export function getIsOutboxFlushing(): boolean {
  return isFlushing;
}
