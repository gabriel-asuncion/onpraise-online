"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { getEntryPath } from "../lib/account-routing";

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    router.replace(getEntryPath(new URLSearchParams(window.location.search)));
  }, [router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface text-on-surface">
      <span className="size-8 animate-spin rounded-full border-2 border-primary/30 border-t-primary" aria-label="Opening Worship Matrix" />
    </div>
  );
}
