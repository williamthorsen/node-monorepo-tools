import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

import { hasErrnoCode } from '@williamthorsen/nmr-core';

/** How long a process is given to end on SIGTERM before it is sent SIGKILL. */
const DEFAULT_GRACE_MS = 5000;

/** How often the target is checked during the grace. */
const POLL_INTERVAL_MS = 100;

/** A process to stop, or a process group to stop whole, named by its leader's pid. */
export interface StopTarget {
  isGroup: boolean;
  pid: number;
}

/**
 * Stops a process, or every member of a process group: SIGTERM first, then SIGKILL once the grace has passed if
 * anything is still alive. Resolves once the target has ended or been sent SIGKILL.
 *
 * Windows does not have process groups to signal, so a group there is stopped through its leader alone.
 */
export async function stopProcess(target: StopTarget, options: { graceMs?: number } = {}): Promise<void> {
  const graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
  const signalTarget = target.isGroup && process.platform !== 'win32' ? -target.pid : target.pid;

  if (!signal(signalTarget, 'SIGTERM')) return;

  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline) {
    await delay(POLL_INTERVAL_MS);
    if (!signal(signalTarget, 0)) return;
  }

  signal(signalTarget, 'SIGKILL');
}

// region | Helpers

/**
 * Sends a signal to a pid or, when negative, to a process group, and reports whether anything received it. A target
 * that cannot be signalled for lack of permission still exists, so it counts as received.
 */
function signal(target: number, name: NodeJS.Signals | 0): boolean {
  try {
    process.kill(target, name);
    return true;
  } catch (error: unknown) {
    return hasErrnoCode(error, 'EPERM');
  }
}

// endregion | Helpers
