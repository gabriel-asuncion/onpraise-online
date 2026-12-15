// Tracks which ZIP an extracted audio File came from, and where a downloaded ZIP
// already lives on native storage, so it can be kept as a single archive.
const zipOrigins = new WeakMap<File, File>();
const nativeTempPaths = new WeakMap<File, string>();

export function markExtractedFrom(file: File, zip: File): void {
  zipOrigins.set(file, zip);
}

export function getZipOrigin(file: Blob): File | null {
  return file instanceof File ? zipOrigins.get(file) ?? null : null;
}

export function setNativeTempPath(zip: File, path: string): void {
  nativeTempPaths.set(zip, path);
}

export function takeNativeTempPath(zip: File): string | null {
  const path = nativeTempPaths.get(zip) ?? null;
  nativeTempPaths.delete(zip);
  return path;
}
