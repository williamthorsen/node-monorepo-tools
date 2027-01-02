import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import type { Writable } from 'node:stream';

import { formatGlyphLine, isRecord, type OutputStyle } from '@williamthorsen/nmr-core';

import { NMR_GLYPHS } from '../glyphs.ts';
import { findMonorepoRoot } from '../workspace.ts';
import type { TazePass } from './planTazePasses.ts';
import { readFlag } from './taze-args.ts';
import {
  checkTrust as checkTrustDefault,
  type CheckTrustOptions,
  renderTrustReport,
  type TrustCheckResult,
} from './trust-check.ts';

/** How long one taze pass in the scratch copy may take before it is stopped. */
const SCRATCH_PASS_TIMEOUT_MS = 5 * 60 * 1000;

/** taze's flags that write the real manifests, after which the trust step checks them rather than a scratch copy. */
const MANIFEST_WRITING_FLAGS = ['--write', '-w', '--install', '-i', '--update', '-u', '--interactive', '-I'];

/** taze's flags, each with a value, that a scratch pass replaces or must not inherit. */
const REPLACED_VALUE_FLAGS = new Set(['--cwd', '-C']);

/** taze's boolean flags that a scratch pass must not inherit, because they prompt, print, or install. */
const DROPPED_BOOLEAN_FLAGS = new Set([
  '--interactive',
  '-I',
  '--install',
  '-i',
  '--update',
  '-u',
  '--json',
  '--fail-on-outdated',
]);

/** The flags that every scratch pass adds: write the copy's manifests quietly, and leave version files alone. */
const SCRATCH_PASS_FLAGS = ['--write', '--silent', '--no-node-version', '--no-github-actions'];

export interface RunTazeTrustStepOptions {
  args: readonly string[];
  /** Runs the trust check. Injected by tests. */
  checkTrust?: (root: string, options: CheckTrustOptions) => Promise<TrustCheckResult>;
  /** The directory from which taze resolves its config, which the scratch copy mirrors. */
  configDir: string;
  /** The arguments that precede a pass's own: the preload, taze's CLI path, and the request timeout. */
  launchArgs: (pass: TazePass) => string[];
  passes: readonly TazePass[];
  stderr: Writable;
  style: OutputStyle;
}

/**
 * Runs the trust check that follows `nmr upgrade`'s passes and reports it on `stderr`. Returns whether the check could
 * not run, which fails the upgrade.
 *
 * When `args` write the real manifests, checks them as written, and records lesser-class versions under `--write`.
 * Otherwise repeats each pass in a scratch copy of the workspace with `--write`, so that the check covers the
 * versions that the upgrade proposes, including transitive exact pins that a proposal brings in.
 */
export async function runTazeTrustStep(options: RunTazeTrustStepOptions): Promise<boolean> {
  const { args, configDir, stderr, style } = options;
  let root: string;
  try {
    root = findMonorepoRoot(configDir);
  } catch {
    return false;
  }

  const writesManifests = readFlag(args, MANIFEST_WRITING_FLAGS) !== undefined;
  const result = await (options.checkTrust ?? checkTrustDefault)(root, {
    shouldWrite: readFlag(args, ['--write', '-w']) !== undefined,
    ...(!writesManifests && {
      prepare: (scratchRoot: string) => applyPassesInScratch(root, scratchRoot, options),
    }),
  });

  const isFailed = result.status === 'failed';
  if (result.status === 'off' || (!isFailed && readFlag(args, ['--silent', '-s']) !== undefined)) return isFailed;

  const heading = writesManifests
    ? 'Trust policy check of the upgraded tree:'
    : 'Trust policy check of the tree with the proposed upgrades applied:';
  const lines = [
    heading,
    ...renderTrustReport(result, { shouldWrite: readFlag(args, ['--write', '-w']) !== undefined }),
  ];
  for (const line of lines) stderr.write(`${formatGlyphLine(NMR_GLYPHS, style, 'trust', line)}\n`);
  return isFailed;
}

// region | Helpers

/**
 * Applies the upgrade's passes to the scratch copy at `scratchRoot`: mirrors the taze config, links the real root's
 * `node_modules` so that the copied resolution inputs can import their dependencies, and runs each pass with `--write`
 * from the copy's counterpart of `configDir`. Throws when a pass fails.
 */
async function applyPassesInScratch(
  root: string,
  scratchRoot: string,
  options: RunTazeTrustStepOptions,
): Promise<void> {
  const scratchConfigDir = path.join(scratchRoot, path.relative(root, options.configDir));
  const configDirs = new Set([root, options.configDir]);
  for (const dir of configDirs) {
    const scratchDir = path.join(scratchRoot, path.relative(root, dir));
    await fs.mkdir(scratchDir, { recursive: true });
    const entries = await fs.readdir(dir);
    for (const entry of entries) {
      const source = path.join(dir, entry);
      const target = path.join(scratchDir, entry);
      if (/^taze\.config\.[cm]?[jt]s$/.test(entry)) {
        await fs.writeFile(target, composeConfigStub(source));
      } else if (/^\.tazerc(?:\.json)?$/.test(entry)) {
        await fs.copyFile(source, target);
      }
    }
  }
  await linkIfPresent(path.join(root, 'node_modules'), path.join(scratchRoot, 'node_modules'));

  for (const pass of options.passes) {
    const passArgs = [...stripScratchFlags(pass.args), '--cwd', scratchConfigDir, ...SCRATCH_PASS_FLAGS];
    await runScratchPass([...options.launchArgs(pass), ...passArgs]);
  }
}

/**
 * Returns a config module that re-exports the taze config at `configPath`, so that jiti loads the real file and
 * resolves its relative imports against the real tree. A CommonJS extension takes a `require`, which Node loads
 * without first failing to load it as an ES module.
 */
function composeConfigStub(configPath: string): string {
  const specifier = JSON.stringify(configPath);
  return /\.c[jt]s$/.test(configPath)
    ? `module.exports = require(${specifier});\n`
    : `export { default } from ${specifier};\n`;
}

/** Links `target` at `link` when `target` exists. */
async function linkIfPresent(target: string, link: string): Promise<void> {
  try {
    await fs.stat(target);
  } catch (error: unknown) {
    if (isRecord(error) && error['code'] === 'ENOENT') return;
    throw error;
  }
  await fs.symlink(target, link, 'dir');
}

/** Runs one taze pass on the current Node executable, throwing with its stderr when it fails. */
function runScratchPass(args: readonly string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    void execFile(
      process.execPath,
      args,
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: SCRATCH_PASS_TIMEOUT_MS },
      (error, _stdout, stderr) => {
        if (error === null) {
          resolve();
          return;
        }
        const detail = stderr.trim() || error.message;
        reject(new Error(`taze could not apply the proposed upgrades to the scratch copy: ${detail}`));
      },
    );
  });
}

/** Returns `args` without the flags that a scratch pass replaces or must not inherit. */
function stripScratchFlags(args: readonly string[]): string[] {
  const kept: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? '';
    const flag = arg.split('=', 1)[0] ?? '';
    if (REPLACED_VALUE_FLAGS.has(flag)) {
      if (!arg.includes('=')) index += 1;
      continue;
    }
    if (DROPPED_BOOLEAN_FLAGS.has(flag)) continue;
    kept.push(arg);
  }
  return kept;
}

// endregion | Helpers
