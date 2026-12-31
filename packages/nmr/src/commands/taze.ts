import path from 'node:path';
import process from 'node:process';
import type { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { type OutputStyle, reportError } from '@williamthorsen/nmr-core';
import { describeError } from '@williamthorsen/toolbelt.errors';

import { NMR_TAZE_BIN } from '../bins.ts';
import { loadFastNpmMetaApiEndpoint, loadPackageMaturityPeriod } from './loadPackageMaturityPeriod.ts';
import { checkNodePin as checkNodePinDefault, type CheckNodePinOptions, type NodePinFailure } from './node-pin.ts';
import { planTazePasses, type TazePass } from './planTazePasses.ts';
import { probeRegistry, type RegistryProbe, resolveLookupEndpoint, resolveRegistry } from './registry-preflight.ts';
import { resolveInheritedExitCode, type SpawnInherited, spawnInherited } from './spawn-inherited.ts';
import { isSilent, readFlag } from './taze-args.ts';
import { runTazeTrustStep, type RunTazeTrustStepOptions } from './taze-trust.ts';

/**
 * taze's declared CLI export, which is the module imported by taze's own `bin/taze.mjs`. Resolving it
 * lazily (rather than importing `taze` at module scope) keeps a missing taze from appearing as an
 * `ERR_MODULE_NOT_FOUND` in the bin shim, whose handler would misreport it as unbuilt nmr output.
 */
const TAZE_CLI_SPECIFIER = 'taze/cli';

/** The flag from which taze's CLI reads the request timeout, as nmr spells it when forwarding one. */
const REQUEST_TIMEOUT_FLAG = '--request-timeout';

/** Every spelling that taze's CLI accepts for that flag, each also valid in its `--flag=value` form. */
const REQUEST_TIMEOUT_FLAGS = [REQUEST_TIMEOUT_FLAG, '--requestTimeout'];

/**
 * The request timeout that nmr gives taze, in milliseconds.
 *
 * taze's own 5 s ceiling is too short for a registry that proxies npm: It fetches a full packument whenever the
 * resolved registry is not `registry.npmjs.org`, and a large one takes longer than that. The budget covers the
 * whole retry chain, not one attempt, because taze races the chain as a unit against this deadline.
 */
const REQUEST_TIMEOUT_MS = 30_000;

/** Flags with which taze prints its help or version and requests nothing. */
const NO_REQUEST_FLAGS = ['--help', '-h', '--version', '-v'];

/** Flags that skip the Node pin check: taze's opt-out from its own Node version-file checks, and `NO_REQUEST_FLAGS`. */
const NODE_PIN_SKIP_FLAGS = ['--no-node-version', ...NO_REQUEST_FLAGS];

/** The host that a run's lookups query, and whether it answered. */
export type RegistryCheck = RegistryProbe & { url: string };

export interface RunTazeOptions {
  /** Checks the Node pin files that apply to a directory, returning its lookup failures. Injected by tests. */
  checkNodePin?: (dir: string, options: CheckNodePinOptions) => Promise<NodePinFailure[]>;
  /** Reports whether the host that taze queries for package versions answers. Injected by tests. */
  checkRegistry?: (dir: string, args: readonly string[]) => Promise<RegistryCheck>;
  /** Returns the `packageMaturityPeriod` that the taze config governing a directory declares. Injected by tests. */
  loadConfig?: (cwd: string) => Promise<unknown>;
  /** Resolves the absolute path of taze's CLI entry. Injected by tests. */
  resolveCliPath?: () => string;
  /** Runs the trust-policy check that follows the passes, returning whether it could not run. Injected by tests. */
  runTrustStep?: (options: RunTazeTrustStepOptions) => Promise<boolean>;
  /** Resolves the `file:` URL of the module that taze's process imports before its CLI. Injected by tests. */
  resolvePreloadUrl?: () => string;
  /**
   * Runs the CLI on the caller's stdio, so that taze's progress rendering, cursor restore, and `--interactive` mode
   * see the caller's TTY. Injected by tests.
   */
  spawn?: SpawnInherited;
  /** Stream that error output and pass headings are written to. Defaults to `process.stderr`. */
  stderr?: Writable;
  /** Style of `stderr`, in which the Node pin check reports. Defaults to `'plain'`. */
  stderrStyle?: OutputStyle;
}

/**
 * Runs taze from nmr's own dependency tree, forwarding `args`, and returns its exit code.
 *
 * When the repo's taze config declares `packageMaturityPeriod`, runs taze once per entry and once for every other
 * dependency, each with `args` and the filters and period that `planTazePasses` adds, and returns the first non-zero
 * exit code among them. Every pass runs; a heading on `stderr` names each pass unless `args` silence taze.
 *
 * Consumers depend on nmr, not on taze, so taze is transitive and its bin is absent from the consumer's
 * root `node_modules/.bin`. This launcher runs taze without that bin: pnpm links nmr's own bins into the
 * consumer root, and nmr resolves taze from the tree that it does control.
 *
 * Before the passes, checks the `nodejs` pin in the `.tool-versions` of the directory from which taze resolves its
 * config, or in the pin files that the root config declares when that directory is the monorepo root, reporting a
 * newer release in the pin's major line and rewriting the pin under `--write`. A failed lookup of Node's releases
 * or node-build's definitions fails the command once every pass has run; any other failure of the check only warns.
 *
 * Before the passes, also sends one request to the host that taze queries for package versions on the default
 * registry of the npm config, and fails without running any pass when the host does not answer, because every lookup
 * of every pass would fail. taze itself exits 0
 * when a lookup fails, so a failed lookup of a single package, or of a scoped registry, does not fail the command.
 *
 * After the passes, checks the tree against pnpm's `trustPolicy: no-downgrade` through `runTazeTrustStep`, which
 * reports the versions that the policy would refuse and fails the command, once every pass has run, only when the
 * check could not run.
 *
 * Every pass loads `taze-fetch-preload` before taze's CLI, which revalidates the packuments of a registry other than
 * `registry.npmjs.org` from a persistent cache rather than downloading each one again.
 *
 * Every pass also receives a request timeout, unless `args` sets one. Neither other site can declare it: Because
 * an invocation's trailing arguments are appended to the resolved command string, the same flag in the `upgrade`
 * script would be doubled by `nmr upgrade --request-timeout ...`, and taze's parser collects the pair into an
 * array that it reads as a near-zero deadline; a `taze.config.ts` setting goes into the object that taze's own CLI
 * defaults overwrite. Because every argument of the invocation reaches taze, invocation policy (`--recursive`)
 * stays in the script registry, visible in `nmr` help output and overridable per repo, and upgrade policy stays in
 * `taze.ts`.
 */
export async function runTaze(args: string[], options: RunTazeOptions = {}): Promise<number> {
  const stderr = options.stderr ?? process.stderr;
  const resolveCliPath = options.resolveCliPath ?? resolveTazeCliPath;
  const spawn = options.spawn ?? spawnInherited;
  const loadConfig = options.loadConfig ?? loadPackageMaturityPeriod;
  const preloadArgs = ['--import', (options.resolvePreloadUrl ?? resolvePreloadUrl)()];

  let cliPath: string;
  try {
    cliPath = resolveCliPath();
  } catch (error: unknown) {
    const detail = describeError(error);
    reportError(
      NMR_TAZE_BIN,
      `Could not resolve '${TAZE_CLI_SPECIFIER}' from nmr's dependencies. Reinstall the workspace to restore it. (${detail})`,
      stderr,
    );
    return 1;
  }

  let passes: TazePass[];
  try {
    passes = planTazePasses(args, await loadConfig(resolveConfigDir(args)));
  } catch (error: unknown) {
    reportError(NMR_TAZE_BIN, `Could not read the taze config: ${describeError(error)}`, stderr);
    return 1;
  }

  const pinFailures = await runNodePinCheck(args, options, stderr);
  if (!(await confirmRegistry(args, options.checkRegistry ?? checkConfiguredRegistry, stderr))) return 1;

  const showHeadings = !isSilent(args);
  let exitCode = 0;
  for (const pass of passes) {
    if (pass.heading !== undefined && showHeadings) stderr.write(`${pass.heading}\n`);
    const outcome = spawn(process.execPath, [
      ...preloadArgs,
      cliPath,
      ...composeRequestTimeoutArgs(pass.args),
      ...pass.args,
    ]);

    // Report a spawn failure rather than collapse it into a bare 1, because it does not yield any exit
    // status to propagate.
    if (outcome.error) {
      reportError(NMR_TAZE_BIN, `Failed to run taze: ${outcome.error.message}`, stderr);
      return 1;
    }

    const status = resolveInheritedExitCode(outcome);
    if (exitCode === 0) exitCode = status;
  }

  const isTrustFailed = await runTrustCheck(args, options, {
    launchArgs: (pass) => [...preloadArgs, cliPath, ...composeRequestTimeoutArgs(pass.args)],
    passes,
    stderr,
  });

  if (pinFailures.length > 0) {
    reportPinFailures(pinFailures, stderr);
    if (exitCode === 0) exitCode = 1;
  }
  if (isTrustFailed && exitCode === 0) exitCode = 1;

  return exitCode;
}

/**
 * Resolves the `file:` URL of `taze-fetch-preload`, beside this module's directory, with this module's own extension:
 * `.js` in the build and `.ts` when run from source.
 */
export function resolvePreloadUrl(): string {
  const extension = path.extname(fileURLToPath(import.meta.url));
  return new URL(`../taze-fetch-preload${extension}`, import.meta.url).href;
}

/** Resolves the absolute path of taze's CLI entry from nmr's own dependency tree. */
export function resolveTazeCliPath(): string {
  return fileURLToPath(import.meta.resolve(TAZE_CLI_SPECIFIER));
}

// region | Helpers

/** Probes the host that taze queries for package versions when run in `dir` with `args`. */
async function checkConfiguredRegistry(dir: string, args: readonly string[]): Promise<RegistryCheck> {
  const url = resolveLookupEndpoint({
    args,
    configuredEndpoint: await loadFastNpmMetaApiEndpoint(dir),
    doNotTrack: Boolean(process.env['DO_NOT_TRACK']),
    registry: resolveRegistry(dir),
  });
  return { url, ...(await probeRegistry(url)) };
}

/** Returns the request-timeout argument to prepend, or nothing when the invocation sets one of its own. */
function composeRequestTimeoutArgs(args: readonly string[]): string[] {
  return readFlag(args, REQUEST_TIMEOUT_FLAGS) === undefined ? [REQUEST_TIMEOUT_FLAG, String(REQUEST_TIMEOUT_MS)] : [];
}

/**
 * Checks the registry unless `args` request nothing from it, reporting one that does not answer. Returns whether the
 * passes may run.
 */
async function confirmRegistry(
  args: readonly string[],
  checkRegistry: (dir: string, args: readonly string[]) => Promise<RegistryCheck>,
  stderr: Writable,
): Promise<boolean> {
  if (readFlag(args, NO_REQUEST_FLAGS) !== undefined) return true;

  const registry = await checkRegistry(resolveConfigDir(args), args);
  if (registry.reachable) return true;

  reportError(
    NMR_TAZE_BIN,
    `Could not reach ${registry.url} for package versions (${registry.detail}), so no dependency was checked.`,
    stderr,
  );
  return false;
}

/** Reports the failed Node release lookups, naming each distinct failure once. */
function reportPinFailures(failures: readonly NodePinFailure[], stderr: Writable): void {
  const details = [...new Set(failures.map((failure) => failure.detail))];
  reportError(NMR_TAZE_BIN, `Could not look up Node.js releases: ${details.join('; ')}`, stderr);
}

/** Returns the directory from which taze resolves its config: the invocation's `--cwd`, else the current one. */
function resolveConfigDir(args: readonly string[]): string {
  return path.resolve(readFlag(args, ['--cwd', '-C'])?.value ?? '.');
}

/**
 * Runs the Node pin check unless `args` skip it, returning its lookup failures. Reports a check that throws, which
 * does not fail the command.
 */
async function runNodePinCheck(
  args: readonly string[],
  options: RunTazeOptions,
  stderr: Writable,
): Promise<NodePinFailure[]> {
  if (readFlag(args, NODE_PIN_SKIP_FLAGS) !== undefined) return [];

  try {
    return await (options.checkNodePin ?? checkNodePinDefault)(resolveConfigDir(args), {
      isSilent: isSilent(args),
      shouldWrite: readFlag(args, ['--write', '-w']) !== undefined,
      stderr,
      style: options.stderrStyle ?? 'plain',
    });
  } catch (error: unknown) {
    reportError(NMR_TAZE_BIN, `Could not check the nodejs pin: ${describeError(error)}`, stderr);
    return [];
  }
}

/** Runs the trust-policy check unless `args` request nothing from the registry. Returns whether it could not run. */
async function runTrustCheck(
  args: readonly string[],
  options: RunTazeOptions,
  context: Pick<RunTazeTrustStepOptions, 'launchArgs' | 'passes' | 'stderr'>,
): Promise<boolean> {
  if (readFlag(args, NO_REQUEST_FLAGS) !== undefined) return false;
  return (options.runTrustStep ?? runTazeTrustStep)({
    ...context,
    args,
    configDir: resolveConfigDir(args),
    style: options.stderrStyle ?? 'plain',
  });
}

// endregion | Helpers
