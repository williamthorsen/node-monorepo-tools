import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

import { describe, expect, it } from 'vitest';

import { stopProcess } from '../stopProcess.ts';

/** A shell whose child ignores SIGTERM and prints its pid, so that the test can observe it after the shell is gone. */
const STUBBORN_TREE = `sh -c 'trap "" TERM; echo $$; while :; do sleep 0.1; done' & wait`;

describe.skipIf(process.platform === 'win32')(stopProcess, () => {
  it('stops every member of a group, including one that ignores SIGTERM', async () => {
    const { child, grandchildPid, leaderPid } = await startStubbornTree({ isGroup: true });
    const exited = once(child, 'exit');

    await stopProcess({ isGroup: true, pid: leaderPid }, { graceMs: 300 });
    await exited;

    expect(isAlive(leaderPid)).toBe(false);
    await expect(isStillAliveAfterKill(grandchildPid)).resolves.toBe(false);
  });

  it('stops a single process that is not a group leader', async () => {
    const child = spawn('sh', ['-c', 'trap "" TERM; while :; do sleep 0.1; done'], { stdio: 'ignore' });
    const exited = once(child, 'exit');
    const pid = readPid(child);

    await stopProcess({ isGroup: false, pid }, { graceMs: 300 });
    await exited;

    expect(isAlive(pid)).toBe(false);
  });

  it('returns at once when the target has already ended', async () => {
    const child = spawn('true', [], { stdio: 'ignore' });
    const pid = readPid(child);
    await once(child, 'exit');

    await expect(stopProcess({ isGroup: false, pid })).resolves.toBeUndefined();
  });
});

// region | Helpers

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

/** Returns a spawned child's pid, failing the test when the child did not start. */
function readPid(child: ChildProcess): number {
  if (child.pid === undefined) throw new Error('the child did not start');
  return child.pid;
}

/** Starts the stubborn tree, in a process group of its own when asked, and waits for the grandchild's pid. */
async function startStubbornTree(options: {
  isGroup: boolean;
}): Promise<{ child: ChildProcess; grandchildPid: number; leaderPid: number }> {
  const child = spawn('sh', ['-c', STUBBORN_TREE], { detached: options.isGroup, stdio: ['ignore', 'pipe', 'pipe'] });
  const [firstChunk] = await once(child.stdout, 'data');

  return { child, grandchildPid: Number(String(firstChunk).trim()), leaderPid: readPid(child) };
}

// endregion | Helpers
