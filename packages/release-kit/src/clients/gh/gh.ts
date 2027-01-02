import { execFileSync } from 'node:child_process';

import { GIT_OUTPUT_LIMIT_BYTES } from '@williamthorsen/nmr-core';

/** Returns the arguments of the `gh api` call that prints the name of every Release's tag, one per line. */
export function buildReleaseTagListArgs(): string[] {
  return ['api', '--paginate', 'repos/{owner}/{repo}/releases', '--jq', '.[].tag_name'];
}

/** Returns the arguments of the `gh api` call that prints the name of every tag pushed to GitHub, one per line. */
export function buildRemoteTagListArgs(): string[] {
  return ['api', '--paginate', 'repos/{owner}/{repo}/tags', '--jq', '.[].name'];
}

/** Returns the arguments of the `gh release create` that publishes `tag` with `notes` as its body. */
export function buildReleaseCreateArgs(tag: string, notes: string): string[] {
  return ['release', 'create', tag, '--title', tag, '--notes', notes];
}

/** The gh operations that release-kit runs, each throwing when gh fails unless it states otherwise. */
export interface Gh {
  /**
   * Creates a GitHub Release for `tag`, titled with the tag, with gh's output on the terminal, or on stderr when
   * `isStdoutReserved` is set, so that stdout keeps only the caller's own output.
   */
  createRelease(tag: string, notes: string, options?: { isStdoutReserved?: boolean }): void;
  /** Reports whether the `gh` CLI can be run; never throws. */
  isAvailable(): boolean;
  /** Lists the tag name of every Release of the current repository, drafts included when the caller can see them. */
  listReleaseTags(): string[];
  /** Lists the name of every tag pushed to the current repository on GitHub. */
  listRemoteTags(): string[];
  /** Triggers the workflow defined by `workflowFile`, with gh's output on the terminal. */
  runWorkflow(workflowFile: string): void;
}

/** The `Gh` that runs the `gh` CLI in the process's working directory. */
export const realGh: Gh = {
  createRelease: (tag, notes, options) => {
    execFileSync('gh', buildReleaseCreateArgs(tag, notes), {
      stdio: options?.isStdoutReserved === true ? ['inherit', process.stderr, 'inherit'] : 'inherit',
    });
  },
  isAvailable: () => {
    try {
      execFileSync('gh', ['--version'], { maxBuffer: GIT_OUTPUT_LIMIT_BYTES, stdio: 'pipe' });
      return true;
    } catch {
      return false;
    }
  },
  listReleaseTags: () => readGhLines(buildReleaseTagListArgs()),
  listRemoteTags: () => readGhLines(buildRemoteTagListArgs()),
  runWorkflow: (workflowFile) => {
    execFileSync('gh', ['workflow', 'run', workflowFile], { stdio: 'inherit' });
  },
};

// region | Helpers

/** Runs gh with `args` and returns its non-empty output lines, throwing with gh's stderr when gh fails. */
function readGhLines(args: string[]): string[] {
  let output: string;
  try {
    output = execFileSync('gh', args, { encoding: 'utf8', maxBuffer: GIT_OUTPUT_LIMIT_BYTES, stdio: 'pipe' });
  } catch (error: unknown) {
    throw new Error(`gh ${args.slice(0, 3).join(' ')} failed: ${describeGhFailure(error)}`, { cause: error });
  }
  return output.split('\n').filter((line) => line !== '');
}

/** Returns the first line of gh's stderr from a failed `execFileSync`, or the error's message when it has none. */
function describeGhFailure(error: unknown): string {
  if (error instanceof Error) {
    const stderr: unknown = Reflect.get(error, 'stderr');
    const text = typeof stderr === 'string' ? stderr : Buffer.isBuffer(stderr) ? stderr.toString('utf8') : '';
    const firstLine = text.trim().split('\n')[0];
    return firstLine === undefined || firstLine === '' ? error.message : firstLine;
  }
  return String(error);
}

// endregion | Helpers
