import { spawnSync } from 'node:child_process';

import { GIT_OUTPUT_LIMIT_BYTES } from './gitOutputLimit.ts';

/** Git's stdout, or the reason that git failed. */
export type GitResult<T> = { ok: true; stdout: T } | { ok: false; error: string };

/** What git reads on stdin, and the environment that it runs in. */
export interface RunGitOptions<TInput> {
  env?: NodeJS.ProcessEnv | undefined;
  input?: TInput | undefined;
}

/**
 * Runs git and returns its stdout as text, or the reason it failed. A failure must never read as empty output: An
 * unreported change would leave a caller certifying content that is no longer there.
 */
export function runGit(args: readonly string[], cwd: string, options: RunGitOptions<string> = {}): GitResult<string> {
  const { env, input } = options;
  const result = runGitForBytes(args, cwd, {
    env,
    input: input === undefined ? undefined : Buffer.from(input, 'utf8'),
  });
  return result.ok ? { ok: true, stdout: result.stdout.toString('utf8') } : result;
}

/**
 * Runs git without a shell, so that a shell never interprets any part of a path or revision, and returns its raw
 * stdout. Git runs in `env`, or in `process.env` when `env` is absent. `GIT_OPTIONAL_LOCKS=0` stops `git status`
 * from writing its refreshed stat data back to the index.
 */
export function runGitForBytes(
  args: readonly string[],
  cwd: string,
  options: RunGitOptions<Buffer> = {},
): GitResult<Buffer> {
  const { env, input } = options;
  const result = spawnSync('git', args, {
    cwd,
    env: { ...(env ?? process.env), GIT_OPTIONAL_LOCKS: '0' },
    input,
    maxBuffer: GIT_OUTPUT_LIMIT_BYTES,
  });

  if (result.error) {
    return { ok: false, error: result.error.message };
  }
  if (result.status !== 0) {
    const stderr = result.stderr.toString('utf8').trim();
    return { ok: false, error: stderr || `\`git ${args.join(' ')}\` failed with exit code ${result.status}.` };
  }

  return { ok: true, stdout: result.stdout };
}
