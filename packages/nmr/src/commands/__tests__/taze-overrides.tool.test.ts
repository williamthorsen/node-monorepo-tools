import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { InheritedOutcome } from '../spawn-inherited.ts';
import { runTaze } from '../taze.ts';

const WORKSPACE_MANIFEST = [
  'packages: []',
  'overrides:',
  "  'eslint-plugin-react>eslint': 9.0.0",
  "  'eslint-plugin-react>eslint:peer': '>=17'",
  '',
].join('\n');

describe('runTaze with pnpm overrides, against the real taze', () => {
  let fixtureDir: string;

  beforeEach(() => {
    fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nmr-taze-overrides-'));
    fs.writeFileSync(path.join(fixtureDir, 'package.json'), '{ "name": "fixture", "private": true }\n');
    fs.writeFileSync(path.join(fixtureDir, 'pnpm-workspace.yaml'), WORKSPACE_MANIFEST);
  });

  afterEach(() => {
    fs.rmSync(fixtureDir, { force: true, recursive: true });
  });

  it('skips the keys that taze cannot resolve and keeps a :peer value as written under --write', async () => {
    let output = '';

    const exitCode = await runTaze(['--cwd', fixtureDir, '--write'], {
      checkNodePin: () => Promise.resolve(),
      // The shared setup fails a test whose child writes to the worker's streams, so the child's are piped.
      spawn: (file, args): InheritedOutcome => {
        const result = spawnSync(file, args, { encoding: 'utf8' });
        output += result.stdout + result.stderr;
        return { error: result.error, signal: result.signal, status: result.status };
      },
      stderr: new PassThrough(),
    });

    expect(output).not.toContain('Invalid package name');
    expect(exitCode).toBe(0);
    expect(fs.readFileSync(path.join(fixtureDir, 'pnpm-workspace.yaml'), 'utf8')).toBe(WORKSPACE_MANIFEST);
  });
});
