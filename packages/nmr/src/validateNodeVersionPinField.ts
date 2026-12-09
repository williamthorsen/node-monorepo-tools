import path from 'node:path';

import { isRecord, UserError } from '@williamthorsen/nmr-core';

import { assertRecognizedKeys } from './assertRecognizedKeys.ts';
import { escapeControlCharacters } from './helpers/escapeControlCharacters.ts';
import { PLAIN_VERSION_PATTERN } from './helpers/plain-version.ts';
import type { NodeVersionPinConfig } from './types.ts';

const RECOGNIZED_NODE_VERSION_PIN_KEYS = ['files', 'holds'];

/** Validates and extracts the `nodeVersionPin` field from the raw config object. */
export function validateNodeVersionPinField(
  value: Record<string, unknown>,
  configPath: string,
): NodeVersionPinConfig | undefined {
  const nodeVersionPin: unknown = value['nodeVersionPin'];
  if (nodeVersionPin === undefined) {
    return undefined;
  }
  if (!isRecord(nodeVersionPin)) {
    throw new UserError(`Invalid nmr config at ${configPath}: \`nodeVersionPin\` must be an object`);
  }
  assertRecognizedKeys(nodeVersionPin, RECOGNIZED_NODE_VERSION_PIN_KEYS, configPath, 'nodeVersionPin.');

  const files = validateFiles(nodeVersionPin['files'], configPath);
  const holds = validateHolds(nodeVersionPin['holds'], configPath);
  return { ...(files !== undefined && { files }), ...(holds !== undefined && { holds }) };
}

// region | Helpers

/** Validates `nodeVersionPin.files`: a non-empty array of non-empty, relative paths or globs. */
function validateFiles(files: unknown, configPath: string): string[] | undefined {
  if (files === undefined) {
    return undefined;
  }
  // An empty list would turn the check off without saying so.
  if (!Array.isArray(files) || files.length === 0) {
    throw new UserError(`Invalid nmr config at ${configPath}: \`nodeVersionPin.files\` must be a non-empty array`);
  }

  const entries: readonly unknown[] = files;
  const validated: string[] = [];
  for (const [index, entry] of entries.entries()) {
    if (typeof entry !== 'string' || entry.trim() === '') {
      throw new UserError(
        `Invalid nmr config at ${configPath}: \`nodeVersionPin.files[${index}]\` must be a non-empty string`,
      );
    }
    if (path.isAbsolute(entry)) {
      throw new UserError(
        `Invalid nmr config at ${configPath}: \`nodeVersionPin.files[${index}]\` '${escapeControlCharacters(entry)}' ` +
          'must be relative to the monorepo root',
      );
    }
    validated.push(entry);
  }
  return validated;
}

/** Validates `nodeVersionPin.holds`: a map of `X.Y.Z` versions to non-empty reasons. */
function validateHolds(holds: unknown, configPath: string): Record<string, string> | undefined {
  if (holds === undefined) {
    return undefined;
  }
  if (!isRecord(holds) || Array.isArray(holds)) {
    throw new UserError(`Invalid nmr config at ${configPath}: \`nodeVersionPin.holds\` must be an object`);
  }

  const validated: Record<string, string> = {};
  for (const [version, reason] of Object.entries(holds)) {
    if (!PLAIN_VERSION_PATTERN.test(version)) {
      throw new UserError(
        `Invalid nmr config at ${configPath}: \`nodeVersionPin.holds\` key '${escapeControlCharacters(version)}' must be ` +
          'an X.Y.Z version',
      );
    }
    // The reason is the record of why the release is held, so an empty one records nothing.
    if (typeof reason !== 'string' || reason.trim() === '') {
      throw new UserError(
        `Invalid nmr config at ${configPath}: \`nodeVersionPin.holds['${version}']\` must be a non-empty string ` +
          'giving the reason',
      );
    }
    validated[version] = reason;
  }
  return validated;
}

// endregion | Helpers
