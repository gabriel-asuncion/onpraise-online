"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Network } from "@capacitor/network";
import { CapacitorUpdater } from "@capgo/capacitor-updater";
import { isNativeApp } from "../lib/native-platform";
import { isNativePlaybackActive, NATIVE_PLAYBACK_EVENT } from "../lib/native-playback";

interface UpdateManifest {
  version: string;
  minNativeVersion: string;
  bundleUrl: string;
  apkUrl: string;
  changelog: string[];
}

interface ReadyUpdate {
  manifest: UpdateManifest;
  bundleId: string;
}

function isManifest(value: unknown): value is UpdateManifest {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.version === "string" &&
    typeof record.minNativeVersion === "string" &&
    typeof record.bundleUrl === "string" &&
    typeof record.apkUrl === "string" &&
    Array.isArray(record.changelog) &&
    record.changelog.every((item) => typeof item === "string");
}

function versionParts(value: string): number[] {
  return value.replace(/^v/, "").split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
}

function compareVersions(left: string, right: string): number {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

export function OtaUpdatePrompt() {
  const pathname = usePathname();
  const [readyUpdate, setReadyUpdate] = useState<ReadyUpdate | null>(null);
  const [apkUpdate, setApkUpdate] = useState<UpdateManifest | null>(null);
  const [visible, setVisible] = useState(false);
  const manifestUrl = process.env.NEXT_PUBLIC_OTA_MANIFEST_URL?.trim();

  useEffect(() => {
    if (!isNativeApp() || !manifestUrl) return;
    let active = true;

    void (async () => {
      const network = await Network.getStatus();
      if (!network.connected) return;
      try {
        const response = await fetch(manifestUrl, { cache: "no-store" });
        if (!response.ok) throw new Error(`OTA manifest returned ${response.status}.`);
        const manifest: unknown = await response.json();
        if (!isManifest(manifest)) throw new Error("OTA manifest is invalid.");

        const current = await CapacitorUpdater.current();
        if (compareVersions(current.native, manifest.minNativeVersion) < 0) {
          if (active) setApkUpdate(manifest);
          return;
        }
        if (compareVersions(manifest.version, current.bundle.version) <= 0) return;

        const bundle = await CapacitorUpdater.download({
          url: manifest.bundleUrl,
          version: manifest.version,
        });
        if (active) setReadyUpdate({ manifest, bundleId: bundle.id });
      } catch (error) {
        console.error("Could not check for an app update.", error);
      }
    })();

    return () => { active = false; };
  }, [manifestUrl]);

  const updateVisibility = useCallback(() => {
    const isSafeDashboard = pathname === "/dashboard";
    setVisible(Boolean(readyUpdate || apkUpdate) && (isSafeDashboard || !isNativePlaybackActive()));
  }, [apkUpdate, pathname, readyUpdate]);

  useEffect(() => {
    updateVisibility();
    window.addEventListener(NATIVE_PLAYBACK_EVENT, updateVisibility);
    return () => window.removeEventListener(NATIVE_PLAYBACK_EVENT, updateVisibility);
  }, [updateVisibility]);

  const dismiss = () => setVisible(false);
  const apply = async () => {
    if (!readyUpdate) return;
    await CapacitorUpdater.set({ id: readyUpdate.bundleId });
  };

  if (!visible) return null;

  if (apkUpdate) {
    return (
      <div className="fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-[1000000] mx-auto max-w-md rounded-2xl border border-white/10 bg-zinc-900 p-5 text-white shadow-2xl">
        <p className="text-xs font-bold uppercase tracking-widest text-amber-300">New APK required</p>
        <h2 className="mt-1 text-lg font-black">Worship Matrix v{apkUpdate.version}</h2>
        <p className="mt-2 text-sm text-zinc-400">This web update needs a newer Android app. Download the compatible APK to continue receiving updates.</p>
        <div className="mt-4 flex gap-2">
          <a href={apkUpdate.apkUrl} target="_blank" rel="noreferrer" className="flex-1 rounded-xl bg-white px-4 py-3 text-center text-sm font-bold text-zinc-950">Download APK</a>
          <button type="button" onClick={dismiss} className="rounded-xl bg-zinc-800 px-4 py-3 text-sm font-bold">Later</button>
        </div>
      </div>
    );
  }

  if (!readyUpdate) return null;
  return (
    <div className="fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-[1000000] mx-auto max-w-md rounded-2xl border border-white/10 bg-zinc-900 p-5 text-white shadow-2xl" role="dialog" aria-modal="false" aria-labelledby="ota-update-title">
      <p className="text-xs font-bold uppercase tracking-widest text-emerald-300">Update ready</p>
      <h2 id="ota-update-title" className="mt-1 text-lg font-black">Worship Matrix v{readyUpdate.manifest.version}</h2>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-zinc-300">
        {readyUpdate.manifest.changelog.map((item) => <li key={item}>{item}</li>)}
      </ul>
      <div className="mt-5 flex gap-2">
        <button type="button" onClick={() => void apply()} className="flex-1 rounded-xl bg-white px-4 py-3 text-sm font-bold text-zinc-950">Restart &amp; Apply</button>
        <button type="button" onClick={dismiss} className="rounded-xl bg-zinc-800 px-4 py-3 text-sm font-bold">Later</button>
      </div>
    </div>
  );
}
