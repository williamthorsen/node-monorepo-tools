import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

import { createTempTree, type TempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { makeFixture } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it as baseIt } from 'vitest';

import { TIMED_OUT_EXIT_CODE } from '../runner.ts';
import { runNmr } from '../test-utils/nmr-bin-harness.ts';

const it = baseIt.extend(
  'tree',
  makeFixture(() => createTempTree({}, { prefix: 'nmr-time-limit-' })),
);

describe.skipIf(process.platform === 'win32')('a command with a time limit', () => {
  it('is stopped with the process that it started and reported as timed out', async ({ tree }) => {
    const pidFile = tree.resolve('inner.pid');
    // The inner shell ignores SIGTERM, so only the stop's SIGKILL to the process group ends it.
    writeMonorepo(tree, {
      rootScripts: { hang: `sh -c 'trap "" TERM; echo $$ > ${pidFile}; while :; do sleep 0.1; done' & wait` },
      timeLimits: { hang: 1 },
    });

    const { exitCode, stdout } = await runNmr('hang', { cwd: tree.dir, env: { NMR_OUTPUT_STYLE: 'plain' } });

    expect(exitCode).toBe(TIMED_OUT_EXIT_CODE);
    expect(stdout).toMatch(/^FAIL [^:]+: hang: timed out after 1s$/m);
    await expect(isStillAliveAfterKill(Number.parseInt(tree.read('inner.pid'), 10))).resolves.toBe(false);
  }, 30_000);

  it('runs as before when it finishes within its limit', async ({ tree }) => {
    writeMonorepo(tree, { rootScripts: { quick: 'true' }, timeLimits: { quick: 30 } });

    const { exitCode, stdout } = await runNmr('quick', { cwd: tree.dir, env: { NMR_OUTPUT_STYLE: 'plain' } });

    expect(exitCode).toBe(0);
    expect(stdout).toMatch(/^PASS [^:]+: quick: passed in /m);
  });
});

// region | Helpers

/** Reports whether a process can still be signalled. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Waits up to a second for a process that was sent SIGKILL to disappear, and reports whether it is still there. */
async function isStillAliveAfterKill(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (!isAlive(pid)) return false;
    // eslint-disable-next-line sky-pilot/no-real-time-sleep -- a real process exits on the kernel's clock
    await delay(50);
  }
  return isAlive(pid);
}

/** Writes a monorepo root whose nmr config is `config`. */
function writeMonorepo(tree: TempTree, config: Record<string, unknown>): void {
  tree.write('pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
  tree.write('package.json', JSON.stringify({ name: 'time-limit-root', private: true }));
  tree.write('.config/nmr.config.ts', `export default ${JSON.stringify(config)};\n`);
}

// endregion | Helpers
