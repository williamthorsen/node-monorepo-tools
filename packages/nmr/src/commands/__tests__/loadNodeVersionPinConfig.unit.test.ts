import fs from 'node:fs';
import path from 'node:path';

import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it } from 'vitest';

import { loadNodeVersionPinConfig } from '../loadNodeVersionPinConfig.ts';

const WORKSPACE_MANIFEST = { 'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n" };

describe(loadNodeVersionPinConfig, () => {
  it('returns the files and holds that the root config declares, from a package directory too', async () => {
    const tree = disposeOnTestFinished(
      createTempTree({
        ...WORKSPACE_MANIFEST,
        '.config/nmr.config.ts':
          "export default { nodeVersionPin: { files: ['m/*/.tool-versions'], holds: { '26.14.0': 'reason' } } };\n",
        'packages/a/package.json': '{ "name": "a" }\n',
      }),
    );
    const expected = {
      files: ['m/*/.tool-versions'],
      holds: { '26.14.0': 'reason' },
      monorepoRoot: fs.realpathSync(tree.dir),
    };

    await expect(resolveRoot(loadNodeVersionPinConfig(tree.dir))).resolves.toStrictEqual(expected);
    await expect(resolveRoot(loadNodeVersionPinConfig(path.join(tree.dir, 'packages/a')))).resolves.toStrictEqual(
      expected,
    );
  });

  it('returns no files and no holds in a workspace whose config declares neither, or that has no config', async () => {
    const withConfig = disposeOnTestFinished(
      createTempTree({ ...WORKSPACE_MANIFEST, '.config/nmr.config.ts': 'export default {};\n' }),
    );
    const withoutConfig = disposeOnTestFinished(createTempTree(WORKSPACE_MANIFEST));

    for (const tree of [withConfig, withoutConfig]) {
      const settings = await loadNodeVersionPinConfig(tree.dir);
      expect(settings.files).toBeUndefined();
      expect(settings.holds).toStrictEqual({});
      expect(settings.monorepoRoot).toBeDefined();
    }
  });

  it('returns no settings outside a pnpm workspace', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.1\n' }));

    await expect(loadNodeVersionPinConfig(tree.dir)).resolves.toStrictEqual({
      files: undefined,
      holds: {},
      monorepoRoot: undefined,
    });
  });

  it('throws when the root config is invalid', async () => {
    const tree = disposeOnTestFinished(
      createTempTree({
        ...WORKSPACE_MANIFEST,
        '.config/nmr.config.ts': "export default { nodeVersionPin: { holds: { latest: 'x' } } };\n",
      }),
    );

    await expect(loadNodeVersionPinConfig(tree.dir)).rejects.toThrow("key 'latest' must be an X.Y.Z version");
  });
});

// region | Helpers

/** Resolves the settings' `monorepoRoot` through symlinks, so that a temp directory under a symlink compares equal. */
async function resolveRoot(
  settings: ReturnType<typeof loadNodeVersionPinConfig>,
): Promise<Awaited<ReturnType<typeof loadNodeVersionPinConfig>>> {
  const resolved = await settings;
  return {
    ...resolved,
    monorepoRoot: resolved.monorepoRoot === undefined ? undefined : fs.realpathSync(resolved.monorepoRoot),
  };
}

// endregion | Helpers
