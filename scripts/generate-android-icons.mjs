#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const rootDir = process.cwd();
const resDir = path.join(rootDir, "android", "app", "src", "main", "res");

const candidates = [
  path.join(rootDir, "android", "app", "src", "main", "assets", "public", "icon-512x512.png"),
  path.join(rootDir, "public", "icon-512x512.png"),
  path.join(rootDir, "out", "icon-512x512.png"),
];

const sourceIcon = candidates.find((candidate) => fs.existsSync(candidate));
if (!sourceIcon) {
  throw new Error("Could not find icon-512x512.png in assets/public, public/, or out/.");
}

const densities = [
  { folder: "mipmap-mdpi", legacySize: 48, adaptiveSize: 108, safeSize: 66 },
  { folder: "mipmap-hdpi", legacySize: 72, adaptiveSize: 162, safeSize: 99 },
  { folder: "mipmap-xhdpi", legacySize: 96, adaptiveSize: 216, safeSize: 132 },
  { folder: "mipmap-xxhdpi", legacySize: 144, adaptiveSize: 324, safeSize: 198 },
  { folder: "mipmap-xxxhdpi", legacySize: 192, adaptiveSize: 432, safeSize: 264 },
];

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "onpraise-icons-"));

try {
  for (const { folder, legacySize, adaptiveSize, safeSize } of densities) {
    const targetDir = path.join(resDir, folder);
    fs.mkdirSync(targetDir, { recursive: true });

    const legacyOut = path.join(targetDir, "ic_launcher.png");
    const roundOut = path.join(targetDir, "ic_launcher_round.png");
    const foregroundOut = path.join(targetDir, "ic_launcher_foreground.png");
    const innerTemp = path.join(tempDir, `${folder}-inner.png`);

    execFileSync("sips", ["-z", String(legacySize), String(legacySize), sourceIcon, "--out", legacyOut], {
      stdio: "ignore",
    });
    fs.copyFileSync(legacyOut, roundOut);

    execFileSync("sips", ["-z", String(safeSize), String(safeSize), sourceIcon, "--out", innerTemp], {
      stdio: "ignore",
    });
    execFileSync(
      "sips",
      [
        "--padToHeightWidth",
        String(adaptiveSize),
        String(adaptiveSize),
        "--padColor",
        "2A1136",
        innerTemp,
        "--out",
        foregroundOut,
      ],
      { stdio: "ignore" },
    );
  }
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}

console.log(`Generated Android launcher and adaptive icons from ${path.relative(rootDir, sourceIcon)}.`);
