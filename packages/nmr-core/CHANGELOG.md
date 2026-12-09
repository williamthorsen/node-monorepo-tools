# Changelog

All notable changes to this project will be documented in this file.

## 0.16.6 — 2026-12-09

### ♻️ Refactoring

- Fixes the violations that the new rules report, mainly by replacing two or more optional positional parameters with an options object, which changes nmr-core's exported `runGit` and `runGitForBytes` to take `{ input, env }`. (#1399)

## 0.16.5 — 2026-12-01

### 📦 Dependencies

- Upgrades `@williamthorsen/toolbelt.terminal` from 0.3.2 to 0.4.0, whose wider plain marker column adds one space after the marker on every plain status line printed by nmr-core, release-kit, and v11y-check. (#1386)

## 0.16.4 — 2026-11-21

### 📦 Dependencies

- Upgrades the `@williamthorsen/toolbelt.*` catalog entries to their latest versions, among them `toolbelt.datetime` 5.0.0, and imports each symbol that those releases promote from its package root rather than `/candidate`, and `startTimer` from `toolbelt.datetime/draft` rather than `/proposed`. (#1374)

## 0.16.3 — 2026-11-17

### ♻️ Refactoring

- Moves the unexported helpers in nmr-core, v11y-check, and the root `__tests__/` suites into a trailing `// region | Helpers` block sorted by name, so that each file's exported code comes before its helpers. (#1359)

## 0.16.2 — 2026-11-12

### Notes

- Forced version bump.

## 0.16.1 — 2026-11-10

### ♻️ Refactoring

- Replaces the duplicate `resolveStyles` modules in `release-kit` and `v11y-check` with `resolveCliStyles` from `@williamthorsen/nmr-core/cli`, which each package's `route.ts` calls with its own output-style environment variable. (#1248)

## 0.16.0 — 2026-11-08

### 🎉 Features

- Prefix handled error lines with the program's bin (#1190)

  Changes the handled error lines that nmr, release-kit, and v11y-check write from `Error: <message>` to `<bin>: <message>`, so that a line in combined output names the program that wrote it. It covers usage errors as well, by upgrading `@williamthorsen/toolbelt.cli` to 0.8.0, whose router writes the same prefix.

### 🐛 Bug fixes

- Apply the git output limit to nmr's buffered git calls (#1188)

  Fixes the issue that several of nmr's git calls ran with Node's default 1 MiB output buffer instead of nmr-core's 64 MiB git output limit, which made them fail with `ENOBUFS` once a repository's file listing grew large enough. Applies the limit to every buffered git call that nmr makes outside test code, including the call made on the host during a delegated run.

### 🏗️ Internal features

- Adds the `@williamthorsen/nmr-core/cli` subpath, which re-exports the parser, help renderer, and router of `@williamthorsen/toolbelt.cli/candidate` 0.7.1 under toolbelt's own names, separate from the nmr-core root entry, whose own `parseArgs`, `ParseError`, and `FlagDefinition` use the same names. (#1184)
- Removes `parseArgs`, `parseArgsOrExit`, `ParseError`, and their types from the root entry of `@williamthorsen/nmr-core`. (#1187)

### ♻️ Refactoring

- Replaces nmr's `isObject`, release-kit's `isRecord`, and the private copies in nmr-core's `workspace.ts` and an nmr test with one `isRecord` guard exported from the root entry of `@williamthorsen/nmr-core`. (#1194)
- Groups `nmr-core`'s modules into role directories and moves `reportWriteResult` and `reportTemplateUpdate` from `terminal.ts` into `files/report-write-outcomes.ts`, so that `terminal.ts` no longer imports the file-writing modules. (#1196)

### 🧪 Tests

- Adds `collectChangedPaths.unit.test.ts`, which covers each record type that `collectChangedPaths` accepts, including paths that contain spaces and both paths of a rename, and each record that it refuses: a submodule record, an unrecognized record type, a truncated record, an empty path, and a rename without an original path. (#1189)
- Deletes the `hashWorkingTree` tests for a modified file, a staged change, an untracked file, a deleted file, a repointed symlink, a mode change, and a path containing spaces, each of which repeated a `REFERENCE_CASES` entry that compares the id with git's own tree id. (#1195)

### ⚙️ Tooling

- Adds `"prepublishOnly": "nmr build"` to `@williamthorsen/nmr-core`, the one publishable package in this repo that the new check reported. (#1192)

## 0.15.1 — 2026-11-06

### 🐛 Bug fixes

- Fixes the issue that `nmr` and `v11y-check` printed a Node system error, such as `EACCES` or `ENOENT`, as an internal error with a stack trace rather than as `Error: <message>`. (#1158)

## 0.15.0 — 2026-11-05

### 🎉 Features

- Adds `reportCrash` to `@williamthorsen/nmr-core`, which writes `<bin>: internal error: <message>` followed by the error's stack frames, so that a CLI can report a crash differently from a handled error written by `reportError`. (#1153)

### 🏗️ Internal features

- Adds `UserError` and `reportFailure` to `@williamthorsen/nmr-core` so that a CLI's last-resort handler prints an anticipated failure as `Error: <message>` and anything else as an internal error, and makes `ParseError` extend `UserError`. (#1157)

## 0.14.0 — 2026-10-27

### 🎉 Features

- Report the time that a build-cache hit saved (#1112)

  Adds the time that a build-cache hit saved to the skip line printed by `nmr-compile`, as in `Skipping build, saved ~2.1s.`, when the skipped emit took at least a second. The change also measures the durations that nmr reports on the monotonic clock, so that an adjustment of the system clock during a run no longer shortens or negates them.

### ♻️ Refactoring

- Renames nmr-core's identifiers to follow the naming conventions, changing the exported option keys `dryRun` and `overwrite` to `isDryRun` and `shouldOverwrite` and the constant `GIT_OUTPUT_LIMIT` to `GIT_OUTPUT_LIMIT_BYTES`, and updates their call sites in nmr, release-kit, and v11y-check. (#1125)

## 0.13.6 — 2026-10-24

### 🧪 Tests

- Captures the output that passing tests leaked into the run, asserting on each error, hint, and `TAG_RESOLVE_FAILED` YAML warning emitted by the code under test, and pipes the stdio of the child processes run by tool tests so that their output does not reach the worker's streams. (#1097)

## 0.13.5 — 2026-10-21

### 🐛 Bug fixes

- Key the check cache on the working tree's git tree id (#1078)

  Keys `nmr`'s check-result cache on the git tree id that `git add --all` would record for the working tree, so that committing a tree that has already passed a check no longer makes the next run repeat it. Invalidates every pass recorded by earlier versions of `nmr`, and the first run after the upgrade repeats each of those checks. Also fixes the issue that the snapshot sent to the host by `nmr --delegate` could omit a file edited in the same second as git's last write of the index.

## 0.13.4 — 2026-10-17

### 📦 Dependencies

- Upgrades `@williamthorsen/eslint-config-typescript` from 18.0.0 to 19.0.0 and rewrites the code in `build-info`, `nmr-core`, `nmr`, and `release-kit` that its new and widened rules report, without changing behavior. (#1047)

## 0.13.3 — 2026-10-12

### 🏗️ Internal features

- Fixes the issue that nmr-core's `findPackageRoot` and `readPackageVersion` stopped at the first `package.json` above the caller, which in a dual-format layout is a marker manifest without a `version`, by re-exporting `findPackageRoot` and `resolveSelfVersion` from `@williamthorsen/toolbelt.packaging/candidate` in place of both walks. (#1016)

## 0.13.2 — 2026-10-08

### 🎉 Features

- Archive retired labels rather than deleting them in sync-labels (#955)

  Lets a repository retire a GitHub label without deleting it: `sync-labels generate` writes an `archived: true` mark from a `repoLabels.labels` entry to `.github/labels.yaml`, and the reusable sync workflow archives the marked label. An archived label stays on the issues and pull requests that have it, but it cannot be added to new ones.

### 🏗️ Internal features

- Adds an optional `stopAtDir` to `CacheDirRef`, which limits the upward search by `resolveCacheDir` for a `node_modules` to that directory, inclusive, and makes resolution throw when it is not the scope directory or one of its ancestors. (#969)

### ♻️ Refactoring

- Replaces the hand-written atomic cache write and directory walks in `nmr-core` and `nmr` with `writeAtomic` and `findDirectoryChainMatch` from `@williamthorsen/toolbelt.filesystem`, which both packages now declare in `dependencies`. (#966)

### 🧪 Tests

- Replaces the hand-rolled `try`/`catch` in nmr-core's `expectParseError` test helper with `captureError`, which fails the test when parsing does not throw. (#964)
- Stops the tests in `cache-store.unit.test.ts` from writing and removing cache entries in an ancestor's `node_modules` outside their temp trees, which also made the fallback test fail, and adds a test that a scope below `stopAtDir` does not hoist past it. (#969)

## 0.13.1 — 2026-10-01

### 🎉 Features

- Add update-templates to bring scaffolded workflows up to date (#952)

  Adds an `update-templates` command to `release-kit` and `v11y-check` that brings the GitHub Actions workflows scaffolded by `init` up to date with the installed version's templates and prints what changed in each file. Unlike `init --force`, the command never reads or writes a config file and keeps a private repo's omission of `provenance: true` from `publish.yaml`. The readyup kits now recommend it for a workflow that differs from its template.

### ♻️ Refactoring

- Replaces every `.sort()` call that suppressed `unicorn/no-array-sort` with `toSorted()` and drops the spread copy wherever the source was already an array. (#925)

### 🧪 Tests

- Stubs `GIT_CEILING_DIRECTORIES` to the fixture's parent in every test that expects git to find no repository, so that a repository above the temp directory can no longer change the test's result. (#923)

### 📚 Documentation

- Revises the comments in `packages/nmr-core/src` against the comment-discipline rules, correcting the `writeFileWithCheck` description, which omitted the `skipped` outcome for an unreadable existing file, and the `WorkspaceResolution` description, which named `unreadable-manifest` as the only cause with no patterns. (#920)
- Revises the README, doc comments, inline comments, and test titles in `packages/nmr-core` to align with the plain-speech doctrine and the writing conventions, including four failure `reason` strings returned by `hashWorkingTree`. (#934)

## 0.13.0 — 2026-09-22

### 🎉 Features

- 🚨 **Breaking:** Hoist the pnpm-workspace resolver into nmr-core as a total API (#864)

  - Adds a `./workspace` subpath export to `@williamthorsen/nmr-core`, whose `resolveWorkspace` returns a pnpm workspace's package directories, or the cause of an empty result, as a value rather than as a thrown error.
  - Reports a `pnpm-workspace.yaml` that the YAML parser rejects under a cause of its own, `unreadable-manifest`, so `nmr -R build` names the syntax error and its remedy in place of failing with the parser's own error.
  - Removes `diagnoseEmptyWorkspace` and `EmptyWorkspaceDiagnosis` from `@williamthorsen/nmr/workspace`, since `resolveWorkspace` reports the same cause in one call.

  Migration: Replace each `diagnoseEmptyWorkspace` call with `resolveWorkspace`, which reports the cause on the empty result it already returns, and rename the `no-manifest` cause to `no-package`. `EmptyWorkspaceCause` also gains `unreadable-manifest`, so an exhaustive switch over it stops compiling until it handles the new member; every other export of `@williamthorsen/nmr/workspace` keeps its signature and its `UserError` throws.

- 🚨 **Breaking:** Adopt the shared workspace resolver in release-kit, honoring exclusions (#865)

  - 🚨 **Breaking:** Narrows `no-pattern` in `@williamthorsen/nmr-core`'s `EmptyWorkspaceCause`, moving an absent or empty `packages` list onto `no-packages-list` and a value that is not a list of strings onto `unreadable-packages`.
  - Stops `release-kit` from tagging, publishing, and label-syncing a package that a `!` entry in `pnpm-workspace.yaml` excludes, which its previous `glob`-based resolution could not remove from the match.
  - Replaces the release of the root package alone with a failure naming the condition that emptied the workspace, when `pnpm-workspace.yaml` does not hold valid YAML or declares a workspace that does not resolve to a package.
  - Replaces the `no-pattern` remedy that `nmr` printed for a `pnpm-workspace.yaml` declaring no `packages` list, and for one declaring a `packages` value that is not a list of strings.
  - Raises `engines.node` to `>=24.16.0` in `@williamthorsen/nmr-core` and `@williamthorsen/release-kit`, because Node 24.0 through 24.15 ignores the `followSymlinks` option that the workspace matcher passes to `globSync` and drops a symlinked package directory from the resolution without reporting it.

  Migration: Add a `no-packages-list` arm and an `unreadable-packages` arm to any `switch` that covers `EmptyWorkspaceCause` exhaustively. `no-pattern` now names only a list that the resolver read in full and whose entries all failed to become a positive pattern, so move the handling of an absent `packages` key, an empty list, and a value that is not a list of strings out of the `no-pattern` arm into the two new ones. Route `no-packages-list` to single-package behavior rather than to a failure path: pnpm resolves such a manifest to the root package alone.

### 🐛 Bug fixes

- Truncate release-kit commit subjects by display column (#840)

  - Fixes the issue that the `release-kit` prepare report cut a commit subject at 69 UTF-16 code units instead of at display columns, so a subject of CJK characters printed about twice the intended 72-column width and a cut inside an emoji left a broken character that a terminal drew as a replacement glyph.
  - Replaces the `...` marker on a truncated subject with `…`, the default of the width-aware truncation that now does the cutting.
  - Exports `truncateToWidth` and `measureWidth` from `@williamthorsen/nmr-core`, which measure and cut text by display width without splitting a grapheme cluster.

## 0.12.0 — 2026-09-18

### 🎉 Features

- Give nmr-core's print helpers plain output in pipes and CI logs (#834)

  - Stops `printError`, `printSkip`, `printSuccess`, and `reportWriteResult` in `@williamthorsen/nmr-core` from printing emoji into a pipe or a CI log: Each helper now detects a plain or rich style from `CI` and the terminal state of its own stream (stderr for `printError`, stdout for the others), and accepts an optional trailing `OutputStyle` that outranks detection.
  - Adds `resolveStreamStyles`, which resolves a `plain` or `rich` output style separately for stdout and stderr, reading a caller-named flag first, then a caller-named environment variable (`auto`, `plain`, or `rich`), then `CI`, the stream's terminal state, and `TERM`, and which returns a setting that it does not recognize in `invalid` instead of throwing.
  - Re-exports `defineGlyphSet`, `STATUS_GLYPHS`, `wrapToWidth`, `measureGlyphColumn`, and `describeInvalidOutputStyle` from the experimental `/candidate` API of `@williamthorsen/toolbelt.terminal`, so that a package that depends on `@williamthorsen/nmr-core` builds glyph sets and wraps text without declaring that dependency itself.
  - Changes the rich marker of `printSkip` from ⚠️ to 🟠, the `warning` glyph in `STATUS_GLYPHS`; rich `printError` and `printSuccess` output is unchanged.

- Give release-kit plain output in pipes and CI logs (#835)

  - Adds the `RELEASE_KIT_OUTPUT_STYLE` environment variable, which accepts `auto`, `plain`, or `rich` and outranks the detection from `CI`, the stream's terminal state, and `TERM`; any other value is a usage error that exits with code 1.
  - Changes the emoji in rich output so that none has a different meaning from the one that it has in `nmr`: warnings from ⚠️ to 🟠, skips from ⏭️ to ⏩, the errors of `show-tag-prefixes` from ⛔ to ❌, and the tag marker from 🏷️ to 🔖.
  - Adds a required `style` parameter to `formatValidateOverridesResult`, which the package root exports.

- Give nmr plain output in pipes and CI logs (#838)

  - Stops `nmr` from printing emoji to a pipe or a CI log: When the output stream is not a terminal or `CI` is set, a verdict reads `PASS`, `FAIL`, `SKIP`, or `NOOP` and a command icon is omitted, so that a log can be searched for a verdict.
  - Adds `--output-style <auto|plain|rich>` to `nmr` and the `NMR_OUTPUT_STYLE` variable, each forcing either style; the flag outranks the variable, a value that names no style exits 1 with a usage error, and neither enters a check-cache key: A rich run and a plain run share a recorded pass.
  - Replaces several rich glyphs, taking the status markers from the set that release-kit and v11y-check print so that one status has one glyph across the three tools: a recalled pass shows ⏩ in place of ⏭️, a skipped empty override shows ⚪ in place of ⛔, a warning and the `--log` refusal show 🟠 in place of ⚠️ and 📭, the `--log` header shows 💾 in place of 📼, and `nmr-ensure-prepublish-hooks` reports ✅ and ❌ in place of ✓ and ✗.

## 0.11.1 — 2026-09-15

### ⚙️ Tooling

- Upgrade eslint-config-typescript to v17 and adopt its ignore lists (#797)

  - Declares `vitest` as `catalog:` in every workspace that imports it, with the pnpm catalog pinning 4.1.11, because v17 no longer exempts `vitest` from `n/no-extraneous-import`.
  - Builds the global ignores in `eslint.config.ts` from the published `commonIgnores` and `toolIgnores`, which also exclude `pnpm-lock.yaml` and each `.readyup/manifest.json`, so the `eslint --fix` in `nmr lint` can no longer rewrite a kit manifest and make the next build's `rdy verify` fail.

## 0.11.0 — 2026-09-08

### 🎉 Features

- Report a package whose tarball would omit its changelog (#768)

  Adds ReadyUp checks to verify that every published package bundles its changelog files: the human-readable `CHANGELOG.md` and the machine-readable `changelog.json`.

## 0.10.4 — 2026-09-01

### ♻️ Refactoring

- Upgrade eslint-config-typescript and mark the discards it now reports (#761)

  Upgrades `@williamthorsen/eslint-config-typescript` to v12 and fixes violations surfaced by the newly added rule warning against a disposable that is discarded or that is bound to a declaration that never releases it.

## 0.10.3 — 2026-08-24

### 🧪 Tests

- Scaffold the nmr-core, root, and v11y-check trees through the write API (#734)

  Converts the `node:fs` scaffolding in five test suites across `nmr-core`, the repo root, and `v11y-check` to the temporary tree's own write API, which refuses a path that escapes the tree. Fixture helpers in `hashWorkingTree.tool.test.ts` and `init.unit.test.ts` take the tree itself in place of a captured directory string.

## 0.10.2 — 2026-08-19

### 🧪 Tests

- Register fixture-repo cleanup against the test that asks for it (#715)

  Routes nmr's `buildRepo` fixture helper through `createTempTree`, registering each fixture directory's removal against the test that requested it. The module-level accumulator and the exported `removeFixtureDirs` have been removed.

- Convert the per-test temporary directories to test-scoped fixtures (#719)

  Converts the suites that create a temporary directory in `nmr`, `nmr-core`, and `release-kit` to take it as a Vitest fixture built on `createTempTree`, or as a `using` declaration where the directory lives and dies inside one test body. Each suite loses the mutable binding and the `beforeEach`/`afterEach` pair that carried the directory's lifetime, and a directory is created only for the tests that name one.

  Separately, `nmr lint:strict` now fails on a stale `eslint-disable` directive.

## 0.10.1 — 2026-08-17

### ♻️ Refactoring

- Adopt silenceConsole across the test suites (#677)

  Adopts `silenceConsole` from `@williamthorsen/toolbelt.vitest` to replace all hand-rolled `vi.spyOn(console, …)` spies and reduce boilerplate across the repo's test suites. The function returns a disposable, allowing the caller to use `using` to enable restoration of the console method at the end of the test scope.

- Adopt `isError` and consolidate errno narrowing on a shared helper (#697)

  Replaces every hand-rolled `instanceof Error` narrowing with `hasErrnoCode`, a new predicate exported from `@williamthorsen/nmr-core`, or with `isError` from `@williamthorsen/toolbelt.errors`. Previously the errno question was answered by inline copies alongside two private helpers of differing shape; both helpers are removed.

  Separately, `eslint.config.ts` now bans `instanceof Error` in every position rather than in a ternary alone.

### 🧪 Tests

- Replace the stdio spies with captureStdio (#678)

  Replaces every `process.stdout` and `process.stderr` spy in the test suites with `captureStdio` from `@williamthorsen/toolbelt.testing` and deletes the obviated local capture helpers. `captureStdio` buffers writes rather than recording calls, so assertions that previously used `toHaveBeenCalledWith` instead check `stderr`/`stdout` strings and their chunk arrays.

  Separately, `unicorn/no-nonstandard-builtin-properties` is off for test files. Its hand-maintained symbol table omits `Symbol.dispose`, which a suite-scoped capture calls to restore the streams, and `schema: []` offers no way to extend the table.

- Adopt throwOnProcessExit and captureError across the test suites (#690)

  Adopts `throwOnProcessExit` from `@williamthorsen/toolbelt.vitest`, replacing every hand-rolled `process.exit` mock in the `release-kit` and `nmr-core` test suites, and `captureError` from `@williamthorsen/toolbelt.testing`, replacing inline try/catch/`instanceof` blocks.

  Separately, `@williamthorsen/toolbelt.vitest` is now listed in the ReadyUp config, so that its kit is run by `rdy run --packages`.

## 0.10.0 — 2026-08-13

### 🎉 Features

- Print a retained run with nmr --log (#669)

  Adds `nmr --log <command>`, which prints what the last recorded pass wrote instead of running the command again. The whole transcript, up to a limit of 256 KiB, is now saved for any passing command that is not writing straight to a terminal; `--log` prints it under a header giving the instant, the duration, and the command chain that succeeded. The log of a composite is the sum of its constituents' excerpts. If a change disqualifies the recording, `--log` instead reports the change.

### ♻️ Refactoring

- Adopt toolbelt.errors for error-message extraction and cause-chaining (#652)

  Improves error reporting by adopting standardized ways of capturing and describing errors across the codebase.

### ⚙️ Tooling

- Upgrade the lint config and clear its violations (#671)

  Upgrades `@williamthorsen/eslint-config-typescript`, along with other config packages, and clears lint violations surfaced by the newly activated rules.

## 0.9.3 — 2026-08-08

### ⚙️ Tooling

- Migrate to the shared tsconfig baseline (#626)

  Adopts `@williamthorsen/tsconfig` as the standard TypeScript configuration for this repo, replacing the previous hand-maintained copy. Reading a property through an index signature now requires bracket notation or a type that declares the property. The `nmr` build now fails on a base TypeScript config it cannot resolve, rather than building without it, and it now resolves a base config named by package name alone.

## 0.9.1 — 2026-08-04

### 🐛 Bug fixes

- Remove the 1 MiB ceiling on captured git output (#596)

  Fixes an issue where `release-kit prepare` began aborting once a repository's release history grew long enough, leaving that repository unable to cut another release. The fix covers, in addition to `prepare`, every other release-kit command that reads from git.

## 0.9.0 — 2026-08-03

### 🎉 Features

- Publish nmr's readyup kit with a test-tier conformance check (#580)

  `@williamthorsen/nmr` is now bundled with ReadyUp kits that check a repo's alignment with `nmr` requirements and recommendations.

  `rdy run --from npm:@williamthorsen/nmr` checks the repo against the kits without prior configuration. Once the package is added to the ReadyUp config, `rdy run --packages` will run the `nmr` kits along with those of any other registered package. Requires `readyup` v0.23 or greater.

## 0.8.0 — 2026-08-03

### 🎉 Features

- Skip checks that already passed on the current working tree (#568)

  `nmr` commands now skip any pure check (types, lint, tests) that has already passed on an unchanged working tree; instead, success is reported immediately. `nmr --no-cache` causes the cache check to be skipped, and `NMR_NO_CACHE=1` does the same for a whole shell. Cached results are cleared by `nmr clean`. Which commands can skip is configurable at the monorepo root, and `NMR_DEBUG=1` reports why a run didn't skip.

### ♻️ Refactoring

- Share nmr-core's cache primitives with nmr-compile (#570)

  A package's writes to the build cache are now hidden from other packages until the write is complete. A failing build now reports its error in the same form as every other `nmr` command. `tsx` is no longer required to build a package.

## 0.7.3 — 2026-07-30

### ⚙️ Tooling

- Adopt Vitest projects in this repo (#530)

  Simplifies test configurations so that every package exposes the same test commands, which select suites by test category: `nmr test` runs everything except integration tests, `nmr test:integration` runs only those, and `nmr test:all` runs both. `nmr test:integration` now succeeds in a package that has no integration tests instead of failing. release-kit's drift checks can now be run on their own, apart from unit and integration tests. A fresh clone now has to run `pnpm run bootstrap` before any test run, not just before `nmr` commands.

## 0.7.1 — 2026-07-22

### 📦 Dependencies

- Upgrade dependencies and align the Node support policy (#483)

  All four published packages (`nmr`, `nmr-core`, `release-kit`, and `v11y-check`) now require Node.js 24 or later, up from Node 18.17. Separately, `nmr-compile` now rebuilds when the TypeScript version changes.

## 0.7.0 — 2026-07-13

### 🎉 Features

- 🚨 **Breaking:** Fail a package that declares types but ships none (#467)

  `nmr attw` now fails a package that claims to ship type declarations but ships none. Such a package used to pass, leaving every TypeScript consumer of it silently typed as `any`.

  A package that ships working declarations found only by sitting beside its JavaScript entry point escapes the check, since it declares nothing. Add a `types` entry to bring it under the check.

## 0.6.0 — 2026-07-01

### 🎉 Features

- 🚨 **Breaking:** Rebuild nmr-compile on a unified tsc emit (#455)

  `nmr` now compiles a package's JavaScript and type declarations in one step, rewriting every import form — static, re-export, dynamic `import()`, bare side-effect, and tsconfig `paths` aliases — to runnable `.js` in both outputs. It now requires TypeScript 5.7 or newer as a peer dependency.

## 0.5.0 — 2026-06-30

### 🎉 Features

- 🚨 **Breaking:** Rewrite parseArgs on node:util with typed error and exit API (#428)

  `@williamthorsen/nmr-core` gains a typed error API for CLI parsing: `parseArgsOrExit` (parse, or print a usage error and exit) and `ParseError` replace the per-command boilerplate, so every bundled CLI reports a flag mistake the same way. Breaking: the `translateParseError` export is removed and `parseArgs` now throws `ParseError`.

- Reject unexpected positional arguments by default (#432)

  Commands built on nmr-core now reject unexpected positional arguments by default. Commands that take positional arguments can opt back in to accept them.

### ♻️ Refactoring

- Route all CLI error reporting through a single stderr helper (#437)

  Consolidates error reporting across the CLIs so every command reports errors the same way, and guards against the previous inconsistency returning. The error messages and exit codes users see are unchanged.

- Normalize CLI error wording to the canonical Error: format (#439)

  Single-line error messages from the `nmr` and `release-kit` commands now print in one uniform shape, so the same class of failure reads the same way no matter which command produced it. Previously the wording varied, which made error output harder to scan and harder for scripts to match against. Richer output, such as multi-line validation reports and the stack trace from an unexpected crash, is unchanged.

## 0.4.0 — 2026-06-27

### 🎉 Features

- Centralize the per-package build as an nmr-compile bin (#419)

  Introduces `nmr-compile`, a single command shipped with `@williamthorsen/nmr` that compiles each workspace package and now backs the default build. Consuming repos can delete their own per-package build script and pick up future build fixes just by upgrading nmr. Repeated builds with unchanged source now reliably skip recompiling instead of occasionally rebuilding for no reason, and import aliases now resolve correctly in symlinked checkouts.

## 0.3.2 — 2026-05-19

### ♻️ Refactoring

- Restructure tests and align core package directory with package name (#405)

  Tests in every package are now typechecked alongside the code they cover, so type breakage in tests fails the build instead of slipping through. The `core` package's workspace directory is renamed to match its package name, so `nmr -F nmr-core ...` and `pnpm --filter nmr-core ...` now resolve where they previously failed.

## 0.3.1 — 2026-05-04

### ♻️ Refactoring

- Read package version at runtime via shared helper (#338)

  Fixes an issue where running `audit-deps`, `nmr`, or `release-kit` from the locally built `dist/esm/` after a `git pull` could report a stale version. Each CLI now reads its version directly from its `package.json` at startup, so version reads stay in sync with the installed source without requiring a fresh `pnpm install` or rebuild.

## 0.3.0 — 2026-04-23

### 🎉 Features

- Scaffold audit.yaml workflow from audit-deps init (#277)

  Adds GitHub Actions workflow scaffolding to `audit-deps init`. Running the command now writes both `.config/audit-deps.config.json` and `.github/workflows/audit.yaml` in the target repo, so that consumers no longer have to copy the canonical caller workflow by hand from this repo. The workflow content is shipped as a bundled template that ships to npm, and the repo's own workflow is kept byte-identical to that template via a consistency test — the canonical workflow cannot silently drift from what is published.

### ♻️ Refactoring

- 🚨 **Breaking:** Rename `node-monorepo-core` to `nmr-core` (#304)

  Renames the shared-utilities package from `@williamthorsen/node-monorepo-core` to `@williamthorsen/nmr-core`, aligning it with the repository's `nmr-*` naming convention. The package's functionality and version are unchanged; only the published name differs.

## 0.2.6 — 2026-04-15

### ⚙️ Tooling

- Enable automated publication to npm (#187)

  Prepares the repository for reliable tag-triggered npm publishing by adding missing package metadata, standardizing licensing, and introducing a readyup kit that validates publish readiness across all packages.

## 0.2.5 — 2026-04-04

### ♻️ Refactoring

- Extract shared CLI argument-parsing utility into core (#151)

  Add a schema-driven `parseArgs` function to `@williamthorsen/node-monorepo-core` that handles boolean flags, string flags (both `--flag=value` and `--flag value`), short aliases, positional collection, the `--` delimiter, and unknown-flag errors. Migrate all CLI argument-parsing sites in preflight (3 sites) and release-kit (5 sites) to use it. A companion `translateParseError` helper normalizes internal error messages for consistent user-facing output.

## 0.2.1 — 2026-03-28

### 🎉 Features

- Add shared writeFileWithCheck utility and overwrite reporting (#66)

  Extracts three duplicated `writeIfAbsent` implementations and two duplicated terminal helper sets into shared utilities in `@williamthorsen/node-monorepo-core`, then migrates all consumers (`release-kit init`, `preflight init`, `sync-labels`) to use them. All init commands now report which files were created, overwritten, skipped, or failed — including when `--force` replaces existing files.

## 0.2.0 — 2026-03-27

### 🎉 Features

- Add --quiet flag to nmr CLI (#4)

  Adds a `-q`/`--quiet` flag to the `nmr` CLI that suppresses command output on success while preserving full output on failure. When quiet mode is active, `runCommand()` uses `stdio: 'pipe'` to capture child process output, discards it on success, and writes captured stdout and stderr to `process.stderr` on failure. All informational messages on success paths (`console.info` calls for override script notifications) are also suppressed.

- Enable strict linting of monorepo root (#50)

  Replaces the `root:lint:strict` echo fallback with a direct `strict-lint --ignore-pattern 'packages/**' .` invocation, now that the `strict-lint` package supports the full `eslint` CLI API.

- Extract nmr CLI from core package (#61)

  Extracts all nmr CLI code from `packages/core` into a new `packages/nmr` package (`@williamthorsen/nmr`). Core is reduced to an empty shared-library shell ready for cross-cutting utilities. All internal references are rewired and the full build/test pipeline passes.

  Scopes: core, nmr

### ♻️ Refactoring

- Replace dist bin targets with thin wrapper scripts (#48)

  The `bin` entries in `packages/core` and `packages/release-kit` pointed directly into `dist/esm/`, causing `pnpm install` to emit "Failed to create bin" warnings in fresh worktrees where `dist/` does not yet exist. Each bin entry now points to a committed wrapper script in `bin/` that dynamically imports the real entry point. The `files` field in both packages includes `bin` so the wrappers are published.

### ⚙️ Tooling

- Adopt nmr to run monorepo and workspace scripts (#38)

  Replaces the legacy workspace script runner and ~25 root `package.json` scripts with `nmr`, the monorepo's own context-aware script runner. Root scripts are reduced to 4 (`prepare`, `postinstall`, `ci`, `bootstrap`), packages use direct build commands for bootstrap, and release-kit declares tier-3 test overrides for its integration test configs.

### 📦 Dependencies

- Remove vitest optional peer dependency (#46)

  Removes the `peerDependencies` and `peerDependenciesMeta` entries for vitest from `packages/core/package.json` and regenerates the lockfile to eliminate the stale `vitest@4.1.0` resolution.

  The peer dependency caused pnpm to resolve a stale `vitest@4.1.0` in the lockfile, conflicting with the root-pinned `vitest@4.1.1` and breaking coverage runs with a mixed-versions error. Consumers of the `./tests` export already provide vitest as a root devDependency, so the declaration was unnecessary.

## 0.1.0 — 2026-03-12

### 🎉 Features

- Implement nmr CLI and core package (#2)

  Adds the `@williamthorsen/node-monorepo-core` package, implementing the `nmr` CLI tool for unified script execution across a PNPM monorepo. Removes all example/template packages that were scaffolding from the original template repository.

<!-- Generated by release-kit. Do not edit this file. Use .meta/changelog-overrides.json to override entries. -->
