// The config shape, kept apart from both the loader and the `./config` entry so that neither has to import the
// other to reach it. The entry must not retain any module specifier at all, which a dependency on `config.ts` would
// break.
import type { ScriptValue } from './default-scripts.ts';
import type { CommandVerbosity } from './verbosity.ts';

export type { ScriptValue, StepSpec } from './default-scripts.ts';
export type { CommandVerbosity } from './verbosity.ts';

/** Build settings honored by `nmr-compile`. */
export interface BuildConfig {
  /**
   * Patterns added to the build's default ignore set. Extends rather than replaces, so that declaring one pattern
   * cannot silently drop the defaults and start publishing a package's own tests.
   * The programmatic `buildPackage` option of the same name behaves identically; its bare `ignorePatterns` replaces.
   */
  extraIgnorePatterns?: string[];
}

/** Check-result cache settings honored at the monorepo root. */
export interface CheckCacheConfig {
  /** Set to `false` to turn the gate off entirely, so every command runs. */
  enabled?: boolean;
  /**
   * Command names removed from the cacheable set, applied after `extraCommands`. This is how a repo retires a
   * name whose chain turned out to do more than report an exit status. Every name has to resolve to a command.
   */
  excludeCommands?: string[];
  /**
   * Command names added to the cacheable set. Extends rather than replaces, so that declaring one command
   * cannot silently drop the defaults. A name listed here promises exit-status-only semantics through its whole
   * chain, hooks included, and has to resolve to a command: Both lists are read by name alone, so a misspelt
   * entry would otherwise be inert.
   */
  extraCommands?: string[];
}

/** Fan-out settings honored at the monorepo root. */
export interface FanOutConfig {
  /**
   * Command names added to the set whose `-R` and `-F` fan-outs run packages in topological order, which holds
   * `build` by default; every other fan-out starts each package without waiting for its workspace dependencies.
   * Extends rather than replaces, so that declaring one command cannot drop `build`. List a command whose run in a
   * package reads what the same command produces in that package's workspace dependencies. Every name has to
   * resolve to a command, because a misspelt entry would otherwise be inert.
   */
  extraSortedCommands?: string[];
}

/** Self-hosted runner settings honored at the monorepo root, read by nmr's readyup kit. */
export interface SelfHostedRunnerConfig {
  /**
   * Why the repo keeps its CI off the self-hosted runners although it qualifies, such as a circular dependency on
   * the runners themselves. Declaring it stops the kit from recommending `CI_RUNS_ON`. A missing tool is not a
   * reason: A workflow step installs it.
   */
  exempt: string;
}

/** Settings of the Node version pin check, honored at the monorepo root. */
export interface NodeVersionPinConfig {
  /**
   * The `.tool-versions` files that the check covers, each a path or a glob relative to the monorepo root. Replaces
   * the default, the root `.tool-versions`, for a check run at the root and for `upgrade:node` without `--file`. A
   * glob matches only files that contain a `nodejs` entry, and its `**` skips `node_modules` and dot-directories; a
   * literal path must exist and contain one.
   */
  files?: string[];
  /**
   * Releases that the check never proposes, each an `X.Y.Z` version mapped to the reason for holding it. The check
   * proposes the newest release in the pin's line that is not held, and reports each held release with its reason.
   */
  holds?: Record<string, string>;
}

/** Output settings honored at the monorepo root. */
export interface OutputConfig {
  /**
   * The verbosity that a run takes when neither `-q` nor the environment named one. Both of those outrank it.
   * Because it outranks agent-harness detection, `full` here is also how a repo declines to be detected.
   */
  commandVerbosity?: CommandVerbosity;
  /**
   * Environment-variable names added to the set whose presence marks an agent harness. Extends rather than
   * replaces, so that declaring one name cannot silently drop the built-in list, and a repo handles a harness's
   * rename without waiting for an nmr release.
   */
  extraAgentEnvVars?: string[];
}

export interface NmrConfig {
  build?: BuildConfig;
  checkCache?: CheckCacheConfig;
  /**
   * Set to `false` to keep every check on the machine that has the tree, whatever `NMR_DELEGATE` or the user
   * config says. A delegation flag still sends a run elsewhere.
   */
  delegate?: false;
  fanOut?: FanOutConfig;
  nodeVersionPin?: NodeVersionPinConfig;
  output?: OutputConfig;
  workspaceScripts?: Record<string, ScriptValue>;
  rootScripts?: Record<string, ScriptValue>;
  selfHostedRunner?: SelfHostedRunnerConfig;
  /**
   * The longest that a command may run, in seconds (at least 1), keyed by the name that `nmr <command>` takes. The
   * limit bounds the command's whole chain, its hooks included; when it passes, nmr stops the chain's process tree
   * and reports the command as timed out. A command with a limit reads stdin from the null device. A command
   * without an entry runs unbounded, and a watch command cannot take one.
   */
  timeLimits?: Record<string, number>;
}
