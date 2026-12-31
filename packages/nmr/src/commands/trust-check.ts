import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

import { isRecord } from '@williamthorsen/nmr-core';
import { describeError } from '@williamthorsen/toolbelt.errors';

import { assessTrust, describeTrustLevel, type TrustAssessment } from './trust-evidence.ts';
import { appendTrustExcludes, findStaleExcludes, renderExcludeReason } from './trust-exclude-writer.ts';
import {
  collectTrustViolations,
  type CollectTrustViolationsOptions,
  type TrustScratchOutcome,
} from './trust-scratch.ts';

/** The oldest pnpm whose lockfile verification checks `trustPolicy`, by pnpm's changelog. */
export const PNPM_FLOOR = '12.15.0';

const PACKUMENT_TIMEOUT_MS = 60_000;

const WORKSPACE_MANIFEST = 'pnpm-workspace.yaml';

/** The pnpm settings that the check reads, from `pnpm config list --json`. */
export interface PnpmTrustConfig {
  /** The default registry, and the registry of each scope that the npm config maps, keyed by `@scope`. */
  registries: { default: string; scopes: Record<string, string> };
  trustPolicy: unknown;
  trustPolicyExcludePrune: unknown;
  version: string | undefined;
}

/** A flagged version, its assessment, and whether this run recorded it in `trustPolicyExclude`. */
export type TrustViolation = TrustAssessment & { isRecorded: boolean };

export type TrustCheckResult =
  | { status: 'off' }
  | { status: 'failed'; detail: string }
  | { status: 'checked'; violations: TrustViolation[]; stale: string[] };

export interface CheckTrustOptions {
  /** Runs the scratch resolution. Injected by tests. */
  collect?: (root: string, options: CollectTrustViolationsOptions) => Promise<TrustScratchOutcome>;
  /** Fetches the full packument of a package from a registry. Injected by tests. */
  fetchPackument?: (name: string, registry: string) => Promise<unknown>;
  /** The current time, which dates a recorded entry's reason. Injected by tests. */
  now?: Date;
  /** Prepares the scratch copy before it is resolved. */
  prepare?: CollectTrustViolationsOptions['prepare'];
  /** Reads pnpm's settings in a directory. Injected by tests. */
  readConfig?: (dir: string) => Promise<PnpmTrustConfig | undefined>;
  /** Whether to record each lesser-class violation in the root `pnpm-workspace.yaml`. */
  shouldWrite: boolean;
}

/**
 * Checks the workspace at `root` against pnpm's `trustPolicy: no-downgrade`: lists every version that a fresh
 * resolve would refuse, assesses each from its packument, and, when `shouldWrite` is set, records the lesser-class
 * ones in `trustPolicyExclude`. Never records a risky-class version.
 */
export async function checkTrust(root: string, options: CheckTrustOptions): Promise<TrustCheckResult> {
  const config = await (options.readConfig ?? readPnpmTrustConfig)(root);
  if (config === undefined) return { status: 'failed', detail: 'pnpm config list did not answer.' };
  if (config.trustPolicy !== 'no-downgrade') return { status: 'off' };
  if (config.version === undefined || compareVersions(config.version, PNPM_FLOOR) < 0) {
    return {
      status: 'failed',
      detail: `pnpm ${config.version ?? '(unknown)'} is older than ${PNPM_FLOOR}, whose lockfile verification this check relies on.`,
    };
  }

  const outcome = await (options.collect ?? collectTrustViolations)(root, {
    ...(options.prepare && { prepare: options.prepare }),
  });
  if (outcome.status === 'failed') return outcome;

  const fetchPackument = options.fetchPackument ?? fetchFullPackument;
  const assessments = await Promise.all(
    outcome.violations.map(async ({ name, version }): Promise<TrustAssessment> => {
      try {
        return assessTrust(await fetchPackument(name, selectRegistry(config, name)), name, version);
      } catch (error: unknown) {
        return { status: 'unavailable', name, version, class: 'risky', detail: describeError(error) };
      }
    }),
  );

  const manifestPath = path.join(root, WORKSPACE_MANIFEST);
  const source = await fs.readFile(manifestPath, 'utf8');
  const recorded = new Set<string>();
  if (options.shouldWrite) {
    const date = (options.now ?? new Date()).toISOString().slice(0, 10);
    const entries = assessments.flatMap((assessment) =>
      assessment.status === 'assessed' && assessment.class === 'lesser'
        ? { name: assessment.name, version: assessment.version, reason: renderExcludeReason(assessment, date) }
        : [],
    );
    const updated = appendTrustExcludes(source, entries);
    if (updated !== source) {
      try {
        await fs.writeFile(manifestPath, updated);
      } catch (error: unknown) {
        return { status: 'failed', detail: `Could not write ${WORKSPACE_MANIFEST}: ${describeError(error)}` };
      }
    }
    for (const entry of entries) recorded.add(`${entry.name}@${entry.version}`);
  }

  return {
    status: 'checked',
    violations: assessments.map((assessment) => ({
      ...assessment,
      isRecorded: recorded.has(`${assessment.name}@${assessment.version}`),
    })),
    stale: config.trustPolicyExcludePrune === true ? [] : findStaleExcludes(source, outcome.resolved),
  };
}

/** Returns the lines that report a check's result, without a trailing newline. */
export function renderTrustReport(result: TrustCheckResult, options: { shouldWrite: boolean }): string[] {
  if (result.status === 'off') return ['trustPolicy is not no-downgrade, so there is nothing to check.'];
  if (result.status === 'failed') return [`WARN: Could not check the trust policy: ${result.detail}`];

  const lines = result.violations.map((violation) => renderViolation(violation));
  for (const entry of result.stale) {
    lines.push(
      `trustPolicyExclude entry '${entry}' matches no version in the tree. trustPolicyExcludePrune: true removes such entries on install.`,
    );
  }

  const { violations } = result;
  const unrecorded = violations.filter((violation) => !violation.isRecorded);
  if (violations.length === 0) {
    lines.push('No version in the tree would be refused by the trust policy.');
  } else {
    const lesser = violations.filter((violation) => violation.class === 'lesser').length;
    lines.push(
      `${violations.length} ${violations.length === 1 ? 'version' : 'versions'} would be refused: ${lesser} lesser, ${violations.length - lesser} risky.`,
    );
    const recordable = unrecorded.filter((violation) => violation.class === 'lesser').length;
    if (!options.shouldWrite && recordable > 0) {
      lines.push('Run with --write to record the lesser ones in trustPolicyExclude.');
    }
  }
  return lines;
}

// region | Helpers

/** Returns `text` with its first character in upper case. */
function capitalize(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** Returns a negative number, zero, or a positive number as `a` precedes, equals, or follows `b`, as `X.Y.Z`. */
function compareVersions(a: string, b: string): number {
  const left = parseVersionParts(a);
  const right = parseVersionParts(b);
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** Fetches the full packument of `name`, which carries every version's publisher and attestations. */
async function fetchFullPackument(name: string, registry: string): Promise<unknown> {
  const base = registry.endsWith('/') ? registry : `${registry}/`;
  const response = await fetch(`${base}${name.replace('/', '%2f')}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(PACKUMENT_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`the registry answered HTTP ${response.status} for ${name}`);
  return response.json();
}

/** Returns the major, minor, and patch numbers of a version, each 0 when absent. */
function parseVersionParts(version: string): number[] {
  return version.split(/[.-]/, 3).map((part) => Number.parseInt(part, 10) || 0);
}

/** Returns the stdout of `pnpm` run with `args` in `dir`, or `undefined` when the run fails. */
function readPnpm(args: readonly string[], dir: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    void execFile('pnpm', args, { cwd: dir, encoding: 'utf8', timeout: 30_000 }, (error, stdout) => {
      resolve(error === null ? stdout : undefined);
    });
  });
}

/** Reads the settings that the check needs from `pnpm config list --json` and `pnpm --version` in `dir`. */
async function readPnpmTrustConfig(dir: string): Promise<PnpmTrustConfig | undefined> {
  const [listing, version] = await Promise.all([
    readPnpm(['config', 'list', '--json'], dir),
    readPnpm(['--version'], dir),
  ]);
  if (listing === undefined) return undefined;

  let config: unknown;
  try {
    config = JSON.parse(listing);
  } catch {
    return undefined;
  }
  if (!isRecord(config)) return undefined;

  const scopes: Record<string, string> = {};
  for (const [key, value] of Object.entries(config)) {
    const scope = /^(@[^:]+):registry$/.exec(key)?.[1];
    if (scope !== undefined && typeof value === 'string') scopes[scope] = value;
  }
  const registry = config['registry'];
  return {
    registries: { default: typeof registry === 'string' ? registry : 'https://registry.npmjs.org/', scopes },
    trustPolicy: config['trustPolicy'],
    trustPolicyExcludePrune: config['trustPolicyExcludePrune'],
    version: version?.trim(),
  };
}

/** Returns the line that reports one violation: its class, its evidence, and whether it was recorded. */
function renderViolation(violation: TrustViolation): string {
  const subject = `${violation.name}@${violation.version}`;
  if (violation.status === 'unavailable') {
    return `${subject}: risky. Its packument could not be read (${violation.detail}), so it was not assessed.`;
  }

  const facts = [
    `earlier releases had ${describeTrustLevel(violation.priorEvidence)}, this one ${describeTrustLevel(violation.evidence)}`,
    violation.hasTrustedPublisher ? 'trusted publisher present' : 'no trusted publisher',
  ];
  if (violation.previousVersion !== undefined) {
    const { repository, maintainers } = violation;
    facts.push(
      repository.isChanged
        ? `repository changed from ${repository.previous ?? '(none)'} to ${repository.current ?? '(none)'}`
        : `repository unchanged since ${violation.previousVersion}`,
    );
    const changes = [...maintainers.added.map((name) => `+${name}`), ...maintainers.removed.map((name) => `-${name}`)];
    facts.push(changes.length > 0 ? `maintainers changed (${changes.join(', ')})` : 'maintainers unchanged');
  }
  facts.push(
    violation.installScripts.length > 0
      ? `install scripts: ${violation.installScripts.join(', ')}`
      : 'no install scripts',
  );
  if (violation.oidcConfigId.isChanged) {
    facts.push(`oidcConfigId changed since ${violation.oidcConfigId.previousVersion ?? 'an earlier release'}`);
  }

  const verdict = violation.class === 'lesser' ? 'lesser' : `risky (${violation.riskReasons.join(', ')})`;
  const recorded = violation.isRecorded ? ' Recorded in trustPolicyExclude.' : '';
  return `${subject}: ${verdict}. ${capitalize(facts.join('; '))}.${recorded}`;
}

/** Returns the registry from which pnpm resolves `name`: its scope's, else the default one. */
function selectRegistry(config: PnpmTrustConfig, name: string): string {
  const scope = name.startsWith('@') ? name.slice(0, name.indexOf('/')) : undefined;
  return (scope !== undefined && config.registries.scopes[scope]) || config.registries.default;
}

// endregion | Helpers
