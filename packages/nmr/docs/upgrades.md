# Dependency upgrades

What `nmr upgrade` covers from each scope, how to declare the upgrade policy and its ceilings, how it checks the Node version pin, how it caches registry packuments, `upgrade:node`, which runs that check on its own, `upgrade:trust`, which checks the tree against pnpm's trust policy, and the subcommands and binary that the upgrade chains run.

`nmr upgrade` reports the dependency upgrades available to the repo. What it covers depends on where it runs:

| Invocation                   | Covers                                      | Catalogs |
| ---------------------------- | ------------------------------------------- | -------- |
| `nmr upgrade` (from root)    | the root `package.json` and every workspace | yes      |
| `nmr upgrade` (in a package) | that package                                | no       |
| `nmr -F <package> upgrade`   | that package, from anywhere                 | no       |
| `nmr root:upgrade`           | the root `package.json`                     | yes      |

A [pnpm catalog](https://pnpm.io/catalogs) is declared in `pnpm-workspace.yaml`, and the upgrade tool reads that file only when it is in the working directory, irrespective of `--recursive`, which is why `root:upgrade` covers every catalog too. A package-scoped invocation therefore cannot see a dependency declared by the catalog, and a package whose dependencies are all catalogued would otherwise report itself up to date. It runs [`report-catalog`](#report-catalog) first instead, which names each catalogued dependency and the root from which a covering pass runs.

Both root-scoped invocations precede their report with any active override, which pnpm declares in `pnpm-workspace.yaml`. An override pins a transitive dependency, so an upgrade masked by one never appears in the report.

The upgrade skips an override key with a `:peer` suffix, because its value is the peer range that the override widens, not a version to raise. Passing `--peer` opts those keys in, along with each package's `peerDependencies`. Every other override key is checked for upgrades, including one with a `>` parent path or a `:prod` or `:optional` suffix.

A `pnpm.overrides` block left in the root `package.json` fails the command instead. Because pnpm does not read any setting from that field as of pnpm 11, the block pins nothing, while the upgrade tool keeps its own list of dependency fields and goes on rewriting the versions in it under `--write`: a block that looks maintained and governs nothing. Failing ahead of the tool keeps that write from happening, on `root:upgrade` as much as on `upgrade`. nmr supports pnpm 11 and later.

A registry that does not answer fails the command as well. Before checking any dependency, the command sends one request to the host from which the upgrade tool reads package versions, and a network error, a timeout, or a server error fails it without checking any dependency, naming the host. When the default registry of the repo's npm config, as `pnpm config get registry` reports it, is `https://registry.npmjs.org/`, that host is the tool's [fast-npm-meta](https://github.com/antfu/fast-npm-meta) endpoint: the one that `--fast-npm-meta-api-endpoint` or the taze config's `fastNpmMetaApiEndpoint` names, else `https://npm.antfu.dev/`, which `DO_NOT_TRACK` also selects. For any other registry, it is the registry. The upgrade tool itself exits 0 when a lookup fails, so a package that it cannot look up, or a scoped registry that does not answer, appears only in the tool's own `ERROR` output and does not fail the command ([taze#347](https://github.com/made-in-common/taze/issues/347)).

After the upgrade tool runs, the command checks the tree against pnpm's trust policy, as [`upgrade:trust`](#upgradetrust) does, when the workspace sets `trustPolicy: no-downgrade`. A run that writes no manifest applies the tool's proposals to a temporary copy of the workspace and checks that, so the report names every version that an install of the upgraded tree would refuse, including one that a proposed upgrade pins as a transitive dependency. The check costs one resolution of the copy and one packument for each refused package. A run with `--write`, `--install`, `--update`, or `--interactive` checks the manifests as written, and `--write` also records the lesser versions in `trustPolicyExclude`. The report goes to stderr, and `--silent` suppresses it unless the check could not run. Refused versions do not change the exit status, as proposals do not; a check that could not run fails the command once every other check has run.

The upgrade tool ([taze](https://github.com/antfu-collective/taze)) is installed with nmr, so a consuming repo does not declare any dependency on it. Everything after the command name is passed through, including the range mode:

```bash
nmr upgrade         # minor and patch upgrades, regardless of the range that each dependency declares
nmr upgrade major   # major upgrades, for dependencies without a per-package ceiling
nmr upgrade --write # apply the proposals to package.json
```

## Configuring upgrades

Declare version ceilings in a `taze.config.ts` at the monorepo root:

```ts
import { defineConfig } from '@williamthorsen/nmr/taze';

export default defineConfig({
  packageMode: {
    // Hold @types/node at the Node major that the `engines` floor requires.
    '@types/node': 'minor',
  },
});
```

`defineConfig` supplies nmr's shared upgrade policy, so a repo's config contains only what is specific to that repo. The policy is the pair of settings that report a dependency pinned to an exact version: Locked dependencies are included, and the range searched is `minor`. Any setting that a repo's config declares wins over nmr's default. Passing `undefined` clears a default rather than falling back to it. Clearing `mode` hands the range back to the upgrade tool's own default, which follows the range that each dependency declares.

The policy does not set `maturityPeriod`, so the quarantine on brand-new releases is pnpm's: The upgrade tool applies the `minimumReleaseAge` of `pnpm-workspace.yaml`, or pnpm 11's default when the file does not set one (under pnpm 10 or earlier, a workspace that does not set it is not quarantined), and the packages that its `minimumReleaseAgeExclude` lists skip the quarantine. A `maturityPeriod` in a repo's config replaces pnpm's period.

Everything the [taze configuration](https://github.com/antfu-collective/taze#config-file) accepts is accepted here, with five exceptions that the upgrade tool does not read from any config file at all: `concurrency`, `githubActions`, `ignoreOtherWorkspaces`, `nodeVersion`, and `requestTimeout`. The tool's CLI writes a default for each of them over whatever the config declares ([taze#317](https://github.com/antfu-collective/taze/issues/317)), so the command line is the only place they can be set. nmr's ReadyUp kit warns when a repo's config declares one, and [request timeout](#request-timeout) below shows how to set it instead.

> **Note:** Only this file activates nmr's upgrade policy. A repo without one does not get the settings that report a dependency pinned to an exact version, and `nmr upgrade` reports nothing in a repo using pnpm's `savePrefix: ''`. nmr's ReadyUp kit warns when the file is missing.

Two consequences of the `minor` range mode declared by the policy:

- A `packageMode` entry is honored only by the pass whose mode matches it, or by a `default` pass; every other pass drops that dependency rather than narrowing it. Under the policy's `minor` mode, a `patch` ceiling hides its dependency until a developer runs `nmr upgrade patch`, and a `minor` ceiling hides it from `nmr upgrade major`.
- A `~` range is searched as `^`, so minor upgrades are proposed for it and `--write` applies them under the original `~`. To hold one dependency to patches, give it a `packageMode` entry of `patch` and read it from `nmr upgrade patch`; to hold the whole repo there, declare `mode: 'patch'`.

### Per-package maturity periods

`packageMaturityPeriod` gives the packages that match a pattern a quarantine of their own, in days. Every other dependency keeps `maturityPeriod` or, while that is unset, pnpm's `minimumReleaseAge`. taze applies one maturity period to a whole run, so `nmr upgrade` runs it once for each entry and once more for every other dependency, each run headed on stderr by the patterns and the period that it covers. The command exits with the first non-zero exit code among the runs.

```ts
import { defineConfig } from '@williamthorsen/nmr/taze';

export default defineConfig({
  // Propose first-party releases after one day, and third-party ones after pnpm's `minimumReleaseAge`.
  packageMaturityPeriod: {
    '@williamthorsen/*': 1,
    readyup: 1,
  },
});
```

A key is a package name in which `*` matches any run of characters; a regex key, a key containing a comma, or a version selector such as `typescript@7` fails the command before taze runs. When several keys match a package, the first one decides its period. A period of `0` removes the quarantine for those packages.

A package listed in `maturityPeriodExclude`, or in the `minimumReleaseAgeExclude` of `pnpm-workspace.yaml`, which taze inherits into it, skips the quarantine in every run. Remove it from that list before giving it a period here.

`--maturity-period <days>` on the command line applies one period to every dependency for that call, in a single run:

```bash
nmr upgrade --maturity-period 0
```

Every other argument reaches every run, and `--include` and `--exclude` narrow each run as they narrow a single one. Because each run reports separately, `--json` prints one document per run, `--interactive` opens one selection per run, and `--install` installs after each run.

## Node version pin

Before taze runs, `nmr upgrade` checks the `nodejs` entry of `.tool-versions` in the directory from which taze reads its config: the monorepo root for `upgrade` and `root:upgrade` run there, and a package's own directory for a package-scoped run, which checks nothing unless the package has its own `.tool-versions`. At the root, a repo that keeps other copies of the pin declares them all as its [pin files](#pin-files). It compares the pin with [Node's release index](https://nodejs.org/dist/index.json) and reports the newest release in the pin's major line:

```text
nodejs 24.22.1 → 24.22.3 is available. Run with --write to update .tool-versions.
```

`--write` rewrites that version and leaves the rest of the file unchanged. A newer major line is never proposed, whatever range mode the invocation passes: Changing majors is left to an edit of `.tool-versions`.

- A release is proposed once it is at least 24 hours old. The index dates a release by UTC day alone, so a release dated D is proposed from the start of D+2, UTC.
- A release is proposed only once [node-build](https://github.com/nodenv/node-build/tree/main/share/node-build) defines it on its `main` branch, which asdf-nodejs installs from. node-build adds definitions by hand, some time after the index lists a release. When a newer release lacks a definition, the check proposes the newest release that has one and reports the newer one as held back:

  ```text
  nodejs 24.22.3 is held back: node-build does not define it yet.
  ```

- A release that the repo holds is never proposed or written. The check proposes the newest release in the line that is not held, and reports each held release that is newer than the proposal, with its reason:

  ```text
  nodejs 26.14.0 is held back: A non-Error thrown by a dynamic import is decorated on stderr (nodejs/node#68116).
  ```

  Declare a hold in the root `.config/nmr.config.ts`, mapping each held `X.Y.Z` release to the reason for holding it:

  ```ts
  import { defineConfig } from '@williamthorsen/nmr/config';

  export default defineConfig({
    nodeVersionPin: {
      holds: {
        '26.14.0': 'A non-Error thrown by a dynamic import is decorated on stderr (nodejs/node#68116).',
      },
    },
  });
  ```

  The check reads the holds of the monorepo that contains the directory in which it runs, so a package-scoped run applies the root's holds. A hold at or below the pin, or outside its major line, affects nothing and is not reported; remove it once the pin has moved past it.

- Only a plain `X.Y.Z` pin is checked, and only the first version on the `nodejs` line. Any other pin, such as `lts`, is skipped with a note.
- A repo without `.tool-versions`, or without a `nodejs` entry in it, is skipped silently, unless it declares the file as a pin file.
- `--no-node-version`, which turns off taze's own checks of `.node-version` and `.nvmrc`, turns off this check too. To skip one release and keep the check, hold the release instead.
- An unreachable or invalid index, or node-build definitions that cannot be read, produce a warning and fail the upgrade once every dependency check has run. A file that cannot be read or written, or a root config that fails to load, produces a warning and does not fail the upgrade. The check writes nothing when it cannot read the definitions.
- `--silent` suppresses the report but not the warnings. The report goes to stderr, so `--json` output is unaffected.

### Pin files

A repo that keeps several copies of the pin, such as per-machine `.tool-versions` files that must track the repo's pin, declares every copy in the root `.config/nmr.config.ts`, as paths or globs relative to the monorepo root. A run at the root then checks each declared file, and `--write` rewrites each one that has an update:

```ts
export default defineConfig({
  nodeVersionPin: {
    files: ['.tool-versions', 'machines/*/.tool-versions'],
  },
});
```

The list replaces the default, so it names the root `.tool-versions` when that file is to be checked too. A glob matches only files that contain a `nodejs` entry, and its `**` does not descend into `node_modules` or a dot-directory; name a dot-directory explicitly, as in `.machines/*/.tool-versions`, to reach one. A declared literal path that is missing or lacks a `nodejs` entry produces a warning. A package-scoped run ignores the list and checks the package's own `.tool-versions`.

[`upgrade:node`](#upgradenode) runs the same check without the dependency upgrade, with an exit status and JSON output for a scheduled job.

## Request timeout

Every `upgrade` script calls the upgrade tool with a 30-second request timeout, in place of the tool's own 5 seconds.

Five seconds is too tight for a registry that proxies npm. The tool fetches a full packument whenever the resolved registry is not `registry.npmjs.org`, and a large one runs to tens of megabytes; the budget covers the whole retry chain rather than a single attempt, so one slow response ends the run with `Timeout requesting "<package>"`. The [packument cache](#packument-cache) spares a repeat run every packument that has not changed, so the full download, and with it the risk of a timeout, remains for a first run and for a packument that has changed.

Pass a different value for one run:

```bash
nmr upgrade --request-timeout 90000
```

To change it for every run, override the `upgrade` script in `.config/nmr.config.ts`, keeping the rest of the default. This is nmr's own config, not the `taze.config.ts` above; taze ignores a `rootScripts` key, and nothing reports it:

```ts
import { defineConfig } from '@williamthorsen/nmr/config';

export default defineConfig({
  rootScripts: {
    upgrade: 'nmr-report-overrides && nmr-taze --recursive --request-timeout 90000',
  },
});
```

The override is one command string rather than a list of steps, because a composite element names an nmr command and both halves here are binaries.

## Packument cache

Against any registry other than `registry.npmjs.org`, `nmr-taze` keeps each packument that the registry sends with an `ETag`, and on the next lookup asks the registry whether it has changed. An unchanged packument comes back as `304 Not Modified`, without its body, and the stored copy is used. The upgrade tool's own cache keeps version data without the `ETag`, so without this one it downloads every full packument again once its own entries expire after 30 minutes.

The cache does not affect a lookup on `registry.npmjs.org`, on the fast-npm-meta endpoint, or on JSR, nor any request other than a packument lookup. A cache that cannot be read or written is skipped, and the lookup goes to the registry as before.

The entries are in `$XDG_CACHE_HOME/nmr/packuments`, or `~/.cache/nmr/packuments` when `XDG_CACHE_HOME` is unset or not an absolute path; when neither resolves, nothing is cached. Deleting the directory clears the cache. `--force` bypasses it for one run, as it does the upgrade tool's own cache, and stores the fresh packuments:

```bash
nmr upgrade --force
```

`NODE_DEBUG=nmr-packument-cache` reports each lookup's outcome on stderr: `revalidated` for a `304`, `stored` for a new or changed packument, `uncached` for a response without an `ETag`, and `cache error` for a cache that could not be read or written.

```bash
NODE_DEBUG=nmr-packument-cache nmr upgrade
```

## Additional subcommands

These commands are available as `nmr` subcommands and as standalone `nmr-`-prefixed binaries (for use in lifecycle hooks).

### `report-catalog`

Report the dependencies that the current package takes from a [pnpm catalog](https://pnpm.io/catalogs), which a package-scoped `upgrade` cannot read (see [dependency upgrades](#dependency-upgrades) for why). Each line names the dependency, its `catalog:` specifier, and the monorepo root from which a covering pass runs. The workspace `upgrade` script runs it automatically, so a repo does not need to wire it up. The subcommand belongs to the workspace registry and runs from a package directory. The `nmr-report-catalog` bin reports nothing when run from the monorepo root, because a root-scoped pass reads the catalog itself. It takes no arguments: `--help` prints its usage, and any other argument is a usage error, which exits 2 without reporting.

```bash
nmr report-catalog
```

### `report-overrides`

Report any active pnpm override, declared in the root `pnpm-workspace.yaml`, reminding developers of overrides that may need cleanup. The root `upgrade` script runs it automatically, so a repo does not need to wire it up. Invoking it directly is useful for a one-off report.

A `pnpm.overrides` block in the root `package.json` fails the command, which names every entry that the block contains and where to move it; see [dependency upgrades](#dependency-upgrades) for why the block is inert. `pnpx codemod run pnpm-v10-to-v11` performs the move.

```bash
nmr report-overrides
```

### `upgrade:node`

Check the `nodejs` pin of each [pin file](#pin-files) that the root config declares, or else of `.tool-versions` in the working directory, by the rules of the [Node version pin](#node-version-pin) check, and rewrite it under `--write`. Unlike that check, it reports a current pin too, and it fails rather than skipping silently when the file or its `nodejs` entry is missing, so that a job pointed at the wrong path does not pass. The subcommand belongs to the root registry.

- `--file <path>` checks that file, relative to the working directory, in place of the declared pin files or `./.tool-versions`. Repeat it to check several files. The release index is fetched once for all of the files that a run checks.
- `--write` rewrites each pin that has an update.
- `--json` prints one document on stdout and nothing on stderr. Each entry of `files` contains the file's `path` as given and its `status`: `current`, `update-available`, `updated`, `skipped` (a pin other than `X.Y.Z`), or `failed`. It also contains the `pin` once the file has a `nodejs` entry, the proposed `target` of an update, `heldBack` when a newer release was held back, and, for a skip or a failure, a `reason` code and, for a failure, its `detail`. A key that does not apply to the status is left out. `heldBack` lists each held-back release, newest first, as `{ version, reason }`: a release that the root config holds, with the reason that the config gives, and the newest release that node-build does not define yet, with the reason `node-build does not define it yet.`

| Exit status | Meaning                                                                                                                                                                                        |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0           | Every pin is current, was updated under `--write`, or was skipped                                                                                                                              |
| 1           | An update is available                                                                                                                                                                         |
| 2           | Usage error                                                                                                                                                                                    |
| 3           | A check could not run or complete: a missing or unreadable file, a missing `nodejs` entry, an unreachable index or node-build definitions, a failed write, or a root config that fails to load |

With several files, the highest status wins.

```bash
nmr upgrade:node --write
```

### `upgrade:trust`

List every version in the resolved tree that pnpm's [`trustPolicy: no-downgrade`](https://pnpm.io/settings/dependency-resolution#trustpolicy) would refuse, in one run, with the evidence that decides whether to accept it. A fresh install stops at the first such version, so finding them all through installs takes one run each. The subcommand belongs to the root registry and checks the whole workspace from any directory in it.

The command copies the workspace's resolution inputs (the root `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.npmrc`, the pnpmfile, the patch files, and every workspace package's `package.json`) into a temporary directory, resolves them there with the trust policy off, and has pnpm verify the resulting lockfile with the policy on. pnpm therefore decides which versions it refuses, by its own rules and with the repo's `trustPolicyExclude` and `trustPolicyIgnoreAfter`. The repo itself is not written, except by `--write`.

For each refused version, the command reads the package's full packument from its registry and reports:

- the strongest trust evidence of the releases published before it, and its own, as pnpm ranks them: a staged publish, a trusted publisher with provenance, provenance alone, or none. pnpm counts a trusted publisher only together with provenance, so a release from a trusted publisher without provenance has none.
- whether a trusted publisher published it, and whether its repository URL, its maintainers, or the `oidcConfigId` of its trusted publisher changed. The `oidcConfigId` is opaque, so a change is reported without a claim about the identity behind it.
- its install scripts (`preinstall`, `install`, `postinstall`).

It classifies the version as **lesser** when a trusted publisher published it, its repository and maintainers match the release before it, and it has no install script, and as **risky** otherwise. A version whose packument cannot be read, such as one on a registry that requires a token, is risky.

- `--write` adds each lesser version to `trustPolicyExclude` in `pnpm-workspace.yaml` as an exact `name@version` entry under a comment that states the evidence and the date, and leaves the file's other entries and comments as written. It never adds a risky version. An exact version is recorded rather than the package, because a package-wide entry would also admit a later release without a trusted publisher, which is the signal of a takeover.
- `--json` prints the result on stdout and nothing on stderr: its `status` (`checked`, `off` when the policy is not `no-downgrade`, or `failed` with a `detail`), each violation with its assessment and `isRecorded`, and `stale`.

An entry that no longer matches the tree is left for pnpm to remove: With [`trustPolicyExcludePrune: true`](https://pnpm.io/settings/dependency-resolution#trustpolicyexcludeprune), `pnpm install` drops the exact-version entries that the lockfile no longer resolves and keeps the comments of the rest. While that setting is off, the command lists each such entry.

The command needs pnpm 12.15.0 or later, whose lockfile verification checks the trust policy.

| Exit status | Meaning                                                                                                           |
| ----------- | ----------------------------------------------------------------------------------------------------------------- |
| 0           | Nothing would be refused, every refused version was recorded under `--write`, or the policy is not `no-downgrade` |
| 1           | A refused version remains unrecorded                                                                              |
| 2           | Usage error                                                                                                       |
| 3           | The check could not run or complete, such as when pnpm cannot resolve the copy or the file cannot be written      |

```bash
nmr upgrade:trust --write
```

A script that parses the document runs the bin itself, because `nmr` adds its own [verdict line](reporting.md#what-nmr-reports) to stdout and withholds a command's output in a quiet run:

```bash
pnpm exec nmr-upgrade-node --json
```

## `nmr-taze`

Run the [taze](https://github.com/antfu-collective/taze) dependency-upgrade tool, forwarding every argument to it and adding a 30-second request timeout, unless the invocation already includes one. Each run loads the [packument cache](#packument-cache) into taze's process. When the taze config declares [per-package maturity periods](#per-package-maturity-periods), it runs taze once per period, adding to each run the filters and the period that confine it. Before the first run, it checks the [Node version pin](#node-version-pin) and whether the [registry host answers](#dependency-upgrades). After the last run, it checks the tree against the [trust policy](#dependency-upgrades). Every `upgrade` chain ends with it, `root:upgrade` included; see [dependency upgrades](#dependency-upgrades) for the workflow, and [request timeout](#request-timeout) for why the timeout is set here.

Under pnpm's isolated `node_modules`, a transitive package's binary is absent from the consuming repo's `node_modules/.bin`, so a repo that depends on nmr cannot run `taze` directly. `nmr-taze` can, because nmr is a direct dependency, and it resolves the tool from the tree that nmr controls.

Its exit status is 1 when the host from which taze reads package versions does not answer, in which case taze does not run. Otherwise it is that of the first taze run that fails, or 128 plus the signal number when a signal ends that run, and else 1 when the pin check could not look up a release or the trust check could not run.

```bash
nmr-taze --recursive
```
