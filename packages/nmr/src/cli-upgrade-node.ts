import process from 'node:process';

import { reportFailure } from '@williamthorsen/nmr-core';

import { NMR_UPGRADE_NODE_BIN } from './bins.ts';
import { CHECK_FAILED_EXIT_CODE, runUpgradeNode } from './commands/upgrade-node.ts';

try {
  process.exitCode = await runUpgradeNode(process.argv.slice(2), process.cwd());
} catch (error: unknown) {
  reportFailure(NMR_UPGRADE_NODE_BIN, error);
  // Exit with the check-failed code rather than 1, which reports an available update
  process.exitCode = CHECK_FAILED_EXIT_CODE;
}
