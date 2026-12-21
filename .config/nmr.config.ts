import { defineConfig } from '@williamthorsen/nmr/config';

const ESM_DECORATION_REASON =
  "A non-Error thrown by a dynamic import is decorated on stderr, which breaks the bin shims' crash report " +
  '(nodejs/node#68116).';

export default defineConfig({
  nodeVersionPin: {
    holds: {
      '26.14.0': ESM_DECORATION_REASON,
      '26.15.0': ESM_DECORATION_REASON,
      '26.15.1': ESM_DECORATION_REASON,
    },
  },
  rootScripts: {
    'check:content': 'codeassembly validate --content packages/nmr/agents',
    'check:strict:post': ['check:content'],
  },
});
