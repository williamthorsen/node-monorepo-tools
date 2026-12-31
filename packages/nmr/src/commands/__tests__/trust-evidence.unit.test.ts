import { describe, expect, it } from 'vitest';

import { assessTrust, normalizeRepositoryUrl } from '../trust-evidence.ts';

const REPOSITORY = { type: 'git', url: 'git+https://github.com/vercel/vercel.git' };
const MAINTAINERS = [{ name: 'vercel-release-bot' }, { name: 'zeit-bot' }];

describe(assessTrust, () => {
  it('classifies a dropped provenance under an unchanged trusted publisher as lesser', () => {
    const packument = buildPackument([
      ['3.30.7', '2026-01-01', release({ provenance: true, oidcConfigId: 'oidc:a' })],
      ['3.30.8', '2026-02-01', release({ oidcConfigId: 'oidc:b' })],
      ['3.35.2', '2026-03-01', release({ oidcConfigId: 'oidc:c' })],
    ]);

    const assessment = assessTrust(packument, '@vercel/frameworks', '3.35.2');

    expect(assessment).toMatchObject({
      status: 'assessed',
      class: 'lesser',
      evidence: undefined,
      priorEvidence: 'trustedPublisher',
      hasTrustedPublisher: true,
      previousVersion: '3.30.8',
      repository: { isChanged: false },
      maintainers: { added: [], removed: [] },
      installScripts: [],
      oidcConfigId: { current: 'oidc:c', previous: 'oidc:b', previousVersion: '3.30.8', isChanged: true },
      riskReasons: [],
    });
  });

  it.each([
    ['the trusted publisher is gone', { trustedPublisher: false }, 'no trusted publisher'],
    ['the repository changed', { repository: 'https://github.com/someone/else' }, 'repository changed'],
    ['the maintainers changed', { maintainers: [{ name: 'stranger' }] }, 'maintainers changed'],
    ['an install script appears', { scripts: { postinstall: 'node x.js' } }, 'install scripts (postinstall)'],
  ] satisfies Array<[string, ReleaseOptions, string]>)(
    'classifies the version as risky when %s',
    (_case, options, reason) => {
      const packument = buildPackument([
        ['1.0.0', '2026-01-01', release({ provenance: true })],
        ['1.0.1', '2026-02-01', release(options)],
      ]);

      const assessment = assessTrust(packument, 'pkg', '1.0.1');

      expect(assessment).toMatchObject({ status: 'assessed', class: 'risky', riskReasons: [reason] });
    },
  );

  it('compares by publish time and skips prereleases for a stable version, as pnpm does', () => {
    const packument = buildPackument([
      ['2.0.0-beta.1', '2026-01-01', release({ provenance: true, approver: true })],
      ['1.0.0', '2026-01-02', release({ provenance: true })],
      ['1.0.1', '2026-01-03', release({})],
      ['0.9.9', '2026-01-04', release({})],
    ]);

    const assessment = assessTrust(packument, 'pkg', '1.0.1');

    expect(assessment).toMatchObject({ priorEvidence: 'trustedPublisher', previousVersion: '1.0.0' });
  });

  it('reports a version that the packument lacks as unavailable and risky', () => {
    expect(assessTrust(buildPackument([]), 'pkg', '1.0.0')).toMatchObject({ status: 'unavailable', class: 'risky' });
  });
});

describe(normalizeRepositoryUrl, () => {
  it.each([
    'git+https://github.com/x/y.git',
    'https://github.com/x/y',
    'git@github.com:x/y.git',
    'git://github.com/X/y/',
  ])('normalizes %s', (url) => {
    expect(normalizeRepositoryUrl(url)).toBe('github.com/x/y');
  });
});

// region | Helpers

interface ReleaseOptions {
  approver?: boolean;
  maintainers?: Array<{ name: string }>;
  oidcConfigId?: string;
  provenance?: boolean;
  repository?: string;
  scripts?: Record<string, string>;
  trustedPublisher?: boolean;
}

/** Builds a full packument from `[version, date, manifest]` entries. */
function buildPackument(entries: Array<[string, string, Record<string, unknown>]>): Record<string, unknown> {
  return {
    name: 'pkg',
    time: Object.fromEntries(entries.map(([version, date]) => [version, `${date}T00:00:00.000Z`])),
    versions: Object.fromEntries(entries.map(([version, , manifest]) => [version, { version, ...manifest }])),
  };
}

/** Builds a version manifest that a trusted publisher published, unless `options` say otherwise. */
function release(options: ReleaseOptions): Record<string, unknown> {
  const trustedPublisher =
    options.trustedPublisher === false ? undefined : { id: 'github', oidcConfigId: options.oidcConfigId ?? 'oidc:a' };
  return {
    _npmUser: {
      name: 'GitHub Actions',
      ...(trustedPublisher && { trustedPublisher }),
      ...(options.approver && { approver: {} }),
    },
    dist: options.provenance
      ? { attestations: { provenance: { predicateType: 'https://slsa.dev/provenance/v1' } } }
      : {},
    maintainers: options.maintainers ?? MAINTAINERS,
    repository: options.repository ?? REPOSITORY,
    ...(options.scripts && { scripts: options.scripts }),
  };
}

// endregion | Helpers
