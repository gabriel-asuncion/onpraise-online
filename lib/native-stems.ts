import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { isNativeApp } from "./native-platform.ts";
import type { StemRole } from "./offline-audio.ts";

interface NativeStemMetadata {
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

export async function saveNativeStem(stem: Omit<NativeStemMetadata, "path"> & { blob: Blob }): Promise<void> {
  const records = await readIndex();
  const path = `onpraise-stems/${encodeURIComponent(stem.ownerId)}/${encodeURIComponent(stem.songId)}/${encodeURIComponent(stem.stemId)}.audio`;
  await Filesystem.writeFile({
    path,
    data: await blobToBase64(stem.blob),
    directory: Directory.Data,
    recursive: true,
  });
  const { blob: _blob, ...metadata } = stem;
  await writeIndex([...records.filter((item) => item.key !== stem.key), { ...metadata, path }]);
}

export async function readNativeStems(ownerId: string, songId: string) {
  const records = (await readIndex()).filter((item) => item.ownerId === ownerId && item.songId === songId);
  const stems = [];
  for (const record of records) {
    const { data } = await Filesystem.readFile({ path: record.path, directory: Directory.Data });
    const { path: _path, ...metadata } = record;
    stems.push({ ...metadata, blob: base64ToBlob(String(data), record.mimeType) });
  }
  return stems;
}

export async function listNativeStemSongIds(ownerId: string): Promise<string[]> {
  return [...new Set((await readIndex())
    .filter((item) => item.ownerId === ownerId)
    .map((item) => item.songId))];
}

export async function removeNativeStem(key: string): Promise<void> {
  const records = await readIndex();
  const record = records.find((item) => item.key === key);
  if (record) await Filesystem.deleteFile({ path: record.path, directory: Directory.Data });
  await writeIndex(records.filter((item) => item.key !== key));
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
