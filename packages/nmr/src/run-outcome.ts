import type { StatedOutcome } from './stated-outcome.ts';
import type { VerdictOutcome } from './verdict.ts';

/**
 * Returns the outcome that a verdict reports for a command that ran here: a pass, with what the command stated about
 * itself, or a failure, with the limit when the run was stopped at it.
 */
export function composeRunOutcome(run: {
  durationMs: number;
  exitCode: number;
  isTimedOut: boolean | undefined;
  stated: StatedOutcome | undefined;
  timeLimitMs: number | undefined;
}): VerdictOutcome {
  const { durationMs, exitCode, isTimedOut, stated, timeLimitMs } = run;
  if (exitCode === 0) {
    return { outcome: 'passed', durationMs, ...(stated !== undefined && { stated }) };
  }

  return {
    outcome: 'failed',
    durationMs,
    exitCode,
    ...(isTimedOut === true && timeLimitMs !== undefined && { timeLimitMs }),
  };
}
