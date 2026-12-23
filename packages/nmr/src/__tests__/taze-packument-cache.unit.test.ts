import fs from 'node:fs';
import path from 'node:path';

import { createTempTree, type TempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it } from 'vitest';

import { createPackumentFetch, installPackumentCache, removeStaleTempFiles } from '../taze-packument-cache.ts';

const PACKUMENT_URL = 'https://artifactory.example.test/api/npm/npm/vite';
const PACKUMENT_INIT: RequestInit = { headers: { accept: 'application/json' } };
const PACKUMENT_BODY = { name: 'vite', versions: { '7.0.0': {} } };

describe(createPackumentFetch, () => {
  it('revalidates a stored packument and serves the stored body on 304', async () => {
    const registry = createRegistry();
    const cache = createPackumentFetch({ cacheDir: createCacheDir(), fetch: registry.fetch, force: false });

    await cache.fetch(PACKUMENT_URL, PACKUMENT_INIT);
    await cache.flush();
    const response = await cache.fetch(PACKUMENT_URL, PACKUMENT_INIT);

    expect(registry.ifNoneMatch).toStrictEqual([null, '"v1"']);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toStrictEqual(PACKUMENT_BODY);
  });

  it('returns the full body of a first lookup, without the wire encoding headers', async () => {
    const registry = createRegistry({ extraHeaders: { 'content-encoding': 'gzip', 'content-length': '999' } });
    const cache = createPackumentFetch({ cacheDir: createCacheDir(), fetch: registry.fetch, force: false });

    const response = await cache.fetch(PACKUMENT_URL, PACKUMENT_INIT);

    expect(response.headers.get('content-encoding')).toBeNull();
    expect(response.headers.get('content-length')).toBeNull();
    await expect(response.json()).resolves.toStrictEqual(PACKUMENT_BODY);
  });

  it('does not store a response that lacks an ETag', async () => {
    const registry = createRegistry({ etag: null });
    const cache = createPackumentFetch({ cacheDir: createCacheDir(), fetch: registry.fetch, force: false });

    await cache.fetch(PACKUMENT_URL, PACKUMENT_INIT);
    await cache.flush();
    await cache.fetch(PACKUMENT_URL, PACKUMENT_INIT);

    expect(registry.ifNoneMatch).toStrictEqual([null, null]);
  });

  it.each([
    ['npm registry', 'https://registry.npmjs.org/vite', PACKUMENT_INIT],
    ['fast-npm-meta API', 'https://npm.antfu.dev/vite', PACKUMENT_INIT],
    ['JSR', 'https://jsr.io/@std/path/meta.json', PACKUMENT_INIT],
    ['POST', PACKUMENT_URL, { ...PACKUMENT_INIT, method: 'POST' }],
    ['request without Accept', PACKUMENT_URL, {}],
    ['request for abbreviated metadata', PACKUMENT_URL, { headers: { accept: 'application/vnd.npm.install-v1+json' } }],
  ])('passes a %s request through with its own arguments', async (_label, url: string, init: RequestInit) => {
    const calls: unknown[][] = [];
    const cache = createPackumentFetch({
      cacheDir: createCacheDir(),
      fetch: (...args) => {
        calls.push(args);
        return Promise.resolve(new Response('{}', { headers: { etag: '"v1"' } }));
      },
      force: false,
    });

    await cache.fetch(url, init);
    await cache.flush();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toBe(url);
    expect(calls[0]?.[1]).toBe(init);
  });

  it('passes every request through when it does not have a cache directory', async () => {
    const calls: unknown[][] = [];
    const cache = createPackumentFetch({
      cacheDir: undefined,
      fetch: (...args) => {
        calls.push(args);
        return Promise.resolve(new Response('{}'));
      },
      force: false,
    });

    await cache.fetch(PACKUMENT_URL, PACKUMENT_INIT);

    expect(calls[0]?.[1]).toBe(PACKUMENT_INIT);
  });

  it.each([
    ['an unparseable header', (content: Buffer) => Buffer.concat([Buffer.from('not json\n'), content])],
    ['a header for another URL', (content: Buffer) => replaceHeader(content, { url: 'https://elsewhere.test/vite' })],
    ['a header in another format', (content: Buffer) => replaceHeader(content, { version: 0 })],
  ])('fetches without revalidating an entry with %s', async (_label, corrupt: (content: Buffer) => Buffer) => {
    const tree = createCacheTree();
    const cacheDir = tree.dir;
    const registry = createRegistry();
    await storeEntry(cacheDir, registry.fetch);
    rewriteEntry(tree, corrupt);

    const response = await createPackumentFetch({ cacheDir, fetch: registry.fetch, force: false }).fetch(
      PACKUMENT_URL,
      PACKUMENT_INIT,
    );

    expect(registry.ifNoneMatch.at(-1)).toBeNull();
    await expect(response.json()).resolves.toStrictEqual(PACKUMENT_BODY);
  });

  it('fetches the full body again when a revalidated entry has an unreadable body', async () => {
    const tree = createCacheTree();
    const cacheDir = tree.dir;
    const registry = createRegistry();
    await storeEntry(cacheDir, registry.fetch);
    rewriteEntry(tree, (content) => Buffer.concat([content.subarray(0, content.indexOf(0x0a) + 1), Buffer.from('x')]));

    const response = await createPackumentFetch({ cacheDir, fetch: registry.fetch, force: false }).fetch(
      PACKUMENT_URL,
      PACKUMENT_INIT,
    );

    expect(registry.ifNoneMatch.slice(1)).toStrictEqual(['"v1"', null]);
    await expect(response.json()).resolves.toStrictEqual(PACKUMENT_BODY);
  });

  it('returns the response when the cache directory cannot be written', async () => {
    const tree = disposeOnTestFinished(createTempTree({ 'occupied-by-a-file': '' }));
    const messages: string[] = [];
    const cache = createPackumentFetch({
      cacheDir: path.join(tree.dir, 'occupied-by-a-file'),
      fetch: createRegistry().fetch,
      force: false,
      log: (message) => {
        messages.push(message);
      },
    });

    const response = await cache.fetch(PACKUMENT_URL, PACKUMENT_INIT);
    await cache.flush();

    await expect(response.json()).resolves.toStrictEqual(PACKUMENT_BODY);
    expect(messages).toStrictEqual([expect.stringMatching(/^cache error /)]);
  });

  it('propagates an error of the underlying fetch', async () => {
    const cache = createPackumentFetch({
      cacheDir: createCacheDir(),
      fetch: () => Promise.reject(new Error('socket hang up')),
      force: false,
    });

    await expect(cache.fetch(PACKUMENT_URL, PACKUMENT_INIT)).rejects.toThrow('socket hang up');
  });

  it('skips revalidation under force and still stores the fresh response', async () => {
    const cacheDir = createCacheDir();
    const registry = createRegistry();
    await storeEntry(cacheDir, registry.fetch);

    const forced = createPackumentFetch({ cacheDir, fetch: registry.fetch, force: true });
    await forced.fetch(PACKUMENT_URL, PACKUMENT_INIT);
    await forced.flush();
    await createPackumentFetch({ cacheDir, fetch: registry.fetch, force: false }).fetch(PACKUMENT_URL, PACKUMENT_INIT);

    expect(registry.ifNoneMatch).toStrictEqual([null, null, '"v1"']);
  });

  it('writes an unfinished entry synchronously for an exiting process', async () => {
    const cacheDir = createCacheDir();
    const registry = createRegistry();
    const cache = createPackumentFetch({ cacheDir, fetch: registry.fetch, force: false });

    await cache.fetch(PACKUMENT_URL, PACKUMENT_INIT);
    cache.flushSync();
    await createPackumentFetch({ cacheDir, fetch: registry.fetch, force: false }).fetch(PACKUMENT_URL, PACKUMENT_INIT);
    await cache.flush();

    expect(registry.ifNoneMatch).toStrictEqual([null, '"v1"']);
  });

  it('never reads a partly written entry while another run replaces it', async () => {
    const cacheDir = createCacheDir();
    const messages: string[] = [];
    const bodies = Array.from({ length: 20 }, (_, index) => JSON.stringify({ name: 'vite', index }));
    const writer = createPackumentFetch({
      cacheDir,
      fetch: (_input, init) => {
        const index = Number(new Headers(init?.headers).get('x-index'));
        return Promise.resolve(new Response(bodies[index], { headers: { etag: `"${index}"` } }));
      },
      force: true,
      log: (message) => {
        messages.push(message);
      },
    });
    const reader = createPackumentFetch({
      cacheDir,
      fetch: (_input, init) =>
        Promise.resolve(
          new Headers(init?.headers).has('if-none-match')
            ? new Response(null, { status: 304 })
            : new Response('"miss"'),
        ),
      force: false,
      log: (message) => {
        messages.push(message);
      },
    });

    const reads = bodies.map(async (_body, index) => {
      await writer.fetch(PACKUMENT_URL, { headers: { accept: 'application/json', 'x-index': String(index) } });
      return (await reader.fetch(PACKUMENT_URL, PACKUMENT_INIT)).text();
    });
    const results = await Promise.all(reads);
    await writer.flush();

    expect(messages.filter((message) => message.startsWith('cache error'))).toStrictEqual([]);
    for (const result of results) expect([...bodies, '"miss"']).toContain(result);
  });
});

describe(installPackumentCache, () => {
  it('caches under the XDG cache home and revalidates on the next lookup', async () => {
    const tree = disposeOnTestFinished(createTempTree({}));
    const registry = createRegistry();
    const target = { fetch: registry.fetch };

    const cache = installPackumentCache(target, { XDG_CACHE_HOME: tree.dir }, []);
    await target.fetch(PACKUMENT_URL, PACKUMENT_INIT);
    await cache?.flush();
    await target.fetch(PACKUMENT_URL, PACKUMENT_INIT);

    expect(fs.readdirSync(path.join(tree.dir, 'nmr', 'packuments'))).toHaveLength(1);
    expect(registry.ifNoneMatch).toStrictEqual([null, '"v1"']);
  });

  it.each([['--force'], ['-f']])('skips revalidation when taze receives %s', async (flag) => {
    const tree = disposeOnTestFinished(createTempTree({}));
    const registry = createRegistry();
    const target = { fetch: registry.fetch };

    const cache = installPackumentCache(target, { XDG_CACHE_HOME: tree.dir }, ['--recursive', flag]);
    await target.fetch(PACKUMENT_URL, PACKUMENT_INIT);
    await cache?.flush();
    await target.fetch(PACKUMENT_URL, PACKUMENT_INIT);

    expect(registry.ifNoneMatch).toStrictEqual([null, null]);
  });

  it('leaves fetch as it was when setup fails', () => {
    const original = createRegistry().fetch;
    const target = { fetch: original };
    const env: NodeJS.ProcessEnv = {
      get XDG_CACHE_HOME(): string {
        throw new Error('unreadable environment');
      },
    };

    expect(installPackumentCache(target, env, [])).toBeUndefined();
    expect(target.fetch).toBe(original);
  });
});

describe(removeStaleTempFiles, () => {
  it('removes a temporary file older than the age limit and keeps a newer one and every entry', async () => {
    const tree = disposeOnTestFinished(createTempTree({}));
    const stale = tree.write('.stale.entry.0123456789abcdef.tmp', 'partial');
    tree.write('.fresh.entry.fedcba9876543210.tmp', 'partial');
    tree.write('kept.entry', 'entry');
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    fs.utimesSync(stale, twoHoursAgo, twoHoursAgo);

    await removeStaleTempFiles(tree.dir, 60 * 60 * 1000);

    expect(fs.readdirSync(tree.dir).toSorted()).toStrictEqual(['.fresh.entry.fedcba9876543210.tmp', 'kept.entry']);
  });

  it('does nothing when the cache directory is missing', async () => {
    await expect(removeStaleTempFiles(path.join(createCacheDir(), 'missing'))).resolves.toBeUndefined();
  });
});

// region | Helpers

/** Creates an empty cache directory that the test disposes of. */
function createCacheDir(): string {
  return createCacheTree().dir;
}

/** Creates an empty temporary tree, for use as a cache directory, that the test disposes of. */
function createCacheTree(): TempTree {
  return disposeOnTestFinished(createTempTree({}));
}

/**
 * Stands in for a registry that serves `PACKUMENT_BODY` with `etag`, answers a matching `If-None-Match` with `304`,
 * and records the `If-None-Match` of each request.
 */
function createRegistry(options: { etag?: string | null; extraHeaders?: Record<string, string> } = {}): {
  fetch: typeof fetch;
  ifNoneMatch: (string | null)[];
} {
  const etag = options.etag === undefined ? '"v1"' : options.etag;
  const ifNoneMatch: (string | null)[] = [];

  function respond(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const received = new Request(input, init).headers.get('if-none-match');
    ifNoneMatch.push(received);
    if (etag !== null && received === etag) return Promise.resolve(new Response(null, { status: 304 }));

    const headers: Record<string, string> = { ...options.extraHeaders };
    if (etag !== null) headers['etag'] = etag;
    return Promise.resolve(Response.json(PACKUMENT_BODY, { headers }));
  }

  return { fetch: respond, ifNoneMatch };
}

/** Replaces fields of an entry's header line, keeping its body. */
function replaceHeader(content: Buffer, fields: Record<string, unknown>): Buffer {
  const newlineIndex = content.indexOf(0x0a);
  const header: unknown = JSON.parse(content.subarray(0, newlineIndex).toString('utf8'));
  const replaced = { ...(typeof header === 'object' && header), ...fields };
  return Buffer.concat([Buffer.from(JSON.stringify(replaced)), content.subarray(newlineIndex)]);
}

/** Rewrites the tree's one entry with `transform`. */
function rewriteEntry(tree: TempTree, transform: (content: Buffer) => Buffer): void {
  const [entryName] = fs.readdirSync(tree.dir);
  if (entryName === undefined) throw new Error(`No entry in ${tree.dir}`);
  tree.write(entryName, transform(fs.readFileSync(path.join(tree.dir, entryName))));
}

/** Stores `PACKUMENT_URL`'s entry in `cacheDir` through a first lookup. */
async function storeEntry(cacheDir: string, send: typeof fetch): Promise<void> {
  const cache = createPackumentFetch({ cacheDir, fetch: send, force: false });
  await cache.fetch(PACKUMENT_URL, PACKUMENT_INIT);
  await cache.flush();
}

// endregion | Helpers
