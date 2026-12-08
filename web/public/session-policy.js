export const DEFAULT_SESSION_HOURS = 120;
export const DEFAULT_IDLE_MINUTES = 5 * 24 * 60;
export const IDLE_MINUTES = new Set([15, 30, 60, 120, 240, 480, DEFAULT_IDLE_MINUTES]);

export function normalizeIdleMinutes(value) {
  const minutes = Number(value);
  return IDLE_MINUTES.has(minutes) ? minutes : DEFAULT_IDLE_MINUTES;
}

export function idleDurationLabel(minutes) {
  return minutes >= 1440 ? `${minutes / 1440} days` : minutes >= 60 ? `${minutes / 60} hours` : `${minutes} minutes`;
}
