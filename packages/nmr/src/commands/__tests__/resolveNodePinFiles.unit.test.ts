import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it } from 'vitest';

import { resolveNodePinFiles } from '../resolveNodePinFiles.ts';

const PIN = 'nodejs 24.22.1\n';

describe(resolveNodePinFiles, () => {
  it('keeps a literal path as declared, whether or not it exists, and normalizes a leading ./', () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': PIN }));

    expect(resolveNodePinFiles(['./.tool-versions', 'missing/.tool-versions'], tree.dir)).toStrictEqual([
      { isDeclaredLiteral: true, path: '.tool-versions' },
      { isDeclaredLiteral: true, path: 'missing/.tool-versions' },
    ]);
  });

  it('expands a glob to its sorted matches that contain a nodejs entry, in declared order', () => {
    const tree = disposeOnTestFinished(
      createTempTree({
        '.tool-versions': PIN,
        'machines/b/.tool-versions': PIN,
        'machines/a/.tool-versions': PIN,
        'machines/c/.tool-versions': 'python 3.13.0\n',
      }),
    );

    expect(resolveNodePinFiles(['machines/*/.tool-versions', '.tool-versions'], tree.dir)).toStrictEqual([
      { isDeclaredLiteral: false, path: 'machines/a/.tool-versions' },
      { isDeclaredLiteral: false, path: 'machines/b/.tool-versions' },
      { isDeclaredLiteral: true, path: '.tool-versions' },
    ]);
  });

  it('skips node_modules and dot-directories under **, and reaches a dot-directory through an explicit segment', () => {
    const tree = disposeOnTestFinished(
      createTempTree({
        '.tool-versions': PIN,
        '.hidden/a/.tool-versions': PIN,
        'node_modules/x/.tool-versions': PIN,
        'packages/p/node_modules/y/.tool-versions': PIN,
        'packages/p/.tool-versions': PIN,
      }),
    );

    expect(resolveNodePinFiles(['**/.tool-versions'], tree.dir).map((file) => file.path)).toStrictEqual([
      '.tool-versions',
      'packages/p/.tool-versions',
    ]);
    expect(resolveNodePinFiles(['.hidden/*/.tool-versions'], tree.dir).map((file) => file.path)).toStrictEqual([
      '.hidden/a/.tool-versions',
    ]);
  });

  it('contributes nothing for a glob without any match', () => {
    const tree = disposeOnTestFinished(createTempTree({ '.tool-versions': PIN }));

    expect(resolveNodePinFiles(['machines/*/.tool-versions'], tree.dir)).toStrictEqual([]);
  });
});
