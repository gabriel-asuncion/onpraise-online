import { NextResponse } from "next/server";
import { listPublicDriveFolder } from "../../../../lib/server/google-drive-folder";
import { unstable_cache } from "next/cache";

const getCachedDriveFiles = unstable_cache(
  async (folderId: string) => listPublicDriveFolder(folderId),
  ["public-google-drive-stems"],
  { revalidate: 300 },
);

export async function GET() {
  try {
    const folderId = process.env.NEXT_PUBLIC_GOOGLE_DRIVE_STEMS_FOLDER_ID?.trim();
    if (!folderId) {
      return NextResponse.json(
        { error: "The Google Drive stems folder is not configured." },
        { status: 503 },
      );
    }
    return NextResponse.json(
      { files: await getCachedDriveFiles(folderId) },
      { headers: { "Cache-Control": "public, max-age=300, stale-while-revalidate=900" } },
    );
  } catch (error) {
    console.error("Could not read the public Google Drive stems folder.", error);
    return NextResponse.json(
      { error: "The public Google Drive stems folder could not be read." },
      { status: 502 },
    );
  }
}
