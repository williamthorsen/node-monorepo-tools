# Publishing

How `release-kit publish` and `release-kit create-github-release` choose which packages to publish and which tags get a GitHub Release.

## `release-kit publish`

Publishes packages that have release tags on HEAD. The publish workflow's reusable workflow `publish.reusable.yaml` invokes this command in CI.

### Publishability filter

`publish` operates only on workspaces whose `package.json#private` is absent or `false`. A workspace marked `private: true` is "versioned but not published": It is tagged by `release-kit tag`, gets a `CHANGELOG.md` entry, and gets a GitHub Release from `release-kit create-github-release`, but `release-kit publish` skips it. `private: true` alone excludes a workspace from publishing; it doesn't require any extra release config. Every other command ignores this filter. `publish` never publishes a project tag either (see [Project releases](project-releases.md#publishing-and-github-releases)).

An unpublishable tag is always skipped cleanly, never fatal. For `release-kit publish`, whether the skip is announced depends on how the tag was resolved:

- **Without `--tags`** (implicit resolution): Unpublishable tags on HEAD are silently filtered. The pre-publish listing shows only the publishable subset. If the filter empties the set, `release-kit publish` prints `Nothing to publish.` and exits 0.
- **With `--tags`** (explicit naming): Each named tag pointing at an unpublishable workspace is skipped with a warning, and any publishable tags named in the same command are still published.

Example warning when an explicit tag is unpublishable:

```
Skipping basic-v1.0.0 (packages/basic): package.json#private is true.
```

### README check

Before it publishes any package, and in a dry run as well, `publish` measures each publishable package's README as npm will receive it, with release notes injected from the tagged `changelog.json` when injection is on, and refuses when one exceeds npm's cap. It is the same check that `prepare` runs; see [Packages whose README exceeds npm's cap](releasing.md#packages-whose-readme-exceeds-npms-cap).

### Tarball check

Before it publishes any package, and in a dry run as well, `publish` packs every publishable package from a clean checkout of HEAD and refuses when a tarball lacks a file that its manifest names. It is the same check that `prepare` runs; see [Packages whose tarball would lack a manifest file](releasing.md#packages-whose-tarball-would-lack-a-manifest-file).

### Registry wait

npm processes a publish asynchronously, so a version can be missing from the registry for a minute or more after `npm publish` reports success. After it publishes, `publish` therefore queries the registry for each published version every 10 seconds, revalidating npm's local cache, and returns once every version appears. When a version is still missing after 15 minutes, `publish` fails and names each missing version, together with the registry's error when the query itself failed. A dry run does not wait.

### Dry run

`release-kit publish --dry-run` runs the tarball check and passes `--dry-run` to the package manager, so nothing is published; it skips the clean-tree check. On a HEAD without release tags, which is the state of a pull request, a dry run does not fail: It previews every publishable workspace at its manifest version, and prints a line that says so. That preview needs pnpm: The manifest version is usually one that the registry already lists, and npm rejects a dry run of such a version, while pnpm skips it with a warning. A publish that is not a dry run still requires release tags on HEAD.

To check the publish setup on each pull request, call `publish.reusable.yaml` with `dry-run: true` from a workflow triggered by `pull_request`:

```yaml
on:
  pull_request:

permissions:
  id-token: write
  contents: read
  issues: write

jobs:
  publish-dry-run:
    uses: williamthorsen/node-monorepo-tools/.github/workflows/publish.reusable.yaml@workflow/publish-v2
    with:
      dry-run: true
```

The caller grants the same permissions as a publish caller, which [the workflows README](../../../.github/workflows/README.md) lists; a pull request from a fork does not receive `id-token: write`, so the dry run cannot run on one. A failed dry run does not open a `publish-failure` issue.

### Failure report

When the environment variable `RELEASE_KIT_PUBLISH_REPORT` names a path, a failed `publish` writes a JSON diagnosis of the failure to that path before it exits; a successful run writes no file. The publish then runs the package manager with its output captured as well as printed, so that the diagnosis can read the error. Without the variable, `publish` writes no file and the package manager's output goes straight to the terminal.

The report states the cause, a one-line summary, the tag and package in flight when the failure happened, the output line that states the failure, and the ordered remedy steps with their commands. The `PublishFailureReport` type in [`src/publish/diagnosePublishFailure.ts`](../src/publish/diagnosePublishFailure.ts) defines its fields. The causes:

| Cause                     | Meaning                                                                                                                                                                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `oidc-trust`              | npm answered the publish with 404, which is its answer to an OIDC publish that does not match the package's trusted publisher. The remedy points the trusted publisher at the calling repository and workflow with `npm trust github`. |
| `package-not-on-registry` | npm answered with 404 for a package that the registry does not list. npm cannot hold a trusted publisher for such a package, so the remedy publishes the first version from a machine logged in to npm, then runs `npm trust github`.  |
| `registry-wait-timeout`   | A published version did not appear within the [registry wait](#registry-wait). The remedy checks each version with `npm view`.                                                                                                         |
| `unknown`                 | Any other failure, with its error line and without remedy steps.                                                                                                                                                                       |

In GitHub Actions, the report takes the calling repository from `GITHUB_REPOSITORY` and the caller's workflow file from `GITHUB_WORKFLOW_REF`; outside it, the remedy commands keep placeholders for both.

### Failure issue

When a publish through the reusable `publish` workflow fails outside a dry run, the workflow opens an issue labelled `publish-failure` in the caller's repository, creating the label when the repository lacks it. The issue links the failed run and gives the command that recovers from it: Fix the cause, then re-run the run's failed jobs with `gh run rerun {run id} --failed`, which publishes the same tags again. The workflow sets `RELEASE_KIT_PUBLISH_REPORT`, and when the consumer's release-kit writes a [failure report](#failure-report), the issue's title states the cause and its body leads with the error line and the remedy steps. When there is not a report, as when the failure precedes release-kit or the consumer's release-kit predates the report, the issue states only that the publish failed. A later failure for the same tags comments on the open issue rather than opening another, with the diagnosis when there is a report.

The issue closes itself: When a publish of the same tags succeeds, whether through that rerun or through a new run, the workflow comments with the run's link and closes the issue. The workflow identifies the issue by a hidden marker in its body that names the tags, or the commit when the run publishes every release tag on HEAD, and by its title for an issue opened before the marker existed.

## `release-kit create-github-release`

Creates GitHub Releases from `changelog.json` for tags on HEAD, or with `--all-tags` for every release tag without one. Independent of `npm publish`: Every tag whose changelog has all-audience content gets a Release, whether its package was published, is private, or is a project. A tag without such content, or whose `changelog.json` is missing or unreadable, does not get one; in GitHub Actions, the command then prints a warning annotation that names the tag and the reason, so that a run that created nothing is visible on the run's summary.

When `--tags` is omitted, every release tag pointing at HEAD is processed. A Release never creates a tag: The command passes `--verify-tag`, so `gh` fails for a tag that has not been pushed to GitHub. The CLI requires the `gh` CLI on `PATH` and `contents: write` permission. The bundled `create-github-release.reusable.yaml` GitHub Actions workflow runs this command in CI.

`--all-tags` replaces the tags on HEAD with every release tag pushed to GitHub that does not have a Release yet, a draft counting as one, which creates the Releases that earlier runs missed. It reads the repository's tags and Releases from GitHub through `gh`, so a tag that has not been pushed is not considered. `--tags` then narrows the selection among those tags, and a named tag that already has a Release is reported rather than rejected. The backfill creates the Releases oldest commit first and passes `--latest=false` on each one whose tag is not on the newest release commit, comparing every release tag whether or not `--tags` selects it. The Releases on that commit are created last, without the flag, so that the newest version's Release is the one marked latest; when every tag on that commit already has a Release, the current latest stays. Preview the backfill with `release-kit create-github-release --all-tags --dry-run`, which prints each `gh` command. [Backfilling GitHub Releases](releasing.md#backfilling-github-releases) describes running it from the workflow.

`--json` prints one document on stdout, and sends `gh`'s own output and any workflow annotation to stderr:

```json
{ "isDryRun": true, "created": ["core-v1.4.0"], "skipped": [{ "tag": "core-v1.3.0", "reason": "no-audience-content" }], "alreadyReleased": ["core-v1.2.0"] }
```

`created` lists the tags that got a Release, or that would get one under `--dry-run`; `skipped` lists each tag that did not, with a `reason` of `missing-file`, `unreadable-file`, `no-entry`, `no-audience-content`, or `empty-body`; `alreadyReleased` lists the tags that `--all-tags` passed over, and is empty without it. Each array is sorted by tag. The exit code reports whether the run succeeded, not whether any tag lacks a Release.
