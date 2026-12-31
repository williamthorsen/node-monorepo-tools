import { describe, expect, it } from 'vitest';

import type { AssessedVersion } from '../trust-evidence.ts';
import { appendTrustExcludes, findStaleExcludes, renderExcludeReason } from '../trust-exclude-writer.ts';

const WORKSPACE = `packages:
  - 'packages/*'

# Refuse a release whose provenance is weaker than that of an earlier release.
trustPolicy: no-downgrade

trustPolicyExclude:
  # Reviewed by hand.
  - 'kept@1.0.0'
  - '@scope/*'

savePrefix: ''
`;

describe(appendTrustExcludes, () => {
  it('appends each entry under its reason and leaves the rest of the file as written', () => {
    const result = appendTrustExcludes(WORKSPACE, [
      { name: '@vercel/frameworks', version: '3.35.2', reason: 'lesser' },
    ]);

    expect(result).toBe(
      WORKSPACE.replace("  - '@scope/*'\n", "  - '@scope/*'\n  # lesser\n  - '@vercel/frameworks@3.35.2'\n"),
    );
  });

  it('creates the key when the file does not declare it', () => {
    const result = appendTrustExcludes('trustPolicy: no-downgrade\n', [{ name: 'a', version: '1.0.0', reason: 'why' }]);

    expect(result).toBe("trustPolicy: no-downgrade\ntrustPolicyExclude:\n  # why\n  - 'a@1.0.0'\n");
  });

  it('skips a version that an existing entry already covers', () => {
    const entries = [
      { name: 'kept', version: '1.0.0', reason: 'exact' },
      { name: '@scope/tool', version: '2.0.0', reason: 'glob' },
    ];

    expect(appendTrustExcludes(WORKSPACE, entries)).toBe(WORKSPACE);
  });
});

describe(findStaleExcludes, () => {
  it('returns exact-version entries that the tree does not resolve, and never a name pattern', () => {
    const source =
      "trustPolicyExclude:\n  - 'gone@1.0.0'\n  - 'kept@1.0.0 || 1.0.1'\n  - 'any-version'\n  - '@scope/*'\n";

    expect(findStaleExcludes(source, [{ name: 'kept', version: '1.0.1' }])).toStrictEqual(['gone@1.0.0']);
  });
});

describe(renderExcludeReason, () => {
  it('states the comparison, the unchanged facts, and an oidcConfigId change', () => {
    const assessment: AssessedVersion = {
      status: 'assessed',
      name: '@vercel/frameworks',
      version: '3.35.2',
      class: 'lesser',
      evidence: undefined,
      priorEvidence: 'trustedPublisher',
      hasTrustedPublisher: true,
      previousVersion: '3.35.1',
      repository: { current: 'github.com/vercel/vercel', previous: 'github.com/vercel/vercel', isChanged: false },
      maintainers: { added: [], removed: [] },
      installScripts: [],
      oidcConfigId: { current: 'oidc:c', previous: 'oidc:b', previousVersion: '3.30.8', isChanged: true },
      riskReasons: [],
    };

    expect(renderExcludeReason(assessment, '2026-12-31')).toBe(
      'earlier releases had trusted publisher with provenance, this one no trust evidence; trusted publisher ' +
        'present; repository and maintainers unchanged; no install scripts; oidcConfigId changed since 3.30.8 ' +
        '(reviewed by nmr upgrade:trust, 2026-12-31)',
    );
  });
});
