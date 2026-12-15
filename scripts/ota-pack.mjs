#!/usr/bin/env node
import { execSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const pkgPath = path.join(rootDir, "package.json");
const gradlePath = path.join(rootDir, "android", "app", "build.gradle");
const outDir = path.join(rootDir, "out");
const distDir = path.join(rootDir, "dist-ota");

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

const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
const gradleText = fs.existsSync(gradlePath) ? fs.readFileSync(gradlePath, "utf8") : "";
const nativeMatch = gradleText.match(/versionName\s+["']([^"']+)["']/);

const version = readArg("--version") || pkg.version || "1.0.0";
const minNativeVersion = readArg("--min-native") || nativeMatch?.[1] || "1.0";
const title = readArg("--title") || `Worship Matrix v${version}`;
const forceUpdate = hasFlag("--force");
const notesArg = readArg("--notes");
const changelog = notesArg
  ? notesArg.split("|").map((item) => item.trim()).filter(Boolean)
  : ["Performance and stability improvements"];

const derivedFromManifest = process.env.NEXT_PUBLIC_OTA_MANIFEST_URL
  ? process.env.NEXT_PUBLIC_OTA_MANIFEST_URL.replace(/\/manifest\.json(?:\?.*)?$/i, "")
  : "";
const derivedFromSupabase = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? `${process.env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/+$/, "")}/storage/v1/object/public/ota`
  : "";

const baseUrl = (
  readArg("--base-url") ||
  process.env.NEXT_PUBLIC_OTA_BASE_URL ||
  derivedFromManifest ||
  derivedFromSupabase
).replace(/\/+$/, "");

if (!baseUrl || baseUrl.includes("<your-project>")) {
  throw new Error(
    "Could not resolve OTA bucket URL. Set NEXT_PUBLIC_OTA_BASE_URL or NEXT_PUBLIC_SUPABASE_URL in .env.",
  );
}

const zipName = `onpraise-ota-${version}.zip`;
const zipPath = path.join(distDir, zipName);
const manifestPath = path.join(distDir, "manifest.json");

console.log(`Building Capacitor static export for v${version}...`);
execSync("CAPACITOR_BUILD=1 npx next build", { stdio: "inherit", cwd: rootDir });

if (!fs.existsSync(path.join(outDir, "index.html"))) {
  throw new Error("out/index.html was not generated. Verify CAPACITOR_BUILD=1 static export.");
}

fs.mkdirSync(distDir, { recursive: true });
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

console.log(`Packing ${zipName} (with index.html at zip root)...`);
if (process.platform === "win32") {
  execSync(
    `powershell -NoProfile -Command "Compress-Archive -Path '${outDir}\\*' -DestinationPath '${zipPath}' -Force"`,
    { stdio: "inherit" },
  );
} else {
  execSync(`zip -r "${zipPath}" .`, { stdio: "inherit", cwd: outDir });
}

const checksum = crypto.createHash("sha256").update(fs.readFileSync(zipPath)).digest("hex");

const manifest = {
  version,
  minNativeVersion,
  title,
  forceUpdate,
  releaseDate: new Date().toISOString().slice(0, 10),
  bundleUrl: `${baseUrl}/${zipName}`,
  apkUrl: `${baseUrl}/worship-matrix-v${minNativeVersion}.apk`,
  checksum,
  changelog,
};

fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

console.log("\nOTA artifacts ready in dist-ota/:");
console.log(`  - ${zipPath}`);
console.log(`  - ${manifestPath}`);
console.log("\nUpload both files to your Supabase Storage 'ota' bucket (upload manifest.json with Cache-Control: no-cache).");
