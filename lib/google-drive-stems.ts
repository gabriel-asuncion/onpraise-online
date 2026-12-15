import { normalizeAudioName } from "./offline-audio";
import { isAudioFileName, isInstrumentalAudioFile } from "./zip-audio";
import { apiFetch } from "./api-url";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { isNativeApp } from "./native-platform";
import { setNativeTempPath } from "./stem-origin";

export interface DriveStemFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
}

const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3/files";

function getDriveConfig(): { apiKey: string; folderId: string } {
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_DRIVE_API_KEY?.trim() ?? "";
  const folderId = process.env.NEXT_PUBLIC_GOOGLE_DRIVE_STEMS_FOLDER_ID?.trim() ?? "";
  if (!apiKey || !folderId) {
    throw new Error(
      "Google Drive is not configured. Set NEXT_PUBLIC_GOOGLE_DRIVE_API_KEY and NEXT_PUBLIC_GOOGLE_DRIVE_STEMS_FOLDER_ID."
    );
  }
  return { apiKey, folderId };
}

export function isGoogleDriveConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_GOOGLE_DRIVE_API_KEY?.trim() &&
    process.env.NEXT_PUBLIC_GOOGLE_DRIVE_STEMS_FOLDER_ID?.trim()
  );
}

function isSupportedStemAsset(file: DriveStemFile): boolean {
  if (file.mimeType === "application/vnd.google-apps.folder") return false;
  if (/\.zip$/i.test(file.name) || file.mimeType === "application/zip" || file.mimeType === "application/x-zip-compressed") {
    return true;
  }
  return isAudioFileName(file.name) && !isInstrumentalAudioFile(file.name);
}

async function parseDriveError(response: Response, fallback: string): Promise<string> {
  try {
    const payload = (await response.json()) as {
      error?: {
        message?: string;
        code?: number;
        details?: Array<{ reason?: string }>;
      };
    };
    const details = payload.error?.details ?? [];
    if (
      payload.error?.code === 403 &&
      details.some((detail) => detail.reason === "ACCESS_DENIED")
    ) {
      return "Google Drive denied the configured API key. Enable the Google Drive API for the key's Google Cloud project, allow Drive API in the key's API restrictions, and share the stems folder with 'Anyone with the link'.";
    }
    if (payload?.error?.message) return payload.error.message;
  } catch {
    // Ignore non-JSON error bodies
  }
  return `${fallback} (HTTP ${response.status})`;
}

async function fetchDriveFolderChildren(
  folderId: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<DriveStemFile[]> {
  const escapedFolderId = folderId.replace(/'/g, "\\'");
  const query = `'${escapedFolderId}' in parents and trashed = false`;
  const items: DriveStemFile[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      q: query,
      fields: "nextPageToken,files(id,name,mimeType,size,modifiedTime)",
      orderBy: "name",
      pageSize: "200",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
      key: apiKey,
    });
    if (pageToken) params.set("pageToken", pageToken);

    const response = await fetch(`${DRIVE_API_BASE}?${params.toString()}`, { signal });
    if (!response.ok) {
      throw new Error(await parseDriveError(response, "Could not list files from Google Drive"));
    }

    const data = (await response.json()) as { files?: DriveStemFile[]; nextPageToken?: string };
    items.push(...(data.files ?? []));
    pageToken = data.nextPageToken;
  } while (pageToken);

  return items;
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function readNativeFileInChunks(path: string): Promise<Blob> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  await new Promise<void>((resolve, reject) => {
    void Filesystem.readFileInChunks(
      {
        path,
        directory: Directory.Data,
        chunkSize: 256 * 1024,
      },
      (result, error) => {
        if (error) {
          reject(error);
          return;
        }
        if (result === null || result.data === "") {
          resolve();
          return;
        }
        chunks.push(base64ToBytes(String(result.data)));
      },
    ).catch(reject);
  });
  return new Blob(chunks);
}

export async function listPublicDriveStems(signal?: AbortSignal): Promise<DriveStemFile[]> {
  const { apiKey, folderId } = getDriveConfig();
  try {
    const fallbackResponse = await apiFetch("/api/google-drive/stems", { signal });
    if (fallbackResponse.ok) {
      const payload = await fallbackResponse.json() as { files?: DriveStemFile[] };
      if (Array.isArray(payload.files)) {
        return payload.files.filter(isSupportedStemAsset).sort((a, b) => a.name.localeCompare(b.name));
      }
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    console.warn("Public Drive folder fallback could not be loaded; trying the Drive API.", error);
  }

  const rootEntries = await fetchDriveFolderChildren(folderId, apiKey, signal);
  const collected: DriveStemFile[] = [];
  const subfolders: DriveStemFile[] = [];

  for (const entry of rootEntries) {
    if (entry.mimeType === "application/vnd.google-apps.folder") {
      subfolders.push(entry);
    } else if (isSupportedStemAsset(entry)) {
      collected.push(entry);
    }
  }

  if (subfolders.length > 0) {
    const nestedResults = await Promise.all(
      subfolders.map(async (folder) => {
        const children = await fetchDriveFolderChildren(folder.id, apiKey, signal);
        return children
          .filter(isSupportedStemAsset)
          .map((child) => ({
            ...child,
            name: `${folder.name} - ${child.name}`,
          }));
      }),
    );
    for (const group of nestedResults) {
      collected.push(...group);
    }
  }

  return collected.sort((a, b) => a.name.localeCompare(b.name));
}

export function findMatchingDriveStemFiles(files: DriveStemFile[], songTitle?: string): DriveStemFile[] {
  const normalizedTitle = normalizeAudioName(songTitle ?? "");
  if (!normalizedTitle) return [];

  const exactMatches: DriveStemFile[] = [];
  const prefixMatches: DriveStemFile[] = [];
  const partialMatches: DriveStemFile[] = [];

  for (const file of files) {
    const baseName = file.name.replace(/\.[^.]+$/, "");
    const normalizedFile = normalizeAudioName(baseName);
    if (!normalizedFile) continue;

    if (normalizedFile === normalizedTitle) {
      exactMatches.push(file);
    } else if (normalizedFile.startsWith(normalizedTitle)) {
      prefixMatches.push(file);
    } else if (normalizedTitle.length >= 4 && normalizedFile.includes(normalizedTitle)) {
      partialMatches.push(file);
    }
  }

  const best = exactMatches.length ? exactMatches : prefixMatches.length ? prefixMatches : partialMatches;
  // Prefer .zip archive first if both a .zip and loose audio files match
  return [...best].sort((a, b) => Number(/\.zip$/i.test(b.name)) - Number(/\.zip$/i.test(a.name)));
}

export interface DriveDownloadProgress {
  loadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
}

export async function downloadPublicDriveStemFile(
  file: DriveStemFile,
  signal?: AbortSignal,
  onProgress?: (progress: DriveDownloadProgress) => void,
): Promise<File> {
  const params = new URLSearchParams({
    id: file.id,
    export: "download",
    confirm: "t",
  });
  const downloadUrl = `https://drive.usercontent.google.com/download?${params.toString()}`;

  if (isNativeApp()) {
    const temporaryPath = `onpraise-downloads/${encodeURIComponent(file.id)}.download`;
    let progressListener: Awaited<ReturnType<typeof Filesystem.addListener>> | null = null;
    let keepTemporary = false;
    try {
      await Filesystem.mkdir({
        path: "onpraise-downloads",
        directory: Directory.Data,
        recursive: true,
      }).catch(() => undefined);
      if (onProgress) {
        progressListener = await Filesystem.addListener("progress", (progress) => {
          if (progress.url !== downloadUrl) return;
          onProgress({
            loadedBytes: progress.bytes,
            totalBytes: progress.contentLength > 0 ? progress.contentLength : null,
            percent: progress.contentLength > 0
              ? Math.min(100, Math.round((progress.bytes / progress.contentLength) * 100))
              : null,
          });
        });
      }
      await Filesystem.downloadFile({
        url: downloadUrl,
        path: temporaryPath,
        directory: Directory.Data,
        recursive: true,
        progress: Boolean(onProgress),
      });
      const blob = await readNativeFileInChunks(temporaryPath);
      const signature = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
      if (signature.length < 4 || signature[0] !== 0x50 || signature[1] !== 0x4b) {
        throw new Error(`Google Drive did not return a valid ZIP archive for "${file.name}".`);
      }
      onProgress?.({ loadedBytes: blob.size, totalBytes: blob.size, percent: 100 });
      const zip = new File([blob], file.name, { type: file.mimeType || "application/zip" });
      setNativeTempPath(zip, temporaryPath);
      keepTemporary = true;
      return zip;
    } finally {
      await progressListener?.remove();
      if (!keepTemporary) {
        await Filesystem.deleteFile({
          path: temporaryPath,
          directory: Directory.Data,
        }).catch(() => undefined);
      }
    }
  }

  const response = await fetch(downloadUrl, { signal });
  if (!response.ok) {
    throw new Error(await parseDriveError(response, `Could not download "${file.name}" from Google Drive`));
  }

  const headerLength = Number(response.headers.get("Content-Length"));
  const fallbackSize = Number(file.size);
  const totalBytes =
    Number.isFinite(headerLength) && headerLength > 0
      ? headerLength
      : Number.isFinite(fallbackSize) && fallbackSize > 0
        ? fallbackSize
        : null;

  let blob: Blob;
  if (response.body && onProgress) {
    const reader = response.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let loadedBytes = 0;
    onProgress({ loadedBytes: 0, totalBytes, percent: totalBytes ? 0 : null });

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value as Uint8Array<ArrayBuffer>);
        loadedBytes += value.byteLength;
        const percent = totalBytes ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100)) : null;
        onProgress({ loadedBytes, totalBytes, percent });
      }
    }
    blob = new Blob(chunks);
  } else {
    blob = await response.blob();
    onProgress?.({ loadedBytes: blob.size, totalBytes: blob.size, percent: 100 });
  }

  const mimeType =
    /\.zip$/i.test(file.name)
      ? "application/zip"
      : file.mimeType && file.mimeType !== "application/octet-stream"
        ? file.mimeType
        : blob.type || "application/octet-stream";

  return new File([blob], file.name, { type: mimeType });
}

export function formatDriveFileSize(sizeBytes?: string): string | null {
  const bytes = Number(sizeBytes);
  if (!Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}