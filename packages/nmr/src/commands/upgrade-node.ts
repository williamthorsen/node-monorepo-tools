import process from 'node:process';
import type { Writable } from 'node:stream';

import { formatGlyphLine, type OutputStyle } from '@williamthorsen/nmr-core';
import { defineCommand, runCli } from '@williamthorsen/nmr-core/cli';

import { NMR_UPGRADE_NODE_BIN } from '../bins.ts';
import { NMR_GLYPHS } from '../glyphs.ts';
import { resolveBinStyles } from '../resolveBinStyles.ts';
import { loadNodeVersionPinConfig, type NodeVersionPinSettings } from './loadNodeVersionPinConfig.ts';
import {
  createNodePinSources,
  evaluateNodePinFiles,
  type NodePinResult,
  type NodePinSources,
  type NodePinTarget,
  renderNodePinText,
} from './node-pin.ts';
import { resolveNodePinFiles } from './resolveNodePinFiles.ts';

const DEFAULT_FILE = '.tool-versions';

/** Exit status for a pin with an available update, which a run without `--write` leaves in place. */
export const UPDATE_AVAILABLE_EXIT_CODE = 1;

/** Exit status for a check that could not run or complete. Exceeds the update code, so that the worst file wins. */
export const CHECK_FAILED_EXIT_CODE = 3;

export interface RunUpgradeNodeOptions {
  /**
   * Releases that the check never proposes, each mapped to the reason for holding it. Defaults to the holds that the
   * root config of the monorepo containing `cwd` declares, which apply to every file checked.
   */
  holds?: Readonly<Record<string, string>>;
  /** The current time, against which the soak is measured. Injected by tests. */
  now?: Date;
  /** The release index and node-build definitions. Injected by tests; defaults to fetching both. */
  sources?: Partial<NodePinSources>;
  stderr?: Writable;
  /** Style of `stderr`. Defaults to the style resolved for the process's own stream. */
  stderrStyle?: OutputStyle;
  stdout?: Writable;
}

/**
 * Runs `nmr-upgrade-node` against `argv` from `cwd` and returns its exit code: 0 when every pin is current, updated,
 * or skipped, 1 when an update is available, 2 on a usage error, and 3 when a check could not run or complete.
 */
export async function runUpgradeNode(
  argv: string[],
  cwd: string,
  options: RunUpgradeNodeOptions = {},
): Promise<number> {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;

  const command = defineCommand({
    summary: "Check the nodejs pin of each .tool-versions file against the newest release in the pin's major line",
    description:
      'Proposes the newest release in the major line of each nodejs pin that is at least 24 hours old, that the ' +
      "repo's nodeVersionPin.holds does not hold, and that node-build defines, and rewrites the pin under --write. " +
      'A newer major line is never proposed.',
    flags: {
      file: {
        type: 'string',
        multiple: true,
        valueHint: 'path',
        description:
          'A .tool-versions file to check, in place of the files that nodeVersionPin.files declares ' +
          `(default: those files, else ${DEFAULT_FILE})`,
      },
      json: { type: 'boolean', description: 'Print the result as JSON on stdout' },
      write: { type: 'boolean', description: 'Rewrite each pin that has an available update' },
    },
    examples: [
      { command: '{invocation}', description: 'Report whether each declared pin, or ./.tool-versions, is current' },
      { command: '{invocation} --write', description: 'Rewrite the pin to the proposed release' },
      {
        command: '{invocation} --json --file .tool-versions --file machines/ci.tool-versions',
        description: 'Check two files and print the result for a script',
      },
    ],
    epilog:
      'Exit status: 0 every pin is current, updated, or skipped; 1 an update is available; 2 usage error; ' +
      '3 a check could not run or complete.',
    run: async ({ flags }) => {
      const style = options.stderrStyle ?? resolveBinStyles().stderr;
      const settings = await loadNodeVersionPinConfig(cwd);
      const results = await evaluateNodePinFiles(selectTargets(flags.file, cwd, settings), {
        holds: options.holds ?? settings.holds,
        ...(options.now && { now: options.now }),
        shouldWrite: flags.write,
        sources: createNodePinSources(options.sources),
      });

      if (flags.json) {
        stdout.write(`${JSON.stringify({ files: results }, undefined, 2)}\n`);
      } else {
        const lines = results.flatMap((result) => renderNodePinText(result, { shouldReportCurrent: true }));
        for (const line of lines) {
          stderr.write(`${formatGlyphLine(NMR_GLYPHS, style, 'pin', line)}\n`);
        }
      }

      return Math.max(0, ...results.map((result) => resolveExitCode(result)));
    },
  });

  return runCli(argv, command, { name: NMR_UPGRADE_NODE_BIN, stdout, stderr, baseDir: cwd });
}

// region | Helpers

/** Returns the exit code that one file's result calls for. */
function resolveExitCode(result: NodePinResult): number {
  if (result.status === 'failed') return CHECK_FAILED_EXIT_CODE;
  if (result.status === 'update-available') return UPDATE_AVAILABLE_EXIT_CODE;
  return 0;
}

/**
 * Returns the files to check: the `--file` paths against `cwd` when given, else the files that the root config
 * declares, against the monorepo root, else `.tool-versions` against `cwd`.
 */
function selectTargets(filePaths: readonly string[], cwd: string, settings: NodeVersionPinSettings): NodePinTarget[] {
  if (filePaths.length > 0) return filePaths.map((filePath) => ({ cwd, path: filePath }));
  const { files, monorepoRoot } = settings;
  if (files === undefined || monorepoRoot === undefined) return [{ cwd, path: DEFAULT_FILE }];
  return resolveNodePinFiles(files, monorepoRoot).map((file) => ({ cwd: monorepoRoot, path: file.path }));
}

// endregion | Helpers
