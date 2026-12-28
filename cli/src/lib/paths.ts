/**
 * Centralizes path resolution for the Igris CLI.
 *
 * The brain root defaults to `~/.igris/` but honors `IGRIS_BRAIN_DIR` env
 * override (matches the existing shell convention from `igris_hooks_sync.sh`
 * and `verify_mirror.sh`). Tests sandbox the brain by setting that env var.
 *
 * `projectSettingsPath` is the one builder here that resolves into a repo
 * CHECKOUT rather than the runtime tree, so it honours the twin `IGRIS_REPO_DIR`
 * seam (TD-406/TD-408) and returns a decision instead of a bare string.
 */

import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  resolveCanonicalRoot,
  type CanonicalRootRefusal,
} from "./canonical-root.js";

/** Absolute path to the brain root (default: `~/.igris/`, override via IGRIS_BRAIN_DIR). */
export function brainDir(): string {
  const env = process.env.IGRIS_BRAIN_DIR;
  if (env && env.length > 0) {
    return resolve(env);
  }
  return join(homedir(), ".igris");
}

/**
 * FR-217: expand a leading `~` / `~/` in a portable path string to the home
 * directory. The harness descriptor (harness-manifest.json `harnesses.<id>`)
 * stores config/grant/hook paths in the portable `~/...` form; this is the
 * SINGLE place that expansion happens, so the expanded result is byte-identical
 * to the hand-written `join(homedir(), ...)` builders in this file
 * (e.g. `expandTilde("~/.claude.json") === claudeJsonPath()`). A path without a
 * leading tilde is returned unchanged.
 */
export function expandTilde(p: string): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/")) return join(homedir(), p.slice(2));
  return p;
}

/** Absolute path to the brain SQLite DB. */
export function brainDbPath(): string {
  return join(brainDir(), "memory", "knowledge.db");
}

/** Absolute path to the runtime context-doc catalog directory. */
export function contextDocTypesDir(): string {
  return join(brainDir(), "core", "context-doc-types");
}

/** Absolute path to a project's context-doc directory. */
export function projectContextDir(slug: string): string {
  return join(brainDir(), "projects", slug, "context");
}

/**
 * FR-230: absolute path to a project's CLI-local import ledger directory
 * `~/.igris/projects/{slug}/imports/` — the provenance/ancestor/idempotency
 * store the importer writes (index.json + per-bundle records + context-doc
 * backups). Same class of local state as `context/` / `session/` / `plans/`;
 * NO brain-schema change (create-never, D1). Honors IGRIS_BRAIN_DIR via
 * brainDir(), the same sandbox seam every helper uses.
 */
export function projectImportsDir(slug: string): string {
  return join(brainDir(), "projects", slug, "imports");
}

/** Absolute path to the canonical hooks JSON file in the runtime brain. */
export function canonicalHooksPath(): string {
  return join(brainDir(), "core", "hooks", "canonical-settings.json");
}

/** Absolute path to a project's installed_features.json. */
export function installedFeaturesPath(slug: string): string {
  return join(brainDir(), "projects", slug, "installed_features.json");
}

/** Absolute path to the agents manifest in the runtime brain. */
export function agentsManifestPath(): string {
  return join(brainDir(), "core", "agents", "manifest.yaml");
}

/** Absolute path to the skills directory in the runtime brain. */
export function skillsDirPath(): string {
  return join(brainDir(), "core", "skills");
}

/**
 * Absolute path to the core surfaces manifest in the runtime brain
 * (`<brain>/core/scripts/cli-adapters/surfaces-manifest.json`). This is the
 * GLOBAL Layer-1 surfaces file declaring core skills + mcp_servers + hooks
 * — the same file the bash adapters resolve as `CORE_SURFACES` (next to the
 * adapter scripts). Honors IGRIS_BRAIN_DIR via brainDir().
 */
export function coreSurfacesManifestPath(): string {
  return join(
    brainDir(),
    "core",
    "scripts",
    "cli-adapters",
    "surfaces-manifest.json",
  );
}

/**
 * Absolute path to the Layer-2 customization loadout dir: `~/.igris/loadout/`.
 *
 * Honors IGRIS_BRAIN_DIR (so tests sandbox it via the same env seam the bash
 * adapters use). The FR-136 compile/check adapters resolve the personal
 * overlay under this exact dir (`compile_harnesses.sh` sets
 * `DEFAULT_OVERLAY="$BRAIN_DIR/loadout/harness-manifest.personal.json"`), so a
 * sandboxed brain dir makes the FR-141 verb and the adapters agree automatically.
 */
export function loadoutDirPath(): string {
  return join(brainDir(), "loadout");
}

/**
 * Absolute path to the Layer-2 personal overlay manifest written by
 * `igris loadout add|remove`: `~/.igris/loadout/harness-manifest.personal.json`.
 * Byte-identical to the adapter's auto-discovered `DEFAULT_OVERLAY`. Catalog
 * file at the loadout root under L-517 (typed-subfolder layout).
 */
export function loadoutOverlayPath(): string {
  return join(loadoutDirPath(), "harness-manifest.personal.json");
}

/**
 * Absolute path to the vendored-copy directory for a loadout AGENT:
 * `~/.igris/loadout/agents/<name>/`. TD-191 introduces the L-517 typed-
 * subfolder layout (`agents/`, `skills/`, `body-exceptions/`) so the
 * loadout root stays catalog-only. Renamed from the generic-named
 * `registrySurfaceDirPath` per L-519 §18.4 (a generic helper that named a
 * specific use case). See L-517 (typed layout) and L-519 (anti-pattern).
 */
export function loadoutAgentDirPath(name: string): string {
  return join(loadoutDirPath(), "agents", name);
}

/**
 * Absolute path to the vendored-tree directory for a loadout SKILL:
 * `~/.igris/loadout/skills/<name>/`. Mirrors `loadoutAgentDirPath` under
 * the L-517 typed-subfolder layout; the FR-143/TD-191 `add-skill` writer
 * vendors `<src>/<name>/SKILL.md` into here so the codex compiler + gemini
 * converter's `find -mindepth 2` walks still resolve. See L-517.
 */
export function loadoutSkillDirPath(name: string): string {
  return join(loadoutDirPath(), "skills", name);
}

/**
 * Absolute path to the FR-142 typed-origin sidecar:
 * `~/.igris/loadout/origins.json`. Catalog file at the loadout root under
 * L-517 (the only catalog files at root are this and `harness-manifest.
 * personal.json`; everything else is in a typed subfolder). Stored OUTSIDE
 * the harness manifest (option (b)) so the overlay stays schema-clean — the
 * compiler never reads this file; only `igris loadout update` does.
 * Honors IGRIS_BRAIN_DIR.
 */
export function loadoutOriginsPath(): string {
  return join(loadoutDirPath(), "origins.json");
}

/**
 * The outcome of resolving a project's `.claude/settings.json` — a path, or a
 * refusal from the TD-406 containment seam.
 */
export type ProjectSettingsPathDecision =
  | { allowed: true; path: string }
  | {
      allowed: false;
      refusal: CanonicalRootRefusal;
      declaredRoot: string | null;
    };

/**
 * Absolute path to a project's `.claude/settings.json`, CONTAINED (TD-408).
 *
 * `.claude/settings.json` is tracked in this checkout, and its callers resolve
 * the root from an `opts.projectRoot ?? process.cwd()` default — derive the
 * current set with `grep -rn projectSettingsPath cli/src` — so the shape TD-406
 * fixed for `core/SOUL.md` applies verbatim. The seam sits here, in the path
 * builder, rather than at the call sites: the union return means a caller that
 * ignores the refusal does not COMPILE, whereas a call-site guard is only as
 * complete as the sweep that placed it, and TD-406's sweep — which read call
 * sites — is the reason this brief exists. It also reads the way this module
 * already reads: `brainDir()` at the top honours `IGRIS_BRAIN_DIR`, and
 * `IGRIS_REPO_DIR` is its twin for the checkout half.
 *
 * Production (neither env var, no test context) always returns `allowed: true`
 * with the byte-identical `join(projectPath, ".claude", "settings.json")`.
 */
export function projectSettingsPath(
  projectPath: string,
): ProjectSettingsPathDecision {
  const decision = resolveCanonicalRoot(projectPath);
  if (!decision.allowed) {
    return {
      allowed: false,
      refusal: decision.reason,
      declaredRoot: decision.declaredRoot,
    };
  }
  return { allowed: true, path: join(decision.root, ".claude", "settings.json") };
}

/**
 * FR-195 (M2): absolute path to a project's session directory
 * `~/.igris/projects/<slug>/session/`. This is the on-disk home of the
 * per-instance LIVE files (`instances/<id>.md`), the legacy
 * `CURRENT_SESSION.md`, the `archive/` rollups, and `BLOCKERS.md`. Honors
 * IGRIS_BRAIN_DIR via brainDir() — the same sandbox seam the bash awaken
 * steps use (`~/.igris/projects/{project}/session/`).
 */
export function projectSessionDir(slug: string): string {
  return join(brainDir(), "projects", slug, "session");
}

/**
 * FR-195 (M2): absolute path to a project's session/instances directory —
 * `~/.igris/projects/<slug>/session/instances/`. `session register` writes
 * the LIVE per-instance file `instances/<instance_id>.md` here (SKILL.md
 * §3.7 step 2).
 */
export function projectSessionInstancesDir(slug: string): string {
  return join(projectSessionDir(slug), "instances");
}

/**
 * FR-195 (M2): absolute path to a project's session/archive directory —
 * `~/.igris/projects/<slug>/session/archive/`. The housekeeping sweep (H0–H3)
 * moves retired/superseded files here and rolls the >30d individual files into
 * `<YYYY-MM>.md` month digests (SKILL.md §3.8).
 */
export function projectSessionArchiveDir(slug: string): string {
  return join(projectSessionDir(slug), "archive");
}

/**
 * FR-195 (M2): absolute path to a project's BLOCKERS.md —
 * `~/.igris/projects/<slug>/session/BLOCKERS.md`. The `assess` verb reads this
 * for the active-blockers line of its digest (SKILL.md §4).
 */
export function projectBlockersPath(slug: string): string {
  return join(projectSessionDir(slug), "BLOCKERS.md");
}

/** Absolute path to `~/.igris/.install-source.json`. */
export function installSourcePath(): string {
  return join(brainDir(), ".install-source.json");
}

/**
 * BR-127: the record of the files that Igris copied to the skill folders, without
 * those that `shipped-skill-files.ts` already lists.
 */
export function skillRecordPath(): string {
  return join(brainDir(), ".skill-files");
}

/** Absolute path to the tarball cache root: `~/.igris/.cache/`. */
export function cacheDir(): string {
  return join(brainDir(), ".cache");
}

/** Absolute path to `~/.igris/USER.md`. */
export function userMdPath(): string {
  return join(brainDir(), "USER.md");
}

/** Absolute path to `~/.igris/config.json`. */
export function configJsonPath(): string {
  return join(brainDir(), "config.json");
}

/**
 * FR-122: absolute path to the runtime persona file `~/.igris/core/SOUL.md` —
 * the consumer-facing copy `gen_os_index.sh` parses into the OS index. The
 * persona applier writes the operator's chosen persona here. Honors
 * IGRIS_BRAIN_DIR via brainDir() (the test-sandbox seam every helper uses).
 */
export function soulMdPath(): string {
  return join(brainDir(), "core", "SOUL.md");
}

/**
 * FR-122: absolute path to a persona TEMPLATE in the runtime core —
 * `~/.igris/core/SOUL.<name>.md` (e.g. `SOUL.professional.md`). These are the
 * shipped persona presets the applier copies over {@link soulMdPath}. Honors
 * IGRIS_BRAIN_DIR.
 */
export function soulTemplatePath(name: string): string {
  return join(brainDir(), "core", `SOUL.${name}.md`);
}

/**
 * FR-165 (FR-160 epic): absolute path to `~/.igris/secrets.env` — the SINGLE
 * source of real MCP secrets. chmod 600, gitignored (lives OUTSIDE the repo).
 * Honors IGRIS_BRAIN_DIR (the test-sandbox seam every other helper uses).
 *
 * The loadout overlay stores only `${VAR}` indirection refs; the actual
 * literal a Codex compile resolves at FR-164 projection time is read from
 * this file. claude/gemini/opencode never read it (they resolve the ref +
 * inherit exported env at launch).
 */
export function secretsEnvPath(): string {
  return join(brainDir(), "secrets.env");
}

/**
 * Absolute path to `~/.claude.json` — Claude Code's per-user config FILE.
 *
 * NOTE: this is `~/.claude.json` (a file), NOT `~/.claude/settings.json`.
 * It carries the `mcpServers` map that registers MCP servers for Claude
 * Code. TD-168 upserts the `igris-brain` entry into that map.
 */
export function claudeJsonPath(): string {
  return join(homedir(), ".claude.json");
}

/**
 * Absolute path to the bundled brain-mcp-server entrypoint shipped inside
 * the CLI npm package: `cli/dist/brain-mcp-server/dist/index.js`.
 *
 * Resolved by walking up two levels from this module's directory to the
 * `cli/` package root, then into `dist/brain-mcp-server/dist/index.js`:
 *   compiled: cli/dist/lib/paths.js → ../.. = cli/ → cli/dist/brain-mcp-server/...
 *   source:   cli/src/lib/paths.ts  → ../.. = cli/ → cli/dist/brain-mcp-server/...
 *
 * Both contexts resolve to the SAME real bundled location — the path the
 * `copy-templates.sh` bundling stage (TD-168) stages. Anchoring on `cli/`
 * rather than the module's parent makes the resolution correct under
 * vitest (which runs `src/`) as well as in the published package (`dist/`).
 * Same `dirname(fileURLToPath(import.meta.url))` idiom as
 * `init.ts#templateRoot()`.
 */
export function bundledMcpEntryPath(): string {
  const here = dirname(fileURLToPath(import.meta.url)); // cli/dist/lib or cli/src/lib
  return join(here, "..", "..", "dist", "brain-mcp-server", "dist", "index.js");
}

/**
 * FR-240: absolute path to the bundled brain's compiled ROOT —
 * `cli/dist/brain-mcp-server/dist/`.
 *
 * Same walk-up idiom (and therefore the same source/compiled duality) as
 * {@link bundledMcpEntryPath}.
 *
 * WHY THE ROOT AND NOT THE `engine/` DIR. FR-238 only ever imported
 * `engine/components/edges/whole-graph.js`, so {@link bundledBrainEngineDir}
 * was anchored one level too deep to be reusable. FR-240's pure read layer puts
 * two of its three modules under `dist/tools/`, which is OUTSIDE `dist/engine/`
 * — so the resolver is anchored here and every consumer supplies its own
 * relative path.
 *
 * MAINTAINING contract: this is a PATH-LITERAL dependency on a build artifact.
 * A change to `copy-templates.sh`'s staging layout or to the brain's compiled
 * tree MUST re-point this helper and `brain-bridge.ts` together, or the bridge
 * degrades silently to `null` (R2).
 */
export function bundledBrainDistRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url)); // cli/dist/lib or cli/src/lib
  return join(here, "..", "..", "dist", "brain-mcp-server", "dist");
}

/**
 * FR-238: absolute path to the bundled brain ENGINE directory —
 * `cli/dist/brain-mcp-server/dist/engine/`.
 *
 * Retained as a NAMED sub-path of {@link bundledBrainDistRoot} rather than a
 * second walk-up: two independent literals for one location is exactly the
 * drift the MAINTAINING row warns about.
 */
export function bundledBrainEngineDir(): string {
  return join(bundledBrainDistRoot(), "engine");
}

/**
 * FR-240: absolute path to the bundled brain's VENDORED `node_modules` —
 * `cli/dist/brain-mcp-server/node_modules/`.
 *
 * `sqlite-vec` and `@huggingface/transformers` are PRODUCTION dependencies of
 * `brain-mcp-server`, so they live here rather than in the CLI's own tree. This
 * is the one directory `cli/package.json` `files` EXCLUDES from the published
 * tarball; `scripts/postinstall.mjs` restores it on a consumer machine. A
 * dashboard reaching for the vector arm before that postinstall has run must
 * therefore degrade, not throw.
 */
export function bundledBrainNodeModulesDir(): string {
  const here = dirname(fileURLToPath(import.meta.url)); // cli/dist/lib or cli/src/lib
  return join(here, "..", "..", "dist", "brain-mcp-server", "node_modules");
}

/**
 * FR-238: absolute path to the built dashboard bundle root —
 * `cli/dist/dashboard/`.
 *
 * Resolved by the same walk-up idiom as {@link bundledMcpEntryPath}, which is
 * exactly why it survives a global install: `dirname(fileURLToPath(
 * import.meta.url))` resolves through a symlinked npm bin to the real package
 * directory, so `npm i -g` and a repo checkout both land on the real
 * `dist/dashboard/` (R1).
 */
export function dashboardBundleDir(): string {
  const here = dirname(fileURLToPath(import.meta.url)); // cli/dist/lib or cli/src/lib
  return join(here, "..", "..", "dist", "dashboard");
}

/**
 * FR-238: absolute path to the single-instance lockfile
 * `~/.igris/dashboard.lock`. Honors IGRIS_BRAIN_DIR via brainDir() — the same
 * sandbox seam every other helper uses, so the bats/vitest suites can exercise
 * double-invocation without touching the operator's real lock.
 */
export function dashboardLockPath(): string {
  return join(brainDir(), "dashboard.lock");
}

/**
 * FR-162 (FR-160 epic): absolute path to Gemini's settings file:
 * `~/.gemini/settings.json` (carries the `mcpServers` map). Staged here for
 * FR-164's compile-time MCP projection; `add-mcp` itself writes only the
 * overlay, never a live harness config.
 */
export function geminiSettingsPath(): string {
  return join(homedir(), ".gemini", "settings.json");
}

/**
 * FR-179: absolute path to Antigravity's MCP config:
 * `~/.gemini/config/mcp_config.json` (carries the `mcpServers` map). R1 RESOLVED
 * (2026-06-11, live `agy` marker test): antigravity reads MCP EXCLUSIVELY from
 * this file — a DISTINCT file from the `~/.gemini/settings.json` gemini writes
 * (`geminiSettingsPath`). The entry SHAPE is byte-identical to gemini's
 * (no `type`, `{command,args,env}`, map key `mcpServers`); only the path differs.
 */
export function antigravityMcpConfigPath(): string {
  return join(homedir(), ".gemini", "config", "mcp_config.json");
}

/**
 * FR-181: absolute path to Antigravity's hook config:
 * `~/.gemini/config/hooks.json` (gemini-cli hook format
 * `{hooks:{<Event>:[{matcher,hooks:[{type:"command",command}]}]}}`). This is the
 * TRIGGER path antigravity reads at launch — a DISTINCT file from the
 * `~/.gemini/config/mcp_config.json` MCP config in the same dir (both
 * benign-create the shared `~/.gemini/config/` dir). NOTE: antigravity's own UI
 * writes to `~/.gemini/antigravity-cli/hooks.json`, but triggers fire from THIS
 * config file (antigravity-cli#49) — so Igris writes here.
 */
export function antigravityHooksConfigPath(): string {
  return join(homedir(), ".gemini", "config", "hooks.json");
}

/**
 * FR-179 (R2): the native skills-loader directory Antigravity reads —
 * `~/.gemini/antigravity-cli/skills`. R2 RESOLVED (2026-06-11, live test):
 * antigravity loads skills from this exact path but does NOT self-create the
 * `skills → ~/.agents/skills` symlink (removing it + relaunch did not recreate
 * it). So `igris install` MUST create this as a PARENT-dir symlink pointing at
 * `agentsSkillsDirPath()` (FR-179 Phase C / `linkAntigravitySkills`).
 */
export function antigravitySkillsLinkPath(): string {
  return join(homedir(), ".gemini", "antigravity-cli", "skills");
}

/**
 * FR-179 (R2): the cross-CLI shared skills directory `~/.agents/skills` — the
 * target the antigravity skills parent symlink points at. Skill ITEMS are
 * projected here by the existing `agents/symlink` surface target (rides
 * gemini/codex), so the one parent symlink covers every current + future skill
 * with zero per-item work.
 */
export function agentsSkillsDirPath(): string {
  return join(homedir(), ".agents", "skills");
}

/**
 * FR-162: absolute path to Codex's config: `~/.codex/config.toml` (carries
 * `[mcp_servers.*]` tables). Staged for FR-164; unused by `add-mcp`.
 */
export function codexConfigTomlPath(): string {
  return join(homedir(), ".codex", "config.toml");
}

/**
 * FR-162: absolute path to OpenCode's config: `~/.config/opencode/opencode.json`
 * (carries the `mcp` map). Staged for FR-164; unused by `add-mcp`.
 */
export function opencodeConfigPath(): string {
  return join(homedir(), ".config", "opencode", "opencode.json");
}

// ---------------------------------------------------------------------------
// FR-212b / FR-184: the no-prompt TRUST-GRANT config files. These are DISTINCT
// from the MCP-server-REGISTRATION files above (where the `igris-brain` launch
// spec lives): a harness's no-prompt grant for the brain's tools lives in a
// SEPARATE surface (Claude/Antigravity = a permissions allow-list; Codex/Gemini
// = a per-folder trust map). Live-probed grammar (2026-06-26).
// ---------------------------------------------------------------------------

/**
 * FR-212b: USER-level Claude Code settings: `~/.claude/settings.json` (carries
 * `permissions.allow[]`). DISTINCT from `claudeJsonPath()` (`~/.claude.json`,
 * where the MCP server ENTRY lives). The no-prompt grant for the brain is the
 * wildcard `mcp__igris-brain__*` appended to `permissions.allow` here
 * (live-verified shape). NOTE: this is the USER settings file, NOT a project's
 * `.claude/settings.json` (`projectSettingsPath`).
 */
export function claudeUserSettingsPath(): string {
  return join(homedir(), ".claude", "settings.json");
}

/**
 * FR-212b: Antigravity's USER settings: `~/.gemini/antigravity-cli/settings.json`
 * (carries `permissions.allow[]`). DISTINCT from `antigravityMcpConfigPath()`
 * (the MCP server config) and `antigravityHooksConfigPath()` (hooks). The
 * no-prompt grant for the brain is the wildcard `mcp(igris-brain/*)` appended to
 * `permissions.allow` here (live-verified: the live file enumerates 19 per-tool
 * `mcp(igris-brain/<tool>)` entries; the wildcard is the single-grant form).
 */
export function antigravitySettingsPath(): string {
  return join(homedir(), ".gemini", "antigravity-cli", "settings.json");
}

/**
 * FR-212b / FR-184: Gemini-CLI's per-folder trust map:
 * `~/.gemini/trustedFolders.json` (`{ "<abs-folder>": "TRUST_FOLDER" }`).
 * Gemini-CLI's no-prompt grant is FOLDER-scoped, not server-scoped (the FR-184
 * exception) — a trusted folder auto-approves MCP tool calls for sessions
 * rooted there. Live-verified shape.
 */
export function geminiTrustedFoldersPath(): string {
  return join(homedir(), ".gemini", "trustedFolders.json");
}

/**
 * FR-162: absolute path to the vendored-bundle dir for a loadout MCP server:
 * `~/.igris/loadout/mcp_servers/<name>/`. Declared now for FR-167 (`--from`
 * bundle vendoring) parity with `loadoutSkillDirPath`; FR-162 (inline
 * command-ref) does NOT vendor, so this is unused by `runAddMcp` but reserved
 * under the L-517 typed-subfolder layout. Honors IGRIS_BRAIN_DIR via
 * `loadoutDirPath()` (same env-sandbox seam as `loadoutSkillDirPath`).
 */
export function loadoutMcpDirPath(name: string): string {
  return join(loadoutDirPath(), "mcp_servers", name);
}
