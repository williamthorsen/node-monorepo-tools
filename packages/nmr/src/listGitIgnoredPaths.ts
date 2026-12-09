import { runGit } from '@williamthorsen/nmr-core';

/**
 * Lists the untracked paths that git ignores under `dir`, relative to it and POSIX-separated, sorted. An ignored
 * directory is one entry ending in `/`, standing for everything beneath it, and the list reaches into untracked
 * directories; a tracked file, and an untracked directory that is not itself ignored, never appear.
 *
 * Returns an empty list whenever git does not answer, outside a repository or with git missing, so that a caller
 * excluding these paths over-reports rather than hides a path.
 */
export function listGitIgnoredPaths(dir: string): string[] {
  // `--directory` also lists an untracked directory that is not ignored when everything in it is, which
  // `filterIgnoredPaths` drops.
  const listing = runGit(['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'], dir);

  if (!listing.ok || listing.stdout === '') return [];

  return filterIgnoredPaths(listing.stdout, dir).toSorted();
}

// region | Helpers

/**
 * Returns the paths of a NUL-separated listing that an ignore pattern matches, or an empty list when git fails.
 *
 * `--non-matching` makes git exit 0 when no path is ignored, so that a failure means git did not answer. Each
 * record is four fields, source, line number, pattern, and path, and a pattern starting with `!` re-includes the
 * path.
 */
function filterIgnoredPaths(listing: string, dir: string): string[] {
  const result = runGit(['check-ignore', '--verbose', '--non-matching', '--stdin', '-z'], dir, { input: listing });

  if (!result.ok) return [];

  const fields = result.stdout.split('\0');
  const ignoredPaths: string[] = [];
  for (let index = 0; index + 3 < fields.length; index += 4) {
    const pattern = fields[index + 2] ?? '';
    const path = fields[index + 3] ?? '';
    if (pattern !== '' && !pattern.startsWith('!')) ignoredPaths.push(path);
  }

  return ignoredPaths;
}

// endregion | Helpers
