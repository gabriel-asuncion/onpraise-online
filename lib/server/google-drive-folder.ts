interface PublicDriveFile {
  id: string;
  name: string;
  mimeType: string;
}

function decodeDriveString(value: string): string {
  return value
    .replace(/\\x27/g, "'")
    .replace(/\\+u003c/gi, "<")
    .replace(/\\+u003e/gi, ">")
    .replace(/\\+u0026/gi, "&")
    .replace(/\\+u0022/gi, '"')
    .replace(/\\+u0027/gi, "'")
    .replace(/\\+\//g, "/");
}

function parseDriveFolder(html: string): PublicDriveFile[] {
  const entries = new Map<string, PublicDriveFile>();
  const pattern =
    /\\x5b\\x22([A-Za-z0-9_-]{20,})\\x22,\\x5b[^]*?\\x5d,\\x22([^]*?)\\x22,\\x22([^]*?)\\x22/g;
  for (const match of html.matchAll(pattern)) {
    const [, id, encodedName, encodedType] = match;
    entries.set(id, {
      id,
      name: decodeDriveString(encodedName),
      mimeType: decodeDriveString(encodedType),
    });
  }
  return [...entries.values()];
}

async function readPublicDriveFolder(folderId: string): Promise<PublicDriveFile[]> {
  const response = await fetch(
    `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}?usp=sharing`,
    {
      headers: { "User-Agent": "OnPraise-Worship-Matrix/1.0" },
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    },
  );
  if (!response.ok) {
    throw new Error(`Google Drive folder could not be read (HTTP ${response.status}).`);
  }
  return parseDriveFolder(await response.text());
}

export async function listPublicDriveFolder(
  rootFolderId: string,
): Promise<PublicDriveFile[]> {
  const files: PublicDriveFile[] = [];
  const pending = [rootFolderId];
  const visited = new Set<string>();

  while (pending.length > 0 && visited.size < 25) {
    const folderId = pending.shift()!;
    if (visited.has(folderId)) continue;
    visited.add(folderId);
    const entries = await readPublicDriveFolder(folderId);
    for (const entry of entries) {
      if (entry.mimeType === "application/vnd.google-apps.folder") {
        pending.push(entry.id);
      } else {
        files.push(entry);
      }
    }
  }

  return files;
}
