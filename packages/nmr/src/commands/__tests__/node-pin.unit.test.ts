import path from 'node:path';
import { PassThrough } from 'node:stream';

import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it, vi } from 'vitest';

import {
  checkNodePin,
  type CheckNodePinOptions,
  createNodePinSources,
  evaluateNodePin,
  NODE_BUILD_DEFINITION_URL,
  NODE_BUILD_HOLD_REASON,
  type NodePinResult,
  type NodePinSources,
  renderNodePinText,
  selectNodeUpgradeCandidates,
} from '../node-pin.ts';

const NOW = new Date('2026-10-29T12:00:00Z');

const RELEASES = [
  { version: 'v26.1.0', date: '2026-10-01', lts: false },
  { version: 'v24.23.0', date: '2026-10-28', lts: 'Krypton' },
  { version: 'v24.22.3', date: '2026-10-20', lts: 'Krypton' },
  { version: 'v24.22.2', date: '2026-10-10', lts: 'Krypton' },
  { version: 'v24.22.1', date: '2026-10-01', lts: 'Krypton' },
  { version: 'v22.30.0', date: '2026-10-15', lts: 'Jod' },
];

/** A line with four releases newer than 24.22.0, all old enough to propose. */
const LONG_LINE_RELEASES = ['24.22.4', '24.22.3', '24.22.2', '24.22.1', '24.22.0'].map((version) => ({
  version: `v${version}`,
  date: '2026-10-01',
}));

describe(selectNodeUpgradeCandidates, () => {
  it('returns every release in the pin major line that is newer and at least 24 hours old, newest first', () => {
    expect(selectNodeUpgradeCandidates('24.22.1', RELEASES, NOW)).toStrictEqual(['24.22.3', '24.22.2']);
  });

  it('never proposes a release in a newer major line', () => {
    expect(selectNodeUpgradeCandidates('24.22.1', [{ version: 'v26.1.0', date: '2026-10-01' }], NOW)).toStrictEqual([]);
  });

  it('returns nothing when the pin is current or ahead of every release in its line', () => {
    expect(selectNodeUpgradeCandidates('24.22.3', RELEASES, NOW)).toStrictEqual([]);
    expect(selectNodeUpgradeCandidates('24.99.0', RELEASES, NOW)).toStrictEqual([]);
  });

  // The index dates a release by UTC day alone, so a release dated D is certainly 24 hours old from D+2 00:00 UTC.
  it('proposes a release from the start of the second UTC day after its date, and not a moment before', () => {
    const releases = [{ version: 'v24.23.0', date: '2026-10-28' }];

    expect(selectNodeUpgradeCandidates('24.22.1', releases, new Date('2026-10-30T00:00:00Z'))).toStrictEqual([
      '24.23.0',
    ]);
    expect(selectNodeUpgradeCandidates('24.22.1', releases, new Date('2026-10-29T23:59:59.999Z'))).toStrictEqual([]);
  });

  it('ignores entries without a plain version or a YYYY-MM-DD date', () => {
    const releases = [
      { version: 'v24.30.0-rc.1', date: '2026-10-01' },
      { version: 'v24.29.0', date: 'yesterday' },
      { version: 24, date: '2026-10-01' },
      'v24.28.0',
      { version: 'v24.22.2', date: '2026-10-10' },
    ];

    expect(selectNodeUpgradeCandidates('24.22.1', releases, NOW)).toStrictEqual(['24.22.2']);
  });
});

describe(checkNodePin, () => {
  it('reports an available release without changing the file', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.1\n' }));

    const output = await runCheck(tree.dir);

    expect(output).toContain('nodejs 24.22.1 → 24.22.3 is available');
    expect(tree.read('.tool-versions')).toBe('nodejs 24.22.1\n');
  });

  it('rewrites only the pin under --write, leaving other entries, comments, and line endings unchanged', async () => {
    const original = '# runtimes\r\npython 3.13.1\r\nnodejs 24.22.1 22.30.0 # active first\r\npnpm 11.0.0\r\n';
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': original }));

    const output = await runCheck(tree.dir, { shouldWrite: true });

    expect(output).toContain('Updated nodejs 24.22.1 → 24.22.3');
    expect(tree.read('.tool-versions')).toBe(original.replace('24.22.1', '24.22.3'));
  });

  it('reports nothing when the pin is current', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.3\n' }));

    await expect(runCheck(tree.dir)).resolves.toBe('');
  });

  it.each([
    ['the file is absent', {}],
    ['the file has no nodejs entry', { '.tool-versions': 'python 3.13.1\n' }],
  ])('skips without output or a fetch when %s', async (_case, entries: Record<string, string>) => {
    const tree = disposeOnTestFinished(createTempTree(entries));
    let fetchCount = 0;

    const output = await runCheck(tree.dir, {
      fetchReleases: () => {
        fetchCount++;
        return Promise.resolve(RELEASES);
      },
    });

    expect(output).toBe('');
    expect(fetchCount).toBe(0);
  });

  it.each(['lts', 'v24.22.1', '24.22'])('notes and skips the non-plain pin %s', async (pin) => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': `nodejs ${pin}\n` }));

    const output = await runCheck(tree.dir);

    expect(output).toContain(`Skipped the nodejs pin '${pin}'`);
  });

  it('warns rather than throwing when the release index is unreachable', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.1\n' }));

    const output = await runCheck(tree.dir, {
      fetchReleases: () => Promise.reject(new Error('getaddrinfo ENOTFOUND')),
    });

    expect(output).toContain('WARN: Could not check the nodejs pin');
    expect(output).toContain('ENOTFOUND');
  });

  it.each([
    ['index-unreachable', { fetchReleases: () => Promise.reject(new Error('offline')) }],
    ['index-invalid', { fetchReleases: () => Promise.resolve({}) }],
    ['node-build-unreachable', { isNodeBuildDefined: () => Promise.reject(new Error('HTTP 503')) }],
  ] satisfies Array<[string, Partial<CheckNodePinOptions>]>)(
    'returns the lookup failure %s, even when silent',
    async (reason, overrides) => {
      const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.1\n' }));

      const failures = await checkNodePin(tree.dir, { ...checkOptions(), isSilent: true, ...overrides });

      expect(failures).toStrictEqual([expect.objectContaining({ path: '.tool-versions', reason })]);
    },
  );

  it.each([
    ['a missing declared file', declaringWorkspace(['missing.tool-versions'])],
    ['an unreadable file', { '.tool-versions/nested': 'x' }],
    ['a current pin', { '.tool-versions': 'nodejs 24.22.3\n' }],
  ])('returns no failures for %s', async (_case, entries: Record<string, string>) => {
    const tree = disposeOnTestFinished(createTempTree(entries));

    await expect(checkNodePin(tree.dir, checkOptions())).resolves.toStrictEqual([]);
  });

  it('warns when the release index is not a list', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.1\n' }));

    const output = await runCheck(tree.dir, { fetchReleases: () => Promise.resolve({ error: 'oops' }) });

    expect(output).toContain('did not return a list of releases');
  });

  it('proposes the newest defined release and reports a newer undefined one as held back', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.1\n' }));

    const output = await runCheck(tree.dir, { isNodeBuildDefined: definedOnly('24.22.2') });

    expect(output).toContain('nodejs 24.22.1 → 24.22.2 is available');
    expect(output).toContain('nodejs 24.22.3 is held back: node-build does not define it yet.');
  });

  it('writes the newest defined release under --write, never an undefined one', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.1\n' }));

    const output = await runCheck(tree.dir, { isNodeBuildDefined: definedOnly('24.22.2'), shouldWrite: true });

    expect(output).toContain('Updated nodejs 24.22.1 → 24.22.2');
    expect(output).toContain('nodejs 24.22.3 is held back');
    expect(tree.read('.tool-versions')).toBe('nodejs 24.22.2\n');
  });

  it('reports only the held-back release and leaves the file unchanged when no newer release is defined', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.2\n' }));

    const output = await runCheck(tree.dir, { isNodeBuildDefined: definedOnly(), shouldWrite: true });

    expect(output).not.toContain('Updated');
    expect(output).toContain('nodejs 24.22.3 is held back');
    expect(tree.read('.tool-versions')).toBe('nodejs 24.22.2\n');
  });

  it('proposes and writes the newest release that is not held, reporting the hold with its reason', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.1\n' }));

    const output = await runCheck(tree.dir, { holds: { '24.22.3': 'breaks the crash report' }, shouldWrite: true });

    expect(output).toContain('Updated nodejs 24.22.1 → 24.22.2');
    expect(output).toContain('nodejs 24.22.3 is held back: breaks the crash report');
    expect(tree.read('.tool-versions')).toBe('nodejs 24.22.2\n');
  });

  it('reports a hold on a current pin', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.2\n' }));

    const output = await runCheck(tree.dir, { holds: { '24.22.3': 'breaks the crash report' }, shouldWrite: true });

    expect(output).toBe('nodejs 24.22.3 is held back: breaks the crash report\n');
    expect(tree.read('.tool-versions')).toBe('nodejs 24.22.2\n');
  });

  it('holds the releases that the root config of the containing monorepo declares, unless given holds', async () => {
    const tree = disposeOnTestFinished(
      createTempTree({
        'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n",
        '.config/nmr.config.ts': "export default { nodeVersionPin: { holds: { '24.22.3': 'from the config' } } };\n",
        '.tool-versions': 'nodejs 24.22.1\n',
      }),
    );

    await expect(runCheck(tree.dir)).resolves.toContain('nodejs 24.22.3 is held back: from the config');
    await expect(runCheck(tree.dir, { holds: {} })).resolves.not.toContain('held back');
  });

  it('warns and does not write when the node-build definitions cannot be read', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.1\n' }));

    const output = await runCheck(tree.dir, {
      isNodeBuildDefined: () => Promise.reject(new Error('HTTP 503')),
      isSilent: true,
      shouldWrite: true,
    });

    expect(output).toContain('WARN: Could not check the nodejs pin');
    expect(output).toContain('node-build');
    expect(output).toContain('HTTP 503');
    expect(output).not.toContain('Updated');
    expect(tree.read('.tool-versions')).toBe('nodejs 24.22.1\n');
  });

  describe('default node-build probe', () => {
    it('sends a HEAD request for the definition file and treats 200 as defined', async () => {
      const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.2\n' }));
      using fetchSpy = stubFetchStatus(200);

      const output = await runCheckWithDefaultProbe(tree.dir);

      expect(output).toContain('nodejs 24.22.2 → 24.22.3 is available');
      expect(fetchSpy).toHaveBeenCalledExactlyOnceWith(
        `${NODE_BUILD_DEFINITION_URL}24.22.3`,
        expect.objectContaining({ method: 'HEAD' }),
      );
    });

    it('treats 404 as undefined and holds the release back', async () => {
      const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.2\n' }));
      using _fetchSpy = stubFetchStatus(404);

      const output = await runCheckWithDefaultProbe(tree.dir, { shouldWrite: true });

      expect(output).toContain('nodejs 24.22.3 is held back');
      expect(tree.read('.tool-versions')).toBe('nodejs 24.22.2\n');
    });

    it('warns and does not write on any other status', async () => {
      const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.2\n' }));
      using _fetchSpy = stubFetchStatus(503);

      const output = await runCheckWithDefaultProbe(tree.dir, { shouldWrite: true });

      expect(output).toContain('WARN: Could not check the nodejs pin');
      expect(output).toContain('HTTP 503');
      expect(tree.read('.tool-versions')).toBe('nodejs 24.22.2\n');
    });
  });

  describe('with nodeVersionPin.files declared', () => {
    it('reports each declared file at the root and rewrites each under shouldWrite, fetching the index once', async () => {
      const tree = disposeOnTestFinished(
        createTempTree({
          ...declaringWorkspace(['.tool-versions', 'machines/*/.tool-versions']),
          '.tool-versions': 'nodejs 24.22.1\n',
          'machines/a/.tool-versions': 'nodejs 24.22.2\n',
        }),
      );
      let releaseFetches = 0;
      const fetchReleases = () => {
        releaseFetches += 1;
        return Promise.resolve(RELEASES);
      };

      const report = await runCheck(tree.dir, { fetchReleases });
      expect(report).toContain('nodejs 24.22.1 → 24.22.3 is available. Run with --write to update .tool-versions.');
      expect(report).toContain('nodejs 24.22.2 → 24.22.3 is available. Run with --write to update machines/a/');
      expect(releaseFetches).toBe(1);

      await runCheck(tree.dir, { shouldWrite: true });
      expect(tree.read('.tool-versions')).toBe('nodejs 24.22.3\n');
      expect(tree.read('machines/a/.tool-versions')).toBe('nodejs 24.22.3\n');
    });

    it("checks only a package's own .tool-versions in a package directory", async () => {
      const tree = disposeOnTestFinished(
        createTempTree({
          ...declaringWorkspace(['.tool-versions']),
          '.tool-versions': 'nodejs 24.22.1\n',
          'packages/p/.tool-versions': 'nodejs 24.22.2\n',
        }),
      );

      const report = await runCheck(path.join(tree.dir, 'packages/p'));

      expect(report).toContain('nodejs 24.22.2 → 24.22.3 is available');
      expect(report).not.toContain('24.22.1');
    });

    it('warns once, without throwing, for a declared literal path that is missing', async () => {
      const tree = disposeOnTestFinished(
        createTempTree({
          ...declaringWorkspace(['.tool-versions', 'machines/a/.tool-versions']),
          '.tool-versions': 'nodejs 24.22.3\n',
        }),
      );

      await expect(runCheck(tree.dir, { isSilent: true })).resolves.toBe(
        'WARN: Could not check the nodejs pin: machines/a/.tool-versions does not exist\n',
      );
    });
  });

  it('suppresses the report but not a warning when silent', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.1\n' }));

    await expect(runCheck(tree.dir, { isSilent: true })).resolves.toBe('');
    await expect(
      runCheck(tree.dir, { isSilent: true, fetchReleases: () => Promise.reject(new Error('offline')) }),
    ).resolves.toContain('WARN:');
  });
});

describe(evaluateNodePin, () => {
  it('returns a current pin with nothing held back', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.3\n' }));

    await expect(evaluate(tree.dir)).resolves.toStrictEqual({
      status: 'current',
      path: '.tool-versions',
      pin: '24.22.3',
    });
  });

  it('returns a current pin with the newer release that node-build does not define yet', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.2\n' }));

    await expect(evaluate(tree.dir, { sources: { isNodeBuildDefined: definedOnly() } })).resolves.toStrictEqual({
      status: 'current',
      path: '.tool-versions',
      pin: '24.22.2',
      heldBack: [{ version: '24.22.3', reason: NODE_BUILD_HOLD_REASON }],
    });
  });

  it('returns an available update and its held-back release without writing', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.1\n' }));

    await expect(
      evaluate(tree.dir, { sources: { isNodeBuildDefined: definedOnly('24.22.2') } }),
    ).resolves.toStrictEqual({
      status: 'update-available',
      path: '.tool-versions',
      pin: '24.22.1',
      target: '24.22.2',
      heldBack: [{ version: '24.22.3', reason: NODE_BUILD_HOLD_REASON }],
    });
    expect(tree.read('.tool-versions')).toBe('nodejs 24.22.1\n');
  });

  it('passes over held releases without probing them, and reports them with the first undefined one, newest first', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.0\n' }));
    const probed: string[] = [];

    const result = await evaluate(tree.dir, {
      holds: { '24.22.4': 'reason A', '24.22.2': 'reason C' },
      sources: {
        fetchReleases: () => Promise.resolve(LONG_LINE_RELEASES),
        isNodeBuildDefined: (version) => {
          probed.push(version);
          return Promise.resolve(version === '24.22.1');
        },
      },
    });

    expect(result).toStrictEqual({
      status: 'update-available',
      path: '.tool-versions',
      pin: '24.22.0',
      target: '24.22.1',
      heldBack: [
        { version: '24.22.4', reason: 'reason A' },
        { version: '24.22.3', reason: NODE_BUILD_HOLD_REASON },
        { version: '24.22.2', reason: 'reason C' },
      ],
    });
    expect(probed).toStrictEqual(['24.22.3', '24.22.1']);
  });

  it('returns a current pin with every hold when every newer release is held or undefined', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.1\n' }));

    await expect(
      evaluate(tree.dir, { holds: { '24.22.2': 'reason B' }, sources: { isNodeBuildDefined: definedOnly() } }),
    ).resolves.toStrictEqual({
      status: 'current',
      path: '.tool-versions',
      pin: '24.22.1',
      heldBack: [
        { version: '24.22.3', reason: NODE_BUILD_HOLD_REASON },
        { version: '24.22.2', reason: 'reason B' },
      ],
    });
  });

  it('ignores a hold at or below the pin, outside its major line, or not yet old enough to propose', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.2\n' }));
    const holds = { '24.22.2': 'at the pin', '24.22.1': 'below', '26.1.0': 'other line', '24.23.0': 'too new' };

    await expect(evaluate(tree.dir, { holds })).resolves.toStrictEqual({
      status: 'update-available',
      path: '.tool-versions',
      pin: '24.22.2',
      target: '24.22.3',
    });
  });

  it('returns an update and rewrites the pin under shouldWrite, keeping the path as given', async () => {
    const tree = disposeOnTestFinished(createTempTree({ 'machines/a.tool-versions': 'nodejs 24.22.1\n' }));

    await expect(
      evaluate(tree.dir, { filePath: 'machines/a.tool-versions', shouldWrite: true }),
    ).resolves.toStrictEqual({
      status: 'updated',
      path: 'machines/a.tool-versions',
      pin: '24.22.1',
      target: '24.22.3',
    });
    expect(tree.read('machines/a.tool-versions')).toBe('nodejs 24.22.3\n');
  });

  it('skips a pin that is not a plain version', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs lts\n' }));

    await expect(evaluate(tree.dir)).resolves.toStrictEqual({
      status: 'skipped',
      path: '.tool-versions',
      pin: 'lts',
      reason: 'unsupported-pin',
    });
  });

  it.each([
    ['missing-file', {}, {}],
    ['no-nodejs-entry', { '.tool-versions': 'python 3.13.1\n' }, {}],
    ['read-failed', { '.tool-versions/nested': 'x' }, {}],
    [
      'index-unreachable',
      { '.tool-versions': 'nodejs 24.22.1\n' },
      { fetchReleases: () => Promise.reject(new Error('offline')) },
    ],
    ['index-invalid', { '.tool-versions': 'nodejs 24.22.1\n' }, { fetchReleases: () => Promise.resolve({}) }],
    [
      'node-build-unreachable',
      { '.tool-versions': 'nodejs 24.22.1\n' },
      { isNodeBuildDefined: () => Promise.reject(new Error('HTTP 503')) },
    ],
  ] satisfies Array<[string, Record<string, string>, Partial<NodePinSources>]>)(
    'fails with %s',
    async (reason, entries, sources) => {
      const tree = disposeOnTestFinished(createTempTree(entries));

      await expect(evaluate(tree.dir, { sources })).resolves.toMatchObject({ status: 'failed', reason });
    },
  );

  it('fetches the release index once for every file that shares the sources', async () => {
    const tree = disposeOnTestFinished(
      createTempTree({ 'a.tool-versions': 'nodejs 24.22.1\n', 'b.tool-versions': 'nodejs 24.22.2\n' }),
    );
    let fetchCount = 0;
    const sources = createNodePinSources({
      fetchReleases: () => {
        fetchCount++;
        return Promise.resolve(RELEASES);
      },
      isNodeBuildDefined: () => Promise.resolve(true),
    });

    await evaluateNodePin('a.tool-versions', { cwd: tree.dir, now: NOW, shouldWrite: false, sources });
    await evaluateNodePin('b.tool-versions', { cwd: tree.dir, now: NOW, shouldWrite: false, sources });

    expect(fetchCount).toBe(1);
  });
});

describe(renderNodePinText, () => {
  const current: NodePinResult = { status: 'current', path: '.tool-versions', pin: '24.22.3' };

  it('reports a current pin only when asked to', () => {
    expect(renderNodePinText(current, { shouldReportCurrent: true })).toStrictEqual([
      'nodejs 24.22.3 in .tool-versions is current.',
    ]);
    expect(renderNodePinText(current, { shouldReportCurrent: false })).toStrictEqual([]);
  });

  it('prints one line per held release, with its reason verbatim', () => {
    const result: NodePinResult = {
      ...current,
      heldBack: [
        { version: '24.22.5', reason: 'breaks the crash report' },
        { version: '24.22.4', reason: NODE_BUILD_HOLD_REASON },
      ],
    };

    expect(renderNodePinText(result, { shouldReportCurrent: false })).toStrictEqual([
      'nodejs 24.22.5 is held back: breaks the crash report',
      'nodejs 24.22.4 is held back: node-build does not define it yet.',
    ]);
  });
});

// region | Helpers

/** Runs the check with the fixture releases, a fixed clock, and `overrides`, returning what it wrote to stderr. */
async function captureCheck(dir: string, overrides: Partial<CheckNodePinOptions>): Promise<string> {
  const stderr = new PassThrough();
  const chunks: string[] = [];
  stderr.on('data', (chunk: Buffer) => {
    chunks.push(chunk.toString());
  });

  await checkNodePin(dir, { ...checkOptions(), stderr, ...overrides });

  return chunks.join('');
}

/** Returns check options with the fixture releases, a fixed clock, and a discarded stderr. */
function checkOptions(): CheckNodePinOptions {
  return {
    fetchReleases: () => Promise.resolve(RELEASES),
    isSilent: false,
    now: NOW,
    shouldWrite: false,
    stderr: new PassThrough(),
    style: 'plain',
  };
}

/** Returns the entries of a pnpm workspace whose root config declares `files` as its pin files. */
function declaringWorkspace(files: readonly string[]): Record<string, string> {
  return {
    'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n",
    '.config/nmr.config.ts': `export default { nodeVersionPin: { files: ${JSON.stringify(files)} } };\n`,
  };
}

/** Returns a node-build probe that defines only `versions`. */
function definedOnly(...versions: string[]): (version: string) => Promise<boolean> {
  return (version) => Promise.resolve(versions.includes(version));
}

/** Evaluates a file in `dir` with the fixture releases, a fixed clock, and every candidate defined by default. */
async function evaluate(
  dir: string,
  {
    filePath = '.tool-versions',
    holds,
    shouldWrite = false,
    sources = {},
  }: {
    filePath?: string;
    holds?: Record<string, string>;
    shouldWrite?: boolean;
    sources?: Partial<NodePinSources>;
  } = {},
): Promise<NodePinResult> {
  return evaluateNodePin(filePath, {
    cwd: dir,
    ...(holds && { holds }),
    now: NOW,
    shouldWrite,
    sources: createNodePinSources({
      fetchReleases: () => Promise.resolve(RELEASES),
      isNodeBuildDefined: () => Promise.resolve(true),
      ...sources,
    }),
  });
}

/** Runs the check against `dir` with the fixture releases and a fixed clock, returning what it wrote to stderr. */
async function runCheck(dir: string, overrides: Partial<CheckNodePinOptions> = {}): Promise<string> {
  return captureCheck(dir, { isNodeBuildDefined: () => Promise.resolve(true), ...overrides });
}

/** Runs the check as `runCheck` does, but through the production node-build probe. */
async function runCheckWithDefaultProbe(
  dir: string,
  overrides: Partial<Omit<CheckNodePinOptions, 'isNodeBuildDefined'>> = {},
): Promise<string> {
  return captureCheck(dir, overrides);
}

/** Replaces `fetch` with one that answers every request with `status`, until the returned spy is disposed. */
function stubFetchStatus(status: number) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status }));
}

// endregion | Helpers
