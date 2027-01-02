// Server-owned reel policy: configuration is validated at startup and constrained
// to the existing short-video envelope; no client duration or audience override.
export const MIN_REEL_MS = 3000;
export const MAX_REEL_MS = 60000;
export function reelLimits(env = process.env) {
  const parse = (value, fallback) => {
    if (value === undefined || value === '') return fallback;
    if (typeof value !== 'string' || !/^\d{1,2}$/.test(value)) throw new Error('Reel duration limits must be whole seconds');
    const ms = Number(value)*1000;
    if (ms < 1000 || ms > MAX_REEL_MS) throw new Error('Reel duration limits must be 1–60 seconds');
    return ms;
  };
  const minMs = parse(env.REEL_MIN_SECONDS, MIN_REEL_MS);
  const maxMs = parse(env.REEL_MAX_SECONDS, MAX_REEL_MS);
  if (minMs > maxMs) throw new Error('Reel minimum duration cannot exceed maximum');
  return {minMs,maxMs};
}
export const reelDurationAllowed = (ms,limits) => Number.isSafeInteger(ms) && ms >= limits.minMs && ms <= limits.maxMs;
