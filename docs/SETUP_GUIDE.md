# Igris AI Setup Guide

Complete guide to setting up Igris AI v7.0 in your project.

---

## Prerequisites

Before you begin, ensure you have:

- **Git** - Version control system
- **Claude Code** - Claude Code CLI installed and configured
- **Python 3** - For JSON manipulation and utilities (usually pre-installed on Mac/Linux)
- **Bash** - Shell environment (Mac/Linux/WSL on Windows)
- **sqlite3** - For brain database operations (usually pre-installed)
- **Node.js `>=22.0.0 <23.0.0 || >=24.0.0 <27.0.0`** - REQUIRED (not optional: the `igris` CLI itself is a Node program). `better-sqlite3` publishes no prebuild outside this range, so another Node cannot install the package without a C++ toolchain. Measured 2026-09-08 in stock `node:<major>-bookworm-slim` containers on arm64 and x64; note the pass set is not contiguous — Node 23 has no prebuild.

---

## Installation

Igris AI v7.0 uses a single brain-based install. The centralized brain lives at `~/.igris/`, and every surface (skills, agents, MCP, hooks) is **global** (FR-212c/d): the universal skill store, the global harness agent/MCP dirs, and the one global `~/.claude/settings.json` hooks block. `igris install <path>` is **register-only**: it registers the project with the brain (so the global hooks apply) and writes no files into the project repo. After a core update, `igris refresh` copies the skills to the harness folders again (TD-511), and `igris harness compile`, run in an Igris checkout, writes the agent files; every registered project sees the change immediately.

```bash
# Step 1: Install the CLI globally from npm
npm install -g igris-ai

# Step 2: Initialize the brain
igris init

# Step 3: Install into your project
cd /path/to/your-project/
igris install .
```

**What this does:**
- Bootstraps the centralized brain at `~/.igris/` (SQLite database with FTS5 search, agents, skills, prompts)
- Registers the bundled `igris-brain` MCP server into the supported harness configs: Claude Code → `~/.claude.json`, OpenCode → `~/.config/opencode/opencode.json`, Codex → `~/.codex/config.toml`, Antigravity → `~/.gemini/config/mcp_config.json`, and Cursor → `~/.cursor/mcp.json`.
- First-class harnesses — Igris's gates run natively there: Claude Code, OpenCode, Antigravity. Bridge harnesses — brain, skills and MCP reach them, and agents too where the harness has a static-agent surface (Cursor has none; it reads the canonical agent files in-process instead); only the gates soften to advisories: Codex, Cursor. The tier derives from `harnesses.<id>.hooks.supported` in `harness-manifest.json` — see [Harness tiers](multi-cli.md#harness-tiers) for the definition and the one-line command that re-derives the membership.
- **Projects every surface GLOBALLY at `igris init`** (FR-212c/d): skills via the pinned `skills` CLI into the universal store (`~/.claude/skills` + `~/.agents/skills`); agents into the global harness agent dirs; the canonical Igris hooks block merged ONCE into the GLOBAL `~/.claude/settings.json`. The same write sets Claude Code's commit/PR `attribution` off (`{"commit": "", "pr": "", "sessionUrl": false}`, TD-470) — only when that file has no `attribution` and no `includeCoAuthoredBy` of yours; a project's own `.claude/settings.json` `attribution` still wins by Claude's precedence, and setting your own `attribution` in either file is the opt-out (`igris update` applies it to existing machines)
- **Installs the git-level gates into your project (FR-243):** `igris install` step 7b symlinks `.git/hooks/pre-commit` and `.git/hooks/commit-msg` to `~/.igris/core/git-hooks/<name>` (landed by `igris init` / `igris refresh`). These are GIT hooks — the conventional-commit summary length, the no-AI-signature gate (TD-470), the acceptance-criteria and agent-event gates on closing commits, the PI-004 phase guard, and the `gitleaks` secret scan — distinct from the HARNESS hooks above. After its gates pass, `commit-msg` also adds a `Closed-on: <branch>` line to the message of a closing commit (FR-278). A pre-existing hook of your own is backed up as `<hook>.pre-igris.bak.<epoch>` first; with `core.hooksPath` set (husky / lefthook) nothing is written and the command tells you to add the two files to that pipeline. Opt out with `igris install . --no-git-hooks`. **Prerequisite for the secret scan:** `gitleaks` on PATH (`brew install gitleaks`) — without it the hook still runs but prints a `SECRET SCAN DISARMED` box on every commit and `igris doctor` reports `secret-scan-disarmed` until it is installed.
- Registers the project in the brain so it shows up in `/ops` and cross-project queries — this registration is what de-no-ops the global hooks for the project (the `_gate.sh` registration gate)

> **`igris install <path>` is REGISTER-ONLY (FR-212d):** it writes NO per-project
> `.claude/` symlink layer, NO per-project `settings.json`, and NO `.igris_version`
> marker. Those were retired — every surface projects globally at `igris init`.
> `install` just registers the project path with the brain (so the global hooks
> apply) + writes `installed_features.json` for upgrade detection.

> **Restart your harness(es) after `igris init`** so they pick up the newly registered `igris-brain` MCP server. The brain tools are not available until the harness reloads its config (e.g. Claude Code reloads `~/.claude.json`).

Project state (sessions, briefs, plans, generated context docs) lives under `~/.igris/projects/<slug>/` — **not** in the project repo. FR-212d made `igris install` register-only: it writes **no files into the project repo** (FR-191 zero-config already removed the `CLAUDE.md` render; FR-212d removed the `.claude/` symlink layer + `.igris_version`).

### Onboarding (`/setup` and `igris configure`)

A fresh install is deliberately **zero-config**: no persona override, no VPS, and both LLM-extraction engines (perception + subconscious) **OFF**.

The guided path is the **`/setup`** skill. On a fresh brain, `/boot` shows a one-time Welcome and points you into `/setup`, which teaches the register → hunt → rest loop with a consented, repo-safe first `/ground`. Run `/setup` again any time later and it becomes a **re-runnable settings editor** (and can re-play the tour). Under the hood `/setup`'s reconfigure path shells the `igris configure` verb described below — so you can also run that verb directly:

```bash
igris configure
```

It walks you through five things, **seeding every prompt from your current state** (press Enter to keep the current value):

1. **Identity** — your name + email (written to `~/.igris/USER.md`).
2. **Persona** — pick a shipped SOUL preset:
   - `character` — the battle-ready, evolution-style Igris voice (the shipped default).
   - `professional` — a dry, neutral, matter-of-fact register.

   The chosen preset is copied over `~/.igris/core/SOUL.md`. Every preset carries the required `layer/tier/scope/summary` frontmatter, so the OS-index generator stays valid.
3. **Remote brain (VPS)** — **by address presence**: enter a URL to enable cross-machine sync, or leave it **blank to disable** it. A non-local `http://` URL is **refused** (your `api_key` would travel in cleartext) unless you set `IGRIS_ALLOW_INSECURE_SYNC=1`; use `https://` instead. The `api_key` is stored in `~/.igris/config.json`, which is always chmod-tightened to `600`. Before you enter the URL, the prompt discloses exactly what egresses to the VPS; local filesystem paths are relativized before any row leaves your machine. Full disclosure: [`docs/reference/sync-egress-manifest.md`](reference/sync-egress-manifest.md).
4. **Cognition toggles** — turn perception and/or subconscious ON or OFF. These write the nested `cognition.perception.enabled` / `cognition.subconscious.enabled` keys in `config.json`.
5. **Preferences** — addressing (how Igris refers to you), notification style, and the auto-approve effort threshold, all written to the `## Preferences` block of `~/.igris/USER.md`.

**Flags:**

| Flag | Effect |
|------|--------|
| `--persona <name>` | Apply a persona preset directly; skips the persona prompt. |
| `--skip-remote` | Skip the VPS prompt; leave `remote_brain` unchanged. |
| `--dry-run` | Print the plan of would-be writes and exit — writes nothing. |
| `-y, --yes` | Keep the current values; skip all prompts. A `--yes` run is a **no-op on values** (nothing is reset to a default). |

`igris configure` requires `igris init` to have run first (it dials an existing install — it does not create `config.json`).

You can also pick a persona at install time:

```bash
igris init --persona professional
```

> **Note on `igris refresh`:** a refresh re-fetches `~/.igris/core/` (where `SOUL.md` lives) but preserves your `config.json` toggles. Because the active persona is written under `core/SOUL.md`, **re-run `igris configure --persona <name>`** after a refresh if you want to keep a non-default persona.

### Upgrading the brain core (`igris init --upgrade` / `igris refresh`)

Both verbs stage a fresh `core/` beside the live one and promote it with ONE
rename, keeping exactly one `core.bak.<ts>` for recovery (older backups are
pruned). Since BR-103 they share three rules:

- **The recorded source decides.** With no `--from-source` / `--channel`, the
  source is what `~/.igris/.install-source.json` records: a from-source machine
  re-copies from that checkout (zero network); a release-channel machine
  re-resolves the SAME tag. Changing the source is a channel switch and asks
  for confirmation (`--yes` accepts). Note the release pin: a `release` record
  is pinned to its recorded tag on `igris refresh` — new core content (the
  FR-243 git hooks, for example) reaches a released machine at the next tag,
  only by naming it: `igris refresh --channel <new-tag>` or `igris init
  --upgrade --channel <new-tag>` — a bare `init --upgrade` re-resolves the
  recorded tag exactly as `refresh` does, since both share one resolver (O-3,
  follow-up brief).
- **A real interruption refuses, before anything is written.** `core.new.*`
  staging residue (a run that died mid-stage) → refuse; clear it with
  `--wipe-orphans`, which removes staging residue only and never a backup —
  and if the wipe uncovers the next shape below, it refuses on that too. A
  `core.bak.*` with NO `core/` (a swap that died between its two renames) →
  refuse and print the restore command (`mv <bak> ~/.igris/core`); the verb
  never restores or deletes a backup for you. A retained backup beside a
  healthy `core/` is the normal state and proceeds silently.
- **Runtime-only files survive.** `~/.igris/core/harness-manifest.json` is
  regenerated from the source root on every swap; `docs/component-manifest.md`
  is carried over; any other file that only the prior core had is reported
  under `--verbose` and NOT carried (an upgrade may mean to remove it).

### Verify Installation

```bash
# FR-212d: surfaces project GLOBALLY (not into the project repo). Confirm the
# global skills store + the global hooks block + the brain MCP registration:
ls -la ~/.claude/skills/        # skills via the `skills` CLI delegate (claude)
ls -la ~/.agents/skills/        # the cross-CLI universal store (every skills-target harness EXCEPT claude)
cat ~/.claude/settings.json     # the ONE global Igris hooks block (FR-212c)
igris doctor                    # registry + brain-MCP + drift health

# FR-243: the git-level gates. Both should be symlinks into ~/.igris/core/git-hooks/
ls -l .git/hooks/pre-commit .git/hooks/commit-msg
# Every commit prints one layers line — read it once. A healthy consumer repo:
#   [pre-commit] layers: phase-guard=off (no brain db) secret-scan=active (gitleaks defaults) repo-validators=n/a (not the igris-ai checkout)
# `secret-scan=DISARMED (gitleaks not installed)` means commits are NOT being
# scanned for credentials: `brew install gitleaks`. `igris doctor` shows the
# same two facts as `git-hooks-missing` (per project) / `secret-scan-disarmed`.

# The project repo gets NO Igris files inside the working tree (register-only
# install): no .claude/ symlink layer, no settings.json, no .igris_version, no
# CLAUDE.md — only the two .git/hooks/ symlinks above, which git never commits.

# Brain-side state (outside the project repo) lives under:
# ~/.igris/projects/<slug>/
# ├── session/            # Session tracking
# ├── briefs/             # Local brief cache (briefs live in the brain DB)
# ├── plans/              # Architect plans
# └── context/            # Generated architecture docs (from /document)
# ├── installed_features.json   # content hashes for `igris update` detection
```

### Check Brain Health (Brain-First Only)

```bash
# Verify brain is installed
ls ~/.igris/

# Check database integrity
sqlite3 ~/.igris/memory/knowledge.db "PRAGMA integrity_check; PRAGMA journal_mode;"

# List registered projects
sqlite3 ~/.igris/memory/knowledge.db "SELECT slug, path, status FROM projects;"
```

### Verify the brain MCP is registered

```bash
# Confirm the igris-brain MCP entry exists in ~/.claude.json
python3 -c "import json; print(json.load(open('$HOME/.claude.json'))['mcpServers']['igris-brain'])"

# Or let doctor check it for you (reports the `mcp-unregistered` drift
# class if the entry is missing or points at a deleted file):
igris doctor
```

If `igris doctor` reports `mcp-unregistered`, run `igris doctor --fix` to
register it, then restart Claude Code.

### After you change Node

The brain uses a native module, `better-sqlite3`, that works only with the Node ABI
it was built for. `igris init` registers the brain with the absolute path of a Node
that loads the module and records it as `brain_node` in `~/.igris/config.json`. If
that Node is gone, cannot be run or has another ABI, `igris doctor` reports
`brain-node-mismatch`.
Run `igris doctor --fix`, then restart your harness. It keeps a brain that you
registered with `--dev`; `igris init --upgrade` without `--dev` does not.

If the Node on your PATH cannot load the module, each `igris` command that does work
prints one line that names both ABIs, the folder and the fix.

**What `--fix` does and does not do (BR-103).** It runs every repair in
dependency order, each isolated, and prints a per-fix outcome table
(`| class | target | action | outcome | now |`; `now` is a live re-probe and
drives the exit code). It records a missing `bridge-missing` harness in
`config.json#cli_targets`, backfills the brain MCP, re-merges the global hooks,
installs the per-project git hooks, links the antigravity skills dir and
chmods secret files. It **never replaces `~/.igris/core/`** — the one
exception is `brain-core-missing` (an ABSENT or empty core), which runs
`igris refresh` from the recorded source after a live re-check. Upgrading the
core is your call: see the subsection above.

---

## The Brain MCP Server

The `igris-brain` MCP (Model Context Protocol) server provides the brain
tools — persistent memory, brief management, cross-project intelligence —
to every harness Igris supports. Claude Code, OpenCode and Antigravity are
first-class (the gates run natively); Codex and Cursor are bridge
harnesses (the gates soften to advisories, while brain, skills and MCP still
reach them — as do agents, on the harnesses with a static-agent surface). See
[Harness tiers](multi-cli.md#harness-tiers).

**It ships inside the `igris-ai` npm package and registers itself
automatically.** `npm install -g igris-ai` bundles a pre-built
brain-mcp-server, and `igris init` adds the `igris-brain`
entry to the supported MCP config files (`~/.claude.json`,
`~/.config/opencode/opencode.json`, `~/.codex/config.toml`,
`~/.gemini/config/mcp_config.json` for
Antigravity, and `~/.cursor/mcp.json`). There is no separate
clone-build-configure step.

**Restart Claude Code** after `igris init` so it picks up the new MCP
server.

### Native dependencies (built at install time)

The brain MCP relies on native modules (`better-sqlite3`, `sqlite-vec`)
whose compiled binaries must match your machine's OS and architecture — so
the `igris-ai` package does **not** ship them pre-built. A `postinstall`
step builds them on your machine immediately after `npm install -g igris-ai`.
Watch the install output for these lines:

```
igris-ai: installing igris-brain MCP dependencies...
igris-ai: igris-brain MCP dependencies ready.
```

**Verify after install** that the dependencies landed:

```bash
ls "$(npm root -g)/igris-ai/dist/brain-mcp-server/node_modules/@modelcontextprotocol/sdk" >/dev/null 2>&1 \
  && echo "brain MCP dependencies OK" \
  || echo "brain MCP dependencies MISSING — see Troubleshooting"
```

If the install instead printed a `WARNING: igris-brain MCP dependency
install did not complete` block, or the check above reports `MISSING`, the
brain MCP will fail to spawn — see [Brain MCP fails to spawn](#issue-brain-mcp-fails-to-spawn-err_module_not_found)
in Troubleshooting for the one-command fix.

### Degraded mode (vector search)

The MCP's vector-search feature depends on `@huggingface/transformers`, a
heavyweight optional dependency (ONNX runtime). It is listed under
`optionalDependencies`, so if `npm install -g igris-ai` cannot build it on
your platform, the install still succeeds and the MCP still boots — only
semantic/vector search degrades to FTS5 keyword search. Briefs, memory,
sessions, tasks, and sync are unaffected.

### Contributors (developing Igris itself)

If you are working on the Igris source and want Claude Code to use your
working clone's MCP rather than the bundled copy:

```bash
igris init --upgrade --dev --from-source /path/to/igris-ai
```

`--dev` registers `<clone>/brain-mcp-server/dist/index.js` so your
edit-rebuild-test loop is not broken by a repoint to the stale bundled
copy. `--dev` requires `--from-source`.

A per-project `igris install <path>` never re-points a registration that
already points at an existing bundle — even when run from a scratch build or
`npx tsx cli/src/index.ts` (TD-455). It registers only when the entry is
absent or its bundle path no longer exists (backup at
`~/.claude.json.igris.bak`, old → new reported); otherwise it prints
`igris-brain MCP kept -> <existing>` and leaves the file byte-identical. If the
registered command cannot start the brain, it prints one line that says so (TD-512).
Re-pointing is `igris init --upgrade` (`--dev` for a clone).

### Sandboxing the brain — the env seams

Anything that boots the brain server outside your real `~/.igris` — a test, a
build step, a maintenance script — must point it at a throwaway tree, or it
opens **and migrates** the live `~/.igris/memory/knowledge.db`. The server
resolves its DB through ONE function, `brain-mcp-server/src/db.ts#resolveDbPath(explicit?)`,
highest tier first (empty strings fall through to the next tier):

1. **explicit path** — CLI verbs (`cli/src/lib/paths.ts#brainDbPath`) and
   maintenance scripts (`--db`) pass one; env vars never move it.
2. **`IGRIS_DB_PATH`** — full-path override for a process that passes none
   (the standalone `dist/index.js` boot, `brain-mcp-server/scripts/*`).
3. **`IGRIS_BRAIN_DIR`** → `<dir>/memory/knowledge.db`.
4. **default** — `~/.igris/memory/knowledge.db`, with `os.homedir()` read at
   call time.

**A sandbox sets `IGRIS_BRAIN_DIR`.** It is the one seam that moves everything
together: the CLI helpers' brain root, the server's DB (tier 3), its pidfile
registry (`brain-mcp-server/src/stdio-lifecycle.ts#pidsDir`: `IGRIS_PIDS_DIR` >
`IGRIS_BRAIN_DIR/brain-mcp-server.pids` > `~/.igris/brain-mcp-server.pids`) and,
since TD-414, the brief/session projection root
(`brain-mcp-server/src/engine/components/cache/handlers.ts#cacheRoot`:
`<dir>/projects/` > `~/.igris/projects/`, read at call time) — so a sandboxed
brain never projects brief files into your real `~/.igris/projects/`.
Create `<dir>/memory/` first — better-sqlite3 creates the DB file, never its
parent directory, and a missing parent crashes the boot.

`IGRIS_DB_PATH` is a server/scripts override only. CLI verbs and the dashboard
IGNORE it by design (the FR-241 poison fence:
`cli/src/__tests__/dashboard-triage-endpoint.test.ts` asserts that a poison
value does not move their writes); never add it to `paths.ts`.

Neither seam moves `os.homedir()`: anything that reads `~/.claude.json` or
`~/.igris/config.json` still sees your real home. A hermetic spawn sets a fake
`HOME` as well (tier 4 follows it).

The server prints the DB it opened on boot — `[brain] db: <path>` on stderr.
`cli/scripts/smoke-bundled-mcp.sh` (run by `cd cli && npm run build` and by
the publish workflow) sets tiers 2 and 3 to a `mktemp` sandbox, parses that
line, and fails the build unless the path is inside the sandbox and the sandbox
DB exists non-empty; `cli/tests/integration/build-smoke-sandbox.bats` proves it against
a decoy brain under a fake `HOME`. Before TD-426 the build booted the bundle
against the live brain and applied whatever migration was pending (instances
v3 on 2026-08-26, v4 on 2026-08-27).

Model-cache location for the embeddings backend after a rebuild: TD-429.

---

## Configuration

### Generate Architecture Documentation

After installation, generate project-specific documentation:

```
/document architecture
```

This will:
1. Scan your project structure
2. Ask clarifying questions about your architecture
3. Generate documentation files in `~/.igris/projects/{project}/context/`:
   - `architecture_map.md` - Architecture overview
   - `api_pattern.md` - API interaction patterns
   - `coding_guidelines.md` - Code style and conventions
   - `module_catalog.md` - Module inventory

### Generate Coding Guidelines

```
/ground analyze
```

This analyzes your codebase and generates project-specific coding guidelines.

---

## First Brief

### List Briefs

```
List all bugs
```

### Register a New Brief

```
/register bug "Memory leak in UserViewModel"
```

### Implement a Brief

```
/hunt BR-001
```

This activates the multi-agent workflow:
1. **ARCHITECT** plans the implementation
2. **FORGER** writes the code
3. **SENTINEL** runs tests
4. **WARDEN** reviews the changes
5. Commit and mark brief as Done

For a small or medium brief you can ask for the shorter route by name:

```
/do BR-001
```

The session builds the change, a fresh reviewer on another model checks it, and
the commit is merged into your local integration branch. Nothing is pushed to
that branch without your yes.

---

## Daily Workflow

### Morning: Check Status

```
/scan
```

This shows session status, active briefs, blockers, and recommendations.

### Register New Work

```
/register bug "Profile picture doesn't update after upload"
```

### Implement Work

```
# Ask for recommendations
What should I work on next?

# Implement the recommendation
/hunt BR-005
```

### End of Day

```
/rest
```

This archives the current session to `~/.igris/projects/{project}/session/archive/`.

---

## Available Commands

| Command | Purpose |
|---------|---------|
| `/scan` | System status report |
| `/boot` | Start/resume session |
| `/rest` | Pause/end session |
| `/register` | Create new brief |
| `/shape` | Decide and plan a brief before any code |
| `/hunt` | Implement a brief: plan, build, test, review, commit |
| `/do` | Shorter route for a small or medium brief: build, review, merge locally |
| `/archive` | Archive completed brief |
| `/document` | Documentation workflow |
| `/ground` | Generate coding guidelines |
| `/release` | Release preparation |
| `/ideate` | Feature brainstorming |
| `/audit` | Codebase audit |
| `/ops` | Cross-project command center: in-flight work, blockers, projects, and brain health |

---

## Troubleshooting

### Issue: "Igris AI not initialized"

**Solution:**
```bash
# Run the initialization (v7 CLI):
igris install .
```

### Issue: "Permission denied" when running scripts

**Solution:**
```bash
chmod +x scripts/*.sh
```

### Issue: Python not found

**Solution:**
```bash
# Mac:
brew install python3
# Ubuntu:
sudo apt-get install python3
```

### Issue: sqlite3 not found

**Solution:**
```bash
# Mac (usually pre-installed):
brew install sqlite3
# Ubuntu:
sudo apt-get install sqlite3
```

### Issue: Brain database corrupted

**Solution:**
```bash
# Check integrity
sqlite3 ~/.igris/memory/knowledge.db "PRAGMA integrity_check;"

# If corrupted, re-initialize
cd /path/to/igris-ai && igris init
```

### Issue: Brain MCP fails to spawn (`ERR_MODULE_NOT_FOUND`)

**Symptom:** The `igris-brain` MCP server does not connect in Claude Code.
Its MCP log shows:

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@modelcontextprotocol/sdk'
```

**Cause:** The brain MCP's native dependencies were never installed. This
happens when `npm install -g igris-ai` ran with install scripts disabled
(`--ignore-scripts`, or `npm config get ignore-scripts` returns `true`), so
the `postinstall` step that builds them was skipped.

**Solution:** Build the brain dependencies manually. The bundle lives at
`$(npm root -g)/igris-ai/dist/brain-mcp-server`:

```bash
cd "$(npm root -g)/igris-ai/dist/brain-mcp-server"
npm install --omit=dev
```

On Linux x64, run the install as
`ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm install --omit=dev`. Without the
variable, onnxruntime-node tries to download CUDA binaries from a URL that
now returns 404, and the install fails (BR-119).

If npm is configured to ignore scripts, the native modules still cannot
build — re-enable scripts first, then re-run the install above:

```bash
npm config set ignore-scripts false
```

Restart Claude Code once the install completes. To confirm the fix, re-run
the verification check from
[Native dependencies (built at install time)](#native-dependencies-built-at-install-time).

### Issue: Stack traces name `dist/…/*.js`, not `src/…/*.ts`

**Symptom:** An error from an npm-installed Igris names the compiled file, with
or without `node --enable-source-maps`:

- CLI: `at Module.validateSlug (…/igris-ai/dist/lib/slug.js:17:15)`
- Brain: `at Module.sanitizeFts5Query (…/igris-ai/dist/brain-mcp-server/dist/utils/fts5.js:32:27)`

**Cause:** The npm package ships no `.js.map` files. TD-444 (2026-09-06)
dropped the bundled brain's, and TD-520 (2026-12-17) dropped the CLI's own.
Version 7.4.0 and earlier still carry the CLI's. The maps pointed at a `src/`
folder that the package never shipped. They are still built: a repo checkout
has them, and so does the VPS (`scripts/igris_brain_deploy.sh` builds from
source).

**Solution:** Build the same version from its tag, then look the frame up in
the rebuilt map. The steps are the same for the CLI and the brain.

1. Build the tag:

   ```bash
   pkg="$(npm root -g)/igris-ai"
   version="$(node -p "require('$pkg/package.json').version")"
   git clone --branch "v$version" --depth 1 https://github.com/fiftynotai/igris-ai && cd igris-ai
   npm ci --ignore-scripts
   npx tsc -p cli && npx tsc -p brain-mcp-server
   ```

2. Find the rebuilt file for the one in your frame:

   | Installed file | Rebuilt file |
   |---|---|
   | `$pkg/dist/brain-mcp-server/dist/X` | `brain-mcp-server/dist/X` |
   | `$pkg/dist/X` (any other file) | `cli/dist/X` |

3. Check that the two files are the same. `cmp` must print nothing. If it
   prints a difference, the positions do not match and the lookup is wrong.

   ```bash
   cmp cli/dist/lib/slug.js "$pkg/dist/lib/slug.js"
   ```

4. Look up the line and column from the frame:

   ```bash
   node -e 'const [f,l,c]=process.argv.slice(1);const {SourceMap}=require("node:module");
   console.log(new SourceMap(JSON.parse(require("node:fs").readFileSync(f,"utf8"))).findOrigin(+l,+c))' \
     cli/dist/lib/slug.js.map 17 15
   ```

For the CLI frame above, on 7.4.0, this prints `fileName:
'../../src/lib/slug.ts'`, `lineNumber: 18` and `columnNumber: 11`. That is
`cli/src/lib/slug.ts:18`, the `throw` in `validateSlug`.

### Issue: Global surfaces stale after moving Igris AI repo or upgrading

FR-212d retired the per-project `.claude/` symlink layer — every surface
(skills/agents/MCP/hooks) is **global**. If the global skills/agents/hooks look
stale, re-project them:

**Solution:**
```bash
# Refresh the brain core and copy the skills to the harness folders
igris refresh

# Refresh the hooks (needs a registered project)
igris update --all

# Write the agent files (works only in an Igris checkout)
cd /path/to/igris-ai && igris harness compile

# Check only the skill copies against the core
igris loadout verify-skills
```

`igris install .` only registers the project with the brain (register-only) — it
does not recreate any surfaces.

---

## Next Steps

After setup:

1. **Restart your harness** (Claude Code, OpenCode, Antigravity, Codex, or Cursor) - so it picks up the bundled `igris-brain` MCP server registered by `igris init`
2. **Generate architecture docs** - Run `/document architecture`
3. **Analyze codebase** - Run `/migrate-analyze`
4. **Review generated briefs** - Run `List all briefs`
5. **Start implementing** - Run `/hunt BR-XXX`

---

## Getting Help

- **Documentation:** See `CONTRIBUTING.md` for contribution guidelines
- **Issues:** https://github.com/fiftynotai/igris-ai/issues
- **Discussions:** https://github.com/fiftynotai/igris-ai/discussions

---

**Setup complete! You're ready to use Igris AI v7.0.**
