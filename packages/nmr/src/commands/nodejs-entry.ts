/** Matches the first `nodejs` entry of `.tool-versions`, capturing its first version up to any comment. */
const NODEJS_ENTRY_PATTERN = /^[ \t]*nodejs[ \t]+([^\s#]+)/m;

/** Returns the first version of the first `nodejs` entry and its offset in `content`, if the file has one. */
export function findNodePin(content: string): { start: number; version: string } | undefined {
  const match = NODEJS_ENTRY_PATTERN.exec(content);
  const version = match?.[1];
  if (match === null || version === undefined) return undefined;
  return { start: match.index + match[0].length - version.length, version };
}
