import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import type { Writable } from 'node:stream';

import { isRecord, UserError } from '@williamthorsen/nmr-core';
import { defineCommand, runCli } from '@williamthorsen/nmr-core/cli';
import { describeError } from '@williamthorsen/toolbelt.errors';
import { isMap, isNode, isScalar, LineCounter, type Node, parseDocument, type YAMLMap } from 'yaml';

import { NMR_LINT_RUNNERS_BIN } from '../bins.ts';
import { isHostedLabel, readRunnerSelection } from '../runner-selection.ts';

/** One problem that the runner check reports, located by file and, when known, by line. */
export interface RunnerFinding {
  file: string;
  line?: number | undefined;
  message: string;
}

/** The rule that a disable directive names to let a job run on a GitHub-hosted runner. */
export const HOSTED_RUNNER_RULE = 'hosted-runner';

/** The directory, relative to the monorepo root, whose workflows the check reads. */
const WORKFLOWS_DIR = path.join('.github', 'workflows');

/** The disable directive that a finding suggests. */
const DIRECTIVE_EXAMPLE = `# nmr-disable-next-line ${HOSTED_RUNNER_RULE} -- <reason>`;

/** Matches a comment line that opens a disable directive, capturing what follows the directive's name. */
const DIRECTIVE_PATTERN = /^\s*#\s*nmr-disable-next-line\b(.*)$/;

/** Matches the body of a well-formed directive: a rule, then a reason after `--`. */
const DIRECTIVE_BODY_PATTERN = /^\s+(\S+)(?:\s+--(?:\s+(\S.*))?)?\s*$/;

/** Matches an expression that consists of one `matrix.<key>` or `inputs.<name>` reference. */
const SINGLE_REFERENCE_PATTERN = /^\s*\$\{\{\s*(matrix|inputs)\.([\w-]+)\s*\}\}\s*$/;

/**
 * Checks the monorepo's workflows, or the files that the operands name, for jobs that run on a GitHub-hosted runner,
 * prints one line per finding, and returns the exit status.
 */
export async function runLintRunners(
  argv: string[],
  monorepoRoot: string,
  stdout: Writable = process.stdout,
  stderr: Writable = process.stderr,
): Promise<number> {
  const command = defineCommand({
    summary: 'Fail on a workflow job that runs on a GitHub-hosted runner',
    operands: [
      {
        name: 'file',
        description: 'Workflow files to check (default: every workflow)',
        optional: true,
        variadic: true,
      },
    ],
    run: ({ operands }) => {
      const files = operands.file.length > 0 ? operands.file : listWorkflowFiles(monorepoRoot);
      if (files === undefined) {
        stdout.write(`No workflows to check: ${WORKFLOWS_DIR}/ does not exist.\n`);
        return 0;
      }

      const findings = files.flatMap((file) => findRunnerFindings(file, readWorkflow(monorepoRoot, file)));
      for (const finding of findings) {
        const location = finding.line === undefined ? finding.file : `${finding.file}:${finding.line}`;
        stdout.write(`${location}: ${finding.message}\n`);
      }
      return findings.length > 0 ? 1 : 0;
    },
  });

  return runCli(argv, command, { name: NMR_LINT_RUNNERS_BIN, stdout, stderr, baseDir: monorepoRoot });
}

/**
 * Reports each job of one workflow's text that runs on a GitHub-hosted runner without a disable directive, each
 * reusable-workflow call that passes a hosted label as an input, and each malformed directive.
 */
export function findRunnerFindings(file: string, text: string): RunnerFinding[] {
  const lineCounter = new LineCounter();
  const document = parseDocument(text, { lineCounter });
  const [parseError] = document.errors;
  if (parseError !== undefined) {
    return [{ file, line: parseError.linePos?.[0].line, message: `cannot parse the workflow: ${parseError.message}` }];
  }

  const { directiveLines, findings } = readDirectives(file, text);

  const workflow: unknown = document.toJS();
  const jobs = document.get('jobs');
  if (!isRecord(workflow) || !isMap(jobs)) return findings;

  for (const jobPair of jobs.items) {
    if (!isScalar(jobPair.key) || !isMap(jobPair.value)) continue;
    const jobId = String(jobPair.key.value);
    const job = jobPair.value;

    const runsOn = findPair(job, 'runs-on');
    if (runsOn !== undefined && !isSuppressed(runsOn.key, directiveLines, lineCounter)) {
      const labels = resolveHostedLabels(runsOn.value?.toJSON(), job.toJSON(), workflow);
      if (labels.length > 0) {
        findings.push({
          file,
          line: findLine(runsOn.key, lineCounter),
          message:
            `job ${jobId}: runs on GitHub-hosted ${labels.join(', ')}; ` +
            `select vars.CI_RUNS_ON, or add '${DIRECTIVE_EXAMPLE}' above runs-on`,
        });
      }
    }

    const inputs = findPair(job, 'with')?.value;
    if (findPair(job, 'uses') === undefined || !isMap(inputs)) continue;
    for (const input of inputs.items) {
      if (!isScalar(input.key) || !isScalar(input.value) || isSuppressed(input.key, directiveLines, lineCounter))
        continue;
      const labels = classifyHostedValue(input.value.value);
      if (labels.length === 0) continue;
      findings.push({
        file,
        line: findLine(input.key, lineCounter),
        message:
          `job ${jobId}: input ${String(input.key.value)} passes GitHub-hosted ${labels.join(', ')}; ` +
          `pass a self-hosted selection, or add '${DIRECTIVE_EXAMPLE}' above the input`,
      });
    }
  }

  return findings.toSorted((a, b) => (a.line ?? 0) - (b.line ?? 0));
}

// region | Helpers

/**
 * Returns the hosted labels of a value that selects a runner the way `CI_RUNS_ON` does: a bare label, or JSON. A
 * selection that contains any self-hosted label, and a value that is not a string, returns none.
 */
function classifyHostedValue(value: unknown): string[] {
  if (typeof value !== 'string' || value.includes('${{')) return [];
  const selection = readRunnerSelection(value);
  return selection.kind === 'hosted' ? selection.labels : [];
}

/** Returns the 1-based line on which a node starts. */
function findLine(node: unknown, lineCounter: LineCounter): number | undefined {
  if (!isNode(node) || !node.range) return undefined;
  return lineCounter.linePos(node.range[0]).line;
}

/** Returns the key and value nodes of the entry of a map whose key is the given scalar. */
function findPair(map: YAMLMap, key: string): { key: Node; value: Node | undefined } | undefined {
  for (const pair of map.items) {
    if (isScalar(pair.key) && pair.key.value === key) {
      return { key: pair.key, value: isNode(pair.value) ? pair.value : undefined };
    }
  }
  return undefined;
}

/** Reports whether a workflow declares the `workflow_call` trigger. */
function hasWorkflowCallTrigger(workflow: Record<string, unknown>): boolean {
  const triggers = workflow['on'];
  if (typeof triggers === 'string') return triggers === 'workflow_call';
  if (Array.isArray(triggers)) return triggers.includes('workflow_call');
  return isRecord(triggers) && 'workflow_call' in triggers;
}

/** Reports whether a well-formed directive is on the line directly above a node. */
function isSuppressed(node: Node, directiveLines: ReadonlySet<number>, lineCounter: LineCounter): boolean {
  const line = findLine(node, lineCounter);
  return line !== undefined && directiveLines.has(line - 1);
}

/** Lists the workflow files under the monorepo root, relative to it, or returns undefined when there are none. */
function listWorkflowFiles(monorepoRoot: string): string[] | undefined {
  const directory = path.join(monorepoRoot, WORKFLOWS_DIR);
  if (!fs.existsSync(directory)) return undefined;
  return fs
    .readdirSync(directory)
    .filter((name) => /\.ya?ml$/.test(name))
    .toSorted()
    .map((name) => path.join(WORKFLOWS_DIR, name));
}

/**
 * Finds the disable directives in a workflow's text, returning the lines of the well-formed ones and a finding for each
 * one that is malformed, names an unknown rule, or lacks a reason.
 */
function readDirectives(file: string, text: string): { directiveLines: Set<number>; findings: RunnerFinding[] } {
  const directiveLines = new Set<number>();
  const findings: RunnerFinding[] = [];

  text.split(/\r?\n/).forEach((content, index) => {
    const directive = DIRECTIVE_PATTERN.exec(content);
    if (directive === null) return;
    const line = index + 1;

    const body = DIRECTIVE_BODY_PATTERN.exec(directive[1] ?? '');
    if (body === null) {
      findings.push({ file, line, message: `malformed directive; expected '${DIRECTIVE_EXAMPLE}'` });
    } else if (body[1] !== HOSTED_RUNNER_RULE) {
      findings.push({ file, line, message: `nmr-disable-next-line names unknown rule ${body[1] ?? ''}` });
    } else if (body[2] === undefined) {
      findings.push({
        file,
        line,
        message: `nmr-disable-next-line ${HOSTED_RUNNER_RULE} is missing a reason after --`,
      });
    } else {
      directiveLines.add(line);
    }
  });

  return { directiveLines, findings };
}

/** Returns the default of a `workflow_call` input. */
function readInputDefault(workflow: Record<string, unknown>, name: string): unknown {
  const triggers = workflow['on'];
  const call = isRecord(triggers) ? triggers['workflow_call'] : undefined;
  const inputs = isRecord(call) ? call['inputs'] : undefined;
  const input = isRecord(inputs) ? inputs[name] : undefined;
  return isRecord(input) ? input['default'] : undefined;
}

/** Returns the values of a matrix key, from the matrix itself and from each `include` entry. */
function readMatrixValues(job: unknown, key: string): unknown[] {
  const strategy = isRecord(job) ? job['strategy'] : undefined;
  const matrix = isRecord(strategy) ? strategy['matrix'] : undefined;
  if (!isRecord(matrix)) return [];

  const values: unknown = matrix[key];
  const include: unknown = matrix['include'];
  const includeValues = Array.isArray(include)
    ? include.flatMap((entry: unknown) => (isRecord(entry) && entry[key] !== undefined ? [entry[key]] : []))
    : [];
  const matrixValues: unknown[] = Array.isArray(values) ? values : [];
  return [...matrixValues, ...includeValues];
}

/** Reads a workflow file, naming it in the error when it cannot be read. */
function readWorkflow(monorepoRoot: string, file: string): string {
  try {
    return fs.readFileSync(path.resolve(monorepoRoot, file), 'utf8');
  } catch (error: unknown) {
    throw new UserError(`Cannot read ${file}: ${describeError(error)}`, { cause: error });
  }
}

/**
 * Returns the hosted labels that a job's `runs-on` can name. An expression that references `vars.CI_RUNS_ON` names
 * none; a `matrix` or `inputs` reference names the hosted labels among the matrix values or the input's default; any
 * other expression names the hosted labels among its string literals.
 */
function resolveHostedLabels(runsOn: unknown, job: unknown, workflow: Record<string, unknown>): string[] {
  if (Array.isArray(runsOn)) {
    const labels = runsOn.filter((label): label is string => typeof label === 'string');
    const isLiteral = labels.length === runsOn.length && labels.every((label) => !label.includes('${{'));
    return isLiteral && labels.length > 0 && labels.every((label) => isHostedLabel(label)) ? labels : [];
  }
  if (typeof runsOn !== 'string') return [];
  if (!runsOn.includes('${{')) return isHostedLabel(runsOn.trim()) ? [runsOn.trim()] : [];
  if (runsOn.includes('vars.CI_RUNS_ON')) return [];

  const reference = SINGLE_REFERENCE_PATTERN.exec(runsOn);
  if (reference?.[1] === 'matrix') {
    return [...new Set(readMatrixValues(job, reference[2] ?? '').flatMap((value) => resolveMatrixValue(value)))];
  }
  if (reference?.[1] === 'inputs') {
    return hasWorkflowCallTrigger(workflow) ? classifyHostedValue(readInputDefault(workflow, reference[2] ?? '')) : [];
  }

  const literals = runsOn
    .matchAll(/'([^']*)'|"([^"]*)"/g)
    .map((match) => match[1] ?? match[2] ?? '')
    .toArray();
  return [...new Set(literals.filter((literal) => isHostedLabel(literal)))];
}

/** Returns the hosted labels of one matrix value: a label, or a list of labels that are all hosted. */
function resolveMatrixValue(value: unknown): string[] {
  if (typeof value === 'string') return isHostedLabel(value) ? [value] : [];
  if (!Array.isArray(value)) return [];
  const labels = value.filter((label): label is string => typeof label === 'string');
  return labels.length === value.length && labels.length > 0 && labels.every((label) => isHostedLabel(label))
    ? labels
    : [];
}

// endregion | Helpers
