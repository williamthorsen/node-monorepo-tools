import fs from 'node:fs';

import { describe, expect, it } from 'vitest';

/** The taze version whose override-key parsing `isUnresolvableByTaze` in `composeOverrideExclusions.ts` works around. */
const GUARDED_TAZE_VERSION = '21.3.0';

describe('taze pin', () => {
  it(`stays at ${GUARDED_TAZE_VERSION} until the override-key workaround is reviewed`, () => {
    const manifest: unknown = JSON.parse(fs.readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
    const declared = readTazeVersion(manifest);

    expect(
      declared,
      `nmr now declares taze ${declared}. If that version includes https://github.com/made-in-common/taze/pull/344, ` +
        'remove isUnresolvableByTaze from composeOverrideExclusions.ts and this test; otherwise, set ' +
        'GUARDED_TAZE_VERSION in this test to the new version.',
    ).toBe(GUARDED_TAZE_VERSION);
  });
});

// region | Helpers

/** Returns the `taze` version that a parsed `package.json` declares among its dependencies. */
function readTazeVersion(manifest: unknown): unknown {
  if (typeof manifest !== 'object' || manifest === null || !('dependencies' in manifest)) return undefined;
  const { dependencies } = manifest;
  if (typeof dependencies !== 'object' || dependencies === null || !('taze' in dependencies)) return undefined;
  return dependencies.taze;
}

// endregion | Helpers
