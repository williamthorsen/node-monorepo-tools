import { execFileSync } from 'node:child_process';

import { pointCwdAt } from '@williamthorsen/toolbelt.testing';
import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';

/** When a commit is dated, which decides the order in which a date-ordered walk reports it. */
export interface CommitDate {
  /** A date that git accepts, such as `2026-01-02T00:00:00Z`. Defaults to the clock. */
  date?: string;
}

/** What a fixture commit writes, and when it is dated. */
export interface CommitOptions extends CommitDate {
  /** Files to write, keyed by path relative to the repository, before staging. */
  files?: Record<string, string>;
}

/** A temp git repository, with the shorthands from which a history fixture builds itself. */
export interface GitRepoFixture {
  /** The repository's absolute path. */
  dir: string;
  /** Writes the files, stages everything, commits, and returns the new commit's full hash. */
  commit: (message: string, options?: CommitOptions) => string;
  /** Runs a git command in the repository and returns its trimmed stdout. */
  runGit: (...args: string[]) => string;
  /** Merges a branch without fast-forwarding, and returns the merge commit's full hash. */
  merge: (branch: string, message: string, options?: CommitDate) => string;
  /** Writes an annotated tag at HEAD, as `createTags.ts` does. */
  tag: (name: string) => void;
  /** Writes a file without staging it. */
  write: (path: string, contents: string) => void;
}

/**
 * Builds a git repository in a temp directory and points the process at it for the test.
 *
 * Release-kit invokes git through child processes that inherit the process's working
 * directory, so the fixture changes it for real rather than stubbing `process.cwd()`.
 *
 * Because the repository sets its own identity and disables signing, a commit does not need any
 * global git configuration on the host.
 */
export function scaffoldGitRepo(entries: Record<string, string> = {}): GitRepoFixture {
  const tree = disposeOnTestFinished(createTempTree(entries, { prefix: 'release-kit-git-' }));

  /** Runs git in the repository, dating the commit that it creates when `date` is given, and returns trimmed stdout. */
  function runGit(args: readonly string[], date?: string): string {
    return execFileSync('git', args, {
      cwd: tree.dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...(date !== undefined && { env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } }),
    }).trim();
  }

  runGit(['init', '--quiet', '--initial-branch=main']);
  runGit(['config', 'user.email', 'test@example.com']);
  runGit(['config', 'user.name', 'Test User']);
  runGit(['config', 'commit.gpgsign', 'false']);
  runGit(['config', 'tag.gpgSign', 'false']);

  disposeOnTestFinished(pointCwdAt(tree.dir, { chdir: true }));

  return {
    dir: tree.dir,
    commit: (message, options) => {
      const fileEntries = Object.entries(options?.files ?? {});
      for (const [path, contents] of fileEntries) {
        tree.write(path, contents);
      }
      runGit(['add', '-A']);
      runGit(['commit', '--quiet', '--allow-empty', '--message', message], options?.date);
      return runGit(['rev-parse', 'HEAD']);
    },
    runGit: (...args) => runGit(args),
    merge: (branch, message, options) => {
      runGit(['merge', '--quiet', '--no-ff', branch, '--message', message], options?.date);
      return runGit(['rev-parse', 'HEAD']);
    },
    tag: (name) => {
      runGit(['tag', '--annotate', name, '--message', name]);
    },
    write: (path, contents) => {
      tree.write(path, contents);
    },
  };
}
