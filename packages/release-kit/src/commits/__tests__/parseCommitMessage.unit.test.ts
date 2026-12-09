import { describe, expect, it } from 'vitest';

import type { WorkTypeConfig } from '../../types.ts';
import { parseCommitMessage } from '../parseCommitMessage.ts';
import { workTypes } from '../test-utils/workTypes.ts';

describe(parseCommitMessage, () => {
  it('parses a simple "type: description" message', () => {
    const result = parseCommitMessage('feat: add login page', 'abc123', workTypes);
    expect(result).toStrictEqual({
      message: 'feat: add login page',
      hash: 'abc123',
      type: 'feat',
      description: 'add login page',
      breaking: false,
    });
  });

  it('parses a "scope|type: description" message', () => {
    const result = parseCommitMessage('web|fix: resolve navbar bug', 'def456', workTypes);
    expect(result).toStrictEqual({
      message: 'web|fix: resolve navbar bug',
      hash: 'def456',
      type: 'fix',
      description: 'resolve navbar bug',
      scope: 'web',
      breaking: false,
    });
  });

  it('parses a "*|type: description" message as not naming a scope, because `*` is the scope that spans every workspace', () => {
    const message = '#64 *|fix: Add repository field to package manifests';
    const result = parseCommitMessage(message, 'stu901', workTypes);
    expect(result).toStrictEqual({
      message,
      hash: 'stu901',
      type: 'fix',
      description: 'Add repository field to package manifests',
      breaking: false,
    });
  });

  it('resolves an alias to its canonical type', () => {
    const result = parseCommitMessage('feature: new dashboard', 'ghi789', workTypes);
    expect(result).toStrictEqual({
      message: 'feature: new dashboard',
      hash: 'ghi789',
      type: 'feat',
      description: 'new dashboard',
      breaking: false,
    });
  });

  it('resolves an alias in scope|type format', () => {
    const result = parseCommitMessage('api|bugfix: fix timeout', 'jkl012', workTypes);
    expect(result).toStrictEqual({
      message: 'api|bugfix: fix timeout',
      hash: 'jkl012',
      type: 'fix',
      description: 'fix timeout',
      scope: 'api',
      breaking: false,
    });
  });

  it('detects a breaking change via ! marker', () => {
    const result = parseCommitMessage('feat!: redesign API', 'mno345', workTypes);
    expect(result).toBeDefined();
    expect(result?.breaking).toBe(true);
  });

  it('detects a breaking change via BREAKING CHANGE in message', () => {
    const result = parseCommitMessage('feat: new API BREAKING CHANGE: removed old endpoint', 'pqr678', workTypes);
    expect(result).toBeDefined();
    expect(result?.breaking).toBe(true);
  });

  it('returns undefined for an unrecognized type', () => {
    const result = parseCommitMessage('unknown: some change', 'stu901', workTypes);
    expect(result).toBeUndefined();
  });

  it('returns undefined for a message without a type prefix', () => {
    const result = parseCommitMessage('just a plain message', 'vwx234', workTypes);
    expect(result).toBeUndefined();
  });

  it('returns undefined for an empty message', () => {
    const result = parseCommitMessage('', 'yz5678', workTypes);
    expect(result).toBeUndefined();
  });

  it('handles doc alias', () => {
    const result = parseCommitMessage('doc: update README', 'abc999', workTypes);
    expect(result).toStrictEqual({
      message: 'doc: update README',
      hash: 'abc999',
      type: 'docs',
      description: 'update README',
      breaking: false,
    });
  });

  it('resolves an uppercase type to its canonical lowercase form', () => {
    const result = parseCommitMessage('FEAT: add login', 'upper1', workTypes);
    expect(result).toStrictEqual({
      message: 'FEAT: add login',
      hash: 'upper1',
      type: 'feat',
      description: 'add login',
      breaking: false,
    });
  });

  it('resolves a mixed-case alias to its canonical type', () => {
    const result = parseCommitMessage('Feature: new dashboard', 'upper2', workTypes);
    expect(result).toStrictEqual({
      message: 'Feature: new dashboard',
      hash: 'upper2',
      type: 'feat',
      description: 'new dashboard',
      breaking: false,
    });
  });

  it('parses a scope prefix combined with a breaking change marker', () => {
    const result = parseCommitMessage('api|feat!: redesign endpoint', 'combo1', workTypes);
    expect(result).toStrictEqual({
      message: 'api|feat!: redesign endpoint',
      hash: 'combo1',
      type: 'feat',
      description: 'redesign endpoint',
      scope: 'api',
      breaking: true,
    });
  });

  describe('ticket-prefix stripping', () => {
    it('strips the ## synthetic prefix before parsing', () => {
      const result = parseCommitMessage('## feat: add quick utility', 'sp1', workTypes);
      expect(result).toStrictEqual({
        message: '## feat: add quick utility',
        hash: 'sp1',
        type: 'feat',
        description: 'add quick utility',
        breaking: false,
      });
    });

    it('strips the ## prefix with scope|type format', () => {
      const result = parseCommitMessage('## web|fix: patch layout', 'sp2', workTypes);
      expect(result).toStrictEqual({
        message: '## web|fix: patch layout',
        hash: 'sp2',
        type: 'fix',
        description: 'patch layout',
        breaking: false,
        scope: 'web',
      });
    });

    it('strips a GitHub-style ticket prefix before parsing', () => {
      const result = parseCommitMessage('#8 feat: add thing', 'tp1', workTypes);
      expect(result).toStrictEqual({
        message: '#8 feat: add thing',
        hash: 'tp1',
        type: 'feat',
        description: 'add thing',
        breaking: false,
      });
    });

    it('strips a Jira-style ticket prefix before parsing', () => {
      const result = parseCommitMessage('TOOL-123 fix: resolve bug', 'tp2', workTypes);
      expect(result).toStrictEqual({
        message: 'TOOL-123 fix: resolve bug',
        hash: 'tp2',
        type: 'fix',
        description: 'resolve bug',
        breaking: false,
      });
    });

    it('strips a ticket prefix with scope|type format', () => {
      const result = parseCommitMessage('#8 web|feat: add thing', 'tp3', workTypes);
      expect(result).toStrictEqual({
        message: '#8 web|feat: add thing',
        hash: 'tp3',
        type: 'feat',
        description: 'add thing',
        scope: 'web',
        breaking: false,
      });
    });

    it('preserves the original message including prefix in the result', () => {
      const result = parseCommitMessage('#42 docs: update guide', 'tp4', workTypes);
      expect(result?.message).toBe('#42 docs: update guide');
    });

    it('strips a GitHub-style sub-ticket prefix with hyphen separator', () => {
      const result = parseCommitMessage('#123-1 feat: add thing', 'tp6', workTypes);
      expect(result).toStrictEqual({
        message: '#123-1 feat: add thing',
        hash: 'tp6',
        type: 'feat',
        description: 'add thing',
        breaking: false,
      });
    });

    it('strips a GitHub-style sub-ticket prefix with dot separator', () => {
      const result = parseCommitMessage('#123.2 fix: resolve bug', 'tp7', workTypes);
      expect(result).toStrictEqual({
        message: '#123.2 fix: resolve bug',
        hash: 'tp7',
        type: 'fix',
        description: 'resolve bug',
        breaking: false,
      });
    });

    it('strips a sub-ticket prefix with scope|type format', () => {
      const result = parseCommitMessage('#42-3 web|feat: add dashboard', 'tp8', workTypes);
      expect(result).toStrictEqual({
        message: '#42-3 web|feat: add dashboard',
        hash: 'tp8',
        type: 'feat',
        description: 'add dashboard',
        scope: 'web',
        breaking: false,
      });
    });

    it('does not strip patterns that are not at the start of the message', () => {
      const result = parseCommitMessage('feat: close #8 issue', 'tp5', workTypes);
      expect(result).toStrictEqual({
        message: 'feat: close #8 issue',
        hash: 'tp5',
        type: 'feat',
        description: 'close #8 issue',
        breaking: false,
      });
    });
  });

  describe('conventional commit format: "type(scope): description"', () => {
    it('parses a "type(scope): description" message', () => {
      const result = parseCommitMessage('fix(parser): handle edge case', 'cc1', workTypes);
      expect(result).toStrictEqual({
        message: 'fix(parser): handle edge case',
        hash: 'cc1',
        type: 'fix',
        description: 'handle edge case',
        scope: 'parser',
        breaking: false,
      });
    });

    it('parses a breaking change with parenthesized scope', () => {
      const result = parseCommitMessage('feat(api)!: redesign endpoint', 'cc2', workTypes);
      expect(result).toStrictEqual({
        message: 'feat(api)!: redesign endpoint',
        hash: 'cc2',
        type: 'feat',
        description: 'redesign endpoint',
        scope: 'api',
        breaking: true,
      });
    });

    it('resolves an alias with parenthesized scope', () => {
      const result = parseCommitMessage('feature(web): add dashboard', 'cc3', workTypes);
      expect(result).toStrictEqual({
        message: 'feature(web): add dashboard',
        hash: 'cc3',
        type: 'feat',
        description: 'add dashboard',
        scope: 'web',
        breaking: false,
      });
    });

    it('strips a ticket prefix with conventional format', () => {
      const result = parseCommitMessage('#42 fix(core): patch null check', 'cc4', workTypes);
      expect(result).toStrictEqual({
        message: '#42 fix(core): patch null check',
        hash: 'cc4',
        type: 'fix',
        description: 'patch null check',
        scope: 'core',
        breaking: false,
      });
    });

    it('resolves scope aliases in conventional format', () => {
      const aliases: Record<string, string> = { api: 'backend-api' };
      const result = parseCommitMessage('fix(api): fix timeout', 'cc5', workTypes, { scopeAliases: aliases });
      expect(result).toStrictEqual({
        message: 'fix(api): fix timeout',
        hash: 'cc5',
        type: 'fix',
        description: 'fix timeout',
        scope: 'backend-api',
        breaking: false,
      });
    });
  });

  describe('subject forms outside the grammar', () => {
    it.each([
      ['a pipe scope combined with a parenthesized scope', 'web|feat(other): add thing'],
      ['no space after the colon', 'feat:add thing'],
      ['no title', 'feat: '],
    ])('returns undefined for %s', (_label, message) => {
      expect(parseCommitMessage(message, 'form1', workTypes)).toBeUndefined();
    });
  });

  describe('configured work types', () => {
    it('resolves a type and alias that only the config declares', () => {
      const customWorkTypes: Record<string, WorkTypeConfig> = {
        ...workTypes,
        chore: { header: 'Chores', aliases: ['misc'] },
      };

      expect(parseCommitMessage('api|misc: tidy', 'cfg1', customWorkTypes)).toStrictEqual({
        message: 'api|misc: tidy',
        hash: 'cfg1',
        type: 'chore',
        description: 'tidy',
        scope: 'api',
        breaking: false,
      });
    });
  });

  describe('scope alias resolution', () => {
    const aliases: Record<string, string> = {
      api: 'backend-api',
      web: 'frontend-web',
    };

    it('resolves a scope alias to its canonical name', () => {
      const result = parseCommitMessage('api|fix: fix timeout', 'ws1', workTypes, { scopeAliases: aliases });
      expect(result).toStrictEqual({
        message: 'api|fix: fix timeout',
        hash: 'ws1',
        type: 'fix',
        description: 'fix timeout',
        scope: 'backend-api',
        breaking: false,
      });
    });

    it('passes through an unknown scope unchanged', () => {
      const result = parseCommitMessage('mobile|feat: add splash screen', 'ws2', workTypes, { scopeAliases: aliases });
      expect(result).toStrictEqual({
        message: 'mobile|feat: add splash screen',
        hash: 'ws2',
        type: 'feat',
        description: 'add splash screen',
        scope: 'mobile',
        breaking: false,
      });
    });

    it('does not resolve scope aliases when the caller does not provide an alias map', () => {
      const result = parseCommitMessage('api|fix: fix timeout', 'ws3', workTypes);
      expect(result).toStrictEqual({
        message: 'api|fix: fix timeout',
        hash: 'ws3',
        type: 'fix',
        description: 'fix timeout',
        scope: 'api',
        breaking: false,
      });
    });

    it('resolves scope alias with breaking change marker', () => {
      const result = parseCommitMessage('web|feat!: redesign layout', 'ws4', workTypes, { scopeAliases: aliases });
      expect(result).toStrictEqual({
        message: 'web|feat!: redesign layout',
        hash: 'ws4',
        type: 'feat',
        description: 'redesign layout',
        scope: 'frontend-web',
        breaking: true,
      });
    });
  });
});
