import os from 'node:os';
import { Writable } from 'node:stream';

import { reportError, startTimer } from '@williamthorsen/nmr-core';

import { NMR_BIN } from '../bins.ts';
import { NO_CACHE_ENV_VAR, resolveRunId, writeDebugNote } from '../check-cache/check-cache.ts';
import { buildChildEnv, buildRemoteEnv } from '../child-env.ts';
import { isEnvSwitchOn } from '../env-switch.ts';
import { type BoundedBuffer, createBoundedBuffer } from '../helpers/createBoundedBuffer.ts';
import {
  type ExecutionTarget,
  type Invocation,
  type PhaseResult,
  type RunCliResult,
  type RunPlan,
  USAGE_EXIT_CODE,
} from '../invocation.ts';
import { isDelegationFlag } from '../invocation-args.ts';
import type { ParsedArgs } from '../nmr-flags.ts';
import { reportVerdict } from '../presentation.ts';
import type { RetainedOutput } from '../runner.ts';
import type { VerdictOutcome } from '../verdict.ts';
import { createSnapshot } from './createSnapshot.ts';
import { chooseHost, type HostChoice, probeHost, type ProbeResult } from './remote-probe.ts';
import {
  DELEGATE_ENV_VAR,
  DELEGATE_FLAG,
  DELEGATE_TO_FLAG,
  DELEGATION_FAILURE_EXIT_CODE,
  deriveCheckoutPath,
  formatMisplacedDelegationWarning,
  type HostList,
  readLastLine,
  runRemotely,
} from './remote-run.ts';
import { resolveDelegationTarget } from './resolveDelegationTarget.ts';
import { DEFAULT_REMOVE_CHECKOUTS_AFTER_DAYS, formatDisplayPath, loadUserConfig } from './user-config.ts';

/** How a run on the host ended, or that the invocation runs here after all. */
export type HostRunResult =
  | { kind: 'here' }
  | { kind: 'refused'; exitCode: number }
  | {
      kind: 'ran';
      durationMs: number;
      exitCode: number;
      host: string;
      outcome: VerdictOutcome;
      /** The host's pass-manifest entries, unvalidated, empty when the run did not complete or its host sent none. */
      passes: unknown[];
      retainedOutput: RetainedOutput;
      /** The tree that was pushed, absent when the working tree could not be snapshotted. */
      treeId: string | undefined;
    };

/**
 * Decides where the invocation runs, warning about a delegation flag that the command will receive as an argument.
 * Settles an invocation whose delegation is refused.
 */
export async function resolveExecutionTarget(invocation: Invocation): Promise<PhaseResult<ExecutionTarget>> {
  const { command, context, env, parsedArgs, stderr, styles } = invocation;

  // A delegation flag past the command name is an argument to the command, so the command runs wherever the flags
  // before it say. Without this warning, the developer would believe that it ran elsewhere.
  if (parsedArgs.passthrough.some(isDelegationFlag)) {
    stderr.write(`${formatMisplacedDelegationWarning(command, styles.stderr)}\n`);
  }

  const target = await resolveDelegationTarget({
    command,
    env,
    extraAgentEnvVars: context.config.output?.extraAgentEnvVars,
    flagValue: parsedArgs.delegateHosts,
    isFanOut: parsedArgs.filter !== undefined || parsedArgs.recursive,
    isOptedOut: parsedArgs.shouldRunLocally,
    isReading: parsedArgs.shouldPrintLog,
    isRepoOptedOut: context.config.delegate === false,
    readUserConfig: () => loadUserConfig(env),
    shouldDelegate: parsedArgs.shouldDelegate,
  });
  if (target.kind === 'refused') {
    reportError(NMR_BIN, target.error, stderr);
    return { settled: true, result: { exitCode: USAGE_EXIT_CODE } };
  }
  if (target.kind === 'remote') {
    writeDebugNote(`delegating ${command} per ${describeDelegationSource(target, parsedArgs, env)}`, env, stderr);
  }

  return { settled: false, value: target };
}

/**
 * Runs the whole invocation on the host and reports one verdict for it, its connection, transfer, install, and build
 * included. Returns `undefined` when the invocation runs here after all.
 *
 * Serves a `-F` or `-R` invocation, which does not have a gate of its own to consult first: the host fans it out.
 */
export async function runInvocationOnHost(
  invocation: Invocation,
  target: RemoteTarget,
): Promise<RunCliResult | undefined> {
  const { env, format, parsedArgs, styles } = invocation;
  const childEnv = buildChildEnv({
    env,
    format,
    passthrough: parsedArgs.passthrough,
    runId: resolveRunId(env),
    shouldBypassCache: parsedArgs.shouldBypassCache || isEnvSwitchOn(env, NO_CACHE_ENV_VAR),
    shouldBypassLock: parsedArgs.shouldBypassLock,
    snapshot: undefined,
    styles,
    verbosity: invocation.verbosity,
  });

  const result = await delegate({ invocation, remoteEnv: buildRemoteEnv(childEnv), target });
  if (result.kind === 'here') {
    return undefined;
  }
  if (result.kind === 'ran') {
    reportVerdict(
      { command: invocation.command, host: result.host, scope: invocation.scope, ...result.outcome },
      invocation.stdout,
      format,
      styles.stdout,
    );
  }

  return { exitCode: result.exitCode };
}

/**
 * Runs a plan's command on the host, once the gate has found no pass to recall. Returns what the run produced, its
 * output included for a host that does not report its pass's transcript, and leaves the verdict to the caller.
 */
export async function runPlanOnHost(plan: RunPlan, target: RemoteTarget): Promise<HostRunResult> {
  return delegate({
    invocation: plan.invocation,
    remoteEnv: buildRemoteEnv(plan.runOptions.env ?? plan.invocation.env),
    target,
  });
}

// region | Helpers

/** A target that names its candidate hosts. */
type RemoteTarget = Extract<ExecutionTarget, { kind: 'remote' }>;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Describes a probe's result for a debug note. */
const PROBE_RESULT_PHRASES: Readonly<Record<ProbeResult, string>> = {
  busy: 'is busy',
  free: 'is free',
  'no-answer': 'did not answer the lock probe',
  unreachable: 'could not be reached',
};

/**
 * Returns the arguments with which the host runs the invocation: nmr's own flags that decide what runs and how it
 * reports, then the command and its arguments. The output style travels in the environment instead, resolved for
 * this terminal rather than for the host's pipe.
 */
function composeForwardedArgs(command: string, parsedArgs: ParsedArgs): string[] {
  return [
    ...(parsedArgs.filter === undefined ? [] : ['--filter', parsedArgs.filter]),
    ...(parsedArgs.recursive ? ['--recursive'] : []),
    ...(parsedArgs.isWorkspaceRoot ? ['--workspace-root'] : []),
    ...(parsedArgs.quiet ? ['--quiet'] : []),
    ...(parsedArgs.shouldEmitJson ? ['--json'] : []),
    ...(parsedArgs.shouldBypassCache ? ['--no-cache'] : []),
    ...(parsedArgs.shouldBypassLock ? ['--no-lock'] : []),
    command,
    ...parsedArgs.passthrough,
  ];
}

/** Returns a stream that writes each chunk to `stream` and retains a copy of it in `buffer`. */
function createTee(stream: Writable, buffer: BoundedBuffer): Writable {
  return new Writable({
    write(chunk: Buffer, _encoding, callback) {
      buffer.append(chunk);
      stream.write(chunk);
      callback();
    },
  });
}

/**
 * Runs the invocation on the host that `resolveHost` chooses, against a snapshot of the working tree, streaming its
 * output and retaining a copy.
 *
 * A tree that cannot be snapshotted is refused when a flag asked for the host, and runs here, with a line saying
 * why, when the variable or the user config did. A delegation that the user config decided also runs here, with a
 * line saying why, when `ssh` cannot connect to any of its hosts. Any other delegation that fails outside its
 * command, in its connection, transfer, install, or build, ends with exit 255, and what the failed phase printed goes
 * to stderr.
 */
async function delegate(options: {
  invocation: Invocation;
  remoteEnv: Readonly<Record<string, string>>;
  target: RemoteTarget;
}): Promise<HostRunResult> {
  const { invocation, remoteEnv, target } = options;
  const { command, context, cwd, env, parsedArgs, stderr, stdout } = invocation;
  const listedHosts = target.hosts.join(', ');

  const readElapsedMs = startTimer();
  const snapshot = createSnapshot(cwd, env);
  if (!snapshot.ok && snapshot.isUnsupported) {
    if (target.source === 'flag') {
      reportError(NMR_BIN, `Cannot delegate to ${listedHosts}: ${snapshot.reason}`, stderr);
      return { kind: 'refused', exitCode: 1 };
    }
    stderr.write(formatRunHereLine(command, listedHosts, snapshot.reason));
    return { kind: 'here' };
  }

  const choice: HostChoice = snapshot.ok
    ? await resolveHost(target.hosts, snapshot.toplevel, env, stderr)
    : { kind: 'chosen', host: target.hosts[0] };
  if (choice.kind === 'unreachable' && target.source === 'config') {
    stderr.write(formatRunHereLine(command, listedHosts, describeUnreachableHost(choice.host, choice.sshMessage)));
    return { kind: 'here' };
  }
  const { host } = choice;

  const retained = { stderr: createBoundedBuffer(), stdout: createBoundedBuffer() };
  const removeCheckoutsAfterMs = snapshot.ok ? await readRemoveCheckoutsAfterMs(env) : null;
  const result = snapshot.ok
    ? await runRemotely({
        command,
        cwd,
        env,
        host,
        monorepoRoot: context.monorepoRoot,
        nmrArgs: composeForwardedArgs(command, parsedArgs),
        remoteEnv,
        removeCheckoutsAfterMs,
        snapshot,
        stderr: createTee(stderr, retained.stderr),
        stdout: createTee(stdout, retained.stdout),
      })
    : { ok: false as const, message: 'could not snapshot the working tree', output: snapshot.reason, waitedMs: 0 };
  const durationMs = readElapsedMs() - result.waitedMs;
  const ran = {
    kind: 'ran' as const,
    durationMs,
    host,
    retainedOutput: { stderr: retained.stderr.readBuffer(), stdout: retained.stdout.readBuffer() },
    treeId: snapshot.ok ? snapshot.treeId : undefined,
  };

  if (!result.ok) {
    if (target.source === 'config' && 'phase' in result && result.phase === 'prepare' && result.isUnreachable) {
      stderr.write(formatRunHereLine(command, listedHosts, describeUnreachableHost(host, readLastLine(result.output))));
      return { kind: 'here' };
    }
    if (result.output.trim() !== '') {
      stderr.write(result.output.endsWith('\n') ? result.output : `${result.output}\n`);
    }
    return {
      ...ran,
      exitCode: DELEGATION_FAILURE_EXIT_CODE,
      passes: [],
      outcome: { outcome: 'failed', detail: result.message, durationMs, exitCode: DELEGATION_FAILURE_EXIT_CODE },
    };
  }

  const outcome: VerdictOutcome =
    result.exitCode === 0
      ? { outcome: 'passed', durationMs }
      : { outcome: 'failed', durationMs, exitCode: result.exitCode };

  return { ...ran, exitCode: result.exitCode, outcome, passes: result.passes };
}

/** Names what sent the invocation to a host, for a debug note. */
function describeDelegationSource(target: RemoteTarget, parsedArgs: ParsedArgs, env: NodeJS.ProcessEnv): string {
  switch (target.source) {
    case 'config':
      return `${formatDisplayPath(target.configPath, env)} (when: ${target.when})`;
    case 'env':
      return DELEGATE_ENV_VAR;
    case 'flag':
      return parsedArgs.delegateHosts === undefined ? DELEGATE_FLAG : DELEGATE_TO_FLAG;
  }
}

/** Renders the reason that names a host to which `ssh` could not connect, with what `ssh` printed. */
function describeUnreachableHost(host: string, sshMessage: string): string {
  return sshMessage === '' ? `${host} did not answer` : `${host} did not answer: ${sshMessage}`;
}

/** Renders the line that says that a command runs here rather than on the hosts that a default named, and why. */
function formatRunHereLine(command: string, listedHosts: string, reason: string): string {
  return `nmr: running ${command} here rather than on ${listedHosts}: ${reason}\n`;
}

/**
 * Returns the age past which a delegation removes the host's unused checkouts, from the user config or its default,
 * or `null` when the user config keeps them. The user config applies however the delegation was requested.
 */
async function readRemoveCheckoutsAfterMs(env: NodeJS.ProcessEnv): Promise<number | null> {
  const days =
    (await loadUserConfig(env))?.config.delegate?.removeCheckoutsAfterDays ?? DEFAULT_REMOVE_CHECKOUTS_AFTER_DAYS;

  return days === false ? null : days * MS_PER_DAY;
}

/**
 * Returns the host on which to run: the only candidate, or the one that `chooseHost` picks by probing the locks that
 * a delegation from this checkout would wait on, or that `ssh` could not connect to any of them. For a requested
 * delegation, an unreachable choice names the first host, on which the delegation then fails.
 */
async function resolveHost(
  hosts: HostList,
  toplevel: string,
  env: NodeJS.ProcessEnv,
  stderr: Writable,
): Promise<HostChoice> {
  const [first, ...rest] = hosts;
  if (rest.length === 0) {
    return { kind: 'chosen', host: first };
  }

  const checkoutPath = deriveCheckoutPath(os.hostname(), toplevel);
  return chooseHost({
    hosts,
    onSettled(host, result) {
      writeDebugNote(`${host} ${PROBE_RESULT_PHRASES[result]}`, env, stderr);
    },
    probe: (host, signal) => probeHost({ checkoutPath, env, host, signal }),
  });
}

// endregion | Helpers
