import { createTempTree, type TempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { makeFixture } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it as baseIt } from 'vitest';

import { loadRootConfig, loadWorkspaceConfig } from '../config.ts';

const it = baseIt.extend(
  'tree',
  makeFixture(() => createTempTree({}, { prefix: 'nmr-config-' })),
);

describe('nodeVersionPin', () => {
  it('loads nodeVersionPin.holds, which the root tier honors', async ({ tree }) => {
    writeConfig(tree, `export default { nodeVersionPin: { holds: { '26.14.0': 'breaks the crash report' } } };`);

    const config = await loadRootConfig(tree.dir);

    expect(config.nodeVersionPin).toStrictEqual({ holds: { '26.14.0': 'breaks the crash report' } });
  });

  it('loads nodeVersionPin.files alongside holds', async ({ tree }) => {
    writeConfig(tree, `export default { nodeVersionPin: { files: ['.tool-versions', 'machines/*/.tool-versions'] } };`);

    const config = await loadRootConfig(tree.dir);

    expect(config.nodeVersionPin).toStrictEqual({ files: ['.tool-versions', 'machines/*/.tool-versions'] });
  });

  it('throws when the package config declares nodeVersionPin, which only the root config accepts', async ({ tree }) => {
    writeConfig(tree, `export default { nodeVersionPin: { holds: {} } };`);

    await expect(loadWorkspaceConfig(tree.dir)).rejects.toThrow('not nodeVersionPin');
  });

  it.for([
    ['is not an object', `true`, '`nodeVersionPin` must be an object'],
    ['declares an unrecognized subkey', `{ hold: {} }`, 'Recognized: `nodeVersionPin.files`, `nodeVersionPin.holds`'],
    ['declares files as a string', `{ files: '.tool-versions' }`, '`nodeVersionPin.files` must be a non-empty array'],
    ['declares an empty files list', `{ files: [] }`, '`nodeVersionPin.files` must be a non-empty array'],
    ['declares a non-string file', `{ files: ['.tool-versions', 1] }`, '`nodeVersionPin.files[1]` must be a non-empty'],
    ['declares an empty file', `{ files: [' '] }`, '`nodeVersionPin.files[0]` must be a non-empty string'],
    ['declares an absolute file', `{ files: ['/etc/.tool-versions'] }`, 'must be relative to the monorepo root'],
    ['declares holds as an array', `{ holds: ['26.14.0'] }`, '`nodeVersionPin.holds` must be an object'],
    ['holds a version with a v prefix', `{ holds: { 'v26.14.0': 'x' } }`, "key 'v26.14.0' must be an X.Y.Z version"],
    ['holds a prerelease', `{ holds: { '26.14.0-rc.1': 'x' } }`, "key '26.14.0-rc.1' must be an X.Y.Z version"],
    ['holds a version without a reason', `{ holds: { '26.14.0': ' ' } }`, "holds['26.14.0']` must be a non-empty"],
    ['holds a version with a non-string reason', `{ holds: { '26.14.0': true } }`, "holds['26.14.0']` must be"],
  ])('throws when nodeVersionPin %s', async ([, value, message], { tree }) => {
    writeConfig(tree, `export default { nodeVersionPin: ${value} };`);

    await expect(loadRootConfig(tree.dir)).rejects.toThrow(message);
  });
});

// region | Helpers

/** Writes a config file into the tree's `.config/nmr.config.ts`. */
function writeConfig(tree: TempTree, source: string): void {
  tree.write('.config/nmr.config.ts', source);
}

// endregion | Helpers
