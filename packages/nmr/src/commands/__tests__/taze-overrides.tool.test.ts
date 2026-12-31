import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';

import { createTempTree, type TempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { beforeEach, describe, expect, it } from 'vitest';

import type { InheritedOutcome } from '../spawn-inherited.ts';
import { runTaze } from '../taze.ts';

const WORKSPACE_MANIFEST = [
  'packages: []',
  'overrides:',
  "  'eslint-plugin-react>eslint': ^8.0.0",
  "  'eslint-plugin-react>eslint:peer': '>=17'",
  '',
].join('\n');

describe('runTaze with pnpm overrides, against the real taze', () => {
  let tree: TempTree;

  beforeEach(() => {
    tree = disposeOnTestFinished(
      createTempTree(
        { 'package.json': '{ "name": "fixture", "private": true }\n', 'pnpm-workspace.yaml': WORKSPACE_MANIFEST },
        { prefix: 'nmr-taze-overrides-' },
      ),
    );
  });

  it('upgrades a > override key and keeps a :peer value as written under --write', async () => {
    let output = '';

    const exitCode = await runTaze(['--cwd', tree.dir, 'major', '--write'], {
      checkNodePin: () => Promise.resolve([]),
      runTrustStep: skipTrustStep,
      checkRegistry: () => Promise.resolve({ reachable: true, url: 'https://registry.npmjs.org/' }),
      // The shared setup fails a test whose child writes to the worker's streams, so the child's are piped.
      spawn: (file, args): InheritedOutcome => {
        const result = spawnSync(file, args, { encoding: 'utf8' });
        output += result.stdout + result.stderr;
        return { error: result.error, signal: result.signal, status: result.status };
      },
      stderr: new PassThrough(),
    });

    const manifest = fs.readFileSync(path.join(tree.dir, 'pnpm-workspace.yaml'), 'utf8');
    expect(output).not.toContain('Invalid package name');
    expect(output).toContain('eslint-plugin-react>eslint');
    expect(exitCode).toBe(0);
    expect(manifest).not.toContain("'eslint-plugin-react>eslint': ^8.0.0");
    expect(manifest).toContain("'eslint-plugin-react>eslint:peer': '>=17'");
  });
});

// region | Helpers

/** Stands in for the trust-policy check, so that a test does not run pnpm or reach the network. */
function skipTrustStep(): Promise<boolean> {
  return Promise.resolve(false);
}

// endregion | Helpers
