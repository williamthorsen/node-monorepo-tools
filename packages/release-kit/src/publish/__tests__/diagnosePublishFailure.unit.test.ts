import { UserError } from '@williamthorsen/nmr-core';
import { describe, expect, it } from 'vitest';

import { diagnosePublishFailure, findPublish404, MAX_REPORT_LINE_LENGTH } from '../diagnosePublishFailure.ts';
import { RegistryWaitTimeoutError } from '../waitForRegistryVersions.ts';

// Taken from the logs of two failed runs of this repository's Publish workflow, with timestamps removed.
const PNPM_404_OUTPUT = [
  '[WARN] Skipped OIDC: ERR_PNPM_AUTH_TOKEN_EXCHANGE: Failed token exchange request with body message: Unknown error (status code 404)',
  'Error: ERR_PNPM_FAILED_TO_PUBLISH',
  '  × Failed to publish package @williamthorsen/build-info@0.2.0 (status 404 Not',
  '  │ Found): {"error":"Not found"}',
  '',
].join('\n');

const REJECTION_LINE =
  'Failed to publish package @williamthorsen/build-info@0.2.0 (status 404 Not Found): {"error":"Not found"}';

const IDENTITY = {
  packageName: '@williamthorsen/build-info',
  repository: 'williamthorsen/node-monorepo-tools',
  tag: 'build-info-v0.2.0',
  workflowFile: 'publish.yaml',
  workspacePath: 'packages/build-info',
};

const PUBLISH_ERROR = new UserError('Command failed: pnpm publish --no-git-checks');

describe(diagnosePublishFailure, () => {
  it('diagnoses a 404 for a package on npm as a trusted-publisher mismatch', () => {
    const report = diagnosePublishFailure({
      ...IDENTITY,
      error: PUBLISH_ERROR,
      output: PNPM_404_OUTPUT,
      registryStatus: 'published',
    });

    expect(report).toStrictEqual({
      reportVersion: 1,
      cause: 'oidc-trust',
      summary: 'npm rejected the trusted publish of @williamthorsen/build-info',
      tag: 'build-info-v0.2.0',
      packageName: '@williamthorsen/build-info',
      errorLine: REJECTION_LINE,
      remedy: [
        { text: "Inspect the package's trusted publisher:", command: 'npm trust list @williamthorsen/build-info' },
        {
          text: "Point it at this repository's publish workflow:",
          command:
            'npm trust github @williamthorsen/build-info --file publish.yaml --repository williamthorsen/node-monorepo-tools --allow-publish',
        },
      ],
    });
  });

  it('diagnoses a 404 for a package that npm does not list as a first publish', () => {
    const report = diagnosePublishFailure({
      ...IDENTITY,
      error: PUBLISH_ERROR,
      output: PNPM_404_OUTPUT,
      registryStatus: 'unpublished',
    });

    expect(report.cause).toBe('package-not-on-registry');
    expect(report.summary).toBe(
      '@williamthorsen/build-info is not on npm, so it cannot be published through trusted publishing',
    );
    expect(report.remedy).toStrictEqual([
      {
        text: 'Publish the first version from a machine logged in to npm, in packages/build-info:',
        command: 'npm publish',
      },
      {
        text: 'Then point its trusted publisher at this repository:',
        command:
          'npm trust github @williamthorsen/build-info --file publish.yaml --repository williamthorsen/node-monorepo-tools --allow-publish',
      },
    ]);
  });

  it('names the repository root as the directory of a first publish of the root package', () => {
    const report = diagnosePublishFailure({
      error: PUBLISH_ERROR,
      output: PNPM_404_OUTPUT,
      registryStatus: 'unpublished',
      workspacePath: '.',
    });

    expect(report.remedy[0]?.text).toBe(
      'Publish the first version from a machine logged in to npm, in the repository root:',
    );
  });

  it('falls back to a trusted-publisher mismatch when the registry status is unverifiable', () => {
    const report = diagnosePublishFailure({
      ...IDENTITY,
      error: PUBLISH_ERROR,
      output: PNPM_404_OUTPUT,
      registryStatus: 'unverifiable',
    });

    expect(report.cause).toBe('oidc-trust');
  });

  it('keeps placeholders for a package, repository, and workflow that it does not know', () => {
    const report = diagnosePublishFailure({ error: PUBLISH_ERROR, output: PNPM_404_OUTPUT });

    expect(report.packageName).toBeUndefined();
    expect(report.remedy[1]?.command).toBe(
      'npm trust github {package} --file {workflow file} --repository {owner/repo} --allow-publish',
    );
  });

  it('diagnoses a registry-wait timeout with a check of each missing version', () => {
    const error = new RegistryWaitTimeoutError('versions did not appear', ['@scope/a@1.0.0', '@scope/b@2.0.0']);

    const report = diagnosePublishFailure({ error });

    expect(report).toStrictEqual({
      reportVersion: 1,
      cause: 'registry-wait-timeout',
      summary: 'npm did not list the published versions in time',
      errorLine: '@scope/a@1.0.0',
      remedy: [
        {
          text: 'Check that each version is on npm, then re-run:',
          command: 'npm view @scope/a@1.0.0 version\nnpm view @scope/b@2.0.0 version',
        },
      ],
    });
  });

  it('reports an unrecognized publish failure with the error line from the output', () => {
    const output = 'npm notice Publishing\nError: ERR_PNPM_GIT_UNCLEAN  Unclean working tree\n';

    const report = diagnosePublishFailure({ ...IDENTITY, error: PUBLISH_ERROR, output });

    expect(report).toMatchObject({
      cause: 'unknown',
      summary: 'release-kit publish failed for build-info-v0.2.0',
      errorLine: 'Error: ERR_PNPM_GIT_UNCLEAN  Unclean working tree',
      remedy: [],
    });
  });

  it("reports a failure without output by the first line of the error's message", () => {
    const report = diagnosePublishFailure({ error: new UserError('Working tree is not clean.\n  M README.md') });

    expect(report).toMatchObject({
      cause: 'unknown',
      summary: 'release-kit publish failed',
      errorLine: 'Working tree is not clean.',
    });
    expect(report.tag).toBeUndefined();
  });

  it('truncates an error line beyond the limit', () => {
    const report = diagnosePublishFailure({ error: new UserError('x'.repeat(2 * MAX_REPORT_LINE_LENGTH)) });

    expect(report.errorLine).toHaveLength(MAX_REPORT_LINE_LENGTH);
    expect(report.errorLine.endsWith('…')).toBe(true);
  });
});

describe(findPublish404, () => {
  it('unwraps the rejection line and strips color codes', () => {
    expect(findPublish404(`\u{1B}[31m${PNPM_404_OUTPUT}\u{1B}[39m`)).toBe(REJECTION_LINE);
  });

  it('ignores a 404 without the failed-publish error code', () => {
    expect(findPublish404('  × Failed to publish package a@1.0.0 (status 404 Not Found)')).toBeUndefined();
  });

  it('ignores a failed publish with another status', () => {
    const output = 'Error: ERR_PNPM_FAILED_TO_PUBLISH\n  × Failed to publish package a@1.0.0 (status 403 Forbidden)';

    expect(findPublish404(output)).toBeUndefined();
  });
});
