import { isNativeApp } from "./native-platform";

const NATIVE_ROUTE_ID = "__native__";

export function getPublicWebOrigin(): string {
  const configured =
    process.env.NEXT_PUBLIC_WEB_APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (configured) return new URL(configured).origin;
  if (typeof window !== "undefined" && /^https?:$/.test(window.location.protocol)) {
    return window.location.origin;
  }
  return "https://onpraise.online";
}

export function getOAuthCallbackUrl(invite?: string | null): string {
  const origin =
    !isNativeApp() && typeof window !== "undefined" && /^https?:$/.test(window.location.protocol)
      ? window.location.origin
      : getPublicWebOrigin();
  const callback = new URL(`${origin}/auth/callback`);
  if (isNativeApp()) callback.searchParams.set("native", "1");
  if (invite) callback.searchParams.set("invite", invite);
  return callback.toString();
}

export function getPublicEmbedOrigin(): string {
  return getPublicWebOrigin();
}

export function toAppPath(path: string): string {
  if (!isNativeApp()) return path;

  const parsed = new URL(path, "https://app.local");
  const match = parsed.pathname.match(
    /^\/(songs|events|setlists|md-live|library)\/([^/]+)(\/edit|\/live|\/play)?\/?$/,
  );
  if (!match) return path;

  const [, section, rawId, suffix = ""] = match;
  parsed.pathname = `/${section}/${NATIVE_ROUTE_ID}${suffix}`;
  parsed.searchParams.set("id", decodeURIComponent(rawId));
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export function getNativeRouteId(runtimeId: string | string[] | undefined, queryId: string | null): string {
  const id = Array.isArray(runtimeId) ? runtimeId[0] : runtimeId;
  return id === NATIVE_ROUTE_ID && queryId ? queryId : id ?? "";
}
