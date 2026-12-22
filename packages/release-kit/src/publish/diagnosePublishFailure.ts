import { describeError } from '@williamthorsen/toolbelt.errors';

import type { NpmPackageLookup } from '../clients/npm/npm-registry.ts';
import { RegistryWaitTimeoutError } from './waitForRegistryVersions.ts';

/** The most characters that the report's `errorLine`, each remedy `text`, and each remedy `command` keep. */
export const MAX_REPORT_LINE_LENGTH = 500;

/** The most characters that the report's `summary` keeps. */
export const MAX_REPORT_SUMMARY_LENGTH = 200;

/** The most remedy steps that the report keeps. */
export const MAX_REPORT_REMEDY_STEPS = 10;

/** What `diagnosePublishFailure` knows about a failed `release-kit publish`. */
export interface PublishFailureContext {
  error: unknown;
  /** The package manager's captured output, when the failure came from a captured publish. */
  output?: string;
  packageName?: string;
  /** The package's registry status, when it was looked up. */
  registryStatus?: NpmPackageLookup['status'];
  /** The calling repository, as `owner/repo`. */
  repository?: string;
  tag?: string;
  /** The basename of the calling workflow's file. */
  workflowFile?: string;
  workspacePath?: string;
}

export type PublishFailureCause = 'oidc-trust' | 'package-not-on-registry' | 'registry-wait-timeout' | 'unknown';

/**
 * The diagnosis that `release-kit publish` writes to `RELEASE_KIT_PUBLISH_REPORT`, which the publish workflow reads.
 */
export interface PublishFailureReport {
  reportVersion: 1;
  cause: PublishFailureCause;
  /** One line that states the failure, used in the issue's title. */
  summary: string;
  tag?: string;
  /** The package's name, without its version. */
  packageName?: string;
  /** The output line that states the failure, unwrapped. */
  errorLine: string;
  /** The ordered steps that fix the cause; each `command` renders as a shell block. */
  remedy: RemedyStep[];
}

export interface RemedyStep {
  text: string;
  command?: string;
}

/** Classifies a failed publish and composes the report that states its cause and remedy. */
export function diagnosePublishFailure(context: PublishFailureContext): PublishFailureReport {
  const { error, output, packageName, registryStatus, tag } = context;
  const identity = {
    ...(tag !== undefined && { tag }),
    ...(packageName !== undefined && { packageName }),
  };

  if (error instanceof RegistryWaitTimeoutError) {
    return buildReport({
      ...identity,
      cause: 'registry-wait-timeout',
      summary: 'npm did not list the published versions in time',
      errorLine: error.pendingSpecs[0] ?? firstLine(describeError(error)),
      remedy: [
        {
          text: 'Check that each version is on npm, then re-run:',
          command: error.pendingSpecs.map((spec) => `npm view ${spec} version`).join('\n'),
        },
      ],
    });
  }

  const rejection = output === undefined ? undefined : findPublish404(output);
  if (rejection !== undefined) {
    const name = packageName ?? '{package}';
    const trustStep: RemedyStep = {
      text: "Point it at this repository's publish workflow:",
      command: `npm trust github ${name} --file ${context.workflowFile ?? '{workflow file}'} --repository ${context.repository ?? '{owner/repo}'} --allow-publish`,
    };

    if (registryStatus === 'unpublished') {
      return buildReport({
        ...identity,
        cause: 'package-not-on-registry',
        summary: `${name} is not on npm, so it cannot be published through trusted publishing`,
        errorLine: rejection,
        remedy: [
          {
            text: `Publish the first version from a machine logged in to npm, in ${describeDirectory(context.workspacePath)}:`,
            command: 'npm publish',
          },
          { ...trustStep, text: 'Then point its trusted publisher at this repository:' },
        ],
      });
    }

    return buildReport({
      ...identity,
      cause: 'oidc-trust',
      summary: `npm rejected the trusted publish of ${name}`,
      errorLine: rejection,
      remedy: [{ text: "Inspect the package's trusted publisher:", command: `npm trust list ${name}` }, trustStep],
    });
  }

  return buildReport({
    ...identity,
    cause: 'unknown',
    summary: tag === undefined ? 'release-kit publish failed' : `release-kit publish failed for ${tag}`,
    errorLine: (output === undefined ? undefined : findErrorLine(output)) ?? firstLine(describeError(error)),
    remedy: [],
  });
}

/**
 * Returns pnpm's rejection line when the output reports a publish that the registry answered with 404, which is how
 * npm answers an OIDC publish that does not match any trusted publisher.
 */
export function findPublish404(output: string): string | undefined {
  if (!output.includes('ERR_PNPM_FAILED_TO_PUBLISH')) {
    return undefined;
  }

  return unwrapLines(output).find(
    (line) => line.startsWith('Failed to publish package') && line.includes('(status 404'),
  );
}

// region | Helpers

/** Caps the report's fields at their limits. */
function buildReport(fields: Omit<PublishFailureReport, 'reportVersion'>): PublishFailureReport {
  const { cause, packageName, tag } = fields;
  return {
    reportVersion: 1,
    cause,
    summary: truncate(fields.summary, MAX_REPORT_SUMMARY_LENGTH),
    ...(tag !== undefined && { tag }),
    ...(packageName !== undefined && { packageName }),
    errorLine: truncate(fields.errorLine, MAX_REPORT_LINE_LENGTH),
    remedy: fields.remedy.slice(0, MAX_REPORT_REMEDY_STEPS).map(({ text, command }) => ({
      text: truncate(text, MAX_REPORT_LINE_LENGTH),
      ...(command !== undefined && { command: truncate(command, MAX_REPORT_LINE_LENGTH) }),
    })),
  };
}

/** Names a workspace directory for a remedy step, calling the repository root by that name. */
function describeDirectory(workspacePath: string | undefined): string {
  if (workspacePath === undefined) return 'the package directory';
  return workspacePath === '.' ? 'the repository root' : workspacePath;
}

/** Returns the line that best states a failure: pnpm's `×` line when there is one, else the last error line. */
function findErrorLine(output: string): string | undefined {
  const lines = unwrapLines(output);
  return lines.find((line) => line.startsWith('Failed to ')) ?? lines.findLast((line) => /ERR_|Error/.test(line));
}

/** Returns the first non-empty line of a text. */
function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim() !== '') ?? text;
}

/** Truncates a text to `maximum` characters, ending it with an ellipsis when it was cut. */
function truncate(text: string, maximum: number): string {
  return text.length <= maximum ? text : `${text.slice(0, maximum - 1)}…`;
}

/**
 * Splits output into trimmed lines, joining each `│` continuation that pnpm wraps under a `×` line back onto it, and
 * removing the `×` marker and terminal color codes.
 */
function unwrapLines(output: string): string[] {
  // eslint-disable-next-line no-control-regex -- removes the ANSI color codes that a terminal would interpret.
  const lines = output.replaceAll(/\u{1B}\[[0-9;]*m/gu, '').split(/\r?\n/);
  const unwrapped: string[] = [];
  let wrappedLine: string | undefined;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (wrappedLine !== undefined && line.startsWith('│')) {
      wrappedLine += ` ${line.slice(1).trim()}`;
      continue;
    }

    if (wrappedLine !== undefined) {
      unwrapped.push(wrappedLine);
      wrappedLine = undefined;
    }

    if (line.startsWith('×')) {
      wrappedLine = line.slice(1).trim();
    } else {
      unwrapped.push(line);
    }
  }

  if (wrappedLine !== undefined) {
    unwrapped.push(wrappedLine);
  }

  return unwrapped.filter((line) => line !== '');
}

// endregion | Helpers
