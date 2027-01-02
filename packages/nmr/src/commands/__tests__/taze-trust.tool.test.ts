import { PassThrough } from 'node:stream';

import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it, onTestFinished } from 'vitest';

import { runTaze } from '../taze.ts';
import { startStubRegistry, TRUSTED_WITH_PROVENANCE, TRUSTED_WITHOUT_PROVENANCE } from '../test-utils/stub-registry.ts';

describe('runTaze trust step, against the real taze and pnpm', () => {
  it('reports a proposed upgrade that the trust policy would refuse, without writing the repo', async () => {
    const registry = await startStubRegistry({
      soft: {
        '1.0.0': { publishedAt: '2025-01-01T00:00:00.000Z', manifest: TRUSTED_WITH_PROVENANCE },
        '1.0.1': { publishedAt: '2025-02-01T00:00:00.000Z', manifest: TRUSTED_WITHOUT_PROVENANCE },
      },
    });
    onTestFinished(() => registry.close());
    const manifest = `${JSON.stringify({ name: 'fixture', private: true, dependencies: { soft: '1.0.0' } })}\n`;
    const tree = disposeOnTestFinished(
      createTempTree({
        '.npmrc': `registry=${registry.url}\n`,
        'package.json': manifest,
        'pnpm-workspace.yaml': 'trustPolicy: no-downgrade\nminimumReleaseAge: 0\n',
      }),
    );
    const stderr = new PassThrough();
    let output = '';
    stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));

    const exitCode = await runTaze(['--cwd', tree.dir, '--include-locked', '--no-github-actions'], {
      checkNodePin: () => Promise.resolve([]),
      checkRegistry: () => Promise.resolve({ reachable: true, url: registry.url }),
      // The report pass's spawn would block the event loop on which the stub registry answers, and the step's own
      // passes in the scratch copy are the ones under test.
      spawn: () => ({ signal: null, status: 0 }),
      stderr,
    });

    expect(output).toContain('Trust policy check of the tree with the proposed upgrades applied:');
    expect(output).toContain('soft@1.0.1: lesser.');
    expect(exitCode).toBe(0);
    expect(tree.read('package.json')).toBe(manifest);
  });

  it.each([
    {
      configFile: 'taze.config.ts',
      config:
        "import { listExcludes } from './scripts/lib/excludes.ts';\n\nexport default { exclude: listExcludes() };\n",
      module: "export function listExcludes(): string[] {\n  return ['unrelated'];\n}\n",
      moduleFile: 'scripts/lib/excludes.ts',
    },
    {
      configFile: 'taze.config.cjs',
      config:
        "const { listExcludes } = require('./scripts/lib/excludes.cjs');\n\nmodule.exports = { exclude: listExcludes() };\n",
      module: "exports.listExcludes = () => ['unrelated'];\n",
      moduleFile: 'scripts/lib/excludes.cjs',
    },
  ])(
    'checks the proposed tree when $configFile imports a local module',
    async ({ config, configFile, module, moduleFile }) => {
      const registry = await startStubRegistry({
        soft: {
          '1.0.0': { publishedAt: '2025-01-01T00:00:00.000Z', manifest: TRUSTED_WITH_PROVENANCE },
          '1.0.1': { publishedAt: '2025-02-01T00:00:00.000Z', manifest: TRUSTED_WITHOUT_PROVENANCE },
        },
      });
      onTestFinished(() => registry.close());
      const manifest = `${JSON.stringify({ name: 'fixture', private: true, dependencies: { soft: '1.0.0' } })}\n`;
      const tree = disposeOnTestFinished(
        createTempTree({
          '.npmrc': `registry=${registry.url}\n`,
          'package.json': manifest,
          'pnpm-workspace.yaml': 'trustPolicy: no-downgrade\nminimumReleaseAge: 0\n',
          [configFile]: config,
          [moduleFile]: module,
        }),
      );
      const stderr = new PassThrough();
      let output = '';
      stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));

      const exitCode = await runTaze(['--cwd', tree.dir, '--include-locked', '--no-github-actions'], {
        checkNodePin: () => Promise.resolve([]),
        checkRegistry: () => Promise.resolve({ reachable: true, url: registry.url }),
        spawn: () => ({ signal: null, status: 0 }),
        stderr,
      });

      expect(output).toContain('soft@1.0.1: lesser.');
      expect(exitCode).toBe(0);
      expect(tree.read('package.json')).toBe(manifest);
    },
  );
});
