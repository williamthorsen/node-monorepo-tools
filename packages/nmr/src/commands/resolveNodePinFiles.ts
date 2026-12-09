import fs from 'node:fs';
import path from 'node:path';

import { findNodePin } from './nodejs-entry.ts';

/** A pin file to check, with its path relative to the monorepo root, POSIX-separated. */
export interface NodePinFile {
  /** Set for an entry declared as a literal path, which must exist and contain a `nodejs` entry. */
  isDeclaredLiteral: boolean;
  path: string;
}

/** Characters that `globSync` reads as pattern syntax. */
const GLOB_SYNTAX_PATTERN = /[*?[{]/;

const EXCLUDED_PATTERNS = ['**/node_modules/**'];

/**
 * Expands the declared `entries` into the files to check, in declared order: a literal path as is, whether or not it
 * exists, and each glob's matches sorted, keeping a match only when it contains a `nodejs` entry or cannot be read.
 */
export function resolveNodePinFiles(entries: readonly string[], monorepoRoot: string): NodePinFile[] {
  const files: NodePinFile[] = [];
  for (const entry of entries) {
    const normalized = path.posix.normalize(entry);
    if (!GLOB_SYNTAX_PATTERN.test(normalized)) {
      files.push({ isDeclaredLiteral: true, path: normalized });
      continue;
    }

    const matches = fs
      .globSync(normalized, { cwd: monorepoRoot, exclude: EXCLUDED_PATTERNS })
      .map((match) => match.split(path.sep).join('/'))
      .toSorted();
    for (const match of matches) {
      if (hasNodejsEntryOrUnreadable(path.join(monorepoRoot, match))) {
        files.push({ isDeclaredLiteral: false, path: match });
      }
    }
  }
  return files;
}

// region | Helpers

/** Reports whether the file contains a `nodejs` entry, or cannot be read, so that its check reports the failure. */
function hasNodejsEntryOrUnreadable(absolutePath: string): boolean {
  let content: string;
  try {
    content = fs.readFileSync(absolutePath, 'utf8');
  } catch {
    return true;
  }
  return findNodePin(content) !== undefined;
}

// endregion | Helpers
