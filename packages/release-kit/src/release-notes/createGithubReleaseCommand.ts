import { formatStatusLine, type StreamStyles } from '@williamthorsen/nmr-core';

import { describeChangelogFileProblem } from '../changelog/changelog-entries.ts';
import { type Gh, realGh, type RemoteTag } from '../clients/gh/gh.ts';
import { deriveReleaseNotesConfig } from '../config/deriveReleaseNotesConfig.ts';
import { loadUsableConfig } from '../config/loadValidatedConfig.ts';
import { formatWorkflowWarning } from '../portable/formatWorkflowWarning.ts';
import { chainUserError, prefixUserError } from '../portable/user-error-chaining.ts';
import { resolveCommandTags, resolveCommandTagSets } from '../tags/resolveCommandTags.ts';
import type { ResolvedTag } from '../tags/resolveReleaseTags.ts';
import { createGithubReleases, type CreateReleaseSkipReason, type SkippedReleaseTag } from './createGithubRelease.ts';

export interface CreateGithubReleaseCommandOptions {
  configPath: string | undefined;
  /** Replaces the `gh` client that lists and creates Releases. */
  gh?: Gh;
  /** Whether to consider every release tag pushed to GitHub that lacks a Release, rather than the tags on HEAD. */
  isAllTags: boolean;
  isDryRun: boolean;
  /** Whether to print the result as one JSON document on stdout. */
  isJson: boolean;
  /** The tag names that `--tags` selects, or `undefined` for every candidate release tag. */
  tags: string[] | undefined;
  styles: StreamStyles;
}

/**
 * The document that `create-github-release --json` prints. Under `--dry-run`, `created` lists the tags that would get
 * a Release. `alreadyReleased` lists the tags that `--all-tags` passed over because they have a Release, and is empty
 * without it. Each array is sorted by tag.
 */
export interface CreateGithubReleaseJson {
  isDryRun: boolean;
  created: string[];
  skipped: Array<{ tag: string; reason: CreateReleaseSkipReason }>;
  alreadyReleased: string[];
}

/**
 * Runs the CLI `create-github-release` command: creates GitHub Releases from `changelog.json` for the tags on HEAD, or
 * with `isAllTags` for every release tag pushed to GitHub that lacks a Release, narrowed by a comma-separated `--tags`
 * subset, without publishing to npm.
 *
 * Every tag whose changelog has all-audience content gets a Release, whatever its `package.json#private` says. In
 * GitHub Actions, each tag that does not get one also produces a warning annotation on the run.
 */
export async function createGithubReleaseCommand(options: CreateGithubReleaseCommandOptions): Promise<void> {
  const result = await runCreateGithubRelease(options);
  if (options.isJson) {
    console.info(JSON.stringify(buildJsonDocument(result, options.isDryRun)));
  } else {
    renderText(result, options);
  }
  renderWorkflowAnnotations(result, options.isJson);
}

// region | Helpers

/** A tag to create a Release for, marked when its Release must not become latest. */
type PendingTag = ResolvedTag & { isLatestSuppressed?: boolean };

/** What a run of `create-github-release` did, before rendering. */
interface CreateGithubReleaseResult {
  alreadyReleased: string[];
  createdTags: string[];
  dryRunCommands: string[][];
  /** Whether the run resolved any candidate tag; false when the config excludes every one. */
  hasCandidates: boolean;
  skippedTags: SkippedReleaseTag[];
}

/** Builds the `--json` document from a run's result. */
function buildJsonDocument(result: CreateGithubReleaseResult, isDryRun: boolean): CreateGithubReleaseJson {
  return {
    isDryRun,
    created: result.createdTags.toSorted(),
    skipped: result.skippedTags
      .map(({ tag, reason }) => ({ tag, reason }))
      .toSorted((left, right) => left.tag.localeCompare(right.tag)),
    alreadyReleased: result.alreadyReleased.toSorted(),
  };
}

/** Describes a skip caused by the `changelog.json` itself, or returns `undefined` for a skip caused by its content. */
function describeFileProblem(skippedTag: SkippedReleaseTag): string | undefined {
  return skippedTag.reason === 'missing-file' || skippedTag.reason === 'unreadable-file'
    ? describeSkipReason(skippedTag)
    : undefined;
}

/** Describes why the tag did not get a Release. */
function describeSkipReason(skippedTag: SkippedReleaseTag): string {
  switch (skippedTag.reason) {
    case 'missing-file':
      return describeChangelogFileProblem('missing', skippedTag.changelogJsonPath);
    case 'unreadable-file':
      return describeChangelogFileProblem('unreadable', skippedTag.changelogJsonPath);
    case 'no-entry':
      return 'changelog.json does not have an entry for this release';
    case 'no-audience-content':
      return 'changelog.json does not have any all-audience content for this release';
    case 'empty-body':
      return 'the release notes for this release are empty';
  }
}

/**
 * Orders the backfill oldest commit first and keeps every Release off the newest release commit from being marked
 * latest. The Releases on that commit are created last and left to GitHub's default, so that the last one created
 * becomes latest, as in a tag-push run for that commit. An undated tag neither sets the newest date nor gets latest.
 */
function planBackfillOrder(
  unreleasedTags: readonly ResolvedTag[],
  allReleaseTags: readonly ResolvedTag[],
  remoteTags: readonly RemoteTag[],
): PendingTag[] {
  const timeByTag = new Map<string, number>();
  for (const { name, committedAt } of remoteTags) {
    if (committedAt !== undefined) {
      timeByTag.set(name, Date.parse(committedAt));
    }
  }

  let newestTime = -Infinity;
  for (const { tag } of allReleaseTags) {
    newestTime = Math.max(newestTime, timeByTag.get(tag) ?? -Infinity);
  }

  return unreleasedTags
    .map((resolvedTag) => ({ resolvedTag, time: timeByTag.get(resolvedTag.tag) }))
    .toSorted((left, right) => (left.time ?? -Infinity) - (right.time ?? -Infinity))
    .map(({ resolvedTag, time }) =>
      time !== undefined && time === newestTime ? resolvedTag : { ...resolvedTag, isLatestSuppressed: true },
    );
}

/** Reads the tags pushed to GitHub and the tags that already have a Release, failing with the operation named. */
function readGithubTags(gh: Gh): { remoteTags: RemoteTag[]; releasedTags: Set<string> } {
  try {
    return { remoteTags: gh.listRemoteTags(), releasedTags: new Set(gh.listReleaseTags()) };
  } catch (error: unknown) {
    throw chainUserError('Failed to read the tags and Releases of the repository from GitHub', error);
  }
}

/** Prints the text report of a run: dry-run commands, skips, and, under `--all-tags`, what changed. */
function renderText(result: CreateGithubReleaseResult, options: CreateGithubReleaseCommandOptions): void {
  const { isAllTags, isDryRun, styles } = options;
  for (const args of result.dryRunCommands) {
    console.info(`[dry-run] Would run: gh ${args.join(' ')}`);
  }

  const contentSkips: SkippedReleaseTag[] = [];
  for (const skippedTag of result.skippedTags) {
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
  if (contentSkips.length > 0) {
    const formattedSkips = contentSkips.map((s) => `${s.tag} (${s.reason})`).join(', ');
    console.info(`Skipped ${contentSkips.length} tag(s) without releasable content: ${formattedSkips}.`);
  }

  if (!isAllTags) {
    return;
  }

  if (result.alreadyReleased.length > 0) {
    console.info(`${result.alreadyReleased.length} release tag(s) already have a GitHub Release.`);
  }
  if (result.createdTags.length > 0) {
    const verb = isDryRun ? 'Would create' : 'Created';
    console.info(`${verb} ${result.createdTags.length} GitHub Release(s): ${result.createdTags.join(', ')}.`);
  } else if (result.hasCandidates) {
    console.info('Every release tag with releasable content has a GitHub Release.');
  } else {
    console.info('The repository does not have any release tags on GitHub.');
  }
}

/**
 * In GitHub Actions, prints a warning annotation for each tag that did not get a Release: on stdout, or on stderr
 * under `--json` so that stdout keeps only the document.
 */
function renderWorkflowAnnotations(result: CreateGithubReleaseResult, isJson: boolean): void {
  if (process.env['GITHUB_ACTIONS'] !== 'true') {
    return;
  }
  for (const skippedTag of result.skippedTags) {
    const annotation = formatWorkflowWarning(
      'No GitHub Release',
      `${skippedTag.tag}: ${describeSkipReason(skippedTag)}`,
    );
    if (isJson) {
      console.warn(annotation);
    } else {
      console.info(annotation);
    }
  }
}

/** Resolves the candidate tags, drops those that already have a Release under `--all-tags`, and creates the rest. */
async function runCreateGithubRelease({
  configPath,
  gh,
  isAllTags,
  isDryRun,
  isJson,
  tags,
  styles,
}: CreateGithubReleaseCommandOptions): Promise<CreateGithubReleaseResult> {
  const userConfig = await loadUsableConfig(styles.stderr, configPath);

  let resolvedTags: ResolvedTag[];
  let releasedTags = new Set<string>();
  let pendingTags: PendingTag[];
  if (isAllTags) {
    const githubTags = readGithubTags(gh ?? realGh);
    releasedTags = githubTags.releasedTags;
    const tagSets = resolveCommandTagSets(tags, userConfig, {
      candidateTags: githubTags.remoteTags.map((t) => t.name),
    });
    resolvedTags = tagSets.selected;
    const unreleasedTags = resolvedTags.filter((t) => !releasedTags.has(t.tag));
    // Every release tag decides which commit is newest, so that a `--tags` subset is compared with the rest.
    pendingTags = planBackfillOrder(unreleasedTags, tagSets.all, githubTags.remoteTags);
  } else {
    resolvedTags = resolveCommandTags(tags, userConfig);
    pendingTags = resolvedTags;
  }

  const alreadyReleased = resolvedTags.filter((t) => releasedTags.has(t.tag)).map((t) => t.tag);
  const hasCandidates = resolvedTags.length > 0;
  // The config may exclude the workspace of every candidate tag.
  if (pendingTags.length === 0) {
    return { alreadyReleased, createdTags: [], dryRunCommands: [], hasCandidates, skippedTags: [] };
  }

  const { changelogJsonOutputPath, sectionOrder } = deriveReleaseNotesConfig(userConfig);

  try {
    const outcome = createGithubReleases(pendingTags, changelogJsonOutputPath, isDryRun, {
      ...(gh !== undefined && { gh }),
      ...(isJson && { isStdoutReserved: true }),
      sectionOrder,
    });
    return { alreadyReleased, hasCandidates, ...outcome };
  } catch (error: unknown) {
    throw prefixUserError('Failed to create GitHub Releases', error);
  }
}

// endregion | Helpers
