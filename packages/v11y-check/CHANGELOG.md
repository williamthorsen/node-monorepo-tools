# Changelog

All notable changes to this project will be documented in this file.

## 1.0.9 — 2026-12-25

### 🐛 Bug fixes

- Fixes the issue that `v11y-check` declared `engines.node` as `>=24` although its `@williamthorsen/nmr-core` dependency requires `>=24.16.0`, which let an install on an older Node 24 release pass the engines check. (#1441)

### 📚 Documentation

- Corrects the `@williamthorsen/nmr-core`, `@williamthorsen/release-kit`, and `v11y-check` READMEs to state the Node.js 24.16 floor that their manifests declare. (#1441)

## 1.0.8 — 2026-12-22

### 📦 Dependencies

- Upgrade dependencies to their latest compatible versions (#1420)

  Upgrades `@williamthorsen/eslint-config-typescript` to 23.3.0, `codeassembly` to 0.24.0, and nmr's `glob` to 15.0.9, and turns off the one new lint rule that reports anything here. It also adds Node.js 26.15.1 to the holds of the Node version pin, because that release still fails a tool test.

## 1.0.7 — 2026-12-17

### 📦 Dependencies

- Upgrades `audit-ci` from 7.1.1 to 8.0.1 and moves `output-format` and `report-type` from `v11y-check`'s audit-ci command line into the config file that it generates for each scope, because audit-ci 8 rejects every option except `--config`. (#1413)

## 1.0.6 — 2026-12-09

### ♻️ Refactoring

- Fixes the violations that the new rules report, mainly by replacing two or more optional positional parameters with an options object, which changes nmr-core's exported `runGit` and `runGitForBytes` to take `{ input, env }`. (#1399)

### 📦 Dependencies

- Upgrades every dependency except the lint packages to its latest patch or minor version, and moves `vite` into the catalog in `pnpm-workspace.yaml` so that the root, `build-info`, and `nmr` all resolve the same version. (#1398)

## 1.0.5 — 2026-12-01

### 📦 Dependencies

- Upgrade dependencies to latest compatible versions (#1386)

  Upgrades `@williamthorsen/toolbelt.terminal` to 0.4.0, along with `eslint`, `vite`, `lefthook`, `@types/node`, and `@williamthorsen/eslint-config-typescript`. The `toolbelt.terminal` release widens the plain status-marker column from five cells to six, which adds one space after the marker on every plain status line printed by nmr-core, release-kit, and v11y-check.

## 1.0.4 — 2026-11-21

### 📦 Dependencies

- Upgrade toolbelt packages (#1374)

  Upgrades the `@williamthorsen/toolbelt.*` catalog entries to their latest versions and moves the repo's imports of the toolbelt symbols that those releases promote from the experimental `/candidate` and `/proposed` subpaths to their new ones. Removes `@williamthorsen/toolbelt.packaging` from the boundaries that the candidate-boundary guard enforces, because nmr-core no longer imports that package's `/candidate` API.

## 1.0.3 — 2026-11-17

### ♻️ Refactoring

- Moves the unexported helpers in nmr-core, v11y-check, and the root `__tests__/` suites into a trailing `// region | Helpers` block sorted by name, so that each file's exported code comes before its helpers. (#1359)

### 🧪 Tests

- Replaces the file-wide `silenceConsole` calls in the release-kit and v11y-check tests with a `using` silencer in each test that logs, restricted to the channels that the test fires, and reads asserted output through `listConsoleLines` rather than through the `console` mocks. (#1349)

## 1.0.2 — 2026-11-12

### ⚙️ Tooling

- Declares `@williamthorsen/nmr` as a `workspace:*` devDependency of every workspace package but nmr and nmr-core, so that pnpm builds nmr first and a package's build cannot load `packages/nmr/dist` while nmr is replacing it, and adds a root unit test that fails when a package omits the declaration. (#1302)

## 1.0.1 — 2026-11-10

### 🐛 Bug fixes

- Fixes the issue that `v11y-check` crashed on an audit-ci advisory whose `findings` was not an array and reported wrong-typed advisory fields unchecked, by skipping each malformed advisory with the warning "Skipped malformed audit-ci advisory {key}: {issues}" and still reporting the well-formed ones. (#1245)
- Fixes the issue that `v11y-check` reported any unreadable config path, such as a directory, as "Config file not found" and dropped the parser's message from an invalid-JSON error; both errors now include the underlying cause, and the not-found error names `v11y init` and `--config` as the fix. (#1247)

### ♻️ Refactoring

- Extracts the audit-ci spawn and bin resolution in `v11y-check` into `audit-ci-runner.ts` and makes the runner an optional second parameter of `runAudit` and `runReport`, so that `run-audit.unit.test.ts` passes a fake runner instead of mocking `node:child_process`. (#1246)
- Replaces the duplicate `resolveStyles` modules in `release-kit` and `v11y-check` with `resolveCliStyles` from `@williamthorsen/nmr-core/cli`, which each package's `route.ts` calls with its own output-style environment variable. (#1248)
- Extracts the config-load, temp-dir, and error-reporting steps repeated in `auditCommand`, `checkCommand`, and `syncCommand` into `runInCommandEnvelope`, which also handles the config reload that `syncCommand` performs after it scaffolds a config and reports a failure there with exit code 1. (#1249)
- Extracts the threshold, allowlist, and stale-entry classification from `checkCommand` into `classifyScopeResults` in the new `check-result.ts`, which also takes over the check-result types from `format-check.ts`, so that `check-result.unit.test.ts` tests the classification without mocking the audit run. (#1250)
- Adds a `CommandDependencies` parameter to `auditCommand`, `checkCommand`, and `syncCommand`, which defaults to `defaultCommandDependencies`, so that a caller can replace config loading, the audit-ci runs, allowlist sync, and temp-directory handling without module mocks. (#1252)
- Reorders `run-audit.ts`, `format-check.ts`, and `format-verbose.ts` so that each module lists its exports before its helpers and keeps every helper in one alphabetized Helpers region, and removes the inline section headings and the separate Display ID helper region. (#1253)
- Moves the formatting modules of `v11y-check` into `src/format/` and its audit-ci adapters into `src/clients/audit-ci/`, with their tests beside them, and renames most moved files for their main export. (#1254)
- Makes `routeCommand` take the commands to which it dispatches, and makes `initCommand` and `updateTemplatesCommand` take the scaffolding functions that they call, each as a parameter that defaults to the real implementation, so that the tests in `route.unit.test.ts`, `initCommand.styles.unit.test.ts`, and `updateTemplatesCommand.unit.test.ts` pass fakes instead of mocking repository modules by path. (#1255)

### 🧪 Tests

- Replaces the `vi.mock` setup that the audit, check, and sync command tests each duplicated with fakes built by `buildFakeCommandDependencies` in `test-utils/cli-fixtures.ts`. (#1252)

## 1.0.0 — 2026-11-08

### Notes

- Forced version bump.

## 0.21.0 — 2026-11-08

### 🎉 Features

- 🚨 **Breaking:** Makes every usage error of `v11y` exit with code 2 instead of 1 and print an `Error` line followed by a `Try` line, including an unknown command or option, `--dev` combined with `--prod`, and an invalid `V11Y_CHECK_OUTPUT_STYLE`. (#1185)
- Adds a help page for each `v11y` command, including `check` and `run-audit-ci`, generated from the command's option definitions. (#1185)
- Adds `-c` as the short form of the `--config` option of `v11y`. (#1185)
- 🚨 **Breaking:** Route release-kit commands through toolbelt.cli (#1186)

  Routes `release-kit`'s commands through the shared `toolbelt.cli` command parser, which renders each command's help from its option definitions and reports a usage error with a `Try '... --help'` line and exit code 2 instead of exit code 1. Also makes a bare `release-kit`, `release-kit overrides`, or `release-kit sync-labels` report "A command is required." and exit 2 instead of printing help and exiting 0.

- Prefixes each handled error line written by `nmr` and its other bins, `release-kit`, and `v11y-check` with the name of the program that wrote it, as `<bin>: <message>` in place of `Error: <message>`, for usage errors such as an unknown command or option as well, and names `v11y` for both of the bins in `v11y-check`. (#1190)
- Extends the `v11y sync` text report to list each added advisory with the dependency chains through which it currently arrives, and each removed advisory by ID, and adds those chains as `paths` on each added entry in `--json` output. (#1191)

### 🪦 Removed

- 🚨 **Breaking:** Replaces the `--raw` flag of `v11y` with the `run-audit-ci` subcommand, which runs audit-ci against the generated config and prints audit-ci's own report. (#1185)
- 🚨 **Breaking:** Removes the `--verbose` option of `v11y sync`, which the command accepted and ignored. (#1185)

### 🐛 Bug fixes

- Fixes the issue that the `path` stored in a `v11y-check` allowlist entry kept naming the dependency chain from the audit that added the entry after the dependency tree changed: `v11y sync` no longer writes `path` and drops it from existing entries, the config loader ignores it, and the JSON Schema marks it deprecated. (#1191)
- Fixes the issue that `v11y check` could show a different dependency chain for an advisory between runs on the same dependency tree, by sorting each advisory's chains. (#1191)
- Fixes the issue that the `v11y-check` npm package didn't include `schemas/config.json`, because the package's `files` list omitted the `schemas` directory. (#1206)
- Fixes the issue that `v11y-check`'s config schema declared draft-07 but defined its subschemas under `$defs`, a keyword from draft 2019-09, by moving them to draft-07's `definitions`. (#1206)

### 🧪 Tests

- Adds a unit test that compares `v11y-check`'s config JSON Schema with `v11yCheckConfigSchema` and uses Ajv to check that the schema accepts the default config, the `init` template, and the repo's own config. (#1206)

### 📚 Documentation

- Documents for each shipped JSON Schema the `node_modules` path, such as `../node_modules/v11y-check/schemas/config.json`, that a project listing the package as a direct dependency can use as `$schema`, and states that the path does not resolve when the package is installed through another package or run through `pnpm dlx` or `npx`. (#1206)

## 0.20.1 — 2026-11-06

### 🐛 Bug fixes

- Fixes the issue that `nmr` and `v11y-check` printed a Node system error, such as `EACCES` or `ENOENT`, as an internal error with a stack trace rather than as `Error: <message>`. (#1158)

## 0.20.0 — 2026-11-05

### 🎉 Features

- Adds the error's stack frames to the report that `v11y` prints for an unexpected crash, and labels the report `v11y: internal error: <message>` in place of `v11y: unexpected error: <message>`. (#1153)

### 🐛 Bug fixes

- Fixes the issue that the `nmr` sub-bins, such as `nmr-compile` and `nmr-fmt`, and the `v11y` subcommands reported an unexpected crash as a handled `Error: <message>` line, rather than as `<bin>: internal error: <message>` with its stack frames. (#1157)
- Fixes the issue that the bin scripts of `nmr`, `release-kit`, and `v11y-check` reported every error other than missing build output as `<bin>: failed to load: <message>` without a stack, which hid where the fault occurred. (#1157)

### ♻️ Refactoring

- Moves the CLI entries of `release-kit` and `v11y-check` from `src/bin/` to `src/cli.ts`, matching the layout of `nmr`, and renames the command module previously at `v11y-check`'s `src/cli.ts` to `src/commands.ts`. (#1154)

## 0.19.9 — 2026-10-31

### 🐛 Bug fixes

- Fixes the issue that `v11y check` and `v11y sync` treated an audit-ci run that ended without a JSON report as a clean audit, which made `check` pass and `sync` remove every allowlist entry as stale; both commands now exit 1 with an error that names audit-ci's exit status or signal and includes its stderr. (#1142)
- Fixes the issue that `v11y sync` left the earlier scopes' allowlist changes in the config file when the audit of a later scope failed. (#1142)

## 0.19.8 — 2026-10-28

### 🧪 Tests

- Renames the values and helpers declared in v11y-check's tests and `src/test-utils` to follow the naming conventions, which require a value's name to end with its kind, a helper's name to lead with a verb, and abbreviations to be spelled out. (#1131)
- Replaces the `setupLoadConfig` and `setupTempDir` helpers, repeated in the `cli.audit`, `cli.check`, and `cli.sync` tests, with `buildLoadConfigResult` and `callWithFakeTempDir` in `src/test-utils/cli-fixtures.ts`. (#1131)

## 0.19.7 — 2026-10-27

### ♻️ Refactoring

- Apply the naming conventions to nmr-core's identifiers (#1125)

  Renames the identifiers in nmr-core to follow the naming conventions, including the exported option keys of `updateManagedFile` and `writeFileWithCheck`, which change from `dryRun` and `overwrite` to `isDryRun` and `shouldOverwrite`, and the constant `GIT_OUTPUT_LIMIT`, which becomes `GIT_OUTPUT_LIMIT_BYTES`. Updates the call sites in nmr, release-kit, and v11y-check to the new names.

- Renames the identifiers in `v11y-check`'s source and its readyup kit to the naming conventions, including the exported `CommandOptions.json` (now `isJson`) and the kit check `noLegacyAuditCiDirectory` (now `hasNoLegacyAuditCiDirectory`), and leaves the CLI flags and the JSON output keys as they were. (#1127)

## 0.19.6 — 2026-10-24

### 🧪 Tests

- Captures the output that passing tests leaked into the run, asserting on each error, hint, and `TAG_RESOLVE_FAILED` YAML warning emitted by the code under test, and pipes the stdio of the child processes run by tool tests so that their output does not reach the worker's streams. (#1097)

## 0.19.5 — 2026-10-21

### 📦 Dependencies

- Bumped `@williamthorsen/nmr-core` to 0.13.5

## 0.19.4 — 2026-10-18

### 🐛 Bug fixes

- Make release-kit's readyup manifest independent of the compile directory (#1081)

  Fixes the issue that the manifest of release-kit's `npm-auto-publish` kit listed whichever workspaces `rdy compile` found in its working directory, so a rebuild from another directory changed it and the published copy named this repository's packages. Moves the construction of the kit's per-package rows to `rdy run` and raises the kit's `minReadyupVersion` to 0.42.0, the first readyup release that can build checks at run time.

### 🧪 Tests

- Splits the `cli`, `format-check`, and `format-verbose` unit suites in `v11y-check`, which exceeded the `max-lines` limit, into files of one subject each: one per CLI command, the `format-check` layout, entries, and JSON output, the `format-verbose` unallowed and history output, and a `format-time` file for `formatRelativeTime`. (#1060)
- Moves `makeCheckResult`, `emptyScopeResult`, `makeConfig`, and `makeOptions` into `src/test-utils/`, replacing the copies that the cli and format suites each defined. (#1060)

## 0.19.3 — 2026-10-17

### 📦 Dependencies

- Upgrades `readyup` from 0.40.0 to 0.41.0 and recompiles the kits in `nmr`, `release-kit`, and `v11y-check`, whose manifests now record each checklist's check names under `checklistChecks`. (#1047)

## 0.19.2 — 2026-10-12

### 🎉 Features

- Let a calling repo choose the runner of the reusable workflows (#997)

  Makes the reusable `audit`, `create-github-release`, `release`, and `sync-labels` workflows run their jobs on the runner named by the calling repository's `CI_RUNS_ON` configuration variable, such as a self-hosted runner, and keeps `ubuntu-latest` as the default when the variable is unset. Leaves the reusable `publish` workflow on `ubuntu-latest`, because npm generates provenance only on GitHub-hosted runners.

### 🏗️ Internal features

- Resolve package roots past dual-format marker manifests (#1016)

  Replaces nmr-core's hand-written package-root and version lookups with `findPackageRoot` and `resolveSelfVersion` re-exported from `@williamthorsen/toolbelt.packaging`, which pass over the `{"type": "commonjs"}` marker manifest of a dual-format layout to reach the package that declares a `name`. `nmr`, `release-kit`, and `v11y-check` switch from `readPackageVersion` to `resolveSelfVersion`, and the boundary guard now holds `toolbelt.packaging`, like `toolbelt.terminal`, to a single importer and a single declarer in nmr-core.

## 0.19.1 — 2026-10-08

### 📚 Documentation

- Updates the readyup examples in the `nmr`, `release-kit`, and `v11y-check` READMEs and the `nmr` rulebook to use the `sources` key and `rdy run --sources`, and states that `--sources` needs readyup 0.40 or later. (#977)

## 0.19.0 — 2026-10-01

### 🎉 Features

- Adds `v11y update-templates`, which writes `.github/workflows/audit.yaml` when it is missing or differs from the installed template, prints a diff of the update, and never reads or writes the config file. (#952)
- Changes the readyup kits' fix messages for a workflow that differs from its template, or that references a deprecated tag, to recommend `update-templates` rather than `init --force`. (#952)

### 🐛 Bug fixes

- Rewords the `v11y-check` README and the message that `v11y` prints for missing build output, which addressed the reader in the second person and used em-dashes and figurative verbs. (#939)
- Fixes the issue that two comments in the `audit.yaml` workflow generated by `v11y init` did not follow the project's writing rules; the v11y-check kit check reports a previously generated `audit.yaml` as stale until `v11y init --force` regenerates it. (#946)

### ♻️ Refactoring

- Replaces every `.sort()` call that suppressed `unicorn/no-array-sort` with `toSorted()` and drops the spread copy wherever the source was already an array. (#925)

### 🧪 Tests

- Renames the `resolveAuditCiBin` test to `returns a non-empty path to the audit-ci bin`, because the old title claimed that it exercised the fallback, and moves a verbose-hint test from the "Threshold annotation" group to the "Actions footer" group of `format-check.unit.test.ts`. (#924)
- Moves the helpers in the `format-check`, `format-summary`, and `format-verbose` unit tests below their `describe` blocks and sorts them alphabetically, matching `cli.unit.test.ts` and `run-audit.unit.test.ts`. (#947)

### 📦 Dependencies

- Adds `esbuild` 0.28.2 to the pnpm catalog and declares it as a devDependency of `nmr`, `release-kit`, and `v11y-check`, because `readyup` declares it only as an optional peer and `rdy compile` failed in those packages once a regenerated lockfile stopped installing it. (#944)

### 📚 Documentation

- Revises the comments in `packages/v11y-check/src` and the `default` readyup kit against the comment-discipline rules, correcting the ones that misstated the code, such as the `@internal Exported for testing` tags on functions that production code calls, and deleting the ones that restated it. (#924)
- Revises the doc comments, code comments, and test titles across `packages/v11y-check`, including its readyup kit, to follow the plain-speech doctrine and writing conventions. (#939)
- Replaces the inline headings of the `Types` and `Display ID helper` sections in `format-check.ts`, and of the `Helpers` sections in the `format-check`, `format-summary`, and `format-verbose` unit tests, with `// region | …` / `// endregion | …` folds, which the house style reserves for supporting blocks. (#947)
- Retitles the `Dependency updates` section of v11y-check's 0.14.1 changelog entry to `📦 Dependencies`, in `.meta/changelog.json` and in the `CHANGELOG.md` rendered from it, so that the next release does not re-emit the retired title. (#950)

## 0.18.0 — 2026-09-18

### 🎉 Features

- Adopt output styles, shared glyphs, and column-aware wrapping (#836)

  - Makes `v11y-check` print `check` and `init` output without emoji, and with a word such as `PASS` or `STALE` in place of each row marker, to whichever of stdout and stderr is not a terminal, or to both when `CI` is set.
  - Adds the `V11Y_CHECK_OUTPUT_STYLE` environment variable, which accepts `auto`, `plain`, or `rich`, overrides that detection, and makes any other value a usage error that exits with code 1.
  - Changes the emoji row markers of rich output: ❌ replaces 🚨 for an unallowed row, ✅ replaces ⚠️ for an allowed row, ⏩ replaces ℹ️ for a below-threshold row, 🧹 replaces 🗑️ for a stale row, and the `allowed` and `ignored` suffixes of a compact row lose their emoji.

- Give nmr plain output in pipes and CI logs (#838)

  - Stops `nmr` from printing emoji to a pipe or a CI log: When the output stream is not a terminal or `CI` is set, a verdict reads `PASS`, `FAIL`, `SKIP`, or `NOOP` and a command icon is omitted, so that a log can be searched for a verdict.
  - Adds `--output-style <auto|plain|rich>` to `nmr` and the `NMR_OUTPUT_STYLE` variable, each forcing either style; the flag outranks the variable, a value that names no style exits 1 with a usage error, and neither enters a check-cache key: A rich run and a plain run share a recorded pass.
  - Replaces several rich glyphs, taking the status markers from the set that release-kit and v11y-check print so that one status has one glyph across the three tools: a recalled pass shows ⏩ in place of ⏭️, a skipped empty override shows ⚪ in place of ⛔, a warning and the `--log` refusal show 🟠 in place of ⚠️ and 📭, the `--log` header shows 💾 in place of 📼, and `nmr-ensure-prepublish-hooks` reports ✅ and ❌ in place of ✓ and ✗.

## 0.17.0 — 2026-09-15

### 🎉 Features

- Fix scaffold error handling and cover every scaffolded workflow (#806)

  - Adds a `create-github-release.yaml matches template` check to release-kit's ReadyUp kit, which warns when `.github/workflows/create-github-release.yaml` differs from the template for the detected repo type and skips in a repo that has not installed that workflow.
  - Stops `v11y init --force` from replacing an existing `.config/v11y-check.config.json` with the defaults, which discarded the repo's thresholds and the allowlist maintained by `v11y sync`.

  Migration: To reset `.config/v11y-check.config.json` to its defaults, delete the file and run `v11y init`, because `v11y init --force` now overwrites only `.github/workflows/audit.yaml`.

### ⚙️ Tooling

- Upgrade eslint-config-typescript to v17 and adopt its ignore lists (#797)

  - Declares `vitest` as `catalog:` in every workspace that imports it, with the pnpm catalog pinning 4.1.11, because v17 no longer exempts `vitest` from `n/no-extraneous-import`.
  - Builds the global ignores in `eslint.config.ts` from the published `commonIgnores` and `toolIgnores`, which also exclude `pnpm-lock.yaml` and each `.readyup/manifest.json`, so the `eslint --fix` in `nmr lint` can no longer rewrite a kit manifest and make the next build's `rdy verify` fail.

## 0.16.0 — 2026-09-08

### 🎉 Features

- Report a package whose tarball would omit its changelog (#768)

  Adds ReadyUp checks to verify that every published package bundles its changelog files: the human-readable `CHANGELOG.md` and the machine-readable `changelog.json`.

### 🧪 Tests

- Read console spy output with listConsoleLines rather than by hand (#781)

  - Replaces the hand-rolled reads of a console spy's `mock.calls` in the `nmr`, `release-kit`, and `v11y-check` test suites with `listConsoleLines` from `@williamthorsen/toolbelt.vitest/candidate`.
  - Clears the `toolbelt.vitest/no-console-calls-read` recommendation that `rdy run --packages` reported.

## 0.15.8 — 2026-09-01

### ♻️ Refactoring

- Upgrade to readyup v0.34 and exclude a private repo root from kit checks (#759)

  Upgrades `readyup` to v0.34, whose `discoverWorkspaces` now reports the repo root. `release-kit`'s `npm-auto-publish` kit filters that root out unless it is publishable, so a private root is no longer listed in the kit's report.

  Test suites for release-kit's ReadyUp kits have been refactored to use the patterns documented in v0.34.

### ⚙️ Tooling

- Restrict node:fs scaffolding in test code to the temporary tree's API (#756)

  Adds an ESLint restriction that flags the `node:fs` and `node:fs/promises` calls that scaffold a temporary directory in test code instead of using the `TempTree` API. Also migrates `v11y-check`'s `node:fs/promises` scaffolding to that API.

## 0.15.7 — 2026-08-24

### ♻️ Refactoring

- Upgrade ReadyUp and the toolbelt packages, adopting their new APIs (#748)

  Upgrades `readyup` and the `@williamthorsen/toolbelt.*` packages to their latest versions.

  The `readFile` utility from `readyup` replaces hand-rolled code in `nmr`.

### 🧪 Tests

- Scaffold the nmr-core, root, and v11y-check trees through the write API (#734)

  Converts the `node:fs` scaffolding in five test suites across `nmr-core`, the repo root, and `v11y-check` to the temporary tree's own write API, which refuses a path that escapes the tree. Fixture helpers in `hashWorkingTree.tool.test.ts` and `init.unit.test.ts` take the tree itself in place of a captured directory string.

## 0.15.6 — 2026-08-20

### 🧪 Tests

- Register the working directory for disposal alongside the tree it points into (#724)

  Converts the `release-kit` and `v11y-check` suites that run from inside a temporary directory to `createTempTree` and `pointCwdAt`, registered through `disposeOnTestFinished` or scoped with `using`. Reverse-order disposal now restores the working directory before removing the tree it pointed into, which each suite previously had to sequence by hand.

- Route the remaining hand-built temporary directories through createTempTree (#725)

  Replaces the hand-built temporary directories in the `release-kit` and `v11y-check` test suites with a `createTempTree` fixture, dropping the `beforeEach`/`afterEach` pairs that created and removed them.

## 0.15.5 — 2026-08-19

### 🧪 Tests

- Register fixture-repo cleanup against the test that asks for it (#715)

  Routes nmr's `buildRepo` fixture helper through `createTempTree`, registering each fixture directory's removal against the test that requested it. The module-level accumulator and the exported `removeFixtureDirs` have been removed.

## 0.15.3 — 2026-08-17

### ♻️ Refactoring

- Adopt silenceConsole across the test suites (#677)

  Adopts `silenceConsole` from `@williamthorsen/toolbelt.vitest` to replace all hand-rolled `vi.spyOn(console, …)` spies and reduce boilerplate across the repo's test suites. The function returns a disposable, allowing the caller to use `using` to enable restoration of the console method at the end of the test scope.

### 🧪 Tests

- Replace the stdio spies with captureStdio (#678)

  Replaces every `process.stdout` and `process.stderr` spy in the test suites with `captureStdio` from `@williamthorsen/toolbelt.testing` and deletes the obviated local capture helpers. `captureStdio` buffers writes rather than recording calls, so assertions that previously used `toHaveBeenCalledWith` instead check `stderr`/`stdout` strings and their chunk arrays.

  Separately, `unicorn/no-nonstandard-builtin-properties` is off for test files. Its hand-maintained symbol table omits `Symbol.dispose`, which a suite-scoped capture calls to restore the streams, and `schema: []` offers no way to extend the table.

### 👷 CI

- Migrate the reusable workflows to pnpm/setup (#687)

  Migrates the four reusable workflows from `pnpm/action-setup` to `pnpm/setup`, which installs pnpm as a native standalone binary and can supply the JavaScript runtime in the same step. `audit`, `create-github-release`, and `publish` now set up in one step with no `actions/setup-node`; `release` keeps it, because `pnpm/setup` omits `npm` and `npx` from the runtime it installs while `release-kit prepare` spawns `npx git-cliff` and `npx prettier`.

  Migration: consumers of `audit`, `create-github-release`, and `publish` need a `devEngines.packageManager` or `packageManager` field pinning pnpm 11 or newer, the only range `pnpm/setup` installs. `create-github-release` and `publish` additionally need `@williamthorsen/release-kit` as a root dependency, because they now invoke it through `pnpm exec` instead of `npx --yes`.

## 0.15.2 — 2026-08-13

### ♻️ Refactoring

- Adopt toolbelt.errors for error-message extraction and cause-chaining (#652)

  Improves error reporting by adopting standardized ways of capturing and describing errors across the codebase.

### ⚙️ Tooling

- Upgrade the lint config and clear its violations (#671)

  Upgrades `@williamthorsen/eslint-config-typescript`, along with other config packages, and clears lint violations surfaced by the newly activated rules.

## 0.15.0 — 2026-08-08

### 🎉 Features

- Stop reporting absence checks that pass (#610)

  A ReadyUp check that checks for a problem (such as an unwanted file or a stale config reference) now stays silent unless it finds one. The `nmr`, `release-kit`, and `v11y-check` ReadyUp kits previously printed a line for every such check on every run.

### 🐛 Bug fixes

- Publish build output atomically so a failed build cannot destroy it (#631)

  Fixes an issue where a failed or still-running `nmr build` could leave a package with no build output at all, breaking the tooling that a subsequent build depends on. Separately, the error reported when a package's build output is missing now names the correct recovery command.

### ⚙️ Tooling

- Fix lint in v11y-check and clear four deferred lint rules (#620)

  Fixes deferred lint violations in v11y-check package and removes the cap on the severity of four associated rules when a strict-lint check is run.

- Migrate to the shared tsconfig baseline (#626)

  Adopts `@williamthorsen/tsconfig` as the standard TypeScript configuration for this repo, replacing the previous hand-maintained copy. Reading a property through an index signature now requires bracket notation or a type that declares the property. The `nmr` build now fails on a base TypeScript config it cannot resolve, rather than building without it, and it now resolves a base config named by package name alone.

## 0.14.2 — 2026-08-05

### 🧪 Tests

- Clear the deferred vitest test rules and enforce them (#602)

  Fixes a subset of previously deferred lint violations and restores the severity of Vitest lint rules to "error" for purposes strict linting.

## 0.14.1 — 2026-08-04

### 📦 Dependencies

- Bumped `@williamthorsen/nmr-core` to 0.9.1

## 0.14.0 — 2026-08-04

### 🎉 Features

- Publish each package's readyup kit from the package that owns it (#590)

  ReadyUp checks for `@williamthorsen/nmr`, `@williamthorsen/release-kit`, and `v11y-check` are now run directly against these packages, guaranteeing a version-appropriate check, instead of against their host repo. The package must be installed as a direct dependency in the calling repo.

  The syntax is `rdy run --from npm:<package>`. `rdy run --packages` runs the kits contained in any packages listed in `.config/readyup.config.ts`. Requires `readyup` 0.23 or later.

## 0.13.0 — 2026-08-03

### 🎉 Features

- Publish nmr's readyup kit with a test-tier conformance check (#580)

  `@williamthorsen/nmr` is now bundled with ReadyUp kits that check a repo's alignment with `nmr` requirements and recommendations.

  `rdy run --from npm:@williamthorsen/nmr` checks the repo against the kits without prior configuration. Once the package is added to the ReadyUp config, `rdy run --packages` will run the `nmr` kits along with those of any other registered package. Requires `readyup` v0.23 or greater.

## 0.12.0 — 2026-08-03

### 🎉 Features

- 🚨 **Breaking:** Retire integration label in favor of an isolation-tier test ladder (#552)

  Test groups are now named for what a test reaches rather than for how much of the codebase it covers: `integration` and `app` are replaced by `unit`, `tool`, `localhost`, and `remote`.

  `nmr test` now runs the `tool` group alongside `unit`, so the first run after upgrading may fail on tests that nothing was running before. Upgrading means renaming `*.int.test.ts` files onto the new groups and replacing `nmr test:integration` with `nmr test:tool`.

### ♻️ Refactoring

- Share nmr-core's cache primitives with nmr-compile (#570)

  A package's writes to the build cache are now hidden from other packages until the write is complete. A failing build now reports its error in the same form as every other `nmr` command. `tsx` is no longer required to build a package.

## 0.11.3 — 2026-07-30

### ⚙️ Tooling

- Adopt Vitest projects in this repo (#530)

  Simplifies test configurations so that every package exposes the same test commands, which select suites by test category: `nmr test` runs everything except integration tests, `nmr test:integration` runs only those, and `nmr test:all` runs both. `nmr test:integration` now succeeds in a package that has no integration tests instead of failing. release-kit's drift checks can now be run on their own, apart from unit and integration tests. A fresh clone now has to run `pnpm run bootstrap` before any test run, not just before `nmr` commands.

## 0.11.1 — 2026-07-22

### 📦 Dependencies

- Upgrade dependencies and align the Node support policy (#483)

  All four published packages (`nmr`, `nmr-core`, `release-kit`, and `v11y-check`) now require Node.js 24 or later, up from Node 18.17. Separately, `nmr-compile` now rebuilds when the TypeScript version changes.

## 0.11.0 — 2026-07-13

### 🎉 Features

- 🚨 **Breaking:** Fail a package that declares types but ships none (#467)

  `nmr attw` now fails a package that claims to ship type declarations but ships none. Such a package used to pass, leaving every TypeScript consumer of it silently typed as `any`.

  A package that ships working declarations found only by sitting beside its JavaScript entry point escapes the check, since it declares nothing. Add a `types` entry to bring it under the check.

## 0.10.0 — 2026-07-01

### 🎉 Features

- 🚨 **Breaking:** Rebuild nmr-compile on a unified tsc emit (#455)

  `nmr` now compiles a package's JavaScript and type declarations in one step, rewriting every import form — static, re-export, dynamic `import()`, bare side-effect, and tsconfig `paths` aliases — to runnable `.js` in both outputs. It now requires TypeScript 5.7 or newer as a peer dependency.

## 0.9.0 — 2026-06-30

### 🎉 Features

- 🚨 **Breaking:** Rewrite parseArgs on node:util with typed error and exit API (#428)

  `@williamthorsen/nmr-core` gains a typed error API for CLI parsing: `parseArgsOrExit` (parse, or print a usage error and exit) and `ParseError` replace the per-command boilerplate, so every bundled CLI reports a flag mistake the same way. Breaking: the `translateParseError` export is removed and `parseArgs` now throws `ParseError`.

- 🚨 **Breaking:** Auto-activate integration test variant from config presence (#448)

  A package can now separate its integration tests from its standalone suite simply by including a `vitest.integration.config.ts` (alongside a `vitest.standalone.config.ts`). The `--int-test` flag that previously enabled this is removed — that config-file pairing is now the only way to activate the separation. In such a package, `test` and `test:coverage` run only the standalone suite and skip integration tests, while a new `test:all` runs both suites together. The separation now holds even when tests run across every package at once, so a full-workspace `test` run still keeps integration tests out of the default suite. Packages that previously hand-copied these test scripts no longer need to.

### 🐛 Bug fixes

- Prevent CLI output truncation when piped before exit (#446)

  Fixes an issue where large output from the `nmr` and `v11y` commands could be truncated when captured through a pipe — for example, by a CI job.

### ♻️ Refactoring

- Route all CLI error reporting through a single stderr helper (#437)

  Consolidates error reporting across the CLIs so every command reports errors the same way, and guards against the previous inconsistency returning. The error messages and exit codes users see are unchanged.

## 0.8.0 — 2026-06-27

### 🎉 Features

- Centralize the per-package build as an nmr-compile bin (#419)

  Introduces `nmr-compile`, a single command shipped with `@williamthorsen/nmr` that compiles each workspace package and now backs the default build. Consuming repos can delete their own per-package build script and pick up future build fixes just by upgrading nmr. Repeated builds with unchanged source now reliably skip recompiling instead of occasionally rebuilding for no reason, and import aliases now resolve correctly in symlinked checkouts.

## 0.7.1 — 2026-05-19

### ♻️ Refactoring

- Restructure tests and align core package directory with package name (#405)

  Tests in every package are now typechecked alongside the code they cover, so type breakage in tests fails the build instead of slipping through. The `core` package's workspace directory is renamed to match its package name, so `nmr -F nmr-core ...` and `pnpm --filter nmr-core ...` now resolve where they previously failed.

## 0.7.0 — 2026-05-10

### 🎉 Features

- Rename audit-deps to v11y-check (#383)

  The package previously published as `@williamthorsen/audit-deps` has been renamed to `v11y-check`. The CLI command is now `v11y-check`, and the default config file is `.config/v11y-check.config.json`. Existing users should install `v11y-check` in place of `@williamthorsen/audit-deps`, rename their config file, and update any scripts that invoke `audit-deps`. Behavior is unchanged.

## 0.6.1 — 2026-05-04

### ♻️ Refactoring

- Read package version at runtime via shared helper (#338)

  Fixes an issue where running `audit-deps`, `nmr`, or `release-kit` from the locally built `dist/esm/` after a `git pull` could report a stale version. Each CLI now reads its version directly from its `package.json` at startup, so version reads stay in sync with the installed source without requiring a fresh `pnpm install` or rebuild.

### 📚 Documentation

- Clarify which vulnerabilities `audit-deps sync` adds (#363)

  Clarifies the action hints printed by `audit-deps check` so users understand exactly which vulnerabilities `audit-deps sync` will allowlist. The hints now read "add **the listed** vulnerabilities to the allowlist", tying the action to the report shown immediately above. The previous wording — "add vulnerabilities to the allowlist" — could imply that `sync` is selective or interactive, when in fact it non-interactively allowlists every unallowed vulnerability in the report.

## 0.6.0 — 2026-04-30

### 🎉 Features

- Add status indicator to standing-issue title (#335)

  Adds a status indicator and bot-origin emoji to the standing issue maintained by the dependency-audit workflow. The title now reflects the most severe finding category and is refreshed on every run — `🤖 Dependency audit status: 3 vulnerabilities found 🚨`, `🤖 Dependency audit status: no vulnerabilities ✅`, and so on. Status priority is severity-driven: unallowed vulnerabilities outrank suppressed entries, which outrank stale allowlist entries.

## 0.5.0 — 2026-04-23

### 🎉 Features

- Show below-threshold vulnerabilities and threshold in check output (#244)

  Surfaces below-threshold vulnerabilities in the check command's output instead of silently hiding them. When the severity threshold is above `low`, vulnerabilities that fall below it now appear with an `ℹ️` marker and "ignored" annotation in bare output, full advisory detail in verbose output, and a distinct `belowThreshold` array in JSON output. Scope headers display the active threshold (e.g., `📦 prod (threshold: 🟠 moderate):`) so users can see what filtering is in effect. The "No known vulnerabilities found" message now only appears when there are truly zero vulnerabilities across all categories. Exit code behavior is unchanged — only above-threshold, non-allowlisted vulnerabilities cause failure.

- 🚨 **Breaking:** Replace --only with --tags on release-kit publish and push (#273)

  `release-kit publish` and `release-kit push` now filter by full tag name via `--tags=<tag1,tag2>` instead of workspace directory name via `--only=<dir>`, matching the shape already used by `create-github-release`. Callers pass the tag they care about (e.g., `core-v1.3.0`) directly, with no translation step back to the publishing workspace's directory name. The reusable workflow gains an optional `tags:` input, and the internal `publish.yaml` caller now passes `tags: ${{ github.ref_name }}`, making the publish scope explicit rather than relying on the single-tag fetch default of `actions/checkout@v6`.

- Scaffold audit.yaml workflow from audit-deps init (#277)

  Adds GitHub Actions workflow scaffolding to `audit-deps init`. Running the command now writes both `.config/audit-deps.config.json` and `.github/workflows/audit.yaml` in the target repo, so that consumers no longer have to copy the canonical caller workflow by hand from this repo. The workflow content is shipped as a bundled template that ships to npm, and the repo's own workflow is kept byte-identical to that template via a consistency test — the canonical workflow cannot silently drift from what is published.

### ♻️ Refactoring

- 🚨 **Breaking:** Rename `node-monorepo-core` to `nmr-core` (#304)

  Renames the shared-utilities package from `@williamthorsen/node-monorepo-core` to `@williamthorsen/nmr-core`, aligning it with the repository's `nmr-*` naming convention. The package's functionality and version are unchanged; only the published name differs.

## 0.4.0 — 2026-04-17

### 🎉 Features

- Allow audit-deps to work without a config (#235)

  Adds a no-config mode to `audit-deps` so `npx @williamthorsen/audit-deps` produces a useful vulnerability report in any repo without requiring a config file. Replaces the four confusing severity booleans with a single `severityThreshold` field: `critical`, `high`, `moderate`, or `low`. Adds a JSON Schema to the generated configs.

- Store full ISO 8601 datetime in `addedAt` (#236)

  Replaces the ambiguous `YYYY-MM-DD` date-only string in allowlist `addedAt` fields with a full ISO 8601 UTC datetime (e.g., `2026-04-15T14:30:00.000Z`). This removes timezone ambiguity and adds time-of-day precision for more accurate relative-time display.

- Improve DX of audit-deps bare output (#241)

  Redesigns the `audit-deps` bare output format to show GHSA IDs instead of npm-specific numeric advisory IDs, add severity text labels, and guide developers toward next steps. The new format includes an intro banner reflecting the audit scope, scope-labeled sections with emoji markers, bulleted findings with severity indicators, relative-time annotations on allowed vulnerabilities, and a unified `Actions:` footer with context-aware verbose and sync hints. Extracts shared time-formatting helpers into a dedicated module to support relative timestamps in both bare and verbose formatters.

## 0.3.0 — 2026-04-16

### 🎉 Features

- Decouple audit from CI quality gate and add audit workflow (#210)

  Dependency audit is now decoupled from the CI quality gate so that transient upstream CVEs no longer block the merging of unrelated code changes. Audit now runs in a dedicated workflow with non-blocking PR integration (acknowledgment checkbox) and a daily scheduled run that tracks results in a standing GitHub issue. A readyup kit is available to validate the new setup in consuming repos.

- Replace bare-command help with grouped check (#211)

  The bare `audit-deps` command now runs a grouped vulnerability check instead of showing help text. Each scope (prod first, then dev) shows unallowed vulnerabilities with severity indicators, allowed vulnerabilities with annotations, and stale allowlist entries flagged for cleanup. Exit code is 1 when unallowed vulnerabilities exist.

  The previous raw audit-ci passthrough moves behind `--raw`. The `report` subcommand is removed; its functionality is superseded by the new default output. `--dev`/`--prod`, `--config`, and `--json` compose with both the bare command and `--raw`.

  - Add optional `severity` field to `AuditResult` and extract it from audit-ci advisory JSON.
  - Add `checkCommand` that cross-references audit results with the config allowlist to classify vulnerabilities and detect stale entries. Forward `runReport` stderr to `process.stderr` when non-empty, matching the existing `auditCommand` pattern.
  - Add `formatCheckText` and `formatCheckJson` formatters in `format-check.ts`, with severity-to-emoji mapping (🔴 critical/high, 🟠 moderate, 🟡 low/info).
  - Extract `generateScopeConfig` to deduplicate the `generateAuditCiConfig` try/catch error-wrapping shared by `checkCommand`, `syncCommand`, and `loadAndGenerate`.
  - Route bare invocation to `checkCommand`, `--raw` to `auditCommand`.
  - Remove `reportCommand`, `showReportHelp`, and `report` from `SUBCOMMANDS`.
  - Update help text to document `--raw` and the new default behavior.
  - Cover new and modified behavior with unit tests, including severity parsing, formatter output, `checkCommand` classification and exit codes, stale-entry detection, stderr forwarding, scope ordering, and `--raw` routing.

- Verbose check output for audit-deps (#213)

  Adds a `--verbose` / `-v` flag to the default `audit-deps` check that produces a detailed per-vulnerability report — advisory title, severity, every affected dependency path, link, and description — replacing the need to chase the URL for each finding. Both bare and verbose outputs gain an `Actions:` footer that tells the user exactly which `audit-deps sync` invocation will resolve the current state, and `sync` now stamps an `addedAt` date on allowlist entries so allowed vulnerabilities carry an `allowed X ago (YYYY-MM-DD)` line when displayed in verbose mode.

### 📚 Documentation

- Align README and help text with current CLI API

  Update the Quick start and CLI reference in the `audit-deps` README to match the grouped-check default, the removal of the `report` command, and the new `--raw` flag. Remove "(CI mode)" from the `--raw` help-text description; the flag is not tied to CI environments.

## 0.2.1 — 2026-04-15

### ⚙️ Tooling

- Enable automated publication to npm (#187)

  Prepares the repository for reliable tag-triggered npm publishing by adding missing package metadata, standardizing licensing, and introducing a readyup kit that validates publish readiness across all packages.

## 0.2.0 — 2026-04-10

### 🎉 Features

- Create audit-deps wrapper to manage dependency audits (#183)

  Adds a new `@williamthorsen/audit-deps` package that wraps `audit-ci` with a typed JSON config model, per-scope (dev/prod) severity thresholds, and a sync workflow that automates allowlist management. The package provides a CLI with five commands: default audit (CI pass/fail), `report` (all vulnerabilities), `sync` (diff-based allowlist updates), `generate` (flat config regeneration), and `init` (config scaffolding).

<!-- Generated by release-kit. Do not edit this file. Use .meta/changelog-overrides.json to override entries. -->
