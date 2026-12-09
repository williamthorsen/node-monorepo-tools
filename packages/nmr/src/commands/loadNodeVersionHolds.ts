import { findMonorepoRoot } from '@williamthorsen/nmr-core/workspace';

import { loadRootConfig } from '../config.ts';

/**
 * Returns the Node releases that the root config of the monorepo containing `dir` holds back, each mapped to its
 * reason, or none outside a pnpm workspace. Throws when the config fails to load or validate.
 */
export async function loadNodeVersionHolds(dir: string): Promise<Readonly<Record<string, string>>> {
  const monorepoRoot = findMonorepoRoot(dir);
  if (monorepoRoot === undefined) return {};

  const config = await loadRootConfig(monorepoRoot);
  return config.nodeVersionPin?.holds ?? {};
}
