import { isScalar, isSeq, parseDocument, Scalar, YAMLSeq } from 'yaml';

import { type AssessedVersion, describeTrustLevel } from './trust-evidence.ts';
import type { PackageVersion } from './trust-scratch.ts';

const EXCLUDE_KEY = 'trustPolicyExclude';

/** An exact-version exclusion to record, with the reason that its comment states. */
export interface ExcludeEntry {
  name: string;
  version: string;
  reason: string;
}

/**
 * Returns `source`, a `pnpm-workspace.yaml`, with each entry appended to `trustPolicyExclude` as `name@version` under
 * a comment stating its reason, and the key created when absent. Leaves every existing comment and entry as written,
 * and skips a version that an existing entry already covers.
 */
export function appendTrustExcludes(source: string, entries: readonly ExcludeEntry[]): string {
  const document = parseDocument(source);
  const existing = document.get(EXCLUDE_KEY);
  const sequence = isSeq(existing) ? existing : new YAMLSeq();
  const patterns = readPatterns(sequence);

  let appended = 0;
  for (const { name, version, reason } of entries) {
    if (isCovered(patterns, name, version)) continue;
    const item = new Scalar(`${name}@${version}`);
    item.commentBefore = ` ${reason}`;
    if (usesSingleQuotes(sequence, source)) item.type = Scalar.QUOTE_SINGLE;
    sequence.add(item);
    patterns.push(`${name}@${version}`);
    appended += 1;
  }

  if (appended === 0) return source;
  if (!isSeq(existing)) document.set(EXCLUDE_KEY, sequence);
  return document.toString({ lineWidth: 0 });
}

/** Returns the `trustPolicyExclude` entries of `source` that name exact versions none of which `resolved` contains. */
export function findStaleExcludes(source: string, resolved: readonly PackageVersion[]): string[] {
  const existing = parseDocument(source).get(EXCLUDE_KEY);
  if (!isSeq(existing)) return [];
  const resolvedKeys = new Set(resolved.map(({ name, version }) => `${name}@${version}`));
  return readPatterns(existing).filter((pattern) => {
    const parsed = parsePattern(pattern);
    if (parsed?.versions === undefined || parsed.name.includes('*')) return false;
    return parsed.versions.every((version) => !resolvedKeys.has(`${parsed.name}@${version}`));
  });
}

/**
 * Returns the one-line reason recorded for a lesser-class version: what pnpm compares, the facts that make the
 * downgrade a lesser one, an `oidcConfigId` change, and the date of the review.
 */
export function renderExcludeReason(assessment: AssessedVersion, date: string): string {
  const facts = [
    `earlier releases had ${describeTrustLevel(assessment.priorEvidence)}, this one ${describeTrustLevel(assessment.evidence)}`,
    'trusted publisher present',
    'repository and maintainers unchanged',
    'no install scripts',
    ...(assessment.oidcConfigId.isChanged
      ? [`oidcConfigId changed since ${assessment.oidcConfigId.previousVersion}`]
      : []),
  ];
  return `${facts.join('; ')} (reviewed by nmr upgrade:trust, ${date})`;
}

// region | Helpers

/** Returns whether a pattern admits `version` of `name`: a bare name, a name glob, or an exact-version list. */
function isCovered(patterns: readonly string[], name: string, version: string): boolean {
  return patterns.some((pattern) => {
    const parsed = parsePattern(pattern);
    if (parsed === undefined || !matchesName(parsed.name, name)) return false;
    return parsed.versions === undefined || parsed.versions.includes(version);
  });
}

/** Returns whether a name pattern, in which `*` matches any run of characters, matches `name`. */
function matchesName(pattern: string, name: string): boolean {
  const expression = pattern
    .split('*')
    .map((part) => part.replaceAll(/[.+?^${}()|[\]\\]/g, String.raw`\$&`))
    .join('.*');
  return new RegExp(`^${expression}$`).test(name);
}

/** Splits a pnpm exclusion pattern into its name and, when it names any, its exact versions (`a@1.0.0 || 1.0.1`). */
function parsePattern(pattern: string): { name: string; versions: string[] | undefined } | undefined {
  const at = pattern.indexOf('@', 1);
  if (at === -1) return pattern === '' ? undefined : { name: pattern, versions: undefined };
  const versions = pattern
    .slice(at + 1)
    .split('||')
    .map((version) => version.trim())
    .filter((version) => version !== '');
  return { name: pattern.slice(0, at), versions };
}

/** Returns the string entries of a sequence. */
function readPatterns(sequence: YAMLSeq): string[] {
  return sequence.items.flatMap((item) => (isScalar(item) && typeof item.value === 'string' ? item.value : []));
}

/**
 * Returns whether a new entry takes single quotes: as the sequence's first quoted entry does, or, in a sequence
 * without one, as most of the file's quoted values do.
 */
function usesSingleQuotes(sequence: YAMLSeq, source: string): boolean {
  const quoted = sequence.items.find(
    (item) => isScalar(item) && (item.type === Scalar.QUOTE_SINGLE || item.type === Scalar.QUOTE_DOUBLE),
  );
  if (isScalar(quoted)) return quoted.type === Scalar.QUOTE_SINGLE;
  const singles = source.match(/(?:^|[\s:-])'[^'\n]*'/gm)?.length ?? 0;
  const doubles = source.match(/(?:^|[\s:-])"[^"\n]*"/gm)?.length ?? 0;
  return singles >= doubles;
}

// endregion | Helpers
