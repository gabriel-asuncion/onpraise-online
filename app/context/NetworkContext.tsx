"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Network } from "@capacitor/network";
import { isNativeApp } from "../../lib/native-platform";
import { getPendingMutations } from "../../lib/offline-db";
import {
  flushPendingMutations,
  getIsOutboxFlushing,
  OUTBOX_CHANGE_EVENT,
} from "../../lib/offline-sync";

interface NetworkContextValue {
  isOnline: boolean;
  isNetworkReady: boolean;
  isOfflineSimulated: boolean;
  setIsOfflineSimulated: (offline: boolean) => void;
  pendingSyncCount: number;
  isSyncingOutbox: boolean;
  triggerOutboxSync: () => Promise<void>;
  openNoConnectionModal: (featureName?: string) => void;
  reportConnectionFailure: () => void;
  reportConnectionRestored: () => void;
}

const OFFLINE_SIM_STORAGE_KEY = "onpraise_dev_offline_sim";

const NetworkContext = createContext<NetworkContextValue | null>(null);

export function NetworkProvider({ children }: { children: React.ReactNode }) {
  const [isOnline, setIsOnline] = useState(true);
  const [isNetworkReady, setIsNetworkReady] = useState(false);
  const [isOfflineSimulated, setIsOfflineSimulatedState] = useState(false);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [isSyncingOutbox, setIsSyncingOutbox] = useState(false);
  const [blockedFeature, setBlockedFeature] = useState<string | null>(null);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(OFFLINE_SIM_STORAGE_KEY) === "true") {
        setIsOfflineSimulatedState(true);
      }
    } catch {}
  }, []);

  const setIsOfflineSimulated = useCallback((offline: boolean) => {
    setIsOfflineSimulatedState(offline);
    try {
      if (offline) sessionStorage.setItem(OFFLINE_SIM_STORAGE_KEY, "true");
      else sessionStorage.removeItem(OFFLINE_SIM_STORAGE_KEY);
    } catch {}
  }, []);

  const openNoConnectionModal = useCallback((featureName?: string) => {
    setBlockedFeature(featureName || "This feature");
  }, []);
  const reportConnectionFailure = useCallback(() => setIsOnline(false), []);
  const reportConnectionRestored = useCallback(() => setIsOnline(navigator.onLine), []);

  useEffect(() => {
    let disposed = false;
    let removeNativeListener: (() => void) | undefined;
    const update = () => {
      if (isNativeApp()) {
        void Network.getStatus().then((status) => {
          if (!disposed) {
            setIsOnline(status.connected);
            setIsNetworkReady(true);
          }
        });
        return;
      }
      setIsOnline(navigator.onLine);
      setIsNetworkReady(true);
    };
    update();
    if (isNativeApp()) {
      void Network.addListener("networkStatusChange", (status) => {
        if (!disposed) {
          setIsOnline(status.connected);
          setIsNetworkReady(true);
        }
      }).then((handle) => { removeNativeListener = () => void handle.remove(); });
    }
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      disposed = true;
      removeNativeListener?.();
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const effectiveIsOnline = isOfflineSimulated ? false : isOnline;

  const refreshPendingCount = useCallback(async () => {
    try {
      const items = await getPendingMutations();
      setPendingSyncCount(items.length);
      setIsSyncingOutbox(getIsOutboxFlushing());
    } catch {}
  }, []);

  const triggerOutboxSync = useCallback(async () => {
    if (!effectiveIsOnline) return;
    setIsSyncingOutbox(true);
    try {
      await flushPendingMutations();
    } finally {
      await refreshPendingCount();
    }
  }, [effectiveIsOnline, refreshPendingCount]);

  useEffect(() => {
    void refreshPendingCount();
    const onOutboxChange = () => void refreshPendingCount();
    const onResume = () => {
      if (effectiveIsOnline) void triggerOutboxSync();
    };
    window.addEventListener(OUTBOX_CHANGE_EVENT, onOutboxChange);
    window.addEventListener("onpraise:native-resume", onResume);
    window.addEventListener("focus", onResume);
    return () => {
      window.removeEventListener(OUTBOX_CHANGE_EVENT, onOutboxChange);
      window.removeEventListener("onpraise:native-resume", onResume);
      window.removeEventListener("focus", onResume);
    };
  }, [effectiveIsOnline, refreshPendingCount, triggerOutboxSync]);

  useEffect(() => {
    if (!effectiveIsOnline || pendingSyncCount === 0) return;
    void triggerOutboxSync();
    const interval = window.setInterval(() => {
      void triggerOutboxSync();
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [effectiveIsOnline, pendingSyncCount, triggerOutboxSync]);

  return (
    <NetworkContext.Provider
      value={{
        isOnline: effectiveIsOnline,
        isNetworkReady,
        isOfflineSimulated,
        setIsOfflineSimulated,
        pendingSyncCount,
        isSyncingOutbox,
        triggerOutboxSync,
        openNoConnectionModal,
        reportConnectionFailure,
        reportConnectionRestored,
      }}
    >
      {children}
      {pendingSyncCount > 0 && (
        <div className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] md:bottom-5 left-4 z-[999990] flex items-center gap-2 rounded-full border border-amber-500/40 bg-[#18181c]/95 px-3.5 py-2 text-xs font-bold text-amber-200 shadow-2xl backdrop-blur-md">
          <span className={`material-symbols-outlined text-[16px] ${isSyncingOutbox ? "animate-spin text-primary" : "text-amber-400"}`}>
            {isSyncingOutbox ? "sync" : "cloud_off"}
          </span>
          <span>
            {isSyncingOutbox
              ? `Syncing ${pendingSyncCount} edit${pendingSyncCount > 1 ? "s" : ""}…`
              : `${pendingSyncCount} edit${pendingSyncCount > 1 ? "s" : ""} saved on device`}
          </span>
          {effectiveIsOnline && !isSyncingOutbox && (
            <button
              type="button"
              onClick={() => void triggerOutboxSync()}
              className="ml-1 rounded-full bg-amber-400 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-zinc-950 hover:bg-amber-300 cursor-pointer"
            >
              Sync Now
            </button>
          )}
        </div>
      )}
      {blockedFeature && (
        <div className="fixed inset-0 z-[1000000] flex items-center justify-center bg-black/70 p-6" role="presentation">
          <div role="dialog" aria-modal="true" aria-labelledby="no-connection-title" className="w-full max-w-sm rounded-3xl border border-white/10 bg-[#18181c] p-6 text-white shadow-2xl">
            <h2 id="no-connection-title" className="text-xl font-black">No connection</h2>
            <p className="mt-3 text-sm text-zinc-400">{blockedFeature} requires an active internet connection. Please reconnect and try again.</p>
            <button type="button" onClick={() => setBlockedFeature(null)} className="mt-6 w-full rounded-xl bg-white px-4 py-3 text-sm font-bold text-zinc-900">Got it</button>
          </div>
        </div>
      )}
    </NetworkContext.Provider>
  );
}

export function useOnlineStatus() {
  const context = useContext(NetworkContext);
  if (!context) throw new Error("useOnlineStatus must be used within NetworkProvider");
  return context;
}
