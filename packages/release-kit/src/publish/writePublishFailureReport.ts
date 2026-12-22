import { writeFileSync } from 'node:fs';

import { formatStatusLine, type StreamStyles } from '@williamthorsen/nmr-core';
import { describeError } from '@williamthorsen/toolbelt.errors';

import { lookUpNpmPackage, type Npm, realNpm } from '../clients/npm/npm-registry.ts';
import { PublishCommandError } from '../clients/package-manager/package-manager.ts';
import { diagnosePublishFailure, findPublish404, type PublishFailureContext } from './diagnosePublishFailure.ts';
import { type NpmCandidate, readNpmCandidate } from './readNpmCandidate.ts';

/** What `publishCommand` knows when a publish fails, beyond the error itself. */
export interface PublishFailureCircumstances {
  /** The calling repository, from `GITHUB_REPOSITORY`. */
  repository: string | undefined;
  /** The tag whose publish was running when the failure happened. */
  tag: string | undefined;
  /** The calling workflow's reference, from `GITHUB_WORKFLOW_REF`. */
  workflowRef: string | undefined;
  workspacePath: string | undefined;
}

/**
 * Diagnoses a failed publish and writes the report to `reportPath` as JSON, warning on stderr instead of throwing when
 * the report cannot be built or written, so that the publish error stays the one that the caller reports.
 */
export function writePublishFailureReport(
  reportPath: string,
  error: unknown,
  circumstances: PublishFailureCircumstances,
  stderrStyle: StreamStyles['stderr'],
  npm: Npm = realNpm,
): void {
  try {
    const report = diagnosePublishFailure(buildContext(error, circumstances, npm));
    writeFileSync(reportPath, `${JSON.stringify(report, undefined, 2)}\n`, 'utf8');
  } catch (reportError: unknown) {
    const message = `Cannot write the publish failure report to ${reportPath}: ${describeError(reportError)}`;
    console.warn(formatStatusLine(stderrStyle, 'warning', message));
  }
}

// region | Helpers

/** Gathers the diagnosis's inputs, looking up the package on the registry only when npm rejected its publish. */
function buildContext(error: unknown, circumstances: PublishFailureCircumstances, npm: Npm): PublishFailureContext {
  const { repository, tag, workflowRef, workspacePath } = circumstances;
  const output = error instanceof PublishCommandError ? error.output : undefined;
  const candidate = workspacePath === undefined ? undefined : readCandidate(workspacePath);
  const workflowFile = workflowRef === undefined ? undefined : parseWorkflowFile(workflowRef);
  const shouldLookUp = candidate !== undefined && output !== undefined && findPublish404(output) !== undefined;

  return {
    error,
    ...(output !== undefined && { output }),
    ...(candidate !== undefined && { packageName: candidate.name }),
    ...(shouldLookUp && { registryStatus: lookUpNpmPackage(candidate.name, candidate.registry, npm).status }),
    ...(repository !== undefined && repository !== '' && { repository }),
    ...(tag !== undefined && { tag }),
    ...(workflowFile !== undefined && { workflowFile }),
    ...(workspacePath !== undefined && { workspacePath }),
  };
}

/** Returns the basename of the workflow file in a `owner/repo/.github/workflows/{file}@{ref}` reference. */
function parseWorkflowFile(workflowRef: string): string | undefined {
  return /\/\.github\/workflows\/([^/@]+)@/.exec(workflowRef)?.[1];
}

/** Reads the workspace's npm candidate, or none when its manifest cannot be read. */
function readCandidate(workspacePath: string): NpmCandidate | undefined {
  try {
    return readNpmCandidate(workspacePath);
  } catch {
    return undefined;
  }
}

// endregion | Helpers
