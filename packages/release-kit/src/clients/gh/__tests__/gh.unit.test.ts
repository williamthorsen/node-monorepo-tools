import { describe, expect, it } from 'vitest';

import { buildReleaseCreateArgs, buildReleaseTagListArgs, buildRemoteTagListArgs } from '../gh.ts';

describe(buildReleaseTagListArgs, () => {
  it('lists every Release of the current repository by its tag name', () => {
    expect(buildReleaseTagListArgs()).toStrictEqual([
      'api',
      '--paginate',
      'repos/{owner}/{repo}/releases',
      '--jq',
      '.[].tag_name',
    ]);
  });
});

describe(buildRemoteTagListArgs, () => {
  it('lists every tag of the current repository on GitHub by name', () => {
    expect(buildRemoteTagListArgs()).toStrictEqual([
      'api',
      '--paginate',
      'repos/{owner}/{repo}/tags',
      '--jq',
      '.[].name',
    ]);
  });
});

describe(buildReleaseCreateArgs, () => {
  it('titles the Release with its tag', () => {
    expect(buildReleaseCreateArgs('v1.0.0', 'notes')).toStrictEqual([
      'release',
      'create',
      'v1.0.0',
      '--title',
      'v1.0.0',
      '--notes',
      'notes',
    ]);
  });
});
