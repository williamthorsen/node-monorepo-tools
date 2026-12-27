/** The commands that run until they are stopped, by their base name; each also runs at the root as `root:<name>`. */
export const WATCH_BASE_COMMANDS: readonly string[] = ['test:watch'];

/** Reports whether a command runs until it is stopped, in its base or its `root:` form. */
export function isWatchCommand(command: string): boolean {
  const baseName = command.startsWith('root:') ? command.slice('root:'.length) : command;

  return WATCH_BASE_COMMANDS.includes(baseName);
}
