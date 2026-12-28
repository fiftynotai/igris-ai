/**
 * Brain Engine v7.1 — Cognition backend: per-harness spawn map.
 *
 * PORTED FROM FR-201 (COPY, don't import — R-PORT-DRIFT):
 *   - the per-harness invocation map (exact headless flags per CLI)
 *       ← `~/StudioProjects/igris-os-eval/b5/judge.ts:330-557`
 *         (`buildCodexSpawn` :345-369, `buildClaudeSpawn` :377-406,
 *          `buildAgySpawn` :526-545, `buildSpawn` dispatch :548-557).
 *   - `subscriptionOnlyEnv` + the empty-MCP / strict-mcp-config / isolated-HOME
 *     wiring are factored into `env.ts` + `isolation.ts` (this file composes them).
 *
 * GENERALIZED: the judge built ONE prompt string; a cognition instance hands the
 * backend a {system, user} pair. Claude takes `--system-prompt` (the perception
 * pattern — instructions on a separate channel from untrusted content); the
 * other harnesses (no system-prompt flag) get the system text prepended to the
 * user text with a clear delimiter. The prompt goes on stdin for claude and as
 * the argv tail for codex, opencode and agy.
 *
 * TD-474: gemini is retired from this map — the vendor discontinued gemini-cli's
 * personal Code Assist tier; antigravity is the extractor's Google option now.
 * An explicit `gemini` selection is refused before it ever reaches this module
 * (`backend/env.ts#resolveBackend`); `ExtractorHarness` no longer has a `gemini`
 * member, so `buildExtractorSpawn`'s switch is exhaustive over four harnesses.
 *
 * EVERY spawn runs in the brain-isolated HOME (auth stores symlinked, owned
 * MCP-free configs; see docs/COGNITION.md) plus each CLI's verified MCP switch,
 * so the extraction child can NEVER reach the live brain (R-BRAIN-LEAK).
 *
 * @module engine/components/cognition/backend/spawn-map
 * @author fifty.dev
 */

import type { ExtractorHarness, ExtractorPrompt } from '../types.js';
import { subscriptionOnlyEnv, HARNESS_BIN } from './env.js';
import { makeIsolatedHome, type IsolatedHome } from './isolation.js';
import { resolveOpencodeModel } from './opencode-model.js';

/** How the prompt body reaches the child: piped on stdin, or passed as an argv tail. */
export type PromptDelivery = 'stdin' | 'argv';

/** The argv + spawn options for one extraction invocation. */
export interface ExtractorSpawn {
  /** The CLI binary. */
  bin: string;
  /** The argv (excluding the prompt when delivered via stdin). */
  args: string[];
  /** The child env (subscription-only, HOME redirected to the isolated home). */
  env: NodeJS.ProcessEnv;
  /** The cwd — the isolated home (carries no live brain / Igris-global files). */
  cwd: string;
  /** How the prompt body is delivered to the child. */
  delivery: PromptDelivery;
  /** The full prompt body (system + user composed) — piped or appended per `delivery`. */
  prompt: string;
  /** Reap the isolated HOME after the spawn settles. Caller MUST run it. */
  cleanup: () => void;
}

/** Options threaded into a spawn (timeout is owned by exec, not the spawn). */
export interface SpawnOptions {
  /** Optional model pin (a valid id for the harness). Omitted ⇒ subscription default. */
  model?: string;
  /** agy's own `--print-timeout` in seconds (min 60, default 120). */
  printTimeoutSec?: number;
  /** Env override for the isolated home scratch root (tests inject a temp dir). */
  env?: NodeJS.ProcessEnv;
}

// ---------------------------------------------------------------------------
// Prompt composition
// ---------------------------------------------------------------------------

/**
 * Compose the {system, user} pair into ONE prompt body for harnesses without a
 * dedicated system-prompt channel. The system text leads, then a delimiter, then
 * the user text. Claude uses `--system-prompt` instead (see buildClaudeSpawn).
 */
export function composePrompt(p: ExtractorPrompt): string {
  return [p.system, '', '---', '', p.user].join('\n');
}

// ---------------------------------------------------------------------------
// Per-harness spawn builders (ported from judge.ts)
// ---------------------------------------------------------------------------

/**
 * Claude (Anthropic). Headless `claude -p` in the brain-isolated HOME with NO
 * MCP and NO tools (`--strict-mcp-config` with no `--mcp-config` ⇒ ZERO MCP
 * servers; empty `--allowedTools` ⇒ no tools). The system prompt is delivered
 * on `--system-prompt` (separate channel from the untrusted user body, which is
 * piped on stdin). Subscription auth (no ANTHROPIC_API_KEY).
 * Ported from `judge.ts:buildClaudeSpawn:377-406`.
 */
function buildClaudeSpawn(prompt: ExtractorPrompt, opts: SpawnOptions, iso: IsolatedHome): ExtractorSpawn {
  const args = [
    '-p',
    '--output-format',
    'json',
    // ZERO MCP + ZERO tools: the extractor grades from the prompt alone and
    // cannot reach the live brain (R-BRAIN-LEAK).
    '--strict-mcp-config',
    '--allowedTools',
    '',
    // Instructions on a separate channel from the untrusted transcript/digest.
    '--system-prompt',
    prompt.system,
  ];
  if (opts.model) args.push('--model', opts.model);
  return {
    bin: HARNESS_BIN.claude,
    args,
    env: subscriptionOnlyEnv(process.env, { HOME: iso.home }),
    cwd: iso.home,
    delivery: 'stdin',
    prompt: prompt.user, // system already on --system-prompt; user piped on stdin
    cleanup: iso.cleanup,
  };
}

/**
 * Codex (OpenAI). `codex exec` in the read-only sandbox; the owned config.toml
 * declares no MCP server, so no `-c mcp_servers.*` override is passed (one on an
 * absent table CREATES a server, BR-108). The composed prompt is the argv tail.
 * Subscription auth (no OPENAI_API_KEY). Ported from `judge.ts:buildCodexSpawn:345-369`.
 */
function buildCodexSpawn(prompt: ExtractorPrompt, opts: SpawnOptions, iso: IsolatedHome): ExtractorSpawn {
  const args = [
    'exec',
    '--json',
    '--skip-git-repo-check',
    // Read-only sandbox: no filesystem writes, cannot read brain state on disk.
    '--sandbox',
    'read-only',
  ];
  if (opts.model) args.push('-m', opts.model);
  return {
    bin: HARNESS_BIN.codex,
    args,
    env: subscriptionOnlyEnv(process.env, { HOME: iso.home }),
    cwd: iso.home,
    delivery: 'argv',
    prompt: composePrompt(prompt),
    cleanup: iso.cleanup,
  };
}

/**
 * Antigravity (`agy`). Headless `--print` in the brain-isolated Gemini HOME;
 * `--sandbox` wraps terminal commands in a macOS Seatbelt profile (`deny
 * default`, `plans/td476-evidence/phase0-static.txt`); `--print-timeout` pins
 * the deadline; the composed prompt is the argv tail. Ported from
 * `judge.ts:buildAgySpawn:526-545`.
 *
 * TD-476: `--sandbox` is best-available defense-in-depth, NOT a proven
 * no-tools switch — its own `--help` text says "terminal restrictions
 * enabled," which covers shell/terminal execution but is not proven to cover
 * in-process tools (read_file, list dir, browser_*). `--mode plan` was
 * considered and DROPPED: the binary itself prints "warning: --mode %s is
 * not supported in print mode; continuing in the default mode" (Orchestrator
 * Phase-0 result #2) — shipping an ignored flag would be a false sense of
 * safety. A Phase-0b static read of the installed binary
 * (`plans/td476-evidence/phase0b-agy-settings.txt`) found no settings.json
 * key that clears the bar (deny-by-default or no-tools) for antigravity's
 * OWN built-in tools, so none is added here. Per operator decision
 * (2026-09-25), agy stays selectable; its posture is documented as an
 * accepted limit in docs/COGNITION.md, not a refusal.
 */
function buildAgySpawn(prompt: ExtractorPrompt, opts: SpawnOptions, iso: IsolatedHome): ExtractorSpawn {
  const printTimeoutSec = Math.max(60, opts.printTimeoutSec ?? 120);
  const args = ['--sandbox', '--print-timeout', `${printTimeoutSec}s`];
  if (opts.model) args.push('--model', opts.model);
  // Last, because `--print` takes the prompt as its next argument.
  args.push('--print');
  return {
    bin: HARNESS_BIN.antigravity,
    args,
    env: subscriptionOnlyEnv(process.env, { HOME: iso.home }),
    // TD-476: an empty workspace, not the HOME. Headless agy reads freely inside its cwd and
    // auto-denies reads outside it, so the forwarded `.gemini/` credential links must not sit
    // under the cwd.
    cwd: iso.workspace,
    delivery: 'argv',
    prompt: composePrompt(prompt),
    cleanup: iso.cleanup,
  };
}

/**
 * OpenCode. Headless `run` in the brain-isolated HOME. OpenCode reads
 * project-scoped config from the cwd (the isolated home, which now owns a
 * copied model catalog + an `enabled_providers` allowlist, BR-110); of its
 * data dir only `auth.json` is forwarded (BR-109). The composed prompt is the
 * argv tail.
 *
 * `--model` is ALWAYS explicit (BR-110) — opencode's own default (no catalog,
 * no recent-model state) picks an unusable or METERED model. The value comes
 * from `resolveOpencodeModel`, the SAME resolver the selection preflight uses,
 * so a spawn this builder produces is by construction oauth-backed; this is a
 * DEFENSIVE throw, not the primary gate — `preflightHarness` should already
 * have refused an unresolvable harness before a spawn is ever built.
 * Subscription auth.
 * (No FR-201 judge backend for opencode — modelled on the antigravity `--print`
 * shape + opencode's `run` headless verb; the same isolation guarantees apply.)
 */
function buildOpencodeSpawn(prompt: ExtractorPrompt, opts: SpawnOptions, iso: IsolatedHome): ExtractorSpawn {
  const resolved = resolveOpencodeModel(opts.model);
  if (!resolved.usable) {
    throw new Error(
      `cognition/spawn-map: opencode has no usable model (${resolved.reason}): ${resolved.detail}. ` +
        'preflightHarness should have refused this harness before a spawn was built.',
    );
  }
  const args = ['run', '--model', resolved.model];
  return {
    bin: HARNESS_BIN.opencode,
    args,
    env: subscriptionOnlyEnv(process.env, { HOME: iso.home }),
    cwd: iso.home,
    delivery: 'argv',
    prompt: composePrompt(prompt),
    cleanup: iso.cleanup,
  };
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/**
 * Build the spawn for one extraction call on `harness`. Creates the
 * brain-isolated HOME (auth symlinked, owned MCP-free configs) and composes the
 * per-harness headless invocation. The caller (`exec.ts:execHarness`) runs it,
 * then MUST call `spawn.cleanup()` to reap the isolated HOME.
 *
 * Ported dispatch ← `judge.ts:buildSpawn:548-557`, extended to gemini/opencode.
 *
 * @param harness the resolved harness
 * @param prompt  the instance's {system, user} prompt
 * @param opts    model pin / print-timeout / env override
 */
export function buildExtractorSpawn(
  harness: ExtractorHarness,
  prompt: ExtractorPrompt,
  opts: SpawnOptions = {},
): ExtractorSpawn {
  const iso = makeIsolatedHome(harness, opts.env ?? process.env);
  // A builder may throw after the isolated HOME exists (BR-110: opencode refuses to build
  // without a subscription model). The caller never receives a spawn to `cleanup()`, so the
  // HOME is reaped here before the error propagates.
  try {
    switch (harness) {
      case 'claude':
        return buildClaudeSpawn(prompt, opts, iso);
      case 'codex':
        return buildCodexSpawn(prompt, opts, iso);
      case 'antigravity':
        return buildAgySpawn(prompt, opts, iso);
      case 'opencode':
        return buildOpencodeSpawn(prompt, opts, iso);
    }
  } catch (err) {
    iso.cleanup();
    throw err;
  }
}
