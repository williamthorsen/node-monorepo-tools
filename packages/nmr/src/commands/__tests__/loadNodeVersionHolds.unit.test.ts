import path from 'node:path';

import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it } from 'vitest';

import { loadNodeVersionHolds } from '../loadNodeVersionHolds.ts';

const WORKSPACE_MANIFEST = { 'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n" };

describe(loadNodeVersionHolds, () => {
  it('returns the holds that the root config declares, from a package directory too', async () => {
    const tree = disposeOnTestFinished(
      createTempTree({
        ...WORKSPACE_MANIFEST,
        '.config/nmr.config.ts': "export default { nodeVersionPin: { holds: { '26.14.0': 'reason' } } };\n",
        'packages/a/package.json': '{ "name": "a" }\n',
      }),
    );

    await expect(loadNodeVersionHolds(tree.dir)).resolves.toStrictEqual({ '26.14.0': 'reason' });
    await expect(loadNodeVersionHolds(path.join(tree.dir, 'packages/a'))).resolves.toStrictEqual({
      '26.14.0': 'reason',
    });
  });

  it('returns no holds in a workspace whose config does not declare any, or that has no config', async () => {
    const withConfig = disposeOnTestFinished(
      createTempTree({ ...WORKSPACE_MANIFEST, '.config/nmr.config.ts': 'export default {};\n' }),
    );
    const withoutConfig = disposeOnTestFinished(createTempTree(WORKSPACE_MANIFEST));

    await expect(loadNodeVersionHolds(withConfig.dir)).resolves.toStrictEqual({});
    await expect(loadNodeVersionHolds(withoutConfig.dir)).resolves.toStrictEqual({});
  });

  it('returns no holds outside a pnpm workspace', async () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': 'nodejs 24.22.1\n' }));

    await expect(loadNodeVersionHolds(tree.dir)).resolves.toStrictEqual({});
  });

  it('throws when the root config is invalid', async () => {
    const tree = disposeOnTestFinished(
      createTempTree({
        ...WORKSPACE_MANIFEST,
        '.config/nmr.config.ts': "export default { nodeVersionPin: { holds: { latest: 'x' } } };\n",
      }),
    );

    await expect(loadNodeVersionHolds(tree.dir)).rejects.toThrow("key 'latest' must be an X.Y.Z version");
  });
});
