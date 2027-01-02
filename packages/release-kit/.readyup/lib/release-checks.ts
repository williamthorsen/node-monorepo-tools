import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import type { CheckOutcome, RdyCheck } from 'readyup';

/** What a run of `release-kit create-github-release --all-tags --dry-run --json` reported. */
export type ReleaseComparison =
  { ok: true; created: string[]; skippedCount: number; alreadyReleasedCount: number } | { ok: false; detail: string };

/** Runs the release-kit CLI with `args` and returns its stdout, throwing when it exits non-zero. */
export type CliRunner = (args: readonly string[]) => string;

/** The command that creates every Release that the comparison finds missing. */
export const BACKFILL_COMMAND = 'release-kit create-github-release --all-tags';

/**
 * Builds the gate that compares the repository's release tags with its GitHub Releases, and its dependent check that
 * fails on each tag that lacks a Release. Both rows share one run of `runCli`.
 */
export function buildReleaseChecks(runCli: CliRunner = runInstalledCli): RdyCheck {
  let comparison: ReleaseComparison | undefined;
  const getComparison = (): ReleaseComparison => (comparison ??= compareReleases(runCli));

  return {
    name: 'GitHub Releases can be compared with release tags',
    severity: 'warn',
    check: () => describeGate(getComparison()),
    fix: 'Run `gh auth status` to confirm that gh is signed in to GitHub, then run the check again',
    checks: [
      {
        name: 'Every release tag with changelog content has a GitHub Release',
        severity: 'warn',
        check: () => describeMissingReleases(getComparison()),
        fix: `Run \`${BACKFILL_COMMAND}\` to create the missing Releases`,
      },
    ],
  };
}

/** Runs the CLI's dry-run backfill and reads its JSON document, or describes why the comparison did not run. */
export function compareReleases(runCli: CliRunner): ReleaseComparison {
  let stdout: string;
  try {
    stdout = runCli(['create-github-release', '--all-tags', '--dry-run', '--json']);
  } catch (error: unknown) {
    return { ok: false, detail: `The comparison did not run: ${describeCliFailure(error)}` };
  }

  const document = parseDocument(stdout);
  if (document === undefined) {
    return { ok: false, detail: 'The comparison did not run: release-kit did not print the expected JSON document' };
  }
  return document;
}

// region | Helpers

/** Reports the comparison's availability: a failure when it did not run. */
function describeGate(comparison: ReleaseComparison): CheckOutcome {
  if (!comparison.ok) {
    return { ok: false, detail: comparison.detail };
  }
  return { ok: true, detail: 'release-kit read the tags and Releases from GitHub' };
}

/** Returns the first line of the CLI's stderr from a failed run, or the error's message when it has none. */
function describeCliFailure(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const stderr: unknown = Reflect.get(error, 'stderr');
  const text = typeof stderr === 'string' ? stderr : Buffer.isBuffer(stderr) ? stderr.toString('utf8') : '';
  const firstLine = text.trim().split('\n')[0];
  return firstLine === undefined || firstLine === '' ? error.message : firstLine;
}

/** Names each release tag that would get a Release, or states how many tags were compared. */
function describeMissingReleases(comparison: ReleaseComparison): CheckOutcome {
  if (!comparison.ok) {
    return { ok: false, detail: comparison.detail };
  }

  const { created, skippedCount, alreadyReleasedCount } = comparison;
  if (created.length > 0) {
    return { ok: false, detail: `${created.length} tag(s) lack a GitHub Release: ${created.join(', ')}` };
  }

  const comparedCount = skippedCount + alreadyReleasedCount;
  return comparedCount === 0
    ? { ok: true, detail: 'The repository does not have any release tags on GitHub' }
    : { ok: true, detail: `${comparedCount} release tag(s) compared` };
}

/** Reports whether every element of `value` is a string. */
function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/** Reads the fields that the checks need from the CLI's `--json` document, or returns `undefined` for another shape. */
function parseDocument(stdout: string): ReleaseComparison | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return undefined;
  }

  const created: unknown = Reflect.get(parsed, 'created');
  const skipped: unknown = Reflect.get(parsed, 'skipped');
  const alreadyReleased: unknown = Reflect.get(parsed, 'alreadyReleased');
  if (!isStringArray(created) || !Array.isArray(skipped) || !isStringArray(alreadyReleased)) {
    return undefined;
  }
  return { ok: true, created, skippedCount: skipped.length, alreadyReleasedCount: alreadyReleased.length };
}

/**
 * Runs the `bin/release-kit.js` of the package that ships this kit, so that the check and the CLI are one version,
 * under the Node that runs the kit.
 */
function runInstalledCli(args: readonly string[]): string {
  const binPath = fileURLToPath(new URL('../../bin/release-kit.js', import.meta.url));
  return execFileSync(process.execPath, [binPath, ...args], { encoding: 'utf8', stdio: 'pipe' });
}

// endregion | Helpers
