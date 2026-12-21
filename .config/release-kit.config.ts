import { defineConfig } from '@williamthorsen/release-kit/config';

export default defineConfig({
  devExportConditions: ['nmr-source'],
  formatCommand: 'npx prettier --write',
  releaseNotes: {
    shouldInjectIntoReadme: true,
  },
  repoLabels: {
    extends: ['common'],
    labels: {
      'scope:root': { color: '00ff96' },
      'scope:build-info': { color: '00ff96' },
      'scope:build-info-react': { color: '00ff96', archived: true },
      'scope:change-grammar': { color: '00ff96' },
      'scope:core': { color: '00ff96' },
      'scope:nmr': { color: '00ff96' },
      'scope:preflight': { color: '00ff96' },
      'scope:release-kit': { color: '00ff96' },
      'scope:v11y-check': { color: '00ff96' },
    },
  },
  retiredPackages: [
    { name: '@williamthorsen/build-info-react', tagPrefix: 'build-info-react-v', successor: 'showroom' },
    { name: '@williamthorsen/preflight', tagPrefix: 'preflight-v', successor: 'readyup' },
  ],
  workspaces: [
    { dir: 'nmr-core', legacyIdentities: [{ name: '@williamthorsen/node-monorepo-core', tagPrefix: 'core-v' }] },
    { dir: 'v11y-check', legacyIdentities: [{ name: '@williamthorsen/audit-deps', tagPrefix: 'audit-deps-v' }] },
  ],
});
