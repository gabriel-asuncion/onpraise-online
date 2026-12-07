import type { SongContentType } from "../app/setlists/[id]/live/utils/setlist-helpers";

type SongContentTypeBadgeProps = {
  type: SongContentType;
  variant?: "themed" | "blue";
};

const colorClassesByType: Record<Exclude<SongContentType, "Empty">, string> = {
  "Chords + Lyrics": "bg-tertiary-container text-on-tertiary border-tertiary/20",
  Chords: "bg-surface-container-highest text-on-surface-variant border-outline-variant/30",
  Lyrics: "bg-secondary-container text-on-secondary-container border-secondary/20",
};

export default function SongContentTypeBadge({
  type,
  variant = "themed",
}: SongContentTypeBadgeProps) {
  if (type === "Empty") return null;

  const colorClasses = variant === "blue"
    ? "bg-blue-500/10 border border-blue-500/40 text-blue-400"
    : `${colorClassesByType[type]} border`;

  return (
    <span className={`h-5 px-2 rounded-full text-[8px] font-black uppercase tracking-widest inline-flex items-center justify-center gap-1 shadow-sm ${colorClasses}`}>
      {type === "Chords + Lyrics" && (
        <span className="flex items-center gap-0.5">
          <span className="material-symbols-outlined leading-none" style={{ fontSize: "11px" }}>music_note</span>
          <span className="text-[8px] leading-none opacity-60">+</span>
          <span className="material-symbols-outlined leading-none" style={{ fontSize: "11px" }}>subject</span>
        </span>
      )}
      {type === "Chords" && (
        <span className="material-symbols-outlined leading-none" style={{ fontSize: "11px" }}>music_note</span>
      )}
      {type === "Lyrics" && (
        <span className="material-symbols-outlined leading-none" style={{ fontSize: "11px" }}>subject</span>
      )}
      <span className="leading-none pt-px">{type === "Chords + Lyrics" ? "Chords + Lyrics" : type}</span>
    </span>
  );
}
