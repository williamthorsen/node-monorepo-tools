import { spawnSync } from 'node:child_process';

import { describeError, isError } from '@williamthorsen/toolbelt.errors';

import { readFlag } from './taze-args.ts';

/** The fast-npm-meta endpoint from which taze reads package versions on the default registry. */
export const DEFAULT_FAST_NPM_META_ENDPOINT = 'https://npm.antfu.dev/';

/** The registry that taze uses when the npm config does not name one. */
export const DEFAULT_REGISTRY_URL = 'https://registry.npmjs.org/';

/** Every spelling of the flag from which taze's CLI reads the fast-npm-meta endpoint. */
const FAST_NPM_META_FLAGS = ['--fast-npm-meta-api-endpoint', '--fastNpmMetaApiEndpoint'];

/**
 * Status from which a response counts as a registry failure. Any lower status, including a 404 from a proxy that
 * does not serve the root, shows that the registry answered.
 */
const FIRST_SERVER_ERROR_STATUS = 500;

const PROBE_TIMEOUT_MS = 10_000;

/** What decides the host that taze queries for package versions. */
export interface LookupEndpointSources {
  /** The arguments of the taze invocation. */
  args: readonly string[];
  /** The `fastNpmMetaApiEndpoint` that the taze config declares, unvalidated. */
  configuredEndpoint: unknown;
  /** Whether `DO_NOT_TRACK` is set, under which taze ignores any configured endpoint. */
  doNotTrack: boolean;
  /** The default registry of the npm config. */
  registry: string;
}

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
 * Returns the URL that taze 21.3.0 queries for package versions. On the default npm registry, that is the
 * fast-npm-meta endpoint that the invocation's flag names, else the one that the taze config names, else the public
 * one; on any other registry, it is the registry itself.
 */
export function resolveLookupEndpoint({
  args,
  configuredEndpoint,
  doNotTrack,
  registry,
}: LookupEndpointSources): string {
  const normalizedRegistry = registry.endsWith('/') ? registry : `${registry}/`;
  if (normalizedRegistry !== DEFAULT_REGISTRY_URL) return registry;
  if (doNotTrack) return DEFAULT_FAST_NPM_META_ENDPOINT;

  const endpoint = readFlag(args, FAST_NPM_META_FLAGS)?.value ?? configuredEndpoint;
  return typeof endpoint === 'string' && URL.canParse(endpoint) ? endpoint : DEFAULT_FAST_NPM_META_ENDPOINT;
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
