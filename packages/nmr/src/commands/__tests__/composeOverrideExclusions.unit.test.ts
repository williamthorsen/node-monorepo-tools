import { describe, expect, it } from 'vitest';

import { composeOverrideExclusions } from '../composeOverrideExclusions.ts';

describe(composeOverrideExclusions, () => {
  it.each([
    ['eslint:peer'],
    ['eslint-plugin-react>eslint:peer'],
    ['@scope/a>b:peer'],
    ['a@1>b:peer'],
    ['a>@scope/b:peer'],
    ['a@1||2>b.c:peer'],
    ['a>*:peer'],
  ])('excludes %s with a filter that matches exactly that key', (key) => {
    const filters = compileFilters(composeOverrideExclusions({ [key]: '1.0.0' }));

    expect(filters).toHaveLength(1);
    expect(filters[0]?.test(key)).toBe(true);
    expect(filters[0]?.test(`${key}x`)).toBe(false);
    expect(filters[0]?.test(`x${key}`)).toBe(false);
  });

  // taze splits every `--exclude` value on `,` before compiling it.
  it('writes a comma in a key without a literal comma', () => {
    const exclusion = composeOverrideExclusions({ 'a>b,c:peer': '1.0.0' });

    expect(exclusion).not.toContain(',');
    expect(compileFilters(exclusion)[0]?.test('a>b,c:peer')).toBe(true);
  });

  it.each([
    ['lodash'],
    ['@scope/pkg'],
    ['peer'],
    ['foo:peerish'],
    ['foo:prod'],
    ['foo:optional'],
    ['eslint-plugin-react>eslint'],
    ['a@1||2>b.c'],
  ])('does not exclude the non-peer key %s', (key) => {
    expect(composeOverrideExclusions({ [key]: '1.0.0' })).toBeUndefined();
  });

  it('joins the filters in declaration order and omits the non-peer keys', () => {
    const exclusion = composeOverrideExclusions({ 'b>c:peer': '>=1', lodash: '2', 'b>c': '1', 'a:peer': '>=17' });

    expect(exclusion).toBe('/^b>c:peer$/,/^a:peer$/');
  });

  it('returns undefined when there are no overrides', () => {
    expect(composeOverrideExclusions(undefined)).toBeUndefined();
    expect(composeOverrideExclusions({})).toBeUndefined();
  });
});

// region | Helpers

/** Compiles an `--exclude` value the way taze does for its `/regex/` filters. */
function compileFilters(exclusion: string | undefined): RegExp[] {
  return (exclusion ?? '').split(',').map((filter) => new RegExp(filter.slice(1, filter.lastIndexOf('/'))));
}

// endregion | Helpers
