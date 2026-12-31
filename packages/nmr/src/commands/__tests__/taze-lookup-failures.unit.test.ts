import path from 'node:path';
import { PassThrough } from 'node:stream';

import { describe, expect, it } from 'vitest';

import type { NodePinFailure } from '../node-pin.ts';
import { type RegistryCheck, runTaze, type RunTazeOptions } from '../taze.ts';

const REGISTRY = 'https://registry.example.test/';

const INDEX_FAILURE: NodePinFailure = {
  status: 'failed',
  path: '.tool-versions',
  pin: '24.22.1',
  reason: 'index-unreachable',
  detail: 'https://nodejs.org/dist/index.json is unreachable (fetch failed)',
};

describe('runTaze when a lookup fails', () => {
  it('checks the pin, then the registry, then runs the passes', async () => {
    const events: string[] = [];

    await run([], {
      checkNodePin: () => {
        events.push('pin');
        return Promise.resolve([]);
      },
      checkRegistry: () => {
        events.push('registry');
        return reachable();
      },
      spawn: () => {
        events.push('pass');
        return { signal: null, status: 0 };
      },
    });

    expect(events).toStrictEqual(['pin', 'registry', 'pass']);
  });

  it('checks the registry of the config directory, with the invocation', async () => {
    const calls: Array<{ dir: string; args: readonly string[] }> = [];

    await run(['--cwd', 'some/dir'], {
      checkRegistry: (dir, args) => {
        calls.push({ dir, args });
        return reachable();
      },
    });

    expect(calls).toStrictEqual([{ dir: path.resolve('some/dir'), args: ['--cwd', 'some/dir'] }]);
  });

  it('fails without running a pass when the registry does not answer, naming it', async () => {
    let spawnCount = 0;

    const { exitCode, output } = await run([], {
      checkRegistry: () => Promise.resolve({ reachable: false, url: REGISTRY, detail: 'fetch failed (bad port)' }),
      spawn: () => {
        spawnCount++;
        return { signal: null, status: 0 };
      },
    });

    expect(exitCode).toBe(1);
    expect(spawnCount).toBe(0);
    expect(output).toContain(`Could not reach ${REGISTRY} for package versions (fetch failed (bad port))`);
  });

  it.each(['--help', '-h', '--version', '-v'])('does not check the registry under %s', async (flag) => {
    let checkCount = 0;

    await run([flag], {
      checkRegistry: () => {
        checkCount++;
        return reachable();
      },
    });

    expect(checkCount).toBe(0);
  });

  it('still checks the registry under --no-node-version', async () => {
    let checkCount = 0;

    await run(['--no-node-version'], {
      checkRegistry: () => {
        checkCount++;
        return reachable();
      },
    });

    expect(checkCount).toBe(1);
  });

  it('runs every pass, then fails, when a Node release lookup fails', async () => {
    let spawnCount = 0;

    const { exitCode, output } = await run([], {
      checkNodePin: () => Promise.resolve([INDEX_FAILURE, { ...INDEX_FAILURE, path: 'b/.tool-versions' }]),
      loadConfig: () => Promise.resolve({ '@acme/*': 1 }),
      spawn: () => {
        spawnCount++;
        return { signal: null, status: 0 };
      },
    });

    expect(exitCode).toBe(1);
    expect(spawnCount).toBe(2);
    expect(output.split(INDEX_FAILURE.detail)).toHaveLength(2);
    expect(output).toContain(`Could not look up Node.js releases: ${INDEX_FAILURE.detail}`);
  });

  it("keeps taze's non-zero exit code over a Node release failure, still reporting the failure", async () => {
    const { exitCode, output } = await run([], {
      checkNodePin: () => Promise.resolve([INDEX_FAILURE]),
      spawn: () => ({ signal: null, status: 3 }),
    });

    expect(exitCode).toBe(3);
    expect(output).toContain('Could not look up Node.js releases');
  });
});

// region | Helpers

/** Returns a registry check that answers. */
function reachable(): Promise<RegistryCheck> {
  return Promise.resolve({ reachable: true, url: REGISTRY });
}

/** Runs `runTaze` with passing stubs for everything that `overrides` does not replace, capturing its stderr. */
async function run(args: string[], overrides: RunTazeOptions): Promise<{ exitCode: number; output: string }> {
  const chunks: string[] = [];
  const stderr = new PassThrough();
  stderr.on('data', (chunk: Buffer) => {
    chunks.push(chunk.toString());
  });

  const exitCode = await runTaze(args, {
    checkNodePin: () => Promise.resolve([]),
    runTrustStep: skipTrustStep,
    checkRegistry: reachable,
    loadConfig: () => Promise.resolve(undefined),
    resolveCliPath: () => '/fake/taze/cli.mjs',
    spawn: () => ({ signal: null, status: 0 }),
    stderr,
    ...overrides,
  });

  return { exitCode, output: chunks.join('') };
}

/** Stands in for the trust-policy check, so that a test does not run pnpm or reach the network. */
function skipTrustStep(): Promise<boolean> {
  return Promise.resolve(false);
}

// endregion | Helpers
