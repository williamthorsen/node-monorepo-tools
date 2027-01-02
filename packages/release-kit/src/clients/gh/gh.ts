import { execFileSync } from 'node:child_process';

import { GIT_OUTPUT_LIMIT_BYTES } from '@williamthorsen/nmr-core';

import { describeProcessFailure } from '../../portable/describeProcessFailure.ts';

/** Returns the arguments of the `gh api` call that prints the name of every Release's tag, one per line. */
export function buildReleaseTagListArgs(): string[] {
  return ['api', '--paginate', 'repos/{owner}/{repo}/releases', '--jq', '.[].tag_name'];
}

/**
 * Returns the arguments of the `gh api graphql` call that prints every tag pushed to GitHub, one per line, as its name
 * and the committer date of the commit that it points to, separated by a tab. The date is empty for a tag whose
 * target is not a commit.
 */
export function buildRemoteTagListArgs(): string[] {
  return [
    'api',
    'graphql',
    '--paginate',
    '-F',
    'owner={owner}',
    '-F',
    'name={repo}',
    '-f',
    `query=${REMOTE_TAG_QUERY}`,
    '--jq',
    '.data.repository.refs.nodes[] | [.name, (.target.committedDate // .target.target.committedDate // "")] | @tsv',
  ];
}

/**
 * Returns the arguments of the `gh release create` that publishes `tag` with `notes` as its body. `--verify-tag` makes
 * gh fail rather than create a tag that is absent from GitHub.
 */
export function buildReleaseCreateArgs(
  tag: string,
  notes: string,
  options: { isLatestSuppressed?: boolean } = {},
): string[] {
  return [
    'release',
    'create',
    tag,
    '--title',
    tag,
    '--notes',
    notes,
    '--verify-tag',
    ...(options.isLatestSuppressed === true ? ['--latest=false'] : []),
  ];
}

/** Parses the lines that `buildRemoteTagListArgs` prints into tags, skipping a line without a name. */
export function parseRemoteTagLines(lines: readonly string[]): RemoteTag[] {
  const remoteTags: RemoteTag[] = [];
  for (const line of lines) {
    const [name = '', committedAt = ''] = line.split('\t', 2);
    if (name !== '') {
      remoteTags.push({ name, committedAt: committedAt === '' ? undefined : committedAt });
    }
  }
  return remoteTags;
}

/** A tag pushed to GitHub, with the ISO 8601 committer date of its commit, or `undefined` when it is not a commit's. */
export interface RemoteTag {
  name: string;
  committedAt: string | undefined;
}

/** The gh operations that release-kit runs, each throwing when gh fails unless it states otherwise. */
export interface Gh {
  /**
   * Creates a GitHub Release for `tag`, titled with the tag, with gh's output on the terminal, or on stderr when
   * `isStdoutReserved` is set, so that stdout keeps only the caller's own output. `isLatestSuppressed` keeps GitHub
   * from marking the Release latest.
   */
  createRelease(
    tag: string,
    notes: string,
    options?: { isLatestSuppressed?: boolean; isStdoutReserved?: boolean },
  ): void;
  /** Reports whether the `gh` CLI can be run; never throws. */
  isAvailable(): boolean;
  /** Lists the tag name of every Release of the current repository, drafts included when the caller can see them. */
  listReleaseTags(): string[];
  /** Lists every tag pushed to the current repository on GitHub, with the date of its commit. */
  listRemoteTags(): RemoteTag[];
  /** Triggers the workflow defined by `workflowFile`, with gh's output on the terminal. */
  runWorkflow(workflowFile: string): void;
}

/** The `Gh` that runs the `gh` CLI in the process's working directory. */
export const realGh: Gh = {
  createRelease: (tag, notes, options) => {
    const isLatestSuppressed = options?.isLatestSuppressed === true;
    execFileSync('gh', buildReleaseCreateArgs(tag, notes, { isLatestSuppressed }), {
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
  listRemoteTags: () => parseRemoteTagLines(readGhLines(buildRemoteTagListArgs())),
  runWorkflow: (workflowFile) => {
    execFileSync('gh', ['workflow', 'run', workflowFile], { stdio: 'inherit' });
  },
};

// region | Helpers

/** Lists the repository's tags, with the committer date of each tag's commit, peeling an annotated tag once. */
const REMOTE_TAG_QUERY = `query($owner: String!, $name: String!, $endCursor: String) {
  repository(owner: $owner, name: $name) {
    refs(refPrefix: "refs/tags/", first: 100, after: $endCursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        name
        target {
          ... on Commit { committedDate }
          ... on Tag { target { ... on Commit { committedDate } } }
        }
      }
    }
  }
}`;

/** Runs gh with `args` and returns its non-empty output lines, throwing with gh's stderr when gh fails. */
function readGhLines(args: string[]): string[] {
  let output: string;
  try {
    output = execFileSync('gh', args, { encoding: 'utf8', maxBuffer: GIT_OUTPUT_LIMIT_BYTES, stdio: 'pipe' });
  } catch (error: unknown) {
    throw new Error(`gh ${args.slice(0, 3).join(' ')} failed: ${describeProcessFailure(error)}`, { cause: error });
  }
  return output.split('\n').filter((line) => line !== '');
}

// endregion | Helpers
