import { isNativeApp } from "./native-platform";

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  return "";
}

export function apiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  const baseUrl = getApiBaseUrl();
  return baseUrl && (isNativeApp() || typeof window === "undefined")
    ? `${baseUrl}${normalized}`
    : normalized;
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (typeof window !== "undefined" && isNativeApp()) {
    const { createClient } = await import("../utils/supabase/client");
    const { data } = await createClient().auth.getSession();
    if (data.session?.access_token) {
      headers.set("Authorization", `Bearer ${data.session.access_token}`);
    }
  }

  return fetch(apiUrl(path), {
    ...init,
    headers,
    credentials: init.credentials ?? (isNativeApp() ? "omit" : "same-origin"),
  });
}
