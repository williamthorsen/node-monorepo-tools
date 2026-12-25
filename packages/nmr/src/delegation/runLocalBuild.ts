import { startTimer } from '@williamthorsen/nmr-core';

import type { RunPlan } from '../invocation.ts';
import type { Step } from '../steps.ts';
import type { VerdictOutcome } from '../verdict.ts';

/**
 * Runs the repo's `build` here, undelegated, for a delegated plan whose chain builds: The host builds only its own
 * checkout, so without this run this machine's output would stay as an earlier tree left it. Returns the failure to
 * report when the build fails, and `undefined` when it passes or does not apply.
 */
export async function runLocalBuild(plan: RunPlan): Promise<{ exitCode: number; outcome: VerdictOutcome } | undefined> {
  if (plan.target.kind !== 'remote' || !plan.isBuildInChain) {
    return undefined;
  }

  const readElapsedMs = startTimer();
  const { exitCode } = await plan.invocation.runSteps(
    [LOCAL_BUILD_STEP],
    plan.invocation.context.monorepoRoot,
    plan.runOptions,
  );
  if (exitCode === 0) {
    return undefined;
  }

  return { exitCode, outcome: { outcome: 'failed', durationMs: readElapsedMs(), exitCode } };
}

// region | Helpers

/** The build that a delegated plan runs here; the flag keeps the build from following its parent to the host. */
const LOCAL_BUILD_STEP: Step = { kind: 'structural', argv: ['nmr', '--no-delegate', 'build'] };

// endregion | Helpers
