import { beforeEach, describe, expect, it, vi } from 'vitest';

import { readGitFacts } from '../readGitFacts.ts';

const mockExecFileSync = vi.hoisted(() => vi.fn());

vi.mock(import('node:child_process'), () => ({ execFileSync: mockExecFileSync }));

/** Output of each git command for a clean checkout on `main`, keyed by its first argument. */
const CLEAN_OUTPUT: Readonly<Record<string, string>> = {
  log: ['a59f2f8c0ffee', 'Add the collector', 'Ada Lovelace', '2026-10-08T06:29:00+00:00'].join('\0') + '\n',
  'rev-parse': 'main\n',
  status: '',
  remote: 'git@github.com:acme/app.git\n',
};

describe(readGitFacts, () => {
  beforeEach(() => {
    mockExecFileSync.mockReset();
  });

  it('reports every fact of a clean checkout', () => {
    respondWith(CLEAN_OUTPUT);

    expect(readGitFacts('/repo')).toStrictEqual({
      sha: 'a59f2f8c0ffee',
      message: 'Add the collector',
      author: 'Ada Lovelace',
      time: '2026-10-08T06:29:00+00:00',
      ref: 'main',
      dirty: false,
      remoteUrl: 'git@github.com:acme/app.git',
    });
  });

  it('reports a checkout with a modified tracked file as dirty', () => {
    respondWith({ ...CLEAN_OUTPUT, status: ' M src/index.ts\n' });

    expect(readGitFacts('/repo').dirty).toBe(true);
  });

  it('omits the ref of a detached HEAD', () => {
    respondWith({ ...CLEAN_OUTPUT, 'rev-parse': 'HEAD\n' });

    expect(readGitFacts('/repo')).not.toHaveProperty('ref');
  });

  it('returns no facts when the git binary is absent', () => {
    mockExecFileSync.mockImplementation(() => {
      throw Object.assign(new Error('spawnSync git ENOENT'), { code: 'ENOENT' });
    });

    expect(readGitFacts('/repo')).toStrictEqual({});
  });

  it('omits only the facts of a command that exits non-zero', () => {
    respondWith({ ...CLEAN_OUTPUT, remote: undefined });

    const facts = readGitFacts('/repo');

    expect(facts).not.toHaveProperty('remoteUrl');
    expect(facts.sha).toBe('a59f2f8c0ffee');
  });

  it('does not ask about tags when no candidates are given', () => {
    respondWith(CLEAN_OUTPUT);

    const facts = readGitFacts('/repo', { tagCandidates: [] });

    expect(facts).not.toHaveProperty('existingTags');
    expect(facts).not.toHaveProperty('isTopLevel');
  });

  it('reports the candidates that exist as tags, in the order requested', () => {
    respondWith({
      ...CLEAN_OUTPUT,
      'rev-parse --show-prefix': '\n',
      'for-each-ref': 'refs/tags/v1.0.0\nrefs/tags/web-v1.0.0\n',
    });

    const facts = readGitFacts('/repo', { tagCandidates: ['web-v1.0.0', 'v1.0.0', 'api-v1.0.0'] });

    expect(facts.existingTags).toStrictEqual(['web-v1.0.0', 'v1.0.0']);
    expect(facts.isTopLevel).toBe(true);
  });

  it('ignores a listed tag that matches a candidate only as a path prefix', () => {
    respondWith({ ...CLEAN_OUTPUT, 'rev-parse --show-prefix': '\n', 'for-each-ref': 'refs/tags/v1.0.0/extra\n' });

    expect(readGitFacts('/repo', { tagCandidates: ['v1.0.0'] }).existingTags).toStrictEqual([]);
  });

  it('reports a subdirectory as not top-level', () => {
    respondWith({ ...CLEAN_OUTPUT, 'rev-parse --show-prefix': 'packages/web/\n', 'for-each-ref': '' });

    expect(readGitFacts('/repo/packages/web', { tagCandidates: ['v1.0.0'] }).isTopLevel).toBe(false);
  });

  it('omits the tag facts when their commands fail', () => {
    respondWith({ ...CLEAN_OUTPUT, 'rev-parse --show-prefix': undefined });

    const facts = readGitFacts('/repo', { tagCandidates: ['v1.0.0'] });

    expect(facts).not.toHaveProperty('existingTags');
    expect(facts).not.toHaveProperty('isTopLevel');
  });

  it('runs git in the given directory', () => {
    respondWith(CLEAN_OUTPUT);

    readGitFacts('/repo');

    expect(mockExecFileSync).toHaveBeenCalledWith('git', expect.any(Array), expect.objectContaining({ cwd: '/repo' }));
  });
});

// region | Helpers

/**
 * Answers each git command from `output` by its first two arguments, else by its first, failing as a non-zero exit when
 * neither is a key.
 */
function respondWith(output: Readonly<Record<string, string | undefined>>): void {
  mockExecFileSync.mockImplementation((_file: unknown, args: unknown) => {
    const [command, option]: unknown[] = Array.isArray(args) ? args : [];
    if (typeof command !== 'string') {
      throw new TypeError('Expected a git command');
    }
    const key = `${command} ${String(option)}`;
    const response = output[Object.hasOwn(output, key) ? key : command];
    if (response === undefined) {
      throw new Error('Command failed with exit code 128');
    }
    return response;
  });
}

// endregion | Helpers
