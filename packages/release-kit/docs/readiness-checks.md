# Readiness checks

What release-kit's two readyup kits check, how to run each, and what `npm-auto-publish` needs from the npm session.

release-kit publishes two [readyup](https://www.npmjs.com/package/readyup) kits that check a consuming repo against the release that it has installed: The `default` kit covers release-kit's own setup (workflows matching the current templates, config free of removed fields, sync-labels wiring, and a GitHub Release for every release tag whose changelog has all-audience content), and `npm-auto-publish` covers a repo's OIDC-based npm publishing setup. Both are included in the package, so they check against the installed version rather than whatever a repository ref happens to point at, and a check added in a release becomes available to a repo when it upgrades.

The [README](../README.md#readiness-checks) shows how to name release-kit in the readyup config.

```bash
rdy run --sources                                                # every kit each listed package publishes
rdy run --from npm:@williamthorsen/release-kit                   # the default kit alone
rdy run --from npm:@williamthorsen/release-kit npm-auto-publish  # the npm-auto-publish kit
rdy list --from npm:@williamthorsen/release-kit                  # what release-kit publishes
```

`rdy list --from npm:@williamthorsen/release-kit --checks` lists every check of each kit.

The `default` kit's Releases check runs `release-kit create-github-release --all-tags --dry-run --json` from the installed package, which reads the repo's tags and Releases from GitHub through `gh`, and skips when the repo lacks a `create-github-release.yaml` workflow. A session in which `gh` cannot reach GitHub, whether it is signed out or offline, fails the `GitHub Releases can be compared with release tags` row with the reason, and the comparison row beneath it does not run. [Publishing](publishing.md#release-kit-create-github-release) describes `--all-tags`, which creates the missing Releases.

`--sources` is the form that keeps working when release-kit publishes further kits.

Because `npm-auto-publish` queries the npm registry for each package's trusted publisher, it needs a one-time password from the account's authenticator app: npm's trust endpoints ask for one on every request, and npm prompts for it only at a terminal. The kit runs npm through pipes, so npm cannot prompt. Supply a current one through npm's [`otp` config](https://docs.npmjs.com/cli/using-npm/config#otp), as in `npm_config_otp=<code> rdy run --from npm:@williamthorsen/release-kit npm-auto-publish`. The kit is therefore meant to be invoked deliberately rather than included in an unattended run. A session that cannot answer those queries, whether it is missing a login, missing the one-time password, or facing an unreachable registry, is reported once by the `npm session can answer trust queries` gate. The rows that would repeat the failed query are then skipped: the trusted-publisher rows in every case, and `published to npm` when the registry itself is unreachable. Each package's `package.json` checks report throughout, since they don't read a registry.
