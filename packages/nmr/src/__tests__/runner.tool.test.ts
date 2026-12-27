import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { PassThrough } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';

import { describe, expect, it } from 'vitest';

import type { OutputChannels } from '../output-channel.ts';
import { IN_PROCESS_GROUP_ENV_VAR, runCommand, runSteps, TIMED_OUT_EXIT_CODE } from '../runner.ts';
import { OUTCOME_FILE_ENV_VAR } from '../stated-outcome.ts';
import type { Step } from '../steps.ts';
import { collect } from '../test-utils/fake-spawn.ts';

const PRODUCED_BYTES = 2_000_000;

/** The SIGTERM listeners present before any step list runs, which a finished list must leave as it found them. */
const listenerCountBefore = process.listenerCount('SIGTERM');

/** What a caller writing to a non-terminal destination resolves, which is the arrangement that these tests model. */
const PIPED_CHANNELS: OutputChannels = { stderr: 'pipe', stdout: 'pipe' };

/** Writes a build-cache hit into the file that the step was handed. */
const STATE_OUTCOME_SCRIPT = `require('node:fs').writeFileSync(process.env.${OUTCOME_FILE_ENV_VAR}, JSON.stringify({ kind: 'build-unchanged', savedMs: 2_100, parentPid: process.ppid }))`;

/** The signals to which a list with a time limit listens, all of which it must remove once it ends. */
const SUSPEND_SIGNALS: readonly NodeJS.Signals[] = ['SIGCONT', 'SIGHUP', 'SIGINT', 'SIGTERM', 'SIGTSTP'];

/** Prints the file that the step was handed, or `unset`. */
const PRINT_OUTCOME_FILE_SCRIPT = `console.log(process.env.${OUTCOME_FILE_ENV_VAR} ?? 'unset')`;

describe(runCommand, () => {
  it('when a command writes past 1 MiB, passes and forwards every byte', async () => {
    const destination = new PassThrough();
    const received = collect(destination);

    const result = await runCommand(
      `"${process.execPath}" -e "process.stdout.write('a'.repeat(${PRODUCED_BYTES}))"`,
      undefined,
      { bin: 'nmr', channels: PIPED_CHANNELS, stderr: new PassThrough(), stdout: destination },
    );

    expect(result).toMatchObject({ exitCode: 0, outcome: 'exited' });
    expect(received()).toHaveLength(PRODUCED_BYTES);
    expect(result.stdout).toHaveLength(PRODUCED_BYTES);
  });

  it('when a descendant holds the output pipe open, resolves on the exit status without waiting for it', async () => {
    const destination = new PassThrough();
    const received = collect(destination);
    const startedAtMs = Date.now();

    // `sleep` inherits the pipe and outlives the shell, so the pipe never closes on its own.
    const result = await runCommand('sleep 20 & echo ready', undefined, {
      bin: 'nmr',
      channels: PIPED_CHANNELS,
      stderr: new PassThrough(),
      stdout: destination,
    });

    expect(result).toMatchObject({ exitCode: 0, outcome: 'exited' });
    expect(received().toString('utf8')).toContain('ready');
    expect(Date.now() - startedAtMs).toBeLessThan(10_000);
  }, 30_000);
});

describe(runSteps, () => {
  it('runs a background step alongside the steps after it', async () => {
    const startedAtMs = Date.now();

    const result = await runSteps(
      [background(nodeStep('setTimeout(() => {}, 1500)')), nodeStep('setTimeout(() => {}, 1500)')],
      undefined,
      { bin: 'nmr', stderr: new PassThrough(), stdout: new PassThrough() },
    );

    expect(result.exitCode).toBe(0);
    expect(Date.now() - startedAtMs).toBeLessThan(2500);
  });

  it('prints a background step whole, after the foreground output during which it wrote', async () => {
    const stdout = new PassThrough();
    const received = collect(stdout);

    await runSteps(
      [
        background(nodeStep(`console.log('bg-a'); setTimeout(() => console.log('bg-b'), 200)`)),
        nodeStep(`console.log('fg-a'); setTimeout(() => console.log('fg-b'), 600)`),
      ],
      undefined,
      { bin: 'nmr', stderr: new PassThrough(), stdout },
    );

    expect(received().toString('utf8')).toBe('fg-a\nfg-b\nbg-a\nbg-b\n');
  });

  it('when the foreground fails, still waits for the background step and prints it', async () => {
    const stdout = new PassThrough();
    const received = collect(stdout);

    const result = await runSteps(
      [
        background(nodeStep(`setTimeout(() => console.log('bg-done'), 500)`)),
        nodeStep('process.exit(2)'),
        nodeStep(`console.log('never')`),
      ],
      undefined,
      { bin: 'nmr', stderr: new PassThrough(), stdout },
    );

    expect(result.exitCode).toBe(2);
    expect(received().toString('utf8')).toBe('bg-done\n');
  });

  it('when a foreground step dies by a signal, ends the background step with it', async () => {
    const startedAtMs = Date.now();

    const result = await runSteps(
      [background(nodeStep('setTimeout(() => {}, 20000)')), nodeStep(`process.kill(process.pid, 'SIGTERM')`)],
      undefined,
      { bin: 'nmr', stderr: new PassThrough(), stdout: new PassThrough() },
    );

    expect(result.exitCode).toBe(143);
    expect(Date.now() - startedAtMs).toBeLessThan(5000);
  }, 30_000);

  // Emitting the event stands in for a signal sent to nmr's pid alone, which reaches nmr's listeners but no child.
  it('when nmr receives SIGTERM, forwards it to every running step', async () => {
    const startedAtMs = Date.now();

    const running = runSteps(
      [background(nodeStep('setTimeout(() => {}, 20000)')), nodeStep('setTimeout(() => {}, 20000)')],
      undefined,
      { bin: 'nmr', stderr: new PassThrough(), stdout: new PassThrough() },
    );
    setTimeout(() => process.emit('SIGTERM', 'SIGTERM'), 500);
    const result = await running;

    expect(result.exitCode).toBe(143);
    expect(Date.now() - startedAtMs).toBeLessThan(5000);
    expect(process.listenerCount('SIGTERM')).toBe(listenerCountBefore);
  }, 30_000);

  describe('a time limit', () => {
    it('stops a step and the process that it started, and does not start the next step', async () => {
      const stdout = new PassThrough();
      const received = collect(stdout);
      const startedAtMs = Date.now();

      // The inner shell ignores SIGTERM and prints its pid, so only the stop's SIGKILL to the group ends it.
      const result = await runSteps(
        [
          { kind: 'opaque', command: `sh -c 'trap "" TERM; echo $$; while :; do sleep 0.1; done' & wait` },
          opaqueNodeStep(`console.log('never')`),
        ],
        undefined,
        { bin: 'nmr', stderr: new PassThrough(), stdout, timeLimitMs: 1000 },
      );
      const output = received().toString('utf8');
      const innerPid = Number.parseInt(output, 10);

      expect(result).toMatchObject({ exitCode: TIMED_OUT_EXIT_CODE, isTimedOut: true });
      expect(output).not.toContain('never');
      await expect(isStillAliveAfterKill(innerPid)).resolves.toBe(false);
      expect(Date.now() - startedAtMs).toBeLessThan(15_000);
    }, 30_000);

    it('reports a list that finishes within its limit as it would without one', async () => {
      const result = await runSteps([nodeStep('process.exit(2)')], undefined, {
        bin: 'nmr',
        stderr: new PassThrough(),
        stdout: new PassThrough(),
        timeLimitMs: 10_000,
      });

      expect(result).toStrictEqual({ exitCode: 2 });
    });

    it('gives every step end-of-file on stdin and marks the group in its environment', async () => {
      const stdout = new PassThrough();
      const received = collect(stdout);

      await runSteps(
        [
          nodeStep(`process.stdin.resume().on('end', () => console.log('eof'))`),
          opaqueNodeStep(`console.log(process.env.${IN_PROCESS_GROUP_ENV_VAR})`),
        ],
        undefined,
        { bin: 'nmr', env: omitGroupMarker(process.env), stderr: new PassThrough(), stdout, timeLimitMs: 10_000 },
      );

      expect(received().toString('utf8')).toBe('eof\n1\n');
    });

    // A step that leads a group of its own does not receive the terminal's signals, so forwarding is what ends its
    // descendants. The inner shell keeps SIGTERM's default action, so only a signal sent to the group ends it.
    it('forwards a signal that nmr receives to the whole group of each running step', async () => {
      const stdout = new PassThrough();
      const received = collect(stdout);

      const running = runSteps(
        [{ kind: 'opaque', command: `sh -c 'echo $$; while :; do sleep 0.1; done' & wait` }],
        undefined,
        { bin: 'nmr', env: omitGroupMarker(process.env), stderr: new PassThrough(), stdout, timeLimitMs: 10_000 },
      );
      const innerPid = await readPrintedPid(received);
      process.emit('SIGTERM', 'SIGTERM');
      const result = await running;

      expect(result.exitCode).toBe(143);
      expect(result.isTimedOut).toBeUndefined();
      await expect(isStillAliveAfterKill(innerPid)).resolves.toBe(false);
    }, 30_000);

    it('leaves the signal listeners as it found them', async () => {
      const before = SUSPEND_SIGNALS.map((signal) => process.listenerCount(signal));

      await runSteps([nodeStep('')], undefined, {
        bin: 'nmr',
        stderr: new PassThrough(),
        stdout: new PassThrough(),
        timeLimitMs: 10_000,
      });

      expect(SUSPEND_SIGNALS.map((signal) => process.listenerCount(signal))).toStrictEqual(before);
    });
  });

  describe('stated outcomes', () => {
    it('returns the outcome that an opaque step stated, keyed by the step', async () => {
      const step = opaqueNodeStep(STATE_OUTCOME_SCRIPT);

      const result = await runSteps([step], undefined, {
        bin: 'nmr',
        stderr: new PassThrough(),
        stdout: new PassThrough(),
      });

      expect(result.statedOutcomes).toStrictEqual(new Map([[step, { kind: 'build-unchanged', savedMs: 2100 }]]));
    });

    // Where the shell replaces itself with the step's command, a child of that command has the shell's pid as its
    // parent, so the case reaches one level further down.
    it('returns none for an outcome stated by a process two levels below the step', async () => {
      const spawnScript = `require('node:child_process').execFileSync(process.execPath, ['-e', process.env.NEXT_SCRIPT])`;

      const result = await runSteps([opaqueNodeStep(spawnScript)], undefined, {
        bin: 'nmr',
        env: {
          ...process.env,
          NEXT_SCRIPT: `process.env.NEXT_SCRIPT = process.env.LAST_SCRIPT; ${spawnScript}`,
          LAST_SCRIPT: STATE_OUTCOME_SCRIPT,
        },
        stderr: new PassThrough(),
        stdout: new PassThrough(),
      });

      expect(result.statedOutcomes).toBeUndefined();
    });

    it('returns none for a step that states nothing', async () => {
      const result = await runSteps([opaqueNodeStep('')], undefined, {
        bin: 'nmr',
        stderr: new PassThrough(),
        stdout: new PassThrough(),
      });

      expect(result.statedOutcomes).toBeUndefined();
    });

    it('returns none for a step that stated an outcome and then failed', async () => {
      const result = await runSteps([opaqueNodeStep(`${STATE_OUTCOME_SCRIPT}; process.exit(3)`)], undefined, {
        bin: 'nmr',
        stderr: new PassThrough(),
        stdout: new PassThrough(),
      });

      expect(result).toMatchObject({ exitCode: 3 });
      expect(result.statedOutcomes).toBeUndefined();
    });

    it('does not hand a structural step a file', async () => {
      const stdout = new PassThrough();
      const received = collect(stdout);

      await runSteps([nodeStep(PRINT_OUTCOME_FILE_SCRIPT)], undefined, {
        bin: 'nmr',
        stderr: new PassThrough(),
        stdout,
      });

      expect(received().toString('utf8').trim()).toBe('unset');
    });

    it('gives a step its own file in place of one inherited from an ancestor, and removes it afterwards', async () => {
      const stdout = new PassThrough();
      const received = collect(stdout);
      const inheritedFile = path.join(os.tmpdir(), 'nmr-outcome-inherited.json');

      const result = await runSteps([opaqueNodeStep(PRINT_OUTCOME_FILE_SCRIPT)], undefined, {
        bin: 'nmr',
        env: { ...process.env, [OUTCOME_FILE_ENV_VAR]: inheritedFile },
        stderr: new PassThrough(),
        stdout,
      });

      const handedFile = received().toString('utf8').trim();
      expect(handedFile).not.toBe(inheritedFile);
      expect(handedFile).not.toBe('unset');
      expect(fs.existsSync(path.dirname(handedFile))).toBe(false);
      expect(result.statedOutcomes).toBeUndefined();
    });
  });
});

// region | Helpers

/** Marks a step to run in the background. */
function background(step: Step & { kind: 'structural' }): Step {
  return { ...step, shouldRunInBackground: true };
}

/** Reports whether a process can still be signalled. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Waits up to a second for a process that was sent SIGKILL to disappear, and reports whether it is still there. */
async function isStillAliveAfterKill(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (!isAlive(pid)) return false;
    // eslint-disable-next-line sky-pilot/no-real-time-sleep -- a real process exits on the kernel's clock
    await delay(50);
  }
  return isAlive(pid);
}

/** Builds a structural step that runs a Node script directly, as a nested nmr process would be run. */
function nodeStep(script: string): Step & { kind: 'structural' } {
  return { kind: 'structural', argv: [process.execPath, '-e', script] };
}

/** Returns the environment without the marker of an enclosing group, so that the list starts groups of its own. */
function omitGroupMarker(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { [IN_PROCESS_GROUP_ENV_VAR]: _marker, ...rest } = env;
  return rest;
}

/** Builds an opaque step that runs a Node script through the shell, as a package script would be run. */
function opaqueNodeStep(script: string): Step & { kind: 'opaque' } {
  return { kind: 'opaque', command: `"${process.execPath}" -e "${script}"` };
}

/** Waits for a step to print its pid, and returns it. */
async function readPrintedPid(received: () => Buffer): Promise<number> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const pid = Number.parseInt(received().toString('utf8'), 10);
    if (!Number.isNaN(pid)) return pid;
    // eslint-disable-next-line sky-pilot/no-real-time-sleep -- the step prints on the kernel's clock
    await delay(50);
  }
  throw new Error('The step did not print its pid');
}

// endregion | Helpers
