import { describe, expect, it } from 'vitest';

import { isRecord } from '../packages/nmr-core/src/portable/isRecord.ts';
import { listReusableWorkflows, readReusableWorkflow } from '../test-utils/workflows.ts';

/** The caller's `CI_RUNS_ON`, falling back to a GitHub-hosted runner. */
const RUNNER_VALUE = `vars.CI_RUNS_ON || 'ubuntu-latest'`;

/**
 * The runner selection that every reusable-workflow job but the hosted-only ones uses. A value that opens with `[`,
 * `{`, or `"` is JSON; any other is one label, which `toJSON` quotes so that `fromJSON` reads every form.
 */
const CALLER_RUNNER =
  `\${{ fromJSON((startsWith(${RUNNER_VALUE}, '[') || startsWith(${RUNNER_VALUE}, '{') || ` +
  `startsWith(${RUNNER_VALUE}, '"')) && (${RUNNER_VALUE}) || toJSON(${RUNNER_VALUE})) }}`;

/** The jobs, by workflow, that must stay on a GitHub-hosted runner whatever the caller sets. */
const HOSTED_ONLY_JOBS: Record<string, string[]> = { publish: ['publish'] };

describe('reusable workflows take their runner from the caller', () => {
  it.each(listReusableWorkflows())('%s.reusable.yaml', (name) => {
    const runners = collectRunners(readReusableWorkflow(name), (jobId) => !HOSTED_ONLY_JOBS[name]?.includes(jobId));

    expect(runners, 'the workflow declares a runner').not.toHaveLength(0);
    for (const runner of runners) {
      expect(runner, "select the runner with the caller's `CI_RUNS_ON` variable").toBe(CALLER_RUNNER);
    }
  });
});

describe('hosted-only jobs stay on a GitHub-hosted runner', () => {
  it.each(Object.entries(HOSTED_ONLY_JOBS))('%s.reusable.yaml', (name, jobIds) => {
    const runners = collectRunners(readReusableWorkflow(name), (jobId) => jobIds.includes(jobId));

    expect(runners).toHaveLength(jobIds.length);
    for (const runner of runners) {
      expect(runner, 'npm generates provenance only on GitHub-hosted runners').toBe('ubuntu-latest');
    }
  });
});

// region | Helpers

/** Collects the `runs-on` value of every job that declares one and whose id the predicate accepts. */
function collectRunners(workflow: Record<string, unknown>, includesJob: (jobId: string) => boolean): unknown[] {
  const jobs = workflow['jobs'];
  if (!isRecord(jobs)) return [];
  return Object.entries(jobs)
    .filter(([jobId]) => includesJob(jobId))
    .map(([, job]) => (isRecord(job) ? job['runs-on'] : undefined))
    .filter((runner) => runner !== undefined);
}

// endregion | Helpers
