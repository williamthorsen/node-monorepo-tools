<!-- readme-type: config -->

# Workflows

## Naming convention

- **Caller workflows:** `{name}.yaml`, repo-specific workflows that trigger on events (e.g., `workflow_dispatch`) and delegate to a reusable workflow.
- **Reusable workflows:** `{name}.reusable.yaml`, shared workflows invoked via `workflow_call`. The Versioning section below covers how callers reach them.

## Consumer requirements

`audit`, `create-github-release`, `publish`, and `release` install pnpm with [`pnpm/setup`](https://github.com/pnpm/setup), which installs pnpm 11 or newer only and reads the version from the consumer's `devEngines.packageManager` or `packageManager` field. A repo pinned below that cannot run them. `create-github-release`, `publish`, and `release` install the consumer's dependencies with `pnpm install --frozen-lockfile`, which requires a committed `pnpm-lock.yaml`.

`audit`, `create-github-release`, `publish`, and `release` install the Node.js version named by the `nodejs` entry of the consumer's `.tool-versions`, and a job fails when the entry is missing. `create-github-release` and `publish` take a `node-version` input that installs another version in its place.

A `publish` caller grants `id-token: write`, `contents: read`, and `issues: write`, including a caller that passes `dry-run: true` (see [Dry run](../../packages/release-kit/docs/publishing.md#dry-run)). When a publish that is not a dry run fails, the workflow opens an issue labelled `publish-failure` in the caller's repository, and closes it once a publish of the same tags succeeds (see [Failure issue](../../packages/release-kit/docs/publishing.md#failure-issue)).

`create-github-release`, `publish`, and `release` additionally require `@williamthorsen/release-kit` as a root dependency. They run it from the repository root's `node_modules/.bin`, through `pnpm exec` or, in `release`, through `PATH`, so declaring it in a workspace package alone does not satisfy this.

## Runner selection

`audit`, `create-github-release`, `release`, and `sync-labels` run every job, and `publish` every job but its `publish` job, on the runner named by the calling repo's `CI_RUNS_ON` configuration variable, set on the repository or its organization. A called workflow reads the caller's variables, so a repo opts in without editing its caller workflow. The value is a bare label, a JSON label, a JSON array of labels, or a JSON runner-group object: A value that opens with `[`, `{`, or `"` is read as JSON, and any other value as one label.

```bash
gh variable set CI_RUNS_ON --body 'self-hosted' --repo owner/repo
gh variable set CI_RUNS_ON --body '"self-hosted"' --repo owner/repo
gh variable set CI_RUNS_ON --body '["self-hosted", "linux"]' --repo owner/repo
```

When the variable is unset or empty, the jobs run on `ubuntu-latest`. The `publish` job ignores the variable and always runs on `ubuntu-latest`, because npm generates provenance only on GitHub-hosted runners. nmr's `lint:workflows` fails on any other job that names a GitHub-hosted label without selecting `CI_RUNS_ON`; [Workflow lint](../../packages/nmr/docs/scripts.md#workflow-lint) states the rule and the directive that exempts a job.

A self-hosted runner must provide the tools that the workflows take from the GitHub-hosted image: `git`, `gh`, `jq` (`audit`), and `yq` (`sync-labels`).

Set the variable only in a private repo. `audit` runs on `pull_request`, so a self-hosted runner serving a public repo runs code from any fork's pull request. This repo is public and never sets it.

## Action pinning

An action from outside the `williamthorsen` account is pinned by its full 40-hex commit SHA, followed by a trailing comment that contains the release alone:

```yaml
uses: actions/checkout@0123456789abcdef0123456789abcdef01234567 # v7.0.1
```

A ref into a `williamthorsen/*` repository keeps its tag, because the same owner controls the tag and the code, and a local `./` ref does not take a version. `__tests__/workflow-pins.app.unit.test.ts` fails on any other form.

A major tag can move to a regression or be retargeted to code that its author never wrote, and a commit SHA cannot. The reusable workflows run in consumer repositories at whatever their pointer tags resolve to, and no pull request exercises them, so a moved tag would first surface partway through someone else's release. `publish` holds `id-token: write` and publishes with provenance, which makes a hijacked action in it a hijacked package.

The price is a delay. Dependabot rotates each SHA and its comment together, on the schedule set in `.github/dependabot.yml`, so an upstream patch waits for the next rotation unless it is bumped by hand. A rotation that touches a `*.reusable.yaml` takes effect only once its pointer tag moves, and until then the [pointer drift check](#pointer-drift-check) fails.

## Versioning

Two kinds of tags live in this repo, and they are deliberately shaped differently:

- **Package release tags:** Unprefixed, full semver (e.g., `release-kit-v5.2.0`). Immutable; each tag marks the exact commit of a published package version.
- **Reusable-workflow pointer tags:** Namespaced under `workflow/` with a major-only version (e.g., `workflow/audit-v1`). Mutable; they move to the latest compatible commit so that external consumers can pin with `@workflow/audit-v1`.

External consumers reference reusable workflows by pointer tag:

```yaml
uses: williamthorsen/node-monorepo-tools/.github/workflows/audit.reusable.yaml@workflow/audit-v1
```

This repo's own callers use that same external ref rather than a relative path, so every workflow here is dogfooded through the exact path that a consumer takes. Two consequences follow. A pull request never exercises an edit to a `*.reusable.yaml`, because the caller resolves the pointer tag's commit instead of the branch's. And the edit does not take effect anywhere, this repo included, until the pointer tag moves to it.

### Pointer drift check

`workflow-pointer-drift.yaml` runs `scripts/check-workflow-pointer-drift.ts` daily, and on each push to main that changes a `*.reusable.yaml` or the holds file, so that drift is reported when it starts. The run fails when a `workflow/{name}-v{major}` tag lacks a commit on main that touches its `{name}.reusable.yaml`. Its job summary lists the missing commits and the `git-move-workflow-tags` command or hold that fixes each tag.

A failing run also writes that report into one standing issue, which it creates when none is open and rewrites otherwise. A passing run closes the issue. After moving a tag, run the workflow by dispatch to confirm that the drift is cleared and to close the issue.

A tag kept behind main on purpose, such as while external consumers migrate, takes a hold in `.config/workflow-pointer-holds.json`:

```json
[{ "tag": "workflow/publish-v1", "through": "workflow/publish-v2", "reason": "Callers must grant issues: write, so v2 supersedes v1" }]
```

A hold accepts the commits touching the workflow up to and including `through`, which names a commit or a ref. A hold through the successor pointer tag, as above, freezes the old major: Each edit that the successor moves to is accepted for the old one as well. `workflow/release-v1` is held the same way through `workflow/release-v2`, whose callers grant `actions: write` so that the release workflow can dispatch the tag workflows; the header of `release.reusable.yaml` states what its callers need. A later commit touching the workflow fails the check again, so each new edit is either moved to or held explicitly. A hold that names an unknown tag or a commit that does not resolve also fails the check.

### Publish trigger contract

The Publish caller (`publish.yaml`) starts on a push of a full-semver tag or on a dispatch, and its job runs only at a tag ref:

```yaml
on:
  push:
    tags:
      - '*-v[0-9]*.[0-9]*.[0-9]*'
  workflow_dispatch:

jobs:
  publish:
    if: github.ref_type == 'tag'
```

The push pattern matches package release tags but deliberately excludes any major-only or major.minor pointer tag, present or future. Pointer tags under `workflow/` are additionally excluded because GitHub Actions tag globs do not match `/`.

The release workflow dispatches `publish.yaml` at each tag that it pushes, because its own tag push does not start any workflow. The `if` guard keeps a dispatch from a branch from publishing, but only the push pattern excludes pointer tags: A manual dispatch at a pointer tag passes the guard.

### Rationale for the asymmetry

Package release tags need to be easy to discover and read in tooling (e.g., in release notes, `git describe`, or downstream tag listings), so they stay unprefixed. Pointer tags live under a dedicated `workflow/` namespace because they are a different object with different semantics (mutable, major-only, aimed at external workflow consumers). The slash both documents the distinction and provides a useful glob boundary that keeps pointer tags out of any `*-v...` trigger.

### Deprecated pointer tags

The earlier pointer tags (`audit-workflow-v1`, `release-workflow-v1`, `sync-labels-workflow-v1`) are **frozen and deprecated**. They remain at their original commits so that downstream repos scaffolded before the templates migrated keep working. New updates happen only on the `workflow/{name}-v{major}` tags.

Removal was gated on two conditions. The first is satisfied: `release-kit-v10.3.2` includes `init` and `sync-labels` templates that emit only the `workflow/{name}-v{major}` refs. The second still stands, so removal waits on downstream repos having had a release cycle to adopt that version.
