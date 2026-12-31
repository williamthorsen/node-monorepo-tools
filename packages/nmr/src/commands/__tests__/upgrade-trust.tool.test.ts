import { PassThrough } from 'node:stream';

import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it, onTestFinished } from 'vitest';

import { startStubRegistry, TRUSTED_WITH_PROVENANCE, TRUSTED_WITHOUT_PROVENANCE } from '../test-utils/stub-registry.ts';
import { collectTrustViolations } from '../trust-scratch.ts';
import { runUpgradeTrust } from '../upgrade-trust.ts';

describe('runUpgradeTrust, against the real pnpm', () => {
  it('reports, then records, the lesser downgrade, after which pnpm accepts the tree', async () => {
    const registry = await startStubRegistry({
      soft: {
        '1.0.0': { publishedAt: '2025-01-01T00:00:00.000Z', manifest: TRUSTED_WITH_PROVENANCE },
        '1.0.1': { publishedAt: '2025-02-01T00:00:00.000Z', manifest: TRUSTED_WITHOUT_PROVENANCE },
      },
      hard: {
        '1.0.0': { publishedAt: '2025-01-01T00:00:00.000Z', manifest: TRUSTED_WITH_PROVENANCE },
        '1.0.1': { publishedAt: '2025-02-01T00:00:00.000Z', manifest: { _npmUser: { name: 'stranger' } } },
      },
    });
    onTestFinished(() => registry.close());
    const tree = disposeOnTestFinished(
      createTempTree({
        '.npmrc': `registry=${registry.url}\n`,
        'package.json': `${JSON.stringify({ name: 'fixture', private: true, dependencies: { hard: '1.0.1', soft: '1.0.1' } })}\n`,
        'pnpm-workspace.yaml': 'trustPolicy: no-downgrade\nminimumReleaseAge: 0\n',
      }),
    );

    const report = await runCommand([], tree.dir);
    const write = await runCommand(['--write'], tree.dir);
    const after = await collectTrustViolations(tree.dir);

    expect(report.exitCode).toBe(1);
    expect(report.stderr).toContain('soft@1.0.1: lesser.');
    expect(report.stderr).toContain('hard@1.0.1: risky (no trusted publisher).');
    expect(write.exitCode).toBe(1);
    expect(tree.read('pnpm-workspace.yaml')).toContain("  - 'soft@1.0.1'\n");
    expect(tree.read('pnpm-workspace.yaml')).not.toContain('hard@1.0.1');
    expect(after).toMatchObject({ status: 'checked', violations: [{ name: 'hard', version: '1.0.1' }] });
  });
});

// region | Helpers

/** Runs the command in `cwd` and captures its stderr. */
async function runCommand(argv: string[], cwd: string): Promise<{ exitCode: number; stderr: string }> {
  const stderr = new PassThrough();
  let text = '';
  stderr.on('data', (chunk: Buffer) => (text += chunk.toString()));
  const exitCode = await runUpgradeTrust(argv, cwd, { stderr, stderrStyle: 'plain', stdout: new PassThrough() });
  return { exitCode, stderr: text };
}

// endregion | Helpers
