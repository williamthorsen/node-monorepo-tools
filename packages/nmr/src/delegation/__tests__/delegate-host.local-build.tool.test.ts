import fs from 'node:fs';
import { PassThrough } from 'node:stream';

import { createTempTree, type TempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { beforeEach, describe, expect, it } from 'vitest';

import { OUTPUT_STYLE_ENV_VAR } from '../../output-style.ts';
import { runCli } from '../../runCli.ts';
import { initRepo } from '../../test-utils/initRepo.ts';
import { createFakeRemote, type FakeRemote } from '../test-utils/createFakeRemote.ts';

describe('a delegated command whose chain builds', () => {
  let workspace: TempTree;
  let remote: FakeRemote;
  let repo: string;

  beforeEach(() => {
    workspace = disposeOnTestFinished(createTempTree({}, { prefix: 'nmr-delegate-build-' }));
    remote = createFakeRemote(workspace);
    const rootScripts = { ci: ['build', 'test'], test: 'echo ran-here' };
    workspace.writeAll({
      'repo/.config/nmr.config.ts': `export default ${JSON.stringify({ rootScripts })};\n`,
      'repo/.gitignore': 'node_modules/\n',
      // The install fingerprint that the gate reads; without it, the cache does not apply.
      'repo/node_modules/.modules.yaml': 'hoistPattern:\n  - "types"\n',
      'repo/node_modules/.pnpm/lock.yaml': 'lockfileVersion: "9.0"\n',
      'repo/package.json': '{ "name": "repo", "private": true }\n',
      'repo/pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
      'repo/tools/README.md': 'A directory below the root.\n',
    });
    // The local build reaches nmr through the root's bins, which the run puts ahead of `PATH`.
    const shim = workspace.write(
      'repo/node_modules/.bin/nmr',
      `#!/bin/sh\necho "$PWD $*" >> ${workspace.resolve('local-build.log')}\nexit "\${FAKE_LOCAL_BUILD_STATUS:-0}"\n`,
    );
    // `node:fs`, because the tree's write does not take a mode and the shim has to be executable.
    fs.chmodSync(shim, 0o755);
    repo = fs.realpathSync(workspace.resolve('repo'));
    initRepo(repo);
  });

  it('builds here, from the monorepo root and undelegated, before the host runs it', async () => {
    const result = await runNmr(['--delegate-to', 'box', 'ci'], {}, `${repo}/tools`);

    expect(result.exitCode).toBe(0);
    expect(readLocalBuilds()).toStrictEqual([`${repo} --no-delegate build`]);
    expect(countRemoteRuns()).toBe(1);
  });

  it('builds here before recalling a pass that the host earned', async () => {
    await runNmr(['--delegate-to', 'box', 'ci']);

    const result = await runNmr(['--delegate-to', 'box', 'ci']);

    expect(result.stdout).toMatch(/^SKIP repo: ci: passed .* ago on box/m);
    expect(readLocalBuilds()).toHaveLength(2);
    expect(countRemoteRuns()).toBe(1);
  });

  it('fails without contacting the host when the local build fails', async () => {
    const result = await runNmr(['--delegate-to', 'box', 'ci'], { FAKE_LOCAL_BUILD_STATUS: '3' });

    expect(result.exitCode).toBe(3);
    expect(result.stdout).toMatch(/^FAIL repo: ci: failed in .* \(exit 3\)$/m);
    expect(remote.readSshLog()).toStrictEqual([]);
  });

  it('does not build here for a delegated command whose chain does not build', async () => {
    const result = await runNmr(['--delegate-to', 'box', 'test']);

    expect(result.exitCode).toBe(0);
    expect(readLocalBuilds()).toStrictEqual([]);
  });

  it('does not build ahead of the chain when the command runs here', async () => {
    const result = await runNmr(['--no-delegate', 'ci']);

    expect(result.exitCode).toBe(0);
    expect(readLocalBuilds()).toStrictEqual([`${repo} build`]);
  });

  /** Counts the host's runs of the command, which the fake `pnpm` logs one `args=` line each. */
  function countRemoteRuns(): number {
    return remote.readPnpmLog().filter((line) => line.startsWith('args=')).length;
  }

  /** Reads each build that the local `nmr` shim ran, as its working directory and arguments. */
  function readLocalBuilds(): string[] {
    if (!workspace.exists('local-build.log')) {
      return [];
    }
    return workspace
      .read('local-build.log')
      .split('\n')
      .filter((line) => line.endsWith(' build'));
  }

  /** Runs the CLI in-process, with `ssh` and `pnpm` resolving to the fakes and plain output. */
  async function runNmr(args: string[], extraEnv: Record<string, string> = {}, cwd = repo) {
    const stdout = captureStream();
    const stderr = captureStream();

    const { exitCode } = await runCli({
      args,
      cwd,
      env: remote.buildEnv({ [OUTPUT_STYLE_ENV_VAR]: 'plain', ...extraEnv }),
      stderr: stderr.stream,
      stdout: stdout.stream,
    });

    return { exitCode, stderr: stderr.read(), stdout: stdout.read() };
  }
});

// region | Helpers

/** Returns a writable stream and a reader of everything written to it. */
function captureStream(): { read: () => string; stream: PassThrough } {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => {
    chunks.push(chunk);
  });

  return { read: () => Buffer.concat(chunks).toString('utf8'), stream };
}

// endregion | Helpers
