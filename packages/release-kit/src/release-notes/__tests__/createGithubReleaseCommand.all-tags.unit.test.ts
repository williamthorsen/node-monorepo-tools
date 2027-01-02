import { type StreamStyles, UserError } from '@williamthorsen/nmr-core';
import { type CapturedStdio, captureError, captureStdio } from '@williamthorsen/toolbelt.testing';
import { silenceConsole } from '@williamthorsen/toolbelt.vitest';
import { listConsoleLines } from '@williamthorsen/toolbelt.vitest/candidate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  applyCreateGithubReleaseCommandDefaults,
  mockCreateGithubReleases,
  mockDeriveReleaseNotesConfig,
  mockDeriveWorkspaceConfig,
  mockDiscoverWorkspaces,
  mockLoadConfig,
  mockResolveReleaseTags,
  resetCreateGithubReleaseCommandMocks,
} = await vi.hoisted(() => import('../test-utils/create-github-release-command-mocks.ts'));

vi.mock(import('../../targets/discoverWorkspaces.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  discoverWorkspaces: mockDiscoverWorkspaces,
}));

vi.mock(import('../../tags/resolveReleaseTags.ts'), () => ({
  resolveReleaseTags: mockResolveReleaseTags,
}));

vi.mock(import('../createGithubRelease.ts'), () => ({
  createGithubReleases: mockCreateGithubReleases,
}));

vi.mock(import('../../config/deriveReleaseNotesConfig.ts'), () => ({
  deriveReleaseNotesConfig: mockDeriveReleaseNotesConfig,
}));

vi.mock(import('../../config/deriveWorkspaceConfig.ts'), () => ({
  deriveWorkspaceConfig: mockDeriveWorkspaceConfig,
}));

vi.mock(import('../../config/loadConfig.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  loadConfig: mockLoadConfig,
  readRootPackageVersion: () => ({ doesExist: true, version: '1.0.0' }),
}));

import type { ResolvedTag } from '../../tags/resolveReleaseTags.ts';
import { makeCreateGithubReleaseOptions } from '../../test-utils/command-options.ts';
import { type FakeGh, makeFakeGh } from '../../test-utils/makeFakeGh.ts';
import { createGithubReleaseCommand } from '../createGithubReleaseCommand.ts';

const PLAIN_STYLES: StreamStyles = { stderr: 'plain', stdout: 'plain' };

const RESOLVED: ResolvedTag[] = ['v1.0.0', 'v1.1.0', 'v1.2.0'].map((tag) => ({
  tag,
  kind: 'package',
  dir: '.',
  workspacePath: '.',
  isPublishable: true,
}));

describe('createGithubReleaseCommand with --all-tags', () => {
  let stdioCapture: CapturedStdio;
  let gh: FakeGh;

  beforeEach(() => {
    stdioCapture = captureStdio();
    applyCreateGithubReleaseCommandDefaults();
    vi.stubEnv('GITHUB_ACTIONS', '');
    gh = makeFakeGh({
      listRemoteTags: () =>
        ['v1.2.0', 'v1.1.0', 'v1.0.0', 'unrelated'].map((name) => ({ name, committedAt: undefined })),
      listReleaseTags: () => ['v1.0.0'],
    });
    mockResolveReleaseTags.mockReturnValue(RESOLVED);
    mockCreateGithubReleases.mockReturnValue({
      createdTags: ['v1.2.0'],
      dryRunCommands: [['release', 'create', 'v1.2.0']],
      skippedTags: [{ tag: 'v1.1.0', reason: 'no-audience-content', changelogJsonPath: '.meta/changelog.json' }],
    });
  });

  afterEach(() => {
    stdioCapture[Symbol.dispose]();
    resetCreateGithubReleaseCommandMocks();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('resolves the tags pushed to GitHub and passes on only those without a Release', async () => {
    using _silent = silenceConsole(['info']);

    await createGithubReleaseCommand(makeAllTagsOptions({ isDryRun: true }));

    expect(mockResolveReleaseTags).toHaveBeenCalledWith(
      expect.objectContaining({ tags: ['v1.2.0', 'v1.1.0', 'v1.0.0', 'unrelated'] }),
    );
    expect(mockCreateGithubReleases).toHaveBeenCalledWith(RESOLVED.slice(1), '.meta/changelog.json', true, {
      gh,
      sectionOrder: ['Bug fixes', 'Features'],
    });
  });

  it('prints one sorted JSON document and nothing else on stdout', async () => {
    using silent = silenceConsole(['info']);

    await createGithubReleaseCommand(makeAllTagsOptions({ isDryRun: true, isJson: true }));

    const lines = listConsoleLines(silent.info);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toStrictEqual({
      isDryRun: true,
      created: ['v1.2.0'],
      skipped: [{ tag: 'v1.1.0', reason: 'no-audience-content' }],
      alreadyReleased: ['v1.0.0'],
    });
  });

  it('keeps gh output off stdout when it creates Releases under --json', async () => {
    using _silent = silenceConsole(['info']);

    await createGithubReleaseCommand(makeAllTagsOptions({ isJson: true }));

    expect(mockCreateGithubReleases).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      false,
      expect.objectContaining({ isStdoutReserved: true }),
    );
  });

  it('reports the dry-run commands and what would change in text mode', async () => {
    using silent = silenceConsole(['info']);

    await createGithubReleaseCommand(makeAllTagsOptions({ isDryRun: true }));

    expect(listConsoleLines(silent.info)).toStrictEqual([
      '[dry-run] Would run: gh release create v1.2.0',
      'Skipped 1 tag(s) without releasable content: v1.1.0 (no-audience-content).',
      '1 release tag(s) already have a GitHub Release.',
      'Would create 1 GitHub Release(s): v1.2.0.',
    ]);
  });

  it('says so when every release tag has a Release', async () => {
    using silent = silenceConsole(['info']);
    gh.listReleaseTags.mockReturnValue(['v1.0.0', 'v1.1.0', 'v1.2.0']);

    await createGithubReleaseCommand(makeAllTagsOptions());

    expect(mockCreateGithubReleases).not.toHaveBeenCalled();
    expect(listConsoleLines(silent.info)).toStrictEqual([
      '3 release tag(s) already have a GitHub Release.',
      'Every release tag with releasable content has a GitHub Release.',
    ]);
  });

  it('exits cleanly with empty arrays when the repository does not have any release tags', async () => {
    using silent = silenceConsole(['info']);
    gh.listRemoteTags.mockReturnValue([]);
    gh.listReleaseTags.mockReturnValue([]);
    mockResolveReleaseTags.mockReturnValue([]);

    await createGithubReleaseCommand(makeAllTagsOptions({ isDryRun: true, isJson: true }));

    expect(JSON.parse(listConsoleLines(silent.info)[0] ?? '')).toStrictEqual({
      isDryRun: true,
      created: [],
      skipped: [],
      alreadyReleased: [],
    });
  });

  it('accepts a --tags name that already has a Release and reports it as released', async () => {
    using silent = silenceConsole(['info']);

    await createGithubReleaseCommand(makeAllTagsOptions({ isJson: true, tags: ['v1.0.0'] }));

    expect(mockCreateGithubReleases).not.toHaveBeenCalled();
    expect(JSON.parse(listConsoleLines(silent.info)[0] ?? '')).toMatchObject({ alreadyReleased: ['v1.0.0'] });
  });

  it('throws a UserError naming the operation when GitHub cannot be read', async () => {
    gh.listRemoteTags.mockImplementation(() => {
      throw new Error('gh api failed: HTTP 401');
    });

    const error = await captureError(() => createGithubReleaseCommand(makeAllTagsOptions({ isJson: true })));

    expect(error).toBeInstanceOf(UserError);
    expect(String(error)).toContain('Failed to read the tags and Releases of the repository from GitHub');
    expect(stdioCapture.stdoutChunks.join('')).toBe('');
  });

  function makeAllTagsOptions(
    overrides: Parameters<typeof makeCreateGithubReleaseOptions>[0] = {},
  ): ReturnType<typeof makeCreateGithubReleaseOptions> {
    return makeCreateGithubReleaseOptions({ gh, isAllTags: true, styles: PLAIN_STYLES, ...overrides });
  }
});
