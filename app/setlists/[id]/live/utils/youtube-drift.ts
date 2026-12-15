export interface YoutubeDriftState {
  startedAt: number;
  direction: number;
  lastSeekAt: number;
}

export function shouldCorrectYoutubeDrift(
  state: YoutubeDriftState,
  observedSeconds: number,
  expectedSeconds: number,
  nowMs: number,
): boolean {
  const driftSeconds = observedSeconds - expectedSeconds;
  const direction = Math.sign(driftSeconds);
  if (Math.abs(driftSeconds) <= 0.35) {
    state.startedAt = 0;
    state.direction = 0;
    return false;
  }
  if (direction !== state.direction || state.startedAt === 0) {
    state.direction = direction;
    state.startedAt = nowMs;
    return false;
  }
  if (
    Math.abs(driftSeconds) >= 0.65 &&
    nowMs - state.startedAt >= 2400 &&
    nowMs - state.lastSeekAt >= 5000
  ) {
    state.lastSeekAt = nowMs;
    state.startedAt = 0;
    state.direction = 0;
    return true;
  }
  return false;
}
