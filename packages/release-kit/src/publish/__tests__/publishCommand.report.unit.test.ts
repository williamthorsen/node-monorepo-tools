import { type StreamStyles, UserError } from '@williamthorsen/nmr-core';
import { type CapturedStdio, captureError, captureStdio } from '@williamthorsen/toolbelt.testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  applyPublishCommandDefaults,
  mockAssertCleanWorkingTree,
  mockCreateGithubReleases,
  mockDeriveWorkspaceConfig,
  mockDetectPackageManager,
  mockDiscoverWorkspaces,
  mockInjectReleaseNotesIntoReadme,
  mockLoadConfig,
  mockPublishPackage,
  mockResolveReadmePath,
  mockResolveReleaseTags,
  mockValidateConfig,
  mockWaitForRegistryVersions,
  mockWriteFileSync,
  resetPublishCommandMocks,
} = await vi.hoisted(() => import('../test-utils/publish-command-mocks.ts'));

const mockWritePublishFailureReport = vi.hoisted(() => vi.fn());

vi.mock(import('../writePublishFailureReport.ts'), () => ({
  writePublishFailureReport: mockWritePublishFailureReport,
}));

// Packing from a clean checkout needs an installable repo, which these fixtures are not; the check is covered on its
// own.
// Reading READMEs needs the file system, which these tests mock; the check is covered on its own.
vi.mock(import('../assertReadmesFitNpm.ts'), () => ({
  assertReadmesFitNpm: vi.fn(),
  buildTaggedNpmReadmes: vi.fn(() => []),
}));

const mockAssertTarballsComplete = vi.hoisted(() => vi.fn());

vi.mock(import('../assertTarballsComplete.ts'), () => ({
  assertTarballsComplete: mockAssertTarballsComplete,
}));

vi.mock(import('node:fs'), () => ({
  writeFileSync: mockWriteFileSync,
}));

// Partial, so that `describeEmptyWorkspace` stays the real composer: What a caller does with an empty
// resolution is the subject here, and its wording is covered against the composer itself.
vi.mock(import('../../targets/discoverWorkspaces.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  discoverWorkspaces: mockDiscoverWorkspaces,
}));

vi.mock(import('../../tags/resolveReleaseTags.ts'), () => ({
  resolveReleaseTags: mockResolveReleaseTags,
}));

vi.mock(import('../../config/deriveWorkspaceConfig.ts'), () => ({
  deriveWorkspaceConfig: mockDeriveWorkspaceConfig,
}));

vi.mock(import('../detectPackageManager.ts'), () => ({
  detectPackageManager: mockDetectPackageManager,
}));

vi.mock(import('../publishPackage.ts'), () => ({
  publishPackage: mockPublishPackage,
}));

vi.mock(import('../waitForRegistryVersions.ts'), () => ({
  waitForRegistryVersions: mockWaitForRegistryVersions,
}));

vi.mock(import('../../config/loadConfig.ts'), async () => {
  const actualModule = await vi.importActual<typeof import('../../config/loadConfig.ts')>('../../config/loadConfig.ts');
  return {
    ...actualModule,
    loadConfig: mockLoadConfig,
    // `node:fs` is mocked above, so the real reader cannot read the root package.json.
    readRootPackageVersion: () => ({ doesExist: true, version: '1.0.0' }),
  };
});

vi.mock(import('../../config/validateConfig.ts'), () => ({
  validateConfig: mockValidateConfig,
}));

vi.mock(import('../../release-notes/createGithubRelease.ts'), () => ({
  createGithubReleases: mockCreateGithubReleases,
}));

vi.mock(import('../../release-notes/injectReleaseNotesIntoReadme.ts'), () => ({
  injectReleaseNotesIntoReadme: mockInjectReleaseNotesIntoReadme,
  resolveReadmePath: mockResolveReadmePath,
}));

vi.mock(import('../../prepare/assertCleanWorkingTree.ts'), () => ({
  assertCleanWorkingTree: mockAssertCleanWorkingTree,
}));

import { makePublishOptions } from '../../test-utils/command-options.ts';
import { publishCommand } from '../publishCommand.ts';

const RICH_STYLES: StreamStyles = { stderr: 'rich', stdout: 'rich' };

describe(publishCommand, () => {
  let stdioCapture: CapturedStdio;

  beforeEach(() => {
    stdioCapture = captureStdio();
    applyPublishCommandDefaults();
  });

  afterEach(() => {
    stdioCapture[Symbol.dispose]();
    resetPublishCommandMocks();
    mockAssertTarballsComplete.mockReset();
    mockWritePublishFailureReport.mockReset();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe('with RELEASE_KIT_PUBLISH_REPORT', () => {
    beforeEach(() => {
      vi.stubEnv('RELEASE_KIT_PUBLISH_REPORT', '/runner/temp/report.json');
      vi.stubEnv('GITHUB_REPOSITORY', 'acme/widgets');
      vi.stubEnv('GITHUB_WORKFLOW_REF', 'acme/widgets/.github/workflows/release.yaml@refs/tags/v1.0.0');
    });

    it('captures the publish output', async () => {
      await publishCommand(makePublishOptions({ styles: RICH_STYLES }));

      expect(mockPublishPackage).toHaveBeenCalledWith(
        expect.anything(),
        'npm',
        expect.objectContaining({ shouldCaptureOutput: true }),
      );
      expect(mockWritePublishFailureReport).not.toHaveBeenCalled();
    });

    it('writes the report for the tag in flight, then rethrows the publish error', async () => {
      const publishError = new UserError('publish failed');
      mockPublishPackage.mockRejectedValue(publishError);

      const error = await captureError(UserError, () => publishCommand(makePublishOptions({ styles: RICH_STYLES })));

      expect(error).toBe(publishError);
      expect(mockWritePublishFailureReport).toHaveBeenCalledExactlyOnceWith(
        '/runner/temp/report.json',
        publishError,
        {
          repository: 'acme/widgets',
          tag: 'v1.0.0',
          workflowRef: 'acme/widgets/.github/workflows/release.yaml@refs/tags/v1.0.0',
          workspacePath: '.',
        },
        'rich',
      );
    });

    it('writes a report without a tag for a failure before the publish loop', async () => {
      mockAssertTarballsComplete.mockImplementation(() => {
        throw new UserError('tarball incomplete');
      });

      await captureError(UserError, () => publishCommand(makePublishOptions({ styles: RICH_STYLES })));

      expect(mockWritePublishFailureReport).toHaveBeenCalledExactlyOnceWith(
        '/runner/temp/report.json',
        expect.any(UserError),
        expect.objectContaining({ tag: undefined, workspacePath: undefined }),
        'rich',
      );
    });

    it('writes a report without a tag when the registry wait fails', async () => {
      mockWaitForRegistryVersions.mockRejectedValue(new UserError('versions did not appear'));

      await captureError(UserError, () => publishCommand(makePublishOptions({ styles: RICH_STYLES })));

      expect(mockWritePublishFailureReport).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(UserError),
        expect.objectContaining({ tag: undefined }),
        'rich',
      );
    });
  });

  it('neither captures output nor writes a report without RELEASE_KIT_PUBLISH_REPORT', async () => {
    vi.stubEnv('RELEASE_KIT_PUBLISH_REPORT', undefined);
    mockPublishPackage.mockRejectedValue(new UserError('publish failed'));

    await captureError(UserError, () => publishCommand(makePublishOptions({ styles: RICH_STYLES })));

    expect(mockPublishPackage).toHaveBeenCalledWith(
      expect.anything(),
      'npm',
      expect.objectContaining({ shouldCaptureOutput: false }),
    );
    expect(mockWritePublishFailureReport).not.toHaveBeenCalled();
  });
});
