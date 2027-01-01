# IGRIS

they resume your chat — IGRIS resumes your work.

Igris is the engineering OS for AI coding agents: cross-harness work-state
handoff, enforcement-as-code, and one brain across every harness. The npm
package is published as [`igris-ai`](https://www.npmjs.com/package/igris-ai);
the binary command is `igris`.

## Install

```bash
npm install -g igris-ai
igris init
cd /path/to/your-project && igris install .
```

`igris init` bootstraps the centralized brain at `~/.igris/`, registers the
bundled `igris-brain` MCP server, and projects the global skills, agents, MCP,
and hook surfaces. `igris install .` is register-only: it records the project in
the brain so those global surfaces apply, without copying Igris files into your
repo.

First-class harnesses — Igris's gates run natively there: Claude Code, OpenCode,
Antigravity. Bridge harnesses — brain, skills and MCP reach them, and agents too
where the harness has a static-agent surface (Cursor has none; it reads the
canonical agent files in-process instead); only the gates soften to advisories:
Codex, Cursor. The tier is
derived from `harnesses.<id>.hooks.supported` in the harness descriptor:
[Harness tiers](https://github.com/fiftynotai/igris-ai/blob/main/docs/multi-cli.md#harness-tiers).

## Why Igris

You can get pieces of this elsewhere: specs, shared rule files, memory tools,
and checkpoint notes. Igris is for the failure mode where pieces are not enough:
multiple harnesses, multiple sessions, mid-workflow interruption, write
enforcement, stale claims, crash recovery, cross-project memory, and sync all
need one lifecycle.

The launch-facing README, proof storyboard, and substitution comparison live in
the monorepo:

- [Project README](https://github.com/fiftynotai/igris-ai#readme)
- [Substitution comparison](https://github.com/fiftynotai/igris-ai/blob/main/docs/substitution.md)
- [Launch assets](https://github.com/fiftynotai/igris-ai/tree/main/docs/images/launch)

## Contributor note

Source lives at `cli/` in the
[`fiftynotai/igris-ai`](https://github.com/fiftynotai/igris-ai) monorepo. The
sections below are for contributors working on the CLI source.

## End-user quick reference

| Verb | What it does |
|---|---|
| `igris init` | Bootstrap `~/.igris/` (or upgrade an existing install) |
| `igris configure` | Re-runnable settings editor for an existing install (persona, identity, VPS, cognition toggles, `USER.md` prefs). The `/setup` skill wraps it as guided onboarding + reconfigure |
| `igris refresh` | Re-fetch `~/.igris/core/` from the configured channel and copy its skills to the harness folders; exits 1 if a copy does not match, or if a harness skill folder is a link to the core skills |
| `igris install <path>` | Register a project with the brain; no repo-local surfaces are copied |
| `igris update [--all\|--slug X\|--self] [--dry-run]` | Update materialized layer |
| `igris register-project [path]` | Write the brain registry row only |
| `igris add <skill\|agent\|mcp\|hook> [name]` | One-step add of a surface — materialize, project to every harness that exposes that surface (skills and MCP reach all of them; agents reach the ones whose descriptor declares an `agents` block; hooks reach the ones whose descriptor sets `hooks.supported: true` — block presence is NOT the hook test, every harness declares a `hooks` block), verify drift-clean |
| `igris remove <skill\|agent\|mcp\|hook> [name]` | Symmetric inverse of `add` — un-project from every harness the surface reached and verify absent |
| `igris harness <compile\|check>` | Regenerate or drift-check the per-harness agent-prompt projections |
| `igris loadout <action>` | Register Layer-2 personal customizations into the overlay (superseded by `igris add`) |
| `igris sync <code\|data\|all\|status>` | Push code/data to the VPS brain |
| `igris export <project> [--tier core\|standard\|full] [--since <date>]` | Serialize one project's brain slice into a portable `<slug>.igris-pack.tar.gz` (the handoff PRODUCER) |
| `igris import <bundle> [--dry-run] [--on-conflict ask\|theirs\|mine\|newer] [--as <slug>] [--project-path <path>]` | Import a `.igris-pack` bundle with a reviewed, ancestor-based merge (the handoff CONSUMER) |
| `igris dashboard --session <uuid> --ensure` | Return a verified link to one chat’s attention map, reusing or starting the local dashboard |
| `igris attention <action>` | Begin, bind, inspect, or end a local chat recording; track resource deliveries and correlated brain calls |
| `igris doctor [--fix\|--remove-orphans]` | Diagnose and repair drift |

`--dry-run` is supported on every state-changing verb.

> **Internal / skill-invoked verbs.** `detect`, `boot-sync`, `session`,
> `instance`, `housekeeping`, `assess`, and `context-docs` are lifecycle verbs
> shelled out by skills and hooks (awaken, rest, session handoff) — not typed by
> hand. They are hidden from `igris --help` but remain directly callable.

End-user docs (install, upgrade, channels) live in the repo-root
[`README.md`](https://github.com/fiftynotai/igris-ai#readme).

## Session attention

Boot creates a separate recording for each chat. The graph shows what was
available, delivered as a preview or in full, and invoked, with the supporting
evidence and observation gaps. `igris attention sessions` lists recordings;
`igris attention show --session <uuid>` inspects one. Completed recordings remain
available after rest. These records stay on the machine and are not replicated
with project knowledge.

With a recording selected, the graph opens in **This chat**. Toggle **Whole brain**
for the complete map, or include related nodes to see one-hop knowledge links.
The inspector shows **Why selected**, distinguishing observed retrieval from a
caller's declared reason. Older receipts show **Not recorded**.

For `read`, `call`, and `event`, `--selection boot|task|retrieval|user_request`
records a declared reason; optional `--selection-ref <id>` records a safe policy
or task identifier. Do not put prose, paths, queries, or secrets in references.
These flags explain an operation; they do not load additional resources or
execute capabilities by themselves.

Contributor contract and examples: [session attention](https://github.com/fiftynotai/igris-ai/blob/main/docs/architecture/session_attention.md).

## Contributor flow

```bash
# Clone the monorepo
git clone https://github.com/fiftynotai/igris-ai
cd igris-ai

# Install root + workspace deps
npm install                # installs cli + brain-mcp-server workspaces

# Build the CLI
cd cli
npm install                # CLI deps (already covered by root install if using workspaces, harmless)
npm run build              # tsc → dist/

# Make the CLI globally available pointing at this checkout
npm link                   # creates a global symlink to ./dist/index.js
igris --version            # → 7.0.0 (whatever's in package.json)

# Iterate against your local source instead of fetching from GitHub
igris init --from-source ../          # uses this repo's core/ directly
igris refresh --from-source ../       # re-syncs without a network roundtrip

# Run tests
npm test                   # vitest unit suite
npm run test:bats          # bats integration suite
```

`--from-source` is the contributor's main loop: it copies `core/` from
your repo checkout into `~/.igris/core/` directly, skipping the GitHub
release tarball pipeline. Combined with `igris refresh --from-source
.` it's a fast inner loop for editing brain content (skills, rules,
prompts) and seeing the changes immediately. Agent files need
`igris harness compile` as well, run from the checkout's root.

## Architecture

The CLI owns the entire install pipeline natively in TypeScript. FR-212c/d
made the surfaces GLOBAL and `igris install` **register-only** — there is no
per-project `.claude/` layer anymore:

- **Hooks are global** — the canonical Igris hooks block is merged ONCE into
  `~/.claude/settings.json` at `igris init` (`cli/src/lib/global-hooks.ts` +
  `json-merge.ts` + `canonical-hooks.ts`). The per-project `_gate.sh`
  registration gate de-no-ops them outside a registered project.
- **Surfaces are global** — skills land in the universal store
  (`~/.claude/skills` + `~/.agents/skills`) via the pinned `skills` CLI delegate;
  agents project into the global harness agent dirs. All at `igris init`.
- **`igris install <path>` is register-only** — it writes NO files into the
  project repo (no `.claude/` symlinks, no per-project `settings.json`, no
  `CLAUDE.md` [FR-191], no `.igris_version` [FR-212d]). It registers the
  project path with the brain (the de-no-op gate) + writes
  `installed_features.json`. See `cli/src/verbs/install.ts`.
- Brain `projects` registry rows (direct `better-sqlite3` access, see
  `cli/src/lib/registry.ts`)
- `~/.igris/projects/<slug>/installed_features.json` (content hashes for
  upgrade detection; schema v2 includes `brain_channel` + `brain_ref`)
- `~/.igris/config.json` `cognition.{perception,subconscious}.enabled` defaults
  (FR-191 zero-config — both default OFF, only-set-if-absent)
- Optional remote-brain push (best-effort; mirrors legacy shell behavior)

The brain core (`~/.igris/core/`) is sourced from a GitHub release tarball
at install time (`igris init`) or from a local repo via `--from-source`.
There are NO shell scripts in v7 for any of this; the entire install
surface is `cli/src/lib/*.ts`.

## Drift diagnostics — `igris doctor`

Read-only by default. Walks the registry and classifies every row into a
drift class:

| Drift class | Meaning |
|---|---|
| `clean` | All checks pass (registered + path exists — the register-only happy path) |
| `path-missing` | Registry path no longer exists and no `repo_url` is recorded (orphan). Shown with what the row owns (briefs, learnings) and a re-point command |
| `source-reclaimed` | Registry path no longer exists but a `repo_url` is recorded: the source was removed on purpose (FR-265). **Exit-neutral — not drift**; doctor prints a copy-pasteable `restore <slug>: git clone -- '<url>' '<path>'` line and never offers the row for deletion |
| `hooks-missing` | The GLOBAL `~/.claude/settings.json` lacks the Igris SessionEnd hook (brain-level; the TD-100 silent-failure class). FR-212d moved hooks global — there is no per-project hooks layer. |
| `hooks-stale` | The global settings carry the Igris hooks but at a non-canonical command path (brain-level) |
| `slug-basename-mismatch` | Informational — slug != basename(path) |
| `duplicate-path` | Multiple slugs share the same realpath |
| `symlink-target` | Registered path is itself a symlink |
| `brain-core-missing` | `~/.igris/core/` absent or empty (M5) |
| `brain-core-stale` | The recorded channel-head commit for a MUTABLE ref (`main`/`branch`) differs from that ref's current head; immutable `release`/`tag` installs are never flagged, and a record without `ref_commit_sha` (every pre-7.3.2 install) is never flagged (M5, TD-301) |
| `channel-mismatch` | Per-project `cli_version` ahead of current CLI (M5) |
| `bridge-missing` | CLI on PATH lacks configured bridge (M5) |
| `mcp-unregistered` | `~/.claude.json` lacks the igris-brain MCP entry (TD-168) |
| `brain-node-mismatch` | A harness starts the brain with a Node that is missing, cannot be run or has another ABI than the brain's `better-sqlite3`, or with plain `node` while a `node` on PATH has another ABI (TD-512) |
| `secret-perms` | An Igris-written secret file or harness config is group/world-readable or git-tracked (TD-220) |

FR-212d retired the `not-installed` class — `igris install` is register-only
and writes no per-project `.claude/` layer, so its absence no longer means
"not installed"; a registered project whose path exists is clean.

Every run prints one header that counts registered projects and machine-level
`(brain)` findings separately:
`Drift report: N project(s), C clean; machine-level drift checks: all passed`
(or `M finding(s)`). The machine-level checks run with or without a registered
project. With none registered, doctor adds
`No projects registered — the registry is empty. …`. The MCP-secret warning
(FR-165) is a separate advisory, not part of that line (TD-519).

`--fix` runs every repair in dependency order, each isolated (one failure
cannot poison the rest), and prints a per-fix outcome table
(`| class | target | action | outcome | now |` — `now` is a live re-probe that
also drives the exit code; no class is discounted blindly). It repairs
`brain-core-missing` by invoking `runRefresh()` from the RECORDED source
(guarded by a live re-probe — the only wholesale action, and only for an absent
core); `git-hooks-missing` per project by `installGitHooks()`;
`hooks-missing`/`hooks-stale` by re-merging the GLOBAL Igris hooks
(`mergeGlobalCanonicalHooks` — a single brain-level action, no per-project
re-install); `mcp-unregistered` and `brain-node-mismatch` by re-registering the brain MCP
with a Node that loads it, recorded as `brain_node` in `config.json` (an entry whose
bundle exists keeps that bundle);
`bridge-missing` by recording `cli_targets.<id>` in `config.json` plus that
same MCP backfill (BR-103 — before, it invoked `init --upgrade`, which
replaced `~/.igris/core/` wholesale from the release channel and never wrote
`cli_targets`); `secret-perms` by chmod 600, last. **`--fix` never replaces
`~/.igris/core/`** except through the guarded `brain-core-missing` path. Other
classes require manual decisions.

Every `path-missing` row is shown with what it owns — `briefs N, learnings M`
(plus errors and sessions when non-zero) — in the table and in an orphan detail
block printed on every run, before any prompt. A row that owns data is usually
a moved project: the detail block offers the re-point first
(`igris register-project <new-path> --slug <slug>`, which keeps the curated
name and tech stack — TD-310), then recording a `repo_url`
(→ `source-reclaimed`), then removal.

`--remove-orphans` deletes `path-missing` rows (never `source-reclaimed` ones —
reported as `not offered`). Modes:

| Invocation | Behaviour |
|---|---|
| `--remove-orphans` | One prompt per row, counts shown: `y`/`n`/`a` (abort)/`all`. `all` auto-confirms only the remaining rows that own NOTHING — a data-owning row still gets its own prompt. |
| `--remove-orphans --empty-only` | Non-interactive: removes exactly the rows that own nothing; names the rest `kept: <slug> (owns …)`. |
| `--remove-orphans --yes` | No prompt: removes rows that own nothing and **refuses** a row that owns briefs or learnings (`refused: <slug> — owns …`). |
| `--remove-orphans --yes --include-owning` | Also attempts data-owning rows (the foreign key below still refuses briefed/sessioned ones). |
| `--slug <slug>` | Narrows any of the above to one `path-missing` row; a clean, missing or `source-reclaimed` slug is refused (exit 1). |

`--empty-only`, `--slug` and `--include-owning` need `--remove-orphans`;
`--include-owning` needs `--yes` and cannot be combined with `--empty-only`.
Any other combination is a usage error (exit 1, nothing swept).

A row the brain still references — a project that has briefs or sessions — is
**skipped, not deleted**: the DELETE is refused by the foreign key (deleting it
would orphan that history), so the sweep reports `skipped: <slug>` with the
count that blocked it, keeps the registry row, and carries on with the other
orphans. After the sweep, `dangling knowledge (no registry row): <slug> — …`
names briefs/learnings whose project row is already gone (a report — nothing is
deleted).

The exit code comes from a **re-read** of the registry, not from the sweep's
own report (BR-087): a row that is still `path-missing` afterwards — skipped,
refused, declined (`n`), aborted (`a`), or never answered because the input
ended — keeps `igris doctor --remove-orphans` at exit 1. Piped answers are all
consumed in order, and end of input is "not adjudicated", never clean. No
answer makes a row clean; a re-point, a `repo_url` or its removal does.

## `igris sync`

Replaces the retired `scripts/igris_vps_update.sh` (deleted in M4 of MG-014).

| Sub-verb | Action |
|---|---|
| `status` | HTTP GET `<remote_brain.url>/health`, prints reachability + brain version + local queue depth + last push (the newest `sync_state.last_push_at` this machine stamped for the configured remote, or `never`); with a `vps` block, one read-only `node --version` ssh probe prints `vps node:` against the engines range (never changes the exit code) |
| `data`   | Atomically drains local `~/.igris/projects/<slug>/sync_queue.jsonl` (rename-then-process; concurrency-safe under multi-harness use — see FR-128) via remote `igris_sync_queue_drain` MCP call. Recovers any stale `sync_queue.jsonl.draining-*` files from a prior crashed drain before processing. |
| `code`   | Preflight (VPS Node vs engines range; refuses if another deploy runs, a swap was interrupted, or disk is short), rsync local repo to `<vps.user>@<vps.host>:<vps.repo_path>` (excludes `node_modules/`, `.git/`, `dist/`, `.env`, `.igris-deploy/`, IDE files, etc.), then a DETACHED runner in `<repo_path>/.igris-deploy/` runs `npm ci` (or copies the live `node_modules` when the install fingerprint matches) + `npm run build` in a stage copy, smoke-loads `new Database(require("better-sqlite3"))`, swaps `node_modules` + `dist` in and re-smokes (auto-rollback). The client polls (30-min bound, reported — never kills the run), then restarts `igris-brain` via PM2 and exits 0 only when pm2 is `online` (restart count past its pre-restart value) and `/health` says `ok` twice in a row (one restart retry) |
| `all`    | `code` then `data` sequentially; aborts on `code` failure |
| `push`   | Pushes this machine's brain delta (rows newer than `sync_state.last_push_at`; every row for a table with no stamp) to `remote_brain` by running the `igris_brain_push` handler in process. Reads the url and api_key from `~/.igris/config.json` and takes no key argument. It boots the bundled brain engine on the live local brain, so any migration that bundle carries applies on that boot. Exits 1 if any table is held (BR-097) or the push fails. Not part of `all` |
| `drain`  | Retries THIS machine's brain retry queue (the `sync_queue` table failed pushes fill; `data` drains the remote's) by running the `igris_sync_queue_drain` handler in process. Reads the url and api_key from config, takes no key argument, and boots the engine like `push`. Exits 1 unless every row is sent or the queue is empty. Not part of `all` |

`--dry-run` previews the rsync/ssh/MCP calls without performing them.

`--if-changed` (cron parity with the retired shell): skip the entire
push when local HEAD matches `origin/<branch>`. Useful for cron jobs:

```cron
*/5 * * * * /usr/local/bin/igris sync code --if-changed >> sync.log 2>&1
```

### Code-sync verification

`src/__tests__/sync-code-remote.test.ts` (BR-116) runs the real runner
under a fake `ssh` that executes locally (real bash, node, rsync; stub
`npm`/`pm2`): detach, stage/swap/rollback, the post-restart gate and the
secret filter. What stays manual (not CI): a real sshd, pm2, nginx and
disk sizing — the runbook below, before each `npm publish`:

1. **Pre-flight:** verify `~/.igris/config.json` has both `vps` (host,
   user, repo_path) and `remote_brain` (url, api_key) blocks populated,
   and that `ssh <vps.user>@<vps.host> -- echo ok` succeeds without
   prompting (key-based auth required; the verb passes `BatchMode=yes`).
2. **Dry-run:** `igris sync code --dry-run` and confirm the printed plan
   names the expected `<src>` and `<dst>` paths.
3. **Live:** `igris sync code` (from a terminal — a slow install can outlive
   an agent's command timeout; the remote run finishes regardless) and watch:
   - `sync code: VPS Node vX — within|OUTSIDE engines range …`
   - `sync code: rsync <src> -> <dst>`, then `run <id> launched on the VPS`
   - `sync code: [<id>] install` (or `reuse`) / `build` / `swap` … phase transitions
   - `sync code: deployed run <id> — install Xs (npm ci: first|changed|…), build Ys; pm2 online (node vZ); health ok`,
     or `install skipped (node_modules reused in Xs)` when the install fingerprint matches (inputs: node + npm
     versions, native ABI, platform, arch, `package-lock.json`, root and workspace `package.json`, root `.npmrc`);
     a reuse failure still runs `npm ci`
   - on failure: the phase + npm's real exit code/error lines (EBADENGINE
     warnings are counted, not quoted) and `full log: <user>@<host>:<repo>/.igris-deploy/runs/<id>/log`
4. **Cron parity:** `igris sync code --if-changed` from a clean tree
   should print "local HEAD matches origin; nothing to push" and exit
   0 in <1s.
5. **Failure modes:** drop the `vps` block from config.json and confirm
   `igris sync code` exits 1 with an actionable error (config gate).

**Recovery** (`<repo_path>/.igris-deploy/`):
- *Another deploy is running* — inspect `runs/<id>/phase` and `runs/<id>/log`;
  a lock whose runner is dead is replaced automatically (a lock with no pid
  yet counts as held for ~1-2 min).
- *Interrupted swap* (`swap.inprogress` present) — never auto-restored; the
  refusal prints the journal and a one-line restore command to run on the VPS.
- *Unhealthy after restart* — `pm2 logs igris-brain --lines 50`; the error
  prints the same restore command. It moves the new tree to `failed/`, puts
  `prev/` back and restarts pm2; re-running it is harmless. Run it BEFORE
  re-running `igris sync code`: the next run deletes `prev/`.
- *Force a clean `npm ci`* — delete the install marker:
  `ssh <user>@<host> "rm -f '<repo_path>/node_modules/.igris-install-fp'"`;
  a skipped deploy prints this line. Never hand-edit the live `node_modules`
  without deleting it.

## Project handoff — `igris export` / `igris import`

`igris export <project>` and `igris import <bundle>` are the point-in-time
project-handoff pair. Export serializes ONE project's brain slice into a
portable, self-describing `<slug>.igris-pack.tar.gz`; import merges such a bundle
back into a local brain with a **reviewed, ancestor-based** merge that is safe
across owners.

**Why import is not a plain sync.** The sync stack (`mergeRows`) is same-owner:
natural-key upsert with SILENT timestamp last-writer-wins. For a colleague
handoff that can clobber their edits based purely on `updated_at`. So `igris
import` never uses that path — it classifies every row against a recorded
**ancestor hash** and only writes what a policy explicitly decides.

```bash
# Always dry-run first: preview the merge, write nothing.
igris import ./acme.igris-pack.tar.gz --dry-run

# Apply with an explicit conflict policy (no prompt).
igris import ./acme.igris-pack.tar.gz --on-conflict theirs

# Import a colleague's bundle under a different local slug (all NEW).
igris import ./acme.igris-pack.tar.gz --as acme-review
```

Each row is classified **NEW / UNCHANGED / INCOMING / LOCAL_ONLY / CONFLICT** by
a 3-way compare (bundle hash vs local hash vs the ledger's recorded ancestor —
NOT a naive `updated_at` compare). `--on-conflict` governs the **CONFLICT class
only**:

| Policy | CONFLICT behaviour |
|---|---|
| `ask` (default) | interactive per-conflict prompt on a TTY; on a pipe it applies NOTHING and asks you to pass an explicit policy |
| `theirs` | the bundle row wins |
| `mine` | the local row is kept |
| `newer` | the row with the newer `updated_at` wins (opt-in LWW, reported per row) |

NEW inserts, INCOMING fast-forwards to theirs, and LOCAL_ONLY always keeps mine —
none of those are conflicts, so no policy reverts a non-conflicting local edit.

- **Fresh-machine handoff.** If the target project isn't registered yet, the
  `projects` row is auto-registered inside the apply transaction (so the
  `brief_status` foreign key is satisfied atomically) — `--project-path <path>`
  (default: cwd) sets its recorded path. An already-registered project keeps its
  real path/name.
- **Partial-apply safety.** If any row fails to apply, the run prints a loud
  failure sample, exits with a distinct non-zero code (`3`), and does NOT mark the
  bundle applied — so a corrective re-import re-classifies and lands the
  previously-failed rows once the cause is fixed. The digest's `applied` field is
  `full` / `partial` / `none`.
- **Idempotent.** Re-importing the same bundle after a CLEAN apply is a no-op
  (checksum-keyed applied-bundle marker; a lost ledger still no-ops because every
  landed row re-classifies UNCHANGED).
- **Provenance ledger.** Ancestor hashes, the source fingerprint, and the
  applied-bundle set live in a CLI-local ledger under
  `~/.igris/projects/{slug}/imports/` (no brain-schema change). Pre-overwrite
  context-doc copies are backed up there.
- **Security.** The bundle is untrusted data end-to-end: the checksum is verified
  and executable-surface / unknown stores are rejected BEFORE any DB write; the
  `EXPORT_TABLES` column set is the write allowlist, so `claimed_by`/`claimed_at`
  can never be written. A corrupt/tampered bundle or a missing brain DB is a hard
  failure (exit 1, zero writes).
- **Re-embed.** Imported learnings/briefs land with NULL embeddings (embeddings
  are never exported); the next brain interaction re-derives them via the FR-220
  post-merge backfill.

Continuous bidirectional co-management is out of scope for v1 — its answer is
"both point at one VPS brain," not this feature.

## Tests

The suite is split between vitest (unit) and bats (integration). Both
must be green before a `npm publish` (the `npm-publish.yml` workflow
enforces vitest).

- `src/__tests__/json-merge.test.ts` — highest-risk module
- `src/__tests__/install.test.ts` — install verb integration
- `src/__tests__/update.test.ts` — update diff logic
- `src/__tests__/doctor.test.ts` — drift classification + exit codes
- `src/__tests__/drift-{brain-core-stale,brain-core-missing,channel-mismatch,bridge-missing}.test.ts` — M5 drift detectors
- `src/__tests__/registry.test.ts` — better-sqlite3 + projects table
- `src/__tests__/installed-features.test.ts` — schema migration + hashing
- `src/__tests__/init.test.ts`, `refresh.test.ts`, `tarball.test.ts`,
  `cache.test.ts`, `channel.test.ts`, `install-source.test.ts`,
  `cli-detect.test.ts`, `bridges.test.ts`, `from-source.test.ts`,
  `atomic-extract.test.ts`, `preflight.test.ts` — M1 building blocks
- `src/__tests__/sync-{status,data,code,code-remote}.test.ts`, `vps-deploy.test.ts` — sync sub-verbs (code-remote = the BR-116 fake-ssh tier)
- `src/__tests__/self-update.test.ts`, `register-project.test.ts` — M3
- `tests/integration/version.bats` — CLI invocation smoke
- `tests/integration/install.bats` — install end-to-end
- `tests/integration/init.bats`, `refresh.bats` — M1 verbs end-to-end
- `tests/integration/install-symlinks.bats` — M2 native symlink layer
- `tests/integration/register-project.bats` — M3
- `tests/integration/sync.bats` — M4
- `tests/integration/doctor.bats` — Phase 1 doctor end-to-end
- `tests/integration/doctor-drift-classes.bats` — M5; one fixture per
  drift class
- `tests/integration/default-install-installs-hooks.bats` — TD-100 canary
- `tests/integration/tarball-zip-slip.bats` — security regression guard

## Decision points (architect defaults — D-1 through D-4)

- **D-1**: Igris-hooks-first inside event arrays.
- **D-2**: `.bak.<timestamp>` lifecycle for first 3 releases, gated on
  `IGRIS_KEEP_BAK != 0`. Package name `igris-ai` (no scope).
- **D-3**: Native TS owns the full install pipeline (no shell-out).
- **D-4**: Direct `better-sqlite3` registry access (not via MCP).

## Releasing

The `npm publish` happens via GitHub Actions
(`.github/workflows/npm-publish.yml`) on a `v*.*.*` git tag. The
workflow:

1. Checks out the tag
2. Installs deps + builds the CLI
3. Runs `npm test` (vitest)
4. Skips publish if `NPM_TOKEN` secret is unset (Risk #3 gating)
5. Otherwise publishes with `npm publish --provenance --access public`

To produce a tag, use the `/release` skill which drives version bump,
CHANGELOG entry, and the tag itself.

## Troubleshooting

### `Canonical hooks file not found at ...`

Run `igris refresh` to re-populate `~/.igris/core/`. The canonical
hooks file lives at `~/.igris/core/hooks/canonical-settings.json` and
is shipped inside the brain-core tarball.

### `path does not exist: ...`

Pass an absolute or relative path that exists. `igris install` does
not create the project directory — that is the user's responsibility.

### `Invalid slug 'X'`

Slug grammar: `^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`. Examples: `fifty-dev`,
`igris-ai`, `lifeOS`, `coffee_brand_website`.

### Mac/Linux only

The CLI uses POSIX file ops (symlinks, atomic rename, /dev/tty for
prompts). Windows-native is out of scope for v7; use WSL on Windows.
