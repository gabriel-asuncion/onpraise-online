"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Network } from "@capacitor/network";
import { CapacitorUpdater } from "@capgo/capacitor-updater";
import { isNativeApp } from "../../lib/native-platform";
import { isNativePlaybackActive, NATIVE_PLAYBACK_EVENT } from "../../lib/native-playback";

export interface PatchReleaseNote {
  version: string;
  title?: string;
  releaseDate?: string;
  changelog: string[];
}

export interface UpdateManifest {
  version: string;
  minNativeVersion: string;
  bundleUrl: string;
  apkUrl: string;
  checksum?: string;
  changelog: string[];
  releases?: PatchReleaseNote[];
  title?: string;
  releaseDate?: string;
  forceUpdate?: boolean;
}

export interface ReadyUpdate {
  manifest: UpdateManifest;
  bundleId: string;
}

export type OtaCheckStatus =
  | "idle"
  | "checking"
  | "downloading"
  | "ready"
  | "apk_required"
  | "up_to_date"
  | "error";

interface CheckOptions {
  manual?: boolean;
  force?: boolean;
}

interface OtaUpdateContextValue {
  isNative: boolean;
  isConfigured: boolean;
  webVersion: string;
  nativeVersion: string;
  status: OtaCheckStatus;
  errorMessage: string | null;
  manifest: UpdateManifest | null;
  patchHistory: PatchReleaseNote[];
  readyUpdate: ReadyUpdate | null;
  apkUpdate: UpdateManifest | null;
  lastCheckedAt: string | null;
  isPromptVisible: boolean;
  dismissPrompt: () => void;
  checkForUpdates: (options?: CheckOptions) => Promise<void>;
  applyUpdate: () => Promise<void>;
}

const FALLBACK_APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION?.trim() || "0.1.0";

const OtaUpdateContext = createContext<OtaUpdateContextValue | null>(null);

function isManifest(value: unknown): value is UpdateManifest {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.version === "string" &&
    typeof record.minNativeVersion === "string" &&
    typeof record.bundleUrl === "string" &&
    typeof record.apkUrl === "string" &&
    (record.checksum === undefined || typeof record.checksum === "string") &&
    Array.isArray(record.changelog) &&
    record.changelog.every((item) => typeof item === "string") &&
    (record.title === undefined || typeof record.title === "string") &&
    (record.releaseDate === undefined || typeof record.releaseDate === "string") &&
    (record.forceUpdate === undefined || typeof record.forceUpdate === "boolean") &&
    (record.releases === undefined ||
      (Array.isArray(record.releases) &&
        record.releases.every(
          (entry) =>
            entry &&
            typeof entry === "object" &&
            typeof (entry as Record<string, unknown>).version === "string" &&
            Array.isArray((entry as Record<string, unknown>).changelog) &&
            ((entry as Record<string, unknown>).changelog as unknown[]).every(
              (line) => typeof line === "string",
            ),
        )))
  );
}

function versionParts(value: string): number[] {
  return value.replace(/^v/i, "").split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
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

function buildManifestRequestUrl(baseUrl: string, bustCache: boolean): string {
  if (!bustCache) return baseUrl;
  const separator = baseUrl.includes("?") ? "&" : "?";
  return `${baseUrl}${separator}t=${Date.now()}`;
}

export function OtaUpdateProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isNative = isNativeApp();
  const manifestUrl = process.env.NEXT_PUBLIC_OTA_MANIFEST_URL?.trim() || "";
  const isConfigured = Boolean(manifestUrl);

  const [webVersion, setWebVersion] = useState<string>(FALLBACK_APP_VERSION);
  const [nativeVersion, setNativeVersion] = useState<string>(isNative ? "1.0" : "Web");
  const [status, setStatus] = useState<OtaCheckStatus>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [manifest, setManifest] = useState<UpdateManifest | null>(null);
  const [readyUpdate, setReadyUpdate] = useState<ReadyUpdate | null>(null);
  const [apkUpdate, setApkUpdate] = useState<UpdateManifest | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [isPromptVisible, setIsPromptVisible] = useState(false);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!isNative) return;
    let active = true;
    void CapacitorUpdater.current()
      .then((current) => {
        if (!active) return;
        const isInstalledOta = Boolean(current.bundle?.id && current.bundle.id !== "builtin");
        if (isInstalledOta && current.bundle?.version) {
          setWebVersion(current.bundle.version);
        }
        if (current.native) {
          setNativeVersion(current.native);
        }
      })
      .catch((error: unknown) => {
        console.error("Could not read current Capacitor bundle info.", error);
      });
    return () => {
      active = false;
    };
  }, [isNative]);

  const checkForUpdates = useCallback(
    async (options: CheckOptions = {}) => {
      const { manual = false, force = false } = options;
      if (!isNative) {
        if (manual || force) {
          setStatus("up_to_date");
          setErrorMessage(null);
          setLastCheckedAt(new Date().toISOString());
        }
        return;
      }
      if (!manifestUrl) {
        if (manual || force) {
          setStatus("error");
          setErrorMessage("OTA manifest URL is not configured in this build.");
        }
        return;
      }
      if (inFlightRef.current) return;

      inFlightRef.current = true;
      setStatus("checking");
      setErrorMessage(null);
      if (manual || force) {
        setDismissedVersion(null);
      }

      try {
        const network = await Network.getStatus();
        if (!network.connected) {
          setStatus("error");
          setErrorMessage("Connect to the internet to check for updates.");
          return;
        }

        const response = await fetch(buildManifestRequestUrl(manifestUrl, manual || force), {
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error(`OTA manifest returned ${response.status}.`);
        }
        const rawManifest: unknown = await response.json();
        if (!isManifest(rawManifest)) {
          throw new Error("OTA manifest format is invalid.");
        }

        setManifest(rawManifest);
        setLastCheckedAt(new Date().toISOString());

        const current = await CapacitorUpdater.current();
        const currentNative = current.native || "1.0";
        const isInstalledOta = Boolean(current.bundle?.id && current.bundle.id !== "builtin");
        const currentBundleVersion =
          isInstalledOta && current.bundle?.version
            ? current.bundle.version
            : FALLBACK_APP_VERSION;

        setNativeVersion(currentNative);
        setWebVersion(currentBundleVersion);

        if (compareVersions(currentNative, rawManifest.minNativeVersion) < 0) {
          setApkUpdate(rawManifest);
          setReadyUpdate(null);
          setStatus("apk_required");
          return;
        }

        setApkUpdate(null);
        const hasNewerVersion = compareVersions(rawManifest.version, currentBundleVersion) > 0;
        if (!hasNewerVersion && !force) {
          setStatus("up_to_date");
          return;
        }

        if (!rawManifest.checksum?.trim()) {
          throw new Error("OTA manifest is missing the bundle SHA-256 checksum.");
        }

        setStatus("downloading");
        const bundle = await CapacitorUpdater.download({
          url: rawManifest.bundleUrl,
          version: rawManifest.version,
          checksum: rawManifest.checksum.trim(),
        });
        setReadyUpdate({ manifest: rawManifest, bundleId: bundle.id });
        setStatus("ready");
      } catch (error) {
        console.error("Could not check for an app update.", error);
        setStatus("error");
        setErrorMessage(error instanceof Error ? error.message : "Could not check for updates.");
      } finally {
        inFlightRef.current = false;
      }
    },
    [isNative, manifestUrl],
  );

  useEffect(() => {
    if (!manifestUrl) return;
    if (isNative) {
      void checkForUpdates({ manual: false });
      return;
    }
    let active = true;
    void fetch(buildManifestRequestUrl(manifestUrl, true), { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((raw: unknown) => {
        if (!active || !isManifest(raw)) return;
        setManifest(raw);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [checkForUpdates, isNative, manifestUrl]);

  const patchHistory = useMemo<PatchReleaseNote[]>(() => {
    if (!manifest) return [];
    if (manifest.releases && manifest.releases.length > 0) {
      return manifest.releases;
    }
    if (manifest.changelog.length > 0) {
      return [
        {
          version: manifest.version,
          title: manifest.title,
          releaseDate: manifest.releaseDate,
          changelog: manifest.changelog,
        },
      ];
    }
    return [];
  }, [manifest]);

  const updateVisibility = useCallback(() => {
    const activeTarget = apkUpdate ?? readyUpdate?.manifest ?? null;
    if (!activeTarget) {
      setIsPromptVisible(false);
      return;
    }
    if (!activeTarget.forceUpdate && dismissedVersion === activeTarget.version) {
      setIsPromptVisible(false);
      return;
    }
    const isSafeDashboard = pathname === "/dashboard";
    setIsPromptVisible(isSafeDashboard || !isNativePlaybackActive());
  }, [apkUpdate, dismissedVersion, pathname, readyUpdate]);

  useEffect(() => {
    updateVisibility();
    window.addEventListener(NATIVE_PLAYBACK_EVENT, updateVisibility);
    return () => window.removeEventListener(NATIVE_PLAYBACK_EVENT, updateVisibility);
  }, [updateVisibility]);

  const dismissPrompt = useCallback(() => {
    const activeTarget = apkUpdate ?? readyUpdate?.manifest ?? null;
    if (activeTarget?.forceUpdate) return;
    if (activeTarget) {
      setDismissedVersion(activeTarget.version);
    }
    setIsPromptVisible(false);
  }, [apkUpdate, readyUpdate]);

  const applyUpdate = useCallback(async () => {
    if (!readyUpdate) return;
    await CapacitorUpdater.set({ id: readyUpdate.bundleId });
  }, [readyUpdate]);

  const value = useMemo<OtaUpdateContextValue>(
    () => ({
      isNative,
      isConfigured,
      webVersion,
      nativeVersion,
      status,
      errorMessage,
      manifest,
      patchHistory,
      readyUpdate,
      apkUpdate,
      lastCheckedAt,
      isPromptVisible,
      dismissPrompt,
      checkForUpdates,
      applyUpdate,
    }),
    [
      apkUpdate,
      applyUpdate,
      checkForUpdates,
      dismissPrompt,
      errorMessage,
      isConfigured,
      isNative,
      isPromptVisible,
      lastCheckedAt,
      manifest,
      patchHistory,
      nativeVersion,
      readyUpdate,
      status,
      webVersion,
    ],
  );

  return <OtaUpdateContext.Provider value={value}>{children}</OtaUpdateContext.Provider>;
}

export function useOtaUpdate(): OtaUpdateContextValue {
  const context = useContext(OtaUpdateContext);
  if (!context) {
    throw new Error("useOtaUpdate must be used within OtaUpdateProvider");
  }
  return context;
}
