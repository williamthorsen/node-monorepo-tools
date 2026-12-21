import { describe, expect, it } from 'vitest';

import {
  DEFAULT_FAST_NPM_META_ENDPOINT,
  DEFAULT_REGISTRY_URL,
  type LookupEndpointSources,
  probeRegistry,
  resolveLookupEndpoint,
  resolveRegistry,
} from '../registry-preflight.ts';

const REGISTRY = 'https://registry.example.test/';

const ENDPOINT = 'https://meta.example.test/';

describe(probeRegistry, () => {
  it.each([200, 301, 404])('reports a registry that answers with %i as reachable', async (status) => {
    await expect(probeRegistry(REGISTRY, answerWith(status))).resolves.toStrictEqual({ reachable: true });
  });

  it('requests the registry URL', async () => {
    const requested: unknown[] = [];

    await probeRegistry(REGISTRY, (input) => {
      requested.push(input);
      return Promise.resolve(new Response(null, { status: 200 }));
    });

    expect(requested).toStrictEqual([REGISTRY]);
  });

  it('reports a server error as unreachable, with its status', async () => {
    await expect(probeRegistry(REGISTRY, answerWith(503))).resolves.toStrictEqual({
      reachable: false,
      detail: 'HTTP 503',
    });
  });

  it('reports a network error with its cause', async () => {
    const error = new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:443') });

    await expect(probeRegistry(REGISTRY, () => Promise.reject(error))).resolves.toStrictEqual({
      reachable: false,
      detail: 'fetch failed (connect ECONNREFUSED 127.0.0.1:443)',
    });
  });

  it('reports a timeout as unreachable', async () => {
    const error = new DOMException('The operation was aborted due to timeout', 'TimeoutError');

    await expect(probeRegistry(REGISTRY, () => Promise.reject(error))).resolves.toStrictEqual({
      reachable: false,
      detail: 'The operation was aborted due to timeout',
    });
  });
});

describe(resolveLookupEndpoint, () => {
  it.each([DEFAULT_REGISTRY_URL, 'https://registry.npmjs.org'])(
    'returns the public fast-npm-meta endpoint for the default registry %s',
    (registry) => {
      expect(resolveLookupEndpoint(sources({ registry }))).toBe(DEFAULT_FAST_NPM_META_ENDPOINT);
    },
  );

  it('returns any other registry itself, ignoring a configured endpoint', () => {
    expect(resolveLookupEndpoint(sources({ registry: REGISTRY, configuredEndpoint: ENDPOINT }))).toBe(REGISTRY);
  });

  it('returns the endpoint that the taze config names', () => {
    expect(resolveLookupEndpoint(sources({ configuredEndpoint: ENDPOINT }))).toBe(ENDPOINT);
  });

  it.each([
    ['--fast-npm-meta-api-endpoint', 'https://flag.example.test/'],
    ['--fastNpmMetaApiEndpoint=https://flag.example.test/'],
  ])('prefers the endpoint that the invocation gives as %s', (...args: string[]) => {
    const endpoint = resolveLookupEndpoint(sources({ args, configuredEndpoint: ENDPOINT }));

    expect(endpoint).toBe('https://flag.example.test/');
  });

  it('returns the public endpoint under DO_NOT_TRACK, whatever the flag and the config name', () => {
    const endpoint = resolveLookupEndpoint(
      sources({ args: ['--fast-npm-meta-api-endpoint', ENDPOINT], configuredEndpoint: ENDPOINT, doNotTrack: true }),
    );

    expect(endpoint).toBe(DEFAULT_FAST_NPM_META_ENDPOINT);
  });

  it.each([42, 'not a url'])('falls back to the public endpoint when the config names %j', (configuredEndpoint) => {
    expect(resolveLookupEndpoint(sources({ configuredEndpoint }))).toBe(DEFAULT_FAST_NPM_META_ENDPOINT);
  });
});

describe(resolveRegistry, () => {
  it('returns the registry that pnpm reports', () => {
    expect(resolveRegistry('/repo', () => `"${REGISTRY}"\n`)).toBe(REGISTRY);
  });

  it('reads the config in the given directory', () => {
    const dirs: string[] = [];

    resolveRegistry('/repo/packages/a', (dir) => {
      dirs.push(dir);
      return `"${REGISTRY}"`;
    });

    expect(dirs).toStrictEqual(['/repo/packages/a']);
  });

  it.each([
    ['pnpm does not answer', undefined],
    ['the output is not JSON', 'https://registry.example.test/'],
    ['the value is not a string', '{"registry":"https://registry.example.test/"}'],
    ['the value is not a URL', '"not a url"'],
  ])('falls back to the npm registry when %s', (_case, output) => {
    expect(resolveRegistry('/repo', () => output)).toBe(DEFAULT_REGISTRY_URL);
  });
});

// region | Helpers

/** Returns a fetch that answers every request with `status`. */
function answerWith(status: number): typeof fetch {
  return () => Promise.resolve(new Response(null, { status }));
}

/** Returns lookup-endpoint sources for the default registry, without an endpoint configured, with `overrides`. */
function sources(overrides: Partial<LookupEndpointSources>): LookupEndpointSources {
  return { args: [], configuredEndpoint: undefined, doNotTrack: false, registry: DEFAULT_REGISTRY_URL, ...overrides };
}

// endregion | Helpers
