import { UserError } from '@williamthorsen/nmr-core';
import { captureError } from '@williamthorsen/toolbelt.testing';
import { silenceConsole } from '@williamthorsen/toolbelt.vitest';
import { beforeEach, describe, expect, it } from 'vitest';

import { PublishCommandError } from '../../clients/package-manager/package-manager.ts';
import type { ResolvedTag } from '../../tags/resolveReleaseTags.ts';
import { type FakePackageManagerCli, makeFakePackageManagerCli } from '../../test-utils/makeFakePackageManagerCli.ts';
import { publishPackage } from '../publishPackage.ts';

describe(publishPackage, () => {
  let cli: FakePackageManagerCli;

  beforeEach(() => {
    cli = makeFakePackageManagerCli();
  });

  const singleTag: ResolvedTag = { tag: 'v1.0.0', kind: 'package', dir: '.', workspacePath: '.', isPublishable: true };

  it('runs npm publish from the correct directory', async () => {
    using _silencedConsole = silenceConsole(['info']);
    await publishPackage(singleTag, 'npm', { isDryRun: false, shouldGenerateProvenance: false }, cli);

    expect(cli.publish).toHaveBeenCalledExactlyOnceWith('npm', ['publish'], '.');
  });

  it('runs pnpm publish from the correct directory with --no-git-checks always emitted', async () => {
    using _silencedConsole = silenceConsole(['info']);
    const tag: ResolvedTag = {
      tag: 'core-v1.3.0',
      kind: 'package',
      dir: 'core',
      workspacePath: 'packages/core',
      isPublishable: true,
    };

    await publishPackage(tag, 'pnpm', { isDryRun: false, shouldGenerateProvenance: false }, cli);

    expect(cli.publish).toHaveBeenCalledExactlyOnceWith('pnpm', ['publish', '--no-git-checks'], 'packages/core');
  });

  it('forwards --dry-run flag for npm', async () => {
    using _silencedConsole = silenceConsole(['info']);
    await publishPackage(singleTag, 'npm', { isDryRun: true, shouldGenerateProvenance: false }, cli);

    expect(cli.publish).toHaveBeenCalledExactlyOnceWith('npm', ['publish', '--dry-run'], '.');
  });

  it('does not emit --no-git-checks for npm', async () => {
    using _silencedConsole = silenceConsole(['info']);
    await publishPackage(singleTag, 'npm', { isDryRun: false, shouldGenerateProvenance: false }, cli);

    expect(cli.publish).toHaveBeenCalledExactlyOnceWith('npm', ['publish'], '.');
  });

  it('does not emit --no-git-checks for yarn', async () => {
    using _silencedConsole = silenceConsole(['info']);
    await publishPackage(singleTag, 'yarn', { isDryRun: false, shouldGenerateProvenance: false }, cli);

    expect(cli.publish).toHaveBeenCalledExactlyOnceWith('yarn', ['publish'], '.');
  });

  it('runs yarn npm publish for yarn-berry', async () => {
    using _silencedConsole = silenceConsole(['info']);
    await publishPackage(singleTag, 'yarn-berry', { isDryRun: false, shouldGenerateProvenance: false }, cli);

    expect(cli.publish).toHaveBeenCalledExactlyOnceWith('yarn', ['npm', 'publish'], '.');
  });

  it('forwards --dry-run for yarn-berry', async () => {
    using _silencedConsole = silenceConsole(['info']);
    await publishPackage(singleTag, 'yarn-berry', { isDryRun: true, shouldGenerateProvenance: false }, cli);

    expect(cli.publish).toHaveBeenCalledExactlyOnceWith('yarn', ['npm', 'publish', '--dry-run'], '.');
  });

  it('does not emit --no-git-checks for yarn-berry', async () => {
    using _silencedConsole = silenceConsole(['info']);
    await publishPackage(singleTag, 'yarn-berry', { isDryRun: false, shouldGenerateProvenance: false }, cli);

    expect(cli.publish).toHaveBeenCalledExactlyOnceWith('yarn', ['npm', 'publish'], '.');
  });

  it('forwards --dry-run alongside --no-git-checks for pnpm', async () => {
    using _silencedConsole = silenceConsole(['info']);
    await publishPackage(singleTag, 'pnpm', { isDryRun: true, shouldGenerateProvenance: false }, cli);

    expect(cli.publish).toHaveBeenCalledExactlyOnceWith('pnpm', ['publish', '--dry-run', '--no-git-checks'], '.');
  });

  it('forwards --provenance for npm', async () => {
    using _silencedConsole = silenceConsole(['info']);
    await publishPackage(singleTag, 'npm', { isDryRun: false, shouldGenerateProvenance: true }, cli);

    expect(cli.publish).toHaveBeenCalledExactlyOnceWith('npm', ['publish', '--provenance'], '.');
  });

  it('forwards --provenance for pnpm alongside --no-git-checks', async () => {
    using _silencedConsole = silenceConsole(['info']);
    await publishPackage(singleTag, 'pnpm', { isDryRun: false, shouldGenerateProvenance: true }, cli);

    expect(cli.publish).toHaveBeenCalledExactlyOnceWith('pnpm', ['publish', '--no-git-checks', '--provenance'], '.');
  });

  it('forwards --provenance for yarn-berry', async () => {
    using _silencedConsole = silenceConsole(['info']);
    await publishPackage(singleTag, 'yarn-berry', { isDryRun: false, shouldGenerateProvenance: true }, cli);

    expect(cli.publish).toHaveBeenCalledExactlyOnceWith('yarn', ['npm', 'publish', '--provenance'], '.');
  });

  it('does not forward --provenance for classic yarn', async () => {
    using _silencedConsole = silenceConsole(['info']);
    await publishPackage(singleTag, 'yarn', { isDryRun: false, shouldGenerateProvenance: true }, cli);

    expect(cli.publish).toHaveBeenCalledExactlyOnceWith('yarn', ['publish'], '.');
  });

  it('forwards --dry-run, --no-git-checks, and --provenance in deterministic order for pnpm', async () => {
    using _silencedConsole = silenceConsole(['info']);
    await publishPackage(singleTag, 'pnpm', { isDryRun: true, shouldGenerateProvenance: true }, cli);

    expect(cli.publish).toHaveBeenCalledExactlyOnceWith(
      'pnpm',
      ['publish', '--dry-run', '--no-git-checks', '--provenance'],
      '.',
    );
  });

  it('forwards --dry-run but suppresses --provenance for classic yarn', async () => {
    using _silencedConsole = silenceConsole(['info']);
    await publishPackage(singleTag, 'yarn', { isDryRun: true, shouldGenerateProvenance: true }, cli);

    expect(cli.publish).toHaveBeenCalledExactlyOnceWith('yarn', ['publish', '--dry-run'], '.');
  });

  it('rethrows a failed publish as a UserError', async () => {
    using _silencedConsole = silenceConsole(['info']);
    cli.publish.mockImplementation(() => {
      throw new Error('npm publish exited with code 1');
    });

    const error = await captureError(UserError, () =>
      publishPackage(singleTag, 'npm', { isDryRun: false, shouldGenerateProvenance: false }, cli),
    );

    expect(error.message).toContain('npm publish exited with code 1');
  });

  it('captures the output when asked, without the inherited-output publish', async () => {
    using _silencedConsole = silenceConsole(['info']);
    await publishPackage(
      singleTag,
      'pnpm',
      { isDryRun: false, shouldCaptureOutput: true, shouldGenerateProvenance: false },
      cli,
    );

    expect(cli.publishCapturing).toHaveBeenCalledExactlyOnceWith('pnpm', ['publish', '--no-git-checks'], '.');
    expect(cli.publish).not.toHaveBeenCalled();
  });

  it('rethrows a captured failure with its output', async () => {
    using _silencedConsole = silenceConsole(['info']);
    cli.publishCapturing.mockRejectedValue(new PublishCommandError('Command failed: pnpm publish', 'ERR_X\n'));

    const error = await captureError(PublishCommandError, () =>
      publishPackage(
        singleTag,
        'pnpm',
        { isDryRun: false, shouldCaptureOutput: true, shouldGenerateProvenance: false },
        cli,
      ),
    );

    expect(error.output).toBe('ERR_X\n');
  });

  it('rethrows a captured failure that does not carry output as one with empty output', async () => {
    using _silencedConsole = silenceConsole(['info']);
    cli.publishCapturing.mockRejectedValue(new Error('spawn pnpm ENOENT'));

    const error = await captureError(PublishCommandError, () =>
      publishPackage(
        singleTag,
        'pnpm',
        { isDryRun: false, shouldCaptureOutput: true, shouldGenerateProvenance: false },
        cli,
      ),
    );

    expect(error).toMatchObject({ message: 'spawn pnpm ENOENT', output: '' });
  });
});
