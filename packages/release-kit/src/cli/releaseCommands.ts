import { createCli } from '@williamthorsen/nmr-core/cli';

import { commitCommand } from '../prepare/commitCommand.ts';
import { prepareCommand } from '../prepare/prepareCommand.ts';
import { PUBLISH_REPORT_ENV_VAR, publishCommand } from '../publish/publishCommand.ts';
import { REGISTRY_WAIT_TIMEOUT_MS } from '../publish/waitForRegistryVersions.ts';
import { pushCommand } from '../push/pushCommand.ts';
import { createGithubReleaseCommand } from '../release-notes/createGithubReleaseCommand.ts';
import { parseRequestedTags } from '../tags/parseRequestedTags.ts';
import { tagCommand } from '../tags/tagCommand.ts';
import { type CommandContext, CONFIG_FLAG, runReportingFailures } from './commandKit.ts';
import { enterRepoRoot } from './enterRepoRoot.ts';

const { defineCommand } = createCli<CommandContext>();

const TAGS_FLAG = {
  type: 'string',
  valueHint: 'tag1,tag2',
} as const;

export const prepare = defineCommand({
  summary: 'Run release preparation (auto-discovers workspaces)',
  description: 'Run release preparation with automatic workspace discovery.',
  flags: {
    ...CONFIG_FLAG,
    isDryRun: { type: 'boolean', long: 'dry-run', description: 'Run without modifying any files' },
    bump: {
      type: 'string',
      description: 'Set the level of every release that happens; does not trigger one',
      choices: ['major', 'minor', 'patch'],
    },
    setVersion: {
      type: 'string',
      long: 'set-version',
      description:
        "Set an explicit version; bypasses the changelog-derived bump. In monorepo mode, name each workspace or directory target: --set-version=arrays@1.0.0[,strings@2.0.0]. Rejected when a composite (a 'project' block or a releases composite) is configured.",
      valueHint: 'X.Y.Z',
    },
    shouldForce: {
      type: 'boolean',
      long: 'force',
      description:
        'Release even when the last tag is not followed by any commits, or by any bump-worthy ones. Defaults to patch when --bump is not given; use --bump=X for a different level.',
    },
    shouldSkipGitChecks: {
      type: 'boolean',
      long: 'no-git-checks',
      description: 'Skip the clean-working-tree check',
      short: 'n',
    },
    only: {
      type: 'string',
      description:
        "Release only the named release targets and their dependents (comma-separated, monorepo only). A composite declared under 'releases' releases only when named; a 'project' block's release is skipped.",
      valueHint: 'name1,name2',
    },
    shouldIncludeReleaseNotes: {
      type: 'boolean',
      long: 'with-release-notes',
      description:
        'Also write per-workspace release-notes previews under <workspacePath>/docs/ (docs/README.v<version>.md and docs/RELEASE_NOTES.v<version>.md). Recommended .gitignore entry: packages/*/docs/*.v*.md (or docs/*.v*.md).',
    },
  },
  run: ({ flags, context }) =>
    runReportingFailures(context.styles, async () => {
      enterRepoRoot();
      await prepareCommand({
        bumpOverride: flags.bump,
        configPath: flags.config,
        isDryRun: flags.isDryRun,
        onlyNames: flags.only?.split(','),
        setVersion: flags.setVersion,
        shouldForce: flags.shouldForce,
        shouldIncludeReleaseNotes: flags.shouldIncludeReleaseNotes,
        shouldSkipGitChecks: flags.shouldSkipGitChecks,
        styles: context.styles,
      });
    }),
});

export const commit = defineCommand({
  summary: 'Stage changes and create the release commit',
  description: 'Stage all changes and create the release commit using the tags and summary produced by `prepare`.',
  flags: {
    isDryRun: { type: 'boolean', long: 'dry-run', description: 'Preview the commit message without creating it' },
  },
  run: ({ flags, context }) =>
    runReportingFailures(context.styles, () => {
      enterRepoRoot();
      commitCommand({ isDryRun: flags.isDryRun });
    }),
});

export const tag = defineCommand({
  summary: 'Create annotated git tags from the tags file',
  description: 'Create annotated git tags from the tags file produced by `prepare`.',
  flags: {
    isDryRun: { type: 'boolean', long: 'dry-run', description: 'Preview without creating tags' },
    shouldSkipGitChecks: { type: 'boolean', long: 'no-git-checks', description: 'Skip the dirty-working-tree check' },
  },
  run: ({ flags, context }) =>
    runReportingFailures(context.styles, () => {
      enterRepoRoot();
      tagCommand({ isDryRun: flags.isDryRun, shouldSkipGitChecks: flags.shouldSkipGitChecks, styles: context.styles });
    }),
});

export const push = defineCommand({
  summary: 'Push the release commit and tags (one push per tag)',
  description:
    'Push the release commit and each tag individually, so that GitHub Actions starts a separate workflow run for each tag.',
  flags: {
    ...CONFIG_FLAG,
    isDryRun: { type: 'boolean', long: 'dry-run', description: 'Preview without pushing' },
    tags: { ...TAGS_FLAG, description: 'Only push the named tags (comma-separated, full tag names)' },
    tagsOnly: { type: 'boolean', description: 'Skip the branch push (push tags only)' },
  },
  run: ({ flags, context }) =>
    runReportingFailures(context.styles, async () => {
      enterRepoRoot();
      await pushCommand({
        configPath: flags.config,
        isDryRun: flags.isDryRun,
        tags: parseRequestedTags(flags.tags),
        tagsOnly: flags.tagsOnly,
        styles: context.styles,
      });
    }),
});

export const publish = defineCommand({
  summary: 'Publish packages with release tags on HEAD',
  description: `Publish packages that have release tags on HEAD. Operates only on workspaces whose package.json#private is absent or false. Without --tags, unpublishable workspaces are silently filtered out. With --tags, an unpublishable tag is skipped with a warning while any publishable tags are still published. A project tag is never published. After publishing, waits up to ${REGISTRY_WAIT_TIMEOUT_MS / 60_000} minutes for the registry to list each published version, and fails if one does not appear; a dry run does not wait. A dry run on a HEAD without release tags previews every publishable workspace at its manifest version.`,
  flags: {
    ...CONFIG_FLAG,
    isDryRun: { type: 'boolean', long: 'dry-run', description: 'Preview without publishing' },
    shouldSkipGitChecks: { type: 'boolean', long: 'no-git-checks', description: 'Skip the clean-working-tree check' },
    tags: { ...TAGS_FLAG, description: 'Only publish the named tags (comma-separated, full tag names)' },
    shouldGenerateProvenance: {
      type: 'boolean',
      long: 'provenance',
      description: 'Generate a provenance statement (requires OIDC; not supported by classic yarn)',
    },
  },
  epilog: `Environment:
  ${PUBLISH_REPORT_ENV_VAR}
      Path to which a failed publish writes a JSON diagnosis of its cause and remedy.`,
  run: ({ flags, context }) =>
    runReportingFailures(context.styles, async () => {
      enterRepoRoot();
      await publishCommand({
        configPath: flags.config,
        isDryRun: flags.isDryRun,
        shouldGenerateProvenance: flags.shouldGenerateProvenance,
        shouldSkipGitChecks: flags.shouldSkipGitChecks,
        tags: parseRequestedTags(flags.tags),
        styles: context.styles,
      });
    }),
});

export const createGithubRelease = defineCommand({
  summary: 'Create GitHub Releases from changelog.json for tags on HEAD, or for every tag without one',
  description:
    'Create GitHub Releases from changelog.json for tags on HEAD. With --all-tags, consider instead every release tag pushed to GitHub that does not have a Release, to create the Releases that earlier runs missed, oldest first, marking latest only a Release on the newest release commit. A Release never creates a tag: gh fails for a tag that has not been pushed. Every tag whose changelog has all-audience content gets a Release, including the tag of a private (package.json#private) workspace and a project tag. In GitHub Actions, each tag that does not get a Release produces a warning annotation that names the tag and the reason.',
  examples: [
    { command: '{invocation}', description: 'Create a Release for each release tag on HEAD' },
    {
      command: '{invocation} --all-tags --dry-run',
      description: 'List the release tags on GitHub that would get a missing Release',
    },
  ],
  flags: {
    ...CONFIG_FLAG,
    isAllTags: {
      type: 'boolean',
      long: 'all-tags',
      description:
        'Consider every release tag pushed to GitHub that does not have a Release, not only the tags on HEAD',
    },
    isDryRun: { type: 'boolean', long: 'dry-run', description: 'Preview without creating releases' },
    isJson: { type: 'boolean', long: 'json', description: 'Print the result as JSON on stdout' },
    tags: { ...TAGS_FLAG, description: 'Only create releases for the named tags (comma-separated, full tag names)' },
  },
  run: ({ flags, context }) =>
    runReportingFailures(context.styles, async () => {
      enterRepoRoot();
      await createGithubReleaseCommand({
        configPath: flags.config,
        isAllTags: flags.isAllTags,
        isDryRun: flags.isDryRun,
        isJson: flags.isJson,
        tags: parseRequestedTags(flags.tags),
        styles: context.styles,
      });
    }),
});
