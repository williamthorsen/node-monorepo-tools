import { execFileSync, spawn } from 'node:child_process';

import { UserError } from '@williamthorsen/nmr-core';

/** The most bytes of a command's output that `publishCapturing` keeps, counting from the end. */
export const MAX_CAPTURED_OUTPUT_BYTES = 64 * 1024;

/** The package-manager operations that release-kit runs, each throwing when the package manager fails. */
export interface PackageManagerCli {
  /** Runs `executable` with the publish arguments `args` in `cwd`, with its output on the terminal. */
  publish(executable: string, args: readonly string[], cwd: string): void;
  /**
   * Runs `executable` with the publish arguments `args` in `cwd`, forwarding its output to the terminal as it arrives,
   * and rejects with a `PublishCommandError` that holds the end of the output when the command fails.
   */
  publishCapturing(executable: string, args: readonly string[], cwd: string): Promise<void>;
}

/** A failed publish command, with the end of the output that it wrote to stdout and stderr, in arrival order. */
export class PublishCommandError extends UserError {
  readonly output: string;

  constructor(message: string, output: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PublishCommandError';
    this.output = output;
  }
}

/** The `PackageManagerCli` that runs the package manager's own executable. */
export const realPackageManagerCli: PackageManagerCli = {
  publish: (executable, args, cwd) => {
    execFileSync(executable, args, { cwd, stdio: 'inherit' });
  },
  publishCapturing: (executable, args, cwd) =>
    new Promise((resolve, reject) => {
      const command = [executable, ...args].join(' ');
      const child = spawn(executable, args, { cwd, stdio: ['inherit', 'pipe', 'pipe'] });
      let output = '';

      /** Returns a listener that forwards a chunk to `stream` and adds it to the capture. */
      function record(stream: NodeJS.WriteStream): (chunk: string) => void {
        return (chunk) => {
          stream.write(chunk);
          output = keepTail(output + chunk);
        };
      }
      // Decode as text so that a character split across two chunks is not corrupted in the capture.
      child.stdout.setEncoding('utf8').on('data', record(process.stdout));
      child.stderr.setEncoding('utf8').on('data', record(process.stderr));

      child.on('error', (error) => {
        reject(new PublishCommandError(`Cannot run ${command}: ${error.message}`, output, { cause: error }));
      });
      child.on('close', (code, signal) => {
        if (code === 0) {
          resolve();
          return;
        }
        // Match the message of the inherited-output publish, which names a signal but not an exit code.
        const suffix = signal === null ? '' : ` (signal ${signal})`;
        reject(new PublishCommandError(`Command failed: ${command}${suffix}`, output));
      });
    }),
};

// region | Helpers

/** Keeps the last `MAX_CAPTURED_OUTPUT_BYTES` of the output, starting at a line boundary when it cuts. */
function keepTail(output: string): string {
  if (Buffer.byteLength(output, 'utf8') <= MAX_CAPTURED_OUTPUT_BYTES) {
    return output;
  }

  const tail = Buffer.from(output, 'utf8').subarray(-MAX_CAPTURED_OUTPUT_BYTES).toString('utf8');
  const lineStart = tail.indexOf('\n');
  return lineStart === -1 ? tail : tail.slice(lineStart + 1);
}

// endregion | Helpers
