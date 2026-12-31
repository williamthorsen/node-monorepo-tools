import { isRecord } from '@williamthorsen/nmr-core';

/** The evidence of trust that pnpm's `no-downgrade` policy ranks, weakest first. */
export type TrustLevel = 'provenance' | 'trustedPublisher' | 'stagedPublish';

/** Whether pnpm's `trustPolicyExclude` may admit a flagged version after review. */
export type TrustClass = 'lesser' | 'risky';

/** The lifecycle scripts that npm runs when it installs a package. */
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall'];

/** pnpm's rank of each trust level: A version is refused when an earlier release ranks higher. */
const TRUST_RANK: Record<TrustLevel, number> = { provenance: 1, trustedPublisher: 2, stagedPublish: 3 };

/** The evidence that a flagged version's packument shows, and the class that follows from it. */
export interface AssessedVersion {
  status: 'assessed';
  name: string;
  version: string;
  class: TrustClass;
  /** This version's trust level, as pnpm ranks it. */
  evidence: TrustLevel | undefined;
  /** The strongest trust level among the releases published before this one, as pnpm ranks them. */
  priorEvidence: TrustLevel | undefined;
  /** Whether `_npmUser.trustedPublisher` is present, which pnpm counts only together with provenance. */
  hasTrustedPublisher: boolean;
  /** The release published immediately before this one, against which the remaining facts compare. */
  previousVersion: string | undefined;
  repository: { current: string | undefined; previous: string | undefined; isChanged: boolean };
  maintainers: { added: string[]; removed: string[] };
  installScripts: string[];
  oidcConfigId: {
    current: string | undefined;
    previous: string | undefined;
    /** The most recent earlier release with a trusted publisher, which `previous` comes from. */
    previousVersion: string | undefined;
    isChanged: boolean;
  };
  /** Each fact that makes the version risky, in reading order; empty for a lesser version. */
  riskReasons: string[];
}

/** A flagged version whose packument could not be read, which is never admitted without review. */
export interface UnavailableVersion {
  status: 'unavailable';
  name: string;
  version: string;
  class: 'risky';
  detail: string;
}

export type TrustAssessment = AssessedVersion | UnavailableVersion;

/**
 * Assesses `version` of the package that `packument` describes: its trust evidence against that of earlier
 * releases, by pnpm's rules, and whether it is a lesser downgrade (provenance dropped while the trusted publisher,
 * repository, and maintainers stay, without install scripts) or a risky one.
 */
export function assessTrust(packument: unknown, name: string, version: string): TrustAssessment {
  const releases = readReleases(packument);
  const current = releases.find((release) => release.version === version);
  if (current === undefined) {
    return { status: 'unavailable', name, version, class: 'risky', detail: `the packument lacks ${version}` };
  }

  const earlier = releases
    .filter((release) => release.publishedAt < current.publishedAt)
    .filter((release) => isPrerelease(version) || !isPrerelease(release.version))
    .toSorted((a, b) => b.publishedAt - a.publishedAt);
  const previous = earlier[0];
  const previousWithPublisher = earlier.find((release) => readTrustedPublisher(release.manifest) !== undefined);

  const trustedPublisher = readTrustedPublisher(current.manifest);
  const currentRepository = readRepositoryUrl(current.manifest);
  const previousRepository = previous && readRepositoryUrl(previous.manifest);
  const repository = {
    current: currentRepository,
    previous: previousRepository,
    isChanged: previous !== undefined && currentRepository !== previousRepository,
  };

  const currentMaintainers = readMaintainers(current.manifest);
  const previousMaintainers = previous ? readMaintainers(previous.manifest) : currentMaintainers;
  const maintainers = {
    added: currentMaintainers.filter((maintainer) => !previousMaintainers.includes(maintainer)),
    removed: previousMaintainers.filter((maintainer) => !currentMaintainers.includes(maintainer)),
  };

  const oidcCurrent = trustedPublisher?.oidcConfigId;
  const oidcPrevious = previousWithPublisher && readTrustedPublisher(previousWithPublisher.manifest)?.oidcConfigId;
  const installScripts = readInstallScripts(current.manifest);

  const riskReasons = [
    ...(trustedPublisher === undefined ? ['no trusted publisher'] : []),
    ...(repository.isChanged ? ['repository changed'] : []),
    ...(maintainers.added.length > 0 || maintainers.removed.length > 0 ? ['maintainers changed'] : []),
    ...(installScripts.length > 0 ? [`install scripts (${installScripts.join(', ')})`] : []),
  ];

  return {
    status: 'assessed',
    name,
    version,
    class: riskReasons.length === 0 ? 'lesser' : 'risky',
    evidence: readTrustLevel(current.manifest),
    priorEvidence: findStrongestLevel(earlier),
    hasTrustedPublisher: trustedPublisher !== undefined,
    previousVersion: previous?.version,
    repository,
    maintainers,
    installScripts,
    oidcConfigId: {
      current: oidcCurrent,
      previous: oidcPrevious,
      previousVersion: previousWithPublisher?.version,
      isChanged: oidcCurrent !== undefined && oidcPrevious !== undefined && oidcCurrent !== oidcPrevious,
    },
    riskReasons,
  };
}

/** Returns the label under which a report names a trust level. */
export function describeTrustLevel(level: TrustLevel | undefined): string {
  switch (level) {
    case 'stagedPublish':
      return 'staged publish';
    case 'trustedPublisher':
      return 'trusted publisher with provenance';
    case 'provenance':
      return 'provenance';
    case undefined:
      return 'no trust evidence';
  }
}

/**
 * Returns `url` without the `git+` prefix, the protocol, a trailing `.git`, or a trailing slash, so that two
 * spellings of one repository compare equal.
 */
export function normalizeRepositoryUrl(url: string): string {
  return url
    .trim()
    .replace(/^git\+/, '')
    .replace(/^[a-z]+:\/\//i, '')
    .replace(/^git@([^:]+):/, '$1/')
    .replace(/\/$/, '')
    .replace(/\.git$/, '')
    .toLowerCase();
}

// region | Helpers

interface Release {
  version: string;
  publishedAt: number;
  manifest: Record<string, unknown>;
}

/** Returns the strongest trust level among `releases`. */
function findStrongestLevel(releases: readonly Release[]): TrustLevel | undefined {
  let strongest: TrustLevel | undefined;
  for (const release of releases) {
    const level = readTrustLevel(release.manifest);
    if (level !== undefined && (strongest === undefined || TRUST_RANK[level] > TRUST_RANK[strongest])) {
      strongest = level;
    }
  }
  return strongest;
}

/** Returns whether `version` is a prerelease: a `-` before any build metadata. */
function isPrerelease(version: string): boolean {
  return version.split('+', 1)[0]?.includes('-') ?? false;
}

/** Returns the lifecycle scripts that npm runs at install time, as the manifest declares them. */
function readInstallScripts(manifest: Record<string, unknown>): string[] {
  const scripts = manifest['scripts'];
  if (!isRecord(scripts)) return [];
  return INSTALL_SCRIPTS.filter((script) => typeof scripts[script] === 'string');
}

/** Returns the sorted names of the version's maintainers. */
function readMaintainers(manifest: Record<string, unknown>): string[] {
  const maintainers = manifest['maintainers'];
  if (!Array.isArray(maintainers)) return [];
  const names = maintainers.flatMap((maintainer: unknown) =>
    isRecord(maintainer) && typeof maintainer['name'] === 'string' ? maintainer['name'] : [],
  );
  return names.toSorted();
}

/** Returns the record at `key` of `record`, or an empty record when the value is not one. */
function readRecord(record: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = record[key];
  return isRecord(value) ? value : {};
}

/** Returns every version of the packument that has a publish time, with its manifest. */
function readReleases(packument: unknown): Release[] {
  if (!isRecord(packument) || !isRecord(packument['versions']) || !isRecord(packument['time'])) return [];
  const time = packument['time'];
  const versions = packument['versions'];
  return Object.entries(versions).flatMap(([version, manifest]) => {
    const timestamp = time[version];
    if (!isRecord(manifest) || typeof timestamp !== 'string') return [];
    const publishedAt = Date.parse(timestamp);
    return Number.isNaN(publishedAt) ? [] : { version, publishedAt, manifest };
  });
}

/** Returns the normalized repository URL that the manifest declares. */
function readRepositoryUrl(manifest: Record<string, unknown>): string | undefined {
  const repository = manifest['repository'];
  const url = isRecord(repository) ? repository['url'] : repository;
  return typeof url === 'string' && url !== '' ? normalizeRepositoryUrl(url) : undefined;
}

/** Returns the manifest's `_npmUser.trustedPublisher`, with its `oidcConfigId` when that is a string. */
function readTrustedPublisher(manifest: Record<string, unknown>): { oidcConfigId: string | undefined } | undefined {
  const npmUser = manifest['_npmUser'];
  const trustedPublisher = isRecord(npmUser) ? npmUser['trustedPublisher'] : undefined;
  if (!isRecord(trustedPublisher)) return undefined;
  const oidcConfigId = trustedPublisher['oidcConfigId'];
  return { oidcConfigId: typeof oidcConfigId === 'string' ? oidcConfigId : undefined };
}

/** Returns the manifest's trust level, by the rules of pnpm's `getTrustEvidence`. */
function readTrustLevel(manifest: Record<string, unknown>): TrustLevel | undefined {
  const npmUser = readRecord(manifest, '_npmUser');
  if (npmUser['approver']) return 'stagedPublish';

  const hasProvenance = Boolean(readRecord(readRecord(manifest, 'dist'), 'attestations')['provenance']);
  if (npmUser['trustedPublisher'] && hasProvenance) return 'trustedPublisher';
  if (hasProvenance) return 'provenance';
  return undefined;
}

// endregion | Helpers
