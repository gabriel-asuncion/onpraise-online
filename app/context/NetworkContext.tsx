"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Network } from "@capacitor/network";
import { isNativeApp } from "../../lib/native-platform";

interface NetworkContextValue {
  isOnline: boolean;
  isNetworkReady: boolean;
  isOfflineSimulated: boolean;
  setIsOfflineSimulated: (offline: boolean) => void;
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

  return (
    <NetworkContext.Provider
      value={{
        isOnline: effectiveIsOnline,
        isNetworkReady,
        isOfflineSimulated,
        setIsOfflineSimulated,
        openNoConnectionModal,
        reportConnectionFailure,
        reportConnectionRestored,
      }}
    >
      {children}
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
