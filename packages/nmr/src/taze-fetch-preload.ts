import process from 'node:process';

import { installPackumentCache } from './taze-packument-cache.ts';

// Loaded into taze's process with `--import`; `process.argv[1]` is taze's CLI, so the rest are taze's arguments.
const cache = installPackumentCache(globalThis, process.env, process.argv.slice(2));
if (cache !== undefined) process.once('exit', cache.flushSync);
