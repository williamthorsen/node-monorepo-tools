import { isRecord, UserError } from '@williamthorsen/nmr-core';

import { isHookName } from './helpers/isHookName.ts';
import { isWatchCommand } from './watch-commands.ts';

/** The shortest limit that `timeLimits` accepts, which keeps every limit legible at the verdict's resolution. */
const MIN_TIME_LIMIT_SECONDS = 1;

/**
 * Validates and extracts the `timeLimits` field from the raw config object.
 *
 * A limit on a hook or a watch command could never take effect, so each is rejected rather than left inert: A hook
 * runs inside the chain of the command that it wraps, and a watch command runs until it is stopped.
 */
export function validateTimeLimitsField(
  value: Record<string, unknown>,
  configPath: string,
): Record<string, number> | undefined {
  const timeLimits: unknown = value['timeLimits'];
  if (timeLimits === undefined) {
    return undefined;
  }
  if (!isRecord(timeLimits)) {
    throw new UserError(`Invalid nmr config at ${configPath}: \`timeLimits\` must be an object`);
  }

  const limits: Record<string, number> = {};
  for (const [command, seconds] of Object.entries(timeLimits)) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < MIN_TIME_LIMIT_SECONDS) {
      throw new UserError(
        `Invalid nmr config at ${configPath}: \`timeLimits.${command}\` must be a number of seconds, at least ` +
          `${MIN_TIME_LIMIT_SECONDS}`,
      );
    }
    if (isHookName(command)) {
      throw new UserError(
        `Invalid nmr config at ${configPath}: \`timeLimits.${command}\` names a hook, which runs inside the chain ` +
          'of the command that it wraps: Set the limit on that command.',
      );
    }
    if (isWatchCommand(command)) {
      throw new UserError(
        `Invalid nmr config at ${configPath}: \`timeLimits.${command}\` names a watch command, which runs until ` +
          'it is stopped and cannot take a limit.',
      );
    }
    limits[command] = seconds;
  }

  return limits;
}
