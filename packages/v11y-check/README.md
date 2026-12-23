<!-- readme-type: cli -->

# v11y-check

Wraps [audit-ci](https://github.com/IBM/audit-ci) with a richer config model, typed JSON source of truth, and a sync workflow that automates allowlist management.

<!-- section:release-notes --><!-- /section:release-notes -->

## Installation

Requires Node.js 24.16 or later.

```shell
pnpm add -D v11y-check
```

The package is `v11y-check`; the bin is `v11y`. The package also declares `v11y-check` as a bin alias, so `pnpm exec v11y-check` and `npx v11y-check` continue to work.

## Quick start

```shell
# Run a vulnerability check with sensible defaults (no config needed)
npx v11y-check check

# Scaffold a starter config and GitHub Actions workflow
npx v11y-check init

# Sync allowlists with current findings
npx v11y-check sync

# Print audit-ci's own report
npx v11y-check run-audit-ci
```

The tool does not require a config file. When `.config/v11y-check.config.json` is absent, the tool uses built-in defaults: `severityThreshold: 'moderate'` for dev, `severityThreshold: 'low'` for prod, and empty allowlists.

## Configuration

The source-of-truth config lives at `.config/v11y-check.config.json`:

```json
{
  "$schema": "https://github.com/williamthorsen/node-monorepo-tools/raw/v11y-check-v<version>/packages/v11y-check/schemas/config.json",
  "dev": {
    "severityThreshold": "moderate",
    "allowlist": [
      {
        "addedAt": "2026-04-15T09:30:00.000Z",
        "id": "GHSA-1234-5678-abcd",
        "reason": "Accepted risk: no user input reaches this path",
        "url": "https://github.com/advisories/GHSA-1234-5678-abcd"
      }
    ]
  },
  "prod": {
    "severityThreshold": "low",
    "allowlist": []
  }
}
```

### Fields

- **`$schema`** (optional): JSON Schema URL for editor autocomplete and validation. Automatically included by `init` and `sync`. The package also ships the schema, so a project that lists `v11y-check` as a direct dependency can reference the installed version by a path relative to the config file instead: `../node_modules/v11y-check/schemas/config.json`. pnpm links only direct dependencies into a project's `node_modules`, so the path does not resolve when v11y-check runs through `pnpm dlx` or `npx`.
- **`dev`** / **`prod`**: Scope-specific settings:
  - **`severityThreshold`** (optional): Fail on advisories at or above this severity. Valid values: `'low'`, `'moderate'`, `'high'`, `'critical'`. When omitted, audit-ci uses its own defaults.
  - **`allowlist`**: Typed advisory entries with `id`, `url`, and optional `reason` and `addedAt`. An entry accepts its advisory by ID, whatever dependency chain brings the advisory in: `v11y check` shows the chains through which each advisory currently arrives, and `v11y sync` lists them for each advisory that it adds. A `path` written by an older version is ignored, and `v11y sync` removes it. `addedAt` is an ISO 8601 UTC datetime (e.g., `2026-04-15T09:30:00.000Z`) populated automatically by `v11y sync` on new entries; existing entries retain whatever value they had. Older `YYYY-MM-DD` values are still accepted.

### Output style

The `V11Y_CHECK_OUTPUT_STYLE` environment variable sets the style for every command, `init` included: `rich` marks each finding with an emoji, such as ❌ or ✅, and `plain` prints a word in its place, such as `FAIL` or `PASS`, which a reader of a log can search for. `auto`, the default, defers to detection. Any other value is a usage error that exits with code 2.

Detection decides stdout and stderr separately. A stream is plain when `CI` is set to anything other than an empty string or `false`, when the stream is not a terminal, or when `TERM` is `linux`; otherwise it is rich. `--json` output does not contain any emoji in either style.

## CLI reference

```
Usage: v11y [options] [<command>]

Check dependencies for vulnerabilities against an allowlist

Commands:
  check             Grouped vulnerability check with severity indicators (default)
  run-audit-ci      Run audit-ci against the generated config and print its own output
  sync              Synchronize allowlists with current audit findings
  init              Scaffold a starter config file and GitHub Actions workflow
  update-templates  Update the scaffolded workflow to the current template

Options:
  -h, --help        Print this help
  -V, --version     Print the version

Run 'v11y <command> --help' for a command's options.

Environment:
  V11Y_CHECK_OUTPUT_STYLE
      Output style: auto (default), plain, or rich. auto prints plain, without emoji,
      when CI is set or the stream is not a terminal.

Examples:
  v11y                          Check both scopes
  v11y --prod --verbose         Check production dependencies, with per-vulnerability detail
  v11y run-audit-ci --prod      Print audit-ci's own report for production dependencies
  v11y sync --dev               Update the dev allowlist to the current findings
```

Every usage error, such as an unknown command or option, exits with code 2.

### `check`

```
Usage: v11y check [options]

Grouped vulnerability check with severity indicators

Options:
  -c, --config <path>  Path to config file (default: .config/v11y-check.config.json)
      --dev            Target dev dependencies only
      --prod           Target production dependencies only
  -j, --json           Output results as JSON
  -v, --verbose        Show detailed per-vulnerability output
  -h, --help           Print this help
```

### `run-audit-ci`

```
Usage: v11y run-audit-ci [options]

Run audit-ci against the generated config and print its own output

Options:
  -c, --config <path>  Path to config file (default: .config/v11y-check.config.json)
      --dev            Target dev dependencies only
      --prod           Target production dependencies only
  -j, --json           Output results as JSON
  -h, --help           Print this help
```

### `sync`

```
Usage: v11y sync [options]

Synchronize allowlists with current audit findings

Options:
  -c, --config <path>  Path to config file (default: .config/v11y-check.config.json)
      --dev            Target dev dependencies only
      --prod           Target production dependencies only
  -j, --json           Output results as JSON
  -h, --help           Print this help
```

### `init`

```
Usage: v11y init [options]

Scaffold a starter config file and GitHub Actions workflow

Options:
  -n, --dry-run  Preview changes without writing files
  -f, --force    Overwrite an existing workflow (an existing config is never overwritten)
  -h, --help     Print this help
```

### `update-templates`

```
Usage: v11y update-templates [options]

Update .github/workflows/audit.yaml to the template of the installed version, showing what changed. Creates the workflow when it is missing. Never touches the config file.

Options:
  -n, --dry-run  Preview changes without writing files
  -h, --help     Print this help
```

### JSON output shape

`--json` emits one object per requested scope plus a top-level `summary` block:

```jsonc
{
  "prod": { "allowed": [...], "belowThreshold": [...], "stale": [...], "unallowed": [...] },
  "dev":  { "allowed": [...], "belowThreshold": [...], "stale": [...], "unallowed": [...] },
  "summary": { "status": "vulnerabilities-found", "count": 3 }
}
```

`summary.status` is the highest-severity finding category present across the requested scopes. Below-threshold findings never affect it.

| `status`                     | When                                              |
| ---------------------------- | ------------------------------------------------- |
| `vulnerabilities-found`      | At least one unallowed advisory                   |
| `suppressed-vulnerabilities` | No unallowed; at least one allowlisted advisory   |
| `stale-overrides`            | No advisories; at least one stale allowlist entry |
| `none`                       | No findings                                       |

`summary.count` is the total across the requested scopes for the active category. It is `0` when `status` is `none`.

## Scaffolded GitHub Actions workflow

`v11y init` scaffolds `.github/workflows/audit.yaml` alongside the config file. The workflow is a thin caller that delegates to the versioned reusable workflow published at `williamthorsen/node-monorepo-tools/.github/workflows/audit.reusable.yaml@workflow/audit-v1`, so the consuming repository tracks the reusable workflow at a stable version tag.

The scaffolded workflow triggers on pull requests to `main`/`next`, on a daily schedule, and on manual `workflow_dispatch`. Commit the file into the repository so that the caller runs in CI. If the reusable workflow's caller-side requirements change (for example, the tag bumps), run `v11y update-templates` to refresh the file, which shows what changed and leaves the config file untouched.

The reusable workflow installs pnpm with [`pnpm/setup`](https://github.com/pnpm/setup), which installs pnpm 11 or newer only and reads the version from the repository's `devEngines.packageManager` or `packageManager` field. A repository pinned below that cannot run it.

The reusable workflow runs on `ubuntu-latest` unless the repository's `CI_RUNS_ON` variable names another runner; see [Runner selection](https://github.com/williamthorsen/node-monorepo-tools/blob/main/.github/workflows/README.md#runner-selection).

## Readiness checks

v11y-check publishes a [readyup](https://www.npmjs.com/package/readyup) kit that checks a consuming repo against the release that it has installed: that v11y-check is a devDependency at or above the current version, that audit-ci configs are under `.config/audit-ci/`, and that `.github/workflows/audit.yaml` matches the template scaffolded by this package. The kit is included in the package, so it checks against the installed version rather than whatever a repository ref happens to point at.

Add `readyup` as a devDependency, then name v11y-check in its config:

```ts
// .config/readyup.config.ts
import { defineRdyConfig } from 'readyup';

export default defineRdyConfig({
  sources: ['npm:v11y-check'],
});
```

```bash
rdy run --sources               # every kit that each listed package publishes
rdy run --from npm:v11y-check   # v11y-check's kit alone, without the config entry
rdy list --from npm:v11y-check  # what v11y-check publishes
```

`--sources` is the form that keeps working if v11y-check publishes further kits. `--sources` needs `readyup` 0.40 or later and `--from` needs 0.23 or later, and every form needs `v11y-check` as a _direct_ devDependency: A strict pnpm layout links only direct dependencies into the project, which leaves a transitive copy unreachable.

The kit is no longer reachable through `rdy run --from github:williamthorsen/node-monorepo-tools`. Repos still using that form should switch to one of the invocations above.

## Migration from v0.3

v0.4 introduces breaking changes to the config schema:

- **`outDir` removed.** Intermediate audit-ci files are now written to a temp directory and cleaned up automatically. Remove `outDir` from the config.
- **Severity booleans replaced by `severityThreshold`.** Replace `"moderate": true` with `"severityThreshold": "moderate"`, `"high": true` with `"severityThreshold": "high"`, etc. Only one threshold per scope is supported.
- **`generate` subcommand removed.** The `v11y generate` command no longer exists. Flat audit-ci configs are now managed internally.
- **Config is optional.** All commands now work without a config file, using built-in defaults.

To migrate an existing config:

1. Remove the `outDir` field.
2. Replace severity booleans with `severityThreshold` in each scope.
3. Optionally add a `$schema` field set to `https://github.com/williamthorsen/node-monorepo-tools/raw/v11y-check-v<version>/packages/v11y-check/schemas/config.json`, with `<version>` replaced by the installed v11y-check version, or to the `node_modules` path that [Fields](#fields) gives.
4. Delete any generated `audit-ci.*.json` files that were in the config directory.
