import React from "react";

type SkeletonVariant =
  | "dashboard"
  | "events"
  | "event-detail"
  | "studio"
  | "live"
  | "song-library"
  | "song-review"
  | "song-editor";

function Block({ className = "", delayMs = 0 }: { className?: string; delayMs?: number }) {
  return (
    <div
      aria-hidden="true"
      style={delayMs ? { animationDelay: `${delayMs}ms` } : undefined}
      className={`skeleton-wave rounded-lg motion-reduce:animate-none ${className}`}
    />
  );
}

function CardRows({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          className="flex items-center gap-3 rounded-xl border border-outline-variant/20 bg-surface-container/70 p-3"
        >
          <Block delayMs={i * 70} className="h-10 w-10 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1 space-y-2">
            <Block delayMs={i * 70 + 40} className="h-3.5 w-2/5" />
            <Block delayMs={i * 70 + 80} className="h-3 w-3/5" />
          </div>
          <Block delayMs={i * 70 + 100} className="hidden h-7 w-16 rounded-lg sm:block" />
        </div>
      ))}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <main className="flex w-full flex-1 flex-col gap-4 md:gap-6 overflow-hidden p-4 md:p-6 pb-28 md:pb-8">
      <section className="rounded-3xl border border-outline-variant/30 bg-surface-container-low p-5 md:p-6">
        <Block className="h-8 w-56 max-w-full" />
        <Block delayMs={60} className="mt-2 h-8 w-40" />
        <div className="mt-5 rounded-2xl border border-outline-variant/20 bg-surface-container p-4 md:p-5">
          <Block delayMs={100} className="mb-4 h-3 w-24" />
          <Block delayMs={140} className="h-4 w-full" />
          <Block delayMs={180} className="mt-2 h-4 w-4/5" />
          <Block delayMs={220} className="mt-4 h-3 w-28" />
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl border border-outline-variant/20 bg-surface-container p-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col items-center gap-2 py-1">
              <Block delayMs={i * 70} className="h-2.5 w-14" />
              <Block delayMs={i * 70 + 50} className="h-4 w-20" />
            </div>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 md:gap-6">
        <section className="lg:col-span-7 flex flex-col gap-4 md:gap-6">
          <div className="rounded-2xl border border-outline-variant/30 bg-surface-container-low p-5 space-y-4">
            <div className="flex items-center justify-between">
              <Block className="h-5 w-36" />
              <Block delayMs={60} className="h-5 w-20 rounded-full" />
            </div>
            <Block delayMs={100} className="h-10 w-full rounded-xl" />
            <CardRows count={3} />
          </div>
        </section>

        <section className="lg:col-span-5 flex flex-col gap-4 md:gap-6">
          <div className="rounded-2xl border border-outline-variant/30 bg-surface-container-low p-5 space-y-4">
            <div className="flex items-center justify-between">
              <Block className="h-5 w-44" />
              <Block delayMs={60} className="h-3 w-20" />
            </div>
            <CardRows count={3} />
          </div>
          <div className="rounded-2xl border border-outline-variant/30 bg-surface-container-low p-5 flex items-center justify-between">
            <div className="space-y-2">
              <Block className="h-5 w-36" />
              <Block delayMs={80} className="h-3 w-48" />
            </div>
            <Block delayMs={120} className="h-10 w-10 rounded-full" />
          </div>
        </section>
      </div>
    </main>
  );
}

function EventsSkeleton({ detail = false }: { detail?: boolean }) {
  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-surface">
      {!detail && (
        <section className="w-full shrink-0 border-b border-outline-variant/30 bg-surface px-4 md:px-6 py-3">
          <Block className="h-11 w-full rounded-xl" />
        </section>
      )}
      <main className="w-full flex-1 overflow-hidden p-4 md:p-6">
        {detail ? (
          <div className="grid gap-4 md:gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(300px,0.8fr)]">
            <section className="space-y-4 rounded-2xl border border-outline-variant/30 bg-surface-container-low p-5">
              <Block className="h-6 w-48" />
              <CardRows count={4} />
            </section>
            <section className="space-y-4 rounded-2xl border border-outline-variant/30 bg-surface-container-low p-5">
              <Block className="h-6 w-36" />
              <CardRows count={3} />
            </section>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 w-full">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <article
                key={i}
                className="flex min-h-[168px] flex-col justify-between rounded-2xl border border-outline-variant/30 bg-surface-container-low p-5"
              >
                <div className="space-y-3">
                  <div className="flex gap-2">
                    <Block delayMs={i * 50} className="h-5 w-24 rounded-full" />
                    <Block delayMs={i * 50 + 40} className="h-5 w-20 rounded-full" />
                  </div>
                  <Block delayMs={i * 50 + 80} className="h-5 w-3/4" />
                  <Block delayMs={i * 50 + 110} className="h-3 w-full" />
                </div>
                <div className="mt-4 border-t border-outline-variant/20 pt-3">
                  <Block delayMs={i * 50 + 140} className="h-3.5 w-28" />
                </div>
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

function StudioSkeleton() {
  return (
    <main className="mx-auto flex min-h-full w-full max-w-2xl flex-col px-5 pb-10 pt-8">
      <header className="mb-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <Block className="h-11 w-11 rounded-full" />
          <div className="space-y-2">
            <Block delayMs={50} className="h-5 w-36" />
            <Block delayMs={100} className="h-3 w-28" />
          </div>
        </div>
        <Block delayMs={120} className="h-10 w-28 rounded-xl" />
      </header>
      <Block delayMs={140} className="mb-8 h-12 w-full rounded-xl" />
      <div className="mb-3 flex justify-between px-1">
        <Block className="h-3 w-20" />
        <Block className="h-3 w-16" />
      </div>
      <CardRows count={5} />
    </main>
  );
}

function LiveSkeleton() {
  return (
    <main className="relative flex min-h-[100dvh] w-full flex-col overflow-hidden bg-surface px-4 text-on-surface">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-outline-variant/30 pt-safe">
        <div className="flex items-center gap-3">
          <Block className="h-9 w-9 rounded-full" />
          <div className="space-y-2">
            <Block delayMs={50} className="h-4 w-36" />
            <Block delayMs={90} className="h-2.5 w-24" />
          </div>
        </div>
        <div className="flex gap-2">
          <Block delayMs={100} className="h-8 w-8 rounded-full" />
          <Block delayMs={140} className="h-8 w-8 rounded-full" />
          <Block delayMs={180} className="h-8 w-8 rounded-full" />
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col overflow-hidden py-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <Block className="h-3 w-24" />
          <Block delayMs={60} className="h-3 w-20" />
        </div>
        <div className="mb-4 flex items-center justify-center gap-3 rounded-xl border border-outline-variant/20 bg-surface-container/60 px-4 py-3">
          <Block className="h-7 w-7 rounded-full" />
          <Block delayMs={60} className="h-4 w-40 max-w-[55vw]" />
          <Block delayMs={120} className="h-7 w-7 rounded-full" />
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-hidden rounded-2xl border border-outline-variant/20 bg-surface-container-lowest/70 p-4 sm:p-6">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="flex min-h-10 items-center gap-4 border-b border-outline-variant/10 pb-3">
              <Block delayMs={i * 45} className="h-3 w-10 shrink-0" />
              <Block
                delayMs={i * 45 + 30}
                className={`h-4 ${i % 3 === 0 ? "w-3/4" : i % 2 === 0 ? "w-2/3" : "w-1/2"}`}
              />
            </div>
          ))}
        </div>
        <div className="mt-4 flex items-center justify-between rounded-2xl border border-outline-variant/30 bg-surface-container/80 p-3">
          <Block className="h-9 w-9 rounded-full" />
          <div className="flex gap-2">
            <Block delayMs={40} className="h-7 w-7 rounded-full" />
            <Block delayMs={80} className="h-7 w-7 rounded-full" />
            <Block delayMs={120} className="h-7 w-7 rounded-full" />
            <Block delayMs={160} className="h-7 w-7 rounded-full" />
          </div>
          <Block delayMs={200} className="h-9 w-9 rounded-full" />
        </div>
      </div>
    </main>
  );
}

function SongLibrarySkeleton({ review = false }: { review?: boolean }) {
  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-surface text-on-surface">
      <section className="shrink-0 border-b border-outline-variant/30 bg-surface px-4 md:px-6 py-3 flex flex-col gap-3">
        <Block className="h-11 w-full rounded-xl" />
        {!review && (
          <div className="flex gap-2 overflow-hidden pb-1">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Block key={i} delayMs={i * 55} className="h-7 w-24 shrink-0 rounded-full" />
            ))}
          </div>
        )}
      </section>
      <main className="flex-1 overflow-hidden p-4 md:p-6 w-full">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 w-full">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <article
              key={i}
              className="flex flex-col justify-between space-y-4 rounded-2xl border border-outline-variant/30 bg-surface-container-low p-4"
            >
              <div className="flex gap-2">
                <Block delayMs={i * 50} className="h-5 w-20 rounded-full" />
                <Block delayMs={i * 50 + 40} className="h-5 w-24 rounded-full" />
              </div>
              <div className="space-y-2">
                <Block delayMs={i * 50 + 70} className="h-6 w-4/5" />
                <Block delayMs={i * 50 + 100} className="h-3.5 w-3/5" />
                <Block delayMs={i * 50 + 120} className="h-3 w-2/5" />
              </div>
              <div className="flex gap-2">
                <Block delayMs={i * 50 + 140} className="h-7 w-20 rounded-lg" />
                <Block delayMs={i * 50 + 160} className="h-7 w-20 rounded-lg" />
              </div>
              <div className="flex gap-2 border-t border-outline-variant/20 pt-3">
                <Block delayMs={i * 50 + 180} className="h-7 flex-1 rounded-md" />
                <Block delayMs={i * 50 + 200} className="h-7 w-20 rounded-md" />
              </div>
            </article>
          ))}
        </div>
      </main>
    </div>
  );
}

function SongEditorSkeleton() {
  return (
    <main className="flex h-full min-h-full w-full flex-col overflow-hidden bg-surface text-on-surface">
      <header className="shrink-0 border-b border-outline-variant/30 bg-surface/90">
        <div className="flex items-center justify-between px-4 py-3.5 md:px-6">
          <div className="flex items-center gap-3">
            <Block className="h-8 w-8 rounded-full" />
            <Block delayMs={60} className="h-5 w-48 max-w-[50vw]" />
          </div>
          <div className="hidden gap-2 md:flex">
            <Block delayMs={100} className="h-8 w-24 rounded-lg" />
            <Block delayMs={140} className="h-8 w-28 rounded-lg" />
          </div>
        </div>
        <div className="flex gap-5 border-t border-outline-variant/20 px-4 py-4 md:px-6">
          {[0, 1, 2, 3].map((i) => (
            <Block key={i} delayMs={i * 50} className="h-3 w-16" />
          ))}
        </div>
      </header>
      <section className="flex-1 space-y-4 overflow-hidden p-4 md:p-6">
        <Block className="h-56 w-full rounded-2xl border border-outline-variant/30" />
        <Block delayMs={120} className="h-[min(50vh,28rem)] w-full rounded-2xl border border-outline-variant/30" />
      </section>
    </main>
  );
}

export default function PageSkeleton({
  message = "Loading...",
  variant = "dashboard",
}: {
  message?: string;
  variant?: SkeletonVariant;
}) {
  let skeleton: React.ReactNode;
  switch (variant) {
    case "dashboard":
      skeleton = <DashboardSkeleton />;
      break;
    case "events":
      skeleton = <EventsSkeleton />;
      break;
    case "event-detail":
      skeleton = <EventsSkeleton detail />;
      break;
    case "studio":
      skeleton = <StudioSkeleton />;
      break;
    case "live":
      skeleton = <LiveSkeleton />;
      break;
    case "song-library":
      skeleton = <SongLibrarySkeleton />;
      break;
    case "song-review":
      skeleton = <SongLibrarySkeleton review />;
      break;
    case "song-editor":
      skeleton = <SongEditorSkeleton />;
      break;
  }
  return (
    <div aria-busy="true" aria-label={message} className="flex-1 h-full w-full overflow-y-auto bg-surface">
      {skeleton}
      <span className="sr-only" role="status">
        {message}
      </span>
    </div>
  );
}
