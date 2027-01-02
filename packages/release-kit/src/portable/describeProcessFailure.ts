import { describeError, isError } from '@williamthorsen/toolbelt.errors';

/**
 * Returns the first line of the stderr that a failed `execFileSync` captured, or the error's description when the
 * process did not write any.
 */
export function describeProcessFailure(error: unknown): string {
  const stderr: unknown = isError(error) ? Reflect.get(error, 'stderr') : undefined;
  const text = typeof stderr === 'string' ? stderr : Buffer.isBuffer(stderr) ? stderr.toString('utf8') : '';
  const [firstLine = ''] = text.trim().split('\n', 1);
  return firstLine === '' ? describeError(error) : firstLine;
}
