import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it, onTestFinished } from 'vitest';

import {
  startStubRegistry,
  type StubRegistry,
  TRUSTED_WITH_PROVENANCE,
  TRUSTED_WITHOUT_PROVENANCE,
} from '../test-utils/stub-registry.ts';
import { collectTrustViolations } from '../trust-scratch.ts';

const PACKAGE_COUNT = 23;

describe('collectTrustViolations, against the real pnpm', () => {
  it('reports every exact pin that downgrades, past the 20 entries that pnpm prints, without writing the repo', async () => {
    const names = Array.from({ length: PACKAGE_COUNT }, (_, index) => `pkg-${String(index).padStart(2, '0')}`);
    const registry = await useStubRegistry({
      ...Object.fromEntries(names.map((name) => [name, downgradingVersions()])),
      steady: {
        '1.0.0': { publishedAt: '2025-01-01T00:00:00.000Z', manifest: TRUSTED_WITH_PROVENANCE },
        '1.0.1': { publishedAt: '2025-02-01T00:00:00.000Z', manifest: TRUSTED_WITH_PROVENANCE },
      },
    });
    const files = buildWorkspace(registry.url, {
      dependencies: { ...Object.fromEntries(names.map((name) => [name, '1.0.1'])), steady: '1.0.1' },
    });
    const tree = disposeOnTestFinished(createTempTree(files));

    const outcome = await collectTrustViolations(tree.dir);

    expect(outcome).toStrictEqual({
      status: 'checked',
      violations: names.map((name) => ({ name, version: '1.0.1' })),
      resolved: expect.arrayContaining([{ name: 'steady', version: '1.0.1' }]),
    });
    for (const [file, content] of Object.entries(files)) expect(tree.read(file)).toBe(content);
    expect(tree.exists('pnpm-lock.yaml')).toBe(false);
  });

  it('reports nothing for a tree without a downgrade, and honors an existing exclusion', async () => {
    const registry = await useStubRegistry({ 'pkg-a': downgradingVersions() });
    const tree = disposeOnTestFinished(
      createTempTree(
        buildWorkspace(
          registry.url,
          { dependencies: { 'pkg-a': '1.0.1' } },
          "trustPolicyExclude:\n  - 'pkg-a@1.0.1'\n",
        ),
      ),
    );

    const outcome = await collectTrustViolations(tree.dir);

    expect(outcome).toMatchObject({ status: 'checked', violations: [] });
  });

  it('fails with pnpm’s message when the scratch copy cannot be resolved', async () => {
    const registry = await useStubRegistry({});
    const tree = disposeOnTestFinished(
      createTempTree(buildWorkspace(registry.url, { dependencies: { absent: '1.0.0' } })),
    );

    const outcome = await collectTrustViolations(tree.dir);

    expect(outcome).toMatchObject({ status: 'failed', detail: expect.stringContaining('could not resolve') });
  });
});

// region | Helpers

/** Builds the files of a one-package workspace that resolves from `registryUrl` under `trustPolicy: no-downgrade`. */
function buildWorkspace(
  registryUrl: string,
  manifest: Record<string, unknown>,
  extraSettings = '',
): Record<string, string> {
  return {
    '.npmrc': `registry=${registryUrl}\n`,
    'package.json': `${JSON.stringify({ name: 'fixture', private: true, ...manifest }, undefined, 2)}\n`,
    'pnpm-workspace.yaml': `trustPolicy: no-downgrade\nminimumReleaseAge: 0\n${extraSettings}`,
  };
}

/** Returns a release with provenance followed by one without it, which `no-downgrade` refuses. */
function downgradingVersions(): Record<string, { publishedAt: string; manifest: Record<string, unknown> }> {
  return {
    '1.0.0': { publishedAt: '2025-01-01T00:00:00.000Z', manifest: TRUSTED_WITH_PROVENANCE },
    '1.0.1': { publishedAt: '2025-02-01T00:00:00.000Z', manifest: TRUSTED_WITHOUT_PROVENANCE },
  };
}

/** Starts a stub registry that closes when the test finishes. */
async function useStubRegistry(...args: Parameters<typeof startStubRegistry>): Promise<StubRegistry> {
  const registry = await startStubRegistry(...args);
  onTestFinished(() => registry.close());
  return registry;
}

// endregion | Helpers
