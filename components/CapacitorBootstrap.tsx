"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { App } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { KeepAwake } from "@capacitor-community/keep-awake";
import { SplashScreen } from "@capacitor/splash-screen";
import { StatusBar, Style } from "@capacitor/status-bar";
import { CapacitorUpdater } from "@capgo/capacitor-updater";
import { OtaUpdatePrompt } from "./OtaUpdatePrompt";
import { isNativeApp } from "../lib/native-platform";
import { cleanupStaleNativeDownloads } from "../lib/native-stems";
import { isNativePlaybackActive, NATIVE_PLAYBACK_EVENT } from "../lib/native-playback";
import { createClient } from "../utils/supabase/client";

export default function CapacitorBootstrap() {
  const router = useRouter();

  useEffect(() => {
    if (!isNativeApp()) return;
    let disposed = false;
    void cleanupStaleNativeDownloads().catch(() => undefined);

    const configureNativeUi = async () => {
      try {
        await StatusBar.setStyle({ style: Style.Dark });
        await StatusBar.setOverlaysWebView({ overlay: true });
      } catch (error) {
        console.warn("Could not configure the Android status bar.", error);
      }
    };

    const playbackChange = () => {
      const operation = isNativePlaybackActive() ? KeepAwake.keepAwake() : KeepAwake.allowSleep();
      void operation.catch((error) => console.warn("Could not update Android keep-awake state.", error));
    };
    const backButton = App.addListener("backButton", ({ canGoBack }) => {
      if (canGoBack) window.history.back();
      else void App.exitApp();
    });
    const appState = App.addListener("appStateChange", ({ isActive }) => {
      if (!isActive) return;
      window.dispatchEvent(new CustomEvent("onpraise:native-resume"));
    });
    const handleAppUrl = async (url: string) => {
      const parsed = new URL(url);
      const isNativeCallback = parsed.protocol === "onpraise:" &&
        parsed.hostname === "auth-callback";
      const isVerifiedWebCallback = parsed.protocol === "https:" &&
        parsed.hostname === "onpraise-online.vercel.app" &&
        parsed.pathname === "/auth/callback" &&
        parsed.searchParams.get("native") === "1";
      if (!isNativeCallback && !isVerifiedWebCallback) return;
      await Browser.close().catch(() => undefined);
      const supabase = createClient();
      const code = parsed.searchParams.get("code");
      const invite = parsed.searchParams.get("invite");
      const authError = parsed.searchParams.get("error_description") ?? parsed.searchParams.get("error");
      if (authError) {
        console.error("Native OAuth sign-in returned an error.", authError);
        router.replace(`/login?auth_error=${encodeURIComponent(authError)}`);
        return;
      }
      if (!code) {
        console.error("Native OAuth callback did not include an authorization code.");
        router.replace("/login?auth_error=callback");
        return;
      }
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) {
        console.error("Could not finish native OAuth sign-in.", error);
        router.replace("/login?auth_error=callback");
        return;
      }
      const destination = invite
        ? `/login?invite=${encodeURIComponent(invite)}`
        : "/login";
      router.replace(destination);
    };
    const appUrlOpen = App.addListener("appUrlOpen", ({ url }) => void handleAppUrl(url));
    void App.getLaunchUrl().then((launch) => {
      if (launch?.url) void handleAppUrl(launch.url);
    });

    void configureNativeUi();
    playbackChange();
    window.addEventListener(NATIVE_PLAYBACK_EVENT, playbackChange);
    void CapacitorUpdater.notifyAppReady()
      .finally(() => { if (!disposed) void SplashScreen.hide(); });

    return () => {
      disposed = true;
      window.removeEventListener(NATIVE_PLAYBACK_EVENT, playbackChange);
      void backButton.then((handle) => handle.remove());
      void appState.then((handle) => handle.remove());
      void appUrlOpen.then((handle) => handle.remove());
      void KeepAwake.allowSleep();
    };
  }, [router]);

  return <OtaUpdatePrompt />;
}
