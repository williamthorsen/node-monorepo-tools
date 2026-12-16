import os from 'node:os';

import { vi } from 'vitest';

const GIB = 2 ** 30;

/**
 * Presents the code under test with a machine of the given cores and memory, without a container limit unless one is
 * given, until the returned handle is disposed.
 */
export function holdMachineCapacity(options: {
  coreCount: number;
  constrainedMemoryGib?: number;
  totalMemoryGib: number;
}): Disposable {
  const { coreCount, constrainedMemoryGib = 0, totalMemoryGib } = options;
  const spies = [
    vi.spyOn(os, 'availableParallelism').mockReturnValue(coreCount),
    vi.spyOn(os, 'totalmem').mockReturnValue(totalMemoryGib * GIB),
    vi.spyOn(process, 'constrainedMemory').mockReturnValue(constrainedMemoryGib * GIB),
  ];

  return {
    [Symbol.dispose]: () => {
      for (const spy of spies) spy.mockRestore();
    },
  };
}
