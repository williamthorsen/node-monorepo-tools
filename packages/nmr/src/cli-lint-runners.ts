import process from 'node:process';

import { reportFailure } from '@williamthorsen/nmr-core';

import { NMR_LINT_RUNNERS_BIN } from './bins.ts';
import { runLintRunners } from './commands/lint-runners.ts';
import { findMonorepoRoot } from './workspace.ts';

try {
  process.exitCode = await runLintRunners(process.argv.slice(2), findMonorepoRoot());
} catch (error: unknown) {
  reportFailure(NMR_LINT_RUNNERS_BIN, error);
  process.exitCode = 1;
}
