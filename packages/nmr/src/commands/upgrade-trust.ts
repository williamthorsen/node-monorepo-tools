import process from 'node:process';
import type { Writable } from 'node:stream';

import { formatGlyphLine, type OutputStyle } from '@williamthorsen/nmr-core';
import { defineCommand, runCli } from '@williamthorsen/nmr-core/cli';

import { NMR_UPGRADE_TRUST_BIN } from '../bins.ts';
import { NMR_GLYPHS } from '../glyphs.ts';
import { resolveBinStyles } from '../resolveBinStyles.ts';
import { findMonorepoRoot } from '../workspace.ts';
import { checkTrust, type CheckTrustOptions, renderTrustReport, type TrustCheckResult } from './trust-check.ts';

/** Exit status for a version that the trust policy would refuse and that the run left unrecorded. */
export const VIOLATION_EXIT_CODE = 1;

/** Exit status for a check that could not run or complete. */
export const CHECK_FAILED_EXIT_CODE = 3;

export interface RunUpgradeTrustOptions extends Omit<CheckTrustOptions, 'shouldWrite' | 'prepare'> {
  stderr?: Writable;
  /** Style of `stderr`. Defaults to the style resolved for the process's own stream. */
  stderrStyle?: OutputStyle;
  stdout?: Writable;
}

/**
 * Runs `nmr-upgrade-trust` against `argv` from `cwd` and returns its exit code: 0 when no version in the tree would
 * be refused, or every one was recorded under `--write`, 1 when one remains, 2 on a usage error, and 3 when the check
 * could not run or complete.
 */
export async function runUpgradeTrust(
  argv: string[],
  cwd: string,
  options: RunUpgradeTrustOptions = {},
): Promise<number> {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;

  const command = defineCommand({
    summary: 'List every version in the resolved tree that pnpm’s trustPolicy: no-downgrade would refuse',
    description:
      'Resolves a scratch copy of the workspace with the trust policy off and has pnpm verify it with the policy on, ' +
      'then reports each refused version with its evidence and class. A version is lesser when only its provenance ' +
      'dropped, a trusted publisher published it, and its repository and maintainers stayed the same, without ' +
      'install scripts, ' +
      'and risky otherwise. --write records each lesser version in trustPolicyExclude as an exact version with a ' +
      'reason comment; a risky version is never recorded.',
    flags: {
      json: { type: 'boolean', description: 'Print the result as JSON on stdout' },
      write: { type: 'boolean', description: 'Record each lesser version in trustPolicyExclude' },
    },
    examples: [
      { command: '{invocation}', description: 'Report every version that a fresh install would refuse' },
      { command: '{invocation} --write', description: 'Record the lesser ones in pnpm-workspace.yaml' },
    ],
    epilog:
      'Exit status: 0 nothing would be refused, or every refused version was recorded; 1 a refused version remains; ' +
      '2 usage error; 3 the check could not run or complete.',
    run: async ({ flags }) => {
      const result = await checkTrust(findMonorepoRoot(cwd), { ...options, shouldWrite: flags.write });

      if (flags.json) {
        stdout.write(`${JSON.stringify(result, undefined, 2)}\n`);
      } else {
        const style = options.stderrStyle ?? resolveBinStyles().stderr;
        const lines = renderTrustReport(result, { shouldWrite: flags.write });
        for (const line of lines) {
          stderr.write(`${formatGlyphLine(NMR_GLYPHS, style, 'trust', line)}\n`);
        }
      }
      return resolveExitCode(result);
    },
  });

  return runCli(argv, command, { name: NMR_UPGRADE_TRUST_BIN, stdout, stderr, baseDir: cwd });
}

/** Returns the exit code that a check's result calls for. */
export function resolveExitCode(result: TrustCheckResult): number {
  if (result.status === 'failed') return CHECK_FAILED_EXIT_CODE;
  if (result.status === 'checked' && result.violations.some((violation) => !violation.isRecorded)) {
    return VIOLATION_EXIT_CODE;
  }
  return 0;
}
