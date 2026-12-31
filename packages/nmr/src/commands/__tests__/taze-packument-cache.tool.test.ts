import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PassThrough } from 'node:stream';
import { promisify } from 'node:util';

import { createTempTree, type TempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { disposeOnTestFinished } from '@williamthorsen/toolbelt.vitest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { runTaze } from '../taze.ts';

const execFileAsync = promisify(execFile);

const PACKAGE_NAME = 'nmr-fixture-dependency';
const ETAG = '"packument-v1"';
const PACKUMENT = {
  name: PACKAGE_NAME,
  'dist-tags': { latest: '1.1.0' },
  versions: {
    '1.0.0': { name: PACKAGE_NAME, version: '1.0.0' },
    '1.1.0': { name: PACKAGE_NAME, version: '1.1.0' },
  },
  time: {
    created: '2020-01-01T00:00:00.000Z',
    modified: '2020-02-01T00:00:00.000Z',
    '1.0.0': '2020-01-01T00:00:00.000Z',
    '1.1.0': '2020-02-01T00:00:00.000Z',
  },
};

describe('runTaze with the packument cache, against the real taze and a registry that sends ETags', () => {
  let cacheHome: TempTree;
  let project: TempTree;
  let registry: FixtureRegistry;

  beforeEach(async () => {
    registry = await startRegistry();
    cacheHome = disposeOnTestFinished(createTempTree({}));
    project = disposeOnTestFinished(
      createTempTree({
        '.npmrc': `registry=${registry.url}\n`,
        'package.json': JSON.stringify({ name: 'fixture', private: true, dependencies: { [PACKAGE_NAME]: '^1.0.0' } }),
      }),
    );
  });

  afterEach(async () => {
    registry.server.close();
    await once(registry.server, 'close');
  });

  it('revalidates an unchanged packument on the next run and receives 304', async () => {
    const first = await runTazeOnce(['--cwd', project.dir, '--json', 'major'], { cacheHome, registry });
    const second = await runTazeOnce(['--cwd', project.dir, '--json', 'major'], { cacheHome, registry });

    expect(registry.requests.map((request) => request.ifNoneMatch)).toStrictEqual([undefined, ETAG]);
    expect(registry.requests.map((request) => request.status)).toStrictEqual([200, 304]);
    expect(readTargetVersions(first)).toStrictEqual(['^1.1.0']);
    expect(readTargetVersions(second)).toStrictEqual(['^1.1.0']);
  });

  it('does not revalidate under --force', async () => {
    await runTazeOnce(['--cwd', project.dir, '--json', 'major'], { cacheHome, registry });
    await runTazeOnce(['--cwd', project.dir, '--json', '--force', 'major'], { cacheHome, registry });

    expect(registry.requests.map((request) => request.ifNoneMatch)).toStrictEqual([undefined, undefined]);
  });
});

// region | Helpers

/** A registry served by this process, with a log of the packument requests that it answered. */
interface FixtureRegistry {
  requests: { ifNoneMatch: string | undefined; status: number }[];
  server: Server;
  url: string;
}

/** Returns the bound address of a listening TCP server. */
function readAddress(server: Server): AddressInfo {
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('The registry is not listening on TCP');
  return address;
}

/** Returns a request header's single value, or `undefined` when it is absent. */
function readHeader(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/** Returns the target version of each dependency that taze's `--json` output reports. */
function readTargetVersions(stdout: string): unknown[] {
  const report: unknown = JSON.parse(stdout);
  if (typeof report !== 'object' || report === null || !('packages' in report) || !Array.isArray(report.packages)) {
    throw new Error(`Unexpected taze output: ${stdout}`);
  }
  return report.packages.flatMap((entry: unknown) =>
    typeof entry === 'object' && entry !== null && 'resolved' in entry && Array.isArray(entry.resolved)
      ? entry.resolved.map((dependency: unknown) =>
          typeof dependency === 'object' && dependency !== null && 'targetVersion' in dependency
            ? dependency.targetVersion
            : undefined,
        )
      : [],
  );
}

/**
 * Runs taze with the argv that `runTaze` builds, returning its stdout. `runTaze`'s spawn blocks until the child exits,
 * which would stall this process's registry, so the stub records the argv and the test runs it asynchronously.
 */
async function runTazeOnce(
  args: string[],
  context: { cacheHome: TempTree; registry: FixtureRegistry },
): Promise<string> {
  let argv: string[] = [];
  await runTaze(args, {
    checkNodePin: () => Promise.resolve([]),
    runTrustStep: skipTrustStep,
    checkRegistry: () => Promise.resolve({ reachable: true, url: context.registry.url }),
    spawn: (_file, spawnArgs) => {
      argv = [...spawnArgs];
      return { signal: null, status: 0 };
    },
    stderr: new PassThrough(),
  });

  // A fresh TMPDIR empties taze's own cache, which would otherwise answer the second run without a request.
  const tmpDir = disposeOnTestFinished(createTempTree({})).dir;
  const { stdout } = await execFileAsync(process.execPath, argv, {
    env: {
      ...process.env,
      TMPDIR: tmpDir,
      XDG_CACHE_HOME: context.cacheHome.dir,
      npm_config_registry: context.registry.url,
    },
  });
  return stdout;
}

/** Stands in for the trust-policy check, so that a test does not run pnpm or reach the network. */
function skipTrustStep(): Promise<boolean> {
  return Promise.resolve(false);
}

/** Starts a registry that serves `PACKUMENT` with `ETAG` and answers a matching `If-None-Match` with `304`. */
async function startRegistry(): Promise<FixtureRegistry> {
  const requests: FixtureRegistry['requests'] = [];
  const server = createServer((request, response) => {
    if (request.url !== `/${PACKAGE_NAME}`) {
      response.writeHead(404).end();
      return;
    }

    const ifNoneMatch = readHeader(request.headers, 'if-none-match');
    const status = ifNoneMatch === ETAG ? 304 : 200;
    requests.push({ ifNoneMatch, status });
    if (status === 304) {
      response.writeHead(304, { etag: ETAG }).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json', etag: ETAG }).end(JSON.stringify(PACKUMENT));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const { port } = readAddress(server);
  return { requests, server, url: `http://127.0.0.1:${port}/` };
}

// endregion | Helpers
