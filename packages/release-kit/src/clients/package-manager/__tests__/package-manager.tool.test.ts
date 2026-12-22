import { captureError, captureStdio } from '@williamthorsen/toolbelt.testing';
import { describe, expect, it } from 'vitest';

import { MAX_CAPTURED_OUTPUT_BYTES, PublishCommandError, realPackageManagerCli } from '../package-manager.ts';

const SCRIPT = "process.stdout.write('out line\\n'); process.stderr.write('err line\\n'); process.exitCode = 1;";

describe('realPackageManagerCli.publishCapturing', () => {
  it('forwards the output and rejects with it when the command fails', async () => {
    using stdio = captureStdio();

    const error = await captureError(PublishCommandError, () =>
      realPackageManagerCli.publishCapturing(process.execPath, ['-e', SCRIPT], '.'),
    );

    expect(error.message).toBe(`Command failed: ${process.execPath} -e ${SCRIPT}`);
    expect(error.output).toContain('out line\n');
    expect(error.output).toContain('err line\n');
    expect(stdio.stdout).toBe('out line\n');
    expect(stdio.stderr).toBe('err line\n');
  });

  it('resolves when the command succeeds', async () => {
    using stdio = captureStdio();

    await realPackageManagerCli.publishCapturing(process.execPath, ['-e', "process.stdout.write('ok\\n')"], '.');

    expect(stdio.stdout).toBe('ok\n');
  });

  it('keeps the end of a long output, starting at a line boundary', async () => {
    using _stdio = captureStdio();
    const script = `for (let i = 0; i < ${MAX_CAPTURED_OUTPUT_BYTES / 8}; i++) process.stdout.write('line ' + String(i).padStart(6, '0') + '\\n'); process.exitCode = 2;`;

    const error = await captureError(PublishCommandError, () =>
      realPackageManagerCli.publishCapturing(process.execPath, ['-e', script], '.'),
    );

    expect(Buffer.byteLength(error.output)).toBeLessThanOrEqual(MAX_CAPTURED_OUTPUT_BYTES);
    expect(error.output).toMatch(/^line \d{6}\n/);
    expect(error.output.endsWith(`line ${String(MAX_CAPTURED_OUTPUT_BYTES / 8 - 1).padStart(6, '0')}\n`)).toBe(true);
  });

  it('rejects when the executable cannot be run', async () => {
    using _stdio = captureStdio();

    const error = await captureError(PublishCommandError, () =>
      realPackageManagerCli.publishCapturing('release-kit-missing-executable', ['publish'], '.'),
    );

    expect(error.message).toMatch(/^Cannot run release-kit-missing-executable publish: .*ENOENT/);
  });
});
