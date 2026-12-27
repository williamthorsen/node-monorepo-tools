import path from 'node:path';

import { UserError } from '@williamthorsen/nmr-core';
import { createTempTree, type TempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { makeFixture } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it as baseIt } from 'vitest';

import { loadConfig, loadRootConfig, loadWorkspaceConfig } from '../config.ts';

const it = baseIt.extend(
  'tree',
  makeFixture(() => createTempTree({}, { prefix: 'nmr-config-' })),
);

describe(loadConfig, () => {
  it('returns empty config when config file does not exist', async ({ tree }) => {
    const config = await loadConfig(tree.dir);
    expect(config).toStrictEqual({});
  });

  it('returns empty config for a non-existent directory', async () => {
    const config = await loadConfig('/tmp/nonexistent-monorepo-root');
    expect(config).toStrictEqual({});
  });

  // The CLI boundary reads the class, not the message, to print a config error without a stack trace.
  it('rejects an invalid config as a UserError', async ({ tree }) => {
    writeConfig(tree, `export default { build: { extraIgnorePatterns: [7] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(UserError);
  });

  it('rejects a config that fails to parse as a UserError that names the file', async ({ tree }) => {
    writeConfig(tree, `export default { build: {`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(
      expect.objectContaining({
        message: expect.stringContaining(`Cannot load nmr config at ${tree.resolve('.config/nmr.config.ts')}`),
        name: 'UserError',
      }),
    );
  });

  it('loads build.extraIgnorePatterns', async ({ tree }) => {
    writeConfig(tree, `export default { build: { extraIgnorePatterns: ['**/fixtures/**'] } };`);

    const config = await loadConfig(tree.dir);

    expect(config.build).toStrictEqual({ extraIgnorePatterns: ['**/fixtures/**'] });
  });

  it('throws when build is not an object', async ({ tree }) => {
    writeConfig(tree, `export default { build: 'nope' };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow('`build` must be an object');
  });

  it('throws when build.extraIgnorePatterns is not an array of strings', async ({ tree }) => {
    writeConfig(tree, `export default { build: { extraIgnorePatterns: ['ok', 7] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow('`build.extraIgnorePatterns` must be a string[]');
  });

  it('throws naming an unrecognized top-level key and the recognized set', async ({ tree }) => {
    writeConfig(tree, `export default { bild: { extraIgnorePatterns: ['**/fixtures/**'] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(
      'unrecognized key `bild`. Recognized: `build`, `checkCache`, `delegate`, `fanOut`, `nodeVersionPin`, ' +
        '`output`, `rootScripts`, `selfHostedRunner`, `timeLimits`, `workspaceScripts`.',
    );
  });

  it('throws naming every unrecognized top-level key at once', async ({ tree }) => {
    writeConfig(tree, `export default { zeta: 1, alpha: 2 };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow('unrecognized keys `alpha`, `zeta`');
  });

  it('loads every checkCache field', async ({ tree }) => {
    writeConfig(
      tree,
      `export default { checkCache: { enabled: false, extraCommands: ['verify'], excludeCommands: ['test'] } };`,
    );

    const config = await loadConfig(tree.dir);

    expect(config.checkCache).toStrictEqual({
      enabled: false,
      excludeCommands: ['test'],
      extraCommands: ['verify'],
    });
  });

  it('throws when checkCache is not an object', async ({ tree }) => {
    writeConfig(tree, `export default { checkCache: true };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow('`checkCache` must be an object');
  });

  it('throws when checkCache.enabled is not a boolean', async ({ tree }) => {
    writeConfig(tree, `export default { checkCache: { enabled: 'no' } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow('`checkCache.enabled` must be a boolean');
  });

  it('throws when checkCache.extraCommands is not an array of strings', async ({ tree }) => {
    writeConfig(tree, `export default { checkCache: { extraCommands: ['ok', 7] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow('`checkCache.extraCommands` must be a string[]');
  });

  it('throws when checkCache.excludeCommands is not an array of strings', async ({ tree }) => {
    writeConfig(tree, `export default { checkCache: { excludeCommands: 'test' } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow('`checkCache.excludeCommands` must be a string[]');
  });

  it('throws naming an unrecognized checkCache subkey', async ({ tree }) => {
    // A misspelled subkey is a setting that nmr never reads, and the output of a cached run would not reveal it.
    writeConfig(tree, `export default { checkCache: { extraCommand: ['verify'] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(
      'unrecognized key `checkCache.extraCommand`. Recognized: `checkCache.enabled`, ' +
        '`checkCache.excludeCommands`, `checkCache.extraCommands`.',
    );
  });

  it('loads a composite script whose elements are command names', async ({ tree }) => {
    writeConfig(tree, `export default { rootScripts: { check: ['typecheck', '-q test'] } };`);

    const config = await loadConfig(tree.dir);

    expect(config.rootScripts).toStrictEqual({ check: ['typecheck', '-q test'] });
  });

  it('loads a composite script whose element declares what it does with trailing arguments', async ({ tree }) => {
    writeConfig(
      tree,
      `export default { rootScripts: { check: [{ run: 'typecheck', shouldDeclineArguments: true }, 'test'] } };`,
    );

    const config = await loadConfig(tree.dir);

    expect(config.rootScripts).toStrictEqual({ check: [{ run: 'typecheck', shouldDeclineArguments: true }, 'test'] });
  });

  it('loads a composite script whose element runs in the background', async ({ tree }) => {
    writeConfig(
      tree,
      `export default { rootScripts: { check: [{ run: 'lint', shouldRunInBackground: true }, 'test'] } };`,
    );

    const config = await loadConfig(tree.dir);

    expect(config.rootScripts).toStrictEqual({ check: [{ run: 'lint', shouldRunInBackground: true }, 'test'] });
  });

  it('throws naming the composite element and the token that puts it outside the grammar', async ({ tree }) => {
    writeConfig(tree, `export default { rootScripts: { check: ['build && echo done'] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(
      '`rootScripts.check` element `build && echo done` contains `&&`',
    );
  });

  it('holds a spec element to the same grammar as its bare string', async ({ tree }) => {
    writeConfig(tree, `export default { rootScripts: { check: [{ run: 'build && echo done' }] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(
      '`rootScripts.check` element `build && echo done` contains `&&`',
    );
  });

  it('throws naming the shape when an element is neither a string nor a spec', async ({ tree }) => {
    writeConfig(tree, `export default { rootScripts: { check: [{ command: 'typecheck' }] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow('`rootScripts` must be a Record<string, string | element[]>');
  });

  it('throws naming an unrecognized spec key, which would otherwise read as the default', async ({ tree }) => {
    writeConfig(tree, `export default { rootScripts: { check: [{ run: 'typecheck', shouldDeclineArgs: true }] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(
      'unrecognized key `rootScripts.check.shouldDeclineArgs`. Recognized: `rootScripts.check.run`, ' +
        '`rootScripts.check.shouldDeclineArguments`, `rootScripts.check.shouldRunInBackground`.',
    );
  });

  // The non-boolean value shows that the shape check lets the rename hint report a retired key.
  it.for(['true', 'false', `'yes'`])(
    'throws naming the replacement when a spec declares the renamed `declinesArgs: %s`',
    async (value, { tree }) => {
      writeConfig(tree, `export default { rootScripts: { check: [{ run: 'typecheck', declinesArgs: ${value} }] } };`);

      await expect(loadConfig(tree.dir)).rejects.toThrow(
        '`rootScripts.check.declinesArgs` was renamed to `rootScripts.check.shouldDeclineArguments`.',
      );
    },
  );

  it.for(['shouldDeclineArguments', 'shouldRunInBackground'])(
    'throws when a spec declares a non-boolean `%s`',
    async (key, { tree }) => {
      writeConfig(tree, `export default { rootScripts: { check: [{ run: 'typecheck', ${key}: 'yes' }] } };`);

      await expect(loadConfig(tree.dir)).rejects.toThrow('`rootScripts` must be a Record<string, string | element[]>');
    },
  );

  it('throws naming an unrecognized build subkey', async ({ tree }) => {
    writeConfig(tree, `export default { build: { extendIgnore: ['**/fixtures/**'] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(
      'unrecognized key `build.extendIgnore`. Recognized: `build.extraIgnorePatterns`.',
    );
  });

  it('loads every output field', async ({ tree }) => {
    writeConfig(tree, `export default { output: { commandVerbosity: 'quiet', extraAgentEnvVars: ['MY_CLI'] } };`);

    const config = await loadConfig(tree.dir);

    expect(config.output).toStrictEqual({ commandVerbosity: 'quiet', extraAgentEnvVars: ['MY_CLI'] });
  });

  it('throws when output is not an object', async ({ tree }) => {
    writeConfig(tree, `export default { output: 'quiet' };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow('`output` must be an object');
  });

  it.for([
    { scenario: 'a value that is not a verbosity level', value: `'silent'` },
    { scenario: 'a recognized value in the wrong case', value: `'QUIET'` },
    { scenario: 'a value that is not a string at all', value: '0' },
  ])('throws naming both accepted values given $scenario', async ({ value }, { tree }) => {
    writeConfig(tree, `export default { output: { commandVerbosity: ${value} } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(
      '`output.commandVerbosity` is `' + value.replaceAll(`'`, '') + '`, which is not one of: full, quiet',
    );
  });

  it('throws when output.extraAgentEnvVars is not an array of strings', async ({ tree }) => {
    writeConfig(tree, `export default { output: { extraAgentEnvVars: 'MY_CLI' } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow('`output.extraAgentEnvVars` must be a string[]');
  });

  it('throws naming an unrecognized output subkey', async ({ tree }) => {
    writeConfig(tree, `export default { output: { agentEnvVars: ['MY_CLI'] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(
      'unrecognized key `output.agentEnvVars`. Recognized: `output.commandVerbosity`, `output.extraAgentEnvVars`.',
    );
  });
});

describe(loadWorkspaceConfig, () => {
  it('returns an empty config when the package does not have a config file', async ({ tree }) => {
    await expect(loadWorkspaceConfig(tree.dir)).resolves.toStrictEqual({});
  });

  it('loads a config declaring build alone', async ({ tree }) => {
    writeConfig(tree, `export default { build: { extraIgnorePatterns: ['**/fixtures/**'] } };`);

    const config = await loadWorkspaceConfig(tree.dir);

    expect(config.build).toStrictEqual({ extraIgnorePatterns: ['**/fixtures/**'] });
  });

  it('throws naming every root-tier key that the package config declares', async ({ tree }) => {
    // Silently dropping these would leave the package running on settings that its own config appears to set.
    writeConfig(tree, `export default { rootScripts: { a: 'x' }, output: { commandVerbosity: 'quiet' }, build: {} };`);

    await expect(loadWorkspaceConfig(tree.dir)).rejects.toThrow('not output, rootScripts');
  });

  it('throws when the package config declares delegate, which only the root config accepts', async ({ tree }) => {
    writeConfig(tree, `export default { delegate: false };`);

    await expect(loadWorkspaceConfig(tree.dir)).rejects.toThrow(
      'not delegate. Move those keys to the monorepo-root config.',
    );
  });

  it('throws when the package config declares selfHostedRunner, which only the root config accepts', async ({
    tree,
  }) => {
    writeConfig(tree, `export default { selfHostedRunner: { exempt: 'x' } };`);

    await expect(loadWorkspaceConfig(tree.dir)).rejects.toThrow('not selfHostedRunner');
  });

  it('throws when the package config declares fanOut, which only the root config accepts', async ({ tree }) => {
    writeConfig(tree, `export default { fanOut: { extraSortedCommands: ['build'] } };`);

    await expect(loadWorkspaceConfig(tree.dir)).rejects.toThrow('not fanOut');
  });
});

describe(loadRootConfig, () => {
  it('returns an empty config when the root does not have a config file', async ({ tree }) => {
    await expect(loadRootConfig(tree.dir)).resolves.toStrictEqual({});
  });

  it('loads the script keys the root tier honors', async ({ tree }) => {
    writeConfig(tree, `export default { rootScripts: { a: 'x' }, workspaceScripts: { b: 'y' } };`);

    const config = await loadRootConfig(tree.dir);

    expect(config.rootScripts).toStrictEqual({ a: 'x' });
    expect(config.workspaceScripts).toStrictEqual({ b: 'y' });
  });

  it('loads output, which the root tier honors', async ({ tree }) => {
    writeConfig(tree, `export default { output: { commandVerbosity: 'quiet' } };`);

    const config = await loadRootConfig(tree.dir);

    expect(config.output).toStrictEqual({ commandVerbosity: 'quiet' });
  });

  it('loads checkCache, which the root tier honors', async ({ tree }) => {
    writeConfig(tree, `export default { checkCache: { excludeCommands: ['test:coverage'] } };`);

    const config = await loadRootConfig(tree.dir);

    expect(config.checkCache).toStrictEqual({ excludeCommands: ['test:coverage'] });
  });

  it('loads fanOut, which the root tier honors', async ({ tree }) => {
    writeConfig(tree, `export default { fanOut: { extraSortedCommands: ['typecheck'] } };`);

    const config = await loadRootConfig(tree.dir);

    expect(config.fanOut).toStrictEqual({ extraSortedCommands: ['typecheck'] });
  });

  it.for([
    ['is not an object', `true`, '`fanOut` must be an object'],
    ['declares an unrecognized subkey', `{ sortedCommands: [] }`, 'unrecognized key `fanOut.sortedCommands`'],
    ['lists a non-string', `{ extraSortedCommands: ['build', 7] }`, '`fanOut.extraSortedCommands` must be a string[]'],
  ])('throws when fanOut %s', async ([, value, message], { tree }) => {
    writeConfig(tree, `export default { fanOut: ${value} };`);

    await expect(loadRootConfig(tree.dir)).rejects.toThrow(message);
  });

  it('loads selfHostedRunner, which the root tier honors', async ({ tree }) => {
    writeConfig(tree, `export default { selfHostedRunner: { exempt: 'hosts the runners' } };`);

    const config = await loadRootConfig(tree.dir);

    expect(config.selfHostedRunner).toStrictEqual({ exempt: 'hosts the runners' });
  });

  it.for([
    ['is not an object', `true`, '`selfHostedRunner` must be an object'],
    ['declares an unrecognized subkey', `{ exempt: 'x', reason: 'y' }`, 'unrecognized key `selfHostedRunner.reason`'],
    ['omits exempt', `{}`, '`selfHostedRunner.exempt` must be a non-empty string'],
    ['declares an empty exempt', `{ exempt: '  ' }`, '`selfHostedRunner.exempt` must be a non-empty string'],
  ])('throws when selfHostedRunner %s', async ([, value, message], { tree }) => {
    writeConfig(tree, `export default { selfHostedRunner: ${value} };`);

    await expect(loadRootConfig(tree.dir)).rejects.toThrow(message);
  });

  it('loads delegate: false, which the root tier honors', async ({ tree }) => {
    writeConfig(tree, `export default { delegate: false };`);

    const config = await loadRootConfig(tree.dir);

    expect(config.delegate).toBe(false);
  });

  it.for([
    ['true', `true`],
    ['the user config shape', `{ hosts: ['imac2'], when: 'agent' }`],
    ['a host list', `'imac2'`],
  ])('throws naming the user config when delegate is %s', async ([, value], { tree }) => {
    writeConfig(tree, `export default { delegate: ${value} };`);

    await expect(loadRootConfig(tree.dir)).rejects.toThrow(
      `Invalid nmr config at ${path.join(tree.dir, '.config', 'nmr.config.ts')}: \`delegate\` accepts only \`false\`, ` +
        "which keeps the repo's checks on the machine that has the tree. Hosts and `when` belong in the user config, " +
        '`~/.config/nmr/config.ts`.',
    );
  });

  it('throws when the root config declares build, which only a package config accepts', async ({ tree }) => {
    writeConfig(tree, `export default { build: { extraIgnorePatterns: ['**/fixtures/**'] } };`);

    await expect(loadRootConfig(tree.dir)).rejects.toThrow(
      'honors checkCache, delegate, fanOut, nodeVersionPin, output, rootScripts, selfHostedRunner, timeLimits, ' +
        "workspaceScripts alone, not build. Move those keys to the package's own config.",
    );
  });
});

describe('timeLimits', () => {
  it('loads limits on commands that resolve', async ({ tree }) => {
    makeMonorepoRoot(tree);
    writeConfig(tree, `export default { timeLimits: { 'test:tool': 600, typecheck: 1.5 } };`);

    const config = await loadRootConfig(tree.dir);

    expect(config.timeLimits).toStrictEqual({ 'test:tool': 600, typecheck: 1.5 });
  });

  it.for([
    ['is not an object', `true`, '`timeLimits` must be an object'],
    ['sets a limit below 1', `{ test: 0.5 }`, '`timeLimits.test` must be a number of seconds, at least 1'],
    ['sets a negative limit', `{ test: -1 }`, '`timeLimits.test` must be a number of seconds, at least 1'],
    ['sets a non-number', `{ test: '10m' }`, '`timeLimits.test` must be a number of seconds, at least 1'],
    ['sets an infinite limit', `{ test: Infinity }`, '`timeLimits.test` must be a number of seconds, at least 1'],
    ['names a hook', `{ 'test:pre': 5 }`, '`timeLimits.test:pre` names a hook'],
    ['names a watch command', `{ 'test:watch': 5 }`, '`timeLimits.test:watch` names a watch command'],
    ['names a root watch command', `{ 'root:test:watch': 5 }`, '`timeLimits.root:test:watch` names a watch command'],
    ['names an unknown command', `{ nonesuch: 5 }`, '`timeLimits.nonesuch` does not name any command: `nonesuch`'],
  ])('throws when timeLimits %s', async ([, value, message], { tree }) => {
    makeMonorepoRoot(tree);
    writeConfig(tree, `export default { timeLimits: ${value} };`);

    await expect(loadRootConfig(tree.dir)).rejects.toThrow(message);
  });

  it('throws when a package config declares timeLimits', async ({ tree }) => {
    writeConfig(tree, `export default { timeLimits: { test: 5 } };`);

    await expect(loadWorkspaceConfig(tree.dir)).rejects.toThrow('a package config honors build alone');
  });
});

describe('self-referencing script entries', () => {
  it.for([
    { field: 'rootScripts', script: 'nmr build && rdy compile' },
    { field: 'rootScripts', script: 'nmr -w build && rdy compile' },
    { field: 'rootScripts', script: ['-w build', 'typecheck'] },
    { field: 'workspaceScripts', script: 'rdy compile && nmr build' },
    { field: 'workspaceScripts', script: 'nmr -R build && rdy compile' },
    { field: 'workspaceScripts', script: 'nmr -F core build && rdy compile' },
    { field: 'workspaceScripts', script: ['typecheck', 'build'] },
    { field: 'workspaceScripts', script: ['typecheck', '-R build'] },
  ])('rejects $field.build declared as $script', async ({ field, script }, { tree }) => {
    writeScripts(tree, field, { build: script });

    await expect(loadRootConfig(tree.dir)).rejects.toThrow(
      new RegExp(String.raw`\`${field}\.build\` re-invokes \`build\``),
    );
  });

  it.for([
    { field: 'rootScripts', script: ['-R build'] },
    { field: 'rootScripts', script: 'nmr -F core build && rdy compile' },
    { field: 'workspaceScripts', script: ['-w build'] },
    { field: 'workspaceScripts', script: 'nmr -w build && rdy compile' },
    { field: 'workspaceScripts', script: ['compile', '-R build:post'] },
  ])(
    'loads $field.build declared as $script, which leaves the scope that declares it',
    async ({ field, script }, { tree }) => {
      writeScripts(tree, field, { build: script });

      await expect(loadRootConfig(tree.dir)).resolves.toStrictEqual({ [field]: { build: script } });
    },
  );

  it.for([
    {
      expectedRemedy: "Delete the entry: nmr's own `build` then runs.",
      field: 'workspaceScripts',
      key: 'build',
      renderedScript: '[build]',
      scenario: 'a sole self-reference under a key that the defaults define',
      scripts: { build: ['build'] },
    },
    {
      expectedRemedy: 'Delete the entry and move the steps that it adds to a `build:pre` or `build:post` script.',
      field: 'workspaceScripts',
      key: 'build',
      renderedScript: 'nmr build && rdy compile',
      scenario: 'a chained self-reference under a key that the defaults define',
      scripts: { build: 'nmr build && rdy compile' },
    },
    {
      expectedRemedy: 'Delete the entry.',
      field: 'workspaceScripts',
      key: 'probe',
      renderedScript: 'nmr probe',
      scenario: 'a sole self-reference under a key that only the config defines',
      scripts: { probe: 'nmr probe' },
    },
    {
      expectedRemedy: 'Delete the re-invocation: `probe` runs the steps beside it.',
      field: 'workspaceScripts',
      key: 'probe',
      renderedScript: '[probe, lint]',
      scenario: 'a chained self-reference under a key that only the config defines',
      scripts: { probe: ['probe', 'lint'] },
    },
    {
      expectedRemedy: 'Delete the re-invocation: `build:post` runs the steps beside it.',
      field: 'workspaceScripts',
      key: 'build:post',
      renderedScript: 'nmr build:post && rdy compile',
      scenario: 'a chained self-reference under a hook key',
      scripts: { 'build:post': 'nmr build:post && rdy compile' },
    },
    {
      expectedRemedy: 'Delete the entry and move the steps that it adds to a `ci:pre` or `ci:post` script.',
      field: 'rootScripts',
      key: 'ci',
      renderedScript: 'nmr ci && rdy compile',
      scenario: 'a chained self-reference under a key that the root defaults alone define',
      scripts: { ci: 'nmr ci && rdy compile' },
    },
    {
      expectedRemedy: 'Delete the re-invocation: `ci` runs the steps beside it.',
      field: 'workspaceScripts',
      key: 'ci',
      renderedScript: 'nmr ci && rdy compile',
      scenario: 'a chained self-reference under a key that only the root defaults define',
      scripts: { ci: 'nmr ci && rdy compile' },
    },
  ])('names the edit for $scenario', async ({ expectedRemedy, field, key, renderedScript, scripts }, { tree }) => {
    writeScripts(tree, field, scripts);

    await expect(loadRootConfig(tree.dir)).rejects.toThrow(
      new UserError(
        `Invalid nmr config at ${path.join(tree.dir, '.config/nmr.config.ts')}: ` +
          `\`${field}.${key}\` re-invokes \`${key}\` (\`${renderedScript}\`), ` +
          `which would re-enter nmr without bound. ${expectedRemedy}`,
      ),
    );
  });

  it('quotes a value written across lines on one line', async ({ tree }) => {
    writeScripts(tree, 'workspaceScripts', { build: 'nmr build\nrdy compile' });

    await expect(loadRootConfig(tree.dir)).rejects.toThrow('(`nmr build\\nrdy compile`)');
  });

  // A package config cannot declare scripts at all, which is the message that names the real mistake.
  it('leaves a package config declaring a self-reference to the tier-key rejection', async ({ tree }) => {
    writeScripts(tree, 'workspaceScripts', { build: ['build'] });

    await expect(loadWorkspaceConfig(tree.dir)).rejects.toThrow('Move those keys to the monorepo-root config.');
  });
});

describe('config command-name resolution', () => {
  it('accepts a name declared by the repo config', async ({ tree }) => {
    makeMonorepoRoot(tree);
    writeConfig(
      tree,
      `export default { rootScripts: { 'verify:contracts': 'node verify.js' }, ` +
        `checkCache: { extraCommands: ['verify:contracts'] } };`,
    );

    const config = await loadConfig(tree.dir);

    expect(config.checkCache).toStrictEqual({ extraCommands: ['verify:contracts'] });
  });

  it('accepts a name that only a package.json declares', async ({ tree }) => {
    makeMonorepoRoot(tree);
    writePackage(tree, 'core', { 'verify:contracts': 'node verify.js' });
    writeConfig(tree, `export default { checkCache: { extraCommands: ['verify:contracts'] } };`);

    const config = await loadConfig(tree.dir);

    expect(config.checkCache).toStrictEqual({ extraCommands: ['verify:contracts'] });
  });

  it('rejects an extraCommands name that does not match any command', async ({ tree }) => {
    makeMonorepoRoot(tree);
    writeConfig(tree, `export default { checkCache: { extraCommands: ['nonesuch-command'] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(
      '`checkCache.extraCommands` does not name any command: `nonesuch-command`',
    );
  });

  it('rejects an excludeCommands name that does not match any command', async ({ tree }) => {
    makeMonorepoRoot(tree);
    writeConfig(tree, `export default { checkCache: { excludeCommands: ['nonesuch-command'] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(
      '`checkCache.excludeCommands` does not name any command: `nonesuch-command`',
    );
  });

  // A sweep would slow every invocation, so a config that needs none must not trigger one. The probe is a
  // directory at the manifest's path: reading it fails outright, and because the sweep does not swallow a failed
  // read, a sweep would fail with `EISDIR`.
  it('does not read any package.json while every name resolves', async ({ tree }) => {
    makeMonorepoRoot(tree);
    tree.write('packages/core/package.json/placeholder', '');
    writeConfig(tree, `export default { checkCache: { extraCommands: ['typecheck'] } };`);

    const config = await loadConfig(tree.dir);

    expect(config.checkCache).toStrictEqual({ extraCommands: ['typecheck'] });
  });

  // The config load sweeps a manifest only to resolve the config's names. A malformed manifest elsewhere in the
  // workspace must not stand in for the answer that the reader asked for.
  it('rejects an unresolvable name past a manifest whose content does not parse', async ({ tree }) => {
    makeMonorepoRoot(tree);
    tree.write('packages/core/package.json', '{ not json');
    writeConfig(tree, `export default { checkCache: { extraCommands: ['nonesuch-command'] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(
      '`checkCache.extraCommands` does not name any command: `nonesuch-command`',
    );
  });

  // The unreadable path is a fault in the checkout, which nothing else in a config load would report.
  it('propagates a package manifest that cannot be read at all', async ({ tree }) => {
    makeMonorepoRoot(tree);
    tree.write('packages/core/package.json/placeholder', '');
    writeConfig(tree, `export default { checkCache: { extraCommands: ['nonesuch-command'] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow('EISDIR');
  });

  it('rejects a hook name, which the gate never consults', async ({ tree }) => {
    makeMonorepoRoot(tree);
    writeConfig(tree, `export default { checkCache: { extraCommands: ['check:strict:post'] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(
      '`checkCache.extraCommands` names the hook `check:strict:post`, which is never gated on its own',
    );
  });

  it('rejects an extraSortedCommands name that does not match any command', async ({ tree }) => {
    makeMonorepoRoot(tree);
    writeConfig(tree, `export default { fanOut: { extraSortedCommands: ['nonesuch-command'] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(
      '`fanOut.extraSortedCommands` does not name any command: `nonesuch-command`',
    );
  });

  it('accepts an extraSortedCommands name that only a package.json declares', async ({ tree }) => {
    makeMonorepoRoot(tree);
    writePackage(tree, 'core', { 'generate:types': 'node generate.js' });
    writeConfig(tree, `export default { fanOut: { extraSortedCommands: ['generate:types'] } };`);

    const config = await loadConfig(tree.dir);

    expect(config.fanOut).toStrictEqual({ extraSortedCommands: ['generate:types'] });
  });

  it('names the closest command in the rejection', async ({ tree }) => {
    makeMonorepoRoot(tree);
    writeConfig(tree, `export default { checkCache: { extraCommands: ['typechek'] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow('`typechek`. Did you mean `typecheck`?');
  });

  it('does not offer a suggestion for a name that is not close to any command', async ({ tree }) => {
    makeMonorepoRoot(tree);
    writeConfig(tree, `export default { checkCache: { extraCommands: ['zzzzzzzzzzzzzzzzzzzz'] } };`);

    await expect(loadConfig(tree.dir)).rejects.toThrow(/`zzzzzzzzzzzzzzzzzzzz`\.$/);
  });

  // `checkCache` belongs to the root tier, and naming its misplacement helps more than naming a name that it lists.
  it('leaves a package config to the tier check, whose rejection is the accurate one', async ({ tree }) => {
    writeConfig(tree, `export default { checkCache: { extraCommands: ['nonesuch-command'] } };`);

    await expect(loadWorkspaceConfig(tree.dir)).rejects.toThrow('honors build alone, not checkCache');
  });
});

// region | Helpers

/** Turns the tree into a monorepo root, the only tier at which config command names are resolved. */
function makeMonorepoRoot(tree: TempTree): void {
  tree.write('pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
}

/** Writes a config file into the tree's `.config/nmr.config.ts`. */
function writeConfig(tree: TempTree, source: string): void {
  tree.write('.config/nmr.config.ts', source);
}

/** Writes a workspace package declaring the given `package.json` scripts. */
function writePackage(tree: TempTree, name: string, scripts: Record<string, string>): void {
  tree.write(`packages/${name}/package.json`, JSON.stringify({ name, scripts }));
}

/** Writes a config declaring `scripts` under `field`. */
function writeScripts(tree: TempTree, field: string, scripts: Record<string, unknown>): void {
  writeConfig(tree, `export default { ${field}: ${JSON.stringify(scripts)} };`);
}

// endregion | Helpers
