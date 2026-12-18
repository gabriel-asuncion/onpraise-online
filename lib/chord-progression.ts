import { CHROMATIC_SCALE, normalizeKeyNote } from "../app/setlists/[id]/live/utils/music-math";

export interface ProgressionMatch {
  sectionName: string;
  startLine: number;
  endLine: number;
  label: string;
}

const MAJOR_SEMITONES: Record<number, number> = {
  1: 0,
  2: 2,
  3: 4,
  4: 5,
  5: 7,
  6: 9,
  7: 11,
};

const SEMITONE_TO_NASHVILLE: Record<number, { degree: number; accidental: "" | "b" | "#" }> = {
  0: { degree: 1, accidental: "" },
  1: { degree: 2, accidental: "b" },
  2: { degree: 2, accidental: "" },
  3: { degree: 3, accidental: "b" },
  4: { degree: 3, accidental: "" },
  5: { degree: 4, accidental: "" },
  6: { degree: 4, accidental: "#" },
  7: { degree: 5, accidental: "" },
  8: { degree: 6, accidental: "b" },
  9: { degree: 6, accidental: "" },
  10: { degree: 7, accidental: "b" },
  11: { degree: 7, accidental: "" },
};

const ROMAN_TO_DEGREE: Record<string, number> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
};

export interface TargetDegree {
  degree: number;
  accidental?: "b" | "#";
}

export function parseNashvilleProgressionQuery(input: string): TargetDegree[] {
  const cleaned = input.trim();
  if (!cleaned) return [];
  const rawTokens = cleaned.split(/[\s,\-–—>|]+/).filter(Boolean);
  const targets: TargetDegree[] = [];

  for (const raw of rawTokens) {
    const token = raw.trim();
    // Support compact numpad entry without spaces (e.g. "4536" -> 4, 5, 3, 6)
    if (/^[1-7]{2,}$/.test(token)) {
      for (const ch of token) {
        targets.push({ degree: Number(ch) });
      }
      continue;
    }
    const numMatch = token.match(/^([#b♭♯])?([1-7])/i);
    if (numMatch) {
      const acc = numMatch[1] === "b" || numMatch[1] === "♭" ? "b" : numMatch[1] === "#" || numMatch[1] === "♯" ? "#" : undefined;
      targets.push({ degree: Number(numMatch[2]), accidental: acc });
      continue;
    }
    const romanMatch = token.match(/^([#b♭♯])?(vii|vi|iv|iii|ii|v|i)/i);
    if (romanMatch) {
      const acc = romanMatch[1] === "b" || romanMatch[1] === "♭" ? "b" : romanMatch[1] === "#" || romanMatch[1] === "♯" ? "#" : undefined;
      const deg = ROMAN_TO_DEGREE[romanMatch[2].toLowerCase()];
      if (deg) targets.push({ degree: deg, accidental: acc });
    }
  }
  return targets;
}

function getKeyRootIndex(keyStr: string): number {
  const clean = keyStr.trim();
  const match = clean.match(/^([A-G][#b]?)(m)?/i);
  if (!match) return -1;
  const note = match[1].charAt(0).toUpperCase() + (match[1].slice(1) || "");
  const isMinor = Boolean(match[2]);
  const idx = CHROMATIC_SCALE.indexOf(normalizeKeyNote(note));
  if (idx < 0) return -1;
  // Relative major tonic for minor keys so Nashville 1-7 aligns with major scale degrees
  return isMinor ? (idx + 3) % 12 : idx;
}

function chordToDegreeCandidates(chordToken: string, keyRootIdx: number): Array<{ degree: number; accidental: "" | "b" | "#" }> {
  const candidates: Array<{ degree: number; accidental: "" | "b" | "#" }> = [];
  const parts = chordToken.split("/");
  for (const part of parts) {
    const m = part.trim().match(/^([A-G][#b]?)/);
    if (!m) continue;
    const noteIdx = CHROMATIC_SCALE.indexOf(normalizeKeyNote(m[1]));
    if (noteIdx < 0) continue;
    const diff = (noteIdx - keyRootIdx + 12) % 12;
    const mapped = SEMITONE_TO_NASHVILLE[diff];
    if (mapped) candidates.push(mapped);
  }
  return candidates;
}

function matchesTarget(
  candidates: Array<{ degree: number; accidental: "" | "b" | "#" }>,
  target: TargetDegree,
): boolean {
  return candidates.some((c) => {
    if (c.degree !== target.degree) return false;
    if (target.accidental) return c.accidental === target.accidental;
    return true;
  });
}

function parseChordProSections(content: string): Array<{ name: string; lines: string[] }> {
  const sections: Array<{ name: string; lines: string[] }> = [];
  let current: { name: string; lines: string[] } = { name: "Song", lines: [] };

  const rawLines = content.split(/\r?\n/);
  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // {comment: Chorus} or {c: Verse 1} or {start_of_chorus: Chorus}
    const directiveHeader = trimmed.match(/^\{(?:c|comment|soc|start_of_chorus|sov|start_of_verse|sob|start_of_bridge)\s*:\s*([^}]+)\}$/i);
    if (directiveHeader) {
      if (current.lines.length > 0) sections.push(current);
      current = { name: directiveHeader[1].trim(), lines: [] };
      continue;
    }

    // Ignore other metadata directives like {title: ...}, {key: ...}
    if (/^\{[^}]+\}$/.test(trimmed)) continue;

    // Plain section headers like "Chorus:" or "[Verse 1]"
    const bracketHeader = trimmed.match(/^\[(intro|verse(?:\s*\d+)?|pre-?chorus(?:\s*\d+)?|chorus(?:\s*\d+)?|post-?chorus(?:\s*\d+)?|bridge(?:\s*\d+)?|tag|outro|instrumental|interlude|refrain|ending)\]$/i);
    if (bracketHeader) {
      if (current.lines.length > 0) sections.push(current);
      current = { name: bracketHeader[1].trim(), lines: [] };
      continue;
    }

    const colonHeader = trimmed.match(/^(intro|verse(?:\s*\d+)?|pre-?chorus(?:\s*\d+)?|chorus(?:\s*\d+)?|post-?chorus(?:\s*\d+)?|bridge(?:\s*\d+)?|tag|outro|instrumental|interlude|refrain|ending)\s*:?$/i);
    if (colonHeader && !trimmed.includes("[")) {
      if (current.lines.length > 0) sections.push(current);
      current = { name: colonHeader[1].trim(), lines: [] };
      continue;
    }

    current.lines.push(rawLine);
  }

  if (current.lines.length > 0) sections.push(current);
  return sections;
}

export function findKeyProgressionInSong(
  chordproContent: string | undefined,
  songKey: string | undefined,
  queryInput: string,
): ProgressionMatch | null {
  if (!chordproContent || !songKey) return null;
  const targets = parseNashvilleProgressionQuery(queryInput);
  if (targets.length === 0) return null;

  const keyRootIdx = getKeyRootIndex(songKey);
  if (keyRootIdx < 0) return null;

  const sections = parseChordProSections(chordproContent);

  for (const section of sections) {
    const events: Array<{ lineNum: number; candidates: Array<{ degree: number; accidental: "" | "b" | "#" }>; primaryKey: string }> = [];

    section.lines.forEach((line, lineIdx) => {
      const chordRegex = /\[([^\]]+)\]/g;
      let match: RegExpExecArray | null;
      while ((match = chordRegex.exec(line)) !== null) {
        const candidates = chordToDegreeCandidates(match[1], keyRootIdx);
        if (candidates.length === 0) continue;
        const primaryKey = `${candidates[0].accidental}${candidates[0].degree}`;
        // Collapse consecutive identical chords so re-strumming doesn't break progression matching
        if (events.length > 0 && events[events.length - 1].primaryKey === primaryKey) {
          continue;
        }
        events.push({ lineNum: lineIdx + 1, candidates, primaryKey });
      }
    });

    if (events.length < targets.length) continue;

    // Scan for first occurrence allowing up to 1 passing chord between consecutive target degrees
    for (let startIdx = 0; startIdx < events.length; startIdx++) {
      if (!matchesTarget(events[startIdx].candidates, targets[0])) continue;

      let cursor = startIdx;
      let matchedAll = true;
      for (let t = 1; t < targets.length; t++) {
        let foundNext = -1;
        // Allow immediate next chord (offset 1) or 1 passing chord in between (offset 2)
        for (let step = 1; step <= 2; step++) {
          const probe = cursor + step;
          if (probe >= events.length) break;
          if (matchesTarget(events[probe].candidates, targets[t])) {
            foundNext = probe;
            break;
          }
        }
        if (foundNext === -1) {
          matchedAll = false;
          break;
        }
        cursor = foundNext;
      }

      if (matchedAll) {
        const startLine = events[startIdx].lineNum;
        const endLine = events[cursor].lineNum;
        const lineRange = startLine === endLine ? `${startLine}` : `${startLine}-${endLine}`;
        return {
          sectionName: section.name,
          startLine,
          endLine,
          label: `${section.name} ${lineRange}`,
        };
      }
    }
  }

  return null;
}
