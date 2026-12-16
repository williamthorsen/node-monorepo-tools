import os from 'node:os';

/**
 * Core count at or below which every project gets `SMALL_MACHINE_MAX_WORKERS`, whatever the memory. Vitest's run-mode
 * default is one fewer worker than the core count, so a 2-core CI runner would run every file serially on one worker.
 * Three workers are faster there, because the main process transforms files while the workers run them.
 */
const SMALL_MACHINE_MAX_CORES = 2;

const SMALL_MACHINE_MAX_WORKERS = 3;

/**
 * Memory budgeted to each worker, in GiB. It leaves room for other workloads, rather than measuring one worker's
 * footprint. The divisor is the memory bound that `resolveMemoryBound` returns, not free memory: `os.freemem()` on
 * macOS excludes cached pages and reports near zero.
 */
const GIB_PER_WORKER = 4;

const BYTES_PER_GIB = 2 ** 30;

const MAX_WORKERS_FLAGS = ['--maxWorkers', '--max-workers'];

const PERCENTAGE_PATTERN = /^\d+%$/;
const POSITIVE_INTEGER_PATTERN = /^[1-9]\d*$/;

/**
 * Carries the most workers that each Vitest run below a fan-out may start. A fan-out divides its own budget among
 * the packages that it runs at once, so the runs together stay within it, at every depth of nesting.
 */
export const WORKER_BUDGET_ENV_VAR = 'NMR_FAN_OUT_WORKER_BUDGET';

export interface FanOutBudget {
  /** The workers that each package's run may start. */
  childBudget: number;
  /** The packages that pnpm runs at once. */
  concurrency: number;
}

export interface MachineCapacity {
  coreCount: number;
  totalMemoryBytes: number;
}

/** Returns the worker count for a machine: one per `GIB_PER_WORKER` of memory, bounded by one fewer than the cores. */
export function deriveDefaultMaxWorkers({ coreCount, totalMemoryBytes }: MachineCapacity): number {
  if (coreCount <= SMALL_MACHINE_MAX_CORES) return SMALL_MACHINE_MAX_WORKERS;

  const memoryBound = Math.max(1, Math.floor(totalMemoryBytes / (GIB_PER_WORKER * BYTES_PER_GIB)));

  return Math.min(coreCount - 1, memoryBound);
}

/**
 * Splits a fan-out's worker budget, the derived count capped by any budget inherited from an enclosing fan-out,
 * among the packages that it runs at once. The concurrency never exceeds the budget, so each run keeps at least one
 * worker and the runs together stay within the budget. `packageCount` is `undefined` when the selection's size is
 * not known.
 */
export function divideWorkerBudget(options: {
  derivedMaxWorkers: number;
  inheritedBudget: number | undefined;
  maxConcurrency: number;
  packageCount: number | undefined;
}): FanOutBudget {
  const { derivedMaxWorkers, inheritedBudget, maxConcurrency, packageCount } = options;
  const budget = Math.min(derivedMaxWorkers, inheritedBudget ?? derivedMaxWorkers);
  const concurrency = Math.max(1, Math.min(maxConcurrency, packageCount ?? maxConcurrency, budget));

  return { concurrency, childBudget: Math.floor(budget / concurrency) };
}

/** Reads the cores available to this process and the memory bound that `resolveMemoryBound` derives. */
export function readMachineCapacity(): MachineCapacity {
  return {
    coreCount: os.availableParallelism(),
    totalMemoryBytes: resolveMemoryBound(os.totalmem(), process.constrainedMemory()),
  };
}

/**
 * Returns the value of the last `--maxWorkers` argument: a number, or a percentage string that Vitest resolves against
 * the core count. An argument whose value is neither counts as absent, which leaves Vitest to report it.
 */
export function readMaxWorkersFlag(args: readonly string[]): number | string | undefined {
  let rawValue: string | undefined;

  args.forEach((arg, index) => {
    if (MAX_WORKERS_FLAGS.includes(arg)) {
      rawValue = args[index + 1];
      return;
    }

    const flag = MAX_WORKERS_FLAGS.find((name) => arg.startsWith(`${name}=`));
    if (flag !== undefined) rawValue = arg.slice(flag.length + 1);
  });

  return parseMaxWorkersValue(rawValue);
}

/** Returns the worker budget that an enclosing fan-out set, or `undefined` when none did or its value is malformed. */
export function readWorkerBudget(env: NodeJS.ProcessEnv): number | undefined {
  const rawValue = env[WORKER_BUDGET_ENV_VAR];

  return rawValue !== undefined && POSITIVE_INTEGER_PATTERN.test(rawValue) ? Number(rawValue) : undefined;
}

/**
 * Returns the memory that the process may use: a container's limit when it is below total memory, and total memory
 * otherwise. `process.constrainedMemory()` returns 0 where no limit applies, and can return a value above total memory
 * under cgroup v1 without a limit.
 */
export function resolveMemoryBound(totalMemoryBytes: number, constrainedMemoryBytes: number): number {
  if (constrainedMemoryBytes <= 0) return totalMemoryBytes;

  return Math.min(totalMemoryBytes, constrainedMemoryBytes);
}

// region | Helpers

/** Converts a flag value to a worker count or a percentage, and anything else to `undefined`. */
function parseMaxWorkersValue(rawValue: string | undefined): number | string | undefined {
  if (rawValue === undefined) return undefined;
  if (POSITIVE_INTEGER_PATTERN.test(rawValue)) return Number(rawValue);
  if (PERCENTAGE_PATTERN.test(rawValue)) return rawValue;

  return undefined;
}

// endregion | Helpers
