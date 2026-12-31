import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { isRecord } from '@williamthorsen/nmr-core';

/** A registry served from memory on a local port, which `close` stops. */
export interface StubRegistry {
  url: string;
  close: () => Promise<void>;
}

/** A version of a stub package: when it was published and the manifest fields that the trust check reads. */
export interface StubVersion {
  publishedAt: string;
  manifest?: Record<string, unknown>;
}

/** Fields that mark a version as published by a trusted publisher with a provenance attestation. */
export const TRUSTED_WITH_PROVENANCE = {
  _npmUser: { name: 'GitHub Actions', trustedPublisher: { id: 'github', oidcConfigId: 'oidc:a' } },
  dist: { attestations: { provenance: { predicateType: 'https://slsa.dev/provenance/v1' } } },
};

/** Fields that mark a version as published by a trusted publisher without provenance. */
export const TRUSTED_WITHOUT_PROVENANCE = {
  _npmUser: { name: 'GitHub Actions', trustedPublisher: { id: 'github', oidcConfigId: 'oidc:b' } },
};

/**
 * Starts a registry on 127.0.0.1 that serves a full packument for each package in `packages`, whatever the request's
 * `Accept` header, and 404 for any other path.
 */
export async function startStubRegistry(packages: Record<string, Record<string, StubVersion>>): Promise<StubRegistry> {
  const server = createServer((request, response) => {
    const name = decodeURIComponent((request.url ?? '/').slice(1));
    const versions = packages[name];
    if (versions === undefined) {
      response.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"Not found"}');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(buildPackument(name, versions)));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = readAddress(server);
  const url = `http://127.0.0.1:${port}/`;

  /** Builds the packument that the registry serves for `name`. */
  function buildPackument(packageName: string, versions: Record<string, StubVersion>): Record<string, unknown> {
    const entries = Object.entries(versions);
    const tarballBase = `${url}${packageName}/-/${packageName.split('/').at(-1) ?? packageName}`;
    return {
      name: packageName,
      'dist-tags': { latest: entries.at(-1)?.[0] ?? '0.0.0' },
      time: Object.fromEntries(entries.map(([version, entry]) => [version, entry.publishedAt])),
      versions: Object.fromEntries(
        entries.map(([version, entry]) => {
          const manifestDist = entry.manifest?.['dist'];
          return [
            version,
            {
              name: packageName,
              version,
              ...entry.manifest,
              dist: {
                ...(isRecord(manifestDist) && manifestDist),
                tarball: `${tarballBase}-${version}.tgz`,
                integrity: `sha512-${Buffer.from(`${packageName}@${version}`).toString('base64')}`,
              },
            },
          ];
        }),
      ),
    };
  }

  return {
    url,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

// region | Helpers

/** Returns the address of a server listening on a TCP port. */
function readAddress(server: Server): AddressInfo {
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('The stub registry is not on a TCP port');
  return address;
}

// endregion | Helpers
