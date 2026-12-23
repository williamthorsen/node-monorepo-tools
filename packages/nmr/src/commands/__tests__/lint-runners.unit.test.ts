import { Writable } from 'node:stream';

import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { makeFixture } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it as baseIt } from 'vitest';

import { findRunnerFindings, runLintRunners } from '../lint-runners.ts';

const FILE = '.github/workflows/ci.yaml';

const it = baseIt.extend(
  'tree',
  makeFixture(() => createTempTree({}, { prefix: 'nmr-lint-runners-' })),
);

describe(findRunnerFindings, () => {
  it('reports a job that names a hosted label, with its file, line, job, and label', () => {
    const text = ['on: push', 'jobs:', '  build:', '    runs-on: ubuntu-latest', '    steps: []'].join('\n');

    expect(findRunnerFindings(FILE, text)).toStrictEqual([
      {
        file: FILE,
        line: 4,
        message:
          'job build: runs on GitHub-hosted ubuntu-latest; select vars.CI_RUNS_ON, or add ' +
          "'# nmr-disable-next-line hosted-runner -- <reason>' above runs-on",
      },
    ]);
  });

  it.each([
    ['a list of hosted labels', "['ubuntu-24.04', 'windows-latest']", ['ubuntu-24.04', 'windows-latest']],
    [
      'a hosted literal in an expression',
      "${{ github.event_name == 'push' && 'macos-14' || 'self-hosted' }}",
      ['macos-14'],
    ],
  ])('reports %s', (_case, runsOn, labels) => {
    expect(findLabels(workflowWithRunsOn(runsOn))).toStrictEqual([labels.join(', ')]);
  });

  it.each([
    ['a CI_RUNS_ON expression', "${{ vars.CI_RUNS_ON && fromJSON(vars.CI_RUNS_ON) || 'ubuntu-latest' }}"],
    ['a self-hosted label', 'self-hosted'],
    ['a list with a self-hosted label', "['ubuntu-latest', 'self-hosted']"],
    ['a runner group', '{ group: pool }'],
    ['an expression that does not resolve to literals', '${{ fromJSON(needs.setup.outputs.runner) }}'],
  ])('passes %s', (_case, runsOn) => {
    expect(findRunnerFindings(FILE, workflowWithRunsOn(runsOn))).toStrictEqual([]);
  });

  it('reports the hosted values of a matrix key, including its include entries', () => {
    const text = [
      'on: push',
      'jobs:',
      '  test:',
      '    strategy:',
      '      matrix:',
      '        os: [ubuntu-latest, self-hosted]',
      '        include:',
      '          - os: windows-latest',
      '    runs-on: ${{ matrix.os }}',
    ].join('\n');

    expect(findLabels(text)).toStrictEqual(['ubuntu-latest, windows-latest']);
  });

  it('passes a matrix given as an expression', () => {
    const text = [
      'on: push',
      'jobs:',
      '  test:',
      '    strategy:',
      '      matrix: ${{ fromJSON(needs.setup.outputs.matrix) }}',
      '    runs-on: ${{ matrix.os }}',
    ].join('\n');

    expect(findRunnerFindings(FILE, text)).toStrictEqual([]);
  });

  it('reports the hosted default of a workflow_call input that runs-on reads', () => {
    const text = [
      'on:',
      '  workflow_call:',
      '    inputs:',
      '      runner:',
      '        type: string',
      '        default: ubuntu-latest',
      'jobs:',
      '  build:',
      '    runs-on: ${{ inputs.runner }}',
    ].join('\n');

    expect(findLabels(text)).toStrictEqual(['ubuntu-latest']);
  });

  it('passes a job preceded by the directive with a reason', () => {
    const text = [
      'on: push',
      'jobs:',
      '  publish:',
      '    # nmr-disable-next-line hosted-runner -- npm generates provenance only on GitHub-hosted runners',
      '    runs-on: ubuntu-latest',
    ].join('\n');

    expect(findRunnerFindings(FILE, text)).toStrictEqual([]);
  });

  it.each([
    [
      'without a reason',
      '# nmr-disable-next-line hosted-runner',
      'nmr-disable-next-line hosted-runner is missing a reason after --',
    ],
    [
      'with an empty reason',
      '# nmr-disable-next-line hosted-runner --',
      'nmr-disable-next-line hosted-runner is missing a reason after --',
    ],
    [
      'with an unknown rule',
      '# nmr-disable-next-line hosted -- reason',
      'nmr-disable-next-line names unknown rule hosted',
    ],
    [
      'without a rule',
      '# nmr-disable-next-line',
      "malformed directive; expected '# nmr-disable-next-line hosted-runner -- <reason>'",
    ],
  ])('reports a directive %s and does not honor it', (_case, directive, message) => {
    const text = ['on: push', 'jobs:', '  build:', `    ${directive}`, '    runs-on: ubuntu-latest'].join('\n');

    const findings = findRunnerFindings(FILE, text);

    expect(findings.map((finding) => [finding.line, finding.message])).toStrictEqual([
      [4, message],
      [5, expect.stringContaining('runs on GitHub-hosted ubuntu-latest')],
    ]);
  });

  it('reports a reusable-workflow call that passes a hosted label as an input', () => {
    const text = [
      'on: push',
      'jobs:',
      '  quality:',
      '    uses: owner/repo/.github/workflows/check.yaml@v1',
      '    with:',
      '      node-version: 24',
      '      runner: \'["ubuntu-latest"]\'',
    ].join('\n');

    expect(findRunnerFindings(FILE, text)).toStrictEqual([
      {
        file: FILE,
        line: 7,
        message:
          'job quality: input runner passes GitHub-hosted ubuntu-latest; pass a self-hosted selection, or add ' +
          "'# nmr-disable-next-line hosted-runner -- <reason>' above the input",
      },
    ]);
  });

  it('passes a call input preceded by the directive, and an input that mixes hosted and self-hosted labels', () => {
    const text = [
      'on: push',
      'jobs:',
      '  quality:',
      '    uses: owner/repo/.github/workflows/check.yaml@v1',
      '    with:',
      '      # nmr-disable-next-line hosted-runner -- the callee needs a hosted image',
      '      runner: ubuntu-latest',
      '      fallback: \'["ubuntu-latest", "self-hosted"]\'',
    ].join('\n');

    expect(findRunnerFindings(FILE, text)).toStrictEqual([]);
  });

  it('reports a workflow that cannot be parsed', () => {
    const [finding] = findRunnerFindings(FILE, 'jobs:\n  build: [unclosed\n');

    expect(finding?.message).toMatch(/^cannot parse the workflow: /);
  });
});

describe(runLintRunners, () => {
  it('passes a repo without a workflows directory', async ({ tree }) => {
    const stdout = createSink();

    await expect(runLintRunners([], tree.dir, stdout, createSink())).resolves.toBe(0);
    expect(stdout.text).toBe('No workflows to check: .github/workflows/ does not exist.\n');
  });

  it('checks every workflow, or only the files that the operands name, and fails on a finding', async ({ tree }) => {
    tree.writeAll({
      '.github/workflows/hosted.yml': workflowWithRunsOn('ubuntu-latest'),
      '.github/workflows/self-hosted.yaml': workflowWithRunsOn('self-hosted'),
      '.github/workflows/notes.md': 'runs-on: ubuntu-latest\n',
    });

    const all = createSink();
    await expect(runLintRunners([], tree.dir, all, createSink())).resolves.toBe(1);
    expect(all.text).toMatch(/^\.github\/workflows\/hosted\.yml:4: job build: runs on GitHub-hosted ubuntu-latest;/);
    expect(all.text.trim().split('\n')).toHaveLength(1);

    const narrowed = createSink();
    await expect(
      runLintRunners(['.github/workflows/self-hosted.yaml'], tree.dir, narrowed, createSink()),
    ).resolves.toBe(0);
    expect(narrowed.text).toBe('');
  });
});

// region | Helpers

/** A writable stream that collects what is written to it. */
function createSink(): Writable & { text: string } {
  const sink = Object.assign(
    new Writable({
      write(chunk: Buffer | string, _encoding, callback) {
        sink.text += String(chunk);
        callback();
      },
    }),
    { text: '' },
  );
  return sink;
}

/** Returns the labels that each finding of a workflow reports. */
function findLabels(text: string): string[] {
  return findRunnerFindings(FILE, text).map((finding) => /GitHub-hosted (.*?);/.exec(finding.message)?.[1] ?? '');
}

/** Builds a workflow whose one job's `runs-on` is the given YAML value, on line 4. */
function workflowWithRunsOn(runsOn: string): string {
  return ['on: push', 'jobs:', '  build:', `    runs-on: ${runsOn}`, '    steps: []'].join('\n');
}

// endregion | Helpers
