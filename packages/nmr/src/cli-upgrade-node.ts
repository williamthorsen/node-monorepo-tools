import process from 'node:process';

import { reportFailure } from '@williamthorsen/nmr-core';

import { NMR_UPGRADE_NODE_BIN } from './bins.ts';
import { runUpgradeNode } from './commands/upgrade-node.ts';

try {
  process.exitCode = await runUpgradeNode(process.argv.slice(2), process.cwd());
} catch (error: unknown) {
  reportFailure(NMR_UPGRADE_NODE_BIN, error);
  process.exitCode = 1;
}
