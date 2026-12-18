#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const rootDir = process.cwd();
const distDir = path.join(rootDir, "dist-ota");
const archiveDir = path.join(rootDir, "ota-archive");
const manifestPath = path.join(distDir, "manifest.json");
const packScriptPath = path.join(rootDir, "scripts", "ota-pack.mjs");
const MAX_REMOTE_ZIPS = 3;

function loadEnvFiles() {
  const initialEnvKeys = new Set(Object.keys(process.env));
  for (const fileName of [".env", ".env.local"]) {
    const filePath = path.join(rootDir, fileName);
    if (!fs.existsSync(filePath)) continue;
    const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIndex = line.indexOf("=");
      if (eqIndex <= 0) continue;
      const key = line.slice(0, eqIndex).trim();
      if (initialEnvKeys.has(key)) continue;
      let value = line.slice(eqIndex + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  }
}

loadEnvFiles();

function readArg(flag) {
  const index = process.argv.indexOf(flag);
  if (index === -1 || index + 1 >= process.argv.length) return null;
  return process.argv[index + 1];
}

const hasFlag = (flag) => process.argv.includes(flag);

const packValueFlags = new Set(["--version", "--min-native", "--title", "--notes", "--base-url"]);
const packBoolFlags = new Set(["--force"]);

const rawArgs = process.argv.slice(2);
const forwardedPackArgs = [];
let hasPackArgs = false;

for (let i = 0; i < rawArgs.length; i += 1) {
  const arg = rawArgs[i];
  if (packValueFlags.has(arg) && i + 1 < rawArgs.length) {
    forwardedPackArgs.push(arg, rawArgs[i + 1]);
    hasPackArgs = true;
    i += 1;
  } else if (packBoolFlags.has(arg)) {
    forwardedPackArgs.push(arg);
    hasPackArgs = true;
  }
}

const skipPack = hasFlag("--skip-pack");
const forcePack = hasFlag("--pack");
const includeApk = hasFlag("--apk");
const bucketName = readArg("--bucket") || "ota";

const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const serviceRoleKey = (
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  ""
).trim();

if (!supabaseUrl) {
  throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL in .env or .env.local.");
}

if (!serviceRoleKey) {
  throw new Error(
    "Missing SUPABASE_SERVICE_ROLE_KEY. Add SUPABASE_SERVICE_ROLE_KEY=<your-service-role-key> to .env.local (from Supabase Dashboard -> Project Settings -> API).",
  );
}

if (!skipPack && (forcePack || hasPackArgs || !fs.existsSync(manifestPath))) {
  execFileSync(process.execPath, [packScriptPath, ...forwardedPackArgs], {
    stdio: "inherit",
    cwd: rootDir,
  });
}

if (!fs.existsSync(manifestPath)) {
  throw new Error("dist-ota/manifest.json not found. Run with --version <x.y.z> or run npm run ota:pack first.");
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const zipFileName = path.basename(new URL(manifest.bundleUrl).pathname);
const zipPath = path.join(distDir, zipFileName);

if (!fs.existsSync(zipPath)) {
  throw new Error(`Bundle archive not found at ${zipPath}.`);
}

const zipBuffer = fs.readFileSync(zipPath);
const actualChecksum = crypto.createHash("sha256").update(zipBuffer).digest("hex");
if (manifest.checksum && manifest.checksum !== actualChecksum) {
  throw new Error(`Checksum mismatch for ${zipFileName}. Re-run npm run ota:pack before publishing.`);
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function uploadObject(remoteName, body, contentType, cacheControl) {
  const { error } = await supabase.storage.from(bucketName).upload(remoteName, body, {
    contentType,
    cacheControl,
    upsert: true,
  });
  if (error) {
    throw new Error(`Failed to upload ${remoteName} to bucket '${bucketName}': ${error.message}`);
  }
}

console.log(`\nPublishing v${manifest.version} to Supabase Storage bucket '${bucketName}'...`);

console.log(`  1/2 Uploading ${zipFileName} (${(zipBuffer.length / (1024 * 1024)).toFixed(2)} MB)...`);
await uploadObject(zipFileName, zipBuffer, "application/zip", "31536000");

if (includeApk) {
  const apkLocalPath = path.join(rootDir, "android", "app", "build", "outputs", "apk", "release", "app-release.apk");
  if (!fs.existsSync(apkLocalPath)) {
    throw new Error(`--apk was passed, but ${apkLocalPath} does not exist. Run npm run android:release first.`);
  }
  const apkRemoteName = path.basename(new URL(manifest.apkUrl).pathname);
  const apkBuffer = fs.readFileSync(apkLocalPath);
  console.log(`  Uploading ${apkRemoteName} (${(apkBuffer.length / (1024 * 1024)).toFixed(2)} MB)...`);
  await uploadObject(apkRemoteName, apkBuffer, "application/vnd.android.package-archive", "3600");
}

fs.mkdirSync(archiveDir, { recursive: true });
const archiveZipPath = path.join(archiveDir, zipFileName);
fs.copyFileSync(zipPath, archiveZipPath);
console.log(`  Archived local copy to ota-archive/${zipFileName}`);

console.log("  2/2 Overwriting manifest.json (upsert: true, cacheControl: 0)...");
const manifestBuffer = fs.readFileSync(manifestPath);
await uploadObject("manifest.json", manifestBuffer, "application/json", "0");

function parseVersionTuple(fileName) {
  const match = fileName.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return [0, 0, 0];
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareVersionsDesc(a, b) {
  const va = parseVersionTuple(a);
  const vb = parseVersionTuple(b);
  for (let i = 0; i < 3; i += 1) {
    if (va[i] !== vb[i]) return vb[i] - va[i];
  }
  return b.localeCompare(a);
}

console.log(`  Pruning remote '${bucketName}' bucket to latest ${MAX_REMOTE_ZIPS} zips...`);
const { data: remoteObjects, error: listError } = await supabase.storage
  .from(bucketName)
  .list("", { limit: 200, sortBy: { column: "name", order: "desc" } });

if (listError) {
  console.warn(`  Warning: could not list '${bucketName}' for retention cleanup: ${listError.message}`);
} else {
  const remoteZips = (remoteObjects || [])
    .map((obj) => obj?.name)
    .filter((name) => typeof name === "string" && /^onpraise-ota-.*\.zip$/i.test(name))
    .sort(compareVersionsDesc);

  const keepSet = new Set([zipFileName, ...remoteZips.slice(0, MAX_REMOTE_ZIPS)]);
  const staleZips = remoteZips.filter((name) => !keepSet.has(name));

  if (staleZips.length > 0) {
    const { error: removeError } = await supabase.storage.from(bucketName).remove(staleZips);
    if (removeError) {
      console.warn(`  Warning: could not delete stale zips (${staleZips.join(", ")}): ${removeError.message}`);
    } else {
      console.log(`  Removed old remote zips: ${staleZips.join(", ")}`);
    }
  } else {
    console.log("  No stale remote zips to remove.");
  }
}

const liveManifestUrl = `${supabaseUrl}/storage/v1/object/public/${bucketName}/manifest.json`;
const verifyRes = await fetch(`${liveManifestUrl}?t=${Date.now()}`, { cache: "no-store" });
if (!verifyRes.ok) {
  throw new Error(`Uploaded files, but live manifest verification returned HTTP ${verifyRes.status}.`);
}
const liveManifest = await verifyRes.json();
if (liveManifest.version !== manifest.version || liveManifest.checksum !== manifest.checksum) {
  throw new Error("Live manifest content did not match uploaded manifest.json.");
}

console.log(`\nPublished and verified v${liveManifest.version} at:`);
console.log(`  ${liveManifestUrl}`);
