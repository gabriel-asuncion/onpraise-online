import { isNativeApp } from "./native-platform";

export async function cacheOfflineRoutes(
  paths: string[],
  onProgress?: (progress: number) => void,
): Promise<void> {
  // Native Capacitor bundles all static HTML/JS/CSS/WAV assets inside the app package.
  if (isNativeApp()) {
    onProgress?.(100);
    return;
  }
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return;
  }

  let registration: ServiceWorkerRegistration | null = null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (!existing) return;
    registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => {
        window.setTimeout(() => resolve(null), 4_000);
      }),
    ]);
  } catch (err) {
    console.warn("Skipping service worker route precache:", err);
    return;
  }

  const worker = registration?.active || navigator.serviceWorker.controller;
  if (!worker) return;

  await new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    const timeout = window.setTimeout(() => {
      channel.port1.close();
      console.warn("Service worker route precache timed out; IndexedDB data remains available.");
      resolve();
    }, 20_000);

    channel.port1.onmessage = (event: MessageEvent<{ type: string; progress?: number; message?: string }>) => {
      if (event.data.type === "PRECACHE_PROGRESS" && typeof event.data.progress === "number") {
        onProgress?.(event.data.progress);
      } else if (event.data.type === "PRECACHE_COMPLETE") {
        window.clearTimeout(timeout);
        channel.port1.close();
        resolve();
      } else if (event.data.type === "PRECACHE_ERROR") {
        window.clearTimeout(timeout);
        channel.port1.close();
        console.warn("Service worker could not cache route shell:", event.data.message);
        resolve();
      }
    };

    try {
      worker.postMessage(
        paths.length ? { type: "CACHE_OFFLINE_ROUTES", paths } : { type: "PRECACHE_OFFLINE_SHELL" },
        [channel.port2],
      );
    } catch (err) {
      window.clearTimeout(timeout);
      channel.port1.close();
      console.warn("Could not post precache message to service worker:", err);
      resolve();
    }
  });
}
