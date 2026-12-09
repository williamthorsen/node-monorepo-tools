import { formatGlyphLine, type OutputStyle, wrapToWidth } from '@williamthorsen/nmr-core';

import type { AllowedVulnerability, CheckResult, ScopeCheckResult, StaleEntry } from '../check-result.ts';
import type { AuditResult, AuditScope, SeverityThreshold } from '../types.ts';
import { formatSeveritySuffix, getSeverityIndicator, resolveDisplayId } from './check.ts';
import { formatActionHints } from './formatActionHints.ts';
import { formatRelativeTime } from './formatRelativeTime.ts';
import { formatMarkedLine, measureRowMarkerColumn, V11Y_GLYPHS, type V11yGlyphName } from './glyphs.ts';

const SCOPE_GLYPH_NAMES: Record<AuditScope, V11yGlyphName> = {
  dev: 'scopeDev',
  prod: 'scopeProd',
};

/** Indentation of a block's header line, ahead of its row marker. */
const MARKER_INDENT = '  ';

/** Target width, in display columns, of a wrapped description line's content. */
const WRAP_COLUMNS = 72;

/** Formats the verbose per-vulnerability check output as text. */
export function formatCheckVerboseText(
  result: CheckResult,
  scopes: AuditScope[],
  style: OutputStyle,
  options: { now?: Date; thresholds?: Partial<Record<AuditScope, SeverityThreshold>> | undefined } = {},
): string {
  const { now = new Date(), thresholds } = options;
  const sections: string[] = Array.from(scopes, (scope) =>
    formatScopeVerbose(scope, result[scope], now, style, thresholds?.[scope]),
  );

  const actionHints = formatActionHints(result, scopes);
  const body = sections.join('\n\n') + '\n';
  if (actionHints.length === 0) return body;
  return body + '\n' + actionHints + '\n';
}

// region | Helpers
/** Builds the indentation that puts an entry's detail lines under the text that follows its row marker. */
function buildDetailIndent(style: OutputStyle): string {
  return ' '.repeat(MARKER_INDENT.length + measureRowMarkerColumn(style) + 1);
}

/**
 * Finds the index at which to insert the `reason:` line, so that the block reads: header, title, reason, paths,
 * link, description.
 */
function findReasonInsertionIndex(hasTitle: boolean): number {
  return hasTitle ? 1 : 0;
}

/** Builds an advisory's detail lines: title, paths, link, and description. */
function formatAdvisoryDetail(
  vulnerability: {
    description?: string | undefined;
    paths: string[];
    title?: string | undefined;
    url: string;
  },
  style: OutputStyle,
): string[] {
  const detailIndent = buildDetailIndent(style);
  const lines: string[] = [];
  if (vulnerability.title !== undefined) {
    lines.push(`${detailIndent}${vulnerability.title}`);
  }
  lines.push(...formatPathsLines(vulnerability.paths, detailIndent), `${detailIndent}link: ${vulnerability.url}`);
  if (vulnerability.description !== undefined) {
    lines.push('', ...formatDescriptionLines(vulnerability.description, detailIndent));
  }
  return lines;
}

/** Formats an allowed vulnerability block with the `passed` marker plus reason/addedAt context. */
function formatAllowedBlock(vulnerability: AllowedVulnerability, now: Date, style: OutputStyle): string {
  const allowedSuffix = vulnerability.addedAt !== undefined ? formatAllowedSuffix(vulnerability.addedAt, now) : '';
  const message = `${resolveDisplayId(vulnerability)}${formatSeveritySuffix(vulnerability.severity, style)}${allowedSuffix}`;
  const headerLine = `${MARKER_INDENT}${formatMarkedLine(style, 'passed', message)}`;
  const hasTitle = vulnerability.title !== undefined;
  const detailLines = formatAdvisoryDetail(vulnerability, style);
  if (vulnerability.reason !== undefined) {
    const reasonLineIndex = findReasonInsertionIndex(hasTitle);
    detailLines.splice(reasonLineIndex, 0, `${buildDetailIndent(style)}reason: ${vulnerability.reason}`);
  }
  return [headerLine, ...detailLines].join('\n');
}

/** Builds the "allowed X ago (datetime)" suffix for entries with `addedAt`. */
function formatAllowedSuffix(addedAt: string, now: Date): string {
  const relativeTime = formatRelativeTime(addedAt, now);
  if (relativeTime.length === 0) return `  allowed (${addedAt})`;
  return `  allowed ${relativeTime} (${addedAt})`;
}

/** Formats a below-threshold vulnerability block with the `skipped` marker and "ignored (below threshold)" annotation. */
function formatBelowThresholdBlock(vulnerability: AuditResult, style: OutputStyle): string {
  const message = `${resolveDisplayId(vulnerability)}${formatSeveritySuffix(vulnerability.severity, style)}  ignored (below threshold)`;
  const headerLine = `${MARKER_INDENT}${formatMarkedLine(style, 'skipped', message)}`;
  const detailLines = formatAdvisoryDetail(vulnerability, style);
  return [headerLine, ...detailLines].join('\n');
}

/** Wraps a description (possibly multi-paragraph) by display columns, indenting every line to the detail indent. */
function formatDescriptionLines(description: string, detailIndent: string): string[] {
  const paragraphs = description.split(/\n\s*\n/);
  const lines: string[] = [];
  let isSeparatorNeeded = false;
  for (const paragraph of paragraphs) {
    if (isSeparatorNeeded) lines.push('');
    // `wrapToWidth` counts the indent inside `width`, and `WRAP_COLUMNS` is the width of the content alone.
    const wrappedText = wrapToWidth(paragraph, {
      indent: detailIndent.length,
      width: WRAP_COLUMNS + detailIndent.length,
    });
    if (wrappedText !== '') lines.push(...wrappedText.split('\n'));
    isSeparatorNeeded = true;
  }
  return lines;
}

/** Builds `path:` or `paths:` lines for a single or multiple paths. */
function formatPathsLines(paths: string[], detailIndent: string): string[] {
  if (paths.length === 0) return [];
  if (paths.length === 1) {
    return [`${detailIndent}path: ${paths[0]}`];
  }
  const lines = [`${detailIndent}paths:`];
  for (const pathValue of paths) {
    lines.push(`${detailIndent}  - ${pathValue}`);
  }
  return lines;
}

/** Formats a single scope's verbose check results. */
function formatScopeVerbose(
  scope: AuditScope,
  result: ScopeCheckResult,
  now: Date,
  style: OutputStyle,
  threshold?: SeverityThreshold,
): string {
  const thresholdSuffix = formatThresholdSuffix(threshold, style);
  const lines: string[] = [
    `-- ${formatGlyphLine(V11Y_GLYPHS, style, SCOPE_GLYPH_NAMES[scope], scope)} --${thresholdSuffix}`,
  ];
  const hasFindings =
    result.unallowed.length > 0 ||
    result.allowed.length > 0 ||
    result.stale.length > 0 ||
    result.belowThreshold.length > 0;

  if (!hasFindings) {
    lines.push('  (none)');
    return lines.join('\n');
  }

  const blocks: string[] = Array.from(result.unallowed, (vulnerability) => formatUnallowedBlock(vulnerability, style));
  for (const vulnerability of result.allowed) {
    blocks.push(formatAllowedBlock(vulnerability, now, style));
  }
  for (const entry of result.stale) {
    blocks.push(formatStaleLine(entry, style));
  }
  for (const vulnerability of result.belowThreshold) {
    blocks.push(formatBelowThresholdBlock(vulnerability, style));
  }

  return lines.concat(blocks.join('\n\n')).join('\n');
}

/** Formats a stale entry as a single line with the `stale` marker. */
function formatStaleLine(entry: StaleEntry, style: OutputStyle): string {
  return `${MARKER_INDENT}${formatMarkedLine(style, 'stale', `${entry.id}  not needed`)}`;
}

/** Formats a threshold annotation for scope headers. Returns empty string for `low` or undefined threshold. */
function formatThresholdSuffix(threshold: SeverityThreshold | undefined, style: OutputStyle): string {
  if (threshold === undefined || threshold === 'low') return '';
  const indicator = getSeverityIndicator(threshold, style);
  const indicatorPart = indicator.length > 0 ? `${indicator} ` : '';
  return ` (threshold: ${indicatorPart}${threshold})`;
}

/** Formats an unallowed vulnerability block with the `failed` marker. */
function formatUnallowedBlock(vulnerability: AuditResult, style: OutputStyle): string {
  const message = `${resolveDisplayId(vulnerability)}${formatSeveritySuffix(vulnerability.severity, style)}`;
  const headerLine = `${MARKER_INDENT}${formatMarkedLine(style, 'failed', message)}`;
  const detailLines = formatAdvisoryDetail(vulnerability, style);
  return [headerLine, ...detailLines].join('\n');
}
// endregion | Helpers
