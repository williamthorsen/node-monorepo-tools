import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';

import { isRecord } from '../packages/nmr-core/src/portable/isRecord.ts';
import { listSteps, readJob, readReusableWorkflow } from '../test-utils/workflows.ts';

const RUN_URL = 'https://github.com/acme/widgets/actions/runs/42/attempts/1';
const RUN_ID = '42';
const SHA = '0123456789abcdef0123456789abcdef01234567';

const TRUST_REPORT = {
  reportVersion: 1,
  cause: 'oidc-trust',
  summary: 'npm rejected the trusted publish of @acme/nmr',
  tag: 'nmr-v2.4.0',
  packageName: '@acme/nmr',
  errorLine: 'Failed to publish package @acme/nmr@2.4.0 (status 404 Not Found)',
  remedy: [
    { text: "Inspect the package's trusted publisher:", command: 'npm trust list @acme/nmr' },
    {
      text: "Point it at this repository's publish workflow:",
      command: 'npm trust github @acme/nmr --file release.yaml --repository acme/widgets --allow-publish',
    },
  ],
};

interface Issue {
  number: number;
  title: string;
  body?: string;
  pull_request?: unknown;
}

/** Signature of a script that `actions/github-script` runs, limited to the parameters that this one reads. */
type GithubScript = (
  github: ReturnType<typeof createGithubMock>,
  context: { repo: { owner: string; repo: string } },
  core: ReturnType<typeof createCoreMock>,
) => Promise<void>;

const workflow = readReusableWorkflow('publish');
const reportJob = readJob(workflow, 'report-outcome');

describe('publish.reusable.yaml wires the outcome report', () => {
  it('runs after the publish job, whatever its result, outside a dry run', () => {
    expect(reportJob['needs']).toBe('publish');
    expect(reportJob['if']).toBe('${{ always() && !inputs.dry-run }}');
    expect(listSteps(reportJob)[0]?.env?.['PUBLISH_RESULT']).toBe('${{ needs.publish.result }}');
  });

  it('grants `issues: write` to the report job alone', () => {
    expect(reportJob['permissions']).toStrictEqual({ issues: 'write' });
    expect(readJob(workflow, 'publish')['permissions']).toBeUndefined();
    expect(workflow['permissions']).toStrictEqual({ 'id-token': 'write', contents: 'read' });
  });
});

describe("publish.reusable.yaml passes release-kit's failure report to the outcome report", () => {
  const publishJob = readJob(workflow, 'publish');
  const steps = listSteps(publishJob);

  it('names the report file for release-kit in the publish step', () => {
    expect(steps.find((step) => step.name === 'Publish')?.env?.['RELEASE_KIT_PUBLISH_REPORT']).toBe(
      '${{ runner.temp }}/publish-failure-report.json',
    );
  });

  it('exposes the report as a job output from a step that runs only on failure', () => {
    const exposeStep = steps.find((step) => step.name === 'Expose the failure report');

    expect(exposeStep).toMatchObject({ id: 'failure-report', if: '${{ failure() }}' });
    expect(exposeStep?.env?.['REPORT_PATH']).toBe('${{ runner.temp }}/publish-failure-report.json');
    expect(exposeStep?.run).toContain('echo "report<<$delimiter"');
    expect(publishJob['outputs']).toStrictEqual({ report: '${{ steps.failure-report.outputs.report }}' });
  });

  it('passes the job output to the outcome report', () => {
    expect(listSteps(reportJob)[0]?.env?.['PUBLISH_REPORT']).toBe('${{ needs.publish.outputs.report }}');
  });
});

describe('publish.reusable.yaml offers a dry run', () => {
  const publishStep = listSteps(readJob(workflow, 'publish')).find((step) => step.name === 'Publish');

  it('declares a `dry-run` input that defaults to false', () => {
    expect(readWorkflowCallInputs()['dry-run']).toMatchObject({ type: 'boolean', required: false, default: false });
  });

  it('passes `--dry-run` to release-kit only when the input is true', () => {
    expect(publishStep?.env?.['DRY_RUN']).toBe('${{ inputs.dry-run }}');
    expect(publishStep?.run).toContain('if [ "$DRY_RUN" = "true" ]; then\n  args+=("--dry-run")\nfi');
  });
});

describe('publish.reusable.yaml reports a failed publish as an issue', () => {
  let github: ReturnType<typeof createGithubMock>;
  let core: ReturnType<typeof createCoreMock>;

  beforeEach(() => {
    github = createGithubMock();
    core = createCoreMock();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('opens a labelled issue naming the tags when none is open', async () => {
    await runNotify({ tags: 'nmr-v2.4.0, ,release-kit-v18.5.0' });

    expect(github.rest.issues.create).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: 'acme',
        repo: 'widgets',
        title: 'Publish failed: nmr-v2.4.0, release-kit-v18.5.0',
        labels: ['publish-failure'],
        body: expect.stringContaining(`Run: ${RUN_URL}`),
      }),
    );
    expect(github.rest.issues.createComment).not.toHaveBeenCalled();
  });

  it('comments on the open issue with the same title rather than opening another', async () => {
    github.paginate.mockResolvedValue([
      { number: 7, title: 'Publish failed: nmr-v2.4.0', pull_request: {} },
      { number: 8, title: 'Publish failed: nmr-v2.4.0' },
    ]);

    await runNotify({ tags: 'nmr-v2.4.0' });

    expect(github.rest.issues.createComment).toHaveBeenCalledWith({
      owner: 'acme',
      repo: 'widgets',
      issue_number: 8,
      body: `Publish failed again: ${RUN_URL}`,
    });
    expect(github.rest.issues.create).not.toHaveBeenCalled();
  });

  it('searches only open issues that carry the label', async () => {
    await runNotify({ tags: 'nmr-v2.4.0' });

    expect(github.paginate).toHaveBeenCalledWith(
      github.rest.issues.listForRepo,
      expect.objectContaining({ state: 'open', labels: 'publish-failure' }),
    );
  });

  it('names the commit when no tags are given', async () => {
    await runNotify({ tags: '' });

    expect(github.rest.issues.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Publish failed: release tags on 0123456' }),
    );
  });

  it('creates the label when the repository does not have it', async () => {
    github.rest.issues.getLabel.mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404 }));

    await runNotify({ tags: 'nmr-v2.4.0' });

    const { color, description } = readPresetLabel('publish-failure');
    expect(github.rest.issues.createLabel).toHaveBeenCalledWith({
      owner: 'acme',
      repo: 'widgets',
      name: 'publish-failure',
      color,
      description,
    });
  });

  it('leaves an existing label as it is', async () => {
    await runNotify({ tags: 'nmr-v2.4.0' });

    expect(github.rest.issues.createLabel).not.toHaveBeenCalled();
  });

  it('accepts a label created concurrently by another run', async () => {
    github.rest.issues.getLabel.mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404 }));
    github.rest.issues.createLabel.mockRejectedValue(Object.assign(new Error('Validation Failed'), { status: 422 }));

    await runNotify({ tags: 'nmr-v2.4.0' });

    expect(github.rest.issues.create).toHaveBeenCalled();
  });

  it('fails when the issues API rejects the request', async () => {
    github.rest.issues.getLabel.mockRejectedValue(Object.assign(new Error('Issues are disabled'), { status: 410 }));

    await expect(runNotify({ tags: 'nmr-v2.4.0' })).rejects.toThrow('Issues are disabled');
  });

  it('comments on the open issue whose marker names the same tags, whatever its title', async () => {
    github.paginate.mockResolvedValue([{ number: 4, title: 'Fix the publish of nmr', body: markerFor('nmr-v2.4.0') }]);

    await runNotify({ tags: 'nmr-v2.4.0' });

    expect(github.rest.issues.createComment).toHaveBeenCalledWith(expect.objectContaining({ issue_number: 4 }));
    expect(github.rest.issues.create).not.toHaveBeenCalled();
  });

  it('gives the rerun command, states when the issue closes, and ends the body with the marker', async () => {
    await runNotify({ tags: 'nmr-v2.4.0, release-kit-v18.5.0' });

    expect(github.rest.issues.create).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.stringMatching(
          new RegExp(
            [
              `gh run rerun ${RUN_ID} --failed --repo acme/widgets`,
              'This issue closes once a publish of the same tags succeeds\\.',
              '<!-- publish-failure-key: nmr-v2\\.4\\.0,release-kit-v18\\.5\\.0 -->$',
            ].join('[\\s\\S]*'),
          ),
        ),
      }),
    );
  });

  it('titles the issue by the cause and leads the body with the diagnosis when a report exists', async () => {
    await runNotify({ report: JSON.stringify(TRUST_REPORT), tags: 'nmr-v2.4.0' });

    expect(github.rest.issues.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Publish failed: npm rejected the trusted publish of @acme/nmr',
        body: expect.stringMatching(
          new RegExp(
            [
              '^npm rejected the trusted publish of @acme/nmr\\.\n\n```\nFailed to publish package @acme/nmr@2\\.4\\.0 \\(status 404 Not Found\\)\n```',
              "To fix it:\n\n1\\. Inspect the package's trusted publisher:\n\n   ```sh\n   npm trust list @acme/nmr\n   ```",
              "2\\. Point it at this repository's publish workflow:\n\n   ```sh\n   npm trust github @acme/nmr --file release\\.yaml --repository acme/widgets --allow-publish\n   ```",
              `gh run rerun ${RUN_ID} --failed`,
              '<!-- publish-failure-key: nmr-v2\\.4\\.0 -->$',
            ].join('[\\s\\S]*'),
          ),
        ),
      }),
    );
  });

  it('adds the diagnosis to the comment on an issue that is already open', async () => {
    github.paginate.mockResolvedValue([
      { number: 4, title: 'Publish failed: nmr-v2.4.0', body: markerFor('nmr-v2.4.0') },
    ]);

    await runNotify({ report: JSON.stringify(TRUST_REPORT), tags: 'nmr-v2.4.0' });

    expect(github.rest.issues.createComment).toHaveBeenCalledWith(
      expect.objectContaining({
        issue_number: 4,
        body: expect.stringMatching(
          new RegExp(
            `^Publish failed again: ${RUN_URL}\n\nnpm rejected the trusted publish of @acme/nmr\\.[\\s\\S]*To fix it:`,
          ),
        ),
      }),
    );
  });

  it('files the generic issue, without a warning, when the publish job did not write a report', async () => {
    await runNotify({ report: '', tags: 'nmr-v2.4.0' });

    expect(github.rest.issues.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Publish failed: nmr-v2.4.0',
        body: expect.stringMatching(/^The Publish workflow failed/),
      }),
    );
    expect(core.warning).not.toHaveBeenCalled();
  });

  it.each([
    ['not JSON', '{"reportVersion":'],
    ['of another version', JSON.stringify({ ...TRUST_REPORT, reportVersion: 2 })],
    ['missing its remedy', JSON.stringify({ ...TRUST_REPORT, remedy: undefined })],
  ])('files the generic issue with a warning when the report is %s', async (_case, report) => {
    await runNotify({ report, tags: 'nmr-v2.4.0' });

    expect(github.rest.issues.create).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Publish failed: nmr-v2.4.0' }),
    );
    expect(core.warning).toHaveBeenCalledTimes(1);
  });

  /** Sets the step's environment for a failed publish and runs its script against the mocks. */
  async function runNotify({ report, tags }: { report?: string; tags: string }) {
    await runReport(github, core, { ...(report !== undefined && { report }), result: 'failure', tags });
  }
});

describe('publish.reusable.yaml closes the publish-failure issue once a publish succeeds', () => {
  let github: ReturnType<typeof createGithubMock>;
  let core: ReturnType<typeof createCoreMock>;

  beforeEach(() => {
    github = createGithubMock();
    core = createCoreMock();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('closes the issue whose marker names the same tags, with a comment linking the run', async () => {
    github.paginate.mockResolvedValue([
      { number: 5, title: 'Fix the publish of nmr', body: `Run: x\n\n${markerFor('nmr-v2.4.0')}` },
    ]);

    await runReport(github, core, { result: 'success', tags: 'nmr-v2.4.0' });

    expect(github.rest.issues.createComment).toHaveBeenCalledWith({
      owner: 'acme',
      repo: 'widgets',
      issue_number: 5,
      body: `Published by ${RUN_URL}.`,
    });
    expect(github.rest.issues.update).toHaveBeenCalledWith({
      owner: 'acme',
      repo: 'widgets',
      issue_number: 5,
      state: 'closed',
      state_reason: 'completed',
    });
  });

  it('closes an issue opened before the marker existed, by its title', async () => {
    github.paginate.mockResolvedValue([{ number: 6, title: 'Publish failed: nmr-v2.4.0', body: 'Run: x' }]);

    await runReport(github, core, { result: 'success', tags: 'nmr-v2.4.0' });

    expect(github.rest.issues.update).toHaveBeenCalledWith(
      expect.objectContaining({ issue_number: 6, state: 'closed' }),
    );
  });

  it('closes the issue for the same commit when no tags are given', async () => {
    github.paginate.mockResolvedValue([
      { number: 7, title: 'Publish failed', body: `<!-- publish-failure-key: commit:${SHA} -->` },
    ]);

    await runReport(github, core, { result: 'success', tags: '' });

    expect(github.rest.issues.update).toHaveBeenCalledWith(expect.objectContaining({ issue_number: 7 }));
  });

  it('leaves open an issue for other tags', async () => {
    github.paginate.mockResolvedValue([
      { number: 8, title: 'Publish failed: nmr-v2.5.0', body: markerFor('nmr-v2.5.0') },
      { number: 9, title: 'Publish failed: nmr-v2.4.0', body: markerFor('nmr-v2.4.0'), pull_request: {} },
    ]);

    await runReport(github, core, { result: 'success', tags: 'nmr-v2.4.0' });

    expect(github.rest.issues.update).not.toHaveBeenCalled();
    expect(github.rest.issues.createComment).not.toHaveBeenCalled();
  });

  it('does not create the label', async () => {
    github.rest.issues.getLabel.mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404 }));

    await runReport(github, core, { result: 'success', tags: 'nmr-v2.4.0' });

    expect(github.rest.issues.getLabel).not.toHaveBeenCalled();
    expect(github.rest.issues.createLabel).not.toHaveBeenCalled();
  });

  it('leaves every issue as it is when the publish job was cancelled', async () => {
    github.paginate.mockResolvedValue([
      { number: 5, title: 'Publish failed: nmr-v2.4.0', body: markerFor('nmr-v2.4.0') },
    ]);

    await runReport(github, core, { result: 'cancelled', tags: 'nmr-v2.4.0' });

    expect(github.paginate).not.toHaveBeenCalled();
    expect(github.rest.issues.create).not.toHaveBeenCalled();
    expect(github.rest.issues.update).not.toHaveBeenCalled();
  });
});

// region | Helpers

/** Creates a `core` mock exposing the members that the script calls. */
function createCoreMock() {
  return { info: vi.fn<(message: string) => void>(), warning: vi.fn<(message: string) => void>() };
}

/** Creates a `github` client mock exposing the members that the script calls, with an existing label by default. */
function createGithubMock() {
  return {
    paginate: vi.fn<(method: unknown, parameters: unknown) => Promise<Issue[]>>().mockResolvedValue([]),
    rest: {
      issues: {
        create: vi.fn().mockResolvedValue({ data: { number: 9 } }),
        createComment: vi.fn().mockResolvedValue({}),
        createLabel: vi.fn().mockResolvedValue({}),
        getLabel: vi.fn().mockResolvedValue({}),
        listForRepo: vi.fn(),
        update: vi.fn().mockResolvedValue({}),
      },
    },
  };
}

/** Compiles the report step's script into a function taking the parameters of `actions/github-script`. */
function loadScript(): GithubScript {
  const script = listSteps(reportJob)[0]?.with?.['script'];
  if (typeof script !== 'string') {
    throw new TypeError('The report-outcome job has no github-script step');
  }
  // The compiled source is the step's script wrapped as `actions/github-script` wraps it; its type is not inferable.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return -- `runInThisContext` returns `any`.
  return runInThisContext(`(async (github, context, core) => {\n${script}\n})`);
}

/** Returns the hidden marker by which the report job identifies the issue for `key`. */
function markerFor(key: string): string {
  return `<!-- publish-failure-key: ${key} -->`;
}

/** Returns the colour and description that release-kit's `common` label preset declares for `name`. */
function readPresetLabel(name: string): { color: string; description: string } {
  const presetPath = join(import.meta.dirname, '..', 'packages', 'release-kit', 'presets', 'labels', 'common.yaml');
  const labels: unknown = parse(readFileSync(presetPath, 'utf8'));
  const label = Array.isArray(labels) ? labels.find((entry) => isRecord(entry) && entry['name'] === name) : undefined;
  if (!isRecord(label) || typeof label['color'] !== 'string' || typeof label['description'] !== 'string') {
    throw new TypeError(`The common label preset does not declare \`${name}\` with a colour and description`);
  }
  return { color: label['color'], description: label['description'] };
}

/** Reads the inputs that the workflow's `workflow_call` trigger declares. */
function readWorkflowCallInputs(): Record<string, unknown> {
  const on = workflow['on'];
  const workflowCall = isRecord(on) ? on['workflow_call'] : undefined;
  const inputs = isRecord(workflowCall) ? workflowCall['inputs'] : undefined;
  if (!isRecord(inputs)) {
    throw new Error('publish.reusable.yaml does not declare any workflow_call inputs');
  }
  return inputs;
}

/** Sets the step's environment for a publish job with `result` and runs its script against the mocks. */
async function runReport(
  github: ReturnType<typeof createGithubMock>,
  core: ReturnType<typeof createCoreMock>,
  { report = '', result, tags }: { report?: string; result: string; tags: string },
) {
  vi.stubEnv('PUBLISH_REPORT', report);
  vi.stubEnv('PUBLISH_RESULT', result);
  vi.stubEnv('RUN_ID', RUN_ID);
  vi.stubEnv('RUN_URL', RUN_URL);
  vi.stubEnv('SHA', SHA);
  vi.stubEnv('TAGS', tags);

  await loadScript()(github, { repo: { owner: 'acme', repo: 'widgets' } }, core);
}

// endregion | Helpers
