interface RecentOutputMessage {
  command: number;
  channel: number;
  number: number;
  sentAt: number;
}

const recentOutputs: RecentOutputMessage[] = [];
const ECHO_WINDOW_MS = 120;

export function recordMidiOutput(data: ArrayLike<number>): void {
  if (data.length < 3) return;
  const status = Number(data[0]);
  const command = status & 0xf0;
  if (![0x90, 0x80, 0xb0].includes(command)) return;
  const now = performance.now();
  for (let index = recentOutputs.length - 1; index >= 0; index--) {
    if (now - recentOutputs[index].sentAt > ECHO_WINDOW_MS) recentOutputs.splice(index, 1);
  }
  recentOutputs.push({
    command: command === 0x80 ? 0x90 : command,
    channel: status & 0x0f,
    number: Number(data[1]),
    sentAt: now,
  });
  if (recentOutputs.length > 64) recentOutputs.shift();
}

export function isMidiLoopback(data: ArrayLike<number>): boolean {
  if (data.length < 3) return false;
  const status = Number(data[0]);
  const command = status & 0xf0;
  const value = Number(data[2]);
  if (![0x90, 0x80, 0xb0].includes(command) || (value !== 0 && value !== 127)) return false;
  const normalizedCommand = command === 0x80 ? 0x90 : command;
  const now = performance.now();
  return recentOutputs.some((entry) =>
    entry.command === normalizedCommand &&
    entry.channel === (status & 0x0f) &&
    entry.number === Number(data[1]) &&
    now - entry.sentAt < ECHO_WINDOW_MS,
  );
}
