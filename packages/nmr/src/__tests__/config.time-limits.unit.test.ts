import { createTempTree, type TempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { makeFixture } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it as baseIt } from 'vitest';

import { loadRootConfig, loadWorkspaceConfig } from '../config.ts';

const it = baseIt.extend(
  'tree',
  makeFixture(() => createTempTree({}, { prefix: 'nmr-config-' })),
);

describe('timeLimits', () => {
  it('loads limits on commands that resolve', async ({ tree }) => {
    makeMonorepoRoot(tree);
    writeConfig(tree, `export default { timeLimits: { 'test:tool': 600, typecheck: 1.5 } };`);

    const config = await loadRootConfig(tree.dir);

    expect(config.timeLimits).toStrictEqual({ 'test:tool': 600, typecheck: 1.5 });
  });

  it.for([
    ['is not an object', `true`, '`timeLimits` must be an object'],
    ['sets a limit below 1', `{ test: 0.5 }`, '`timeLimits.test` must be a number of seconds, at least 1'],
    ['sets a negative limit', `{ test: -1 }`, '`timeLimits.test` must be a number of seconds, at least 1'],
    ['sets a non-number', `{ test: '10m' }`, '`timeLimits.test` must be a number of seconds, at least 1'],
    ['sets an infinite limit', `{ test: Infinity }`, '`timeLimits.test` must be a number of seconds, at least 1'],
    ['names a hook', `{ 'test:pre': 5 }`, '`timeLimits.test:pre` names a hook'],
    ['names a watch command', `{ 'test:watch': 5 }`, '`timeLimits.test:watch` names a watch command'],
    ['names a root watch command', `{ 'root:test:watch': 5 }`, '`timeLimits.root:test:watch` names a watch command'],
    ['names an unknown command', `{ nonesuch: 5 }`, '`timeLimits.nonesuch` does not name any command: `nonesuch`'],
  ])('throws when timeLimits %s', async ([, value, message], { tree }) => {
    makeMonorepoRoot(tree);
    writeConfig(tree, `export default { timeLimits: ${value} };`);

    await expect(loadRootConfig(tree.dir)).rejects.toThrow(message);
  });

  it('throws when a package config declares timeLimits', async ({ tree }) => {
    writeConfig(tree, `export default { timeLimits: { test: 5 } };`);

    await expect(loadWorkspaceConfig(tree.dir)).rejects.toThrow('a package config honors build alone');
  });
});

// region | Helpers

/** Turns the tree into a monorepo root, the only tier at which config command names are resolved. */
function makeMonorepoRoot(tree: TempTree): void {
  tree.write('pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
}

/** Writes a config file into the tree's `.config/nmr.config.ts`. */
function writeConfig(tree: TempTree, source: string): void {
  tree.write('.config/nmr.config.ts', source);
}

// endregion | Helpers
