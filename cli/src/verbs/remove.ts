/**
 * `igris remove <skill|agent|mcp|hook> <name>` — FR-203.
 *
 * The symmetric INVERSE of `igris add` (`verbs/add.ts`). One atomic,
 * self-verifying, mode-announced command that:
 *   1. UN-PROJECTS the surface from every harness it REACHED — the same
 *      per-surface predicate `add` projects by, never the whole roster: skills
 *      and MCP from every harness with an `agent_id`, agents from the entry's
 *      own `targets[]`, hooks from every harness with `hooks.supported` true
 *      (delete the skill copies or the agent files that Igris placed; un-merge
 *      the named native-config block). With `--harness` only that one, and skill copies
 *      stay (BR-126). Then
 *   2. de-materializes it from the loadout/overlay (personal) OR deletes the
 *      `core/` source + un-sweeps the §13 enumeration surfaces (core), then
 *   3. VERIFIES the surface is ABSENT (drift-clean = correctly removed).
 * The agent arm does step 2 before step 1.
 *
 * Layering mirrors `add` exactly (D9 — `remove` orchestrates, it does NOT
 * re-implement the write path):
 *   - personal de-materialize → `verbs/loadout.ts` (`removeSkillBlock`,
 *     `removeMcpBlock`, `removeHookBlock`; the agent arm reuses the EXISTING
 *     `loadout.ts:runRemove`).
 *   - core de-materialize       → `verbs/remove-core.ts`.
 *   - un-project + verify-ABSENT → `lib/remove-orchestrate.ts`
 *     (`unprojectAndVerify`) — the TD-235 chokepoint, INVERTED.
 *
 * `RemoveSurface = AddSurface` (imported from `add.ts`) so the four-surface set
 * is STRUCTURALLY identical — a future 5th `add` surface auto-fails the `remove`
 * typecheck until its remove arm lands. FR-202 M4 retired the `identity` surface,
 * so there are FOUR surfaces and NO `remove identity` arm.
 *
 * THE INVERTED NO-PHANTOM-SUCCESS GATE (TD-235, flipped): a removal that
 * de-projected ZERO targets AND found nothing in the loadout/`core/` to delete
 * is a LOUD FAIL ("already absent? check the name") — the inverse of `add`'s
 * 0-projected loud-fail. A post-removal `harness check` that legitimately matches
 * NOTHING for that name is SUCCESS (the empty-match inversion documented in
 * `remove-orchestrate.ts`). For a skill the store alone decides: when it is not
 * in the loadout, or in core mode not in the checkout, its copies are left alone
 * and the command fails.
 *
 * THE ONE INTENTIONAL ASYMMETRY vs `add`: a destructive `--yes` confirm. Because
 * `remove` deletes config + files, it prints what will be de-projected
 * and requires confirmation unless `--yes` is passed (scripted / round-trip use).
 */

import {
  existsSync,
  lstatSync,
  readFileSync,
  unlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import {
  loadoutAgentDirPath,
  loadoutOverlayPath,
  coreSurfacesManifestPath,
  antigravityMcpConfigPath,
  antigravityHooksConfigPath,
} from "../lib/paths.js";
import { info, notice, error as logError } from "../lib/log.js";
import {
  personalHookCommandPath,
  hookCommandPresent,
} from "../lib/hook-merge.js";
import {
  runLoadout,
  hasPersonalSkill,
  removeSkillBlock,
  removeMcpBlock,
  removeHookBlock,
  CODEX_MARKER,
  NAME_PATTERN,
  type LoadoutOptions,
} from "./loadout.js";
import {
  unprojectAndVerify,
  type UnprojectTarget,
} from "../lib/remove-orchestrate.js";
import {
  assertApartFromSkillCopies,
  hasEntry,
  removeSkillCopies,
  skillCopyRoots,
  skillSources,
} from "../lib/skills-delegate.js";
// FR-212d: MCP un-registration is delegate-only — `add-mcp remove` + the
// Igris-owned grant REVOKE (antigravity carved to the custom un-merger at its
// correct `config/` read-path inside `removeMcpViaDelegate`).
import { unregisterMcpViaTool } from "../lib/mcp-delegate.js";
// FR-212d: antigravity's ENTRY is registered by the CUSTOM merger (add-mcp's
// `~/.gemini/antigravity/` path is wrong for our antigravity — it reads
// `~/.gemini/config/mcp_config.json`), so its REMOVAL must use the custom
// un-merger at that same correct path — `add-mcp remove` would orphan it.
import { unmergeJsonConfig } from "../lib/mcp-register.js";
import { removeBrainGrant } from "../lib/mcp-grant.js";
import type { McpHarness } from "../lib/mcp-shape.js";
// FR-217: harness-wiring facts (agent id, MCP config path / map key) are read
// from the ONE canonical descriptor — NO per-harness const map / switch here
// (coding_guidelines §18.2). `McpHarness` ≡ `HarnessId` (re-exported), so the
// loadout-id casts below are identity.
import {
  agentId,
  mcpFacts,
  mcpTargetTypes,
  hookTargetTypes,
  type HarnessId,
} from "../lib/harness-descriptor.js";
import {
  resolveAddMode,
  coreProjectionParams,
  type AddSurface,
  type AddMode,
} from "./add.js";
import {
  hasCoreSkill,
  removeCoreSkill,
  removeCoreAgent,
  removeCoreMcp,
  removeCoreHook,
} from "./remove-core.js";

/**
 * The four surfaces `igris remove` dispatches over. STRUCTURALLY identical to
 * {@link AddSurface} (imported, not re-declared) so symmetry is enforced by the
 * typechecker.
 */
export type RemoveSurface = AddSurface;

const REMOVE_SURFACES: readonly RemoveSurface[] = [
  "skill",
  "agent",
  "mcp",
  "hook",
] as const;

/** The builtin agents that are load-bearing in os/ INDEX-roster delegation. */
const BUILTIN_AGENTS = new Set([
  "architect",
  "forger",
  "sentinel",
  "warden",
  "seeker",
]);

/** Options for `igris remove`. */
export interface RemoveOptions {
  /** Which surface to remove (skill/agent/mcp/hook). */
  surface: string;
  /** The surface name — positional or --name. */
  name?: string;
  /** Force CORE mode (edit the igris-ai checkout). Wins over auto-detect. */
  core?: boolean;
  /** Force PERSONAL mode. Wins over auto-detect. */
  noCore?: boolean;
  /** Hook event (hook arm; `--event`) — needed to re-derive the command path. */
  event?: string;
  /** Root the auto-detect + un-project + verify resolve against. Defaults to cwd. */
  projectRoot?: string;
  /** Restrict un-projection to one harness (claude|codex|opencode|antigravity|cursor). */
  target?: string;
  /** Skip the destructive confirmation prompt (scripted / round-trip use). */
  yes?: boolean;
  /** Force-remove a builtin agent / override a guard (agent arm). */
  force?: boolean;
  /** Test seam: overlay-path override (personal). */
  overlayPath?: string;
  /** Test seam: brain root override (defaults to brainDir()). */
  brainRoot?: string;
  /** Test seam: capturing adapter runner forwarded to the ABSENT-verify. */
  captureAdapter?: import("./harness.js").AdapterCaptureFn;
  /** Test seam: core-repo detector override (mode resolution). */
  detectCore?: (projectRoot: string) => boolean;
  /** Test seam: confirm-prompt override (returns true to proceed). */
  confirm?: (message: string) => Promise<boolean>;
  /** Test seam: personal skill de-materialize override. */
  removeSkillBlockFn?: typeof removeSkillBlock;
  /** Test seam: personal mcp de-materialize override. */
  removeMcpBlockFn?: typeof removeMcpBlock;
  /** Test seam: personal hook de-materialize override. */
  removeHookBlockFn?: typeof removeHookBlock;
  /** Test seam: core skill remove override. */
  removeCoreSkillFn?: typeof removeCoreSkill;
  /** Test seam: core agent remove override. */
  removeCoreAgentFn?: typeof removeCoreAgent;
  /** Test seam: core mcp remove override. */
  removeCoreMcpFn?: typeof removeCoreMcp;
  /** Test seam: core hook remove override. */
  removeCoreHookFn?: typeof removeCoreHook;
  /**
   * FR-212b test seam: inject a fake `unregisterMcpViaTool` so the delegate mcp
   * remove arm is unit-tested WITHOUT spawning the real `add-mcp` CLI.
   */
  unregisterMcpFn?: typeof unregisterMcpViaTool;
  /** FR-212b test seam: inject a fake `removeBrainGrant`. */
  removeGrantFn?: typeof removeBrainGrant;
  /**
   * FR-212d test seam: per-harness config-path overrides (sandbox HOME). Used by
   * the delegate mcp arm to point the antigravity CUSTOM un-merge + the grant
   * revokes at a sandbox file. Absent → the real `~/.gemini/...` etc. paths.
   */
  configPaths?: Partial<Record<McpHarness, string>>;
}

/**
 * FR-154 3-case target.path resolver (TS port of the bash resolver):
 *   `~/...`  → $HOME/...; `/...` → absolute as-is; else → <projectRoot>/...
 * Mirrors `compile_harnesses.sh`'s skill `s_path` + agent `target_path`
 * resolution so un-projection deletes EXACTLY the path the compiler created.
 */
function resolveTargetPath(path: string, projectRoot: string): string {
  if (path.startsWith("~/")) {
    return join(homedir(), path.slice(2));
  }
  if (isAbsolute(path)) {
    return path;
  }
  return join(projectRoot, path);
}

/** Default confirm prompt — asks on stdin, returns true on y/yes. */
async function defaultConfirm(message: string): Promise<boolean> {
  process.stdout.write(`${message}\nProceed? [y/N] `);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise<boolean>((resolve) => {
    rl.question("", (answer) => {
      rl.close();
      const a = answer.trim().toLowerCase();
      resolve(a === "y" || a === "yes");
    });
  });
}

/** Read a `surfaces.<key>` block array from a JSON manifest (absent → []). */
function readSurfaceBlocks<T>(path: string, key: string): T[] {
  if (!existsSync(path)) {
    return [];
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf-8")) as {
      surfaces?: Record<string, unknown>;
    };
    const blocks = parsed.surfaces?.[key];
    return Array.isArray(blocks) ? (blocks as T[]) : [];
  } catch {
    return [];
  }
}

/** Read the `agents[]` array from a JSON manifest/overlay (absent → []). */
function readAgentEntries(path: string): Array<{
  name?: string;
  targets?: Array<{ type?: string; path?: string }>;
}> {
  if (!existsSync(path)) {
    return [];
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf-8")) as {
      agents?: Array<{ name?: string; targets?: Array<{ type?: string; path?: string }> }>;
    };
    return Array.isArray(parsed.agents) ? parsed.agents : [];
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Per-surface un-project target resolution.
// ---------------------------------------------------------------------------

/**
 * Resolve the agent un-project targets — the per-harness agent files
 * (codex .toml, opencode .md, and the Gemini file of an entry written before
 * that harness was dropped). Reads the agent entry's
 * `targets[].path` from the base manifest (core) or the overlay (personal),
 * resolves each via the FR-154 3-case, and emits a delete-file UnprojectTarget.
 */
function agentUnprojectTargets(
  name: string,
  projectRoot: string,
  overlayPath: string,
  mode: AddMode,
): UnprojectTarget[] {
  // Personal agents live in the overlay; core agents in the repo manifest.
  const source =
    mode === "core"
      ? join(projectRoot, "harness-manifest.json")
      : overlayPath;
  const entry = readAgentEntries(source).find((a) => a.name === name);
  const targets: UnprojectTarget[] = [];
  for (const t of entry?.targets ?? []) {
    if (typeof t.path !== "string" || typeof t.type !== "string") continue;
    const fileAbs = resolveTargetPath(t.path, projectRoot);
    // Read now: the store step deletes this file before `run` is called.
    const linked =
      t.type === "gemini"
        ? fileId(join(loadoutAgentDirPath(name), "harness.gemini.md"))
        : undefined;
    const codex = t.type === "codex";
    const stays = isOwnFile(fileAbs, codex, linked) === false;
    targets.push({
      harness: t.type,
      label: `${t.type}:${fileAbs}${stays ? " (stays: Igris did not write it)" : ""}`,
      run: () => deleteOwnFile(fileAbs, codex, linked),
    });
  }
  return targets;
}

/**
 * Delete what Igris placed at a target path. Returns true iff it did. Any other
 * file stays and is named: a stored path is no proof that Igris wrote what is
 * there. The rule is in `isOwnFile`.
 *
 * Uses `lstatSync` (NOT `existsSync`, which follows symlinks and misses a
 * DANGLING link) to probe the link itself, then `unlinkSync` (NOT `rmSync`) to
 * remove it. CRITICAL: `rmSync(path, {force:true})` SILENTLY FAILS to remove a
 * dangling symlink — its target stat throws ENOENT and `force` swallows it,
 * leaving the orphan link in place. Since the agent arm deletes the vendored
 * tree first, the symlink IS dangling by the time we get here, so
 * `unlinkSync` (which operates on the link, never its target) is required.
 */
function deleteOwnFile(path: string, codex: boolean, linked: string | undefined): boolean {
  const own = isOwnFile(path, codex, linked);
  if (own === undefined) return false;
  if (!own) {
    notice(
      `Left in place: ${path} was not written by Igris, so it can be your own file. ` +
        "Delete it yourself if you do not need it.",
    );
    return false;
  }
  unlinkSync(path);
  return true;
}

/**
 * True for any symbolic link; at a Codex path (`codex`) for a regular file whose
 * first line is `CODEX_MARKER` (BR-135); and for the hard link that Igris made
 * for Gemini CLI until TD-504: `linked` is the identity of the loadout file it
 * shared. Undefined when nothing is at the path.
 */
function isOwnFile(
  path: string,
  codex: boolean,
  linked: string | undefined,
): boolean | undefined {
  let st;
  try {
    st = lstatSync(path);
  } catch {
    return undefined;
  }
  return (
    st.isSymbolicLink() ||
    (codex && st.isFile() && hasCodexMarker(path)) ||
    (linked !== undefined && fileId(path) === linked)
  );
}

/** Twin of `is_igris_codex_file` in `_common.sh`; an unreadable file is not ours. */
function hasCodexMarker(path: string): boolean {
  try {
    return readFileSync(path, "utf-8").split("\n", 1)[0] === CODEX_MARKER;
  } catch {
    return false;
  }
}

/** Device and inode of a regular file; two hard links have the same. */
function fileId(path: string): string | undefined {
  try {
    const st = lstatSync(path, { bigint: true });
    return st.isFile() ? `${st.dev}:${st.ino}` : undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Confirmation.
// ---------------------------------------------------------------------------

/**
 * Run the destructive confirm (unless `--yes`). Prints what will be
 * de-projected (the resolved targets) and the store source, then asks. Returns
 * true to proceed, false to abort.
 */
async function confirmDestruction(
  opts: RemoveOptions,
  surface: RemoveSurface,
  name: string,
  targetLabels: string[],
): Promise<boolean> {
  if (opts.yes === true) {
    return true;
  }
  const lines = [
    `remove ${surface} '${name}' will de-project the following target(s):`,
    ...(targetLabels.length > 0 ? targetLabels : ["none"]).map((l) => `  - ${l}`),
    "and remove the surface from the loadout/core store. This is destructive.",
  ];
  const confirm = opts.confirm ?? defaultConfirm;
  return confirm(lines.join("\n"));
}

// ---------------------------------------------------------------------------
// The four arms.
// ---------------------------------------------------------------------------

/** The skill arm — inverse of `runAddSkillArm`. */
async function runRemoveSkillArm(
  opts: RemoveOptions,
  mode: AddMode,
): Promise<number> {
  const projectRoot = opts.projectRoot ?? process.cwd();
  const overlayPath = opts.overlayPath ?? loadoutOverlayPath();
  const name = opts.name!;

  // BR-124: `removeSkillCopies` checks this too, but the user should not first
  // confirm a removal that cannot run. In a checkout its skills count too:
  // through a link to them, Igris would delete or overwrite the source. Only
  // when they exist: run in a skill folder itself, this path would lie in it.
  const checkoutSkills = join(projectRoot, "core", "skills");
  try {
    assertApartFromSkillCopies([
      ...skillSources(),
      ...(existsSync(checkoutSkills) ? [checkoutSkills] : []),
    ]);
  } catch (err) {
    logError(`remove skill '${name}': ${(err as Error).message}`);
    return 1;
  }

  const notFinished = (err: unknown): number => {
    logError(
      `remove skill '${name}': not finished: ${(err as Error).message}\n` +
        "  Repair this, then run the same command again.",
    );
    return 1;
  };

  // What is in the store shows that Igris owns the skill. A skill that is not
  // there can be the user's own: its copies stay, and there is nothing to
  // confirm. With `--harness` the copies stay too (BR-126).
  let owned: boolean;
  let targets = ["none: with --harness the copies in the skill folders stay"];
  try {
    owned =
      mode === "core"
        ? hasCoreSkill(name, projectRoot)
        : hasPersonalSkill(name, overlayPath);
    if (owned && !opts.target) {
      targets = skillCopyRoots()
        .filter((root) => hasEntry(root, name))
        .map((root) => join(root, name));
    }
  } catch (err) {
    return notFinished(err);
  }
  if (owned && !(await confirmDestruction(opts, "skill", name, targets))) {
    info(`remove skill '${name}': aborted (not confirmed).`);
    return 0;
  }

  // The copies first, the store last: so after a failure the skill is still in
  // the store, and the same command can finish the job.
  let copies: string[] = [];
  let storeRemoved = false;
  try {
    if (owned && !opts.target) copies = removeSkillCopies(name);

    if (mode === "core") {
      const removeCore = opts.removeCoreSkillFn ?? removeCoreSkill;
      const r = removeCore({ name, projectRoot, brainRoot: opts.brainRoot });
      if (!r.ok) {
        logError(`remove skill (core): ${r.reason}`);
        return r.code;
      }
      storeRemoved = r.removed;
      if (r.verifyOutput.length > 0) info(r.verifyOutput);
    } else {
      const remove = opts.removeSkillBlockFn ?? removeSkillBlock;
      const r = remove(regOptsFor("remove-skill", name, opts), overlayPath);
      if (!r.ok) {
        return r.code;
      }
      storeRemoved = r.removed;
    }
  } catch (err) {
    return notFinished(err);
  }

  // ALREADY-ABSENT LOUD FAIL: probably a typo, or the user's own skill. In core
  // mode only the checkout counts: the runtime core can still have the skill.
  if (!storeRemoved) {
    if (mode === "core") {
      logError(`remove skill '${name}': nothing was de-projected: ${checkoutSkills} has no '${name}'.`);
      return 1;
    }
    return loudNothingToRemove("skill", name);
  }

  return verifyAbsentOnly({
    opts,
    mode,
    surface: "skills",
    name,
    projectRoot,
    overlayPath,
    deprojected: copies,
    storeRemoved,
  });
}

/** The agent arm — inverse of `runAddAgentArm` (the §13-heavy one). */
async function runRemoveAgentArm(
  opts: RemoveOptions,
  mode: AddMode,
): Promise<number> {
  const projectRoot = opts.projectRoot ?? process.cwd();
  const overlayPath = opts.overlayPath ?? loadoutOverlayPath();
  const name = opts.name!;

  // Builtin-agent guard (load-bearing core agents in the os/ INDEX roster).
  if (BUILTIN_AGENTS.has(name) && opts.force !== true) {
    logError(
      `remove agent '${name}': '${name}' is a BUILTIN agent (a load-bearing ` +
        `core role in the os/ INDEX delegation roster). Removing it silently ` +
        `breaks delegation. Re-run with --force if you are certain.`,
    );
    return 1;
  }

  // With `--harness` only that harness's file goes (`unprojectAndVerify`).
  const unprojectTargets = agentUnprojectTargets(name, projectRoot, overlayPath, mode).filter(
    (t) => !opts.target || t.harness === opts.target,
  );

  if (!(await confirmDestruction(opts, "agent", name, unprojectTargets.map((t) => t.label)))) {
    info(`remove agent '${name}': aborted (not confirmed).`);
    return 0;
  }

  let storeRemoved = false;
  if (mode === "core") {
    const removeCore = opts.removeCoreAgentFn ?? removeCoreAgent;
    const r = removeCore({ name, projectRoot, brainRoot: opts.brainRoot });
    if (!r.ok) {
      logError(`remove agent (core): ${r.reason}`);
      return r.code;
    }
    storeRemoved = r.removed;
    if (r.verifyOutput.length > 0) info(r.verifyOutput);
  } else {
    // Personal agent — reuse the EXISTING loadout `remove` (overlay + origin +
    // vendor dir). It returns 1 when the agent is absent; treat absence as
    // storeRemoved=false (the loud-fail gate decides, after un-projection).
    const code = await runLoadout(regOptsFor("remove", name, opts));
    storeRemoved = code === 0;
  }

  return finishRemove({
    opts,
    mode,
    surface: "agents",
    name,
    projectRoot,
    overlayPath,
    unprojectTargets,
    storeRemoved,
    arm: "agent",
  });
}

/** The mcp arm — inverse of `runAddMcpArm`. */
async function runRemoveMcpArm(
  opts: RemoveOptions,
  mode: AddMode,
): Promise<number> {
  const projectRoot = opts.projectRoot ?? process.cwd();
  const overlayPath = opts.overlayPath ?? loadoutOverlayPath();
  const name = opts.name!;

  // TD-283: the default un-project set is descriptor-derived (FR-217
  // `mcpTargetTypes()`) so `igris remove mcp` reaches every mcp harness (cursor
  // included) — was a hardcoded pre-cursor 5-list. cursor's grant is `covered`
  // (no grant file), so removeBrainGrant is a no-op-equivalent for it, exactly
  // like opencode (see removeMcpViaDelegate step 3).
  const harnesses: string[] =
    opts.target !== undefined && opts.target.length > 0
      ? [opts.target]
      : mcpTargetTypes();
  const targetLabels = harnesses.map((h) => `${h}:${name}`);

  // INVERTED no-phantom-success snapshot: capture whether the block existed
  // anywhere (store OR any native config) BEFORE we touch anything, so a
  // remove-that-removed-nothing is caught regardless of where it should have
  // been. (deprojected count alone can't drive the gate — un-merge "visits"
  // every harness even when the block was already absent.)
  const storeWasPresent = mcpStoreWasPresent(name, overlayPath, mode);
  const configWasPresent = harnesses.some((h) =>
    mcpConfigPresentIn(name, h, projectRoot),
  );

  if (!(await confirmDestruction(opts, "mcp", name, targetLabels))) {
    info(`remove mcp '${name}': aborted (not confirmed).`);
    return 0;
  }

  if (!storeWasPresent && !configWasPresent) {
    return loudNothingToRemove("mcp", name);
  }

  // FR-212d Phase 2: MCP un-registration is delegate-only (the custom per-harness
  // `unproject-mcp` unmerge* loop was DELETED with the custom placement engine).
  // The `add-mcp` CLI created the per-harness SERVER ENTRIES (4 delegated
  // harnesses) and Igris wrote the no-prompt GRANT, so removal routes through the
  // tool's OWN `add-mcp remove <name> -g -a <agents…> -y` (ONE call) + REVOKE of
  // the Igris-owned grant for every harness. ANTIGRAVITY is carved out to the
  // custom `unmergeJsonConfig` at its correct `config/` read-path INSIDE
  // `removeMcpViaDelegate` (the entry was written there, not by add-mcp). NO
  // custom fallback (constraint #2): a tool/grant FAIL is a LOUD exit 1.
  const deprojected: string[] = [];
  const code = removeMcpViaDelegate(opts, name, harnesses, projectRoot, deprojected);
  if (code !== 0) return code;

  let storeRemoved = false;
  if (mode === "core") {
    const removeCore = opts.removeCoreMcpFn ?? removeCoreMcp;
    const r = removeCore({ name, projectRoot, brainRoot: opts.brainRoot });
    if (!r.ok) {
      logError(`remove mcp (core): ${r.reason}`);
      return r.code;
    }
    storeRemoved = r.removed;
    if (r.verifyOutput.length > 0) info(r.verifyOutput);
  } else {
    const remove = opts.removeMcpBlockFn ?? removeMcpBlock;
    const r = remove(regOptsFor("remove-mcp", name, opts), overlayPath);
    if (!r.ok) return r.code;
    storeRemoved = r.removed;
  }

  // ABSENT-verify (drift-clean = removed). MCP un-projection already done above;
  // pass empty targets (the verify confirms the store no longer declares it).
  return verifyAbsentOnly({
    opts,
    mode,
    surface: "mcp",
    name,
    projectRoot,
    overlayPath,
    deprojected,
    storeRemoved,
  });
}

/**
 * FR-212b: the DELEGATE arm of `runRemoveMcpArm` — un-register the server via
 * `add-mcp remove` (ONE call for the targeted harnesses) + REVOKE the
 * Igris-owned no-prompt grant for each. Pushes each harness into `deprojected`
 * for the audit line. Returns 0 on success, 1 on a tool/grant FAIL (LOUD; no
 * custom fallback — constraint #2). `harnesses` are loadout ids; the grant
 * REVOKE keys off the same id (loadout id ≡ McpHarness).
 */
function removeMcpViaDelegate(
  opts: RemoveOptions,
  name: string,
  harnesses: string[],
  projectRoot: string,
  deprojected: string[],
): number {
  const unregisterFn = opts.unregisterMcpFn ?? unregisterMcpViaTool;
  const revokeFn = opts.removeGrantFn ?? removeBrainGrant;

  // FR-212d ANTIGRAVITY CARVE-OUT (symmetric with the registration carve-out):
  // antigravity's ENTRY was written by the CUSTOM merger to the `config/` path
  // (add-mcp's `antigravity/` path is wrong for our antigravity), so removing it
  // via `add-mcp remove` would leave an ORPHAN. Un-merge antigravity's entry with
  // the custom `unmergeJsonConfig` at the correct path; EVERY OTHER TARGETED
  // harness un-registers via the tool — that is `toolHarnesses` on the next
  // line, i.e. the caller's set (defaulting to `mcpTargetTypes()`) minus
  // antigravity. Stated as the property because this line carried a bare "the
  // OTHER <N>" — a roster count with the noun elided, so no arm of
  // scripts/validate_harness_tier_claims.sh could see it — and it was one short.
  // The grant revoke (step 3) still runs for ALL targeted harnesses.
  const toolHarnesses = harnesses.filter((h) => h !== "antigravity");
  const customHarnesses = harnesses.filter((h) => h === "antigravity");

  // 1) Un-register the SERVER ENTRY via add-mcp for the non-antigravity targets
  // (map the loadout ids → agent ids; one tool call filtered to those agents).
  // Skip the tool call entirely when only antigravity was targeted (e.g.
  // `--target antigravity`) — there is nothing for add-mcp to remove.
  if (toolHarnesses.length > 0) {
    // FR-217: map loadout ids → add-mcp agent ids via the descriptor
    // (claude→claude-code, the rest identity). Only reached
    // when the store block was present (no loud-fail); a bad `--harness` already
    // throws downstream at the grant revoke (`grantGrammar`), so no guard here.
    const agentIds = toolHarnesses.map((h) => agentId(h as HarnessId));
    let toolResult;
    try {
      toolResult = unregisterFn(name, { harnesses: agentIds, global: true });
    } catch (err) {
      logError(`remove mcp '${name}' (delegate): ${(err as Error).message}`);
      return 1;
    }
    if (toolResult.stdout) info(toolResult.stdout);
    if (!toolResult.ok) {
      logError(
        `remove mcp '${name}' (delegate): 'add-mcp remove' exited ${toolResult.exitCode}` +
          (toolResult.stderr ? `\n${toolResult.stderr}` : ""),
      );
      return 1;
    }
  }

  // 2) Un-merge the antigravity ENTRY with the CUSTOM un-merger at the correct
  // read-path (`~/.gemini/config/mcp_config.json`). An absent entry is an
  // idempotent no-op (`unchanged`); a write/malformed failure is LOUD. The loop
  // body is antigravity-specific (the only custom-carved harness on this path),
  // so it does not branch on the harness id.
  if (customHarnesses.includes("antigravity")) {
    const targetPath =
      opts.configPaths?.antigravity ?? antigravityMcpConfigPath();
    const r = unmergeJsonConfig({
      targetPath,
      mapKey: mcpFacts("antigravity").mapKey,
      entryKey: name,
    });
    if (r.outcome === "failed") {
      logError(
        `remove mcp '${name}' (delegate, antigravity custom un-merge): ` +
          `${r.error ?? "unknown un-merge error"} (${targetPath})`,
      );
      return 1;
    }
  }

  // 3) REVOKE the Igris-owned no-prompt grant for each harness (opencode +
  // cursor are `covered` — no grant file to revoke: opencode's grant is the
  // agent-frontmatter permission map (removed with the agent), cursor
  // auto-approves via --approve-mcps). A grant-revoke FAIL is LOUD.
  for (const h of harnesses) {
    const grant = revokeFn(h as McpHarness, {
      folder: projectRoot,
      configPaths: opts.configPaths,
    });
    if (grant.outcome === "failed") {
      logError(
        `remove mcp '${name}' (delegate): grant revoke for ${h} failed ` +
          `(${grant.path}): ${grant.error ?? "unknown grant error"}`,
      );
      return 1;
    }
    deprojected.push(`${h}:${name}`);
  }
  return 0;
}

/** The hook arm — inverse of `runAddHookArm` (#828: hooks-surface ONLY). */
async function runRemoveHookArm(
  opts: RemoveOptions,
  mode: AddMode,
): Promise<number> {
  const projectRoot = opts.projectRoot ?? process.cwd();
  const overlayPath = opts.overlayPath ?? loadoutOverlayPath();
  const name = opts.name!;

  // The hook un-merge re-derives the command path from (name, event), so --event
  // is required for the personal un-project (it keys the group).
  if ((opts.event === undefined || opts.event.length === 0)) {
    // Try to recover the event from the stored block so --event is optional when
    // the block still exists.
    const recovered = recoverHookEvent(name, overlayPath, mode);
    if (recovered === undefined) {
      logError(
        `remove hook '${name}': --event <Event> is required to locate the hook ` +
          `group to un-merge (could not recover it from the store).`,
      );
      return 2;
    }
    opts = { ...opts, event: recovered };
  }

  // TD-283: descriptor-derived (FR-217 `hookTargetTypes()`) — the hook-capable
  // set {claude, opencode, antigravity} today; never re-drifts at a new harness
  // (cursor is `hooks.supported:false`, so it is correctly not a hook target).
  const harnesses: string[] =
    opts.target !== undefined && opts.target.length > 0
      ? [opts.target]
      : hookTargetTypes();
  const targetLabels = harnesses.map((h) => `${h}:${name}`);

  // INVERTED no-phantom-success snapshot (see the mcp arm).
  const storeWasPresent = hookStoreWasPresent(name, overlayPath, mode);
  const configWasPresent = harnesses.some((h) =>
    hookConfigPresentIn(name, opts.event!, h, projectRoot),
  );

  if (!(await confirmDestruction(opts, "hook", name, targetLabels))) {
    info(`remove hook '${name}': aborted (not confirmed).`);
    return 0;
  }

  if (!storeWasPresent && !configWasPresent) {
    return loudNothingToRemove("hook", name);
  }

  const deprojected: string[] = [];
  for (const h of harnesses) {
    const regOpts: LoadoutOptions = {
      action: "unproject-hook",
      name,
      harness: h as LoadoutOptions["harness"],
      event: opts.event,
      projectRoot,
      overlayPath,
    };
    const code = await runLoadout(regOpts);
    if (code !== 0) {
      logError(`remove hook '${name}': un-projection from ${h} failed (exit ${code}).`);
      return 1;
    }
    deprojected.push(`${h}:${name}`);
  }

  let storeRemoved = false;
  if (mode === "core") {
    const removeCore = opts.removeCoreHookFn ?? removeCoreHook;
    const r = removeCore({ name, projectRoot, event: opts.event, brainRoot: opts.brainRoot });
    if (!r.ok) {
      logError(`remove hook (core): ${r.reason}`);
      return r.code;
    }
    storeRemoved = r.removed;
    if (r.verifyOutput.length > 0) info(r.verifyOutput);
  } else {
    const remove = opts.removeHookBlockFn ?? removeHookBlock;
    const r = remove(regOptsFor("remove-hook", name, opts), overlayPath);
    if (!r.ok) return r.code;
    storeRemoved = r.removed;
  }

  return verifyAbsentOnly({
    opts,
    mode,
    surface: "hook",
    name,
    projectRoot,
    overlayPath,
    deprojected,
    storeRemoved,
  });
}

// ---------------------------------------------------------------------------
// Shared finish paths.
// ---------------------------------------------------------------------------

/** Build a LoadoutOptions for a personal de-materialize / agent remove. */
function regOptsFor(
  action: LoadoutOptions["action"],
  name: string,
  opts: RemoveOptions,
): LoadoutOptions {
  return {
    action,
    name,
    event: opts.event,
    projectRoot: opts.projectRoot ?? process.cwd(),
    overlayPath: opts.overlayPath ?? loadoutOverlayPath(),
  };
}

/** Did the MCP STORE block exist (overlay personal / core surfaces) pre-removal? */
function mcpStoreWasPresent(
  name: string,
  overlayPath: string,
  mode: AddMode,
): boolean {
  const source = mode === "core" ? coreSurfacesManifestPath() : overlayPath;
  return readSurfaceBlocks<{ name?: string }>(source, "mcp_servers").some(
    (b) => b.name === name,
  );
}

/** Did the HOOK STORE block exist (overlay personal / core surfaces) pre-removal? */
function hookStoreWasPresent(
  name: string,
  overlayPath: string,
  mode: AddMode,
): boolean {
  const source = mode === "core" ? coreSurfacesManifestPath() : overlayPath;
  return readSurfaceBlocks<{ name?: string }>(source, "hooks").some(
    (b) => b.name === name,
  );
}

/**
 * Map an MCP harness → its native config file path + map key, derived from the
 * canonical harness descriptor (`mcpFacts`) — NOT a per-harness `switch` (FR-217:
 * the descriptor is the one source of truth; coding_guidelines §18.2). An unknown
 * / non-MCP harness id (e.g. a bad `--harness`) returns `undefined`, exactly as
 * the old switch's `default` did, so `mcpConfigPresentIn` stays a graceful false
 * — `mcpFacts` itself would throw on a non-descriptor id.
 */
function mcpConfigFor(harness: string): { path: string; mapKey: string } | undefined {
  if (!mcpTargetTypes().includes(harness as HarnessId)) {
    return undefined;
  }
  const facts = mcpFacts(harness as HarnessId);
  return { path: facts.configPath, mapKey: facts.mapKey };
}

/** Is the named MCP block present in `harness`'s native config (pre-removal probe)? */
function mcpConfigPresentIn(name: string, harness: string, _projectRoot: string): boolean {
  const cfg = mcpConfigFor(harness);
  if (cfg === undefined || !existsSync(cfg.path)) {
    return false;
  }
  try {
    if (harness === "codex") {
      // A `[mcp_servers.<name>]` header anywhere in the TOML.
      const text = readFileSync(cfg.path, "utf-8");
      return new RegExp(`\\[\\s*${cfg.mapKey}\\.${name}\\b`).test(text);
    }
    const parsed = JSON.parse(readFileSync(cfg.path, "utf-8")) as Record<string, unknown>;
    const map = parsed[cfg.mapKey];
    return typeof map === "object" && map !== null && name in (map as Record<string, unknown>);
  } catch {
    return false;
  }
}

/** Is the named hook GROUP present in `harness`'s native hook config (pre-removal probe)? */
function hookConfigPresentIn(
  name: string,
  event: string,
  harness: string,
  projectRoot: string,
): boolean {
  if (harness === "opencode") {
    // opencode hooks ride the shared plugin — no per-name config to probe.
    return false;
  }
  const settingsPath =
    harness === "antigravity"
      ? antigravityHooksConfigPath()
      : join(projectRoot, ".claude", "settings.json");
  if (!existsSync(settingsPath)) {
    return false;
  }
  try {
    const parsed = JSON.parse(readFileSync(settingsPath, "utf-8"));
    const command = personalHookCommandPath(name, event);
    return hookCommandPresent(parsed, event, command);
  } catch {
    return false;
  }
}

/** Recover a hook's event from the store block (so --event is optional). */
function recoverHookEvent(
  name: string,
  overlayPath: string,
  mode: AddMode,
): string | undefined {
  const source = mode === "core" ? coreSurfacesManifestPath() : overlayPath;
  const blocks = readSurfaceBlocks<{ name?: string; event?: string }>(source, "hooks");
  const b = blocks.find((x) => x.name === name);
  return typeof b?.event === "string" ? b.event : undefined;
}

/**
 * The finish for the AGENT arm: run the symlink/file un-projection via the
 * orchestrator (which deletes the orphans + ABSENT-verify) and apply the
 * inverted no-phantom-success gate.
 */
async function finishRemove(args: {
  opts: RemoveOptions;
  mode: AddMode;
  surface: "agents";
  name: string;
  projectRoot: string;
  overlayPath: string;
  unprojectTargets: UnprojectTarget[];
  storeRemoved: boolean;
  arm: string;
}): Promise<number> {
  const { opts, mode, surface, name, projectRoot, overlayPath, unprojectTargets, storeRemoved, arm } = args;

  const proj =
    mode === "core"
      ? coreProjectionParams(projectRoot, opts.brainRoot)
      : { projectRoot, manifest: undefined as string | undefined };

  const verify = await unprojectAndVerify({
    surface,
    name,
    targets: unprojectTargets,
    projectRoot: proj.projectRoot,
    expectCore: mode === "core",
    target: opts.target,
    overlay: mode === "core" ? undefined : overlayPath,
    manifest: proj.manifest,
    brainRoot: opts.brainRoot,
    captureAdapter: opts.captureAdapter,
  });

  // INVERTED no-phantom-success gate: nothing un-projected AND nothing removed
  // from the store → already absent → LOUD FAIL.
  if (verify.deprojected.length === 0 && !storeRemoved) {
    return loudNothingToRemove(arm, name);
  }

  if (!verify.ok) {
    logError(`remove ${arm}: ${verify.reason}`);
    return 1;
  }

  info(
    `Removed ${mode} ${arm} '${name}': de-projected ${verify.deprojected.length} ` +
      `target(s), removed from the store, drift-clean (ABSENT).`,
  );
  return 0;
}

/**
 * The ABSENT-verify-only finish for the SKILL + MCP + HOOK arms (un-projection
 * already ran inline). Runs `harness check` to confirm the surface is GONE.
 */
async function verifyAbsentOnly(args: {
  opts: RemoveOptions;
  mode: AddMode;
  surface: "skills" | "mcp" | "hook";
  name: string;
  projectRoot: string;
  overlayPath: string;
  deprojected: string[];
  storeRemoved: boolean;
}): Promise<number> {
  const { opts, mode, surface, name, projectRoot, overlayPath, deprojected, storeRemoved } = args;

  const proj =
    mode === "core"
      ? coreProjectionParams(projectRoot, opts.brainRoot)
      : { projectRoot, manifest: undefined as string | undefined };

  const verify = await unprojectAndVerify({
    surface,
    name,
    targets: [], // un-projection already done inline
    projectRoot: proj.projectRoot,
    expectCore: mode === "core",
    target: opts.target,
    overlay: mode === "core" ? undefined : overlayPath,
    manifest: proj.manifest,
    brainRoot: opts.brainRoot,
    captureAdapter: opts.captureAdapter,
  });

  const arm = surface === "skills" ? "skill" : surface;
  if (!verify.ok) {
    logError(`remove ${arm}: ${verify.reason}`);
    return 1;
  }

  const done =
    surface === "skills"
      ? `de-projected ${deprojected.length} target(s)`
      : `un-merged ${deprojected.length} harness config block(s)`;
  info(
    `Removed ${mode} ${arm} '${name}': ${done}` +
      `${storeRemoved ? ", removed from the store" : ""}, ` +
      `drift-clean (ABSENT).`,
  );
  return 0;
}

/** The inverted TD-235 loud-fail: nothing was de-projected / already absent. */
function loudNothingToRemove(arm: string, name: string): number {
  logError(
    `remove ${arm} '${name}': nothing was de-projected and no loadout/core entry ` +
      `exists — already absent? Check the name (it must match an added ${arm}).`,
  );
  return 1;
}

/**
 * Dispatch `igris remove <surface> <name>`. Returns the exit code. A bad surface
 * is a usage error (exit 2). Mode resolution (D1) runs once up front and is
 * PRINTED so it is never silent — symmetric with `add`.
 */
export async function runRemove(opts: RemoveOptions): Promise<number> {
  const surface = opts.surface as RemoveSurface;
  if (!REMOVE_SURFACES.includes(surface)) {
    logError(
      `remove: unknown surface '${opts.surface}'. ` +
        `Valid: ${REMOVE_SURFACES.join(", ")}.`,
    );
    return 2;
  }
  if (opts.name === undefined || opts.name.length === 0) {
    logError(`remove ${surface}: <name> is required.`);
    return 2;
  }
  // FR-203 C1 (PRIMARY guard — §14 SECURITY): validate <name> against the
  // canonical NAME_PATTERN BEFORE mode-resolve / dispatch / any fs-path
  // derivation. `remove` is DESTRUCTIVE (recursive `rmSync` on a name-derived
  // path in the skill/hook personal de-materialize) and `--yes` skips the
  // confirm preview, so a traversal name (`../../../x`) must be rejected at the
  // boundary. Reuses the SAME pattern + message shape every `add` writer uses
  // (symmetry: `loadout.ts` add-skill/add-mcp/add-hook), exit 2 (usage error).
  if (!NAME_PATTERN.test(opts.name)) {
    logError(
      `remove ${surface}: name '${opts.name}' must match /^[a-z0-9][a-z0-9-]*$/`,
    );
    return 2;
  }

  const resolved = resolveAddMode(opts);
  if (!resolved.ok) {
    // Re-word the add-flavored message for remove.
    logError(resolved.error.replace(/^add:/, "remove:"));
    return 2;
  }
  const mode = resolved.mode;

  // D1: never silent — announce the resolved mode (symmetric with `add`).
  if (mode === "core") {
    info(
      `remove ${surface}: operating in CORE mode — editing the igris-ai checkout ` +
        `at ${opts.projectRoot ?? process.cwd()}.`,
    );
  } else {
    info(`remove ${surface}: operating in PERSONAL mode (loadout overlay).`);
  }

  switch (surface) {
    case "skill":
      return runRemoveSkillArm(opts, mode);
    case "agent":
      return runRemoveAgentArm(opts, mode);
    case "mcp":
      return runRemoveMcpArm(opts, mode);
    case "hook":
      return runRemoveHookArm(opts, mode);
    default:
      logError(`remove: unhandled surface '${String(surface)}'`);
      return 2;
  }
}
