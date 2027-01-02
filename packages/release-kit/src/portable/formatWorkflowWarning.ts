/** Formats a GitHub Actions `::warning` workflow command, which the runner turns into an annotation on the run. */
export function formatWorkflowWarning(title: string, message: string): string {
  return `::warning title=${escapeProperty(title)}::${escapeData(message)}`;
}

// region | Helpers
/** Escapes the characters that end or corrupt a workflow command's message. */
function escapeData(value: string): string {
  return value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

/** Escapes a property value, which additionally cannot contain the `:` and `,` that delimit properties. */
function escapeProperty(value: string): string {
  return escapeData(value).replaceAll(':', '%3A').replaceAll(',', '%2C');
}
// endregion | Helpers
