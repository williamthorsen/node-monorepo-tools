import { describe, expect, it } from 'vitest';

import {
  composeNmrStep,
  dropRecursiveSteps,
  findNmrCrossing,
  findUnexpressibleToken,
  isCommandInChain,
  readNmrStep,
  readSelfReference,
  readSoleNmrCommand,
  readStepListSelfReference,
  renderChain,
  type Step,
} from '../steps.ts';

describe(composeNmrStep, () => {
  it('composes a bare command name as an nmr invocation', () => {
    expect(composeNmrStep('fmt:check', false)).toStrictEqual({ kind: 'structural', argv: ['nmr', 'fmt:check'] });
  });

  it('prepends -w as its own token when isWorkspaceRoot is true', () => {
    expect(composeNmrStep('fmt:check', true)).toStrictEqual({ kind: 'structural', argv: ['nmr', '-w', 'fmt:check'] });
  });

  it('tokenizes an element with nmr flags on whitespace', () => {
    expect(composeNmrStep('-q build', false)).toStrictEqual({ kind: 'structural', argv: ['nmr', '-q', 'build'] });
  });

  it('keeps -w ahead of the flags in the element', () => {
    expect(composeNmrStep('-q build', true)).toStrictEqual({ kind: 'structural', argv: ['nmr', '-w', '-q', 'build'] });
  });

  it('drops the empty tokens that surrounding and repeated whitespace would leave', () => {
    expect(composeNmrStep('  -q   build ', false)).toStrictEqual({ kind: 'structural', argv: ['nmr', '-q', 'build'] });
  });
});

describe(dropRecursiveSteps, () => {
  it('drops a -R step and keeps the rest of the chain', () => {
    const steps = [composeNmrStep('root:test', false), composeNmrStep('-R test', false)];

    expect(dropRecursiveSteps(steps)).toStrictEqual([composeNmrStep('root:test', false)]);
  });

  it('drops the long form of -R', () => {
    expect(dropRecursiveSteps([composeNmrStep('--recursive build', false)])).toStrictEqual([]);
  });

  // A -F step names one package, so its absence is a real error whoever composed the step.
  it('keeps a -F step, whose selection is a specific package rather than every one', () => {
    const steps = [composeNmrStep('-F core build', false)];

    expect(dropRecursiveSteps(steps)).toStrictEqual(steps);
  });

  it('keeps an opaque step, whose text nmr does not parse', () => {
    const steps: Step[] = [{ kind: 'opaque', command: 'pnpm --recursive exec nmr build' }];

    expect(dropRecursiveSteps(steps)).toStrictEqual(steps);
  });

  it('keeps a -R step without a command, which does not resolve to any invocation to drop', () => {
    const steps = [composeStep(['nmr', '-R'])];

    expect(dropRecursiveSteps(steps)).toStrictEqual(steps);
  });
});

describe(findNmrCrossing, () => {
  it.each([
    { command: 'nmr fmt', scenario: 'the step itself' },
    { command: '  nmr fmt', scenario: 'the step past the whitespace padding it' },
    { command: 'rdy verify && nmr compile', scenario: 'a segment following &&' },
    { command: 'rdy verify || nmr compile', scenario: 'a segment following ||' },
    { command: 'rdy verify; nmr compile', scenario: 'a segment following ;' },
    { command: 'cat log | nmr compile', scenario: 'a segment following |' },
    { command: 'FORCE_COLOR=1 nmr build', scenario: 'a segment behind an environment assignment' },
    {
      command: 'NODE_OPTIONS="--max-old-space-size=4096 --enable-source-maps" nmr build',
      scenario: 'a segment behind a quoted assignment containing a space',
    },
    {
      command: "TZ='America/New York' nmr build",
      scenario: 'a segment behind a single-quoted assignment containing a space',
    },
    {
      command: String.raw`TZ=America/New\ York nmr build`,
      scenario: 'a segment behind an assignment escaping a space',
    },
    {
      command: 'CI=1 NODE_OPTIONS="--a --b" nmr build',
      scenario: 'a segment behind two assignments, the second quoted',
    },
    {
      command: 'NODE_OPTIONS="--a --b" pnpm exec nmr build',
      scenario: 'a launcher behind a quoted assignment containing a space',
    },
    {
      command: String.raw`FOO="a \" b" nmr build`,
      scenario: 'a segment behind an assignment whose quoted value escapes a quote',
    },
    { command: 'rdy verify\nnmr compile', scenario: 'a segment on the next line' },
    { command: String.raw`echo 'a \' && nmr b`, scenario: 'a segment past a backslash kept literal by single quotes' },
    { command: 'npx nmr build', scenario: 'npx' },
    { command: 'npx --yes nmr build', scenario: 'npx with a flag' },
    { command: 'bunx nmr build', scenario: 'bunx' },
    { command: 'bun x nmr build', scenario: 'bun x' },
    { command: 'npm exec nmr build', scenario: 'npm exec' },
    { command: 'yarn dlx nmr build', scenario: 'yarn dlx' },
    { command: 'pnpm exec nmr build', scenario: 'pnpm exec' },
    { command: 'pnpm --recursive exec nmr test', scenario: 'pnpm exec behind a flag' },
    { command: 'pnpm --filter foo exec nmr build', scenario: 'pnpm exec behind a flag taking a value' },
  ])('given nmr in command position at $scenario, returns the whole step', ({ command }) => {
    expect(findNmrCrossing([{ kind: 'opaque', command }])).toBe(command);
  });

  it('returns the leftmost qualifying step when a list contains several', () => {
    const steps: readonly Step[] = [
      { kind: 'structural', argv: ['nmr', 'fmt'] },
      { kind: 'opaque', command: 'rdy verify && nmr first' },
      { kind: 'opaque', command: 'nmr second' },
    ];

    expect(findNmrCrossing(steps)).toBe('rdy verify && nmr first');
  });

  it.each<{ scenario: string; steps: readonly Step[] }>([
    { scenario: 'a structural step composed by nmr', steps: [{ kind: 'structural', argv: ['nmr', 'typecheck'] }] },
    { scenario: 'an empty step list', steps: [] },
    {
      scenario: 'a step whose leading token merely begins with nmr',
      steps: [{ kind: 'opaque', command: 'nmr-compile' }],
    },
    {
      scenario: 'a separator standing inside double quotes',
      steps: [{ kind: 'opaque', command: 'echo "a && nmr b"' }],
    },
    {
      scenario: 'a separator standing inside single quotes',
      steps: [{ kind: 'opaque', command: "echo 'a; nmr b'" }],
    },
    {
      scenario: 'an assignment and nmr standing inside a quoted argument',
      steps: [{ kind: 'opaque', command: 'echo "FOO=1 nmr build"' }],
    },
    {
      scenario: 'a separator read literally by the shell',
      steps: [{ kind: 'opaque', command: String.raw`echo a \&\& nmr b` }],
    },
    {
      scenario: 'a separator past an escaped quote inside a double-quoted run',
      steps: [{ kind: 'opaque', command: String.raw`echo "a \" && nmr b"` }],
    },
    { scenario: 'nmr named as an argument', steps: [{ kind: 'opaque', command: 'grep nmr package.json' }] },
    {
      scenario: 'a package named nmr selected by a filter',
      steps: [{ kind: 'opaque', command: 'pnpm --filter nmr build' }],
    },
    { scenario: 'a script named nmr', steps: [{ kind: 'opaque', command: 'pnpm run nmr' }] },
    // The documented residual: A value-taking flag standing immediately before the program name hides it.
    { scenario: 'npx given a package flag', steps: [{ kind: 'opaque', command: 'npx -p foo nmr build' }] },
  ])('given $scenario, finds nothing', ({ steps }) => {
    expect(findNmrCrossing(steps)).toBeUndefined();
  });
});

describe(findUnexpressibleToken, () => {
  it.each([
    { element: 'fmt:check', scenario: 'a bare command name' },
    { element: '-q build', scenario: 'a command name preceded by an nmr flag' },
    { element: '  fmt   ', scenario: 'an element padded with whitespace' },
  ])('given $scenario, finds nothing', ({ element }) => {
    expect(findUnexpressibleToken(element)).toBeUndefined();
  });

  it.each([
    { element: "lint --ignore-pattern 'packages/**'", expectedToken: "'packages/**'", scenario: 'a quoted argument' },
    { element: 'build && echo done', expectedToken: '&&', scenario: 'a shell operator' },
    { element: 'test --reporter=$REPORTER', expectedToken: '--reporter=$REPORTER', scenario: 'a variable reference' },
  ])('given $scenario, returns the token that puts it outside the grammar', ({ element, expectedToken }) => {
    expect(findUnexpressibleToken(element)).toBe(expectedToken);
  });

  it('returns the leftmost offending token when the element contains several', () => {
    expect(findUnexpressibleToken('build && echo $HOME')).toBe('&&');
  });
});

describe(isCommandInChain, () => {
  const registry: Record<string, readonly Step[]> = {
    build: [composeNmrStep('-R build', false)],
    check: [composeNmrStep('typecheck', false), composeNmrStep('test', false)],
    ci: [composeNmrStep('build', false), composeNmrStep('check:strict', false)],
    loop: [composeNmrStep('loop', false)],
    prepush: [composeNmrStep('audit', false), composeNmrStep('ci', false)],
  };
  /** Reads a command's steps from the fixture registry. */
  function resolveSteps(name: string): readonly Step[] | undefined {
    return registry[name];
  }

  it('finds a step that names the command', () => {
    expect(isCommandInChain('build', registry['ci'] ?? [], resolveSteps)).toBe(true);
  });

  it('finds the command inside a constituent that the registry expands', () => {
    expect(isCommandInChain('build', registry['prepush'] ?? [], resolveSteps)).toBe(true);
  });

  it('finds a step that fans the command itself out', () => {
    expect(isCommandInChain('build', [composeNmrStep('-R build', false)], resolveSteps)).toBe(true);
  });

  it('reports a chain whose constituents never reach the command', () => {
    expect(isCommandInChain('build', registry['check'] ?? [], resolveSteps)).toBe(false);
  });

  it('does not expand a constituent that fans out to other scopes', () => {
    expect(isCommandInChain('build', [composeNmrStep('-R ci', false)], resolveSteps)).toBe(false);
  });

  it('does not read an opaque step', () => {
    expect(isCommandInChain('build', [{ kind: 'opaque', command: 'nmr build' }], resolveSteps)).toBe(false);
  });

  it('ends on a constituent that names itself', () => {
    expect(isCommandInChain('build', registry['loop'] ?? [], resolveSteps)).toBe(false);
  });
});

describe(readNmrStep, () => {
  it.each([
    {
      argv: ['nmr', 'fmt:check'],
      expectedStep: { command: 'fmt:check', isDelegate: false, isRecursive: false, isWorkspaceRoot: false },
      scenario: 'a bare command',
    },
    {
      argv: ['nmr', '-w', 'test'],
      expectedStep: { command: 'test', isDelegate: false, isRecursive: false, isWorkspaceRoot: true },
      scenario: 'a -w element, which anchors at the monorepo root',
    },
    {
      argv: ['nmr', '--workspace-root', 'test'],
      expectedStep: { command: 'test', isDelegate: false, isRecursive: false, isWorkspaceRoot: true },
      scenario: 'the long form of -w',
    },
    {
      argv: ['nmr', '-q', 'build'],
      expectedStep: { command: 'build', isDelegate: false, isRecursive: false, isWorkspaceRoot: false },
      scenario: 'an element with a flag',
    },
    {
      argv: ['nmr', '-R', 'test'],
      expectedStep: { command: 'test', isDelegate: true, isRecursive: true, isWorkspaceRoot: false },
      scenario: 'a -R delegate',
    },
    {
      argv: ['nmr', '--recursive', 'test'],
      expectedStep: { command: 'test', isDelegate: true, isRecursive: true, isWorkspaceRoot: false },
      scenario: 'the long form of -R',
    },
    {
      argv: ['nmr', '--filter', 'core', 'test'],
      expectedStep: { command: 'test', isDelegate: true, isRecursive: false, isWorkspaceRoot: false },
      scenario: 'a --filter delegate, whose fan-out is not a recursive one',
    },
    {
      argv: ['nmr', '--filter=core', 'test'],
      expectedStep: { command: 'test', isDelegate: true, isRecursive: false, isWorkspaceRoot: false },
      scenario: 'an assigned --filter',
    },
    {
      argv: ['nmr', '--output-style', 'plain', 'build'],
      expectedStep: { command: 'build', isDelegate: false, isRecursive: false, isWorkspaceRoot: false },
      scenario: 'an --output-style value, which is not the command',
    },
    {
      argv: ['nmr', '--delegate-to', 'box', 'build'],
      expectedStep: { command: 'build', isDelegate: false, isRecursive: false, isWorkspaceRoot: false },
      scenario: 'a --delegate-to host, which is not the command',
    },
  ])('reads the command behind $scenario', ({ argv, expectedStep }) => {
    expect(readNmrStep(composeStep(argv))).toStrictEqual(expectedStep);
  });

  it.each([
    { argv: ['nmr'], scenario: 'a step without a command' },
    { argv: ['nmr', '-R'], scenario: 'a delegate without a command' },
    { argv: ['nmr', '-?', 'build'], scenario: 'a flag that nmr does not accept' },
    { argv: ['pnpm', '--recursive', 'exec', 'nmr', 'test'], scenario: 'a step spawning something other than nmr' },
  ])('reports nothing for $scenario', ({ argv }) => {
    expect(readNmrStep(composeStep(argv))).toBeUndefined();
  });

  it('reports nothing for an opaque step, whose text nmr does not parse', () => {
    expect(readNmrStep({ kind: 'opaque', command: 'nmr test' })).toBeUndefined();
  });

  it('reads back what composeNmrStep composed', () => {
    expect(readNmrStep(composeNmrStep('-R test:coverage', true))).toStrictEqual({
      command: 'test:coverage',
      isDelegate: true,
      isRecursive: true,
      isWorkspaceRoot: true,
    });
  });
});

describe(readSelfReference, () => {
  it.each([
    { scenario: 'the whole value', script: 'nmr build' },
    { scenario: 'the value past the whitespace padding it', script: '  nmr build  ' },
    { scenario: 'a value with trailing arguments, which do not declare a step', script: 'nmr build --verbose' },
    { scenario: 'a value behind an environment assignment', script: 'FORCE_COLOR=1 nmr build' },
    {
      scenario: 'a value behind a quoted environment assignment containing a space',
      script: 'NODE_OPTIONS="--a --b" nmr build',
    },
    { scenario: 'a value behind a launcher', script: 'pnpm exec nmr build' },
    { scenario: 'a value with a flag ahead of the command', script: 'nmr -q build' },
    // A redirection operator contains a separator character without ending the command to which it belongs.
    { scenario: 'a value redirecting stderr onto stdout', script: 'nmr build 2>&1' },
    { scenario: 'a value redirecting stdout onto stderr', script: 'nmr build >&2' },
    { scenario: 'a value redirecting both streams to a file', script: 'nmr build &>log' },
    { scenario: 'a value redirecting past noclobber', script: 'nmr build >|out' },
  ])('reads a self-reference standing as $scenario as sole', ({ script }) => {
    expect(readSelfReference({ commandName: 'build', scope: 'package', script })).toBe('sole');
  });

  it.each([
    { scenario: 'ahead of the other steps in its chain', script: 'nmr build && rdy compile' },
    { scenario: 'behind the other steps in its chain', script: 'rdy compile && nmr build' },
    { scenario: 'between the other steps in its chain', script: 'rdy verify && nmr build && rdy compile' },
    { scenario: 'behind a launcher', script: 'rdy compile && pnpm exec nmr build' },
    {
      scenario: 'behind a quoted environment assignment containing a space',
      script: 'rdy compile && NODE_OPTIONS="--a --b" nmr build',
    },
    { scenario: 'past a separator other than &&', script: 'rdy compile; nmr build' },
    // A JSON string can contain a newline, which a shell reads as a command separator.
    { scenario: 'on the line above the other steps in its chain', script: 'nmr build\nrdy compile' },
    { scenario: 'on the line below the other steps in its chain', script: 'rdy compile\nnmr build' },
    { scenario: 'past a carriage return', script: 'rdy compile\r\nnmr build' },
  ])('reads a self-reference standing $scenario as chained', ({ script }) => {
    expect(readSelfReference({ commandName: 'build', scope: 'package', script })).toBe('chained');
  });

  it.each([
    { scenario: 'another command', script: 'nmr compile && rdy compile' },
    { scenario: 'no command at all', script: 'rdy compile && rdy verify' },
    { scenario: 'the command that it delegates to one package with -F', script: 'nmr -F core build && rdy compile' },
    { scenario: 'nmr inside an argument rather than in command position', script: "echo 'nmr build' && rdy compile" },
  ])('reports nothing for a value naming $scenario', ({ script }) => {
    expect(readSelfReference({ commandName: 'build', scope: 'package', script })).toBeUndefined();
  });

  it.each([
    { scope: 'root', script: 'nmr build && rdy compile', expected: 'chained' },
    { scope: 'root', script: 'nmr -w build && rdy compile', expected: 'chained' },
    { scope: 'root', script: 'nmr -R build && rdy compile', expected: undefined },
    { scope: 'root', script: 'nmr -F core build && rdy compile', expected: undefined },
    { scope: 'package', script: 'nmr build && rdy compile', expected: 'chained' },
    { scope: 'package', script: 'nmr -w build && rdy compile', expected: undefined },
    { scope: 'package', script: 'nmr -R build && rdy compile', expected: 'chained' },
    { scope: 'package', script: 'nmr -w -R build && rdy compile', expected: 'chained' },
    { scope: 'package', script: 'nmr -F core build && rdy compile', expected: undefined },
    { scope: 'workspaceRegistry', script: 'nmr build && rdy compile', expected: 'chained' },
    { scope: 'workspaceRegistry', script: 'nmr -w build && rdy compile', expected: undefined },
    { scope: 'workspaceRegistry', script: 'nmr -R build && rdy compile', expected: 'chained' },
    { scope: 'workspaceRegistry', script: 'nmr -w -R build && rdy compile', expected: 'chained' },
    { scope: 'workspaceRegistry', script: 'nmr -F core build && rdy compile', expected: 'chained' },
    { scope: 'root', script: 'pnpm --recursive exec nmr build', expected: undefined },
    { scope: 'root', script: 'pnpm --filter core exec nmr build', expected: undefined },
    { scope: 'root', script: 'pnpm -w exec nmr build', expected: 'sole' },
    { scope: 'package', script: 'pnpm -r exec nmr build', expected: 'sole' },
    { scope: 'package', script: 'pnpm -w exec nmr build', expected: undefined },
    { scope: 'workspaceRegistry', script: 'pnpm --filter=core exec nmr build', expected: 'sole' },
  ] as const)('reads `$script` declared in $scope scope as $expected', ({ expected, scope, script }) => {
    expect(readSelfReference({ commandName: 'build', scope, script })).toBe(expected);
  });

  it('reads a hook entry re-invoking its own hook name', () => {
    const script = 'nmr build:post && rdy compile';

    expect(readSelfReference({ commandName: 'build:post', scope: 'package', script })).toBe('chained');
  });
});

describe(readSoleNmrCommand, () => {
  it.each([
    { scenario: 'the whole value', script: 'nmr compile:ports' },
    { scenario: 'the value past the whitespace padding it', script: '  nmr compile:ports  ' },
  ])('returns the command named by $scenario', ({ script }) => {
    expect(readSoleNmrCommand(script)).toBe('compile:ports');
  });

  it.each([
    { scenario: 'a chain', script: 'nmr compile:ports && rdy compile' },
    { scenario: 'a value written across lines', script: 'nmr compile:ports\nrdy compile' },
    { scenario: 'a delegating flag', script: 'nmr -F core compile:ports' },
    { scenario: 'a root flag', script: 'nmr -w compile:ports' },
    { scenario: 'a trailing argument', script: 'nmr compile:ports --watch' },
    { scenario: 'a redirection', script: 'nmr compile:ports 2>&1' },
    { scenario: 'an environment assignment', script: 'FORCE_COLOR=1 nmr compile:ports' },
    { scenario: 'a launcher', script: 'pnpm exec nmr compile:ports' },
    { scenario: 'a quoted command name', script: "nmr 'compile:ports'" },
    { scenario: 'bare nmr', script: 'nmr' },
    { scenario: 'another program', script: 'node scripts/compile-ports.ts' },
  ])('reports nothing for $scenario', ({ script }) => {
    expect(readSoleNmrCommand(script)).toBeUndefined();
  });
});

describe(readStepListSelfReference, () => {
  it.each([
    { scope: 'root', element: 'build', expected: 'sole' },
    { scope: 'root', element: '-w build', expected: 'sole' },
    { scope: 'root', element: '-R build', expected: undefined },
    { scope: 'root', element: '-F core build', expected: undefined },
    { scope: 'workspaceRegistry', element: 'build', expected: 'sole' },
    { scope: 'workspaceRegistry', element: '-w build', expected: undefined },
    { scope: 'workspaceRegistry', element: '-R build', expected: 'sole' },
    { scope: 'workspaceRegistry', element: '-F core build', expected: 'sole' },
  ] as const)('reads the element `$element` declared in $scope scope as $expected', ({ element, expected, scope }) => {
    expect(readStepListSelfReference({ commandName: 'build', elements: [element], scope })).toBe(expected);
  });

  it('reads a self-reference among other elements as chained', () => {
    const elements = ['typecheck', 'build'];

    expect(readStepListSelfReference({ commandName: 'build', elements, scope: 'workspaceRegistry' })).toBe('chained');
  });

  it('reports nothing for a list naming only other commands', () => {
    const elements = ['compile', '-R build:post'];

    expect(readStepListSelfReference({ commandName: 'build', elements, scope: 'workspaceRegistry' })).toBeUndefined();
  });
});

describe(renderChain, () => {
  it('renders an opaque step as its own text', () => {
    expect(renderChain([{ kind: 'opaque', command: 'eslint --fix .' }])).toBe('eslint --fix .');
  });

  it('renders a structural step by joining its argv', () => {
    expect(renderChain([{ kind: 'structural', argv: ['nmr', '-w', 'test'] }])).toBe('nmr -w test');
  });

  it('joins steps with the operator that short-circuits the chain on failure', () => {
    const steps: readonly Step[] = [
      { kind: 'structural', argv: ['nmr', 'fmt'] },
      { kind: 'opaque', command: 'eslint .' },
    ];

    expect(renderChain(steps)).toBe('nmr fmt && eslint .');
  });

  it('renders an empty step list as the empty string', () => {
    expect(renderChain([])).toBe('');
  });

  it('leaves the shell syntax in an opaque step untouched', () => {
    const command = 'nmr root:test && pnpm --recursive exec nmr test';

    expect(renderChain([{ kind: 'opaque', command }])).toBe(command);
  });

  it('leaves unquoted a structural token that the shell reads literally', () => {
    const argv = ['pnpm', '--filter', '@scope/pkg', 'exec', 'nmr', 'build'] as const;

    expect(renderChain([{ kind: 'structural', argv }])).toBe('pnpm --filter @scope/pkg exec nmr build');
  });

  // A structural token is a single argument, so anything the shell would act on must render as literal text.
  it.each([
    { expectedToken: "'./packages/*'", scenario: 'a glob', token: './packages/*' },
    { expectedToken: "'a b'", scenario: 'a space', token: 'a b' },
    { expectedToken: "'$HOME'", scenario: 'a variable reference', token: '$HOME' },
    { expectedToken: String.raw`'it'\''s'`, scenario: 'a single quote', token: "it's" },
    { expectedToken: "''", scenario: 'nothing at all', token: '' },
  ])('quotes a structural token containing $scenario', ({ expectedToken, token }) => {
    expect(renderChain([{ kind: 'structural', argv: ['pnpm', token] }])).toBe(`pnpm ${expectedToken}`);
  });
});

// region | Helpers

/** Builds the structural step whose argv is the given tokens. */
function composeStep(argv: readonly string[]): Step {
  const [file = '', ...rest] = argv;

  return { kind: 'structural', argv: [file, ...rest] };
}

// endregion | Helpers
