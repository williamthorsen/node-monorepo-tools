import { readFileSync } from 'node:fs';

import { hasErrnoCode, UserError } from '@williamthorsen/nmr-core';
import { describeError } from '@williamthorsen/toolbelt.errors';

import type { VersionReference } from '../config/config-schema.ts';
import { normalizeWorkspacePath } from '../config/resolveReleaseDeclaration.ts';
import type { PlannedWrite } from './release-plan.ts';

/** A planned release whose version references the run rewrites. */
export interface VersionReferenceRelease {
  targetId: string;
  newVersion: string;
  versionReferences: readonly VersionReference[];
}

/** The rewrites of a run: one write per changed file, and the files whose text each target's references change. */
export interface VersionReferencePlan {
  writes: PlannedWrite[];
  rewrittenFilesByTargetId: Map<string, string[]>;
}

/**
 * Plans the rewrite of every version reference that the released targets declare, without writing any file.
 *
 * Each file is read once, and every reference to it is applied to the same text, so two targets can share a file. A
 * reference matches its prefix followed by a semver, whatever version it pins, and is rewritten to its target's new
 * version. Throws one error naming every file that cannot be rewritten: a file that cannot be read, a prefix without a
 * match, a file that another planned write covers, a prefix declared by two targets for one file, and two prefixes for
 * one file of which one ends with the other.
 */
export function planVersionReferences(
  releases: readonly VersionReferenceRelease[],
  plannedWritePaths: readonly string[],
): VersionReferencePlan {
  const plannedPaths = new Set(plannedWritePaths.map(normalizeWorkspacePath));
  const problems: string[] = [];
  const writes: PlannedWrite[] = [];
  const rewrittenFilesByTargetId = new Map<string, string[]>();

  for (const [file, references] of groupByFile(releases)) {
    const fileProblems = [
      ...(plannedPaths.has(file)
        ? references.map((reference) => describe(reference, file, PLANNED_WRITE_PROBLEM))
        : []),
      ...findPrefixConflicts(file, references),
    ];
    if (fileProblems.length > 0) {
      problems.push(...fileProblems);
      continue;
    }

    const read = readReferenceFile(file);
    if (read.problem !== undefined) {
      problems.push(...references.map((reference) => describe(reference, file, read.problem)));
      continue;
    }

    let text = read.text;
    for (const reference of references) {
      const pattern = buildReferencePattern(reference.prefix);
      if (!buildReferencePattern(reference.prefix).test(text)) {
        problems.push(describe(reference, file, `does not contain '${reference.prefix}' followed by a version`));
        continue;
      }
      const rewrittenText = text.replaceAll(pattern, () => `${reference.prefix}${reference.newVersion}`);
      if (rewrittenText !== text) {
        const targetFiles = rewrittenFilesByTargetId.get(reference.targetId) ?? [];
        targetFiles.push(file);
        rewrittenFilesByTargetId.set(reference.targetId, targetFiles);
      }
      text = rewrittenText;
    }
    if (text !== read.text) {
      writes.push({ path: file, content: text });
    }
  }

  if (problems.length > 0) {
    throw new UserError(['Cannot rewrite the declared version references:', ...problems].join('\n  '));
  }
  return { writes, rewrittenFilesByTargetId };
}

/** One reference to a file, with the release that declares it. */
interface FileReference {
  targetId: string;
  newVersion: string;
  prefix: string;
}

/** Reason for a declared file that the release already writes, such as a target's own `package.json`. */
const PLANNED_WRITE_PROBLEM = 'is already written by the release; declare a file that prepare does not otherwise write';

/**
 * A semver, with optional prerelease and build segments, that is not followed by more version-like text: `1.2.3.4`
 * does not contain a match.
 */
const SEMVER_SOURCE = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?(?![0-9A-Za-z]|\.\d)`;

// region | Helpers

/** Builds the global pattern that matches a prefix followed by a semver. */
function buildReferencePattern(prefix: string): RegExp {
  return new RegExp(`${RegExp.escape(prefix)}${SEMVER_SOURCE}`, 'g');
}

/** Formats one problem as `{target}: {file}: {reason}`. */
function describe(reference: FileReference, file: string, reason: string): string {
  return `${reference.targetId}: ${file}: ${reason}`;
}

/**
 * Returns a problem for each prefix that a second target declares for the same file, and for each prefix that ends
 * with another prefix of the file, whose pattern would re-match the text that the longer one rewrote.
 */
function findPrefixConflicts(file: string, references: readonly FileReference[]): string[] {
  const problems: string[] = [];
  for (const [index, reference] of references.entries()) {
    for (const earlier of references.slice(0, index)) {
      if (earlier.prefix === reference.prefix) {
        problems.push(
          describe(reference, file, `prefix '${reference.prefix}' is also declared by ${earlier.targetId}`),
        );
      } else if (earlier.prefix.endsWith(reference.prefix) || reference.prefix.endsWith(earlier.prefix)) {
        problems.push(
          describe(
            reference,
            file,
            `prefix '${reference.prefix}' overlaps prefix '${earlier.prefix}' of ${earlier.targetId}`,
          ),
        );
      }
    }
  }
  return problems;
}

/** Groups the declared references by normalized file, in declaration order. */
function groupByFile(releases: readonly VersionReferenceRelease[]): Map<string, FileReference[]> {
  const referencesByFile = new Map<string, FileReference[]>();
  for (const { targetId, newVersion, versionReferences } of releases) {
    for (const { file, prefix } of versionReferences) {
      const normalizedFile = normalizeWorkspacePath(file);
      const references = referencesByFile.get(normalizedFile) ?? [];
      references.push({ targetId, newVersion, prefix });
      referencesByFile.set(normalizedFile, references);
    }
  }
  return referencesByFile;
}

/** Reads a declared file as UTF-8, or describes why it cannot be read. */
function readReferenceFile(
  file: string,
): { text: string; problem?: undefined } | { text?: undefined; problem: string } {
  try {
    return { text: readFileSync(file, 'utf8') };
  } catch (error: unknown) {
    if (hasErrnoCode(error, 'ENOENT')) {
      return { problem: 'does not exist' };
    }
    return { problem: `cannot be read: ${describeError(error)}` };
  }
}

// endregion | Helpers
