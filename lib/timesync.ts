export interface TimesyncSample {
  offset: number;
  roundTripTimeMs: number;
}

export function estimateClockOffset(samples: TimesyncSample[], sampleCount = 3): number | null {
  const valid = samples
    .filter((sample) =>
      Number.isFinite(sample.offset) &&
      Number.isFinite(sample.roundTripTimeMs) &&
      sample.roundTripTimeMs >= 0
    )
    .sort((a, b) => a.roundTripTimeMs - b.roundTripTimeMs)
    .slice(0, Math.max(1, sampleCount));

  if (valid.length === 0) return null;

  const offsets = valid.map((sample) => sample.offset).sort((a, b) => a - b);
  return offsets[Math.floor(offsets.length / 2)];
}

export function shouldHardAlignClock(driftMs: number, beatDurationMs = 600): boolean {
  return Math.abs(driftMs) >= Math.max(80, Math.min(250, beatDurationMs * 0.2));
}
