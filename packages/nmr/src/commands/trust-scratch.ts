import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { isRecord } from '@williamthorsen/nmr-core';
import { describeError } from '@williamthorsen/toolbelt.errors';
import { isSeq, parse, parseDocument } from 'yaml';

import { getWorkspacePackageDirs } from '../workspace.ts';

/** How long one pnpm run in the scratch copy may take before it is stopped. */
const PNPM_TIMEOUT_MS = 5 * 60 * 1000;

/** The pnpm violation code of a trust downgrade, as the verification error names it. */
const TRUST_DOWNGRADE_CODE = 'TRUST_DOWNGRADE';

/** The root files, beside the manifests, that a resolution reads when they exist. */
const ROOT_INPUTS = ['pnpm-lock.yaml', '.npmrc', '.pnpmfile.cjs', '.pnpmfile.mjs'];

const WORKSPACE_MANIFEST = 'pnpm-workspace.yaml';

/** A package version, as pnpm names it in a lockfile. */
export interface PackageVersion {
  name: string;
  version: string;
}

/** What a pnpm run printed and how it ended. */
export interface PnpmRun {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Runs pnpm with `args` in `cwd`. Injected by tests. */
export type RunPnpm = (args: readonly string[], cwd: string) => Promise<PnpmRun>;

export interface CollectTrustViolationsOptions {
  /** Prepares the scratch copy before it is resolved, such as by applying proposed upgrades to its manifests. */
  prepare?: (scratchRoot: string) => Promise<void>;
  runPnpm?: RunPnpm;
}

/** The violations that pnpm's verification of the scratch lockfile reported, or why the check could not run. */
export type TrustScratchOutcome =
  | { status: 'checked'; violations: PackageVersion[]; resolved: PackageVersion[] }
  | { status: 'failed'; detail: string };

/** The entries that one verification error lists. */
export interface VerificationReport {
  /** The entries refused as a trust downgrade. */
  trust: PackageVersion[];
  /** Each entry refused under another code, as pnpm printed it. */
  other: string[];
  /** How many entries pnpm left out of the message. */
  omitted: number;
}

/**
 * Reports every version of the workspace at `root` that pnpm's `trustPolicy` would refuse on a fresh resolve.
 *
 * Copies the resolution inputs into a scratch directory, resolves them there with the trust policy off, then verifies
 * the resulting lockfile with the policy on, which reports every violating entry in one error. pnpm prints at most
 * 20 entries, so each verification excludes the ones already reported until none remains. The real repo is not
 * written.
 */
export async function collectTrustViolations(
  root: string,
  options: CollectTrustViolationsOptions = {},
): Promise<TrustScratchOutcome> {
  const runPnpm = options.runPnpm ?? runPnpmProcess;
  const scratchRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'nmr-trust-'));
  try {
    await copyResolutionInputs(root, scratchRoot);
    await options.prepare?.(scratchRoot);

    const resolve = await runPnpm(
      ['install', '--lockfile-only', '--no-frozen-lockfile', '--ignore-scripts', '--trust-policy=off'],
      scratchRoot,
    );
    if (resolve.exitCode !== 0) return { status: 'failed', detail: describeRun('resolve', resolve) };

    const violations: PackageVersion[] = [];
    for (;;) {
      const verify = await runPnpm(
        [
          'install',
          '--lockfile-only',
          '--frozen-lockfile',
          '--ignore-scripts',
          '--reporter',
          'ndjson',
          '--config.minimum-release-age=0',
        ],
        scratchRoot,
      );
      if (verify.exitCode === 0) break;

      const report = readVerificationReport(verify);
      if (report === undefined) return { status: 'failed', detail: describeRun('verify', verify) };
      if (report.other.length > 0) {
        return { status: 'failed', detail: `pnpm refused entries for other reasons:\n${report.other.join('\n')}` };
      }
      if (report.trust.length === 0) return { status: 'failed', detail: describeRun('verify', verify) };

      const known = new Set(violations.map((entry) => `${entry.name}@${entry.version}`));
      const added = report.trust.filter((entry) => !known.has(`${entry.name}@${entry.version}`));
      if (added.length === 0) {
        return { status: 'failed', detail: 'pnpm reported only versions that the scratch exclusions already cover' };
      }
      violations.push(...added);
      if (report.omitted === 0) break;
      await addScratchExcludes(scratchRoot, report.trust);
    }

    return {
      status: 'checked',
      violations: sortVersions(violations),
      resolved: await readLockfileVersions(scratchRoot),
    };
  } catch (error: unknown) {
    return { status: 'failed', detail: describeError(error) };
  } finally {
    await fs.rm(scratchRoot, { force: true, recursive: true });
  }
}

/**
 * Parses the message of pnpm's lockfile verification error: `N lockfile entries failed verification:`, then one
 * `  name@version reason` line per entry, prefixed by `[CODE]` when the codes are mixed, and `  …and N more` when pnpm
 * truncated the list. Returns `undefined` when the message is not that error.
 */
export function parseVerificationMessage(message: string): VerificationReport | undefined {
  if (!/\d+ lockfile entries failed verification:/.test(message)) return undefined;

  const report: VerificationReport = { trust: [], other: [], omitted: 0 };
  for (const line of message.split('\n')) {
    const omitted = /^ {2}…and (\d+) more$/.exec(line);
    if (omitted) {
      report.omitted = Number(omitted[1] ?? '0');
      continue;
    }
    const entry = /^ {2}((?:@[^\s/@]+\/)?[^\s@]+)@(\S+) (?:\[([A-Z_]+)\] )?/.exec(line);
    if (!entry) continue;
    const [, name = '', version = '', code] = entry;
    if (code === undefined || code === TRUST_DOWNGRADE_CODE) {
      report.trust.push({ name, version });
    } else {
      report.other.push(line.trim());
    }
  }
  return report;
}

// region | Helpers

/** Adds each version to the scratch workspace's `trustPolicyExclude`, so that the next verification skips it. */
async function addScratchExcludes(scratchRoot: string, versions: readonly PackageVersion[]): Promise<void> {
  const manifestPath = path.join(scratchRoot, WORKSPACE_MANIFEST);
  const document = parseDocument(await fs.readFile(manifestPath, 'utf8'));
  const entries = versions.map(({ name, version }) => `${name}@${version}`);
  const existing = document.get('trustPolicyExclude');
  if (isSeq(existing)) {
    for (const entry of entries) existing.add(entry);
  } else {
    document.set('trustPolicyExclude', document.createNode(entries));
  }
  await fs.writeFile(manifestPath, document.toString());
}

/** Copies `relativePath` from `root` into `scratchRoot` when it exists, creating its directory. */
async function copyIfPresent(root: string, scratchRoot: string, relativePath: string): Promise<void> {
  const target = path.join(scratchRoot, relativePath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  try {
    await fs.copyFile(path.join(root, relativePath), target);
  } catch (error: unknown) {
    if (!isRecord(error) || error['code'] !== 'ENOENT') throw error;
  }
}

/**
 * Copies what a resolution of the workspace reads: the root manifest and workspace manifest, the lockfile, npm
 * config, and pnpmfile when present, each patch file that `patchedDependencies` names, and every workspace package's
 * manifest at its relative path.
 */
async function copyResolutionInputs(root: string, scratchRoot: string): Promise<void> {
  await fs.copyFile(path.join(root, 'package.json'), path.join(scratchRoot, 'package.json'));
  await fs.copyFile(path.join(root, WORKSPACE_MANIFEST), path.join(scratchRoot, WORKSPACE_MANIFEST));
  for (const input of ROOT_INPUTS) await copyIfPresent(root, scratchRoot, input);

  const workspace: unknown = parse(await fs.readFile(path.join(root, WORKSPACE_MANIFEST), 'utf8'));
  const patches = isRecord(workspace) ? workspace['patchedDependencies'] : undefined;
  if (isRecord(patches)) {
    for (const patchPath of Object.values(patches)) {
      if (typeof patchPath === 'string') await copyIfPresent(root, scratchRoot, patchPath);
    }
  }

  for (const packageDir of getWorkspacePackageDirs(root)) {
    const relativeDir = path.relative(root, packageDir);
    if (relativeDir === '') continue;
    await copyIfPresent(root, scratchRoot, path.join(relativeDir, 'package.json'));
  }
}

/** Returns a one-paragraph description of a failed pnpm run, for a report that the check could not run. */
function describeRun(step: string, run: PnpmRun): string {
  const errors = readNdjsonErrors(run);
  const output = errors.length > 0 ? errors.join('\n') : run.stderr.trim();
  return `pnpm could not ${step} the scratch copy (exit ${run.exitCode})${output === '' ? '.' : `:\n${output}`}`;
}

/** Returns each registry package version that the lockfile's `packages` map resolves. */
async function readLockfileVersions(scratchRoot: string): Promise<PackageVersion[]> {
  let lockfile: unknown;
  try {
    lockfile = parse(await fs.readFile(path.join(scratchRoot, 'pnpm-lock.yaml'), 'utf8'));
  } catch {
    return [];
  }
  const packages = isRecord(lockfile) ? lockfile['packages'] : undefined;
  if (!isRecord(packages)) return [];
  return sortVersions(
    Object.keys(packages).flatMap((key) => {
      const match = /^((?:@[^/@]+\/)?[^@]+)@(\d[^(:]*)$/.exec(key);
      return match ? { name: match[1] ?? '', version: match[2] ?? '' } : [];
    }),
  );
}

/** Returns the message of each error record in a run's ndjson output, which pnpm writes to stderr. */
function readNdjsonErrors(run: PnpmRun): string[] {
  return `${run.stderr}\n${run.stdout}`.split('\n').flatMap((line) => {
    if (!line.startsWith('{')) return [];
    try {
      const record: unknown = JSON.parse(line);
      return isRecord(record) && record['level'] === 'error' && typeof record['message'] === 'string'
        ? record['message']
        : [];
    } catch {
      return [];
    }
  });
}

/** Returns the verification report of the first error record whose message pnpm's verification error matches. */
function readVerificationReport(run: PnpmRun): VerificationReport | undefined {
  for (const message of readNdjsonErrors(run)) {
    const report = parseVerificationMessage(message);
    if (report) return report;
  }
  return undefined;
}

/** Runs pnpm as a child process with piped output and a timeout. */
function runPnpmProcess(args: readonly string[], cwd: string): Promise<PnpmRun> {
  return new Promise((resolve) => {
    void execFile(
      'pnpm',
      args,
      { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: PNPM_TIMEOUT_MS },
      (error, stdout, stderr) => {
        const exitCode = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
        resolve({ exitCode, stdout, stderr: error !== null && error.killed ? `${stderr}\ntimed out` : stderr });
      },
    );
  });
}

/** Returns `versions` without duplicates, sorted by `name@version`. */
function sortVersions(versions: readonly PackageVersion[]): PackageVersion[] {
  const unique = new Map(versions.map((entry) => [`${entry.name}@${entry.version}`, entry]));
  return [...unique].toSorted(([a], [b]) => a.localeCompare(b)).map(([, entry]) => entry);
}

// endregion | Helpers
