import { UserError } from '@williamthorsen/nmr-core';
import { UsageError } from '@williamthorsen/nmr-core/cli';
import { type CapturedStdio, captureError, captureStdio } from '@williamthorsen/toolbelt.testing';
import { silenceConsole } from '@williamthorsen/toolbelt.vitest';
import { listConsoleLines } from '@williamthorsen/toolbelt.vitest/candidate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockDiscoverWorkspaces = vi.hoisted(() => vi.fn());
const mockResolveReleaseTags = vi.hoisted(() => vi.fn());
const mockDeriveWorkspaceConfig = vi.hoisted(() => vi.fn());
const mockReadRootPackageVersion = vi.hoisted(() => vi.fn());
const mockReadJsonFile = vi.hoisted(() => vi.fn());

// Partial, so that `describeEmptyWorkspace` stays the real composer: What a caller does with an empty
// resolution is the subject here, and its wording is covered against the composer itself.
vi.mock(import('../../targets/discoverWorkspaces.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  discoverWorkspaces: mockDiscoverWorkspaces,
}));

vi.mock(import('../resolveReleaseTags.ts'), () => ({
  resolveReleaseTags: mockResolveReleaseTags,
}));

vi.mock(import('../../config/deriveWorkspaceConfig.ts'), () => ({
  deriveWorkspaceConfig: mockDeriveWorkspaceConfig,
}));

// The declared directory exists only in the test, so its derivation is stubbed rather than read from disk.
vi.mock(import('../../config/deriveDirectoryConfig.ts'), () => ({
  deriveDirectoryConfig: (declaredDirectory: { name: string; path: string }) => ({
    name: declaredDirectory.name,
    path: declaredDirectory.path,
    versionFile: `${declaredDirectory.path}/version.json`,
    paths: [`${declaredDirectory.path}/**`],
    tagPrefix: 'app-v',
  }),
}));

vi.mock(import('../../portable/readJsonFile.ts'), () => ({
  readJsonFile: mockReadJsonFile,
}));

vi.mock(import('../../config/loadConfig.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  readRootPackageVersion: mockReadRootPackageVersion,
}));

import type { ReleaseKitConfig } from '../../config/config-schema.ts';
import { makeEmptyWorkspace, makeResolvedPackages, makeSinglePackage } from '../../test-utils/workspace-resolutions.ts';
import type { WorkspaceConfig } from '../../types.ts';
import { resolveCommandTags, resolveCommandTagSets } from '../resolveCommandTags.ts';
import type { ResolvedTag } from '../resolveReleaseTags.ts';

const EXCLUDE_CLI_CONFIG: ReleaseKitConfig = { workspaces: [{ dir: 'cli', shouldExclude: true }] };
const CLI_SKIP_MESSAGE = 'Skipping cli-v0.5.0 (packages/cli): excluded by config (shouldExclude: true).';

const TAGS: ResolvedTag[] = [
  { tag: 'nmr-core-v1.3.0', kind: 'package', dir: 'core', workspacePath: 'packages/core', isPublishable: true },
  { tag: 'cli-v0.5.0', kind: 'package', dir: 'cli', workspacePath: 'packages/cli', isPublishable: true },
  {
    tag: 'release-kit-v2.1.0',
    kind: 'package',
    dir: 'release-kit',
    workspacePath: 'packages/release-kit',
    isPublishable: true,
  },
];

const PROJECT_TAG: ResolvedTag = { tag: 'v0.13.0', kind: 'project', dir: '', workspacePath: '.', isPublishable: false };

describe(resolveCommandTags, () => {
  let stdioCapture: CapturedStdio;

  beforeEach(() => {
    stdioCapture = captureStdio();
    mockDiscoverWorkspaces.mockReturnValue(
      makeResolvedPackages(['packages/core', 'packages/cli', 'packages/release-kit']),
    );
    mockResolveReleaseTags.mockReturnValue(TAGS);
    mockDeriveWorkspaceConfig.mockImplementation((workspacePath: string) => {
      if (workspacePath === 'packages/core') {
        return makeWorkspace('core', 'nmr-core-v', 'packages/core');
      }
      if (workspacePath === 'packages/cli') {
        return makeWorkspace('cli', 'cli-v', 'packages/cli');
      }
      if (workspacePath === 'packages/release-kit') {
        return makeWorkspace('release-kit', 'release-kit-v', 'packages/release-kit');
      }
      throw new Error(`Unexpected workspace path: ${workspacePath}`);
    });
    mockReadRootPackageVersion.mockReturnValue({ doesExist: true, version: '1.0.0' });
  });

  afterEach(() => {
    stdioCapture[Symbol.dispose]();
    mockDiscoverWorkspaces.mockReset();
    mockResolveReleaseTags.mockReset();
    mockDeriveWorkspaceConfig.mockReset();
    mockReadRootPackageVersion.mockReset();
    mockReadJsonFile.mockReset();
    vi.restoreAllMocks();
  });

  it('returns all resolved tags when the caller does not provide a filter', () => {
    const result = resolveCommandTags(undefined, undefined);

    expect(result).toStrictEqual(TAGS);
  });

  it('passes resolved workspaces to resolveReleaseTags in monorepo mode', () => {
    resolveCommandTags(undefined, undefined);

    expect(mockResolveReleaseTags).toHaveBeenCalledWith({
      workspaces: [
        makeWorkspace('core', 'nmr-core-v', 'packages/core'),
        makeWorkspace('cli', 'cli-v', 'packages/cli'),
        makeWorkspace('release-kit', 'release-kit-v', 'packages/release-kit'),
      ],
      directories: [],
    });
  });

  it('derives the single workspace config and passes it to resolveReleaseTags in single-package mode', () => {
    mockDiscoverWorkspaces.mockReturnValue(makeSinglePackage());
    const singleWorkspace = makeWorkspace('root', 'v', '.');
    mockDeriveWorkspaceConfig.mockReset();
    mockDeriveWorkspaceConfig.mockImplementation((workspacePath: string) => {
      if (workspacePath === '.') return singleWorkspace;
      throw new Error(`Unexpected workspace path: ${workspacePath}`);
    });

    resolveCommandTags(undefined, undefined);

    expect(mockDeriveWorkspaceConfig).toHaveBeenCalledWith('.');
    expect(mockResolveReleaseTags).toHaveBeenCalledWith({ singleWorkspace });
  });

  it('returns only the filtered tag when a single-tag filter is provided', () => {
    const result = resolveCommandTags(['nmr-core-v1.3.0'], undefined);

    expect(result).toStrictEqual([
      { tag: 'nmr-core-v1.3.0', kind: 'package', dir: 'core', workspacePath: 'packages/core', isPublishable: true },
    ]);
  });

  it('returns only the filtered subset when a multi-tag filter is provided', () => {
    const result = resolveCommandTags(['nmr-core-v1.3.0', 'release-kit-v2.1.0'], undefined);

    expect(result).toStrictEqual([
      { tag: 'nmr-core-v1.3.0', kind: 'package', dir: 'core', workspacePath: 'packages/core', isPublishable: true },
      {
        tag: 'release-kit-v2.1.0',
        kind: 'package',
        dir: 'release-kit',
        workspacePath: 'packages/release-kit',
        isPublishable: true,
      },
    ]);
  });

  it('throws a UsageError when the first tag in the filter is unknown', () => {
    expect(() => resolveCommandTags(['missing-v9.9.9', 'nmr-core-v1.3.0'], undefined)).toThrow(
      new UsageError(
        'Unknown tag "missing-v9.9.9" in --tags. Available: nmr-core-v1.3.0, cli-v0.5.0, release-kit-v2.1.0',
      ),
    );
  });

  it('throws a UsageError when the second tag in the filter is unknown', () => {
    expect(() => resolveCommandTags(['nmr-core-v1.3.0', 'missing-v9.9.9'], undefined)).toThrow(
      new UsageError(
        'Unknown tag "missing-v9.9.9" in --tags. Available: nmr-core-v1.3.0, cli-v0.5.0, release-kit-v2.1.0',
      ),
    );
  });

  it('throws a UserError when it does not find any release tags on HEAD', () => {
    mockResolveReleaseTags.mockReturnValue([]);

    expect(() => resolveCommandTags(undefined, undefined)).toThrow(
      new UserError('HEAD does not have any release tags. Create tags with `release-kit tag` first.'),
    );
  });

  // A workspace that does not resolve to any package is not single-package mode; reading it as one would release
  // the root as one package.
  it('throws a UserError when the workspace does not resolve to any package', async () => {
    mockDiscoverWorkspaces.mockReturnValue(makeEmptyWorkspace('all-excluded'));

    const error = await captureError(UserError, () => resolveCommandTags(undefined, undefined));

    expect(error.message).toContain('No workspace package to tag.');
    expect(mockResolveReleaseTags).not.toHaveBeenCalled();
  });

  it('rethrows the UserError when discoverWorkspaces throws', async () => {
    mockDiscoverWorkspaces.mockImplementation(() => {
      throw new UserError('workspace read failure');
    });

    const error = await captureError(UserError, () => resolveCommandTags(undefined, undefined));
    expect(error.message).toBe('Failed to discover workspaces: workspace read failure');
    expect(mockResolveReleaseTags).not.toHaveBeenCalled();
  });

  it('rethrows the UserError when deriveWorkspaceConfig() throws for a missing package name', async () => {
    mockDeriveWorkspaceConfig.mockImplementation((workspacePath: string) => {
      throw new UserError(`${workspacePath}/package.json is missing a 'name' field (required for tag derivation).`);
    });

    const error = await captureError(UserError, () => resolveCommandTags(undefined, undefined));
    expect(error.message).toBe(
      "Failed to resolve workspaces: packages/core/package.json is missing a 'name' field (required for tag derivation).",
    );
    expect(mockResolveReleaseTags).not.toHaveBeenCalled();
  });

  it('returns unpublishable tags alongside publishable ones (this layer does not filter them)', () => {
    const mixedTags: ResolvedTag[] = [
      { tag: 'nmr-core-v1.3.0', kind: 'package', dir: 'core', workspacePath: 'packages/core', isPublishable: true },
      { tag: 'basic-v1.0.0', kind: 'package', dir: 'basic', workspacePath: 'packages/basic', isPublishable: false },
    ];
    mockResolveReleaseTags.mockReturnValue(mixedTags);

    const result = resolveCommandTags(undefined, undefined);

    expect(result).toStrictEqual(mixedTags);
  });

  describe('with a releases block', () => {
    it('passes renamed workspaces and the composite to resolveReleaseTags, excluded workspaces last', () => {
      resolveCommandTags(undefined, {
        releases: {
          kernel: { path: 'packages/core' },
          cli: false,
          suite: { includes: ['kernel'], tagPrefix: 'suite-v' },
        },
      });

      expect(mockResolveReleaseTags).toHaveBeenCalledWith({
        workspaces: [
          { ...makeWorkspace('core', 'nmr-core-v', 'packages/core'), targetName: 'kernel' },
          makeWorkspace('release-kit', 'release-kit-v', 'packages/release-kit'),
          makeWorkspace('cli', 'cli-v', 'packages/cli'),
        ],
        directories: [],
        project: expect.objectContaining({ name: 'suite', tagPrefix: 'suite-v' }),
      });
    });

    it('passes each declared directory to resolveReleaseTags', () => {
      resolveCommandTags(undefined, { releases: { app: { path: 'apps/app' } } });

      expect(mockResolveReleaseTags).toHaveBeenCalledWith(
        expect.objectContaining({
          directories: [
            {
              name: 'app',
              path: 'apps/app',
              versionFile: 'apps/app/version.json',
              paths: ['apps/app/**'],
              tagPrefix: 'app-v',
            },
          ],
        }),
      );
    });

    it('drops the tag of an excluded workspace, naming the releases entry that excluded it', () => {
      using silent = silenceConsole(['warn']);
      const result = resolveCommandTags(undefined, { releases: { cli: false } });

      expect(result).toStrictEqual(TAGS.filter((t) => t.dir !== 'cli'));
      expect(listConsoleLines(silent.warn)).toStrictEqual([
        'Skipping cli-v0.5.0 (packages/cli): excluded by config (releases.cli: false).',
      ]);
    });
  });

  describe('with workspace overrides', () => {
    it('drops the tag of an excluded workspace and warns about it', () => {
      using silent = silenceConsole(['warn']);
      const result = resolveCommandTags(undefined, EXCLUDE_CLI_CONFIG);

      expect(result).toStrictEqual(TAGS.filter((t) => t.dir !== 'cli'));
      expect(listConsoleLines(silent.warn)).toStrictEqual([CLI_SKIP_MESSAGE]);
    });

    it('matches tags against the retained workspaces followed by the excluded ones', () => {
      resolveCommandTags(undefined, EXCLUDE_CLI_CONFIG);

      expect(mockResolveReleaseTags).toHaveBeenCalledWith({
        workspaces: [
          makeWorkspace('core', 'nmr-core-v', 'packages/core'),
          makeWorkspace('release-kit', 'release-kit-v', 'packages/release-kit'),
          makeWorkspace('cli', 'cli-v', 'packages/cli'),
        ],
        directories: [],
      });
    });

    it('skips an excluded tag named in --tags rather than rejecting it as unknown', () => {
      using silent = silenceConsole(['warn']);
      const result = resolveCommandTags(['cli-v0.5.0', 'nmr-core-v1.3.0'], EXCLUDE_CLI_CONFIG);

      expect(result).toStrictEqual([TAGS[0]]);
      expect(listConsoleLines(silent.warn)).toStrictEqual([CLI_SKIP_MESSAGE]);
      expect(stdioCapture.stderrChunks.join('')).not.toContain('Unknown tag');
    });

    it('warns only about the excluded tags that --tags selects', () => {
      using silent = silenceConsole(['warn']);
      resolveCommandTags(['nmr-core-v1.3.0'], EXCLUDE_CLI_CONFIG);

      expect(silent.warn).not.toHaveBeenCalled();
    });

    it('returns an empty list when every tag on HEAD belongs to an excluded workspace', () => {
      using silent = silenceConsole(['warn']);
      mockResolveReleaseTags.mockReturnValue([TAGS[1]]);

      const result = resolveCommandTags(undefined, EXCLUDE_CLI_CONFIG);

      expect(result).toStrictEqual([]);
      expect(listConsoleLines(silent.warn)).toStrictEqual([CLI_SKIP_MESSAGE]);
      expect(stdioCapture.stderrChunks.join('')).not.toContain('HEAD does not have any release tags');
    });

    it('passes the project tagPrefix to resolveReleaseTags when the config declares a project block', () => {
      resolveCommandTags(undefined, { project: { tagPrefix: 'app-v' } });

      expect(mockResolveReleaseTags).toHaveBeenCalledWith(
        expect.objectContaining({ project: expect.objectContaining({ tagPrefix: 'app-v' }) }),
      );
    });

    it('returns the project tag when it is the only release tag and every workspace is excluded', () => {
      mockResolveReleaseTags.mockReturnValue([PROJECT_TAG]);
      const config: ReleaseKitConfig = {
        project: {},
        workspaces: ['core', 'cli', 'release-kit'].map((dir) => ({ dir, shouldExclude: true })),
      };

      const result = resolveCommandTags(undefined, config);

      expect(result).toStrictEqual([PROJECT_TAG]);
      expect(stdioCapture.stderrChunks.join('')).not.toContain('HEAD does not have any release tags');
    });

    it('accepts the project tag in --tags', () => {
      mockResolveReleaseTags.mockReturnValue([...TAGS, PROJECT_TAG]);

      const result = resolveCommandTags(['v0.13.0'], { project: {} });

      expect(result).toStrictEqual([PROJECT_TAG]);
    });

    it('rethrows the UserError when the config fails the merge validation', async () => {
      mockReadRootPackageVersion.mockReturnValue({ doesExist: false, version: undefined });

      const error = await captureError(UserError, () => resolveCommandTags(undefined, { project: {} }));
      expect(error.message).toMatch(/^Failed to resolve workspaces: /);
      expect(mockResolveReleaseTags).not.toHaveBeenCalled();
    });

    it('ignores the config in single-package mode', () => {
      using silent = silenceConsole(['warn']);
      mockDiscoverWorkspaces.mockReturnValue(makeSinglePackage());
      mockDeriveWorkspaceConfig.mockReturnValue(makeWorkspace('.', 'v', '.'));
      const singleTags: ResolvedTag[] = [
        { tag: 'v1.0.0', kind: 'package', dir: '.', workspacePath: '.', isPublishable: true },
      ];
      mockResolveReleaseTags.mockReturnValue(singleTags);

      const result = resolveCommandTags(undefined, { project: {}, workspaces: [{ dir: '.', shouldExclude: true }] });

      expect(result).toStrictEqual(singleTags);
      expect(silent.warn).not.toHaveBeenCalled();
    });
  });

  describe('with candidate tags', () => {
    const CANDIDATES = ['nmr-core-v1.3.0', 'cli-v0.5.0', 'release-kit-v2.1.0', 'unrelated'];

    it('passes the candidates to resolveReleaseTags in place of the tags on HEAD', () => {
      resolveCommandTags(undefined, undefined, { candidateTags: CANDIDATES });

      expect(mockResolveReleaseTags).toHaveBeenCalledWith(expect.objectContaining({ tags: CANDIDATES }));
    });

    it('returns an empty list rather than throwing when no candidate is a release tag', () => {
      mockResolveReleaseTags.mockReturnValue([]);

      expect(resolveCommandTags(undefined, undefined, { candidateTags: [] })).toStrictEqual([]);
    });

    it('reports the excluded tags in one summary line', () => {
      using silent = silenceConsole(['warn']);
      mockResolveReleaseTags.mockReturnValue([
        ...TAGS,
        { tag: 'cli-v0.4.0', kind: 'package', dir: 'cli', workspacePath: 'packages/cli', isPublishable: true },
      ]);

      const result = resolveCommandTags(undefined, EXCLUDE_CLI_CONFIG, { candidateTags: CANDIDATES });

      expect(result).toStrictEqual(TAGS.filter((t) => t.dir !== 'cli'));
      expect(listConsoleLines(silent.warn)).toStrictEqual(['Skipped 2 tag(s) of excluded workspaces: cli.']);
    });

    it('validates --tags against the resolved candidates', () => {
      expect(resolveCommandTags(['cli-v0.5.0'], undefined, { candidateTags: CANDIDATES })).toStrictEqual([TAGS[1]]);
      expect(() => resolveCommandTags(['cli-v9.9.9'], undefined, { candidateTags: CANDIDATES })).toThrow(UsageError);
    });

    it('returns every unexcluded tag beside a --tags selection, reporting the exclusions once', () => {
      using silent = silenceConsole(['warn']);

      const result = resolveCommandTagSets(['nmr-core-v1.3.0'], EXCLUDE_CLI_CONFIG, { candidateTags: CANDIDATES });

      expect(result).toStrictEqual({
        selected: [TAGS[0]],
        all: TAGS.filter((t) => t.dir !== 'cli'),
      });
      expect(silent.warn).not.toHaveBeenCalled();
    });

    it('rejects the combination with shouldPreviewUntaggedHead', () => {
      expect(() =>
        resolveCommandTags(undefined, undefined, { candidateTags: [], shouldPreviewUntaggedHead: true }),
      ).toThrow('cannot be combined');
    });
  });

  describe('when HEAD does not have any release tags and the caller asks for a preview', () => {
    const PREVIEW_LINE =
      'HEAD does not have any release tags; previewing every publishable package at its manifest version.';

    beforeEach(() => {
      mockResolveReleaseTags.mockReturnValue([]);
      mockReadJsonFile.mockImplementation((manifestPath: string) => ({
        version: manifestPath === 'packages/cli/package.json' ? '0.6.0' : '1.4.0',
      }));
    });

    it('returns the tag of each publishable workspace at its manifest version, and says so', () => {
      using silent = silenceConsole(['info']);
      const workspaces: Record<string, WorkspaceConfig> = {
        'packages/core': makeWorkspace('core', 'nmr-core-v', 'packages/core', false),
        'packages/cli': makeWorkspace('cli', 'cli-v', 'packages/cli'),
        'packages/release-kit': makeWorkspace('release-kit', 'release-kit-v', 'packages/release-kit'),
      };
      mockDeriveWorkspaceConfig.mockImplementation((workspacePath: string) => workspaces[workspacePath]);

      const result = resolveCommandTags(undefined, undefined, { shouldPreviewUntaggedHead: true });

      expect(result).toStrictEqual([
        { tag: 'cli-v0.6.0', kind: 'package', dir: 'cli', workspacePath: 'packages/cli', isPublishable: true },
        {
          tag: 'release-kit-v1.4.0',
          kind: 'package',
          dir: 'release-kit',
          workspacePath: 'packages/release-kit',
          isPublishable: true,
        },
      ]);
      expect(listConsoleLines(silent.info)).toStrictEqual([PREVIEW_LINE]);
    });

    it('leaves out an excluded workspace without warning about it', () => {
      using silent = silenceConsole(['info', 'warn']);

      const result = resolveCommandTags(undefined, EXCLUDE_CLI_CONFIG, { shouldPreviewUntaggedHead: true });

      expect(result.map(({ tag }) => tag)).toStrictEqual(['nmr-core-v1.4.0', 'release-kit-v1.4.0']);
      expect(listConsoleLines(silent.warn)).toStrictEqual([]);
    });

    it('validates --tags against the previewed tags', () => {
      using _silent = silenceConsole(['info']);

      expect(resolveCommandTags(['cli-v0.6.0'], undefined, { shouldPreviewUntaggedHead: true })).toStrictEqual([
        { tag: 'cli-v0.6.0', kind: 'package', dir: 'cli', workspacePath: 'packages/cli', isPublishable: true },
      ]);
      expect(() => resolveCommandTags(['cli-v0.5.0'], undefined, { shouldPreviewUntaggedHead: true })).toThrow(
        UsageError,
      );
    });

    it('names the single package by `.` in single-package mode', () => {
      using _silent = silenceConsole(['info']);
      mockDiscoverWorkspaces.mockReturnValue(makeSinglePackage());
      mockDeriveWorkspaceConfig.mockReturnValue(makeWorkspace('root', 'v', '.'));

      expect(resolveCommandTags(undefined, undefined, { shouldPreviewUntaggedHead: true })).toStrictEqual([
        { tag: 'v1.4.0', kind: 'package', dir: '.', workspacePath: '.', isPublishable: true },
      ]);
    });

    it('throws a UserError naming the manifest when a publishable workspace does not set a version', () => {
      using _silent = silenceConsole(['info']);
      mockReadJsonFile.mockReturnValue({ name: '@test/core' });

      expect(() => resolveCommandTags(undefined, undefined, { shouldPreviewUntaggedHead: true })).toThrow(
        new UserError('Cannot preview packages/core: packages/core/package.json does not set a version.'),
      );
    });
  });
});

// region | Helpers

/** Builds a workspace config whose files and paths follow from `workspacePath`. */
function makeWorkspace(dir: string, tagPrefix: string, workspacePath: string, isPublishable = true): WorkspaceConfig {
  return {
    dir,
    name: `@test/${dir}`,
    tagPrefix,
    workspacePath,
    isPublishable,
    packageFiles: [`${workspacePath}/package.json`],
    paths: [`${workspacePath}/**`],
  };
}

// endregion | Helpers
