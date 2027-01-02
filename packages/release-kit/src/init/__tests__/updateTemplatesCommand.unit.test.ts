import type { PathLike } from 'node:fs';

import { type ManagedFileResult, type StreamStyles, UserError } from '@williamthorsen/nmr-core';
import { captureError } from '@williamthorsen/toolbelt.testing';
import { silenceConsole } from '@williamthorsen/toolbelt.vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderCreateGithubReleaseWorkflow, renderPublishWorkflow, renderReleaseWorkflow } from '../templates.ts';

const mockExistsSync = vi.hoisted(() => vi.fn<(path: PathLike) => boolean>());
const mockReadFileSync = vi.hoisted(() => vi.fn());
const mockIsGitRepo = vi.hoisted(() => vi.fn());
const mockHasPackageJson = vi.hoisted(() => vi.fn());
const mockUsesPnpm = vi.hoisted(() => vi.fn());
const mockDetectRepoType = vi.hoisted(() => vi.fn());
const mockUpdateManagedFile = vi.hoisted(() =>
  vi.fn<(filePath: string, content: string, options: { isDryRun: boolean }) => ManagedFileResult>(),
);
const mockReportTemplateUpdate = vi.hoisted(() => vi.fn());
const mockPrintSkip = vi.hoisted(() => vi.fn());
const mockHasPublishablePackage = vi.hoisted(() => vi.fn<() => boolean>());
const mockReadSyncLabelsWorkflowTemplate = vi.hoisted(() => vi.fn(() => 'sync-labels workflow\n'));

vi.mock(import('node:fs'), () => ({
  existsSync: mockExistsSync,
  readFileSync: mockReadFileSync,
}));

vi.mock(import('../checks.ts'), () => ({
  isGitRepo: mockIsGitRepo,
  hasPackageJson: mockHasPackageJson,
  usesPnpm: mockUsesPnpm,
}));

vi.mock(import('../detectRepoType.ts'), () => ({
  detectRepoType: mockDetectRepoType,
}));

vi.mock(import('../hasPublishablePackage.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  hasPublishablePackage: mockHasPublishablePackage,
}));

vi.mock(import('../../sync-labels/templates.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  readSyncLabelsWorkflowTemplate: mockReadSyncLabelsWorkflowTemplate,
}));

vi.mock(import('@williamthorsen/nmr-core'), async (importOriginal) => ({
  ...(await importOriginal()),
  printError: vi.fn(),
  printSkip: mockPrintSkip,
  printStep: vi.fn(),
  printSuccess: vi.fn(),
  reportTemplateUpdate: mockReportTemplateUpdate,
  updateManagedFile: mockUpdateManagedFile,
}));

import { updateTemplatesCommand } from '../updateTemplatesCommand.ts';

const STYLES: StreamStyles = { stderr: 'plain', stdout: 'plain' };

describe(updateTemplatesCommand, () => {
  beforeEach(() => {
    mockIsGitRepo.mockReturnValue({ ok: true });
    mockHasPackageJson.mockReturnValue({ ok: true });
    mockUsesPnpm.mockReturnValue({ ok: true });
    mockDetectRepoType.mockReturnValue('monorepo');
    mockExistsSync.mockReturnValue(false);
    mockHasPublishablePackage.mockReturnValue(true);
    mockUpdateManagedFile.mockImplementation((filePath) => ({ filePath, outcome: 'up-to-date' }));
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it('updates the three core workflows from the templates for the detected repo type', () => {
    using _silencedConsole = silenceConsole(['info']);

    const exitCode = updateTemplatesCommand({ isDryRun: false, styles: STYLES });

    expect(exitCode).toBe(0);
    expect(listUpdates()).toStrictEqual([
      ['.github/workflows/create-github-release.yaml', renderCreateGithubReleaseWorkflow('monorepo')],
      ['.github/workflows/publish.yaml', renderPublishWorkflow('monorepo')],
      ['.github/workflows/release.yaml', renderReleaseWorkflow('monorepo')],
    ]);
    expect(mockReportTemplateUpdate).toHaveBeenCalledTimes(3);
  });

  it('refreshes sync-labels.yaml when it exists', () => {
    using _silencedConsole = silenceConsole(['info']);
    mockExistsSync.mockImplementation((path) => path === '.github/workflows/sync-labels.yaml');

    updateTemplatesCommand({ isDryRun: false, styles: STYLES });

    expect(listUpdates()).toContainEqual(['.github/workflows/sync-labels.yaml', 'sync-labels workflow\n']);
  });

  it('does not create sync-labels.yaml when it is missing', () => {
    using _silencedConsole = silenceConsole(['info']);

    updateTemplatesCommand({ isDryRun: false, styles: STYLES });

    expect(listUpdates().map(([filePath]) => filePath)).not.toContain('.github/workflows/sync-labels.yaml');
  });

  it('creates a missing create-github-release.yaml but not publish.yaml when every package is private', () => {
    using _silencedConsole = silenceConsole(['info']);
    mockHasPublishablePackage.mockReturnValue(false);

    const exitCode = updateTemplatesCommand({ isDryRun: true, styles: STYLES });

    expect(exitCode).toBe(0);
    expect(listUpdates()).toStrictEqual([
      ['.github/workflows/create-github-release.yaml', renderCreateGithubReleaseWorkflow('monorepo')],
      ['.github/workflows/release.yaml', renderReleaseWorkflow('monorepo')],
    ]);
    expect(mockPrintSkip.mock.calls).toStrictEqual([
      ['Skipping .github/workflows/publish.yaml: every package is private', 'plain'],
    ]);
  });

  it('refreshes an existing publish.yaml when every package is private', () => {
    using _silencedConsole = silenceConsole(['info']);
    mockHasPublishablePackage.mockReturnValue(false);
    mockExistsSync.mockImplementation((path) => path === '.github/workflows/publish.yaml');
    mockReadFileSync.mockReturnValue(renderPublishWorkflow('monorepo', { shouldGenerateProvenance: false }));

    updateTemplatesCommand({ isDryRun: false, styles: STYLES });

    expect(listUpdates()).toStrictEqual([
      ['.github/workflows/create-github-release.yaml', renderCreateGithubReleaseWorkflow('monorepo')],
      ['.github/workflows/publish.yaml', renderPublishWorkflow('monorepo', { shouldGenerateProvenance: false })],
      ['.github/workflows/release.yaml', renderReleaseWorkflow('monorepo')],
    ]);
    expect(mockPrintSkip).not.toHaveBeenCalled();
  });

  it('does not report a skip when a package is publishable', () => {
    using _silencedConsole = silenceConsole(['info']);

    updateTemplatesCommand({ isDryRun: false, styles: STYLES });

    expect(mockPrintSkip).not.toHaveBeenCalled();
  });

  it('keeps provenance off when the existing publish workflow does not set it', () => {
    using _silencedConsole = silenceConsole(['info']);
    mockExistsSync.mockImplementation((path) => path === '.github/workflows/publish.yaml');
    mockReadFileSync.mockReturnValue(renderPublishWorkflow('monorepo', { shouldGenerateProvenance: false }));

    updateTemplatesCommand({ isDryRun: false, styles: STYLES });

    expect(listUpdates()).toContainEqual([
      '.github/workflows/publish.yaml',
      renderPublishWorkflow('monorepo', { shouldGenerateProvenance: false }),
    ]);
  });

  it('touches only workflow files', () => {
    using _silencedConsole = silenceConsole(['info']);
    mockExistsSync.mockReturnValue(true);
    mockReadFileSync.mockReturnValue('');

    updateTemplatesCommand({ isDryRun: false, styles: STYLES });

    const touchedPaths = [
      ...listUpdates().map(([filePath]) => filePath),
      ...mockReadFileSync.mock.calls.map((call) => String(call[0])),
    ];
    expect(touchedPaths.every((filePath) => filePath.startsWith('.github/workflows/'))).toBe(true);
  });

  it('passes isDryRun through to every update', () => {
    using _silencedConsole = silenceConsole(['info']);

    updateTemplatesCommand({ isDryRun: true, styles: STYLES });

    for (const call of mockUpdateManagedFile.mock.calls) {
      expect(call[2]).toStrictEqual({ isDryRun: true });
    }
    expect(mockReportTemplateUpdate).toHaveBeenCalledWith(expect.anything(), true, STYLES);
  });

  it('returns 1 without updating anything when detecting the repo type fails', () => {
    using _silencedConsole = silenceConsole(['info']);
    mockDetectRepoType.mockImplementation(() => {
      throw new UserError('Cannot read package.json');
    });

    expect(updateTemplatesCommand({ isDryRun: false, styles: STYLES })).toBe(1);
    expect(mockUpdateManagedFile).not.toHaveBeenCalled();
  });

  it('rethrows a crash in detecting the repo type unchanged', async () => {
    using _silencedConsole = silenceConsole(['info']);
    const crash = new TypeError('Cannot read properties of undefined');
    mockDetectRepoType.mockImplementation(() => {
      throw crash;
    });

    const error = await captureError(TypeError, () => updateTemplatesCommand({ isDryRun: false, styles: STYLES }));

    expect(error).toBe(crash);
  });

  it('returns 1 when any update fails', () => {
    using _silencedConsole = silenceConsole(['info']);
    mockUpdateManagedFile.mockImplementation((filePath) => ({
      filePath,
      outcome: filePath.endsWith('release.yaml') ? 'failed' : 'updated',
    }));

    expect(updateTemplatesCommand({ isDryRun: false, styles: STYLES })).toBe(1);
  });

  it('returns 1 without updating anything when an eligibility check fails', () => {
    using _silencedConsole = silenceConsole(['info']);
    mockUsesPnpm.mockReturnValue({ ok: false, message: 'pnpm not detected' });

    expect(updateTemplatesCommand({ isDryRun: false, styles: STYLES })).toBe(1);
    expect(mockUpdateManagedFile).not.toHaveBeenCalled();
  });
});

// region | Helpers
/** Lists the path and content of every `updateManagedFile` call. */
function listUpdates(): Array<[string, string]> {
  return mockUpdateManagedFile.mock.calls.map(([filePath, content]) => [filePath, content]);
}
// endregion | Helpers
