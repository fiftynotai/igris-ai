/**
 * Stub harness CLIs for the auth fall-through tests (TD-471).
 *
 * `armStubClis()` gives a case its own HOME, IGRIS_BRAIN_DIR and scratch root, and
 * a PATH that holds only the stubs and the system folders, so no real CLI can run.
 * A stub answers `--version` and `--help`, and replays one outcome for a prompt. It
 * records the argv of each prompt call.
 *
 * @module engine/components/cognition/__tests__/fixtures/td471-stub-clis
 */

import { expect, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { HARNESS_BIN, resetHarnessCliProbeCache } from '../../backend/env.js';
import type { ExtractorHarness } from '../../types.js';
import type { CliOutcome } from './br109-cli-failures.js';

/** Every flag that the four builders pass, a model pin included. */
const HELP = [
  '  -p, --print',
  '  --output-format <fmt>',
  '  --strict-mcp-config',
  '  --allowedTools <tools...>',
  '  --system-prompt <prompt>',
  '  --json',
  '  --skip-git-repo-check',
  '  --sandbox <mode>',
  '  --print-timeout <secs>',
  '  -m, --model <name>',
  '',
].join('\n');

/** The message that claude gave for its dead login (TD-471, 2026-09-29). */
export const CLAUDE_AUTH_MESSAGE = 'Failed to authenticate: OAuth session expired and could not be refreshed';

/** claude: an authentication failure in its result envelope. */
export const CLAUDE_AUTH_FAILED: CliOutcome = {
  stdout: JSON.stringify({ type: 'result', is_error: true, result: CLAUDE_AUTH_MESSAGE }),
  stderr: '',
  code: 1,
};

/** claude: an answer with `text`. */
export const claudeAnswers = (text: string): CliOutcome => ({
  stdout: JSON.stringify({ type: 'result', result: text }),
  stderr: '',
  code: 0,
});

/** codex: an answer with `text`. */
export const codexAnswers = (text: string): CliOutcome => ({
  stdout: `${JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } })}\n`,
  stderr: '',
  code: 0,
});

export interface StubClis {
  /** The folder that holds the case's isolated HOMEs. */
  scratch: string;
  /** Install the stub of `harness` with the outcome of a prompt call. */
  install(harness: ExtractorHarness, outcome: CliOutcome): void;
  /** The argv of each prompt call to `harness`, one string per argument. */
  prompts(harness: ExtractorHarness): string[][];
  /** Remove the folders and restore the env. */
  disarm(): void;
}

export function armStubClis(): StubClis {
  const root = mkdtempSync(join(tmpdir(), 'td471-'));
  const [home, bin, scratch, brain] = ['home', 'bin', 'scratch', 'brain'].map((d) => join(root, d));
  for (const d of [home, bin, scratch, brain]) mkdirSync(d);
  vi.stubEnv('HOME', home);
  vi.stubEnv('IGRIS_BRAIN_DIR', brain);
  vi.stubEnv('IGRIS_LLM_EXTRACTOR_SCRATCH_ROOT', scratch);
  vi.stubEnv('IGRIS_LLM_EXTRACTOR_HARNESS', '');
  vi.stubEnv('IGRIS_PERCEPTION_HARNESS', '');
  vi.stubEnv('PATH', `${bin}:/usr/bin:/bin`);
  expect(homedir()).toBe(home);
  expect(homedir()).not.toBe(userInfo().homedir);
  // A harness without a stub must be absent, not the operator's own CLI.
  for (const name of Object.values(HARNESS_BIN)) {
    const found = spawnSync('/bin/sh', ['-c', `command -v ${name}`], { env: process.env, encoding: 'utf-8', timeout: 5_000 });
    expect(found.stdout.trim()).toBe('');
  }
  resetHarnessCliProbeCache();

  return {
    scratch,
    install(harness, outcome) {
      const name = HARNESS_BIN[harness];
      const calls = join(root, `calls-${name}`);
      mkdirSync(calls, { recursive: true });
      writeFileSync(join(root, `${name}.help`), HELP);
      writeFileSync(join(root, `${name}.out`), outcome.stdout);
      writeFileSync(join(root, `${name}.err`), outcome.stderr);
      const script = [
        '#!/bin/sh',
        'if [ "$1" = "--version" ]; then echo "fx 1.0"; exit 0; fi',
        `if [ "$1" = "--help" ] || [ "$2" = "--help" ]; then cat '${join(root, `${name}.help`)}'; exit 0; fi`,
        'cat > /dev/null',
        `n=$(ls '${calls}' | wc -l | tr -d ' ')`,
        `mkdir '${calls}'/$n`,
        'i=100',
        `for a in "$@"; do printf '%s' "$a" > '${calls}'/$n/$i; i=$((i + 1)); done`,
        `cat '${join(root, `${name}.out`)}'`,
        `cat '${join(root, `${name}.err`)}' >&2`,
        `exit ${outcome.code}`,
        '',
      ].join('\n');
      writeFileSync(join(bin, name), script);
      chmodSync(join(bin, name), 0o755);
      // macOS checks a new executable at its first start, which can take longer than the
      // 5 s limit of the `--version` probe on a busy machine. Pay for that here.
      const warm = spawnSync(join(bin, name), ['--version'], { encoding: 'utf-8', timeout: 45_000 });
      expect(warm.status).toBe(0);
    },
    prompts(harness) {
      const calls = join(root, `calls-${HARNESS_BIN[harness]}`);
      if (!existsSync(calls)) return [];
      return readdirSync(calls)
        .sort()
        .map((n) => readdirSync(join(calls, n)).sort().map((i) => readFileSync(join(calls, n, i), 'utf-8')));
    },
    disarm() {
      resetHarnessCliProbeCache();
      vi.unstubAllEnvs();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
