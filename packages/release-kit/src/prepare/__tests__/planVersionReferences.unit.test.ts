import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockReadFileSync = vi.hoisted(() => vi.fn());

vi.mock(import('node:fs'), () => ({
  readFileSync: mockReadFileSync,
}));

import { planVersionReferences, type VersionReferenceRelease } from '../planVersionReferences.ts';

const files = new Map<string, string>();

describe(planVersionReferences, () => {
  beforeEach(() => {
    files.clear();
    mockReadFileSync.mockImplementation((file: string) => {
      const text = files.get(file);
      if (text === undefined) {
        throw Object.assign(new Error(`ENOENT: no such file, open '${file}'`), { code: 'ENOENT' });
      }
      return text;
    });
  });

  it('rewrites every reference to the new version, whatever version each one pins', () => {
    files.set('lefthook.yml', 'run: npx @scope/kb@0.16.0 check\nalso: npx @scope/kb@0.15.2-rc.1+build.7 lint\n');

    const plan = planVersionReferences([release('kb', '0.17.0', ['lefthook.yml', '@scope/kb@'])], []);

    expect(plan.writes).toStrictEqual([
      { path: 'lefthook.yml', content: 'run: npx @scope/kb@0.17.0 check\nalso: npx @scope/kb@0.17.0 lint\n' },
    ]);
    expect(plan.rewrittenFilesByTargetId).toStrictEqual(new Map([['kb', ['lefthook.yml']]]));
  });

  it('leaves text that continues the version, and a `$` in the prefix, as written', () => {
    files.set('README.md', 'a: $kb@1.0.0\nb: $kb@1.0.0.4\n');

    const plan = planVersionReferences([release('kb', '2.0.0', ['README.md', '$kb@'])], []);

    expect(plan.writes).toStrictEqual([{ path: 'README.md', content: 'a: $kb@2.0.0\nb: $kb@1.0.0.4\n' }]);
  });

  it('applies the prefixes of two targets to one file in a single write', () => {
    files.set('.github/workflows/checks.yaml', 'x: @scope/kb@1.0.0\ny: @scope/cli@3.1.0\n');

    const plan = planVersionReferences(
      [
        release('kb', '1.1.0', ['.github/workflows/checks.yaml', '@scope/kb@']),
        release('cli', '3.2.0', ['./.github/workflows/checks.yaml', '@scope/cli@']),
      ],
      [],
    );

    expect(plan.writes).toStrictEqual([
      { path: '.github/workflows/checks.yaml', content: 'x: @scope/kb@1.1.0\ny: @scope/cli@3.2.0\n' },
    ]);
    expect(mockReadFileSync).toHaveBeenCalledTimes(1);
  });

  it('plans no write for a file whose references already pin the new version', () => {
    files.set('lefthook.yml', 'run: npx @scope/kb@0.17.0 check\n');

    const plan = planVersionReferences([release('kb', '0.17.0', ['lefthook.yml', '@scope/kb@'])], []);

    expect(plan.writes).toStrictEqual([]);
    expect(plan.rewrittenFilesByTargetId.size).toBe(0);
  });

  it('refuses with one error naming every file that cannot be rewritten', () => {
    files.set('lefthook.yml', 'run: npx something-else\n');

    expect(() =>
      planVersionReferences(
        [
          release('kb', '0.17.0', ['lefthook.yml', '@scope/kb@'], ['missing.yaml', '@scope/kb@']),
          release('cli', '2.0.0', ['packages/cli/package.json', '"cli": "']),
        ],
        ['packages/cli/package.json'],
      ),
    ).toThrow(
      [
        'Cannot rewrite the declared version references:',
        "kb: lefthook.yml: does not contain '@scope/kb@' followed by a version",
        'kb: missing.yaml: does not exist',
        'cli: packages/cli/package.json: is already written by the release; declare a file that prepare does not otherwise write',
      ].join('\n  '),
    );
  });

  it('refuses a prefix that two targets declare for one file, and prefixes that overlap', () => {
    files.set('checks.yaml', 'x: @scope/kb@1.0.0\n');

    expect(() =>
      planVersionReferences(
        [
          release('kb', '1.1.0', ['checks.yaml', '@scope/kb@']),
          release('other', '2.0.0', ['checks.yaml', '@scope/kb@'], ['checks.yaml', 'kb@']),
        ],
        [],
      ),
    ).toThrow(
      [
        'Cannot rewrite the declared version references:',
        "other: checks.yaml: prefix '@scope/kb@' is also declared by kb",
        "other: checks.yaml: prefix 'kb@' overlaps prefix '@scope/kb@' of kb",
        "other: checks.yaml: prefix 'kb@' overlaps prefix '@scope/kb@' of other",
      ].join('\n  '),
    );
  });
});

// region | Helpers

/** Builds the release of a target that declares each `[file, prefix]` pair. */
function release(
  targetId: string,
  newVersion: string,
  ...references: Array<[file: string, prefix: string]>
): VersionReferenceRelease {
  return { targetId, newVersion, versionReferences: references.map(([file, prefix]) => ({ file, prefix })) };
}

// endregion | Helpers
