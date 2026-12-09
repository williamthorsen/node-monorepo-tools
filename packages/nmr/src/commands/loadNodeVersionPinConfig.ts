import { findMonorepoRoot } from '@williamthorsen/nmr-core/workspace';

import { loadRootConfig } from '../config.ts';

/** The Node version pin settings that apply to a directory, and the monorepo root that declares them. */
export interface NodeVersionPinSettings {
  /** The pin files that the root config declares, relative to `monorepoRoot`. */
  files: readonly string[] | undefined;
  holds: Readonly<Record<string, string>>;
  monorepoRoot: string | undefined;
}

/**
 * Returns the Node version pin settings that the root config of the monorepo containing `dir` declares, or none
 * outside a pnpm workspace. Throws when the config fails to load or validate.
 */
export async function loadNodeVersionPinConfig(dir: string): Promise<NodeVersionPinSettings> {
  const monorepoRoot = findMonorepoRoot(dir);
  if (monorepoRoot === undefined) return { files: undefined, holds: {}, monorepoRoot: undefined };

  const config = await loadRootConfig(monorepoRoot);
  return { files: config.nodeVersionPin?.files, holds: config.nodeVersionPin?.holds ?? {}, monorepoRoot };
}
