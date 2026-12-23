/** The dependency-type suffix of a pnpm override whose value is a peer range rather than a version to bump. */
const PEER_SUFFIX = ':peer';

/**
 * Returns the taze `--exclude` value that skips every pnpm `:peer` override key, whose value is a peer range rather
 * than a version to bump, or `undefined` when there are no such keys. taze skips those keys by default; the
 * exclusion keeps them skipped under `--peer`, which otherwise opts them in along with `peerDependencies`.
 *
 * Each key becomes an anchored `/regex/` filter that matches only that key: taze reads a plain filter's last `@`
 * as the start of a version range and its `*` as a wildcard, and it splits every value on `,` before compiling
 * it, so a comma in a key is written as `\x2C`.
 */
export function composeOverrideExclusions(overrides: Record<string, unknown> | undefined): string | undefined {
  const filters = Object.keys(overrides ?? {})
    .filter((key) => key.endsWith(PEER_SUFFIX))
    .map((key) => `/^${escapeRegExp(key).replaceAll(',', String.raw`\x2C`)}$/`);

  return filters.length === 0 ? undefined : filters.join(',');
}

// region | Helpers

/** Escapes every character that a regex reads as syntax, `*` included. */
function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

// endregion | Helpers
