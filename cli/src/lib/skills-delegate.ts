/**
 * FR-212a: SKILLS projection delegated to the pinned external `skills` CLI
 * (vercel-labs/agent-skills, npm package `skills`), STANDING UP ALONGSIDE the
 * custom `project_skills` engine behind the `IGRIS_SKILLS_ENGINE` flag.
 *
 * WHY A FLAG, NOT A SWAP (#832): FR-202 M1 already tried skills→npx, found the
 * tool didn't cover the harnesses, and reverted. The README now claims coverage,
 * but the plan does NOT trust the README — this module ships defaulting to
 * `"custom"` so prod behavior is unchanged. A later child flips the default
 * ONLY after the FR-212d smoke gate is green. There is NO custom-engine
 * fallback INSIDE the delegate path: when the flag is `delegate`, the delegate
 * is authoritative (a tool failure is an observable FAIL, never a silent
 * fall-through to the custom loop).
 *
 * SUPPLY-CHAIN POSTURE (constraint #2): the `skills` binary is resolved from the
 * LOCAL installed package (`require.resolve('skills/package.json')` → the `bin`
 * field), NEVER a bare runtime `npx` fetch. `assertLocalSkillsBinary` enforces
 * this — a resolution that ever produces the literal `npx` (or fails to resolve
 * a real on-disk file) is a hard error, not a network fetch.
 *
 * VERIFIED CLI INTERFACE (live probe of skills@1.5.13, 2026-06-26 — NOT the
 * README): the brief's assumed `skills add <abs-path> -g` is CONFIRMED with
 * these adjustments —
 *   - `skills add <ABS_LOCAL_DIR> -g -a <agent...> -y` — a LOCAL absolute path is
 *     accepted ("Local path validated"); `-a` takes SPACE-SEPARATED agent ids;
 *     `-y` skips the scope prompt. The Igris harness agent ids are
 *     `claude-code codex gemini-cli opencode antigravity cursor` (NOTE: `gemini-cli`,
 *     NOT `gemini` — `gemini` is rejected as an invalid agent). That list is a
 *     PROBE RECORD, not the runtime source: `skillAgentIds()` derives the set
 *     from the descriptor's `agent_id` fields.
 *   - default placement is symlink/universal: claude-code → `~/.claude/skills`,
 *     every OTHER skills-target harness reads the shared universal store
 *     `~/.agents/skills`. `--copy` forces a copy instead of a symlink.
 *   - `skills remove` is not used (BR-125): with `--all` it removes every
 *     installed skill whatever the name, and without it it also deletes in the
 *     global folders of other agents, where a link can lead to the core.
 *     `removeSkillCopies` deletes the copies instead.
 *   - the drift re-check (FR-212a check_harness_drift `verify_skills` delegate
 *     arm) re-runs the idempotent `project-skills` projection and treats a clean
 *     exit 0 as MATCH (not a `skills list` diff).
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// FR-217: the canonical-descriptor reader. The default skills target set READS
// the npx agent ids from the descriptor (skillAgentIds()); the former hardcoded
// per-harness agent-id list was deleted in M5 — the descriptor is the one source
// of truth (gemini→gemini-cli, claude→claude-code; the rest pass through).
import { skillAgentIds } from "./harness-descriptor.js";
import { agentsSkillsDirPath, loadoutDirPath, skillsDirPath } from "./paths.js";
import { isContained } from "./skills-pollution.js";
import { NAME_PATTERN } from "../verbs/loadout.js";

export type SkillsEngine = "delegate" | "custom";

/**
 * The active skills placement engine. FR-212d Phase 2 (the #832 chokepoint
 * cleared — the FR-212d smoke gate is green) flipped the default to
 * `"delegate"` AND deleted the custom inline symlink/wrapper loop, so the
 * `skills` CLI is now the ONLY skills-projection engine. There is NO escape
 * hatch: the `IGRIS_SKILLS_ENGINE` env read is gone (operator decision — the
 * `"custom"` branch for the delegated path is retired). The `SkillsEngine` type
 * is retained for the result-shape `engine` field, but the resolver is now a
 * constant.
 *
 * @param _env unused — retained so the signature stays call-compatible with the
 *   FR-212a probes/tests that passed an env map; ignored.
 */
export function resolveSkillsEngine(
  _env: NodeJS.ProcessEnv = process.env,
): SkillsEngine {
  return "delegate";
}

/**
 * Resolve the absolute path to the LOCAL `skills` binary from the installed
 * package — `require.resolve('skills/package.json')` → the package dir → the
 * `bin.skills` (or `bin` string) field. NEVER returns a bare `npx`. Anchored on
 * THIS module's directory (`import.meta.url`) so resolution works identically
 * under vitest (`cli/src/lib`) and the published package (`cli/dist/lib`), and
 * resolves the hoisted workspace `node_modules` at the repo root.
 *
 * Throws if the package can't be resolved or the bin file is absent on disk —
 * a hard error is correct (constraint #2: no silent network fetch fallback).
 */
export function resolveSkillsBinary(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const req = createRequire(join(here, "_skills-delegate-resolver.cjs"));
  let pkgJsonPath: string;
  try {
    pkgJsonPath = req.resolve("skills/package.json");
  } catch (err) {
    throw new Error(
      `skills-delegate: cannot resolve the local 'skills' package — it must be ` +
        `a pinned dependency in cli/package.json and installed in node_modules ` +
        `(NEVER fetched via a bare 'npx'). Original: ${(err as Error).message}`,
    );
  }
  const pkgDir = dirname(pkgJsonPath);
  // The `bin` field is either a string (single bin) or a map. The `skills`
  // package declares `{ "skills": "./bin/cli.mjs", "add-skill": "./bin/cli.mjs" }`.
  const pkg = req("skills/package.json") as {
    bin?: string | Record<string, string>;
  };
  let binRel: string | undefined;
  if (typeof pkg.bin === "string") {
    binRel = pkg.bin;
  } else if (pkg.bin && typeof pkg.bin === "object") {
    binRel = pkg.bin.skills ?? Object.values(pkg.bin)[0];
  }
  if (!binRel) {
    throw new Error(
      "skills-delegate: the 'skills' package declares no usable 'bin' entry.",
    );
  }
  const binAbs = isAbsolute(binRel) ? binRel : join(pkgDir, binRel);
  // The REAL resolution must also exist on disk (a missing file means a broken
  // install, NOT a reason to fall back to a network fetch). The cheap
  // npx/absolute invariant is enforced by `assertLocalSkillsBinary` (also run on
  // every spawn, including injected test resolvers).
  assertLocalSkillsBinary(binAbs);
  if (!existsSync(binAbs)) {
    throw new Error(
      `skills-delegate: resolved skills binary does not exist on disk: ${binAbs}`,
    );
  }
  return binAbs;
}

/**
 * Guard: the resolved skills invocation MUST be a LOCAL absolute path, never the
 * literal `npx` (or any bare command name). This is the supply-chain chokepoint
 * (constraint #2) — a bare `npx skills` would fetch from the network at runtime,
 * defeating the exact-version pin. Returns the path unchanged when valid; throws
 * otherwise.
 *
 * This is the CHEAP, fs-free half of the guard (run on EVERY spawn, including
 * injected test resolvers). The on-disk-existence half lives in
 * `resolveSkillsBinary` only — a test that injects a fake absolute resolver
 * shouldn't have to point at a real file to prove the npx/absolute invariant.
 */
export function assertLocalSkillsBinary(bin: string): string {
  if (bin === "npx" || bin === "npx.cmd" || !isAbsolute(bin)) {
    throw new Error(
      `skills-delegate: refusing to invoke a non-local skills binary ('${bin}'). ` +
        `The pinned 'skills' package must be resolved to an absolute path in ` +
        `node_modules — a bare 'npx' would be an unpinned network fetch.`,
    );
  }
  return bin;
}

/** A structured verdict from one `skills` CLI invocation. */
export interface SkillsToolResult {
  /** True iff the tool exited 0. */
  ok: boolean;
  /** The process exit code (or a non-zero sentinel if the spawn itself failed). */
  exitCode: number;
  /** Captured stdout (trimmed). */
  stdout: string;
  /** Captured stderr (trimmed). */
  stderr: string;
  /** The argv the tool was invoked with (binary + args) — for diagnostics. */
  argv: string[];
}

/** Options for the spawn — injectable seams keep unit tests off the real CLI. */
export interface SkillsSpawnDeps {
  /** Override the binary resolver (tests inject a fake absolute path). */
  resolveBinary?: () => string;
  /** Override the spawn (tests SPY this — NEVER spawn the real CLI in a unit test). */
  spawn?: typeof spawnSync;
}

/**
 * Build the argv for `skills add <abs-source> -g -a <agent...> -y`.
 *
 * @param source ABSOLUTE path to the skills source dir (the dir CONTAINING the
 *   `<name>/SKILL.md` subfolders, e.g. `~/.igris/core/skills`). MUST be
 *   absolute — the tool validates a local path, and an absolute path avoids the
 *   cwd-relative ambiguity that bit codex symlinks (FR-157).
 * @param harnesses the `skills` agent ids to target (default: all Igris harness
 *   agent-ids from the descriptor). Passed space-separated after a single `-a`.
 * @param global when true, `-g` (user-level). Igris projects skills globally.
 * @param mode `"symlink"` (default tool behavior) or `"copy"` (`--copy`).
 */
export function buildSkillsAddArgv(args: {
  source: string;
  harnesses?: readonly string[];
  global?: boolean;
  mode?: "symlink" | "copy";
}): string[] {
  const { source } = args;
  if (!isAbsolute(source)) {
    throw new Error(
      `skills-delegate: add source must be an absolute path (got '${source}').`,
    );
  }
  const harnesses =
    args.harnesses && args.harnesses.length > 0
      ? args.harnesses
      : skillAgentIds();
  const argv = ["add", source];
  if (args.global !== false) {
    argv.push("-g");
  }
  // `-a` takes space-separated agent ids (verified: `--agent claude-code cursor`).
  argv.push("-a", ...harnesses);
  if (args.mode === "copy") {
    argv.push("--copy");
  }
  // `-y` skips the interactive scope prompt — required for non-interactive
  // compile-time projection.
  argv.push("-y");
  return argv;
}

/**
 * Parse a `skills` invocation into a structured verdict. The verdict is keyed
 * PRIMARILY on the exit code (the tool's authoritative signal); stdout/stderr
 * are captured for diagnostics + the drift re-check. NEVER throws — a spawn
 * failure (e.g. ENOENT) is reported as `ok:false` with a non-zero exit so the
 * caller's accounting stays observable (L-232: never a silent empty success).
 */
function toResult(
  argv: string[],
  spawnResult: ReturnType<typeof spawnSync>,
): SkillsToolResult {
  // `status` is null when the process was killed by a signal or never spawned;
  // map that to a non-zero sentinel so `ok` is never true on a non-clean exit.
  const exitCode =
    spawnResult.status === null || spawnResult.status === undefined
      ? spawnResult.error
        ? 127 // spawn failed (ENOENT etc.)
        : 1
      : spawnResult.status;
  return {
    ok: exitCode === 0,
    exitCode,
    stdout: (spawnResult.stdout ?? "").toString().trim(),
    stderr: (spawnResult.stderr ?? "").toString().trim(),
    argv,
  };
}

/**
 * The two global folders that hold the skill copies: the shared
 * `~/.agents/skills`, and Claude Code's own, which follows `CLAUDE_CONFIG_DIR`
 * as the tool does.
 */
export function skillCopyRoots(): string[] {
  const claudeHome = process.env.CLAUDE_CONFIG_DIR?.trim() || join(homedir(), ".claude");
  // The tool takes a relative value from the current folder.
  return [agentsSkillsDirPath(), join(claudeHome, "skills")].map((root) => resolve(root));
}

/**
 * `path` with its links resolved. The part that does not exist yet is kept as
 * written, below its nearest existing parent. `.native` returns the case stored
 * on disk, so two spellings of one folder compare equal.
 */
function resolveLinks(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolveParents(path);
  }
}

/** Where `path` itself is: its parents are resolved, its own link is not. */
function resolveParents(path: string): string {
  return join(resolveLinks(dirname(path)), basename(path));
}

function isLink(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true;
}

/**
 * BR-124: throw unless every folder of `skillCopyRoots()` is apart from the
 * `keep` folders. The tool deletes a skill's folder there before it copies, and
 * `removeSkillCopies` deletes there too. The v5 and v6 installer made
 * `~/.claude/skills` a link to the core skills, so there both would delete
 * those. A link for one skill is fine: the link goes, not its target.
 */
export function assertApartFromSkillCopies(keep: string[]): void {
  // `resolve` first: the tool takes `..` as text, the disk follows links there.
  const kept = keep
    .map((dir) => resolve(dir))
    .flatMap((dir) => [resolveLinks(dir), resolveParents(dir)]);
  const overlaps = (path: string): boolean =>
    kept.some((dir) => isContained(path, dir) || isContained(dir, path));
  const roots = skillCopyRoots().filter((root) => overlaps(resolveLinks(root)));
  if (roots.length === 0) return;
  // `rm` helps only where the folder itself is the link, and that link is not
  // part of a folder to keep.
  const links = roots.filter((root) => isLink(root) && !overlaps(resolveParents(root)));
  const others = roots.filter((root) => !links.includes(root));
  const lines = [
    "stopped before any skill was copied or removed: a skill folder leads to a folder that Igris copies skills from",
    ...roots.map((root) => `${root} is ${resolveLinks(root)}`),
  ];
  if (others.length > 0) {
    lines.push(`${others.join(" and ")} and ${[...new Set(keep)].join(" and ")} must be separate folders`);
  }
  if (links.length > 0) {
    const quoted = links.map((path) => `'${path.replaceAll("'", "'\\''")}'`);
    lines.push("Remove the link first. This deletes no skill:", `rm ${quoted.join(" ")}`);
  }
  throw new Error(lines.join("\n  "));
}

/**
 * Project skills via the LOCAL `skills` CLI: spawn
 * `skills add <abs-source> -g -a <agents…> -y`. Returns a structured verdict.
 * Throws, before the tool runs, when a skill folder leads to the source or to
 * one of `skillSources()` (BR-124).
 *
 * No custom-engine fallback (constraint #2): the caller decides the engine
 * (`resolveSkillsEngine`); once here, the tool is authoritative. The argv is
 * SKILL-PATH only — it carries NO secret (skills are public content), so the
 * full argv is safe to log; we still keep `argv` in the result for the caller
 * to decide what to surface.
 */
export function projectSkillsViaTool(
  args: {
    source: string;
    harnesses?: readonly string[];
    global?: boolean;
    mode?: "symlink" | "copy";
  },
  deps: SkillsSpawnDeps = {},
): SkillsToolResult {
  const bin = (deps.resolveBinary ?? resolveSkillsBinary)();
  assertLocalSkillsBinary(bin);
  const args2 = buildSkillsAddArgv(args);
  // More than the source: a skill would replace the one of its name there.
  assertApartFromSkillCopies([args.source, ...skillSources()]);
  const spawn = deps.spawn ?? spawnSync;
  const result = spawn(bin, args2, {
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return toResult([bin, ...args2], result);
}

/** The skills of Igris itself, which no copy or removal may reach: core and loadout. */
export function skillSources(): string[] {
  return [skillsDirPath(), join(loadoutDirPath(), "skills")];
}

/**
 * Does `dir` have an entry with exactly this name, a dangling link included?
 * A folder that does not exist has none. One that cannot be read throws, where
 * `existsSync` would say no. The names are those stored: on a disk that ignores
 * case, a look at the path of `mine` also finds the user's own `Mine`.
 */
export function hasEntry(dir: string, name: string): boolean {
  try {
    return readdirSync(dir).includes(name);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

/** Delete that entry; a link is removed, not its target. False: it was not there. */
export function deleteEntry(dir: string, name: string): boolean {
  if (!hasEntry(dir, name)) return false;
  const path = join(dir, name);
  if (isLink(path)) unlinkSync(path); // on Node 24, rmSync leaves a dangling link
  else rmSync(path, { recursive: true });
  return true;
}

/**
 * Delete the copies of one skill: `<root>/<name>` in the folders of
 * `skillCopyRoots()`. Returns the paths that were there. Throws before it
 * deletes when the name is not a plain skill name, or when a skill folder leads
 * to one of `skillSources()` (BR-124); throws also when a folder cannot be read
 * or a copy cannot be deleted.
 */
export function removeSkillCopies(name: string): string[] {
  if (!NAME_PATTERN.test(name)) {
    throw new Error(`skill name '${name}' must match ${NAME_PATTERN}`);
  }
  assertApartFromSkillCopies(skillSources());
  // One folder after the other: one can be a link to the other.
  return skillCopyRoots()
    .filter((root) => deleteEntry(root, name))
    .map((root) => join(root, name));
}

/** Names the `skills` tool never copies, and the file Finder adds on its own. */
const NOT_COPIED = new Set([
  "metadata.json",
  ".git",
  "__pycache__",
  "__pypackages__",
  ".DS_Store",
]);

/** Every file under `dir`, relative to it; links are followed. */
function listFiles(dir: string, prefix = ""): string[] {
  return readdirSync(join(dir, prefix)).flatMap((name) => {
    if (NOT_COPIED.has(name)) return [];
    const rel = join(prefix, name);
    return statSync(join(dir, rel)).isDirectory() ? listFiles(dir, rel) : [rel];
  });
}

/** Per skill name: each of its files, relative to the skill, with its content. */
export type SkillFiles = Map<string, Map<string, Buffer>>;

/** Read the skills under a source root: its subfolders that hold a `SKILL.md`. */
export function readSkills(source: string): SkillFiles {
  const skills: SkillFiles = new Map();
  if (!existsSync(source)) return skills;
  for (const name of readdirSync(source)) {
    const dir = join(source, name);
    if (!existsSync(join(dir, "SKILL.md"))) continue;
    skills.set(name, new Map(listFiles(dir).map((rel) => [rel, readFileSync(join(dir, rel))])));
  }
  return skills;
}

/**
 * TD-511: compare the skill copies that harnesses read, and the source itself,
 * with `skills`. Returns one line per file that is missing, different or
 * unexpected; an empty list means that all match. Needed because `skills add`
 * exits 0 even when it prints "Failed to install".
 *
 * After a copy, pass the `skills` read BEFORE it: what the source lost in
 * between is then a difference (BR-124).
 *
 * The folders are those of `skillCopyRoots()`. A skill's folder name must equal
 * its `name:`, as the Agent Skills format requires. Skills that are only in the
 * copies are not looked at: they can be the user's own.
 */
export function compareSkillCopies(source: string, skills: SkillFiles): string[] {
  const problems: string[] = [];
  for (const [name, files] of skills) {
    for (const root of [source, ...skillCopyRoots()]) {
      const dir = join(root, name);
      if (!existsSync(dir)) {
        problems.push(`missing: ${dir}`);
        continue;
      }
      for (const [rel, content] of files) {
        const file = join(dir, rel);
        if (!existsSync(file)) problems.push(`missing: ${file}`);
        else if (!readFileSync(file).equals(content)) problems.push(`different: ${file}`);
      }
      for (const rel of listFiles(dir)) {
        if (!files.has(rel)) problems.push(`unexpected: ${join(dir, rel)}`);
      }
    }
  }
  return problems;
}
