import type { NmrConfig } from './types.ts';

/** Converts a limit in the config's seconds to the milliseconds that a run and a verdict read. */
const MILLISECONDS_PER_SECOND = 1000;

/** Returns the time limit that the config sets for a command, in milliseconds, or `undefined` when it sets none. */
export function readTimeLimitMs(config: NmrConfig, command: string): number | undefined {
  const seconds = config.timeLimits?.[command];

  return seconds === undefined ? undefined : seconds * MILLISECONDS_PER_SECOND;
}
