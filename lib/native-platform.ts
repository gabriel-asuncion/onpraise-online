declare global {
  interface Window {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      getPlatform?: () => string;
    };
  }
}

export function isNativeApp(): boolean {
  return typeof window !== "undefined" && window.Capacitor?.isNativePlatform?.() === true;
}

export function getNativePlatform(): string {
  if (!isNativeApp()) return "web";
  return window.Capacitor?.getPlatform?.() ?? "native";
}
