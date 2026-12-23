import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { debuglog, promisify } from 'node:util';
import { gunzip as gunzipCallback, gzip as gzipCallback, gzipSync } from 'node:zlib';

import { writeAtomic } from '@williamthorsen/toolbelt.filesystem/candidate';

import { readFlag } from './commands/taze-args.ts';
import { resolveXdgBaseDir } from './helpers/resolveXdgBaseDir.ts';

/*
 * An ETag-revalidating cache of registry packuments, installed into taze's process by `taze-fetch-preload.ts`.
 *
 * taze caches trimmed version data without the ETag, so against a registry other than `registry.npmjs.org` it
 * downloads every full packument again once its own cache expires. Remove this module once taze revalidates packuments
 * itself. `docs/upgrades.md#packument-cache` describes it for users.
 */

/** The `NODE_DEBUG` section under which the cache reports the outcome of each lookup. */
const DEBUG_SECTION = 'nmr-packument-cache';

/** Hosts whose responses pass through: npm's own registry, the fast-npm-meta API, and JSR, which is not npm. */
const UNCACHED_HOSTS = new Set(['jsr.io', 'npm.antfu.dev', 'registry.npmjs.org']);

/**
 * Age past which a temporary file in the cache directory belongs to an abandoned write, which `process.exit()` stopped
 * between writing and renaming it, rather than to a write in progress.
 */
const STALE_TEMP_FILE_AGE_MS = 60 * 60 * 1000;

/** The format of an entry's header line; an entry in any other format reads as a miss. */
const ENTRY_VERSION = 1;

const gunzip = promisify(gunzipCallback);
const gzip = promisify(gzipCallback);

/** What `createPackumentFetch` needs. */
export interface PackumentFetchOptions {
  /** The directory that contains the entries, or `undefined` to pass every request through. */
  cacheDir: string | undefined;
  /** The `fetch` that the wrapper sends every request through. */
  fetch: typeof fetch;
  /** Skips reading entries and revalidating them, while still storing fresh responses. */
  force: boolean;
  /** Reports the outcome of each cacheable lookup. Defaults to Node's `debuglog` for `DEBUG_SECTION`. */
  log?: (message: string) => void;
}

/** A `fetch` that revalidates cached packuments, and ways to finish the entries that it is still writing. */
export interface PackumentFetch {
  fetch: typeof fetch;
  /** Resolves once every pending entry write has settled, whether or not it succeeded. */
  flush: () => Promise<void>;
  /**
   * Writes every entry whose background write has not finished, synchronously, for a process that is exiting: taze
   * ends with `process.exit()`, which abandons pending I/O.
   */
  flushSync: () => void;
}

/**
 * Wraps `options.fetch` so that a packument lookup revalidates a stored copy with `If-None-Match` and serves it on
 * `304`. A packument lookup is a `GET` that accepts `application/json`, to a host outside `UNCACHED_HOSTS`; every
 * other request reaches `options.fetch` with its own arguments. A cache that cannot be read or written is a miss,
 * never a failure, and errors of `options.fetch` itself propagate unchanged.
 */
export function createPackumentFetch(options: PackumentFetchOptions): PackumentFetch {
  const { cacheDir, fetch: send, force } = options;
  const log = options.log ?? debuglog(DEBUG_SECTION);
  const pending = new Set<Promise<void>>();
  const unwritten = new Map<string, { body: Uint8Array; header: EntryHeader }>();

  /** Stores a `200` that has an ETag, returning a response that replays its buffered body. */
  async function store(url: string, entryPath: string, response: Response): Promise<Response> {
    const etag = response.headers.get('etag');
    if (response.status !== 200 || etag === null) {
      log(`uncached ${url}`);
      return response;
    }

    const body = new Uint8Array(await response.arrayBuffer());
    const write = recordEntry(url, entryPath, etag, body);
    pending.add(write);
    void write.finally(() => pending.delete(write));

    // The body is already decoded, so the encoding and length of the wire form no longer describe it.
    const headers = new Headers(response.headers);
    headers.delete('content-encoding');
    headers.delete('content-length');
    return new Response(body, { headers, status: response.status, statusText: response.statusText });
  }

  /** Writes an entry, logging the outcome rather than throwing. */
  async function recordEntry(url: string, entryPath: string, etag: string, body: Uint8Array): Promise<void> {
    const entry = { body, header: { etag, url, version: ENTRY_VERSION } };
    unwritten.set(entryPath, entry);
    try {
      await writeEntry(entryPath, entry.header, body);
      log(`stored ${url}`);
    } catch (error: unknown) {
      log(`cache error ${url}: ${String(error)}`);
    } finally {
      if (unwritten.get(entryPath) === entry) unwritten.delete(entryPath);
    }
  }

  /** Routes a packument lookup through the cache, and every other request straight to `send`. */
  async function cachedFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    if (cacheDir === undefined) return send(input, init);

    let request: Request;
    try {
      request = new Request(input, init);
    } catch {
      return send(input, init);
    }
    if (!isPackumentRequest(request)) return send(input, init);

    const url = request.url;
    const entryPath = path.join(cacheDir, `${createHash('sha256').update(url).digest('hex')}.entry`);
    const entry = force ? undefined : await readEntry(entryPath, url);
    if (entry === undefined) return store(url, entryPath, await send(input, init));

    const headers = new Headers(request.headers);
    headers.set('if-none-match', entry.header.etag);
    const response = await send(input, { ...init, headers });
    if (response.status !== 304) return store(url, entryPath, response);

    await response.body?.cancel();
    const body = await decompress(entry.body);
    if (body === undefined) {
      log(`cache error ${url}: unreadable body`);
      await removeEntry(entryPath);
      return store(url, entryPath, await send(input, init));
    }

    log(`revalidated ${url}`);
    return new Response(body, {
      headers: { 'content-type': 'application/json', etag: entry.header.etag },
      status: 200,
    });
  }

  return {
    fetch: cachedFetch,
    flush: async () => {
      await Promise.allSettled(pending);
    },
    flushSync: () => {
      for (const [entryPath, entry] of unwritten) {
        try {
          writeEntrySync(entryPath, entry.header, entry.body);
          log(`stored ${entry.header.url}`);
        } catch (error: unknown) {
          log(`cache error ${entry.header.url}: ${String(error)}`);
        }
      }
      unwritten.clear();
    },
  };
}

/**
 * Replaces `target.fetch` with a packument-revalidating wrapper around it, caching under the XDG cache home that
 * `env` names, and returns the installed cache. Taze's `--force` among `argv` skips revalidation. Never throws: When
 * setup fails, `target.fetch` stays as it was and the result is `undefined`.
 */
export function installPackumentCache(
  target: { fetch: typeof fetch },
  env: NodeJS.ProcessEnv,
  argv: readonly string[],
): PackumentFetch | undefined {
  try {
    const cacheHome = resolveXdgBaseDir(env, 'XDG_CACHE_HOME', '.cache');
    const cacheDir = cacheHome === undefined ? undefined : path.join(cacheHome, 'nmr', 'packuments');
    const cache = createPackumentFetch({
      cacheDir,
      fetch: target.fetch,
      force: readFlag(argv, ['--force', '-f']) !== undefined,
    });
    target.fetch = cache.fetch;
    if (cacheDir !== undefined) void removeStaleTempFiles(cacheDir);
    return cache;
  } catch {
    // Leave taze's fetch untouched: A run without the cache is slower, never wrong.
    return undefined;
  }
}

/**
 * Removes the temporary files in `cacheDir` that are older than `maxAgeMs`, leaving a concurrent run's write in
 * progress intact. Never throws: A file that cannot be listed, read, or removed stays for a later run.
 */
export async function removeStaleTempFiles(
  cacheDir: string,
  maxAgeMs: number = STALE_TEMP_FILE_AGE_MS,
  now: number = Date.now(),
): Promise<void> {
  let names: string[];
  try {
    names = await readdir(cacheDir);
  } catch {
    return;
  }

  await Promise.allSettled(
    names
      .filter((name) => name.startsWith('.') && name.endsWith('.tmp'))
      .map(async (name) => {
        const filePath = path.join(cacheDir, name);
        if (now - (await stat(filePath)).mtimeMs > maxAgeMs) await rm(filePath, { force: true });
      }),
  );
}

// region | Helpers

/** An entry's header line: the URL that it stores, and the ETag that the registry sent with the body. */
interface EntryHeader {
  etag: string;
  url: string;
  version: number;
}

/** Returns the decompressed body, or `undefined` when it is not valid gzip. */
async function decompress(body: Uint8Array): Promise<Uint8Array | undefined> {
  try {
    return new Uint8Array(await gunzip(body));
  } catch {
    return undefined;
  }
}

/** Narrows a parsed header line to the current entry format. */
function isEntryHeader(value: unknown): value is EntryHeader {
  return (
    typeof value === 'object' &&
    value !== null &&
    'version' in value &&
    value.version === ENTRY_VERSION &&
    'url' in value &&
    typeof value.url === 'string' &&
    'etag' in value &&
    typeof value.etag === 'string'
  );
}

/** Reports whether a request is a packument lookup that the cache handles. */
function isPackumentRequest(request: Request): boolean {
  if (request.method !== 'GET') return false;

  const { hostname, protocol } = new URL(request.url);
  if ((protocol !== 'http:' && protocol !== 'https:') || UNCACHED_HOSTS.has(hostname)) return false;

  const accept = request.headers.get('accept') ?? '';
  return accept.split(',').some((mediaRange) => mediaRange.split(';', 1)[0]?.trim() === 'application/json');
}

/** Reads the entry stored for `url`, or `undefined` when it is missing, unreadable, or stores another URL. */
async function readEntry(
  entryPath: string,
  url: string,
): Promise<{ body: Uint8Array; header: EntryHeader } | undefined> {
  try {
    const content = await readFile(entryPath);
    const newlineIndex = content.indexOf(0x0a);
    if (newlineIndex === -1) return undefined;

    const header: unknown = JSON.parse(content.subarray(0, newlineIndex).toString('utf8'));
    if (!isEntryHeader(header) || header.url !== url) return undefined;
    return { body: content.subarray(newlineIndex + 1), header };
  } catch {
    return undefined;
  }
}

/** Removes an entry, ignoring a failure: The next lookup then reads it as a miss or replaces it. */
async function removeEntry(entryPath: string): Promise<void> {
  try {
    await rm(entryPath, { force: true });
  } catch {
    // Leave the entry for the next write to replace.
  }
}

/** Returns an entry's stored form: its header line, then its compressed body. */
function serializeEntry(header: EntryHeader, compressed: Uint8Array): Buffer {
  return Buffer.concat([Buffer.from(`${JSON.stringify(header)}\n`), compressed]);
}

/** Writes an entry atomically: its header line, then its gzip-compressed body. */
async function writeEntry(entryPath: string, header: EntryHeader, body: Uint8Array): Promise<void> {
  const compressed = await gzip(body);
  await writeAtomic(entryPath, serializeEntry(header, compressed));
}

/** Writes an entry atomically and synchronously, by the same temporary-file rename that `writeAtomic` makes. */
function writeEntrySync(entryPath: string, header: EntryHeader, body: Uint8Array): void {
  const dir = path.dirname(entryPath);
  const tempPath = path.join(dir, `.${path.basename(entryPath)}.${randomBytes(8).toString('hex')}.tmp`);
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(tempPath, serializeEntry(header, gzipSync(body)));
    renameSync(tempPath, entryPath);
  } catch (error: unknown) {
    rmSync(tempPath, { force: true });
    throw error;
  }
}

// endregion | Helpers
