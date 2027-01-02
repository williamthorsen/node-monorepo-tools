<!-- readme-type: cli -->

# @williamthorsen/nmr

Context-aware script runner for pnpm monorepos. Includes an `nmr` (node-monorepo run) binary that provides centralized, consistent script execution across workspace packages and the monorepo root.

<!-- section:release-notes --><!-- /section:release-notes -->

## Installation

Requires Node.js 24.16 or later.

```bash
pnpm add -D @williamthorsen/nmr
```

### Making `nmr` resolvable

nmr installs as a workspace bin, so the bare `nmr` command works only when the shell can find `<root>/node_modules/.bin/nmr`. Choose one:

- **[direnv](https://direnv.net/)** (recommended for contributors). Add `PATH_add node_modules/.bin` to the repo's `.envrc`, and bare `nmr` works from any subdirectory.
- **`pnpm exec nmr <command>`**. Works without any setup: pnpm resolves the bin from the workspace root.

> **Note:** Avoid `npx nmr`. Inside a git worktree, `npx` can resolve a different nmr binary from outside the working tree, so the command succeeds while running the wrong code.

### Formatting without installing

A git repository that does not install nmr, or that has no `package.json` at all, can still format its files:

```bash
pnpm dlx @williamthorsen/nmr fmt:check # or fmt
pnpm dlx --package @williamthorsen/nmr nmr-fmt --check # or --write
```

When the repository doesn't have a Prettier config, the [house config](docs/prettier.md) applies, shell scripts included.

Outside a pnpm workspace, nmr runs from the git repository root, and `fmt` and `fmt:check` are the built-in commands that work there. A command that fans out to workspace packages (`build`, `test`, `typecheck`, and the composites that include them), `-R` or `-F`, and a command that reads the workspace, such as `upgrade` or `lint:workflows`, fail with an error stating that they need a pnpm workspace. `nmr --help` shows what each command resolves to.

## Quick start

nmr works without any configuration. It includes built-in scripts for common monorepo tasks.

From a package directory:

```bash
nmr test  # Run tests for the current package
nmr build # Compile to .js and .d.ts
nmr check # Typecheck, format check, lint check, and tests
```

From the monorepo root:

```bash
nmr test    # Run root tests + recursive workspace tests
nmr build   # Build all packages
nmr ci      # Build, then run the strict checks, workflow lint included
nmr prepush # Run everything the remote runs, before a push
```

Target packages from anywhere:

```bash
nmr --filter core test # Test only the package whose manifest name is `core`
nmr --recursive lint   # Lint all workspace packages
```

`--recursive`, and a `--filter` that selects more than one package, do not give any package terminal input. An interactive command such as `test:watch` needs a filter that selects a single package.

Position determines ownership: Flags before the command name are nmr's own, and everything after the command name is forwarded untouched to the resolved command. When a command fails and one of nmr's own flags follows its name, nmr names the flag and prints the corrected invocation.

`nmr --help` lists every flag and command, with the shell command to which each command resolves. Per-package `package.json` files do not need any script entries.

nmr detects the directory from which it is invoked and selects the right scripts automatically. See [context-aware resolution](#context-aware-resolution) below.

## Context-aware resolution

nmr's key feature is that the same command runs different scripts depending on where it is invoked. It walks up from the current directory to find `pnpm-workspace.yaml`, then checks whether the current directory is inside a workspace package directory. When the walk does not find the manifest, nmr uses the git repository root instead, as a root without packages.

| Where `nmr` is invoked            | Registry used     | Working directory | `nmr test` runs                                                |
| --------------------------------- | ----------------- | ----------------- | -------------------------------------------------------------- |
| Monorepo root                     | Root scripts      | Monorepo root     | `root:test`, then `-R test`                                    |
| Inside a workspace package        | Workspace scripts | The package root  | `nmr-vitest --project unit --project tool` (that package only) |
| Anywhere, with `--workspace-root` | Root scripts      | Monorepo root     | `root:test`, then `-R test`                                    |
| Git repository without a manifest | Root scripts      | Repository root   | Fails: `test` needs a pnpm workspace                           |

Relative paths in a script resolve against that working directory, not the invocation directory.

Use `--workspace-root` to escape package context:

```bash
# From inside packages/nmr-core, run the root check suite
nmr --workspace-root check
```

Two consequences:

- `nmr --workspace-root clean` sweeps every workspace package, as `nmr clean` does from the root.
- Passthrough paths resolve against the working directory: From `packages/nmr/src/`, `nmr --workspace-root fmt pnpm-workspace.yaml` formats the file at the monorepo root.

## Three-tier override system

Scripts resolve through three tiers. Higher tiers override lower ones:

1. **Built-in defaults**: Scripts included in this package
2. **Repo-wide config**: Additions and overrides in `.config/nmr.config.ts`
3. **Per-package overrides**: Scripts in a package's `package.json`

[Scripts and configuration](docs/scripts.md#three-tier-override-system) shows a worked example, how to skip a script for one package, and what nmr does with a `package.json` or `.config/nmr.config.ts` entry that re-invokes its own command.

## Pre and post hooks

Every `nmr X` invocation auto-wraps as the equivalent of `nmr X:pre && nmr X && nmr X:post`. Hooks are first-class scripts that resolve through the same three tiers as any other script (built-in defaults, then `.config/nmr.config.ts`, then per-package `package.json`). Wrapping is uniform: Nested invocations from composite expansion get their own hook treatment. A failing hook ends the sequence, and its exit code propagates.

A composite runs its steps in series, except a step declared with `shouldRunInBackground`, which runs alongside the steps after it. The default `check` and `check:strict` run lint that way; [Running a step in the background](docs/scripts.md#running-a-step-in-the-background) covers how its output prints and how it fails.

Extend `nmr build` with a pre-build step for every workspace package:

```ts
// .config/nmr.config.ts
import { defineConfig } from '@williamthorsen/nmr/config';

export default defineConfig({
  workspaceScripts: {
    'build:pre': 'node scripts/generate-manifest.ts',
  },
});
```

[Scripts and configuration](docs/scripts.md#pre-and-post-hooks) covers how hooks behave when absent or skipped, and how to attach a step to one package's hook.

## Configuration

Create `.config/nmr.config.ts` in the monorepo root to add or override scripts. A package may have one too, for [build settings of its own](docs/scripts.md#package-level-configuration):

```ts
import { defineConfig } from '@williamthorsen/nmr/config';

export default defineConfig({
  workspaceScripts: {
    'copy-content': 'tsx scripts/copy-content.ts',
  },
  rootScripts: {
    'demo:catwalk': 'pnpx http-server --port=5189 demos/catwalk/',
  },
});
```

[Scripts and configuration](docs/scripts.md#configuration) lists every `defineConfig` field, covers package-level configuration, and shows how to run a workspace bin from source.

## What nmr reports

Every command that nmr runs reports one line naming the scope at which it ran, the command, the outcome, and the timing:

```console
✅ nmr-core: test: passed in 12.4s
❌ nmr: build: failed in 1.2s (exit 1)
⏩ nmr-core: test: passed 4m ago on this tree, saved ~12s
⚪ nmr-core: lint: skipped, the override is empty
```

A command that nmr stopped at its [time limit](docs/scripts.md#time-limits) reads `timed out after 10m` in place of its duration and exit code.

**A pipe and a CI log get words rather than emoji.** The same four lines read `PASS`, `FAIL`, `SKIP`, and `NOOP` there, which `grep FAIL` finds. `--output-style` and `NMR_OUTPUT_STYLE` each force either style.

**Verdicts print in every verbosity.** `nmr -q <command>` withholds the output of the commands that nmr runs, never nmr's own words: A passing quiet run reports its verdicts and nothing else. A command that ran nothing reports the skip rather than exiting 0 in silence, which separates it from a command that passed: an override resolving to `""` or `":"`, and a fan-out step that a package-free workspace left nothing to do. An `NMR_RUN_IF_PRESENT` miss reports nothing, because it does not have a command to report on.

[What nmr reports](docs/reporting.md) covers how verdicts nest, the `--json` format, the output style, and what sets the verbosity of a run.

## Check-result cache

A check that passed on a working tree passes again on the same working tree. nmr records that, and the next run of the same command on an unchanged tree exits 0 without doing the work:

```console
$ nmr ci
# ... four minutes of build, typecheck, lint, and tests ...

$ nmr ci
⏩ node-monorepo-tools: ci: passed 2m ago on this tree, saved ~4m
```

[Check-result cache](docs/check-cache.md) covers what is cached, what a hit requires, replaying and reading a recorded run, and bypassing or configuring the cache.

## Machine lock

Tests and checks peak at several gigabytes, so nmr runs one heavy command at a time on a machine. A second `check`, `ci`, or `test` from any repository waits for the first rather than competing with it for memory:

```console
$ nmr check
nmr: waiting for test in /Users/me/repos/other-repo (pid 41872) to finish
```

The lock lives in `/tmp/nmr-<uid>/`, or in `NMR_LOCK_DIR`; a sandboxed session needs write access to it. `nmr --no-lock <command>` or `NMR_NO_LOCK=1` runs without waiting; [environment switches](docs/scripts.md#environment-switches) lists the values that the variable accepts. [Machine lock](docs/machine-lock.md) covers which commands take it, nesting and fan-outs, reclaiming a lock that its holder left behind, and CI.

## Delegating to another machine

nmr runs a check on another machine over SSH, against this working tree, and exits with its status. A user config on each machine, `~/.config/nmr/config.ts`, names the hosts in order of preference, and with `when` delegates agents' runs, or every run, without being asked:

```ts
export default {
  delegate: { hosts: ['imac2', 'imac3'], when: 'agent' },
};
```

`--delegate-to` names the hosts for one run, and nmr runs on the first one that is not busy:

```console
$ nmr --delegate-to imac2 ci
✅ my-repo: ci: passed on 📡 imac2 in 1m 48s
```

A delegation consults the [check-result cache](#check-result-cache) first, so a tree that already passed is not sent to the host; a pass that a host earned does not satisfy a run here. A repo whose checks must run on the machine that has the tree declares `delegate: false` in its config. [Delegating to another machine](docs/delegate.md) covers the user config, `--delegate`, `NMR_DELEGATE`, the rules that decide where a command runs, which commands can be delegated, how nmr chooses among several hosts, how the cache is consulted, what the host runs, how failures are reported, and setting up the host.

## Shared configs and helpers

### Shared Vitest config

Every repo consuming nmr otherwise writes and maintains its own Vitest config. The `@williamthorsen/nmr/vitest` subpath publishes that config as a factory, so a repo declares only what it customizes:

```ts
// vitest.config.ts
import { defineVitestConfig } from '@williamthorsen/nmr/vitest';

export default defineVitestConfig();
```

`@williamthorsen/nmr/tests` exports a check that fails a test run on a test file outside `__tests__` or one that does not name a tier. [Shared Vitest config](docs/vitest.md) covers the test tiers, that check, what the factory supplies, and customizing it by scope.

### Shared Prettier config

Every repo consuming nmr otherwise maintains its own copy of the house Prettier options, and wires up shell formatting itself. The `@williamthorsen/nmr/prettier` subpath publishes both as a factory, so a repo declares only what it customizes:

```js
// .prettierrc.js
import { definePrettierConfig } from '@williamthorsen/nmr/prettier';

export default definePrettierConfig();
```

[Shared Prettier config](docs/prettier.md) covers what it formats and how to customize it.

### Dependency upgrades

`nmr upgrade` reports available dependency upgrades, and newer releases in the major line of the `.tool-versions` Node pin. A `taze.config.ts` at the monorepo root, built with the `defineConfig` exported by `@williamthorsen/nmr/taze`, declares the upgrade policy. `nmr upgrade:trust` lists every version that pnpm's `trustPolicy: no-downgrade` would refuse, and `--write` records the reviewed ones in `trustPolicyExclude`. [Dependency upgrades](docs/upgrades.md) covers what each invocation reaches, the policy and its ceilings, per-package maturity periods, the Node version pin, the trust-policy check, and the request timeout.

### Workspace introspection

Repo-wide tests and scripts often need to know where the monorepo root is, or which directories its workspace packages live in. The `@williamthorsen/nmr/workspace` subpath publishes the two pnpm-workspace lookups that nmr uses internally:

```ts
// __tests__/packages.test.ts
import { findMonorepoRoot, getWorkspacePackageDirs } from '@williamthorsen/nmr/workspace';

const monorepoRoot = findMonorepoRoot();

for (const packageDir of getWorkspacePackageDirs(monorepoRoot)) {
  // assert something about every workspace package
}
```

[Workspace introspection](docs/workspace.md) covers what each lookup returns and the cases in which it diverges from pnpm.

## Agent guidance

nmr includes the rules that an agent needs in order to invoke it, as [CodeAssembly](https://github.com/williamthorsen/codeassembly) package content. Adopt it by naming the package in the consuming repo's `.agents/codeassembly.yaml`:

```yaml
packages:
  use:
    - '@williamthorsen/nmr'
```

Then add `codeassembly` as a devDependency and run `codeassembly sync`. The guidance is injected into the machine-local guidance file that each harness loads at launch; nothing is copied into the repo or committed there. It resolves from the installed package, so upgrading nmr updates it without a second step.

Wiring the sync to `postinstall` keeps it current without a hand-run command:

```json
{
  "scripts": {
    "postinstall": "codeassembly sync --warn-only"
  }
}
```

`--warn-only` reports a sync failure and exits 0; without it, a failed sync aborts `pnpm install`.

## Conformance checks

nmr publishes a `readyup` kit that checks a consuming repo against the current release: the shared Vitest and Prettier configs, the workspace layout, the root script registry, the test-file conventions ([tier names](docs/vitest.md#test-tiers) and `__tests__` placement), that the repo's own suite gates them, that every `bin` target is a committed wrapper rather than build output that pnpm cannot link at install time, that `files` covers the output that each wrapper loads, that the root install scripts do not run `lefthook install` without `lefthook check-install`, and that the `package.json` files in the tree declare neither a `pnpm` field, from which pnpm 11 does not read any key, nor a `workspaces` field, which pnpm ignores. Those settings belong in `pnpm-workspace.yaml`, and `pnpx codemod run pnpm-v10-to-v11` moves the `pnpm` field's. It also checks that every manifest declares a package listed by a `pnpm-workspace.yaml` catalog as `catalog:` rather than as a literal version. A peer range is exempt, and a version that must differ belongs in a named catalog, referenced as `catalog:<name>`. The kit is included in the package, so it checks against the nmr version installed rather than whatever a repository ref happens to point at, and a tier added or renamed in nmr takes effect in the repo when it upgrades nmr. A repo that declares the [conventions check](docs/vitest.md#gating-the-test-file-conventions) gates both conventions in its own test run, and the kit then leaves the test files to that check.

A second checklist, `self-hosted runner`, reads the repo's GitHub settings through `gh`. `CI_RUNS_ON` takes the forms that the [reusable workflows](https://github.com/williamthorsen/node-monorepo-tools/blob/main/.github/workflows/README.md#runner-selection) accept: a bare label, a JSON label, a JSON array of labels, or a JSON runner-group object. A selection made only of `ubuntu-*`, `macos-*`, or `windows-*` labels is GitHub-hosted, and the checklist skips it; any other selects a self-hosted runner. The checklist counts a runner as present when an online runner has every selected label, or when a job in one of the repo's 10 most recent completed runs ran on a self-hosted runner with those labels, which is how it sees a pool whose runners register only while a job runs. A group selection counts only on such a job's evidence.

While `CI_RUNS_ON` is unset, the checklist recommends setting it to the custom label that most of the repo's online runners have, when the repo is private, has an online runner, does not pin a code-quality workflow older than v8, by a release tag or by its pointer tag `workflow/code-quality-pnpm-v{N}`, or override its `runs-on`, and runs Node.js and pnpm only after a step installs them and does not run `gh`, which the image lacks. Once the variable selects a self-hosted runner, the checklist warns about each of those conditions that fails, and about a value that opens like JSON but does not parse. It skips when `gh` is not installed or not authenticated. A repo that qualifies but keeps its CI off the runners records why in the root config's [`selfHostedRunner.exempt`](docs/scripts.md#defineconfig-fields).

Add `readyup` as a devDependency, then name nmr in its config:

```ts
// .config/readyup.config.ts
import { defineRdyConfig } from 'readyup';

export default defineRdyConfig({
  sources: ['npm:@williamthorsen/nmr'],
});
```

```bash
rdy run --sources                        # every kit that each listed package publishes
rdy run --from npm:@williamthorsen/nmr   # nmr's kit alone, without the config entry
rdy list --from npm:@williamthorsen/nmr  # what nmr publishes
```

`--sources` is the form that survives nmr publishing further kits. `--sources` needs `readyup` 0.40 or later and `--from` needs 0.23 or later, and both need `@williamthorsen/nmr` as a _direct_ devDependency: A strict pnpm layout links nothing else into the project, so a transitive copy is unreachable.

## Documentation

- [Scripts and configuration](docs/scripts.md): Override tiers, script values, hooks, `defineConfig` fields, running a workspace bin from source, and the default commands
- [What nmr reports](docs/reporting.md): Verdicts, `--json`, output style, and verbosity
- [Check-result cache](docs/check-cache.md): What is skipped, what a hit requires, and replaying, reading, and bypassing recorded runs
- [Machine lock](docs/machine-lock.md): Which commands wait for one another, where the lock lives, and bypassing it
- [Delegating to another machine](docs/delegate.md): The user config, `--delegate`, `--delegate-to`, `NMR_DELEGATE`, where a command runs, choosing among several hosts, what the host runs, and setting it up
- [Dependency upgrades](docs/upgrades.md): `nmr upgrade`, the upgrade policy, the Node version pin, `upgrade:node`, `upgrade:trust`, `report-catalog`, `report-overrides`, and `nmr-taze`
- [Standalone utilities](docs/utilities.md): `nmr-actionlint`, `nmr-clean`, `nmr-compile`, `nmr-fmt`, `nmr-lint-runners`, `nmr-shellcheck`, `nmr-vitest`, and `ensure-prepublish-hooks`
- [Shared Vitest config](docs/vitest.md): Test tiers, test selections, the conventions check, and customization
- [Shared Prettier config](docs/prettier.md): What it formats and how to customize it
- [Workspace introspection](docs/workspace.md): The two workspace lookups
