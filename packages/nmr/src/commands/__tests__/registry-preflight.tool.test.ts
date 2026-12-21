import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it } from 'vitest';

import { resolveRegistry } from '../registry-preflight.ts';

describe('resolveRegistry, against the real pnpm', () => {
  it("returns the registry that the directory's .npmrc sets", () => {
    const tree = disposeOnTestFinished(
      createTempTree({
        '.npmrc': 'registry=https://registry.example.test/\n',
        'package.json': '{ "name": "fixture", "private": true }\n',
      }),
    );

    expect(resolveRegistry(tree.dir)).toBe('https://registry.example.test/');
  });
});
