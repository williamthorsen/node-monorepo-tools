import { PassThrough } from 'node:stream';

import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it } from 'vitest';

import type { PnpmTrustConfig } from '../trust-check.ts';
import type { TrustScratchOutcome } from '../trust-scratch.ts';
import { runUpgradeTrust, type RunUpgradeTrustOptions } from '../upgrade-trust.ts';

const NOW = new Date('2026-12-31T12:00:00Z');

const WORKSPACE = "packages: []\ntrustPolicy: no-downgrade\ntrustPolicyExclude:\n  - 'gone@1.0.0'\n";

const CONFIG: PnpmTrustConfig = {
  registries: { default: 'https://registry.example.test/', scopes: { '@private': 'https://private.example.test/' } },
  trustPolicy: 'no-downgrade',
  trustPolicyExcludePrune: undefined,
  version: '12.31.0',
};

const PROVENANCE = { attestations: { provenance: {} } };
const PUBLISHER = (id: string) => ({ name: 'GitHub Actions', trustedPublisher: { id: 'github', oidcConfigId: id } });

/** A packument in which 1.0.1 drops provenance and keeps everything else: a lesser downgrade. */
const LESSER = packument({
  '1.0.0': { _npmUser: PUBLISHER('oidc:a'), dist: PROVENANCE },
  '1.0.1': { _npmUser: PUBLISHER('oidc:a') },
});

/** A packument in which 1.0.1 drops the trusted publisher: a risky downgrade. */
const RISKY = packument({
  '1.0.0': { _npmUser: PUBLISHER('oidc:a'), dist: PROVENANCE },
  '1.0.1': { _npmUser: { name: 'someone' } },
});

describe(runUpgradeTrust, () => {
  it('reports each refused version with its class and exits 1, leaving the workspace unchanged', async () => {
    const tree = disposeOnTestFinished(createTempTree({ 'package.json': '{}\n', 'pnpm-workspace.yaml': WORKSPACE }));

    const run = await runCommand([], tree.dir, {
      fetchPackument: (name) => Promise.resolve(name === 'soft' ? LESSER : RISKY),
    });

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('soft@1.0.1: lesser. Earlier releases had trusted publisher with provenance');
    expect(run.stderr).toContain('hard@1.0.1: risky (no trusted publisher).');
    expect(run.stderr).toContain("trustPolicyExclude entry 'gone@1.0.0' matches no version in the tree.");
    expect(run.stderr).toContain('2 versions would be refused: 1 lesser, 1 risky.');
    expect(run.stderr).toContain('Run with --write to record the lesser ones in trustPolicyExclude.');
    expect(tree.read('pnpm-workspace.yaml')).toBe(WORKSPACE);
  });

  it('records only the lesser version under --write, and exits 1 while the risky one remains', async () => {
    const tree = disposeOnTestFinished(createTempTree({ 'package.json': '{}\n', 'pnpm-workspace.yaml': WORKSPACE }));

    const run = await runCommand(['--write'], tree.dir, {
      fetchPackument: (name) => Promise.resolve(name === 'soft' ? LESSER : RISKY),
    });

    expect(run.exitCode).toBe(1);
    expect(tree.read('pnpm-workspace.yaml')).toBe(
      `${WORKSPACE}  # earlier releases had trusted publisher with provenance, this one no trust evidence; trusted ` +
        'publisher present; repository and maintainers unchanged; no install scripts (reviewed by nmr upgrade:trust, ' +
        "2026-12-31)\n  - 'soft@1.0.1'\n",
    );
    expect(run.stderr).toContain('Recorded in trustPolicyExclude.');
  });

  it('exits 0 when --write records every refused version', async () => {
    const tree = disposeOnTestFinished(createTempTree({ 'package.json': '{}\n', 'pnpm-workspace.yaml': WORKSPACE }));

    const run = await runCommand(['--write'], tree.dir, {
      collect: () => Promise.resolve(checked([{ name: 'soft', version: '1.0.1' }])),
      fetchPackument: () => Promise.resolve(LESSER),
    });

    expect(run.exitCode).toBe(0);
  });

  it('classifies a version whose packument cannot be read as risky, and reads a scoped one from its registry', async () => {
    const tree = disposeOnTestFinished(createTempTree({ 'package.json': '{}\n', 'pnpm-workspace.yaml': WORKSPACE }));
    const registries: string[] = [];

    const run = await runCommand(['--json'], tree.dir, {
      collect: () => Promise.resolve(checked([{ name: '@private/tool', version: '2.0.0' }])),
      fetchPackument: (_name, registry) => {
        registries.push(registry);
        return Promise.reject(new Error('HTTP 401'));
      },
    });

    expect(run.exitCode).toBe(1);
    expect(registries).toStrictEqual(['https://private.example.test/']);
    expect(JSON.parse(run.stdout)).toMatchObject({
      status: 'checked',
      violations: [{ name: '@private/tool', status: 'unavailable', class: 'risky', isRecorded: false }],
    });
    expect(run.stderr).toBe('');
  });

  it.each([
    ['the trust policy is off', { ...CONFIG, trustPolicy: 'off' }, 0, 'trustPolicy is not no-downgrade'],
    ['pnpm is older than the floor', { ...CONFIG, version: '12.14.2' }, 3, 'is older than 12.15.0'],
  ])('exits %#: %s', async (_case, config, exitCode, message) => {
    const tree = disposeOnTestFinished(createTempTree({ 'package.json': '{}\n', 'pnpm-workspace.yaml': WORKSPACE }));

    const run = await runCommand([], tree.dir, { readConfig: () => Promise.resolve(config) });

    expect(run.exitCode).toBe(exitCode);
    expect(run.stderr).toContain(message);
  });

  it('exits 3 with a warning when the scratch resolution fails', async () => {
    const tree = disposeOnTestFinished(createTempTree({ 'package.json': '{}\n', 'pnpm-workspace.yaml': WORKSPACE }));

    const run = await runCommand([], tree.dir, {
      collect: () => Promise.resolve({ status: 'failed', detail: 'pnpm could not resolve the scratch copy' }),
    });

    expect(run.exitCode).toBe(3);
    expect(run.stderr).toContain('WARN: Could not check the trust policy: pnpm could not resolve the scratch copy');
  });
});

// region | Helpers

/** Returns a scratch outcome that lists `violations` and resolves them alone. */
function checked(violations: Array<{ name: string; version: string }>): TrustScratchOutcome {
  return { status: 'checked', violations, resolved: violations };
}

/** Builds a packument whose versions were published a month apart, in the order given. */
function packument(versions: Record<string, Record<string, unknown>>): Record<string, unknown> {
  const entries = Object.entries(versions);
  return {
    time: Object.fromEntries(entries.map(([version], index) => [version, `2026-0${index + 1}-01T00:00:00.000Z`])),
    versions: Object.fromEntries(entries.map(([version, manifest]) => [version, { version, ...manifest }])),
  };
}

/** Runs the command with injected collaborators and captures what it writes. */
async function runCommand(
  argv: string[],
  cwd: string,
  options: RunUpgradeTrustOptions,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const chunks = { stdout: '', stderr: '' };
  stdout.on('data', (chunk: Buffer) => (chunks.stdout += chunk.toString()));
  stderr.on('data', (chunk: Buffer) => (chunks.stderr += chunk.toString()));

  const exitCode = await runUpgradeTrust(argv, cwd, {
    collect: () =>
      Promise.resolve(
        checked([
          { name: 'hard', version: '1.0.1' },
          { name: 'soft', version: '1.0.1' },
        ]),
      ),
    now: NOW,
    readConfig: () => Promise.resolve(CONFIG),
    stderrStyle: 'plain',
    ...options,
    stdout,
    stderr,
  });
  return { exitCode, ...chunks };
}

// endregion | Helpers
