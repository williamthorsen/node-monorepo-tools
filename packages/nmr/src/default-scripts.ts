import { quoteToken } from './shell-syntax.ts';

/**
 * One element of a composite, paired with what it does with the invocation's trailing arguments. The bare
 * string form of an element is this spec with `shouldDeclineArguments` left at its default.
 */
export interface StepSpec {
  /** A command name, optionally preceded by nmr's own flags, as it would be typed after `nmr`. */
  run: string;
  /**
   * Set when the trailing arguments cannot narrow this step's work: It is a prerequisite against which the
   * narrowed steps run, or the tool that it invokes would be misled by them. A declining step runs unnarrowed.
   */
  shouldDeclineArguments?: boolean;
  /**
   * Set to start this step and run the steps after it without waiting for it. The composite waits for it before
   * ending, and prints its output whole at the first step boundary after it ends.
   */
  shouldRunInBackground?: boolean;
}

export type ScriptValue = string | ReadonlyArray<string | StepSpec>;
export type ScriptRegistry = Record<string, ScriptValue>;

/**
 * The tiers that the default gate runs. Both need nothing beyond a checkout and an install, so they run wherever the
 * build already does; `localhost` and `remote` need something running and are left to an explicit selection.
 */
const GATE_PROJECTS = '--project unit --project tool';

/**
 * The typecheck step of every composite that includes one. It declines the invocation's trailing arguments
 * because `tsgo --noEmit <file>` abandons the tsconfig and checks that file under default options, so an
 * argument meant to narrow the run would quietly change what the run means.
 *
 * Because in the root registry it names a composite whose own steps both decline, unmarking it there fails
 * the whole check on a forwarded argument rather than misleading the compiler.
 */
const TYPECHECK_STEP = { run: 'typecheck', shouldDeclineArguments: true } as const;

/** The root-scoped typecheck step, declining for the reason `TYPECHECK_STEP` gives: It invokes tsgo directly. */
const ROOT_TYPECHECK_STEP = { run: 'root:typecheck', shouldDeclineArguments: true } as const;

/**
 * The lint steps of `check` and `check:strict`. Each runs in the background: Type-aware lint uses one core for most
 * of the composite's run, and the test fan-out leaves cores idle that it can use.
 */
const LINT_CHECK_STEP = { run: 'lint:check', shouldRunInBackground: true } as const;
const LINT_STRICT_STEP = { run: 'lint:strict', shouldRunInBackground: true } as const;

/**
 * The workflow-lint step of the root composites. It declines the trailing arguments because a path that narrows the
 * code under test does not select any workflow.
 */
const LINT_WORKFLOWS_STEP = { run: 'lint:workflows', shouldDeclineArguments: true } as const;

/**
 * Workspace scripts, identical for every package. A `test:<tier>` script runs the Vitest project of that tier, which
 * collects the test files that name it: `nmr test:tool` runs `my-file.tool.test.ts`. The `unit` project also
 * collects every file that does not name any other tier.
 */
export const workspaceScripts: ScriptRegistry = {
  build: ['compile'],
  check: [LINT_CHECK_STEP, TYPECHECK_STEP, 'fmt:check', 'test'],
  'check:strict': [LINT_STRICT_STEP, TYPECHECK_STEP, 'fmt:check', 'test'],
  clean: 'nmr-clean',
  compile: 'nmr-compile',
  fix: ['lint', 'fmt'],
  'fix:check': ['fmt:check', 'lint:check'],
  fmt: 'nmr-fmt --write',
  'fmt:check': 'nmr-fmt --check',
  lint: 'eslint --fix .',
  'lint:check': 'eslint .',
  'lint:strict': 'strict-lint',
  'report-catalog': 'nmr-report-catalog',
  test: `nmr-vitest ${GATE_PROJECTS}`,
  'test:all': 'nmr-vitest',
  'test:coverage': `nmr-vitest ${GATE_PROJECTS} --coverage`,
  'test:tool': 'nmr-vitest --project tool',
  'test:unit': 'nmr-vitest --project unit',
  'test:watch': `nmr-vitest ${GATE_PROJECTS} --watch`,
  typecheck: 'tsgo --noEmit',
  // The command is a string because neither half names an nmr command: Both are binaries.
  upgrade: 'nmr-report-catalog && nmr-taze',
  'view-coverage': 'open coverage/index.html',
};

/**
 * Builds the root scripts. Each root-only lint command excludes the workspaces, given as globs relative to the root,
 * so that the root ESLint config never lints a package.
 */
export function buildRootScripts(workspaceGlobs: readonly string[]): ScriptRegistry {
  const ignorePatterns = workspaceGlobs.map((glob) => `--ignore-pattern ${quoteToken(glob)} `).join('');

  return {
    audit: ['audit:prod', 'audit:dev'],
    'audit:dev': 'pnpm exec v11y --dev',
    'audit:prod': 'pnpm exec v11y --prod',
    build: ['-R build'],
    check: [LINT_CHECK_STEP, LINT_WORKFLOWS_STEP, TYPECHECK_STEP, 'fmt:check', 'test'],
    'check:strict': [LINT_STRICT_STEP, LINT_WORKFLOWS_STEP, TYPECHECK_STEP, 'fmt:check', 'test'],
    // Excludes the audit, which in CI has a workflow of its own. The narrowed check runs against the build, so
    // the build declines the arguments rather than being narrowed by them.
    ci: [{ run: 'build', shouldDeclineArguments: true }, 'check:strict'],
    clean: 'nmr-clean',
    fix: ['lint', 'fmt'],
    'fix:check': ['fmt:check', 'lint:check'],
    fmt: 'nmr-fmt --write',
    'fmt:check': 'nmr-fmt --check',
    lint: 'eslint --fix .',
    'lint:actionlint': 'nmr-actionlint',
    'lint:check': 'eslint .',
    'lint:runners': 'nmr-lint-runners',
    'lint:shell': 'nmr-shellcheck',
    'lint:strict': 'strict-lint',
    'lint:workflows': ['lint:actionlint', 'lint:runners'],
    // The audit takes seconds and `ci` takes minutes, so the cheap gate fails first. The audit reads the
    // dependency tree, and an argument narrowing the code under test does not say anything about that tree.
    prepush: [{ run: 'audit', shouldDeclineArguments: true }, 'ci'],
    'report-overrides': 'nmr-report-overrides',
    'root:check': [ROOT_TYPECHECK_STEP, 'fmt:check', 'root:lint:check', LINT_WORKFLOWS_STEP, 'root:test'],
    'root:lint': `eslint --fix ${ignorePatterns}.`,
    'root:lint:check': `eslint ${ignorePatterns}.`,
    'root:lint:strict': `strict-lint ${ignorePatterns}.`,
    'root:test': `vitest --config ./vitest.root.config.ts ${GATE_PROJECTS}`,
    'root:test:all': 'vitest --config ./vitest.root.config.ts',
    'root:test:tool': 'vitest --config ./vitest.root.config.ts --project tool',
    'root:test:unit': 'vitest --config ./vitest.root.config.ts --project unit',
    'root:typecheck': 'tsgo --noEmit',
    // Includes the override report for the same reason `upgrade` does: Both end in the tool that rewrites a
    // `pnpm.overrides` block, so both need the reporter's rejection ahead of them.
    'root:upgrade': 'nmr-report-overrides && nmr-taze',
    test: ['root:test', '-R test'],
    'test:all': ['root:test:all', '-R test:all'],
    'test:coverage': ['root:test', '-R test:coverage'],
    'test:tool': ['root:test:tool', '-R test:tool'],
    'test:unit': ['root:test:unit', '-R test:unit'],
    'test:watch': `vitest ${GATE_PROJECTS} --watch`,
    // Neither step is narrowable, so `nmr typecheck <file>` is rejected rather than checking that file under
    // default options at the root and searching for it in every package.
    typecheck: [ROOT_TYPECHECK_STEP, { run: '-R typecheck', shouldDeclineArguments: true }],
    // The command is a string because neither half names an nmr command: Both are binaries, and a composite
    // element can name only a command.
    upgrade: 'nmr-report-overrides && nmr-taze --recursive',
    'upgrade:node': 'nmr-upgrade-node',
    'upgrade:trust': 'nmr-upgrade-trust',
  };
}
