# Releasing

How to scaffold the release workflows and keep them up to date, what `release-kit prepare` does with its flags, and how the release workflow runs a release.

The [README](../README.md#quick-start) shows the first run.

## `release-kit init`

Initializes release-kit in the current repository. By default, scaffolds only the GitHub Actions workflow files. Use `--with-config` to also scaffold configuration files.

Scaffolded files:

- `.github/workflows/create-github-release.yaml`: Workflow that creates a GitHub Release for each release tag, independent of npm publish
- `.github/workflows/publish.yaml`: Workflow that delegates to a reusable publish workflow
- `.github/workflows/release.yaml`: Workflow that delegates to a reusable release workflow
- `.config/release-kit.config.ts`: Starter config with commented-out customization examples (with `--with-config`)

When every workspace, or the single package, sets `private: true`, `init` skips `publish.yaml`, `--force` included, and reports the skip, because `publish` skips private packages. It still scaffolds `create-github-release.yaml`, because a private package's tag gets a GitHub Release (see [Publishing](publishing.md#release-kit-create-github-release)). Its next steps then leave out the provenance and trusted-publisher steps.

## `release-kit update-templates`

Updates the scaffolded workflows to the templates of the installed release-kit version, and prints what changed in each file. Run it after upgrading release-kit; `--dry-run` previews the changes without writing them.

The workflows are managed files: release-kit renders them, and a change made by hand is overwritten on the next update. The config files are the repository's own, and the command never reads or writes them.

- It creates a missing workflow that `init` would create. In a repo whose packages are all private, `init` does not create `publish.yaml`, so the command does not create it when it is missing and reports the skip; it still refreshes a `publish.yaml` that exists.
- It refreshes `.github/workflows/sync-labels.yaml` only when the file exists, because `sync-labels init` scaffolds it on request.
- It keeps `publish.yaml`'s provenance setting: When the file does not set `provenance: true`, as in a private repository, the updated file does not either.

## `release-kit prepare`

Runs release preparation with automatic workspace discovery.

`--only` names the release targets from which the release starts, by target name: a workspace's directory name (e.g., `arrays`, `release-kit`) unless a [`releases`](configuration.md#releases) entry renames it, or a `releases` composite's name. A named composite releases from its own window, whether or not the run includes its members; a run narrowed by `--only` skips every composite that it doesn't name. The run also releases every workspace that depends on one of them, directly or transitively: A dependent whose commits call for a bump releases at its own bump, and one whose commits don't releases at a propagated patch bump, so that it publishes against the new version; its changelog entry lists its own items, if any, with the dependencies. Workspaces outside that set are left out of the run.

`prepare` reads each target's history once and builds the changelog items of its unreleased commits. The bump is the highest level that those items call for, under [`versionPatterns`](configuration.md#versionpatterns), so the bump and the changelog describe the same release: A `feat` entry in a [change-record block](changelogs.md#change-record-blocks) bumps minor under a `docs:` title, and a breaking item bumps major.

- A commit that doesn't yield an item doesn't bump anything: one without a ticket-ID prefix, one of a type excluded from the changelog (such as `fmt`), and one whose change-record entries are all undeclared or excluded.
- A `BREAKING CHANGE:` footer doesn't raise a major bump. Only a subject's `!` and an entry's `breaking: true` mark an item breaking; on a type whose policy forbids `!`, the footer is reported as a [policy violation](work-types.md#policy-enforcement).
- An item of a type that [`versionPatterns.none`](configuration.md#versionpatterns) lists, such as `tests` or `ci` by default, doesn't bump anything unless it is breaking.
- A target whose items don't call for a bump is skipped, and so is one whose commits don't yield an item. The prepare report lists the commits that could not be parsed and the change-record diagnostics, skipped targets included.

Besides each released target's version files and changelogs, `prepare` rewrites the [version references](configuration.md#version-references) that the target declares, such as a workflow that pins the package's version, and `release-kit commit` includes them in the release commit.

`--bump` and `--force` are orthogonal in every mode, single-package included: `--bump` is purely a level chooser; `--force` is purely a release trigger. Examples:

```sh
# Release every target at its natural bump level (no flags).
release-kit prepare

# Force a release even when the commits don't yield any changelog item;
# defaults to patch per target, with each target keeping its natural bump
# if it has one.
release-kit prepare --force

# Force a release at a uniform level across every releasing target.
release-kit prepare --force --bump=minor

# --bump=X alone is a level chooser, NOT a trigger. If a target's commits
# don't yield any changelog item, it skips with a "Pass --force..." reason.
# Otherwise the override applies.
release-kit prepare --bump=minor
```

### Packages that npm doesn't have yet

Before it writes any file, and in a dry run as well, `prepare` asks npm about each publishable package that the release includes, querying the registry that the package's `publishConfig.registry` names when it sets one. OIDC trusted publishing can't publish a package's first version, so `prepare` refuses to release a package that npm doesn't list, and names each one with its fix: Run `npm publish --access public` from the package's directory once, then register the package as a trusted publisher. The `npm-auto-publish` [readiness kit](readiness-checks.md) prints the `npm trust` command. `prepare` also refuses when it can't look a package up, such as when the registry is unreachable, and reports npm's error for that package.

### Packages whose README exceeds npm's cap

The npm registry truncates a package's README at 65,536 code points, without warning. Before it writes any file, and in a dry run as well, `prepare` measures the README of each publishable package that the release includes as npm will receive it. With [`releaseNotes.shouldInjectIntoReadme`](changelogs.md#release-notes-injection) on, that README includes the release's notes, rendered from the `changelog.json` that the release writes; otherwise it is the file as it stands. A README of exactly 65,536 code points passes. `prepare` refuses the release when a README is longer, and names each package with its README's length and the excess. The usual fix is to shorten the README, or the release's all-audience notes. [`publish`](publishing.md#readme-check) runs the same check before it publishes any package.

### Packages whose tarball would lack a manifest file

Before it writes any file, and in a dry run as well, `prepare` packs each publishable package that the release includes as the publish workflow would: It clones HEAD into a temporary directory, runs the package manager's frozen install there, runs the package's `prepublishOnly` script when it declares one, and packs the package. Build output in the working tree therefore does not count, and the check adds the time of one install and one build to every release. `prepare` refuses the release when a tarball lacks a file named by the package's `main`, `types`, `bin`, or `exports`, and names each package with each missing path and the manifest field that names it. The usual fix is to build the files in the package's `prepublishOnly` script, as `"prepublishOnly": "nmr build"` does. A failed install or build in the clean checkout also refuses the release, with the failing step's output.

A target under the `source` export condition is exempt, and so is a target under a condition listed in [`devExportConditions`](configuration.md#releasekitconfig-reference), which declares the conditions that resolve only inside the repo. [`publish`](publishing.md#tarball-check) runs the same check before it publishes any package.

### Previewing release notes with `--with-release-notes`

`--with-release-notes` writes two versioned files per workspace after each workspace's `changelog.json` is produced:

- `<workspacePath>/docs/README.v<version>.md`: The workspace `README.md` with release notes injected at the `<!-- section:release-notes -->` marker.
- `<workspacePath>/docs/RELEASE_NOTES.v<version>.md`: The standalone release notes for this version.

The publish-time inject-and-revert lifecycle is unchanged; previews are additive, deterministic, and safe to regenerate. When `changelogJson.enabled` is `false`, prepare reports a warning and skips preview generation. In dry-run mode, prepare logs the planned writes and doesn't create any files.

Because preview filenames are versioned, committing them will accumulate files over time. The recommended `.gitignore` entry for monorepos is:

```gitignore
packages/*/docs/*.v*.md
```

For single-package repos:

```gitignore
docs/*.v*.md
```

### Setting an explicit version with `--set-version`

The `--set-version` flag is a first-class escape hatch for the cases in which the derived bump produces the wrong version, most notably when promoting a pre-1.0 package to 1.0.0. Pre-1.0 packages collapse a `feat!` breaking change to a minor bump (matching semantic-release's `initialMajor: false` and release-please's `bump-minor-pre-major`), so a deliberate promotion to 1.0.0 must be requested explicitly.

In a single-package repo, the value is the version: `--set-version 1.0.0`. In a monorepo, it names the workspace or [directory target](configuration.md#directory-targets) with each version, as comma-separated `<name>@N.N.N` entries: `--set-version arrays@1.0.0,strings@2.0.0`. Each named target releases at its version whether or not it has commits, and starts the release like a target named by `--only`.

The flag validates that:

- Each version is canonical `N.N.N` semver (pre-release suffixes are rejected).
- In a monorepo, each entry names a known workspace, and none names it twice.
- Each version is strictly greater than the workspace's current version (numeric comparison on each component).

The rest of the pipeline (changelog generation, tag creation, commit summary, propagation to dependents) runs unchanged, so each dependent receives a propagated patch bump that records the explicit version. Without `--only`, the run is a full run with the explicit versions applied. `--bump` and `--force` combine with `--set-version` and govern every other workspace.

Promoting a pre-1.0 package to 1.0.0 in a monorepo, which also releases its dependents:

```sh
release-kit prepare --set-version arrays@1.0.0 --only arrays
```

An empty changelog section is expected for a bare promotion, because the changelog is generated from commits since the last tag. To include a narrative entry, merge a descriptive release commit (e.g., a `feat!` describing the stable API) before running `prepare`.

### Adopting release-kit in a repo with untagged releases

`prepare` finds a target's previous release by its tag. When a target's current version was released and recorded in its `CHANGELOG.md` or `changelog.json` but never tagged, the unreleased window would extend back to the start of history: The new version would absorb every earlier commit, and its bump would be derived from all of them. `prepare` stops before writing anything instead, under `--force` and `--set-version` too, and names each target, its version, and the tag to create:

```text
The current version is recorded in the changelog, but its tag is not the previous tag reachable from HEAD:
  - workspace 'api': 1.2.0 (create tag api-v1.2.0)
Tag the commit that released each version, then run prepare again.
```

Tag each named version at the commit that released it, then run `prepare` again. In a monorepo, `prepare` checks the project only after every workspace passes, so a second run can name the project's tag. The check skips a first release, whose version isn't recorded in any changelog, and a workspace that releases only through propagation.

Each new tag closes a release window. When that window's commits yield items, `prepare` renders the tagged version from them, in place of its hand-written section; it keeps every other hand-written version as [Existing `CHANGELOG.md` sections](changelogs.md#existing-changelogmd-sections) describes.

## GitHub Actions workflow

The `init` command scaffolds a release workflow at `.github/workflows/release.yaml` that delegates to a reusable release workflow. The scaffolded workflow accepts these inputs:

| Input   | Type    | Description                                                                                                                                     |
| ------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `only`  | string  | Release targets to release, with their dependents (comma-separated, leave empty for all)                                                        |
| `bump`  | choice  | Bump type: `auto` (default, detects it from commits), `patch`, `minor`, or `major`                                                              |
| `force` | boolean | Release even when the window doesn't have any commits or any bump-worthy commits (defaults to patch; combine with `bump` for a different level) |

The reusable workflow installs the repo's dependencies and runs the repo's own release-kit, so every `release-kit` call in it, a custom `prepare-command` included, runs the installed version, and the release config can import `@williamthorsen/release-kit/config`. The repo therefore declares `@williamthorsen/release-kit` as a root devDependency, pins pnpm 11 or newer, and commits its lockfile; [Consumer requirements](https://github.com/williamthorsen/node-monorepo-tools/blob/main/.github/workflows/README.md#consumer-requirements) states the full set.

For repos that need a self-contained workflow instead of the reusable one, the scaffolded file can be expanded. The key steps are: checkout with full history (`fetch-depth: 0`), install dependencies, run `release-kit prepare` with optional `--only`, `--bump`, and `--force` flags, check for changes, read tags from `tmp/.release-tags`, then commit, tag, and push, and dispatch the tag workflows at each tag.

### Starting the tag workflows

A tag that the release workflow pushes with `GITHUB_TOKEN` does not start any workflow, because GitHub does not start a run for an event that `GITHUB_TOKEN` causes, other than a dispatch. After pushing, the reusable workflow therefore dispatches `publish.yaml` and `create-github-release.yaml` at each new tag, and skips either one that the repo does not contain. This needs three things from the repo, all of which the workflows that `init` scaffolds provide:

- `release.yaml` grants `actions: write` and references `workflow/release-v2`.
- `publish.yaml` and `create-github-release.yaml` declare a `workflow_dispatch` trigger beside their tag-push trigger.
- `publish.yaml`'s job runs only when the ref is a tag (`if: github.ref_type == 'tag'`), so that a dispatch from a branch does not publish. `create-github-release.yaml` passes the tag only when the ref is a tag, so that a dispatch from a branch [backfills the missing Releases](#backfilling-github-releases) instead.

A repo whose workflows came from an older release-kit gets all three from `release-kit update-templates`. Until it runs, its `release.yaml` stays on `workflow/release-v1`, which does not dispatch the tag workflows; when a repo moves to v2 without the triggers, the release run fails after pushing and names the workflow that GitHub refused to dispatch.

The reusable `release`, `create-github-release`, and `sync-labels` workflows run on `ubuntu-latest` unless the repository's `CI_RUNS_ON` variable names another runner; `publish` always runs on `ubuntu-latest`. See [Runner selection](https://github.com/williamthorsen/node-monorepo-tools/blob/main/.github/workflows/README.md#runner-selection).

### Triggering a release

```sh
# All workspaces
gh workflow run release.yaml

# Specific workspace(s), with their dependents
gh workflow run release.yaml -f only=arrays
gh workflow run release.yaml -f only=arrays,strings -f bump=minor
```

Or use the GitHub UI: Actions > Release > Run workflow.

### Backfilling GitHub Releases

A repo that released without GitHub Releases, or whose Release runs failed, can create the missing Releases from the notes that its `changelog.json` keeps for every past release. Dispatch the Create GitHub release workflow from a branch, which runs `release-kit create-github-release --all-tags` at that branch in CI and needs no local token:

```sh
gh workflow run create-github-release.yaml --ref main
```

Or run the same command locally, previewing it first with `--dry-run`. [Publishing](publishing.md#release-kit-create-github-release) describes which tags get a Release and which Release it marks latest.
