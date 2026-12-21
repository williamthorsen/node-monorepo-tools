import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import type { Writable } from 'node:stream';

import { formatGlyphLine, isRecord, type OutputStyle } from '@williamthorsen/nmr-core';
import { describeError } from '@williamthorsen/toolbelt.errors';

import { NMR_GLYPHS } from '../glyphs.ts';
import { PLAIN_VERSION_PATTERN } from '../helpers/plain-version.ts';
import { loadNodeVersionPinConfig, type NodeVersionPinSettings } from './loadNodeVersionPinConfig.ts';
import { findNodePin } from './nodejs-entry.ts';
import { resolveNodePinFiles } from './resolveNodePinFiles.ts';

/**
 * Prefix of node-build's definition files on the branch from which asdf-nodejs updates node-build before an install.
 * A version is installable through asdf once a file named for it exists here.
 */
export const NODE_BUILD_DEFINITION_URL = 'https://raw.githubusercontent.com/nodenv/node-build/main/share/node-build/';

/** The reason reported for the newest release that node-build does not define yet. */
export const NODE_BUILD_HOLD_REASON = 'node-build does not define it yet.';

/** Node's release index, which lists every release with its version and its UTC release day. */
export const NODE_RELEASE_INDEX_URL = 'https://nodejs.org/dist/index.json';

const TOOL_VERSIONS_FILE = '.tool-versions';

/**
 * Time after a release's UTC day begins before it is proposed. The index dates a release by day alone, so two days
 * from the start of that day is the earliest moment at which the release is certainly 24 hours old.
 */
const SOAK_MS = 2 * 24 * 60 * 60 * 1000;

const FETCH_TIMEOUT_MS = 10_000;

/** Failures of a lookup on a remote host, which `checkNodePin` returns to fail the upgrade that runs it. */
const LOOKUP_FAILURE_REASONS: ReadonlySet<NodePinFailureReason> = new Set([
  'index-invalid',
  'index-unreachable',
  'node-build-unreachable',
]);

const RELEASE_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export interface CheckNodePinOptions {
  /** Returns the parsed release index. Injected by tests; defaults to fetching `NODE_RELEASE_INDEX_URL`. */
  fetchReleases?: () => Promise<unknown>;
  /**
   * Releases that the check never proposes, each mapped to the reason for holding it. Defaults to the holds that the
   * root config of the monorepo containing the directory declares.
   */
  holds?: Readonly<Record<string, string>>;
  /**
   * Reports whether node-build defines a version. Injected by tests; defaults to requesting the version's file under
   * `NODE_BUILD_DEFINITION_URL`.
   */
  isNodeBuildDefined?: (version: string) => Promise<boolean>;
  /** Suppresses the report, but not the warnings. */
  isSilent: boolean;
  /** The current time, against which the soak is measured. Injected by tests. */
  now?: Date;
  shouldWrite: boolean;
  /** Stream that the report and the warnings are written to. Defaults to `process.stderr`. */
  stderr?: Writable;
  style: OutputStyle;
}

export interface EvaluateNodePinOptions {
  /** The directory against which a relative path resolves. */
  cwd: string;
  /** Releases that the check never proposes, each mapped to the reason for holding it. */
  holds?: Readonly<Record<string, string>>;
  /** The current time, against which the soak is measured. Defaults to the present. */
  now?: Date;
  shouldWrite: boolean;
  sources: NodePinSources;
}

/** Why a check could not run or complete. */
export type NodePinFailureReason =
  | 'index-invalid'
  | 'index-unreachable'
  | 'missing-file'
  | 'no-nodejs-entry'
  | 'node-build-unreachable'
  | 'read-failed'
  | 'write-failed';

/** A check that could not run or complete. */
export type NodePinFailure = Extract<NodePinResult, { status: 'failed' }>;

/** A release newer than the proposed one that the check passed over, with the reason. */
export interface NodePinHold {
  version: string;
  reason: string;
}

/** The outcome of checking the `nodejs` pin of one `.tool-versions` file, identified by its path as given. */
export type NodePinResult =
  | { status: 'current'; path: string; pin: string; heldBack?: NodePinHold[] }
  | { status: 'failed'; path: string; pin?: string; reason: NodePinFailureReason; detail: string }
  | { status: 'skipped'; path: string; pin: string; reason: 'unsupported-pin' }
  | { status: 'update-available' | 'updated'; path: string; pin: string; target: string; heldBack?: NodePinHold[] };

/** The release index and node-build definitions that a run reads, each fetched at most once per version. */
export interface NodePinSources {
  fetchReleases: () => Promise<unknown>;
  isNodeBuildDefined: (version: string) => Promise<boolean>;
}

/**
 * Reports the newest release in the major line of each checked `nodejs` pin that is newer than the pin, at least 24
 * hours old, not held, and defined by node-build, and rewrites the pin to it when `shouldWrite` is set. Reports each
 * newer held release, and the newest newer release that node-build does not define yet, as held back.
 *
 * At the monorepo root, it checks the files that the root config's `nodeVersionPin.files` declares; elsewhere, or
 * when none are declared, `dir`'s `.tool-versions`. Reports nothing for a pin that is current with nothing held back,
 * or for an undeclared file that is absent or lacks a `nodejs` entry. Reports every failure as a warning, and
 * returns the failures of a lookup on a remote host, which `isSilent` does not suppress; a config that fails to load
 * throws.
 */
export async function checkNodePin(dir: string, options: CheckNodePinOptions): Promise<NodePinFailure[]> {
  const stderr = options.stderr ?? process.stderr;
  const settings = await loadNodeVersionPinConfig(dir);
  const { declaredLiterals, targets } = selectCheckTargets(dir, settings);
  const results = await evaluateNodePinFiles(targets, {
    holds: options.holds ?? settings.holds,
    ...(options.now && { now: options.now }),
    shouldWrite: options.shouldWrite,
    sources: createNodePinSources(options),
  });

  for (const result of results) {
    if (result.status === 'current' && (result.heldBack ?? []).length === 0) continue;
    if (result.status === 'failed') {
      const isAbsenceFailure = result.reason === 'missing-file' || result.reason === 'no-nodejs-entry';
      if (isAbsenceFailure && !declaredLiterals.has(result.path)) continue;
    } else if (options.isSilent) {
      continue;
    }
    const lines = renderNodePinText(result, { shouldReportCurrent: false });
    for (const line of lines) {
      stderr.write(`${formatGlyphLine(NMR_GLYPHS, options.style, 'pin', line)}\n`);
    }
  }

  return results.filter(
    (result): result is NodePinFailure => result.status === 'failed' && LOOKUP_FAILURE_REASONS.has(result.reason),
  );
}

/**
 * Returns sources that fetch the release index once and probe node-build once per version, however many files share
 * them. A failed fetch is kept too, so that every file reports the same failure.
 */
export function createNodePinSources(overrides: Partial<NodePinSources> = {}): NodePinSources {
  const fetchReleases = overrides.fetchReleases ?? fetchNodeReleaseIndex;
  const isNodeBuildDefined = overrides.isNodeBuildDefined ?? requestNodeBuildDefinition;
  let releases: Promise<unknown> | undefined;
  const definitions = new Map<string, Promise<boolean>>();

  return {
    fetchReleases: () => (releases ??= fetchReleases()),
    isNodeBuildDefined: (version) => {
      let definition = definitions.get(version);
      if (definition === undefined) {
        definition = isNodeBuildDefined(version);
        definitions.set(version, definition);
      }
      return definition;
    },
  };
}

/**
 * Checks the `nodejs` pin of the `.tool-versions` file at `filePath` against the newest release in its major line
 * that is at least 24 hours old, not held, and defined by node-build, rewriting the pin under `shouldWrite`. Never
 * prints and never throws for a failure that it anticipates; it returns the failure instead.
 */
export async function evaluateNodePin(filePath: string, options: EvaluateNodePinOptions): Promise<NodePinResult> {
  const absolutePath = path.resolve(options.cwd, filePath);
  function fail(reason: NodePinFailureReason, detail: string, pin?: string): NodePinResult {
    return { status: 'failed', path: filePath, ...(pin !== undefined && { pin }), reason, detail };
  }

  let content: string;
  try {
    content = fs.readFileSync(absolutePath, 'utf8');
  } catch (error: unknown) {
    if (isMissingFileError(error)) return fail('missing-file', `${filePath} does not exist`);
    return fail('read-failed', describeError(error));
  }

  const entry = findNodePin(content);
  if (entry === undefined) return fail('no-nodejs-entry', `${filePath} does not contain a nodejs entry`);
  const pin = entry.version;
  if (!PLAIN_VERSION_PATTERN.test(pin)) return { status: 'skipped', path: filePath, pin, reason: 'unsupported-pin' };

  let releases: unknown;
  try {
    releases = await options.sources.fetchReleases();
  } catch (error: unknown) {
    return fail('index-unreachable', `${NODE_RELEASE_INDEX_URL} is unreachable (${describeError(error)})`, pin);
  }
  if (!Array.isArray(releases)) {
    return fail('index-invalid', `${NODE_RELEASE_INDEX_URL} did not return a list of releases`, pin);
  }

  const candidates = selectNodeUpgradeCandidates(pin, releases, options.now ?? new Date());
  let selection: { heldBack: NodePinHold[]; target: string | undefined };
  try {
    selection = await selectTarget(candidates, options.holds ?? {}, options.sources.isNodeBuildDefined);
  } catch (error: unknown) {
    return fail('node-build-unreachable', `${NODE_BUILD_DEFINITION_URL} is unreachable (${describeError(error)})`, pin);
  }

  const { heldBack, target } = selection;
  const heldBackField = heldBack.length === 0 ? {} : { heldBack };
  if (target === undefined) return { status: 'current', path: filePath, pin, ...heldBackField };
  if (!options.shouldWrite) return { status: 'update-available', path: filePath, pin, target, ...heldBackField };

  const updated = content.slice(0, entry.start) + target + content.slice(entry.start + pin.length);
  try {
    fs.writeFileSync(absolutePath, updated);
  } catch (error: unknown) {
    return fail('write-failed', describeError(error), pin);
  }
  return { status: 'updated', path: filePath, pin, target, ...heldBackField };
}

/** A file to check: its path as reported, and the directory against which that path resolves. */
export interface NodePinTarget {
  cwd: string;
  path: string;
}

/**
 * Evaluates each target in order through `evaluateNodePin`, sharing `options.sources`, and checks a file reached
 * through two targets once.
 */
export async function evaluateNodePinFiles(
  targets: readonly NodePinTarget[],
  options: Omit<EvaluateNodePinOptions, 'cwd'>,
): Promise<NodePinResult[]> {
  const seen = new Set<string>();
  const results: NodePinResult[] = [];
  for (const target of targets) {
    const absolutePath = path.resolve(target.cwd, target.path);
    if (seen.has(absolutePath)) continue;
    seen.add(absolutePath);
    results.push(await evaluateNodePin(target.path, { ...options, cwd: target.cwd }));
  }
  return results;
}

/**
 * Returns the report lines for `result`, the line for a current pin only under `shouldReportCurrent`. A failure
 * renders as a `WARN:` line.
 */
export function renderNodePinText(result: NodePinResult, options: { shouldReportCurrent: boolean }): string[] {
  const lines: string[] = [];
  switch (result.status) {
    case 'current':
      if (options.shouldReportCurrent) lines.push(`nodejs ${result.pin} in ${result.path} is current.`);
      break;
    case 'failed':
      return [`WARN: Could not check the nodejs pin: ${result.detail}`];
    case 'skipped':
      return [`Skipped the nodejs pin '${result.pin}' in ${result.path}: Only an X.Y.Z version is checked.`];
    case 'update-available':
      lines.push(`nodejs ${result.pin} → ${result.target} is available. Run with --write to update ${result.path}.`);
      break;
    case 'updated':
      lines.push(`Updated nodejs ${result.pin} → ${result.target} in ${result.path}.`);
      break;
  }
  const heldBack = result.heldBack ?? [];
  for (const hold of heldBack) {
    lines.push(`nodejs ${hold.version} is held back: ${hold.reason}`);
  }
  return lines;
}

/**
 * Returns every plain `X.Y.Z` release in `pin`'s major line that is newer than `pin` and whose UTC release day began
 * at least two days before `now`, newest first. Ignores an entry that lacks a plain version or a `YYYY-MM-DD` date.
 */
export function selectNodeUpgradeCandidates(pin: string, releases: readonly unknown[], now: Date): string[] {
  const pinParts = parseVersion(pin);
  const candidates: Array<{ parts: number[]; version: string }> = [];

  for (const release of releases) {
    if (!isRecord(release)) continue;
    const { date, version } = release;
    if (typeof version !== 'string' || typeof date !== 'string' || !RELEASE_DATE_PATTERN.test(date)) continue;

    const bareVersion = version.replace(/^v/, '');
    if (!PLAIN_VERSION_PATTERN.test(bareVersion)) continue;

    const parts = parseVersion(bareVersion);
    if (parts[0] !== pinParts[0] || compareVersions(parts, pinParts) <= 0) continue;
    if (Date.parse(`${date}T00:00:00Z`) + SOAK_MS > now.getTime()) continue;

    candidates.push({ parts, version: bareVersion });
  }

  return candidates.toSorted((a, b) => compareVersions(b.parts, a.parts)).map((candidate) => candidate.version);
}

// region | Helpers

/** Orders two version triples, returning a negative number, zero, or a positive number. */
function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let index = 0; index < 3; index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** Fetches Node's release index and returns its parsed body. Throws on a network failure or a non-2xx status. */
async function fetchNodeReleaseIndex(): Promise<unknown> {
  const response = await fetch(NODE_RELEASE_INDEX_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body: unknown = await response.json();
  return body;
}

/** Reports whether `error` is a filesystem error for a path that does not exist. */
function isMissingFileError(error: unknown): boolean {
  return isRecord(error) && error['code'] === 'ENOENT';
}

/** Splits a plain `X.Y.Z` version into its numeric parts. */
function parseVersion(version: string): number[] {
  return version.split('.').map(Number);
}

/**
 * Reports whether node-build defines `version`, from the status of a HEAD request for its definition file. Throws on
 * a network failure or on a status other than 200 or 404.
 */
async function requestNodeBuildDefinition(version: string): Promise<boolean> {
  const response = await fetch(`${NODE_BUILD_DEFINITION_URL}${version}`, {
    method: 'HEAD',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (response.status === 404) return false;
  if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
  return true;
}

/**
 * Returns the files that the pre-upgrade check covers in `dir`, and the declared literal paths among them: the files
 * that the root config declares when `dir` is the monorepo root, else `dir`'s `.tool-versions`.
 */
function selectCheckTargets(
  dir: string,
  settings: NodeVersionPinSettings,
): { declaredLiterals: ReadonlySet<string>; targets: NodePinTarget[] } {
  const { files, monorepoRoot } = settings;
  // Compare real paths, so that a root reached through a symlink still counts as the root.
  if (files === undefined || monorepoRoot === undefined || fs.realpathSync(dir) !== fs.realpathSync(monorepoRoot)) {
    return { declaredLiterals: new Set(), targets: [{ cwd: dir, path: TOOL_VERSIONS_FILE }] };
  }
  const resolved = resolveNodePinFiles(files, monorepoRoot);
  return {
    declaredLiterals: new Set(resolved.filter((file) => file.isDeclaredLiteral).map((file) => file.path)),
    targets: resolved.map((file) => ({ cwd: monorepoRoot, path: file.path })),
  };
}

/**
 * Returns the first of the newest-first `candidates` that is not held and that node-build defines, and the releases
 * passed over on the way: every held one, and the first that node-build does not define. A held release is not
 * probed.
 */
async function selectTarget(
  candidates: readonly string[],
  holds: Readonly<Record<string, string>>,
  isDefined: (version: string) => Promise<boolean>,
): Promise<{ heldBack: NodePinHold[]; target: string | undefined }> {
  const heldBack: NodePinHold[] = [];
  let hasUndefinedHold = false;
  for (const candidate of candidates) {
    const reason = holds[candidate];
    if (reason !== undefined) {
      heldBack.push({ version: candidate, reason });
    } else if (await isDefined(candidate)) {
      return { heldBack, target: candidate };
    } else if (!hasUndefinedHold) {
      heldBack.push({ version: candidate, reason: NODE_BUILD_HOLD_REASON });
      hasUndefinedHold = true;
    }
  }
  return { heldBack, target: undefined };
}

// endregion | Helpers
