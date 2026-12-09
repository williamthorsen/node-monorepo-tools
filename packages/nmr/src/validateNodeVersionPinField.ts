import { isRecord, UserError } from '@williamthorsen/nmr-core';

import { assertRecognizedKeys } from './assertRecognizedKeys.ts';
import { escapeControlCharacters } from './helpers/escapeControlCharacters.ts';
import { PLAIN_VERSION_PATTERN } from './helpers/plain-version.ts';
import type { NodeVersionPinConfig } from './types.ts';

const RECOGNIZED_NODE_VERSION_PIN_KEYS = ['holds'];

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

  const holds: unknown = nodeVersionPin['holds'];
  if (holds === undefined) {
    return {};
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

  return { holds: validated };
}
