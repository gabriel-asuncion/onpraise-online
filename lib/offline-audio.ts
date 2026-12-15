import { captureOfflineGeneration, getSongIndex, isCurrentOfflineGeneration, openOfflineDatabase } from "./offline-db.ts";
import { createZipFromFiles, extractAudioFilesFromZip, isInstrumentalAudioFile, isZipFile } from "./zip-audio.ts";
import { isNativeApp } from "./native-platform.ts";
import { listNativeStemSongIds, readNativeStems, removeNativeStem, saveNativeStem } from "./native-stems.ts";

export type StemRole = "track" | "drums" | "bass" | "keys" | "guitars" | "vocals" | "guide" | "other";

export interface StoredAudioStem {
  key: string;
  ownerId: string;
  songId: string;
  stemId: string;
  label: string;
  role: StemRole;
  fileName: string;
  mimeType: string;
  blob: Blob;
  updatedAt: string;
}

export interface AudioDirectoryHandle extends FileSystemDirectoryHandle {
  queryPermission(options: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission(options: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  values(): ReturnType<FileSystemDirectoryHandle["values"]>;
}

interface SavedDirectory {
  id: "root_stems_folder";
  ownerId: string;
  handle: AudioDirectoryHandle;
  folderName: string;
  updatedAt: string;
}

type AudioGeneration = ReturnType<typeof captureOfflineGeneration>;

async function operation<T>(
  store: string,
  mode: IDBTransactionMode,
  callback: (store: IDBObjectStore) => IDBRequest<T>,
  generation?: AudioGeneration,
): Promise<T | undefined> {
  const db = await openOfflineDatabase();
  if (generation && !isCurrentOfflineGeneration(generation)) {
    db.close();
    return undefined;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = callback(tx.objectStore(store));
    tx.oncomplete = () => { db.close(); resolve(request.result); };
    tx.onabort = tx.onerror = () => { db.close(); reject(tx.error || new Error("Audio storage failed.")); };
  });
}

function assertOwner(ownerId: string): AudioGeneration {
  const generation = captureOfflineGeneration();
  if (!ownerId || ownerId !== generation.ownerId) throw new Error("The audio account is no longer active.");
  return generation;
}

export function isDirectoryHandlePickerSupported(): boolean {
  return typeof window !== "undefined" &&
    typeof (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";
}

const LINKED_FALLBACK_FOLDER_KEY_PREFIX = "onpraise_linked_folder_name:";

export function saveLinkedFallbackFolderName(ownerId: string, folderName: string): void {
  if (typeof window === "undefined" || !ownerId) return;
  try {
    window.localStorage.setItem(`${LINKED_FALLBACK_FOLDER_KEY_PREFIX}${ownerId}`, folderName);
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export function getLinkedFallbackFolderName(ownerId: string): string | null {
  if (typeof window === "undefined" || !ownerId) return null;
  try {
    return window.localStorage.getItem(`${LINKED_FALLBACK_FOLDER_KEY_PREFIX}${ownerId}`);
  } catch {
    return null;
  }
}

export async function pickAndSaveRootAudioFolder(ownerId: string): Promise<SavedDirectory> {
  const generation = assertOwner(ownerId);
  const picker = (
    window as Window & {
      showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<AudioDirectoryHandle>;
    }
  ).showDirectoryPicker;
  if (!picker) throw new Error("Folder linking is not supported in this browser. Add audio files instead.");
  let handle: AudioDirectoryHandle;
  try {
    handle = await picker({ mode: "readwrite" });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    handle = await picker({ mode: "read" });
  }
  const directory: SavedDirectory = { id: "root_stems_folder", ownerId, handle, folderName: handle.name, updatedAt: new Date().toISOString() };
  const saved = await operation("audio_directory_handles", "readwrite", (store) => store.put(directory), generation);
  if (saved === undefined) throw new Error("The account changed while linking the folder.");
  saveLinkedFallbackFolderName(ownerId, handle.name);
  return directory;
}

export async function getSavedAudioFolderHandle(ownerId: string): Promise<SavedDirectory | null> {
  const generation = assertOwner(ownerId);
  const directory = await operation<SavedDirectory | undefined>("audio_directory_handles", "readonly", (store) => store.get("root_stems_folder"));
  if (!isCurrentOfflineGeneration(generation)) throw new Error("The audio account changed while loading the folder.");
  return directory?.ownerId === ownerId ? directory : null;
}

export async function verifyFolderPermission(handle: AudioDirectoryHandle): Promise<boolean> {
  if (await handle.queryPermission({ mode: "read" }) === "granted") return true;
  return await handle.requestPermission({ mode: "read" }) === "granted";
}

export function inferStemRole(name: string): StemRole {
  const words = name.replace(/[^a-z0-9]+/gi, " ");
  if (/\b(drums?|percussion)\b/i.test(words)) return "drums";
  if (/\bbass\b/i.test(words)) return "bass";
  if (/\b(piano|keys?|keyboard|synth)\b/i.test(words)) return "keys";
  if (/\bguitars?\b/i.test(words)) return "guitars";
  if (/\b(vocals?|vox)\b/i.test(words)) return "vocals";
  if (/\b(guide|cues?)\b/i.test(words)) return "guide";
  return "track";
}

export function normalizeAudioName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function matchesNormalizedSongPrefix(rawName: string, normalizedTarget: string): boolean {
  if (!normalizedTarget) return false;
  const normalized = normalizeAudioName(rawName);
  if (!normalized.startsWith(normalizedTarget)) return false;
  let consumed = 0;
  for (let i = 0; i < rawName.length; i++) {
    if (/[a-z0-9]/i.test(rawName[i])) {
      consumed += 1;
      if (consumed === normalizedTarget.length) {
        const nextChar = rawName[i + 1];
        return !nextChar || !/[a-z]/i.test(nextChar);
      }
    }
  }
  return true;
}

function scoreSongEntryMatch(rawName: string, normId: string, normTitle: string, normArtist: string): number {
  const baseName = rawName.replace(/\.[^.]+$/, "").replace(/\s*\(\d+\)\s*$/, "").trim();
  if (!baseName) return 0;

  const normBase = normalizeAudioName(baseName);
  if (normId && (normBase === normId || matchesNormalizedSongPrefix(baseName, normId))) {
    return 100;
  }
  if (!normTitle) return 0;

  const dashParts = baseName
    .split(/\s+[-–—]\s+|_-_| - |- /)
    .map((p) => normalizeAudioName(p))
    .filter(Boolean);

  if (dashParts.length >= 2) {
    const first = dashParts[0];
    const rest = dashParts.slice(1).join("");
    const artistMatchesRest = Boolean(normArtist && (rest.includes(normArtist) || normArtist.includes(rest)));
    const artistMatchesFirst = Boolean(normArtist && (first.includes(normArtist) || normArtist.includes(first)));

    if (first === normTitle) {
      return artistMatchesRest ? 95 : 75;
    }
    if (rest === normTitle) {
      return artistMatchesFirst ? 90 : 70;
    }
  }

  if (normBase === normTitle) return 85;
  if (matchesNormalizedSongPrefix(baseName, normTitle)) {
    return normArtist && normBase.includes(normArtist) ? 88 : 65;
  }
  return 0;
}

export async function findSongAudioFiles(
  handle: AudioDirectoryHandle,
  songId: string,
  title: string,
  artist?: string,
): Promise<File[]> {
  const normId = normalizeAudioName(songId);
  const normTitle = normalizeAudioName(title);
  const normArtist = normalizeAudioName(artist ?? "");
  const scoredMatches: Array<{ score: number; files: File[] }> = [];

  const collectFromEntry = async (entry: FileSystemHandle, score: number) => {
    const bucket: File[] = [];
    const addFile = async (file: File) => {
      try {
        if (isZipFile(file)) {
          bucket.push(...(await extractAudioFilesFromZip(file)));
        } else if (
          !isInstrumentalAudioFile(file.name) &&
          (file.type.startsWith("audio/") || /\.(wav|mp3|m4a|aac|ogg|flac|aiff?|opus)$/i.test(file.name))
        ) {
          bucket.push(file);
        }
      } catch {}
    };

    try {
      if (entry.kind === "file") {
        const file = await (entry as FileSystemFileHandle).getFile();
        await addFile(file);
      } else if (entry.kind === "directory") {
        for await (const child of (entry as AudioDirectoryHandle).values()) {
          try {
            if (child.kind !== "file") continue;
            const file = await (child as FileSystemFileHandle).getFile();
            await addFile(file);
          } catch {}
        }
      }
    } catch {}
    if (bucket.length > 0) {
      scoredMatches.push({ score, files: bucket });
    }
  };
  const safeCollectEntry = async (entry: FileSystemHandle, score: number) => {
    try {
      await collectFromEntry(entry, score);
    } catch {}
  };

  try {
    for await (const entry of handle.values()) {
      try {
        const score = scoreSongEntryMatch(entry.name, normId, normTitle, normArtist);
        if (score > 0) {
          await safeCollectEntry(entry, score);
        } else if (entry.kind === "directory") {
          // Also check one subfolder level (e.g. Downloads/Stems/Song_name - Artist.zip)
          try {
            for await (const nested of (entry as AudioDirectoryHandle).values()) {
              try {
                const nestedScore = scoreSongEntryMatch(nested.name, normId, normTitle, normArtist);
                if (nestedScore > 0) {
                  await safeCollectEntry(nested, nestedScore);
                }
              } catch {}
            }
          } catch {}
        }
      } catch {}
    }
  } catch {}
  if (scoredMatches.length === 0) return [];
  scoredMatches.sort((a, b) => b.score - a.score);
  return scoredMatches[0].files.sort((a, b) => a.name.localeCompare(b.name));
}

export async function findSongAudioFilesFromFileList(files: File[], songId: string, title: string): Promise<File[]> {
  const id = normalizeAudioName(songId);
  const normalizedTitle = normalizeAudioName(title);
  const matched: File[] = [];

  for (const file of files) {
    const relativeSegments = (file.webkitRelativePath || file.name).split(/[\\/]/).filter(Boolean);
    const folderSegments = relativeSegments.length > 2 ? relativeSegments.slice(1, -1) : [];
    const candidateNames = [file.name, ...folderSegments];
    const isMatch = candidateNames.some((candidate) =>
      Boolean(matchesNormalizedSongPrefix(candidate, id) || matchesNormalizedSongPrefix(candidate, normalizedTitle)),
    );
    if (!isMatch) continue;

    if (isZipFile(file)) {
      matched.push(...(await extractAudioFilesFromZip(file)));
    } else if (
      !isInstrumentalAudioFile(file.name) &&
      (file.type.startsWith("audio/") || /\.(wav|mp3|m4a|aac|ogg|flac|aiff?|opus)$/i.test(file.name))
    ) {
      matched.push(file);
    }
  }

  return matched.sort((a, b) => a.name.localeCompare(b.name));
}

interface SongMatchCandidate {
  id: string;
  normId: string;
  normTitle: string;
}

async function buildSongMatchCandidates(
  ownerId: string,
  currentSong?: { id: string; title: string },
): Promise<SongMatchCandidate[]> {
  const indexed = await getSongIndex(ownerId).catch(() => []);
  const byId = new Map<string, SongMatchCandidate>();

  for (const song of indexed) {
    if (!song?.id) continue;
    byId.set(song.id, {
      id: song.id,
      normId: normalizeAudioName(song.id),
      normTitle: normalizeAudioName(song.title ?? ""),
    });
  }

  if (currentSong?.id && !byId.has(currentSong.id)) {
    byId.set(currentSong.id, {
      id: currentSong.id,
      normId: normalizeAudioName(currentSong.id),
      normTitle: normalizeAudioName(currentSong.title ?? ""),
    });
  }

  return Array.from(byId.values()).filter((c) => Boolean(c.normId || c.normTitle));
}

export async function preloadLibraryStemsFromFileList(
  ownerId: string,
  files: File[],
  currentSong?: { id: string; title: string },
  signal?: AbortSignal,
): Promise<{ matchedSongCount: number; currentSongStems: StoredAudioStem[] }> {
  assertOwner(ownerId);
  const candidates = await buildSongMatchCandidates(ownerId, currentSong);
  if (signal?.aborted) return { matchedSongCount: 0, currentSongStems: [] };

  const filesBySongId = new Map<string, File[]>();

  for (const file of files) {
    if (signal?.aborted) return { matchedSongCount: 0, currentSongStems: [] };
    const isArchive = isZipFile(file);
    const isStemAudio =
      !isArchive &&
      !isInstrumentalAudioFile(file.name) &&
      (file.type.startsWith("audio/") || /\.(wav|mp3|m4a|aac|ogg|flac|aiff?|opus)$/i.test(file.name));
    if (!isArchive && !isStemAudio) continue;

    const relativeSegments = (file.webkitRelativePath || file.name).split(/[\\/]/).filter(Boolean);
    const folderSegments = relativeSegments.length > 2 ? relativeSegments.slice(1, -1) : [];
    const candidateNames = [file.name, ...folderSegments].filter(Boolean);

    const matchedSongs = candidates.filter((song) =>
      candidateNames.some(
        (candidate) =>
          Boolean(matchesNormalizedSongPrefix(candidate, song.normId) || matchesNormalizedSongPrefix(candidate, song.normTitle)),
      ),
    );
    if (matchedSongs.length === 0) continue;

    const extracted = isArchive ? await extractAudioFilesFromZip(file) : [file];
    if (extracted.length === 0) continue;

    for (const song of matchedSongs) {
      const bucket = filesBySongId.get(song.id) ?? [];
      bucket.push(...extracted);
      filesBySongId.set(song.id, bucket);
    }
  }

  let matchedSongCount = 0;
  for (const [targetSongId, songFiles] of filesBySongId.entries()) {
    if (signal?.aborted) break;
    const sorted = songFiles.sort((a, b) => a.name.localeCompare(b.name));
    const saved = await syncFolderFilesToSongStems(ownerId, targetSongId, sorted, signal);
    if (saved.length > 0) matchedSongCount += 1;
  }

  const currentSongStems =
    currentSong?.id && !signal?.aborted ? await getSongAudioStems(ownerId, currentSong.id) : [];

  return { matchedSongCount, currentSongStems };
}

export async function preloadLibraryStemsFromDirectoryHandle(
  ownerId: string,
  handle: AudioDirectoryHandle,
  currentSong?: { id: string; title: string },
  signal?: AbortSignal,
): Promise<{ matchedSongCount: number; currentSongStems: StoredAudioStem[] }> {
  assertOwner(ownerId);
  const candidates = await buildSongMatchCandidates(ownerId, currentSong);
  if (signal?.aborted) return { matchedSongCount: 0, currentSongStems: [] };

  const filesBySongId = new Map<string, File[]>();
  const collectFile = async (file: File, targetSongIds: string[]) => {
    if (isZipFile(file)) {
      const extracted = await extractAudioFilesFromZip(file);
      for (const id of targetSongIds) {
        const bucket = filesBySongId.get(id) ?? [];
        bucket.push(...extracted);
        filesBySongId.set(id, bucket);
      }
    } else if (
      !isInstrumentalAudioFile(file.name) &&
      (file.type.startsWith("audio/") || /\.(wav|mp3|m4a|aac|ogg|flac|aiff?|opus)$/i.test(file.name))
    ) {
      for (const id of targetSongIds) {
        const bucket = filesBySongId.get(id) ?? [];
        bucket.push(file);
        filesBySongId.set(id, bucket);
      }
    }
  };

  for await (const entry of handle.values()) {
    if (signal?.aborted) break;
    const matchedSongIds = candidates
      .filter((song) => Boolean(matchesNormalizedSongPrefix(entry.name, song.normId) || matchesNormalizedSongPrefix(entry.name, song.normTitle)))
      .map((song) => song.id);
    if (matchedSongIds.length === 0) continue;

    if (entry.kind === "file") {
      await collectFile(await (entry as FileSystemFileHandle).getFile(), matchedSongIds);
    } else {
      for await (const child of (entry as AudioDirectoryHandle).values()) {
        if (child.kind !== "file") continue;
        await collectFile(await (child as FileSystemFileHandle).getFile(), matchedSongIds);
      }
    }
  }

  let matchedSongCount = 0;
  for (const [targetSongId, songFiles] of filesBySongId.entries()) {
    if (signal?.aborted) break;
    const sorted = songFiles.sort((a, b) => a.name.localeCompare(b.name));
    const saved = await syncFolderFilesToSongStems(ownerId, targetSongId, sorted, signal);
    if (saved.length > 0) matchedSongCount += 1;
  }

  const currentSongStems =
    currentSong?.id && !signal?.aborted ? await getSongAudioStems(ownerId, currentSong.id) : [];

  return { matchedSongCount, currentSongStems };
}

export function formatStemDownloadFileName(fileName: string, songTitle?: string): string {
  const cleanTitle = (songTitle ?? "").trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "").trim();
  if (!cleanTitle) return fileName;
  const normTitle = normalizeAudioName(cleanTitle);
  const normFile = normalizeAudioName(fileName);
  if (normTitle && normFile.startsWith(normTitle)) return fileName;
  return `${cleanTitle} - ${fileName}`;
}

export async function saveFilesToDeviceDownloads(files: File[], songTitle?: string): Promise<void> {
  if (typeof document === "undefined" || files.length === 0) return;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const downloadName = formatStemDownloadFileName(file.name, songTitle);
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = downloadName;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    if (i < files.length - 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 180));
    }
  }
}

export async function saveStemsZipToDeviceDownloads(
  sourceFiles: File[],
  extractedStems: File[],
  songTitle?: string,
  songArtist?: string,
): Promise<void> {
  if (typeof document === "undefined" || extractedStems.length === 0) return;

  const cleanTitle = (songTitle ?? "").trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "").trim();
  const cleanArtist = (songArtist ?? "").trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "").trim();
  const fallbackZipBase = cleanTitle && cleanArtist ? `${cleanTitle} - ${cleanArtist}` : (cleanTitle || "stems");
  const archiveFile =
    sourceFiles.length === 1 && isZipFile(sourceFiles[0])
      ? sourceFiles[0]
      : await createZipFromFiles(extractedStems, `${fallbackZipBase}.zip`);

  const downloadName = formatStemDownloadFileName(archiveFile.name, songTitle);
  const url = URL.createObjectURL(archiveFile);
  const link = document.createElement("a");
  link.href = url;
  link.download = downloadName;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function saveStemsZipToLinkedFolderOrDownloads(
  ownerId: string,
  sourceFiles: File[],
  extractedStems: File[],
  songTitle?: string,
  songArtist?: string,
): Promise<"linked-folder" | "app-data" | "downloads"> {
  if (extractedStems.length === 0) return "downloads";

  const cleanTitle = (songTitle ?? "").trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "").trim();
  const cleanArtist = (songArtist ?? "").trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "").trim();
  const fallbackZipBase = cleanTitle && cleanArtist ? `${cleanTitle} - ${cleanArtist}` : (cleanTitle || "stems");
  const archiveFile =
    sourceFiles.length === 1 && isZipFile(sourceFiles[0])
      ? sourceFiles[0]
      : await createZipFromFiles(extractedStems, `${fallbackZipBase}.zip`);
  const targetName = formatStemDownloadFileName(archiveFile.name, songTitle);
  if (isNativeApp()) {
    return "app-data";
  }

  try {
    const savedFolder = await getSavedAudioFolderHandle(ownerId);
    if (savedFolder?.handle) {
      let perm = await savedFolder.handle.queryPermission({ mode: "readwrite" });
      if (perm !== "granted") {
        perm = await savedFolder.handle.requestPermission({ mode: "readwrite" });
      }
      if (perm === "granted") {
        const fileHandle = await savedFolder.handle.getFileHandle(targetName, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(archiveFile);
        await writable.close();
        return "linked-folder";
      }
    }
  } catch (err) {
    console.warn("Could not write ZIP directly to linked folder; falling back to browser Downloads.", err);
  }

  await saveStemsZipToDeviceDownloads(sourceFiles, extractedStems, songTitle, songArtist);
  return "downloads";
}

export async function syncFolderFilesToSongStems(
  ownerId: string,
  songId: string,
  files: File[],
  signal?: AbortSignal,
): Promise<StoredAudioStem[]> {
  const generation = assertOwner(ownerId);
  const existing = await getSongAudioStems(ownerId, songId);
  if (signal?.aborted) return existing;

  const byRole = new Map<StemRole, StoredAudioStem>();
  for (const stem of existing) {
    if (!byRole.has(stem.role)) byRole.set(stem.role, stem);
  }

  const usedRoles = new Set<StemRole>();
  for (const file of files) {
    if (signal?.aborted) return existing;
    const role = inferStemRole(file.name);
    if (usedRoles.has(role)) continue;
    usedRoles.add(role);

    const current = byRole.get(role);
    if (current && current.fileName === file.name && current.blob.size === file.size) {
      continue;
    }
    const stemId = current?.stemId ?? crypto.randomUUID();
    await saveSongAudioStem(
      {
        key: `${ownerId}:${songId}:${stemId}`,
        ownerId,
        songId,
        stemId,
        label: file.name,
        role,
        fileName: file.name,
        mimeType: file.type,
        blob: file,
        updatedAt: new Date().toISOString(),
      },
      generation,
    );
  }

  return getSongAudioStems(ownerId, songId);
}

export async function resolveSongAudioStems(
  ownerId: string,
  songId: string,
  songTitle: string,
  signal?: AbortSignal,
  songArtist?: string,
  requestPermissionIfNeeded = false,
): Promise<StoredAudioStem[]> {
  try {
    const savedFolder = await getSavedAudioFolderHandle(ownerId);
    if (savedFolder?.handle && !signal?.aborted) {
      let permission = await savedFolder.handle.queryPermission({ mode: "read" });
      if (permission !== "granted" && requestPermissionIfNeeded) {
        permission = await savedFolder.handle.requestPermission({ mode: "read" });
      }
      if (permission === "granted" && !signal?.aborted) {
        const folderFiles = await findSongAudioFiles(savedFolder.handle, songId, songTitle, songArtist);
        if (folderFiles.length > 0 && !signal?.aborted) {
          return await syncFolderFilesToSongStems(ownerId, songId, folderFiles, signal);
        }
      }
    }
  } catch (error) {
    if (!signal?.aborted) {
      console.warn("Could not read linked stems folder; falling back to cached stems.", error);
    }
  }
  return getSongAudioStems(ownerId, songId);
}

export async function getSongAudioStems(ownerId: string, songId: string): Promise<StoredAudioStem[]> {
  if (isNativeApp()) return readNativeStems(ownerId, songId);
  const generation = assertOwner(ownerId);
  const stems = await operation<StoredAudioStem[]>("song_audio_stems", "readonly", (store) =>
    store.index("owner_song").getAll([ownerId, songId]));
  if (!isCurrentOfflineGeneration(generation)) throw new Error("The audio account changed while loading stems.");
  return stems || [];
}

export async function getAllSongIdsWithStems(ownerId: string): Promise<string[]> {
  if (!ownerId) return [];
  if (isNativeApp()) return listNativeStemSongIds(ownerId);
  const generation = assertOwner(ownerId);
  const allStems = await operation<StoredAudioStem[]>("song_audio_stems", "readonly", (store) => store.getAll());
  if (!isCurrentOfflineGeneration(generation)) return [];
  const ids = new Set<string>();
  for (const stem of allStems || []) {
    if (stem.ownerId === ownerId && stem.songId) {
      ids.add(stem.songId);
    }
  }
  return Array.from(ids);
}

export async function saveSongAudioStem(stem: StoredAudioStem, generation = assertOwner(stem.ownerId)): Promise<void> {
  if (stem.ownerId !== generation.ownerId || stem.key !== `${stem.ownerId}:${stem.songId}:${stem.stemId}`) {
    throw new Error("Invalid audio stem owner or key.");
  }
  if (isNativeApp()) {
    await saveNativeStem(stem);
    return;
  }
  const result = await operation("song_audio_stems", "readwrite", (store) => store.put(stem), generation);
  if (result === undefined) throw new Error("The account changed while saving audio.");
}

export async function removeSongAudioStem(ownerId: string, songId: string, stemId: string): Promise<void> {
  const generation = assertOwner(ownerId);
  if (isNativeApp()) {
    await removeNativeStem(`${ownerId}:${songId}:${stemId}`);
    return;
  }
  await operation("song_audio_stems", "readwrite", (store) => store.delete(`${ownerId}:${songId}:${stemId}`), generation);
}
