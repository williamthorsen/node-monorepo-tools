import { describe, expect } from 'vitest';

import { TIMED_OUT_EXIT_CODE } from '../../runner.ts';
import { COMMAND, countCacheEntries, it, LOG_ENTRY, writeConfig } from '../../test-utils/check-cache-gate-fixtures.ts';

describe('the check-result cache gate', () => {
  describe('a time limit', () => {
    it('passes the configured limit to the run in milliseconds', async ({ nmr, repo, workspace }) => {
      writeConfig(workspace, workspace.resolve(LOG_ENTRY), { timeLimits: { [COMMAND]: 1.5 } });
      nmr.runSteps.mockResolvedValue({ exitCode: 0 });

      await nmr.run([COMMAND], repo);

      expect(nmr.runSteps.mock.calls[0]?.[2]).toMatchObject({ timeLimitMs: 1500 });
    });

    it('runs without a limit when the config does not set one', async ({ nmr, repo }) => {
      nmr.runSteps.mockResolvedValue({ exitCode: 0 });

      await nmr.run([COMMAND], repo);

      expect(nmr.runSteps.mock.calls[0]?.[2]).not.toHaveProperty('timeLimitMs');
    });

    it('reports a run stopped at its limit as timed out, without recording it', async ({ nmr, repo, workspace }) => {
      writeConfig(workspace, workspace.resolve(LOG_ENTRY), { timeLimits: { [COMMAND]: 600 } });
      nmr.runSteps.mockResolvedValue({ exitCode: TIMED_OUT_EXIT_CODE, isTimedOut: true });

      const { exitCode, stdout } = await nmr.runReadingStdout(['--json', COMMAND], repo);

      expect(exitCode).toBe(TIMED_OUT_EXIT_CODE);
      expect(readOwnVerdict(stdout)).toMatchObject({
        outcome: 'failed',
        exitCode: TIMED_OUT_EXIT_CODE,
        timeLimitMs: 600_000,
      });
      expect(countCacheEntries(workspace)).toBe(0);
    });

    it('reports an ordinary failure of a command with a limit without the limit', async ({ nmr, repo, workspace }) => {
      writeConfig(workspace, workspace.resolve(LOG_ENTRY), { timeLimits: { [COMMAND]: 600 } });
      nmr.runSteps.mockResolvedValue({ exitCode: 3 });

      const { stdout } = await nmr.runReadingStdout(['--json', COMMAND], repo);

      expect(readOwnVerdict(stdout)).not.toHaveProperty('timeLimitMs');
    });
  });
});

// region | Helpers

/** Returns the JSON verdict of the fixture's command from a run's stdout. */
function readOwnVerdict(stdout: string): unknown {
  return stdout
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line): unknown => JSON.parse(line))
    .find(
      (record) => typeof record === 'object' && record !== null && 'command' in record && record.command === COMMAND,
    );
}

// endregion | Helpers
