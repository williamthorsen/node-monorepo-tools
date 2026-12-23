import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  applyPrepareReleaseTargetsMonorepoDefaults,
  mockBuildEmptyReleaseEntry,
  mockBuildSyntheticChangelogEntry,
  mockExistsSync,
  mockHasPrettierConfig,
  mockMergeChangelogEntriesWithDisk,
  mockPlanReleaseNotesPreviews,
  mockReadFileSync,
  mockReadReleaseHistory,
  mockRenderChangelogJson,
  mockRenderChangelogMarkdown,
  mockWriteFileSync,
  resetPrepareReleaseTargetsMonorepoMocks,
  stubHistoryByPrefix,
} = await vi.hoisted(() => import('../test-utils/prepare-release-targets-monorepo-mocks.ts'));

vi.mock(import('node:fs'), () => ({
  existsSync: mockExistsSync,
  readFileSync: mockReadFileSync,
  writeFileSync: mockWriteFileSync,
}));

vi.mock(import('../hasPrettierConfig.ts'), () => ({
  hasPrettierConfig: mockHasPrettierConfig,
}));

vi.mock(import('../../release-notes/planReleaseNotesPreviews.ts'), () => ({
  planReleaseNotesPreviews: mockPlanReleaseNotesPreviews,
}));

// Stub the history reader and the changelog constructors and renderers. The default stubs return
// deterministic values without reading git history or touching the filesystem; `convertToChangelogEntries`
// stays real, so the planned changelog contains a history's sections, labeled with the new tag.
vi.mock(import('../../changelog/buildChangelogEntries.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  readReleaseHistory: mockReadReleaseHistory,
}));

vi.mock(import('../../changelog/buildSyntheticChangelogEntry.ts'), () => ({
  buildSyntheticChangelogEntry: mockBuildSyntheticChangelogEntry,
}));

vi.mock(import('../../changelog/buildEmptyReleaseEntry.ts'), () => ({
  buildEmptyReleaseEntry: mockBuildEmptyReleaseEntry,
}));

vi.mock(import('../../changelog/changelog-json-file.ts'), () => ({
  resolveChangelogJsonPath: (config: { changelogJson: { outputPath: string } }, changelogPath: string): string =>
    `${changelogPath}/${config.changelogJson.outputPath}`,
  renderChangelogJson: mockRenderChangelogJson,
  mergeChangelogEntriesWithDisk: mockMergeChangelogEntriesWithDisk,
}));

vi.mock(import('../../changelog/renderChangelogMarkdown.ts'), () => ({
  renderChangelogFiles: (entries: unknown, options: unknown) => ({
    main: String(mockRenderChangelogMarkdown(entries, options)),
    archives: [],
  }),
}));

vi.mock(import('../../changelog/changelog-archive.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  listArchiveFiles: () => [],
}));

import type { MonorepoReleaseConfig } from '../../types.ts';
import {
  findPlannedContent,
  prepareMonorepo,
  stubPropagationWorkspaces,
} from '../test-utils/prepare-release-targets-monorepo-fixtures.ts';
import { selectPackageResults } from '../test-utils/prepare-results.ts';

describe('prepareReleaseTargets for a monorepo', () => {
  beforeEach(() => {
    applyPrepareReleaseTargetsMonorepoDefaults();
  });

  afterEach(() => {
    resetPrepareReleaseTargetsMonorepoMocks();
  });

  describe('version references', () => {
    it('rewrites the references of a direct release and of a propagated one, and plans them with the release', () => {
      const config = stubPropagationWorkspaces({
        files: {
          'lefthook.yml': 'run: npx @test/core@1.0.0 check\n',
          '.github/workflows/checks.yaml': 'uses: @test/app@2.0.0\n',
        },
      });
      declareReferences(config, 'core', { file: 'lefthook.yml', prefix: '@test/core@' });
      declareReferences(config, 'app', { file: '.github/workflows/checks.yaml', prefix: '@test/app@' });
      stubHistoryByPrefix({
        'core-v': { previousTag: 'core-v1.0.0', commits: [['feat: add utility', 'abc123']], bump: 'minor' },
        'app-v': { previousTag: 'app-v2.0.0' },
      });

      const result = prepareMonorepo({ ...config, formatCommand: 'pnpm fmt' }, {});

      expect(findPlannedContent(result, 'lefthook.yml')).toBe('run: npx @test/core@1.1.0 check\n');
      expect(findPlannedContent(result, '.github/workflows/checks.yaml')).toBe('uses: @test/app@2.0.1\n');
      expect(
        selectPackageResults(result).map((target) => [
          target.name,
          target.status === 'released' ? target.rewrittenFiles : undefined,
        ]),
      ).toStrictEqual([
        ['core', ['lefthook.yml']],
        ['app', ['.github/workflows/checks.yaml']],
      ]);
      expect(result.formatCommand?.files).not.toContain('lefthook.yml');
    });

    it("doesn't read the declared files of a target that doesn't release", () => {
      const config = stubPropagationWorkspaces();
      declareReferences(config, 'app', { file: 'missing.yaml', prefix: 'x@' });
      stubHistoryByPrefix({ 'core-v': { previousTag: 'core-v1.0.0' }, 'app-v': { previousTag: 'app-v2.0.0' } });

      const result = prepareMonorepo(config, { shouldForce: false });

      expect(result.writes).toStrictEqual([]);
      expect(mockReadFileSync).not.toHaveBeenCalledWith('missing.yaml', 'utf8');
    });

    it('refuses the release before planning any write when a declared file lacks a reference', () => {
      const config = stubPropagationWorkspaces({ files: { 'lefthook.yml': 'run: npx other check\n' } });
      declareReferences(config, 'core', { file: 'lefthook.yml', prefix: '@test/core@' });
      stubHistoryByPrefix({
        'core-v': { previousTag: 'core-v1.0.0', commits: [['fix: repair', 'abc123']], bump: 'patch' },
        'app-v': { previousTag: 'app-v2.0.0' },
      });

      expect(() => prepareMonorepo(config, {})).toThrow(
        "core: lefthook.yml: does not contain '@test/core@' followed by a version",
      );
      expect(mockWriteFileSync).not.toHaveBeenCalled();
    });

    it('refuses a declared file that the composite release writes', () => {
      const config = stubPropagationWorkspaces({
        files: {
          './package.json': JSON.stringify({ name: 'root', version: '0.9.0', scripts: { kb: 'npx @test/core@1.0.0' } }),
        },
        overrides: { project: { paths: ['packages/**'], tagPrefix: 'v' } },
      });
      declareReferences(config, 'core', { file: 'package.json', prefix: '@test/core@' });
      stubHistoryByPrefix({
        'core-v': { previousTag: 'core-v1.0.0', commits: [['fix: repair', 'abc123']], bump: 'patch' },
        'app-v': { previousTag: 'app-v2.0.0' },
        v: { previousTag: 'v0.9.0', commits: [['fix: repair', 'abc123']], bump: 'patch' },
      });

      expect(() => prepareMonorepo(config, {})).toThrow(
        'core: package.json: is already written by the release; declare a file that prepare does not otherwise write',
      );
    });
  });
});

// region | Helpers

/** Declares version references on the workspace of `config` whose `dir` is `dir`. */
function declareReferences(
  config: MonorepoReleaseConfig,
  dir: string,
  ...versionReferences: Array<{ file: string; prefix: string }>
): void {
  const workspace = config.workspaces.find((candidate) => candidate.dir === dir);
  assert(workspace !== undefined, `the config does not contain workspace '${dir}'`);
  workspace.versionReferences = versionReferences;
}

// endregion | Helpers
