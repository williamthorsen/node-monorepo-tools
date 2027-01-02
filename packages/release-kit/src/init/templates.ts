import type { RepoType } from './detectRepoType.ts';

/** Renders the `.config/release-kit.config.ts` starter config, with commented-out options to customize. */
export function renderReleaseConfigScript(repoType: RepoType): string {
  if (repoType === 'monorepo') {
    return `import { defineConfig } from '@williamthorsen/release-kit/config';

export default defineConfig({
  releaseNotes: {
    shouldInjectIntoReadme: true,
  },

  // Uncomment to exclude workspaces from release processing:
  // workspaces: [
  //   { dir: 'my-package', shouldExclude: true },
  // ],

  // Formatting: prettier is auto-detected. Set formatCommand to override.

  // Uncomment to override the default version patterns:
  // versionPatterns: { major: ['!'], minor: ['feat', 'feature'], none: ['ai', 'ci', 'docs', 'tests', 'tooling'] },

  // Uncomment to add custom work types (merged with defaults):
  // workTypes: { perf: { header: 'Performance' } },
});
`;
  }

  return `import { defineConfig } from '@williamthorsen/release-kit/config';

export default defineConfig({
  releaseNotes: {
    shouldInjectIntoReadme: true,
  },

  // Formatting: prettier is auto-detected. Set formatCommand to override.

  // Uncomment to override the default version patterns:
  // versionPatterns: { major: ['!'], minor: ['feat', 'feature'], none: ['ai', 'ci', 'docs', 'tests', 'tooling'] },

  // Uncomment to add custom work types (merged with defaults):
  // workTypes: { perf: { header: 'Performance' } },
});
`;
}

/**
 * Renders the publish.yaml GitHub Actions entry-point workflow.
 *
 * The caller's `permissions` block caps what the reusable workflow receives, so it must grant the `id-token: write`
 * that OIDC publishing needs and the `issues: write` with which a failed publish opens an issue.
 * `shouldGenerateProvenance: false` omits the provenance input, which a private repo cannot use.
 */
export function renderPublishWorkflow(
  repoType: RepoType,
  { shouldGenerateProvenance = true }: { shouldGenerateProvenance?: boolean } = {},
): string {
  const tagPattern = repoType === 'monorepo' ? "'*-v[0-9]*.[0-9]*.[0-9]*'" : "'v[0-9]*.[0-9]*.[0-9]*'";

  return `# yaml-language-server: $schema=https://json.schemastore.org/github-workflow.json
name: Publish

on:
  push:
    tags:
      - ${tagPattern}
  workflow_dispatch:

permissions:
  id-token: write
  contents: read
  issues: write

jobs:
  publish:
    if: github.ref_type == 'tag'
    uses: williamthorsen/node-monorepo-tools/.github/workflows/publish.reusable.yaml@workflow/publish-v2
    with:
${shouldGenerateProvenance ? '      provenance: true\n' : ''}      tags: \${{ github.ref_name }}
`;
}

/**
 * Renders the create-github-release.yaml GitHub Actions caller workflow. A monorepo's workflow triggers on workspace
 * tags and on the default `v` project tag. A dispatch at a tag creates that tag's Release, and a dispatch at a branch
 * backfills the Release of every release tag that lacks one.
 */
export function renderCreateGithubReleaseWorkflow(repoType: RepoType): string {
  const tagPatterns =
    repoType === 'monorepo' ? "'*-v[0-9]*.[0-9]*.[0-9]*'\n      - 'v[0-9]*.[0-9]*.[0-9]*'" : "'v[0-9]*.[0-9]*.[0-9]*'";

  return `# yaml-language-server: $schema=https://json.schemastore.org/github-workflow.json
name: Create GitHub release

on:
  push:
    tags:
      - ${tagPatterns}
  workflow_dispatch:

permissions:
  contents: write

jobs:
  create-github-release:
    uses: williamthorsen/node-monorepo-tools/.github/workflows/create-github-release.reusable.yaml@workflow/create-github-release-v1
    with:
      tag: \${{ github.ref_type == 'tag' && github.ref_name || '' }}
`;
}

/** Renders the release.yaml GitHub Actions workflow. */
export function renderReleaseWorkflow(repoType: RepoType): string {
  if (repoType === 'monorepo') {
    return `# yaml-language-server: $schema=https://json.schemastore.org/github-workflow.json
name: Release

on:
  workflow_dispatch:
    inputs:
      only:
        description: 'Release targets to release, with their dependents (comma-separated, leave empty for all)'
        required: false
        type: string
      bump:
        description: 'Version bump type (auto detects it from commits)'
        required: false
        type: choice
        default: auto
        options:
          - auto
          - patch
          - minor
          - major
      force:
        description: 'Force a release even when there are not any commits, or any bump-worthy commits, since the last release (defaults to patch; combine with --bump for a different level)'
        required: false
        type: boolean
        default: false

permissions:
  actions: write
  contents: write
  packages: read

jobs:
  release:
    uses: williamthorsen/node-monorepo-tools/.github/workflows/release.reusable.yaml@workflow/release-v2
    with:
      only: \${{ inputs.only }}
      bump: \${{ inputs.bump != 'auto' && inputs.bump || '' }}
      force: \${{ inputs.force }}
`;
  }

  return `# yaml-language-server: $schema=https://json.schemastore.org/github-workflow.json
name: Release

on:
  workflow_dispatch:
    inputs:
      bump:
        description: 'Version bump type (auto detects it from commits)'
        required: false
        type: choice
        default: auto
        options:
          - auto
          - patch
          - minor
          - major
      force:
        description: 'Force a release even when there are not any commits, or any bump-worthy commits, since the last release (defaults to patch; combine with --bump for a different level)'
        required: false
        type: boolean
        default: false

permissions:
  actions: write
  contents: write
  packages: read

jobs:
  release:
    uses: williamthorsen/node-monorepo-tools/.github/workflows/release.reusable.yaml@workflow/release-v2
    with:
      bump: \${{ inputs.bump != 'auto' && inputs.bump || '' }}
      force: \${{ inputs.force }}
`;
}
