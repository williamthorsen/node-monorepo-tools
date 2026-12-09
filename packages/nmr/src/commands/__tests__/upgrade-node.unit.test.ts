import path from 'node:path';
import { PassThrough } from 'node:stream';

import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it } from 'vitest';

import type { NodePinSources } from '../node-pin.ts';
import { runUpgradeNode } from '../upgrade-node.ts';

const NOW = new Date('2026-10-29T12:00:00Z');

const RELEASES = [
  { version: 'v24.22.3', date: '2026-10-20' },
  { version: 'v24.22.2', date: '2026-10-10' },
  { version: 'v24.22.1', date: '2026-10-01' },
];

describe(runUpgradeNode, () => {
  it('exits 0 and states the pin and file when the pin is current', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.3\n' }));

    const run = await runCommand([], tree.dir);

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toContain('nodejs 24.22.3 in .tool-versions is current.');
    expect(run.stdout).toBe('');
  });

  it('exits 1 and leaves the file unchanged when an update is available', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.1\n' }));

    const run = await runCommand([], tree.dir);

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('nodejs 24.22.1 → 24.22.3 is available. Run with --write to update .tool-versions.');
    expect(tree.read('.tool-versions')).toBe('nodejs 24.22.1\n');
  });

  it('exits 0 after rewriting only the version under --write', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'python 3.13.1\nnodejs 24.22.1 # pin\n' }));

    const run = await runCommand(['--write'], tree.dir);

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toContain('Updated nodejs 24.22.1 → 24.22.3 in .tool-versions.');
    expect(tree.read('.tool-versions')).toBe('python 3.13.1\nnodejs 24.22.3 # pin\n');
  });

  it('exits 0 for a pin that is not a plain version', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs lts\n' }));

    const run = await runCommand([], tree.dir);

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toContain("Skipped the nodejs pin 'lts'");
  });

  it.each([
    ['the default file is missing', {}, {}],
    ['the file has no nodejs entry', { '.tool-versions': 'python 3.13.1\n' }, {}],
    [
      'the release index is unreachable',
      { '.tool-versions': 'nodejs 24.22.1\n' },
      { fetchReleases: () => Promise.reject(new Error('getaddrinfo ENOTFOUND')) },
    ],
    [
      'the node-build definitions cannot be read',
      { '.tool-versions': 'nodejs 24.22.1\n' },
      { isNodeBuildDefined: () => Promise.reject(new Error('HTTP 503')) },
    ],
  ] satisfies Array<[string, Record<string, string>, Partial<NodePinSources>]>)(
    'exits 3 with a warning when %s',
    async (_case, entries, sources) => {
      const tree = disposeOnTestFinished(createTempTree(entries));

      const run = await runCommand([], tree.dir, sources);

      expect(run.exitCode).toBe(3);
      expect(run.stderr).toContain('WARN: Could not check the nodejs pin');
    },
  );

  it('checks every file named by --file, once each, and exits with the worst status', async () => {
    const tree = disposeOnTestFinished(
      createTempTree({ 'a.tool-versions': 'nodejs 24.22.3\n', 'b.tool-versions': 'nodejs 24.22.1\n' }),
    );

    const run = await runCommand(
      ['--file', 'a.tool-versions', '--file', 'b.tool-versions', '--file', './a.tool-versions'],
      tree.dir,
    );

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain('nodejs 24.22.3 in a.tool-versions is current.');
    expect(run.stderr).toContain('Run with --write to update b.tool-versions.');
    expect(run.stderr.match(/a\.tool-versions/g)).toHaveLength(1);
  });

  it('lets a failed file outrank an available update, and still writes the other files under --write', async () => {
    const tree = disposeOnTestFinished(createTempTree({ 'b.tool-versions': 'nodejs 24.22.1\n' }));

    const run = await runCommand(['--write', '--file', 'missing.tool-versions', '--file', 'b.tool-versions'], tree.dir);

    expect(run.exitCode).toBe(3);
    expect(tree.read('b.tool-versions')).toBe('nodejs 24.22.3\n');
  });

  it('prints one JSON document on stdout, and nothing on stderr, under --json', async () => {
    const tree = disposeOnTestFinished(
      createTempTree({ 'a.tool-versions': 'nodejs 24.22.1\n', 'b.tool-versions': 'ruby 3.4.0\n' }),
    );

    const run = await runCommand(['--json', '--file', 'a.tool-versions', '--file', 'b.tool-versions'], tree.dir, {
      isNodeBuildDefined: (version) => Promise.resolve(version !== '24.22.3'),
    });

    expect(run.exitCode).toBe(3);
    expect(run.stderr).toBe('');
    expect(JSON.parse(run.stdout)).toStrictEqual({
      files: [
        {
          status: 'update-available',
          path: 'a.tool-versions',
          pin: '24.22.1',
          target: '24.22.2',
          heldBack: [{ version: '24.22.3', reason: 'node-build does not define it yet.' }],
        },
        {
          status: 'failed',
          path: 'b.tool-versions',
          reason: 'no-nodejs-entry',
          detail: 'b.tool-versions does not contain a nodejs entry',
        },
      ],
    });
  });

  it("holds back every file's release that the root config holds, reporting it with its reason", async () => {
    const tree = disposeOnTestFinished(
      createTempTree({
        ...holdingWorkspace('24.22.3', 'breaks the crash report'),
        '.tool-versions': 'nodejs 24.22.1\n',
        'machines/ci.tool-versions': 'nodejs 24.22.2\n',
      }),
    );

    const text = await runCommand(['--file', '.tool-versions', '--file', 'machines/ci.tool-versions'], tree.dir);
    const json = await runCommand(['--json', '--file', 'machines/ci.tool-versions'], tree.dir);

    expect(text.exitCode).toBe(1);
    expect(text.stderr).toContain('nodejs 24.22.1 → 24.22.2 is available');
    expect(text.stderr).toContain('nodejs 24.22.3 is held back: breaks the crash report');
    expect(text.stderr).toContain('nodejs 24.22.2 in machines/ci.tool-versions is current.');
    expect(json.exitCode).toBe(0);
    expect(JSON.parse(json.stdout)).toStrictEqual({
      files: [
        {
          status: 'current',
          path: 'machines/ci.tool-versions',
          pin: '24.22.2',
          heldBack: [{ version: '24.22.3', reason: 'breaks the crash report' }],
        },
      ],
    });
  });

  it('throws without checking any file when the root config is invalid', async () => {
    const tree = disposeOnTestFinished(
      createTempTree({ ...holdingWorkspace('24.22.3', ''), '.tool-versions': 'nodejs 24.22.1\n' }),
    );

    await expect(runCommand(['--json'], tree.dir)).rejects.toThrow('must be a non-empty string');
  });

  describe('with nodeVersionPin.files declared', () => {
    it('rewrites every declared file that is behind under --write, fetching the index and each definition once', async () => {
      const tree = disposeOnTestFinished(
        createTempTree({
          ...declaringWorkspace(['.tool-versions', 'machines/*/.tool-versions']),
          '.tool-versions': 'nodejs 24.22.1\n',
          'machines/a/.tool-versions': 'nodejs 24.22.2\n',
          'machines/b/.tool-versions': 'nodejs 24.22.3\n',
          'machines/c/.tool-versions': 'python 3.13.0\n',
        }),
      );
      const definitions: string[] = [];
      let releaseFetches = 0;

      const run = await runCommand(['--write'], tree.dir, {
        fetchReleases: () => {
          releaseFetches += 1;
          return Promise.resolve(RELEASES);
        },
        isNodeBuildDefined: (version) => {
          definitions.push(version);
          return Promise.resolve(true);
        },
      });

      expect(run.exitCode).toBe(0);
      expect(tree.read('.tool-versions')).toBe('nodejs 24.22.3\n');
      expect(tree.read('machines/a/.tool-versions')).toBe('nodejs 24.22.3\n');
      expect(run.stderr).toContain('nodejs 24.22.3 in machines/b/.tool-versions is current.');
      expect(run.stderr).not.toContain('machines/c');
      expect({ definitions, releaseFetches }).toStrictEqual({ definitions: ['24.22.3'], releaseFetches: 1 });
    });

    it('reports each declared file that is behind without --write, from a package directory too', async () => {
      const tree = disposeOnTestFinished(
        createTempTree({
          ...declaringWorkspace(['.tool-versions', 'machines/a/.tool-versions']),
          '.tool-versions': 'nodejs 24.22.1\n',
          'machines/a/.tool-versions': 'nodejs 24.22.2\n',
          'packages/p/package.json': '{ "name": "p" }\n',
        }),
      );

      const run = await runCommand([], path.join(tree.dir, 'packages/p'));

      expect(run.exitCode).toBe(1);
      expect(run.stderr).toContain('nodejs 24.22.1 → 24.22.3 is available. Run with --write to update .tool-versions.');
      expect(run.stderr).toContain('Run with --write to update machines/a/.tool-versions.');
      expect(tree.read('.tool-versions')).toBe('nodejs 24.22.1\n');
    });

    it.for([
      ['is missing', {}, 'missing-file'],
      ['lacks a nodejs entry', { 'machines/a/.tool-versions': 'python 3.13.0\n' }, 'no-nodejs-entry'],
    ] as const)('fails when a declared literal path %s', async ([, files, reason]) => {
      const tree = disposeOnTestFinished(
        createTempTree({
          ...declaringWorkspace(['.tool-versions', 'machines/a/.tool-versions']),
          '.tool-versions': 'nodejs 24.22.3\n',
          ...files,
        }),
      );

      const run = await runCommand(['--json'], tree.dir);

      expect(run.exitCode).toBe(3);
      expect(JSON.parse(run.stdout)).toMatchObject({
        files: [{ status: 'current' }, { path: 'machines/a/.tool-versions', reason, status: 'failed' }],
      });
    });

    it('checks only the --file paths, which replace the declared list', async () => {
      const tree = disposeOnTestFinished(
        createTempTree({
          ...declaringWorkspace(['missing/.tool-versions']),
          'other.tool-versions': 'nodejs 24.22.3\n',
        }),
      );

      const run = await runCommand(['--file', 'other.tool-versions'], tree.dir);

      expect(run.exitCode).toBe(0);
      expect(run.stderr).not.toContain('missing');
    });
  });

  it('prints help on stdout and exits 0', async () => {
    const tree = disposeOnTestFinished(createTempTree({}));

    const run = await runCommand(['--help'], tree.dir);

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('--file');
    expect(run.stdout).toContain('Exit status');
  });

  it('exits 2 on an operand, which the command does not take', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.3\n' }));

    const run = await runCommand(['.tool-versions'], tree.dir);

    expect(run.exitCode).toBe(2);
  });
});

// region | Helpers

/** Collects what is written to a stream, returning the stream and a reader of the text so far. */
function captureStream(): { read: () => string; stream: PassThrough } {
  const stream = new PassThrough();
  const chunks: string[] = [];
  stream.on('data', (chunk: Buffer) => {
    chunks.push(chunk.toString());
  });
  return { read: () => chunks.join(''), stream };
}

/** Returns the entries of a pnpm workspace whose root config declares `files` as its pin files. */
function declaringWorkspace(files: readonly string[]): Record<string, string> {
  return {
    'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n",
    '.config/nmr.config.ts': `export default { nodeVersionPin: { files: ${JSON.stringify(files)} } };\n`,
  };
}

/** Returns the entries of a pnpm workspace whose root config holds `version` for `reason`. */
function holdingWorkspace(version: string, reason: string): Record<string, string> {
  return {
    'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n",
    '.config/nmr.config.ts': `export default { nodeVersionPin: { holds: { '${version}': '${reason}' } } };\n`,
  };
}

/** Runs the command in `dir` with the fixture releases, a fixed clock, and every candidate defined by default. */
async function runCommand(
  argv: string[],
  dir: string,
  sources: Partial<NodePinSources> = {},
): Promise<{ exitCode: number; stderr: string; stdout: string }> {
  const stdout = captureStream();
  const stderr = captureStream();

  const exitCode = await runUpgradeNode(argv, dir, {
    now: NOW,
    sources: {
      fetchReleases: () => Promise.resolve(RELEASES),
      isNodeBuildDefined: () => Promise.resolve(true),
      ...sources,
    },
    stderr: stderr.stream,
    stderrStyle: 'plain',
    stdout: stdout.stream,
  });

  return { exitCode, stderr: stderr.read(), stdout: stdout.read() };
}

// endregion | Helpers
