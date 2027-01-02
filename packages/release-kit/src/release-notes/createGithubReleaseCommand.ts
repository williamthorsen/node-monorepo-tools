import { formatStatusLine, type StreamStyles } from '@williamthorsen/nmr-core';

import { describeChangelogFileProblem } from '../changelog/changelog-entries.ts';
import { deriveReleaseNotesConfig } from '../config/deriveReleaseNotesConfig.ts';
import { loadUsableConfig } from '../config/loadValidatedConfig.ts';
import { prefixUserError } from '../portable/user-error-chaining.ts';
import { resolveCommandTags } from '../tags/resolveCommandTags.ts';
import { createGithubReleases, type SkippedReleaseTag } from './createGithubRelease.ts';

export interface CreateGithubReleaseCommandOptions {
  configPath: string | undefined;
  isDryRun: boolean;
  /** The tag names that `--tags` selects, or `undefined` for every release tag on HEAD. */
  tags: string[] | undefined;
  styles: StreamStyles;
}

/**
 * Runs the CLI `create-github-release` command: creates GitHub Releases from `changelog.json` for the tags on HEAD, or
 * a comma-separated `--tags` subset, without publishing to npm.
 *
 * Every tag whose changelog has all-audience content gets a Release, whatever its `package.json#private` says.
 */
export async function createGithubReleaseCommand({
  configPath,
  isDryRun,
  tags,
  styles,
}: CreateGithubReleaseCommandOptions): Promise<void> {
  const userConfig = await loadUsableConfig(styles.stderr, configPath);

  const resolvedTags = resolveCommandTags(tags, userConfig);
  // The config may exclude the workspace of every tag on HEAD.
  if (resolvedTags.length === 0) {
    return;
  }

  const { changelogJsonOutputPath, sectionOrder } = deriveReleaseNotesConfig(userConfig);

  let outcome;
  try {
    outcome = createGithubReleases(resolvedTags, changelogJsonOutputPath, isDryRun, { sectionOrder });
  } catch (error: unknown) {
    throw prefixUserError('Failed to create GitHub Releases', error);
  }

  const contentSkips: SkippedReleaseTag[] = [];
  for (const skippedTag of outcome.skippedTags) {
    const fileProblem = describeFileProblem(skippedTag);
    if (fileProblem === undefined) {
      contentSkips.push(skippedTag);
    } else {
      console.warn(
        `  ${formatStatusLine(styles.stderr, 'warning', `Skipping GitHub Release for ${skippedTag.tag}: ${fileProblem}`)}`,
      );
    }
  }

  // `resolveCommandTags` has already rejected an unknown tag, so a tag skipped here exists in git and doesn't have any
  // releasable content.
  if (contentSkips.length === 0) {
    return;
  }
  const formattedSkips = contentSkips.map((s) => `${s.tag} (${s.reason})`).join(', ');
  console.info(`Skipped ${contentSkips.length} tag(s) without releasable content: ${formattedSkips}.`);
}

// region | Helpers

/** Describes a skip caused by the `changelog.json` itself, or returns `undefined` for a skip caused by its content. */
function describeFileProblem(skippedTag: SkippedReleaseTag): string | undefined {
  switch (skippedTag.reason) {
    case 'missing-file':
      return describeChangelogFileProblem('missing', skippedTag.changelogJsonPath);
    case 'unreadable-file':
      return describeChangelogFileProblem('unreadable', skippedTag.changelogJsonPath);
    default:
      return undefined;
  }
}

// endregion | Helpers
