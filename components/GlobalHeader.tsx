"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useEngine } from "../app/context/EngineContext";
import { createClient } from "../utils/supabase/client";

const pageLabels: Record<string, string> = {
  "/dashboard": "Home",
  "/songs": "Songs",
  "/events": "Events",
  "/library": "Library",
};

type ProfileSummary = {
  full_name?: string | null;
  avatar_url?: string | null;
};

export default function GlobalHeader({ visible }: { visible: boolean }) {
  const pathname = usePathname();
  const { simulatedUserId } = useEngine();
  const [profile, setProfile] = useState<ProfileSummary | null>(null);
  const normalizedPathname = pathname.replace(/\/+$/, "") || "/";
  const pageLabel = pageLabels[normalizedPathname];

  useEffect(() => {
    if (!simulatedUserId) return;

    let active = true;
    const supabase = createClient();
    void supabase
      .from("profiles")
      .select("full_name, avatar_url")
      .eq("id", simulatedUserId)
      .maybeSingle()
      .then(({ data }) => {
        if (active) setProfile(data);
      });

    return () => {
      active = false;
    };
  }, [simulatedUserId]);

  if (!pageLabel) return null;

  const initials = profile?.full_name
    ?.split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "OP";

  return (
    <header
      aria-label={`${pageLabel} page header`}
      className="shrink-0 w-full z-[150] overflow-hidden bg-surface/90 backdrop-blur-xl border-b border-outline-variant/30 transition-[max-height,transform,opacity] duration-300 ease-out"
      style={{
        maxHeight: visible ? "calc(3.5rem + env(safe-area-inset-top, 0px))" : "0px",
        transform: visible ? "translateY(0)" : "translateY(-100%)",
        opacity: visible ? 1 : 0,
      }}
    >
      <div className="h-[calc(3.5rem+env(safe-area-inset-top,0px))] pt-safe px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <img src="/assets/logo.svg" alt="OnPraise" className="h-8 w-8 shrink-0 object-contain" />
          <div className="flex flex-col min-w-0">
            <span className="text-[16px] text-on-surface tracking-tight leading-tight font-extrabold">OnPraise</span>
            <span className="text-[11px] text-on-surface-variant leading-tight truncate">{pageLabel}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent("onpraise-open-account"))}
          aria-label="Open account"
          title="Account"
          className="w-9 h-9 rounded-full overflow-hidden bg-surface-container-highest border border-outline-variant/30 flex items-center justify-center text-on-surface active:scale-95 transition-transform cursor-pointer shrink-0"
        >
          {profile?.avatar_url ? (
            <img src={profile.avatar_url} alt="" className="w-full h-full object-cover" />
          ) : (
            <span className="text-[10px] font-black">{initials}</span>
          )}
        </button>
      </div>
    </header>
  );
}
