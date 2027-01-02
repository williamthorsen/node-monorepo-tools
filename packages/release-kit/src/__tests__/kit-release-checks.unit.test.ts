import { isFlatChecklist, type RdyCheck } from 'readyup';
import { assert, describe, expect, it, vi } from 'vitest';

const { mockedFileExists } = vi.hoisted(() => ({ mockedFileExists: vi.fn<(path: string) => boolean>() }));

vi.mock(import('readyup/check-utils'), async (importOriginal) => ({
  ...(await importOriginal<typeof import('readyup/check-utils')>()),
  fileExists: mockedFileExists,
}));

import kit from '../../.readyup/kits/default.ts';
import { buildReleaseChecks, type CliRunner } from '../../.readyup/lib/release-checks.ts';
import { listDeclaredChildren } from '../test-utils/listDeclaredChildren.ts';

const GATE = 'GitHub Releases can be compared with release tags';
const MISSING_RELEASES = 'Every release tag with changelog content has a GitHub Release';

describe(buildReleaseChecks, () => {
  it('runs the dry-run backfill as JSON, once for both rows', async () => {
    const runCli = vi.fn<CliRunner>(() => printDocument({}));

    const gate = buildReleaseChecks(runCli);
    await gate.check();
    await getMissingReleasesCheck(gate).check();

    expect(runCli).toHaveBeenCalledExactlyOnceWith(['create-github-release', '--all-tags', '--dry-run', '--json']);
  });

  it('fails on the tags that lack a Release, naming each, and names the fix command', () => {
    const gate = buildReleaseChecks(() =>
      printDocument({ created: ['a-v1.0.0', 'b-v2.0.0'], alreadyReleased: ['a-v0.9.0'] }),
    );
    const check = getMissingReleasesCheck(gate);

    expect(gate.check()).toMatchObject({ ok: true });
    expect(check.check()).toStrictEqual({ ok: false, detail: '2 tag(s) lack a GitHub Release: a-v1.0.0, b-v2.0.0' });
    expect(check.fix).toContain('release-kit create-github-release --all-tags');
  });

  it('passes when every release tag has a Release, stating how many were compared', () => {
    const check = getMissingReleasesCheck(
      buildReleaseChecks(() => printDocument({ alreadyReleased: ['v1.0.0', 'v1.1.0'] })),
    );

    expect(check.check()).toStrictEqual({ ok: true, detail: '2 release tag(s) compared' });
  });

  it('passes a repository without release tags', () => {
    const check = getMissingReleasesCheck(buildReleaseChecks(() => printDocument({})));

    expect(check.check()).toStrictEqual({
      ok: true,
      detail: 'The repository does not have any release tags on GitHub',
    });
  });

  it('passes when the only tags without a Release lack all-audience content', () => {
    const check = getMissingReleasesCheck(
      buildReleaseChecks(() => printDocument({ skipped: [{ tag: 'v1.0.0', reason: 'no-audience-content' }] })),
    );

    expect(check.check()).toMatchObject({ ok: true });
  });

  it('fails the gate, saying that the comparison did not run, when the CLI fails', () => {
    const gate = buildReleaseChecks(() => {
      throw Object.assign(new Error('Command failed'), {
        stderr: 'release-kit: Failed to read the tags and Releases of the repository from GitHub: HTTP 401\n',
      });
    });

    expect(gate.check()).toStrictEqual({
      ok: false,
      detail:
        'The comparison did not run: release-kit: Failed to read the tags and Releases of the repository from GitHub: HTTP 401',
    });
    expect(gate.fix).toContain('gh auth status');
  });

  it('quotes the CLI error line rather than a config warning that precedes it', () => {
    const gate = buildReleaseChecks(() => {
      throw Object.assign(new Error('Command failed'), {
        stderr: '  ⚠ The `legacy` field is deprecated\nrelease-kit: Failed to read the tags: HTTP 401\n',
      });
    });

    expect(gate.check()).toStrictEqual({
      ok: false,
      detail: 'The comparison did not run: release-kit: Failed to read the tags: HTTP 401',
    });
  });

  it('fails the gate when the CLI does not print the JSON document', () => {
    const gate = buildReleaseChecks(() => 'not json');

    expect(gate.check()).toMatchObject({ ok: false, detail: expect.stringContaining('did not run') });
  });
});

describe('the default kit', () => {
  it.each([
    [false, 'no create-github-release workflow (GitHub Releases not adopted)'],
    [true, false],
  ])('skips the comparison unless the create-github-release workflow exists (exists: %s)', (doesExist, expected) => {
    mockedFileExists.mockReturnValue(doesExist);

    expect(getKitGate().skip?.()).toBe(expected);
  });
});

// region | Helpers

/** Returns the comparison gate that the default kit declares. */
function getKitGate(): RdyCheck {
  const [checklist] = kit.checklists;
  assert(checklist !== undefined && isFlatChecklist(checklist));
  const gate = checklist.checks.find((check) => check.name === GATE);
  assert(gate !== undefined, `the default kit does not declare "${GATE}"`);
  return gate;
}

/** Returns the check beneath `gate` that fails on tags without a Release. */
function getMissingReleasesCheck(gate: RdyCheck): RdyCheck {
  const check = listDeclaredChildren(gate).find((child) => child.name === MISSING_RELEASES);
  assert(check !== undefined);
  return check;
}

/** Prints the `--json` document of a dry run with the given arrays, each empty by default. */
function printDocument(fields: { created?: string[]; skipped?: object[]; alreadyReleased?: string[] }): string {
  return JSON.stringify({ isDryRun: true, created: [], skipped: [], alreadyReleased: [], ...fields });
}

// endregion | Helpers
