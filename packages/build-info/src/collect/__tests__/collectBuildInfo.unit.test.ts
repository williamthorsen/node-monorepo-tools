import path from 'node:path';

import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { describe, expect, it, vi } from 'vitest';

import { isBuildInfo } from '../../contract/parse.ts';
import { collectBuildInfoWith } from '../collectBuildInfo.ts';
import type { GitFacts, ReadGitFactsOptions } from '../sources/readGitFacts.ts';

const FIXTURES_DIR = path.join(import.meta.dirname, 'fixtures');
const BARE_APP = path.join(FIXTURES_DIR, 'app-bare');
const JSON_APP = path.join(FIXTURES_DIR, 'app-with-changelog-json');
const MARKDOWN_APP = path.join(FIXTURES_DIR, 'app-with-changelog-md');

const NOW = new Date('2026-10-08T06:29:41.000Z');
const SHA = 'abc1234def5678abc1234def5678abc1234def56';
const OTHER_SHA = '9999999999999999999999999999999999999999';
const ACME_REPOSITORY = { provider: 'github', owner: 'acme', name: 'app', url: 'https://github.com/acme/app' };

const GIT_FACTS = {
  sha: SHA,
  ref: 'main',
  message: 'Add the widget',
  author: 'Ada Lovelace',
  time: '2026-10-08T06:00:00+00:00',
  dirty: false,
  remoteUrl: 'git@gitlab.com:acme/remote.git',
};

describe(collectBuildInfoWith, () => {
  it('fills the commit, repository, and deployment from Vercel variables without git', () => {
    const info = collectBuildInfoWith(fakeGitReader({}), {
      cwd: MARKDOWN_APP,
      now: NOW,
      env: {
        VERCEL: '1',
        VERCEL_ENV: 'production',
        VERCEL_GIT_COMMIT_SHA: SHA,
        VERCEL_GIT_COMMIT_REF: 'main',
        VERCEL_GIT_COMMIT_MESSAGE: 'Add the widget',
        VERCEL_GIT_COMMIT_AUTHOR_LOGIN: 'ada',
        VERCEL_GIT_PROVIDER: 'github',
        VERCEL_GIT_REPO_OWNER: 'acme',
        VERCEL_GIT_REPO_SLUG: 'app',
        VERCEL_DEPLOYMENT_ID: 'dpl_123',
        VERCEL_URL: 'app-abc.vercel.app',
      },
    });

    expect(info).toStrictEqual({
      schemaVersion: 1,
      name: 'fixture-app',
      version: '0.7.0',
      buildTime: '2026-10-08T06:29:41.000Z',
      host: 'vercel',
      environment: 'production',
      commit: { sha: SHA, shortSha: 'abc1234', ref: 'main', message: 'Add the widget', author: 'ada' },
      repository: ACME_REPOSITORY,
      deployment: { id: 'dpl_123', url: 'https://app-abc.vercel.app' },
      runtime: { node: process.version },
      releaseNotes: { date: '2026-10-08', markdown: '### 🎉 Features\n\n- Adds the widget.' },
    });
    expect(isBuildInfo(info)).toBe(true);
  });

  it('adds git time and dirty state to an EAS commit, taking the repository from the manifest', () => {
    const readGit = fakeGitReader({ ...GIT_FACTS, dirty: true });

    const info = collectBuildInfoWith(readGit, {
      cwd: JSON_APP,
      now: NOW,
      env: { EAS_BUILD: 'true', EAS_BUILD_PROFILE: 'preview', EAS_BUILD_GIT_COMMIT_HASH: SHA, EAS_BUILD_ID: 'b-1' },
    });

    expect(info.host).toBe('eas');
    expect(info.environment).toBe('preview');
    expect(info.commit).toStrictEqual({ ...omitRemote(GIT_FACTS), shortSha: 'abc1234', dirty: true });
    expect(info.repository).toStrictEqual(ACME_REPOSITORY);
    expect(info.deployment).toStrictEqual({ id: 'b-1' });
    expect(info.releaseNotes?.sections?.map((section) => section.title)).toStrictEqual(['🎉 Features', '🐛 Bug fixes']);
    expect(isBuildInfo(info)).toBe(true);
  });

  it('reports a GitHub Actions push build', () => {
    const readGit = fakeGitReader(GIT_FACTS);
    using tree = createTempTree(
      { 'event.json': JSON.stringify({ repository: { default_branch: 'main' } }) },
      { prefix: 'build-info-collect-' },
    );

    const info = collectBuildInfoWith(readGit, {
      cwd: BARE_APP,
      now: NOW,
      env: {
        GITHUB_ACTIONS: 'true',
        GITHUB_EVENT_NAME: 'push',
        GITHUB_EVENT_PATH: path.join(tree.dir, 'event.json'),
        GITHUB_REF_NAME: 'main',
        GITHUB_SHA: SHA,
        GITHUB_SERVER_URL: 'https://github.com',
        GITHUB_REPOSITORY: 'acme/app',
        GITHUB_RUN_ID: '9876',
      },
    });

    expect(info.host).toBe('github-actions');
    expect(info.environment).toBe('production');
    expect(info.commit).toStrictEqual({ ...omitRemote(GIT_FACTS), shortSha: 'abc1234' });
    expect(info.repository).toStrictEqual(ACME_REPOSITORY);
    expect(info.deployment).toStrictEqual({ id: '9876' });
    expect(isBuildInfo(info)).toBe(true);
  });

  it('keeps only the host commit when git reports a different HEAD', () => {
    const readGit = fakeGitReader({ ...GIT_FACTS, sha: OTHER_SHA, message: 'Merge abc into def' });

    const info = collectBuildInfoWith(readGit, {
      cwd: BARE_APP,
      now: NOW,
      env: { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_SHA: SHA, GITHUB_REF_NAME: 'feature' },
    });

    expect(info.commit).toStrictEqual({ sha: SHA, shortSha: 'abc1234', ref: 'feature' });
  });

  it('omits the commit sha on a pull request whose payload does not name the head', () => {
    const readGit = fakeGitReader({ ...GIT_FACTS, sha: OTHER_SHA, message: 'Merge abc into def' });

    const info = collectBuildInfoWith(readGit, {
      cwd: BARE_APP,
      now: NOW,
      env: {
        GITHUB_ACTIONS: 'true',
        GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_SHA: OTHER_SHA,
        GITHUB_HEAD_REF: 'feature',
      },
    });

    expect(info.commit).toBeUndefined();
    expect(isBuildInfo(info)).toBe(true);
  });

  it('takes the commit from git and the repository from the git remote on a local build', () => {
    const readGit = fakeGitReader(GIT_FACTS);

    const info = collectBuildInfoWith(readGit, { cwd: MARKDOWN_APP, now: NOW, env: { NODE_ENV: 'production' } });

    expect(readGit).toHaveBeenCalledWith(MARKDOWN_APP, { tagCandidates: ['fixture-app-v0.7.0', 'v0.7.0'] });
    expect(info.host).toBe('local');
    expect(info.environment).toBe('production');
    expect(info.commit).toStrictEqual({ ...omitRemote(GIT_FACTS), shortSha: 'abc1234' });
    expect(info.repository).toStrictEqual({
      provider: 'gitlab',
      owner: 'acme',
      name: 'remote',
      url: 'https://gitlab.com/acme/remote',
    });
    expect(isBuildInfo(info)).toBe(true);
  });

  it('reports an unknown CI host', () => {
    const info = collectBuildInfoWith(fakeGitReader({}), { cwd: BARE_APP, now: NOW, env: { CI: 'true' } });

    expect(info.host).toBe('unknown');
    expect(isBuildInfo(info)).toBe(true);
  });

  it('omits the commit, repository, and release notes without git or a changelog', () => {
    expect(collectBuildInfoWith(fakeGitReader({}), { cwd: BARE_APP, now: NOW, env: {} })).toStrictEqual({
      schemaVersion: 1,
      name: 'fixture-app',
      version: '0.7.0',
      buildTime: '2026-10-08T06:29:41.000Z',
      host: 'local',
      environment: 'development',
      runtime: { node: process.version },
    });
  });

  it('does not run git when shouldReadGit is false', () => {
    const readGit = fakeGitReader(GIT_FACTS);

    const info = collectBuildInfoWith(readGit, { cwd: BARE_APP, env: {}, shouldReadGit: false });

    expect(readGit).not.toHaveBeenCalled();
    expect(info.commit).toBeUndefined();
    expect(info).not.toHaveProperty('releaseTag');
  });

  describe('release tag', () => {
    it.each<[description: string, facts: GitFacts, expected: string | undefined]>([
      [
        'the workspace tag when it exists',
        { existingTags: ['fixture-app-v0.7.0', 'v0.7.0'], isTopLevel: true },
        'fixture-app-v0.7.0',
      ],
      ['the project tag at the top level', { existingTags: ['v0.7.0'], isTopLevel: true }, 'v0.7.0'],
      ['no project tag below the top level', { existingTags: ['v0.7.0'], isTopLevel: false }, undefined],
      ['no tag when none exists', { existingTags: [], isTopLevel: true }, undefined],
    ])('records %s', (_description, facts, expected) => {
      const info = collectBuildInfoWith(fakeGitReader(facts), { cwd: BARE_APP, now: NOW, env: {} });

      expect(info.releaseTag).toBe(expected);
    });

    it('derives the workspace tag from the unscoped package name', () => {
      using tree = createTempTree({ 'package.json': JSON.stringify({ name: '@acme/web', version: '1.2.0' }) });
      const readGit = fakeGitReader({ existingTags: ['web-v1.2.0'] });

      const info = collectBuildInfoWith(readGit, { cwd: tree.dir, now: NOW, env: {} });

      expect(readGit).toHaveBeenCalledWith(tree.dir, { tagCandidates: ['web-v1.2.0', 'v1.2.0'] });
      expect(info.releaseTag).toBe('web-v1.2.0');
    });

    it('looks only for the tag that tagPrefix names, at any level', () => {
      const readGit = fakeGitReader({ existingTags: ['apps/web@0.7.0'], isTopLevel: false });

      const info = collectBuildInfoWith(readGit, { cwd: BARE_APP, now: NOW, env: {}, tagPrefix: 'apps/web@' });

      expect(readGit).toHaveBeenCalledWith(BARE_APP, { tagCandidates: ['apps/web@0.7.0'] });
      expect(info.releaseTag).toBe('apps/web@0.7.0');
    });

    it('places the release tag after the environment', () => {
      const info = collectBuildInfoWith(fakeGitReader({ existingTags: ['fixture-app-v0.7.0'] }), {
        cwd: BARE_APP,
        now: NOW,
        env: {},
      });

      expect(Object.keys(info).slice(5, 7)).toStrictEqual(['environment', 'releaseTag']);
      expect(isBuildInfo(info)).toBe(true);
    });
  });

  it('defaults the build time to the time of the call', () => {
    vi.useFakeTimers({ now: NOW });
    try {
      expect(collectBuildInfoWith(fakeGitReader({}), { cwd: BARE_APP, env: {} }).buildTime).toBe(
        '2026-10-08T06:29:41.000Z',
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

// region | Helpers

/** Returns a git reader that reports `facts` for any directory. */
function fakeGitReader(facts: GitFacts) {
  return vi.fn<(cwd: string, options: Required<ReadGitFactsOptions>) => GitFacts>(() => facts);
}

/** Returns the git facts without the remote, which the commit does not report. */
function omitRemote({ remoteUrl: _remoteUrl, ...facts }: typeof GIT_FACTS): Omit<typeof GIT_FACTS, 'remoteUrl'> {
  return facts;
}

// endregion | Helpers
