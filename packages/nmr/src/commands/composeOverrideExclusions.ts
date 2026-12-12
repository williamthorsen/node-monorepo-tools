/** The dependency-type suffix of a pnpm override whose value is a peer range rather than a version to bump. */
const PEER_SUFFIX = ':peer';

/**
 * Returns the taze `--exclude` value that skips every pnpm override key that taze cannot upgrade, or `undefined`
 * when every key is one that it can.
 *
 * Each key becomes an anchored `/regex/` filter that matches only that key: taze reads a plain filter's last `@`
 * as the start of a version range and its `*` as a wildcard, and it splits every value on `,` before compiling
 * it, so a comma in a key is written as `\x2C`.
 */
export function composeOverrideExclusions(overrides: Record<string, unknown> | undefined): string | undefined {
  const filters = Object.keys(overrides ?? {})
    .filter((key) => key.endsWith(PEER_SUFFIX) || isUnresolvableByTaze(key))
    .map((key) => `/^${escapeRegExp(key).replaceAll(',', String.raw`\x2C`)}$/`);

  return filters.length === 0 ? undefined : filters.join(',');
}

// region | Helpers

/** Escapes every character that a regex reads as syntax, `*` included. */
function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

/**
 * Reports whether taze 21.3.0 looks up `key` as an invalid package name: a key with a `>` parent path, or with a
 * `:prod` or `:optional` suffix. Remove this predicate once nmr's taze pin includes the fix proposed in
 * https://github.com/made-in-common/taze/pull/344.
 */
function isUnresolvableByTaze(key: string): boolean {
  return key.includes('>') || key.endsWith(':prod') || key.endsWith(':optional');
}

// endregion | Helpers
