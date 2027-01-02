import { describe, expect, it } from 'vitest';

import { formatWorkflowWarning } from '../formatWorkflowWarning.ts';

describe(formatWorkflowWarning, () => {
  it('formats a warning command with a title', () => {
    expect(formatWorkflowWarning('No GitHub Release', 'core-v1.0.0: no entry')).toBe(
      '::warning title=No GitHub Release::core-v1.0.0: no entry',
    );
  });

  it('escapes percent signs and line breaks in the message', () => {
    expect(formatWorkflowWarning('T', '100%\r\ndone')).toBe('::warning title=T::100%25%0D%0Adone');
  });

  it('escapes colons and commas in the title', () => {
    expect(formatWorkflowWarning('a: b, c', 'm')).toBe('::warning title=a%3A b%2C c::m');
  });
});
