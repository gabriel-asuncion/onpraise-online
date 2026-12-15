import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { isNativeApp } from "./native-platform.ts";
import type { StemRole } from "./offline-audio.ts";
import { getZipOrigin, takeNativeTempPath } from "./stem-origin.ts";
import { extractAudioFilesFromZip } from "./zip-audio.ts";

export interface NativeStemMetadata {
  key: string;
  ownerId: string;
  songId: string;
  stemId: string;
  label: string;
  role: StemRole;
  fileName: string;
  mimeType: string;
  updatedAt: string;
  path: string;
  /** Set when the stem lives inside a kept ZIP archive instead of its own file. */
  archiveName?: string;
  archiveSize?: number;
  entryName?: string;
}

export interface NativeStemArchive {
  songId: string;
  path: string;
  name: string;
  size: number;
  entries: NativeStemMetadata[];
}

const INDEX_PATH = "onpraise-stems/index.json";

async function readIndex(): Promise<NativeStemMetadata[]> {
  if (!isNativeApp()) return [];
  try {
    const { data } = await Filesystem.readFile({
      path: INDEX_PATH,
      directory: Directory.Data,
      encoding: Encoding.UTF8,
    });
    const parsed: unknown = JSON.parse(String(data));
    return Array.isArray(parsed) ? parsed as NativeStemMetadata[] : [];
  } catch (error) {
    if (error instanceof Error && /not exist|not found/i.test(error.message)) return [];
    throw error;
  }
}

async function writeIndex(records: NativeStemMetadata[]): Promise<void> {
  await Filesystem.writeFile({
    path: INDEX_PATH,
    data: JSON.stringify(records),
    directory: Directory.Data,
    encoding: Encoding.UTF8,
    recursive: true,
  });
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function base64ToBlob(value: string, type: string): Blob {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type });
}

const archiveWrites = new Map<string, Promise<void>>();

async function writeBlobInChunks(path: string, blob: Blob): Promise<void> {
  const chunkSize = 3 * 256 * 1024;
  for (let offset = 0; offset < blob.size; offset += chunkSize) {
    const data = await blobToBase64(blob.slice(offset, offset + chunkSize));
    if (offset === 0) {
      await Filesystem.writeFile({ path, data, directory: Directory.Data, recursive: true });
    } else {
      await Filesystem.appendFile({ path, data, directory: Directory.Data });
    }
  }
  if (blob.size === 0) await Filesystem.writeFile({ path, data: "", directory: Directory.Data, recursive: true });
}

async function readBlobInChunks(path: string, type: string): Promise<Blob> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  await new Promise<void>((resolve, reject) => {
    void Filesystem.readFileInChunks(
      { path, directory: Directory.Data, chunkSize: 256 * 1024 },
      (result, error) => {
        if (error) return reject(error);
        if (result === null || result.data === "") return resolve();
        const binary = atob(String(result.data));
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
        chunks.push(bytes);
      },
    ).catch(reject);
  });
  return new Blob(chunks, { type });
}

async function storeArchive(zip: File, archivePath: string): Promise<void> {
  const pending = archiveWrites.get(archivePath);
  if (pending) return pending;
  const write = (async () => {
    const tempPath = takeNativeTempPath(zip);
    if (tempPath) {
      await Filesystem.mkdir({ path: archivePath.slice(0, archivePath.lastIndexOf("/")), directory: Directory.Data, recursive: true })
        .catch(() => undefined);
      await Filesystem.deleteFile({ path: archivePath, directory: Directory.Data }).catch(() => undefined);
      await Filesystem.rename({ from: tempPath, to: archivePath, directory: Directory.Data, toDirectory: Directory.Data });
    } else {
      await writeBlobInChunks(archivePath, zip);
    }
  })().finally(() => {
    // Keep the entry for the rest of this batch so every stem reuses the same write.
    setTimeout(() => archiveWrites.delete(archivePath), 30_000);
  });
  archiveWrites.set(archivePath, write);
  return write;
}

export async function saveNativeStem(stem: Omit<NativeStemMetadata, "path"> & { blob: Blob }): Promise<void> {
  const { blob, ...metadata } = stem;
  const zip = getZipOrigin(blob);
  const base = `onpraise-stems/${encodeURIComponent(stem.ownerId)}/${encodeURIComponent(stem.songId)}`;
  let record: NativeStemMetadata;
  if (zip) {
    const archivePath = `${base}/archives/${encodeURIComponent(zip.name)}`;
    await storeArchive(zip, archivePath);
    record = { ...metadata, path: archivePath, archiveName: zip.name, archiveSize: zip.size, entryName: (blob as File).name };
  } else {
    const path = `${base}/${encodeURIComponent(stem.stemId)}.audio`;
    await Filesystem.writeFile({ path, data: await blobToBase64(blob), directory: Directory.Data, recursive: true });
    record = { ...metadata, path };
  }
  const records = await readIndex();
  await writeIndex([
    ...records.filter((item) =>
      item.key !== stem.key &&
      !(record.entryName && item.path === record.path && item.entryName === record.entryName)),
    record,
  ]);
}

export async function readNativeStems(ownerId: string, songId: string) {
  const records = (await readIndex()).filter((item) => item.ownerId === ownerId && item.songId === songId);
  const archives = new Map<string, File[]>();
  const stems = [];
  for (const record of records) {
    const { path: _path, archiveName: _a, archiveSize: _s, entryName: _e, ...metadata } = record;
    if (record.archiveName) {
      if (!archives.has(record.path)) {
        const zip = await readBlobInChunks(record.path, "application/zip");
        archives.set(record.path, await extractAudioFilesFromZip(new File([zip], record.archiveName, { type: "application/zip" })));
      }
      const entry = archives.get(record.path)?.find((file) => file.name === record.entryName);
      if (entry) stems.push({ ...metadata, blob: entry });
      continue;
    }
    const { data } = await Filesystem.readFile({ path: record.path, directory: Directory.Data });
    stems.push({ ...metadata, blob: base64ToBlob(String(data), record.mimeType) });
  }
  return stems;
}

export async function listNativeStemSongIds(ownerId: string): Promise<string[]> {
  return [...new Set((await readIndex())
    .filter((item) => item.ownerId === ownerId)
    .map((item) => item.songId))];
}

export async function listNativeStems(ownerId: string): Promise<NativeStemMetadata[]> {
  return (await readIndex())
    .filter((item) => item.ownerId === ownerId)
    .sort((a, b) =>
      a.songId.localeCompare(b.songId) ||
      a.fileName.localeCompare(b.fileName),
    );
}

export async function listNativeStemArchives(ownerId: string): Promise<{ archives: NativeStemArchive[]; loose: NativeStemMetadata[] }> {
  const records = await listNativeStems(ownerId);
  const byPath = new Map<string, NativeStemArchive>();
  const loose: NativeStemMetadata[] = [];
  for (const record of records) {
    if (!record.archiveName) {
      loose.push(record);
      continue;
    }
    const archive = byPath.get(record.path) ?? {
      songId: record.songId, path: record.path, name: record.archiveName, size: record.archiveSize ?? 0, entries: [],
    };
    archive.entries.push(record);
    byPath.set(record.path, archive);
  }
  return { archives: [...byPath.values()].sort((a, b) => a.name.localeCompare(b.name)), loose };
}

export async function removeNativeStem(key: string): Promise<void> {
  const records = await readIndex();
  const record = records.find((item) => item.key === key);
  const remaining = records.filter((item) => item.key !== key);
  if (record && !(record.archiveName && remaining.some((item) => item.path === record.path))) {
    await Filesystem.deleteFile({ path: record.path, directory: Directory.Data }).catch(() => undefined);
  }
  await writeIndex(remaining);
}

export async function removeNativeArchive(path: string): Promise<void> {
  await Filesystem.deleteFile({ path, directory: Directory.Data }).catch(() => undefined);
  await writeIndex((await readIndex()).filter((item) => item.path !== path));
}

/** Removes abandoned partial downloads, leaving fresh in-flight ones alone. */
export async function cleanupStaleNativeDownloads(maxAgeMs = 24 * 60 * 60 * 1000): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { files } = await Filesystem.readdir({ path: "onpraise-downloads", directory: Directory.Data });
    for (const file of files) {
      if (Date.now() - Number(file.mtime ?? 0) > maxAgeMs) {
        await Filesystem.deleteFile({ path: `onpraise-downloads/${file.name}`, directory: Directory.Data }).catch(() => undefined);
      }
    }
  } catch {
    // The folder does not exist until the first download.
  }
}

export async function clearNativeStems(): Promise<void> {
  if (!isNativeApp()) return;
  await Filesystem.rmdir({
    path: "onpraise-stems",
    directory: Directory.Data,
    recursive: true,
  }).catch((error) => {
    if (!/not exist|not found/i.test(String(error))) throw error;
  });
}
