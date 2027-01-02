import { describe, expect, it } from 'vitest';

import { buildReleaseCreateArgs, buildReleaseTagListArgs, buildRemoteTagListArgs, parseRemoteTagLines } from '../gh.ts';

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
  it('queries the tags of the current repository through GraphQL, one page after another', () => {
    const args = buildRemoteTagListArgs();

    expect(args.slice(0, 7)).toStrictEqual([
      'api',
      'graphql',
      '--paginate',
      '-F',
      'owner={owner}',
      '-F',
      'name={repo}',
    ]);
    expect(args).toContain('--jq');
  });

  it('declares the cursor and page info that gh needs to paginate', () => {
    const query = buildRemoteTagListArgs().find((arg) => arg.startsWith('query=')) ?? '';

    expect(query).toContain('$endCursor: String');
    expect(query).toContain('after: $endCursor');
    expect(query).toContain('pageInfo { hasNextPage endCursor }');
  });

  it('reads the commit date of a lightweight tag and of an annotated tag', () => {
    const query = buildRemoteTagListArgs().find((arg) => arg.startsWith('query=')) ?? '';

    expect(query).toContain('... on Commit { committedDate }');
    expect(query).toContain('... on Tag { target { ... on Commit { committedDate } } }');
  });
});

describe(parseRemoteTagLines, () => {
  it('reads each line as a tag name and its commit date', () => {
    expect(parseRemoteTagLines(['v1.1.0\t2026-05-02T10:00:00Z', 'v1.0.0\t2026-04-01T09:00:00Z'])).toStrictEqual([
      { name: 'v1.1.0', committedAt: '2026-05-02T10:00:00Z' },
      { name: 'v1.0.0', committedAt: '2026-04-01T09:00:00Z' },
    ]);
  });

  it('reports a tag without a commit date as undated', () => {
    expect(parseRemoteTagLines(['tree-tag\t', 'bare'])).toStrictEqual([
      { name: 'tree-tag', committedAt: undefined },
      { name: 'bare', committedAt: undefined },
    ]);
  });

  it('skips a line without a name', () => {
    expect(parseRemoteTagLines(['\t2026-04-01T09:00:00Z'])).toStrictEqual([]);
  });
});

describe(buildReleaseCreateArgs, () => {
  it('titles the Release with its tag and refuses to create a missing tag', () => {
    expect(buildReleaseCreateArgs('v1.0.0', 'notes')).toStrictEqual([
      'release',
      'create',
      'v1.0.0',
      '--title',
      'v1.0.0',
      '--notes',
      'notes',
      '--verify-tag',
    ]);
  });

  it('keeps the Release from being marked latest when asked', () => {
    expect(buildReleaseCreateArgs('v1.0.0', 'notes', { isLatestSuppressed: true })).toContain('--latest=false');
  });
});
