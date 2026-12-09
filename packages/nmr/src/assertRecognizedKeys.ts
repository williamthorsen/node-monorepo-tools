import { UserError } from '@williamthorsen/nmr-core';

/**
 * Throws on any key outside the recognized set, naming the offenders and the file. An unrecognized key is a
 * typo or a stale spelling, and the setting that it appears to make is one that nothing reads.
 */
export function assertRecognizedKeys(value: object, recognizedKeys: string[], configPath: string, prefix = ''): void {
  const unrecognizedKeys = Object.keys(value).filter((key) => !recognizedKeys.includes(key));
  if (unrecognizedKeys.length === 0) {
    return;
  }

  throw new UserError(
    `Invalid nmr config at ${configPath}: unrecognized ${unrecognizedKeys.length === 1 ? 'key' : 'keys'} ` +
      `${formatKeyList(unrecognizedKeys, prefix)}. Recognized: ${formatKeyList(recognizedKeys, prefix)}.`,
  );
}

// region | Helpers

/** Renders config keys as a sorted, backtick-quoted list, each with the prefix of the field containing them. */
function formatKeyList(keys: string[], prefix: string): string {
  return keys
    .toSorted()
    .map((key) => `\`${prefix}${key}\``)
    .join(', ');
}

// endregion | Helpers
