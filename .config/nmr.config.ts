import { defineConfig } from '@williamthorsen/nmr/config';

export default defineConfig({
  nodeVersionPin: {
    holds: {
      '26.14.0':
        "A non-Error thrown by a dynamic import is decorated on stderr, which breaks the bin shims' crash report " +
        '(nodejs/node#68116).',
    },
  },
  rootScripts: {
    'check:content': 'codeassembly validate --content packages/nmr/agents',
    'check:strict:post': ['check:content'],
  },
});
