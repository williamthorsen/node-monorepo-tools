import { writeFileWithCheck, type WriteResult } from '@williamthorsen/nmr-core';

import type { RepoType } from './detectRepoType.ts';
import {
  renderCreateGithubReleaseWorkflow,
  renderPublishWorkflow,
  renderReleaseConfigScript,
  renderReleaseWorkflow,
} from './templates.ts';

interface ScaffoldOptions {
  repoType: RepoType;
  isDryRun: boolean;
  shouldOverwrite: boolean;
  publishable: boolean;
  shouldScaffoldConfig: boolean;
}

export const CREATE_GITHUB_RELEASE_WORKFLOW_PATH = '.github/workflows/create-github-release.yaml';
/** The workflow that acts only on publishable packages, which a repo whose packages are all private does not get. */
export const PUBLISH_WORKFLOW_PATH = '.github/workflows/publish.yaml';

/** Scaffolds release-kit files for the target repo, returning a result for each file attempted. */
export function scaffoldFiles({
  repoType,
  isDryRun,
  shouldOverwrite,
  publishable,
  shouldScaffoldConfig,
}: ScaffoldOptions): WriteResult[] {
  const results: WriteResult[] = [
    writeFileWithCheck(CREATE_GITHUB_RELEASE_WORKFLOW_PATH, renderCreateGithubReleaseWorkflow(repoType), {
      isDryRun,
      shouldOverwrite,
    }),
  ];

  if (publishable) {
    results.push(
      writeFileWithCheck(PUBLISH_WORKFLOW_PATH, renderPublishWorkflow(repoType), {
        isDryRun,
        shouldOverwrite,
      }),
    );
  }

  results.push(
    writeFileWithCheck('.github/workflows/release.yaml', renderReleaseWorkflow(repoType), {
      isDryRun,
      shouldOverwrite,
    }),
  );

  if (shouldScaffoldConfig) {
    results.push(
      writeFileWithCheck('.config/release-kit.config.ts', renderReleaseConfigScript(repoType), {
        isDryRun,
        shouldOverwrite,
      }),
    );
  }

  return results;
}
