/**
 * Reports each `workflow/{name}-v{major}` pointer tag that lags main's newest commit touching its
 * `{name}.reusable.yaml`, and exits non-zero when any unheld tag has drifted or any hold is invalid.
 *
 * Usage: `node scripts/check-workflow-pointer-drift.ts [main-ref]`, from the repository root. The main ref defaults to
 * `origin/main`. Holds are read from `.config/workflow-pointer-holds.json`.
 *
 * The script runs under bare `node` without an install, so it imports nothing but Node builtins.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** An accepted lag: Commits touching the tag's workflow up to and including `through` are not reported. */
export interface PointerHold {
  reason: string;
  tag: string;
  through: string;
}

/** The state of one pointer tag relative to main. */
export type PointerStatus =
  | { kind: 'current'; tag: string }
  | { kind: 'drifted'; tag: string; missingCommits: string[]; hold?: PointerHold }
  | { kind: 'held'; tag: string; hold: PointerHold }
  | { kind: 'orphaned'; tag: string; workflowPath: string }
  | { kind: 'unrecognized'; tag: string };

/** The statuses of every pointer tag, and the problems found in the holds. */
export interface DriftReport {
  holdErrors: string[];
  statuses: PointerStatus[];
}

/** The git queries that the check makes, bound to one repository. */
export interface PointerDriftGit {
  isPresentAt(ref: string, filePath: string): boolean;
  listCommitsTouching(revisions: string[], filePath: string): string[];
  listPointerTags(): string[];
  resolvesToCommit(revision: string): boolean;
}

const HOLDS_PATH = '.config/workflow-pointer-holds.json';
const POINTER_TAG_PATTERN = /^workflow\/(?<name>.+)-v(?<major>\d+)$/;
const PR_SUFFIX_PATTERN = /\(#(?<number>\d+)\)$/;

/** Compares every `workflow/*` tag that `git` lists against `mainRef`, applying `holds`. */
export function checkWorkflowPointerDrift(options: {
  git: PointerDriftGit;
  holds: PointerHold[];
  mainRef: string;
}): DriftReport {
  const { git, holds, mainRef } = options;
  const tags = git.listPointerTags();
  const holdErrors = validateHolds(git, holds, tags);
  const holdsByTag = new Map(holds.map((hold) => [hold.tag, hold]));

  const statuses = tags.map((tag): PointerStatus => {
    const name = parsePointerTag(tag)?.name;
    if (name === undefined) {
      return { kind: 'unrecognized', tag };
    }

    const workflowPath = `.github/workflows/${name}.reusable.yaml`;
    if (!git.isPresentAt(mainRef, workflowPath)) {
      return { kind: 'orphaned', tag, workflowPath };
    }

    const missingCommits = git.listCommitsTouching([mainRef, `^${tag}`], workflowPath);
    if (missingCommits.length === 0) {
      return { kind: 'current', tag };
    }

    const hold = holdsByTag.get(tag);
    if (hold === undefined || !git.resolvesToCommit(hold.through)) {
      return { kind: 'drifted', tag, missingCommits };
    }

    const unheldCommits = git.listCommitsTouching([mainRef, `^${tag}`, `^${hold.through}`], workflowPath);
    return unheldCommits.length === 0
      ? { kind: 'held', tag, hold }
      : { kind: 'drifted', tag, missingCommits: unheldCommits, hold };
  });

  return { holdErrors, statuses };
}

/** Builds the adapter that runs git in `repoDir`. */
export function createGitAdapter(repoDir: string): PointerDriftGit {
  return {
    isPresentAt: (ref, filePath) => isPresentAt(repoDir, ref, filePath),
    listCommitsTouching: (revisions, filePath) => listCommitsTouching(repoDir, revisions, filePath),
    listPointerTags: () => listPointerTags(repoDir),
    resolvesToCommit: (revision) => resolvesToCommit(repoDir, revision),
  };
}

/** Renders the report as Markdown, suitable for both stdout and a job summary. */
export function formatDriftReport(report: DriftReport): string {
  const lines = ['## Workflow pointer tags', ''];

  for (const status of report.statuses) {
    lines.push(`- ${formatStatusLine(status)}`);
    if (status.kind === 'drifted') {
      lines.push(...status.missingCommits.map((commit) => `  - ${commit}`));
    }
  }
  if (report.statuses.length === 0) {
    lines.push('- No `workflow/*` tags found.');
  }

  if (report.holdErrors.length > 0) {
    lines.push('', `### Invalid holds in \`${HOLDS_PATH}\``, '', ...report.holdErrors.map((error) => `- ${error}`));
  }

  lines.push(...formatFixSection(report));

  if (isFailing(report)) {
    lines.push('', 'See the pointer drift check in `.github/workflows/README.md`.');
  }

  return `${lines.join('\n')}\n`;
}

/** Reports whether the report should fail the run: a drifted tag or an invalid hold. */
export function isFailing(report: DriftReport): boolean {
  return report.holdErrors.length > 0 || report.statuses.some((status) => status.kind === 'drifted');
}

/** Parses the holds file's content, returning the well-formed holds and a message for each malformed entry. */
export function parseHolds(value: unknown): { errors: string[]; holds: PointerHold[] } {
  if (!Array.isArray(value)) {
    return { errors: ['The holds file must contain a JSON array.'], holds: [] };
  }

  const errors: string[] = [];
  const holds: PointerHold[] = [];
  for (const [index, entry] of value.entries()) {
    if (isPointerHold(entry)) {
      holds.push({ reason: entry.reason, tag: entry.tag, through: entry.through });
    } else {
      errors.push(`Entry ${index} must have non-empty string \`tag\`, \`through\`, and \`reason\` fields.`);
    }
  }
  return { errors, holds };
}

/** Reads and parses the holds file; a missing file holds nothing. */
export function readHolds(filePath: string): { errors: string[]; holds: PointerHold[] } {
  if (!existsSync(filePath)) {
    return { errors: [], holds: [] };
  }
  try {
    return parseHolds(JSON.parse(readFileSync(filePath, 'utf8')));
  } catch (error) {
    return { errors: [`The holds file is not valid JSON: ${String(error)}`], holds: [] };
  }
}

if (isEntryPoint()) {
  main();
}

// region | Helpers

/** Maps each workflow name to its pointer tag with the largest major. */
function findHighestMajors(statuses: PointerStatus[]): Map<string, string> {
  const highest = new Map<string, { major: number; tag: string }>();
  for (const { tag } of statuses) {
    const parsed = parsePointerTag(tag);
    if (parsed === undefined) {
      continue;
    }
    const current = highest.get(parsed.name);
    if (current === undefined || parsed.major > current.major) {
      highest.set(parsed.name, { major: parsed.major, tag });
    }
  }
  return new Map([...highest].map(([name, { tag }]) => [name, tag]));
}

/**
 * Renders the remedy for each drifted tag: a `git-move-workflow-tags` command per distinct newest missing commit of a
 * highest-major tag, and for a lower major either a note that moving the highest major clears it, when its hold runs
 * through that drifted highest major, or a hold suggestion.
 */
function formatFixSection(report: DriftReport): string[] {
  const highestByName = findHighestMajors(report.statuses);
  const driftedTags = new Set(report.statuses.filter((status) => status.kind === 'drifted').map(({ tag }) => tag));
  const commands = new Map<string, string>();
  const notes: string[] = [];

  for (const status of report.statuses) {
    if (status.kind !== 'drifted') {
      continue;
    }
    const highest = highestByName.get(parsePointerTag(status.tag)?.name ?? '') ?? status.tag;
    const newest = status.missingCommits[0];
    if (highest === status.tag && newest !== undefined) {
      const [sha = '', ...subject] = newest.split(' ');
      const pr = PR_SUFFIX_PATTERN.exec(subject.join(' '))?.groups?.['number'];
      commands.set(
        sha,
        pr === undefined ? `git-move-workflow-tags ${sha}` : `git-move-workflow-tags --pr ${pr} ${sha}`,
      );
    } else if (driftedTags.has(highest) && status.hold?.through === highest) {
      notes.push('', `\`${status.tag}\` clears once \`${highest}\` moves.`);
    } else {
      const hold = { tag: status.tag, through: highest, reason: '<why the tag stays behind>' };
      notes.push(
        '',
        status.hold === undefined
          ? `Hold \`${status.tag}\` by adding this entry to \`${HOLDS_PATH}\`:`
          : `Hold \`${status.tag}\` through \`${highest}\` by replacing its entry in \`${HOLDS_PATH}\`:`,
        '',
        '```json',
        JSON.stringify(hold),
        '```',
      );
    }
  }

  if (commands.size === 0 && notes.length === 0) {
    return [];
  }
  const lines = ['', '### Fix'];
  if (commands.size > 0) {
    lines.push('', "Move each drifted tag to its workflow's newest commit:", '', '```sh', ...commands.values(), '```');
  }
  return [...lines, ...notes];
}

/** Formats one status as a single Markdown line. */
function formatStatusLine(status: PointerStatus): string {
  const tag = `\`${status.tag}\``;
  switch (status.kind) {
    case 'current':
      return `✅ ${tag} is current.`;
    case 'drifted':
      return `❌ ${tag} lacks ${status.missingCommits.length} commit(s) that touch its workflow:`;
    case 'held':
      return `⏸️ ${tag} is held through \`${status.hold.through}\`: ${status.hold.reason}`;
    case 'orphaned':
      return `⚠️ ${tag} points to \`${status.workflowPath}\`, which is absent from main.`;
    case 'unrecognized':
      return `⚠️ ${tag} does not match \`workflow/<name>-v<major>\`.`;
  }
}

/** Runs git in `repoDir` and returns its trimmed stdout. */
function git(repoDir: string, args: string[]): string {
  return execFileSync('git', args, { cwd: repoDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/**
 * Reports whether this module is the script that `node` was started with, rather than a module imported by another.
 * Node resolves the entry point through symlinks, so `argv[1]` is resolved the same way before the comparison.
 */
function isEntryPoint(): boolean {
  const entryPath = process.argv[1];
  return entryPath !== undefined && pathToFileURL(realpathSync(entryPath)).href === import.meta.url;
}

/** Narrows a parsed holds-file entry to a hold whose fields are all non-empty strings. */
function isPointerHold(value: unknown): value is PointerHold {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  return ['reason', 'tag', 'through'].every((key) => {
    const field: unknown = Reflect.get(value, key);
    return typeof field === 'string' && field.trim() !== '';
  });
}

/** Reports whether `filePath` exists in the tree of `ref`. */
function isPresentAt(repoDir: string, ref: string, filePath: string): boolean {
  return succeeds(repoDir, ['cat-file', '-e', `${ref}:${filePath}`]);
}

/** Lists the commits selected by `revisions` that touch `filePath`, newest first, as `<short sha> <subject>`. */
function listCommitsTouching(repoDir: string, revisions: string[], filePath: string): string[] {
  const output = git(repoDir, ['log', '--format=%h %s', ...revisions, '--', filePath]);
  return output === '' ? [] : output.split('\n');
}

/** Lists every tag under `refs/tags/workflow/`, by short name. */
function listPointerTags(repoDir: string): string[] {
  const output = git(repoDir, ['for-each-ref', '--format=%(refname)', 'refs/tags/workflow/']);
  return output === '' ? [] : output.split('\n').map((ref) => ref.replace(/^refs\/tags\//, ''));
}

/** Runs the check in the current directory, writes the report to stdout and the job summary, and sets `failing`. */
function main(): void {
  const repoDir = process.cwd();
  const mainRef = process.argv[2] ?? 'origin/main';
  const { errors, holds } = readHolds(path.join(repoDir, HOLDS_PATH));

  const report = checkWorkflowPointerDrift({ git: createGitAdapter(repoDir), holds, mainRef });
  report.holdErrors.unshift(...errors);

  const markdown = formatDriftReport(report);
  process.stdout.write(markdown);
  const summaryPath = process.env['GITHUB_STEP_SUMMARY'];
  if (summaryPath !== undefined && summaryPath !== '') {
    appendFileSync(summaryPath, markdown);
  }

  // The workflow acts on the standing issue only when this verdict is present, so a crash leaves the issue alone.
  const outputPath = process.env['GITHUB_OUTPUT'];
  if (outputPath !== undefined && outputPath !== '') {
    appendFileSync(outputPath, `failing=${String(isFailing(report))}\n`);
  }

  if (isFailing(report)) {
    process.exitCode = 1;
  }
}

/** Parses a `workflow/{name}-v{major}` tag into its name and major. */
function parsePointerTag(tag: string): { major: number; name: string } | undefined {
  const groups = POINTER_TAG_PATTERN.exec(tag)?.groups;
  const name = groups?.['name'];
  const major = groups?.['major'];
  return name === undefined || major === undefined ? undefined : { major: Number(major), name };
}

/** Reports whether `revision` names a commit. */
function resolvesToCommit(repoDir: string, revision: string): boolean {
  return succeeds(repoDir, ['rev-parse', '--verify', '--quiet', `${revision}^0`]);
}

/** Runs git in `repoDir` and reports whether it exited zero. */
function succeeds(repoDir: string, args: string[]): boolean {
  try {
    git(repoDir, args);
    return true;
  } catch {
    return false;
  }
}

/** Returns a message for each hold that names an unknown tag, a commit that does not resolve, or a tag held twice. */
function validateHolds(git: PointerDriftGit, holds: PointerHold[], tags: string[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const hold of holds) {
    if (seen.has(hold.tag)) {
      errors.push(`\`${hold.tag}\` is held more than once.`);
    }
    seen.add(hold.tag);
    if (!tags.includes(hold.tag)) {
      errors.push(`\`${hold.tag}\` is not a \`workflow/*\` tag.`);
    }
    if (!git.resolvesToCommit(hold.through)) {
      errors.push(`\`${hold.tag}\`'s \`through\` (\`${hold.through}\`) does not name a commit.`);
    }
  }
  return errors;
}

// endregion | Helpers
