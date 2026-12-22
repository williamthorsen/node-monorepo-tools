import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { UserError } from '@williamthorsen/nmr-core';
import { createTempTree, type TempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { silenceConsole } from '@williamthorsen/toolbelt.vitest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PublishCommandError } from '../../clients/package-manager/package-manager.ts';
import { makeFakeNpm } from '../../test-utils/makeFakeNpm.ts';
import { type PublishFailureCircumstances, writePublishFailureReport } from '../writePublishFailureReport.ts';

const PNPM_404_OUTPUT = [
  'Error: ERR_PNPM_FAILED_TO_PUBLISH',
  '  × Failed to publish package @scope/widget@1.0.0 (status 404 Not',
  '  │ Found): {"error":"Not found"}',
].join('\n');

describe(writePublishFailureReport, () => {
  let tree: TempTree;
  let root: string;
  let reportPath: string;
  let circumstances: PublishFailureCircumstances;

  beforeEach(() => {
    tree = createTempTree({}, { prefix: 'publish-report-' });
    root = tree.dir;
    reportPath = join(root, 'report.json');
    const workspacePath = dirname(
      tree.writeJson('packages/widget/package.json', { name: '@scope/widget', version: '1.0.0' }),
    );
    circumstances = {
      repository: 'acme/widgets',
      tag: 'widget-v1.0.0',
      workflowRef: 'acme/widgets/.github/workflows/release.yaml@refs/tags/widget-v1.0.0',
      workspacePath,
    };
  });

  afterEach(() => {
    tree[Symbol.dispose]();
  });

  it('writes the trusted-publisher remedy for the calling workflow when npm rejects the publish', () => {
    const npm = makeFakeNpm();

    writePublishFailureReport(
      reportPath,
      new PublishCommandError('Command failed', PNPM_404_OUTPUT),
      circumstances,
      'plain',
      npm,
    );

    expect(readReport()).toMatchObject({
      cause: 'oidc-trust',
      tag: 'widget-v1.0.0',
      packageName: '@scope/widget',
      remedy: [
        { command: 'npm trust list @scope/widget' },
        { command: 'npm trust github @scope/widget --file release.yaml --repository acme/widgets --allow-publish' },
      ],
    });
    expect(npm.viewVersion).toHaveBeenCalledExactlyOnceWith('@scope/widget', undefined);
  });

  it('reports a first publish when npm does not list the package', () => {
    const npm = makeFakeNpm({ viewVersion: () => ({ ok: false, error: { code: 'E404', summary: 'Not found' } }) });

    writePublishFailureReport(
      reportPath,
      new PublishCommandError('Command failed', PNPM_404_OUTPUT),
      circumstances,
      'plain',
      npm,
    );

    expect(readReport()).toMatchObject({ cause: 'package-not-on-registry' });
  });

  it('does not query the registry for a failure other than a rejected publish', () => {
    const npm = makeFakeNpm();

    writePublishFailureReport(reportPath, new UserError('Working tree is not clean.'), circumstances, 'plain', npm);

    expect(readReport()).toMatchObject({ cause: 'unknown', errorLine: 'Working tree is not clean.' });
    expect(npm.viewVersion).not.toHaveBeenCalled();
  });

  it('warns instead of throwing when the report cannot be written', () => {
    using silent = silenceConsole(['warn']);

    writePublishFailureReport(
      join(root, 'missing', 'report.json'),
      new UserError('boom'),
      circumstances,
      'plain',
      makeFakeNpm(),
    );

    expect(silent.warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(`Cannot write the publish failure report to ${join(root, 'missing', 'report.json')}`),
    );
  });

  /** Reads the report that the test wrote. */
  function readReport(): unknown {
    return JSON.parse(readFileSync(reportPath, 'utf8'));
  }
});
