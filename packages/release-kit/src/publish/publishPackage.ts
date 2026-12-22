import {
  type PackageManagerCli,
  PublishCommandError,
  realPackageManagerCli,
} from '../clients/package-manager/package-manager.ts';
import { asUserError } from '../portable/user-error-chaining.ts';
import type { ResolvedTag } from '../tags/resolveReleaseTags.ts';
import { type PackageManager, resolveExecutable } from './detectPackageManager.ts';

export interface PublishOptions {
  isDryRun: boolean;
  /** Captures the package manager's output, which a failure then carries as a `PublishCommandError`. */
  shouldCaptureOutput?: boolean;
  shouldGenerateProvenance: boolean;
}

/** Publishes a single package by running `{pm} publish` from its workspace directory. */
export async function publishPackage(
  resolvedTag: ResolvedTag,
  packageManager: PackageManager,
  options: PublishOptions,
  cli: PackageManagerCli = realPackageManagerCli,
): Promise<void> {
  const { isDryRun, shouldCaptureOutput = false, shouldGenerateProvenance } = options;
  const executable = resolveExecutable(packageManager);
  const args = buildPublishArgs(packageManager, { isDryRun, shouldGenerateProvenance });

  console.info(
    `\n${isDryRun ? '[dry-run] ' : ''}Running: ${executable} ${args.join(' ')} (cwd: ${resolvedTag.workspacePath})`,
  );
  try {
    if (shouldCaptureOutput) {
      await cli.publishCapturing(executable, args, resolvedTag.workspacePath);
    } else {
      cli.publish(executable, args, resolvedTag.workspacePath);
    }
  } catch (error: unknown) {
    if (shouldCaptureOutput && !(error instanceof PublishCommandError)) {
      throw new PublishCommandError(asUserError(error).message, '', { cause: error });
    }
    throw asUserError(error);
  }
}

// region | Helpers

/**
 * Builds the argument list for the publish command.
 *
 * `--no-git-checks` is always emitted for pnpm: release-kit runs its own clean-tree check before
 * publishing, and pnpm's check would fail on the README into which release-kit injects release notes.
 */
function buildPublishArgs(packageManager: PackageManager, options: PublishOptions): string[] {
  const args = packageManager === 'yarn-berry' ? ['npm', 'publish'] : ['publish'];

  if (options.isDryRun) {
    args.push('--dry-run');
  }

  if (packageManager === 'pnpm') {
    args.push('--no-git-checks');
  }

  // Classic yarn does not support --provenance
  if (options.shouldGenerateProvenance && packageManager !== 'yarn') {
    args.push('--provenance');
  }

  return args;
}

// endregion | Helpers
