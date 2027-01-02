import type { StreamStyles } from '@williamthorsen/nmr-core';
import { type CapturedStdio, captureStdio } from '@williamthorsen/toolbelt.testing';
import { silenceConsole, throwOnProcessExit } from '@williamthorsen/toolbelt.vitest';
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

vi.mock(import('../../config/loadConfig.ts'), async (importOriginal) => {
  const originalModule = await importOriginal();
  return {
    ...originalModule,
    loadConfig: mockLoadConfig,
    readRootPackageVersion: () => ({ doesExist: true, version: '1.0.0' }),
  };
});

import { makeCreateGithubReleaseOptions } from '../../test-utils/command-options.ts';
import { createGithubReleaseCommand } from '../createGithubReleaseCommand.ts';

const PLAIN_STYLES: StreamStyles = { stderr: 'plain', stdout: 'plain' };

describe(createGithubReleaseCommand, () => {
  let stdioCapture: CapturedStdio;

  beforeEach(() => {
    stdioCapture = captureStdio();
    applyCreateGithubReleaseCommandDefaults();
    void throwOnProcessExit();
    vi.stubEnv('GITHUB_ACTIONS', '');
  });

  afterEach(() => {
    stdioCapture[Symbol.dispose]();
    resetCreateGithubReleaseCommandMocks();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe('workflow annotations', () => {
    const SKIPPED_TAGS = [
      { tag: 'core-v1.3.0', reason: 'missing-file', changelogJsonPath: 'packages/core/.meta/changelog.json' },
      { tag: 'extra-v0.1.0', reason: 'unreadable-file', changelogJsonPath: 'packages/extra/.meta/changelog.json' },
      { tag: 'a-v1.0.0', reason: 'no-entry', changelogJsonPath: 'packages/a/.meta/changelog.json' },
      { tag: 'b-v1.0.0', reason: 'no-audience-content', changelogJsonPath: 'packages/b/.meta/changelog.json' },
      { tag: 'c-v1.0.0', reason: 'empty-body', changelogJsonPath: 'packages/c/.meta/changelog.json' },
    ];

    it('prints a warning annotation for each tag that does not get a Release in GitHub Actions', async () => {
      using silent = silenceConsole(['info', 'warn']);
      vi.stubEnv('GITHUB_ACTIONS', 'true');
      mockCreateGithubReleases.mockReturnValue({ createdTags: [], dryRunCommands: [], skippedTags: SKIPPED_TAGS });

      await createGithubReleaseCommand(makeCreateGithubReleaseOptions({ styles: PLAIN_STYLES }));

      expect(listConsoleLines(silent.info).filter((line) => line.startsWith('::'))).toStrictEqual([
        '::warning title=No GitHub Release::core-v1.3.0: packages/core/.meta/changelog.json not found',
        '::warning title=No GitHub Release::extra-v0.1.0: could not parse packages/extra/.meta/changelog.json',
        '::warning title=No GitHub Release::a-v1.0.0: changelog.json does not have an entry for this release',
        '::warning title=No GitHub Release::b-v1.0.0: changelog.json does not have any all-audience content for this release',
        '::warning title=No GitHub Release::c-v1.0.0: the release notes for this release are empty',
      ]);
    });

    it('does not print an annotation outside GitHub Actions', async () => {
      using silent = silenceConsole(['info', 'warn']);
      mockCreateGithubReleases.mockReturnValue({ createdTags: [], dryRunCommands: [], skippedTags: SKIPPED_TAGS });

      await createGithubReleaseCommand(makeCreateGithubReleaseOptions({ styles: PLAIN_STYLES }));

      expect(listConsoleLines(silent.info).filter((line) => line.startsWith('::'))).toStrictEqual([]);
    });
  });
});
