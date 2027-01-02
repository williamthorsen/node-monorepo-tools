import { describe, expect, it } from 'vitest';

import { describeProcessFailure } from '../describeProcessFailure.ts';

describe(describeProcessFailure, () => {
  it('returns the first line of a captured stderr string', () => {
    const error = Object.assign(new Error('Command failed'), { stderr: 'gh: Bad credentials\nmore\n' });

    expect(describeProcessFailure(error)).toBe('gh: Bad credentials');
  });

  it('reads a captured stderr buffer', () => {
    const error = Object.assign(new Error('Command failed'), { stderr: Buffer.from('  offline\n') });

    expect(describeProcessFailure(error)).toBe('offline');
  });

  it("falls back to the error's description when stderr is empty or absent", () => {
    expect(describeProcessFailure(Object.assign(new Error('spawn gh ENOENT'), { stderr: '' }))).toBe('spawn gh ENOENT');
    expect(describeProcessFailure('not an error')).toBe('not an error');
  });
});
