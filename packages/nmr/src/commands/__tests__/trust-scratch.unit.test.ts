import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it } from 'vitest';

import { collectTrustViolations, parseVerificationMessage, type PnpmRun } from '../trust-scratch.ts';

const DOWNGRADE = 'High-risk trust downgrade for "x" (possible package takeover)';

describe(parseVerificationMessage, () => {
  it('reads each entry of a single-code error, scoped names included', () => {
    const message = `installing dependencies: 2 lockfile entries failed verification:\n  @vercel/frameworks@3.35.2 ${DOWNGRADE}\n  plain@1.0.0-rc.1 ${DOWNGRADE}`;

    expect(parseVerificationMessage(message)).toStrictEqual({
      trust: [
        { name: '@vercel/frameworks', version: '3.35.2' },
        { name: 'plain', version: '1.0.0-rc.1' },
      ],
      other: [],
      omitted: 0,
    });
  });

  it('separates trust entries from other codes in a mixed-code error, and reads the truncation count', () => {
    const message = [
      '2 lockfile entries failed verification:',
      `  a@1.0.0 [TRUST_DOWNGRADE] ${DOWNGRADE}`,
      '  b@2.0.0 [TARBALL_URL_MISMATCH] has a tarball URL that does not match',
      '  …and 7 more',
    ].join('\n');

    expect(parseVerificationMessage(message)).toStrictEqual({
      trust: [{ name: 'a', version: '1.0.0' }],
      other: ['b@2.0.0 [TARBALL_URL_MISMATCH] has a tarball URL that does not match'],
      omitted: 7,
    });
  });

  it('returns undefined for any other error', () => {
    expect(parseVerificationMessage('ERR_PNPM_FETCH_404 GET http://x/absent: Not Found')).toBeUndefined();
  });
});

describe(collectTrustViolations, () => {
  it('fails rather than reporting a clean tree when pnpm reports a downgrade in a form that it cannot read', async () => {
    const tree = disposeOnTestFinished(createTempTree(WORKSPACE));
    const runs = [succeed(), fail('ERR_PNPM_TRUST_DOWNGRADE', 'a reworded message')];

    const outcome = await collectTrustViolations(tree.dir, {
      runPnpm: () => Promise.resolve(runs.shift() ?? succeed()),
    });

    expect(outcome).toMatchObject({ status: 'failed', detail: expect.stringContaining('a reworded message') });
  });

  it('fails, naming the entries, when pnpm refuses an entry for another reason', async () => {
    const tree = disposeOnTestFinished(createTempTree(WORKSPACE));
    const message = '1 lockfile entries failed verification:\n  b@2.0.0 [MISSING_TARBALL_INTEGRITY] lacks an integrity';
    const runs = [succeed(), fail('ERR_PNPM_LOCKFILE_RESOLUTION_VERIFICATION', message)];

    const outcome = await collectTrustViolations(tree.dir, {
      runPnpm: () => Promise.resolve(runs.shift() ?? succeed()),
    });

    expect(outcome).toMatchObject({ status: 'failed', detail: expect.stringContaining('b@2.0.0 [MISSING_TARBALL') });
  });

  it('fails rather than looping when a verification reports only versions that it already reported', async () => {
    const tree = disposeOnTestFinished(createTempTree(WORKSPACE));
    const message = `21 lockfile entries failed verification:\n  a@1.0.0 ${DOWNGRADE}\n  …and 20 more`;
    let verifications = 0;

    const outcome = await collectTrustViolations(tree.dir, {
      runPnpm: (args) => {
        if (args.includes('--frozen-lockfile')) verifications += 1;
        return Promise.resolve(
          args.includes('--frozen-lockfile') ? fail('ERR_PNPM_TRUST_DOWNGRADE', message) : succeed(),
        );
      },
    });

    expect(outcome).toMatchObject({ status: 'failed', detail: expect.stringContaining('already cover') });
    expect(verifications).toBe(2);
  });

  it('runs the preparation step on the scratch copy before resolving it', async () => {
    const tree = disposeOnTestFinished(createTempTree(WORKSPACE));
    const prepared: string[] = [];

    await collectTrustViolations(tree.dir, {
      prepare: (scratchRoot) => {
        prepared.push(scratchRoot);
        return Promise.resolve();
      },
      runPnpm: () => Promise.resolve(succeed()),
    });

    expect(prepared).toHaveLength(1);
    expect(prepared[0]).not.toBe(tree.dir);
  });
});

// region | Helpers

const WORKSPACE = {
  'package.json': '{ "name": "fixture", "private": true }\n',
  'pnpm-workspace.yaml': 'trustPolicy: no-downgrade\n',
};

/** Returns a failed pnpm run whose ndjson output on stderr contains one error record. */
function fail(code: string, message: string): PnpmRun {
  return { exitCode: 1, stdout: '', stderr: `${JSON.stringify({ name: 'pnpm', level: 'error', code, message })}\n` };
}

/** Returns a pnpm run that succeeded without output. */
function succeed(): PnpmRun {
  return { exitCode: 0, stdout: '', stderr: '' };
}

// endregion | Helpers
