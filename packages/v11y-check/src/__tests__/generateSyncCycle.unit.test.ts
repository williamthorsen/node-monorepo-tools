import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { createTempTree } from '@williamthorsen/toolbelt.testing/candidate';
import { makeFixture } from '@williamthorsen/toolbelt.vitest';
import { describe, expect, it as baseIt } from 'vitest';

import { generateAuditCiConfig } from '../clients/audit-ci/generateAuditCiConfig.ts';
import { loadConfig } from '../config.ts';
import { buildUpdatedConfig, computeSyncDiff, serializeConfig } from '../sync.ts';
import type { AuditResult, V11yCheckConfig } from '../types.ts';

const CONFIG_ENTRY = '.config/v11y-check.config.json';

const it = baseIt.extend(
  'tree',
  makeFixture(() => createTempTree({ '.config/': '' }, { prefix: 'v11y-check-integration-' })),
);

describe('generate -> sync cycle', () => {
  it('generates flat configs, then syncs allowlist based on audit results', async ({ tree }) => {
    const initialConfig: V11yCheckConfig = {
      dev: { severityThreshold: 'high', allowlist: [] },
      prod: {
        severityThreshold: 'moderate',
        allowlist: [{ id: 'GHSA-stale', reason: 'will be removed', url: 'https://example.com/stale' }],
      },
    };
    const configFilePath = tree.writeJson(CONFIG_ENTRY, initialConfig);

    const loadedConfigResult = await loadConfig(configFilePath, tree.dir);
    expect(loadedConfigResult.config.prod.allowlist).toHaveLength(1);

    const outputDir = tree.mkdir('tmp');
    const devPath = await generateAuditCiConfig(loadedConfigResult.config.dev, 'dev', outputDir, {
      outputFormat: 'json',
    });
    const prodPath = await generateAuditCiConfig(loadedConfigResult.config.prod, 'prod', outputDir, {
      outputFormat: 'json',
    });

    expect(devPath).toBe(path.join(outputDir, 'audit-ci.dev.json'));
    expect(prodPath).toBe(path.join(outputDir, 'audit-ci.prod.json'));

    const devContent: unknown = JSON.parse(await readFile(devPath, 'utf8'));
    expect(devContent).toHaveProperty('high', true);
    expect(devContent).toHaveProperty('allowlist', []);

    const prodContent: unknown = JSON.parse(await readFile(prodPath, 'utf8'));
    expect(prodContent).toHaveProperty('moderate', true);
    expect(prodContent).toHaveProperty('allowlist', ['GHSA-stale']);

    const prodAuditResults: AuditResult[] = [
      { id: 'GHSA-new1', path: 'new-pkg', paths: ['new-pkg'], url: 'https://example.com/new1' },
    ];

    const fixedDate = new Date('2025-06-15T00:00:00Z');
    const { added, kept, removed } = computeSyncDiff(
      loadedConfigResult.config.prod.allowlist,
      prodAuditResults,
      fixedDate,
    );

    expect(added).toHaveLength(1);
    expect(added[0]?.id).toBe('GHSA-new1');
    expect(removed).toHaveLength(1);
    expect(removed[0]?.id).toBe('GHSA-stale');
    expect(kept).toHaveLength(0);

    const updatedConfig = buildUpdatedConfig(loadedConfigResult.config, 'prod', [...kept, ...added]);
    tree.write(CONFIG_ENTRY, serializeConfig(updatedConfig));

    const reloadedConfigResult = await loadConfig(configFilePath, tree.dir);
    expect(reloadedConfigResult.config.prod.allowlist).toHaveLength(1);
    expect(reloadedConfigResult.config.prod.allowlist[0]?.id).toBe('GHSA-new1');
    expect(reloadedConfigResult.config.prod.allowlist[0]?.reason).toBe('Added by v11y sync at 2025-06-15 00:00:00 UTC');

    const updatedProdPath = await generateAuditCiConfig(reloadedConfigResult.config.prod, 'prod', outputDir, {
      outputFormat: 'json',
    });
    const updatedProdContent: unknown = JSON.parse(await readFile(updatedProdPath, 'utf8'));
    expect(updatedProdContent).toHaveProperty('allowlist', ['GHSA-new1']);
  });

  it('works with a custom config path', async ({ tree }) => {
    const config: V11yCheckConfig = {
      dev: { allowlist: [] },
      prod: { allowlist: [] },
    };
    const customConfigPath = tree.writeJson('custom/my-config.json', config);
    const customConfigDir = tree.resolve('custom');

    const loadedConfigResult = await loadConfig(customConfigPath, tree.dir);
    expect(loadedConfigResult.configFilePath).toBe(customConfigPath);
    expect(loadedConfigResult.configDir).toBe(customConfigDir);

    const devPath = await generateAuditCiConfig(loadedConfigResult.config.dev, 'dev', customConfigDir, {
      outputFormat: 'json',
    });
    expect(devPath).toBe(path.join(customConfigDir, 'audit-ci.dev.json'));

    const content: unknown = JSON.parse(await readFile(devPath, 'utf8'));
    expect(content).toHaveProperty('allowlist', []);
  });

  it('returns defaults when the directory does not contain a config file', async ({ tree }) => {
    const emptyDir = tree.mkdir('empty-project');

    const result = await loadConfig(undefined, emptyDir);
    expect(result.configSource).toBe('defaults');
    expect(result.config.dev.severityThreshold).toBe('moderate');
    expect(result.config.prod.severityThreshold).toBe('low');
  });
});
