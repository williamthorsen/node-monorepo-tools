import { spawnSync } from 'node:child_process';

import { describeError, isError } from '@williamthorsen/toolbelt.errors';

/** The registry that taze uses when the npm config does not name one. */
export const DEFAULT_REGISTRY_URL = 'https://registry.npmjs.org/';

/**
 * Status from which a response counts as a registry failure. Any lower status, including a 404 from a proxy that
 * does not serve the root, shows that the registry answered.
 */
const FIRST_SERVER_ERROR_STATUS = 500;

const PROBE_TIMEOUT_MS = 10_000;

/** Whether a registry answered a request. */
export type RegistryProbe = { reachable: true } | { reachable: false; detail: string };

/** Returns what `pnpm config get registry --json` prints in `dir`, or `undefined` when pnpm does not answer. */
export type ReadRegistryConfig = (dir: string) => string | undefined;

/**
 * Sends one request to `url` and reports whether the registry answered. Never throws: A network error, a timeout, or
 * a server error is returned as unreachable, with its detail.
 */
export async function probeRegistry(url: string, fetchUrl: typeof fetch = fetch): Promise<RegistryProbe> {
  try {
    const response = await fetchUrl(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    await response.body?.cancel();
    if (response.status >= FIRST_SERVER_ERROR_STATUS) return { reachable: false, detail: `HTTP ${response.status}` };
    return { reachable: true };
  } catch (error: unknown) {
    return { reachable: false, detail: describeFetchError(error) };
  }
}

/**
 * Returns the default registry of the npm config that applies to `dir`, as pnpm resolves it, or
 * `DEFAULT_REGISTRY_URL` when pnpm does not answer with a URL.
 */
export function resolveRegistry(dir: string, readConfig: ReadRegistryConfig = readPnpmRegistryConfig): string {
  const output = readConfig(dir);
  if (output === undefined) return DEFAULT_REGISTRY_URL;

  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return DEFAULT_REGISTRY_URL;
  }
  return typeof value === 'string' && URL.canParse(value) ? value : DEFAULT_REGISTRY_URL;
}

// region | Helpers

/** Returns the error's description, followed by its cause's, which holds the reason for undici's `fetch failed`. */
function describeFetchError(error: unknown): string {
  const detail = describeError(error);
  if (!isError(error) || error.cause === undefined) return detail;
  return `${detail} (${describeError(error.cause)})`;
}

/** Runs `pnpm config get registry --json` in `dir`, returning its stdout when it succeeds. */
function readPnpmRegistryConfig(dir: string): string | undefined {
  const run = spawnSync('pnpm', ['config', 'get', 'registry', '--json'], { cwd: dir, encoding: 'utf8' });
  return run.error === undefined && run.status === 0 ? run.stdout : undefined;
}

// endregion | Helpers
