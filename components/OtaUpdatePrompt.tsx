"use client";

import { useOtaUpdate } from "../app/context/OtaUpdateContext";

export function OtaUpdatePrompt() {
  const { readyUpdate, apkUpdate, isPromptVisible, dismissPrompt, applyUpdate } = useOtaUpdate();

  if (!isPromptVisible) return null;

  if (apkUpdate) {
    const isForced = Boolean(apkUpdate.forceUpdate);
    return (
      <div
        className="fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-[1000000] mx-auto max-w-md rounded-2xl border border-white/10 bg-zinc-900 p-5 text-white shadow-2xl"
        role="dialog"
        aria-modal={isForced}
        aria-labelledby="ota-apk-title"
      >
        <p className="text-xs font-bold uppercase tracking-widest text-amber-300">
          {isForced ? "Required APK update" : "New APK required"}
        </p>
        <h2 id="ota-apk-title" className="mt-1 text-lg font-black">
          Worship Matrix v{apkUpdate.version}
        </h2>
        {apkUpdate.title && (
          <p className="mt-0.5 text-xs font-bold text-zinc-300">{apkUpdate.title}</p>
        )}
        <p className="mt-2 text-sm text-zinc-400">
          This web update needs a newer Android app. Download the compatible APK to continue receiving updates.
        </p>
        {apkUpdate.changelog.length > 0 && (
          <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-zinc-300">
            {apkUpdate.changelog.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex gap-2">
          <a
            href={apkUpdate.apkUrl}
            target="_blank"
            rel="noreferrer"
            className="flex-1 rounded-xl bg-white px-4 py-3 text-center text-sm font-bold text-zinc-950"
          >
            Download APK
          </a>
          {!isForced && (
            <button
              type="button"
              onClick={dismissPrompt}
              className="rounded-xl bg-zinc-800 px-4 py-3 text-sm font-bold"
            >
              Later
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!readyUpdate) return null;
  const { manifest } = readyUpdate;
  const isForced = Boolean(manifest.forceUpdate);

  return (
    <div
      className="fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-[1000000] mx-auto max-w-md rounded-2xl border border-white/10 bg-zinc-900 p-5 text-white shadow-2xl"
      role="dialog"
      aria-modal={isForced}
      aria-labelledby="ota-update-title"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-bold uppercase tracking-widest text-emerald-300">
          {isForced ? "Required update ready" : "Update ready"}
        </p>
        {manifest.releaseDate && (
          <span className="text-[11px] font-semibold text-zinc-400">{manifest.releaseDate}</span>
        )}
      </div>
      <h2 id="ota-update-title" className="mt-1 text-lg font-black">
        Worship Matrix v{manifest.version}
      </h2>
      {manifest.title && (
        <p className="mt-0.5 text-xs font-bold text-zinc-300">{manifest.title}</p>
      )}
      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-zinc-300">
        {manifest.changelog.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <div className="mt-5 flex gap-2">
        <button
          type="button"
          onClick={() => void applyUpdate()}
          className="flex-1 rounded-xl bg-white px-4 py-3 text-sm font-bold text-zinc-950"
        >
          Restart &amp; Apply
        </button>
        {!isForced && (
          <button
            type="button"
            onClick={dismissPrompt}
            className="rounded-xl bg-zinc-800 px-4 py-3 text-sm font-bold"
          >
            Later
          </button>
        )}
      </div>
    </div>
  );
}
