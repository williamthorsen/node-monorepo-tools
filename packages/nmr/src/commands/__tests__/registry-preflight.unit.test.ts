import { describe, expect, it } from 'vitest';

import { DEFAULT_REGISTRY_URL, probeRegistry, resolveRegistry } from '../registry-preflight.ts';

const REGISTRY = 'https://registry.example.test/';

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

// endregion | Helpers
