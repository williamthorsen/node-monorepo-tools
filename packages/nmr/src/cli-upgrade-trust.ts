import process from 'node:process';

import { reportFailure } from '@williamthorsen/nmr-core';

import { NMR_UPGRADE_TRUST_BIN } from './bins.ts';
import { CHECK_FAILED_EXIT_CODE, runUpgradeTrust } from './commands/upgrade-trust.ts';

try {
  process.exitCode = await runUpgradeTrust(process.argv.slice(2), process.cwd());
} catch (error: unknown) {
  reportFailure(NMR_UPGRADE_TRUST_BIN, error);
  // Exit with the check-failed code rather than 1, which reports a refused version
  process.exitCode = CHECK_FAILED_EXIT_CODE;
}
