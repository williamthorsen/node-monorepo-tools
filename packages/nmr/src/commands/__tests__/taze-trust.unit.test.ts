import { PassThrough } from 'node:stream';

import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it } from 'vitest';

import { runTazeTrustStep } from '../taze-trust.ts';
import type { CheckTrustOptions, TrustCheckResult } from '../trust-check.ts';

const CLEAN: TrustCheckResult = { status: 'checked', violations: [], stale: [] };

describe(runTazeTrustStep, () => {
  it.each([
    [[], false, true],
    [['--write'], true, false],
    [['-w'], true, false],
    [['--install'], false, false],
    [['--interactive'], false, false],
  ])(
    'given %j, records exclusions: %s, and applies the passes to a scratch copy: %s',
    async (args, shouldWrite, prepares) => {
      const { calls } = await runStep(args, CLEAN);

      expect(calls).toStrictEqual([{ shouldWrite, prepares }]);
    },
  );

  it('reports the result under a heading and returns false', async () => {
    const { isFailed, output } = await runStep([], CLEAN);

    expect(isFailed).toBe(false);
    expect(output).toBe(
      'Trust policy check of the tree with the proposed upgrades applied:\n' +
        'No version in the tree would be refused by the trust policy.\n',
    );
  });

  it('reports a check that could not run, even under --silent, and returns true', async () => {
    const { isFailed, output } = await runStep(['--silent'], { status: 'failed', detail: 'pnpm exited 1' });

    expect(isFailed).toBe(true);
    expect(output).toContain('WARN: Could not check the trust policy: pnpm exited 1');
  });

  it.each([
    ['the policy is off', [], { status: 'off' }],
    ['the run is silent', ['--silent'], CLEAN],
  ] satisfies Array<[string, string[], TrustCheckResult]>)('prints nothing when %s', async (_case, args, result) => {
    const { output } = await runStep(args, result);

    expect(output).toBe('');
  });

  it('does not check a directory outside a pnpm workspace', async () => {
    const tree = disposeOnTestFinished(createTempTree({ 'package.json': '{}\n' }));
    let isCalled = false;

    const isFailed = await runTazeTrustStep({
      args: [],
      checkTrust: () => {
        isCalled = true;
        return Promise.resolve(CLEAN);
      },
      configDir: tree.dir,
      launchArgs: () => [],
      passes: [],
      stderr: new PassThrough(),
      style: 'plain',
    });

    expect({ isFailed, isCalled }).toStrictEqual({ isFailed: false, isCalled: false });
  });
});

// region | Helpers

/** Runs the step in a one-package workspace with a stubbed check, recording how the check was called. */
async function runStep(
  args: string[],
  result: TrustCheckResult,
): Promise<{ calls: Array<{ shouldWrite: boolean; prepares: boolean }>; isFailed: boolean; output: string }> {
  const tree = disposeOnTestFinished(
    createTempTree({ 'package.json': '{}\n', 'pnpm-workspace.yaml': 'trustPolicy: no-downgrade\n' }),
  );
  const calls: Array<{ shouldWrite: boolean; prepares: boolean }> = [];
  const stderr = new PassThrough();
  let output = '';
  stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));

  const isFailed = await runTazeTrustStep({
    args,
    checkTrust: (_root, options: CheckTrustOptions) => {
      calls.push({ shouldWrite: options.shouldWrite, prepares: options.prepare !== undefined });
      return Promise.resolve(result);
    },
    configDir: tree.dir,
    launchArgs: () => [],
    passes: [],
    stderr,
    style: 'plain',
  });
  return { calls, isFailed, output };
}

// endregion | Helpers
