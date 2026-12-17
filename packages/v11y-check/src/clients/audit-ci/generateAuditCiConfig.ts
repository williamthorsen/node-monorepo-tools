import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { AuditCiConfig } from 'audit-ci';

import type { AuditScope, ScopeConfig } from '../../types.ts';

/** How audit-ci presents a run's result, which it reads only from its config file. */
export interface AuditCiOutputOptions {
  outputFormat: 'json' | 'text';
  reportType?: 'full';
}

/**
 * Transforms a scope config into the flat JSON structure that audit-ci expects.
 *
 * Translates `severityThreshold` to the corresponding audit-ci boolean,
 * adds scope-specific flags (`skip-dev` for prod, `extra-args: ["--dev"]` for dev),
 * flattens the typed allowlist to an array of ID strings, and sets the output options.
 */
export function buildFlatConfig(
  scopeConfig: ScopeConfig,
  scope: AuditScope,
  outputOptions: AuditCiOutputOptions,
): AuditCiConfig {
  const flatConfig: AuditCiConfig = {
    allowlist: scopeConfig.allowlist.map((entry) => entry.id),
    'output-format': outputOptions.outputFormat,
    'show-not-found': true,
  };

  if (outputOptions.reportType !== undefined) {
    flatConfig['report-type'] = outputOptions.reportType;
  }

  if (scopeConfig.severityThreshold !== undefined) {
    flatConfig[scopeConfig.severityThreshold] = true;
  }

  // Restrict audit-ci to the target dependency scope.
  if (scope === 'prod') {
    flatConfig['skip-dev'] = true;
  } else {
    flatConfig['extra-args'] = ['--dev'];
  }

  return flatConfig;
}

/**
 * Generates the audit-ci config file for a scope and writes it to disk.
 *
 * The output path is `{outputDir}/audit-ci.{scope}.json`. The caller must
 * ensure that `outputDir` exists.
 */
export async function generateAuditCiConfig(
  scopeConfig: ScopeConfig,
  scope: AuditScope,
  outputDir: string,
  outputOptions: AuditCiOutputOptions,
): Promise<string> {
  const outputPath = path.join(outputDir, `audit-ci.${scope}.json`);
  const flatConfig = buildFlatConfig(scopeConfig, scope, outputOptions);
  const content = JSON.stringify(flatConfig, null, 2) + '\n';

  await writeFile(outputPath, content, 'utf8');

  return outputPath;
}
