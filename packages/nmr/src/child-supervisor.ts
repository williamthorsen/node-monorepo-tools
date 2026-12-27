import type { ChildProcess } from 'node:child_process';
import process from 'node:process';

import { stopProcess } from './helpers/stopProcess.ts';

/** The running children of a step list, with the signals that nmr forwards to them and the stop at a time limit. */
export interface ChildSupervisor {
  /** Tracks a child until it exits. */
  add: (child: ChildProcess, ended: Promise<unknown>) => void;
  /** Reports whether the time limit passed. */
  hasTimedOut: () => boolean;
  /** Returns the first signal that nmr received while it forwarded them, when it received one. */
  readReceivedSignal: () => NodeJS.Signals | undefined;
  /** Clears the timer, waits for every stop that the limit started, and removes the listeners. */
  release: () => Promise<void>;
  /** Sends a signal to a child, or to the whole group that it leads. */
  signal: (child: ChildProcess, signal: NodeJS.Signals) => void;
  /** Starts forwarding nmr's signals to the running children. Calling it again does nothing. */
  startForwardingSignals: () => void;
}

/**
 * Creates the supervisor of one step list's children.
 *
 * The supervisor forwards SIGINT and SIGTERM to every child. When the children lead process groups of their own, they
 * do not receive the terminal's signals, so it forwards SIGHUP to each group as well. On SIGTSTP it stops each group
 * with SIGSTOP and then nmr itself, and it resumes the groups on SIGCONT: The kernel discards SIGTSTP sent to a group
 * that does not have a parent in its session. When a time limit is set and passes, it stops every running child, with
 * its group when it leads one.
 */
export function createChildSupervisor(options: { isGroupLeader: boolean; timeLimitMs?: number }): ChildSupervisor {
  const { isGroupLeader, timeLimitMs } = options;
  const children = new Set<ChildProcess>();
  const stops: Promise<void>[] = [];
  let receivedSignal: NodeJS.Signals | undefined;
  let isForwarding = false;
  let isTimedOut = false;

  /** Forwards a signal sent to nmr to every running child. */
  function forward(name: NodeJS.Signals): void {
    receivedSignal ??= name;
    for (const child of children) signal(child, name);
  }

  /** Resumes every group that `suspend` stopped. */
  function resume(): void {
    for (const child of children) signal(child, 'SIGCONT');
  }

  /** Sends a signal to a child, or to the whole group that it leads. */
  function signal(child: ChildProcess, name: NodeJS.Signals): void {
    if (!isGroupLeader || child.pid === undefined) {
      child.kill(name);
      return;
    }
    try {
      process.kill(-child.pid, name);
    } catch {
      // The group ended before the signal reached it.
    }
  }

  /** Marks the list as timed out and stops every running child. */
  function stopAtLimit(): void {
    isTimedOut = true;
    for (const child of children) {
      if (child.pid !== undefined) stops.push(stopProcess({ isGroup: isGroupLeader, pid: child.pid }));
    }
  }

  /** Stops every group and then nmr itself, as SIGTSTP would have had the groups shared nmr's terminal. */
  function suspend(): void {
    for (const child of children) signal(child, 'SIGSTOP');
    process.kill(process.pid, 'SIGSTOP');
  }

  const timer = timeLimitMs === undefined ? undefined : setTimeout(stopAtLimit, timeLimitMs);

  return {
    add: (child, ended) => {
      children.add(child);
      void ended.finally(() => children.delete(child));
    },
    hasTimedOut: () => isTimedOut,
    readReceivedSignal: () => receivedSignal,
    release: async () => {
      clearTimeout(timer);
      await Promise.all(stops);
      for (const name of [...FORWARDED_SIGNALS, 'SIGHUP'] as const) process.off(name, forward);
      process.off('SIGTSTP', suspend);
      process.off('SIGCONT', resume);
    },
    signal,
    startForwardingSignals: () => {
      if (isForwarding) return;
      isForwarding = true;
      for (const name of FORWARDED_SIGNALS) process.on(name, forward);
      if (!isGroupLeader) {
        return;
      }

      process.on('SIGHUP', forward);
      process.on('SIGTSTP', suspend);
      process.on('SIGCONT', resume);
    },
  };
}

// region | Helpers

/** The signals that a supervisor forwards to every child, whether or not it leads a group. */
const FORWARDED_SIGNALS = ['SIGINT', 'SIGTERM'] as const;

// endregion | Helpers
