# Changelog

All notable changes to Igris AI will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

New entries go in a fragment file, not here: see `docs/changelog.d/README.md`.

---


## [Unreleased]

### Added

- **Surface map for igris-ai (TD-500).** A project context doc, `surface_map.md`, names the
  packages, the test and doc path classes, the config and prompt surfaces, and the path rules
  behind review triggers R5 to R7. It prints two checks: one for dead rows, and one that compares
  its `cli/src` R5 and R6 rows with their membership tests. `MAINTAINING.md` gains a row saying
  when to update it.

- **Weekly review-coverage audit (TD-499).** `brain-mcp-server/scripts/td499_weekly_audit.ts` lists, for a window of complete UTC weeks: briefs closed Done with no counted warden or sentinel stop after their last forger or mender event and no `independence:` record; `--no-review` uses with their closing commit; brief-less commits on the ref with lines excluding lockfiles and the row 26 `OVER(>10)` mark; and each closing commit's source lines against the brief's folded effort (`OVER`, `UNDER`, `NOSIZE`, thresholds labelled JUDGMENT). Read-only by connection (`readonly` + `query_only`, read back, no read-write fallback) and git-read-only (`rev-parse`, `log`, `show` and `config` only; every partial clone is refused up front, with `GIT_NO_LAZY_FETCH=1` and `GIT_OPTIONAL_LOCKS=0` as defense-in-depth; no argument reaches git as an option); `--sql` prints every statement and git command verbatim, with `.parameter set` lines in the sqlite3 shell's TEXT-safe `"'…'"` form (a bare `'2026-11-30'` binds the integer 1985). A NULL `agent_events.project` resolves through `instances`; shadow-review records (TD-501) are never counted. Exits 2 on a usage error, a non-SQLite or non-brain DB, a ref that is not a commit, a shallow clone or any partial clone (the audit never fetches). The window is filtered on committer date in the script, so a rebased or clock-skewed commit cannot hide in-window commits; a rename counts as delete plus add. Not shipped (the `td499_` prefix is pruned, 0 B packed); runs weekly from a machine-local schedule. Decision record: `docs/reference/weekly-audit.md`.

- **Brief-open ceremony and one effort vocabulary (TD-495).** `igris ceremony`
  accepts `brief-open` (recording the opening skill in `metadata.skill`) and
  `shape`; `/hunt` INIT stamps `brief-open --skill hunt`, pairing is keyed on
  the brief, and KPI 7 reads the legacy `hunt-init` rows as `brief-open`
  without rewriting them. The brain folds `brief_status.effort` to bare
  `XS`/`S`/`M`/`L`/`XL` at create, sync and update (unknown values are kept
  and reported); `/register` and its templates name the five sizes; a
  dry-run-default script folds the existing rows after operator approval.

- **One model tier map picks every core agent's model and effort (FR-277).**
  `harness-manifest.json` gains `model_tiers`: four tiers (`deep` = `fable`,
  `strong` = `opus`, `fast` = `sonnet`, `light` = `haiku` on Claude;
  `gpt-6.2-astra` high and medium, `gpt-6.2-sol` medium and `gpt-6-luna` low
  on Codex) and one role per core agent (architect and forger `strong`, with
  architect at high effort and forger at high on L briefs and `deep` on XL;
  sentinel and warden `fast`; seeker `light`; aegis, mender, sage and scribe
  `strong`). `igris harness compile --surface agents --target claude` stamps
  each role's `model:` and `effort:` into `core/agents/<name>.md`, and the
  drift guard reports a hand edit as `[<name>/model-tier] DRIFTED`. The Codex
  TOML gains `model` and `model_reasoning_effort`, written by compile but not
  yet deployed to Codex (TD-385 compiles it once); OpenCode and Gemini drop
  both keys. New `core/scripts/cli-adapters/model_tier.sh resolve` gives
  `/hunt` the per-run model, refuses an override lighter than the role's
  default, and with `--differ-from` keeps warden off the author's model. A new
  commit-msg §4 refuses to close a brief whose latest warden row records the
  same Claude model as a forger or orchestrator row
  (`IGRIS_BYPASS_REVIEW_MODEL_GATE=1`, one-shot); an equal GPT pair is
  reported until TD-385, and UNKNOWN is printed, never passed. On deploy,
  forger, architect, aegis, mender, sage and scribe move from the session's
  model to `opus`, and every core agent gains an `effort:`. See
  `docs/multi-cli.md` "Model tiers (FR-277)".

- **Agent-memory lessons can move into the brain (TD-496, part 1).** A new
  hidden CLI verb, `igris lessons`, has three actions. `ingest` stores
  approved JSONL rows through the brain's own gateway, dispatching only
  `igris_memory_store` and `igris_memory_update`. It refuses a row whose
  project, category and title already exist, because sync would merge the
  two into one row, and it keeps a ledger with one `{key, id, sha256, op}`
  line per lesson it stores or finds already present. With `--dry-run` it
  opens the brain read-only and, when vector search is available, reports
  the nearest existing lesson. `digest --role <agent>` prints the approved
  lessons tagged `role:<agent>` for a project, plus global ones, as one block
  of at most 4,096 UTF-8 bytes by default (8,192 with `--max-bytes`) and
  12 lessons. `audit` checks a ledger against the brain. The new
  `core/scripts/agent_memory_export.sh` reads the per-role agent-memory
  directories without writing, moving or deleting a source file, and sends
  only operator-approved batches to `igris lessons ingest`; `/harvest` Mode B
  drives it. `/hunt` pastes each role's digest into the architect, forger,
  sentinel and warden delegations, and it now writes the plan file itself:
  the architect returns the plan as its final message. Part 2, under
  Changed below, removes `memory: project` from the core agents once the
  export is done.

### Changed

- **Warden and sentinel are rewritten, and every `/hunt` TESTING and
  REVIEWING run happens in a throwaway worktree (TD-497).** Both prompts are
  short and cross-project, name `model: sonnet`, and get
  `Read, Grep, Glob, Bash`. Warden's first line is
  `VERDICT: APPROVE`, `VERDICT: APPROVE-WITH-EDITS` or `VERDICT: REJECT`, and
  it tags each blocking finding `mechanism`, `behavior-claim` or `record`. It
  carries the security lens and audits the author's red-first proof and its
  control. Sentinel keeps the five-item floor, tags `mechanism` or `claim`,
  and calls a failure pre-existing only with a HEAD run in the same worktree.
  The new `core/scripts/review_worktree.sh` opens a detached worktree of HEAD
  plus the claimed paths, with a temporary HOME and brain dir, records the
  stash list, the branch and tag names, the checked-out branch and the
  claimed files, and on close fails the review if any of them changed.
  `/hunt` TESTING and REVIEWING run both reviewers through it, read a new
  `## Reviewer checks` section of the project's `test_standards.md`, and
  route APPROVE-WITH-EDITS (apply the edits verbatim, then one narrow
  re-check). The igris-ai mirror and secret checks moved from the prompts to
  that section. The agent-event roll-up counts APPROVE-WITH-EDITS as DONE,
  and `scripts/validate_agent.sh` checks the prompt standard's mechanical
  rules. The Codex, Gemini and OpenCode agent copies are not recompiled
  here; TD-385 does that.
- **Core agents no longer carry `memory: project` (TD-496, part 2).** The
  key gave each of the nine core agents a per-role memory directory and,
  with it, Write and Edit whatever its `tools:` line said. It is gone from
  `core/agents/*.md`, `core/templates/agent.md` and the
  `igris add agent --core` scaffold, and so from the OpenCode agent targets,
  which copied it through (Gemini already dropped it; Codex never carried
  it). Each role's lessons now live in the brain as `role:<agent>` learnings
  that `/hunt` pastes into its delegations. Your agent-memory files stay on
  disk; run `/harvest` agent-memory mode to bring them into the brain.

### Fixed

- **The brain reports its real version (TD-518).**
  `brain-mcp-server/src/index.ts` had hard-coded `7.2.0` since the v7.2.0
  cut. Every later release therefore told MCP clients
  `serverInfo.version = "7.2.0"`, and so did both startup banners and the
  `/api/brain-stats` `version` field. The brain now reads its version at boot
  from `brain-mcp-server/package.json` (`src/server-version.ts`), which ships
  beside `dist/` in the repo build, the npm bundle and the VPS checkout.
  The reader checks the manifest's `name`. If the path resolves to the wrong
  manifest, such as the monorepo root's, or the manifest is missing or
  unreadable, the brain reports `0.0.0-unknown` instead of a plausible
  number, prints one stderr warning and still starts. A source guard fails on
  any semver literal in a version position in `index.ts`. The two engine boot
  lines drop their stale `v7.0` label. A running brain keeps reporting 7.2.0
  until it is rebuilt, or deployed with `igris sync code`, and its sessions
  reconnect.

- **`igris doctor` reports its machine-level result on every run
  (TD-519).** With no project registered, doctor printed only
  `Registry is empty.`. That was true, but nothing showed that its
  machine-level checks (brain core, hooks, attribution, secret-file
  permissions and the rest) had run and passed. When one of those checks
  fired, the header counted the machine-level row as a project:
  `1 project(s), 0 clean`. The header now reads
  `Drift report: P project(s), C clean; machine-level drift checks: all
  passed`, or `M finding(s)` when a check fires, and it counts only
  registered projects. A run with no project adds
  `No projects registered — the registry is empty.`. Each drift class has a
  machine or project scope in a map that `tsc` checks for completeness. The
  table rows, exit codes and `--fix` are unchanged.

- **A slow brain no longer turns one push into repeated merges, and its
  embed pass no longer starves `/health` (BR-121).** On 2026-11-22 a 1.5 MB
  push chunk outlived the client's fixed 30 s abort on a CPU-starved VPS:
  the brain kept merging and committed while the client re-sent the same
  bytes twice more. Push chunks are now capped at 1 MiB and 250 rows,
  measured on that push. The abort scales with the body (30 s plus 14.9 s
  per MiB, at most 55 s) and is cleared on every path. The brain answers a
  byte-identical re-send from its in-memory receipt of a clean merge
  (`replayed: true`) instead of merging it again. `igris sync drain` stops at
  a timed-out chunk instead of bisecting it. The post-merge embed pass runs
  ONNX on one thread, pauses 25 ms between rows and logs to stderr. `/health`
  now carries the brain `version`, so `igris sync status` stops printing
  `brain version: unknown`. Deploy the brain with `igris sync code` before
  updating clients.

- **The brain keeps answering `/health` while it embeds a sync backlog
  (TD-525).** BR-121's one-thread cap made each MiniLM inference one
  synchronous block of about 175 ms on the brain's main thread, which a
  CPU-starved VPS stretched to seconds. The post-merge embed pass now runs
  inference in one lazy child process per brain: it is forked on the first
  row, reaped after 60 s idle, given 180 s to load the model and 60 s per
  row after that, retried once after a crash, and refused for 5 minutes
  after three crashes or timeouts. The main thread keeps every database
  write. The pass stops at the first refusal or close instead of logging
  one failure per row. The pass no longer downloads the model, so on a
  fresh install, or after a CLI rebuild wipes the vendored cache, the first
  interactive embed (a memory store or a search) populates the cache and
  the next merge embeds the waiting rows. Interactive embeds still run in
  the brain process.

---

## [7.4.0] - 2026-11-19

> RELEASE AUDIT BYPASSED (IGRIS_BYPASS_RELEASE_AUDIT=1): FR-279

Minor release on `v7.3.2`. 43 commits (counted 2026-11-19 with
`git log v7.3.2..HEAD`), six of them features, no breaking change. The §17.2
pre-tag audit was bypassed by operator decision for the one brief named above:
FR-279 (`/do-lite` and `/shape-lite`) is unbuilt work on `develop` and no part
of it is in this release.

The headline is the session attention map (FR-276): each chat now records
which brain nodes were delivered to it and which it invoked, machine-local and
never synced. It is evidence of delivery and invocation, not of what the model
attended to. Alongside it come project relations (FR-273), the knowledge
watermark (FR-274), `igris sync push` and `igris sync drain` with no key in any
argument, project-context docs that replicate across machines (TD-460), and an
extractor whose children inherit an allowlisted environment, see only named
auth stores, and have their tools denied or sandboxed (TD-472, BR-108, TD-476,
TD-477; `docs/COGNITION.md` states what remains). Linux x64 installs of the
brain no longer fail on onnxruntime's CUDA download (BR-119).

Know one change before upgrading (TD-470, under Added). After `igris refresh`,
the `commit-msg` hook refuses a commit that carries a `Co-authored-by:` trailer
in its last paragraph, a `Co-authored-by: … <user@host>` line anywhere, or a
`Generated with` signature line, a human co-author's trailer included; the way
past is the one-shot `IGRIS_BYPASS_SIGNATURE_GATE=1 git commit ...`. And
`igris init`, `igris update` and `igris refresh` turn off Claude Code's commit
and PR attribution in the user-level `~/.claude/settings.json`, which reaches
every repository on the machine, not only Igris ones. An existing
`attribution` or `includeCoAuthoredBy` setting there is kept, and a project's
own `attribution` wins.

Upgrading: `npm install -g igris-ai@7.4.0` then `igris init --upgrade`; from
source, rebuild `cli/`, then `igris refresh --from-source <checkout> --yes`
and `igris doctor`. Restart running harness sessions afterwards so each one's
brain process loads the new bundle and its migrations.

### Added

- **Session attention map — what each chat was given and what it used
  (FR-276).** Igris had one whole-brain graph but no record of which part of
  it a given chat received or invoked, and two chats in the same project could
  not be told apart. Each chat now gets its own attention recording, begun
  before the first boot read, and its own view of the map. The recording is
  evidence of delivery and invocation, not of what the model attended to: each
  recorded node is available, preview, full, invoked, failed, unknown or
  historical, and agent-reported receipts are marked self-reported. The
  recording is machine-local by operator decision (2026-11-16): it is never
  synced or exported, and the VPS brain does not expose the attention tools.
  The four entries below are its parts.

- **Attention ledger and brain component (FR-276a).** A new `attention`
  component owns three tables (`attention_sessions`, `attention_events`,
  `attention_tool_inventory`), created by its own component migrations, and
  three tools: `igris_attention_session` (begin, bind, epoch, end),
  `igris_attention_event` (a self-reported receipt) and `igris_attention_call`
  (runs a brain tool and records what it delivered, returning the tool's own
  result plus an `_meta.igris_attention` note). The database orders events;
  a retry with the same operation id returns the first event, and a retry that
  changes the evidence is refused. Memory, brief, session, goal and context
  reads record what they delivered (full or preview, bytes, source revision)
  only inside an `igris_attention_call`; anywhere else nothing is recorded.
  Readers never write or migrate. The inventory lists OS modules, context
  docs, skills, agents and the brain's own tools under stable ids, and names
  each source it could not read.

- **`igris attention`, and `/boot` and `/rest` record the session (FR-276b).**
  `igris attention begin|bind|read|call|event|epoch|end|show|sessions|inventory`
  works on the local brain only (exit 0 ok, 1 refused, 2 usage, 3 attention
  unavailable or degraded; `show` exits 0 for a snapshot whose only degradation
  is its size bound, which still carries `truncated: true`, `counts` and a
  `Snapshot bounded: …` sentence in `degraded.reason`). `read` delivers an OS module, skill, agent or project document
  by canonical id and records full or preview; `call` runs a brain tool
  through the bundled LOCAL engine, never a remote MCP connection.
  `igris session register --attention-session <uuid>` binds the recording to
  the instance and adds an `**Attention Session ID:**` line to its scratchpad.
  Register never overwrites a bound native chat: a plain register (no
  `--attention-session`) whose recovered `--self-instance-id` is bound to a
  different chat than `--harness-session-id` mints a fresh instance (exit 0,
  `minted: true`) and leaves the old one untouched, while with
  `--attention-session` a chat conflict, the recording's or the recovered
  instance's, is still refused. On the recovered instance's refusal, `/boot`
  §4.4 re-runs the register without `--self-instance-id`, which mints a fresh
  instance bound to the same recording.
  `/boot` begins the recording before Detect (§0.1), binds it after Detect,
  reads the OS index, modules and USER through `igris attention read`, runs
  its brain recall through `igris attention call` (§4.3), registers with the
  recording, and finishes by printing the session-map link (§8). `/rest` ends
  the recording (§2.4) and keeps its history. `core/os/conduct.md` asks agents
  to route later retrieval the same way, and `core/os/harness-specific/codex.md`
  opens the link in the Codex browser panel when that tool is available. An
  older CLI or a missing module degrades to a one-line notice and never blocks
  boot.

- **The dashboard's session view, and `igris dashboard --session`, `--ensure`
  and `--stop` (FR-276b, FR-276c).** `--session <uuid>` opens
  `#/graph?session=<uuid>`. `--ensure` starts or reuses one managed loopback
  dashboard, checks through `/api/health` that it is this CLI's build serving
  this brain, and prints `{available, url, reason}` without opening a browser;
  `--stop` stops it only after checking that identity. Three read-only GETs
  back the view (`/api/attention/sessions`, `/api/attention/session`,
  `/api/attention/inventory`); they never write or migrate, answer 200 with
  `degraded` on a missing or unreadable brain, 400 on a malformed request and
  404 for an unknown session. The Graph page gains a session picker, a
  per-session panel, a legend, an evidence inspector and history replay.
  Polling repaints the evidence without refetching the topology or restarting
  the layout, and a highlighted edge is labelled a relationship, never an
  observed traversal.

- **Session focus: This chat, related nodes and "Why selected" (FR-276d).**
  With a session selected the map opens on This chat, showing only the nodes
  the recording touched; Whole brain is one click away, and "Show related
  nodes" adds their one-hop neighbours, which carry no activity unless
  recorded. Hidden nodes lose their labels, links and pointer targets as well
  as their glyphs, and the counts describe the visible map. A receipt can say
  why it was selected (boot, task, retrieval or user request): declared by the
  caller with `--selection` and `--selection-ref` (a short identifier, never
  prose, a path or a query) or observed at a successful retrieval. The
  inspector shows "Reported by agent" or "Observed retrieval", and older
  receipts show "Not recorded". The reason is a nullable `selection` column
  (attention schema v2), added by the next write or brain boot; dashboard
  reads never migrate. Built in the FR-276 session before it was registered,
  and kept by operator decision on 2026-11-16.

- **`igris sync drain` — this machine's brain retry queue, with no key in any
  argument (TD-489).** Failed pushes queue their rows in the local brain's
  `sync_queue` table, and nothing drains it any more: `igris sync data` asks the
  REMOTE host to drain its own table, and `/rest` §2.6.5 called
  `igris_sync_queue_drain` only when that failed, passing the key as a tool
  argument. The new verb reads `remote_brain` from config and dispatches the
  bundled handler in process; §2.6.5 now runs it on every `/rest` (no MCP
  call, no key in the transcript). A read-only count on 2026-10-02 found 1,051
  pending rows in this machine's queue, none ever retried; its newest `sent_at`
  was 2026-08-12.

- **`igris sync push` — a push with no key in any argument (TD-350).** The
  verb reads `remote_brain.url` and `remote_brain.api_key` from
  `~/.igris/config.json` itself, accepts no key argument, and dispatches the
  bundled `igris_brain_push` handler in process, so the delta and the BR-097
  stamp rule are unchanged; exit 1 on a partial push. `/rest` §2.7 now runs it
  — its MUST used to require pasting the key into the transcript, so sessions
  skipped it. `/boot` surfaces a never-made or 7-day-stale push from a new
  boot-sync digest field (`push`). The VPS was already receiving pushes (the
  session-end extractor and auto-push): a read-only snapshot at 14:54 UTC on
  2026-10-01 found 31 per-table `sync_state` stamps for `brain.fifty.dev`, 8
  of them dated that day, the newest 14:53:55. What was missing was a key-free
  door.

- **Project relations (FR-273, round A).** Registered projects can now be
  related, and every agent can see it. Two synced brain tables (projects
  component migration v3): `project_relation_kinds`, a governed registry seeded
  with `uses_package`, `calls_service`, `white_label_of`, `variant_of` and
  `supersedes` (each with meaning, direction, labels, an example and aliases),
  and `project_relations`, the edges with per-edge detail and provenance. Three
  MCP tools over ONE action layer that the CLI also imports:
  `igris_project_relations` (neighbours in both directions with kind, labels,
  detail, `repo_url`, on-disk flag and the FR-274 watermark — at most 4 local
  git checks — plus `depth` for the chain and the derived "system"),
  `igris_project_relate` (declare/remove; only a registered kind, an alias is
  stored canonical; both endpoints must be registered and not duplicate-path;
  removal is a tombstone) and `igris_project_relation_kinds`
  (list/add/alias/merge; a near-duplicate kind is refused by a lexical gate, and
  a semantic gate reports the nearest kind without refusing — calibrated, no
  threshold separated synonyms on this model; `IGRIS_RELATIONS_SEMANTIC=off`
  disables it). `igris project relations` and `igris project kinds list` read
  the same data from the CLI, and `/boot` prints one `Connected: …` line
  (§4.7.1). Both tables replicate (LWW, tombstones; concurrent alias adds
  union on the replica that receives the newer row and converge on the next
  write of the kind); a new table is deploy-order safe. `core/os/memory.md` says when to call it.
- **Project relations, round B (FR-273): CLI writes and manifest derivation.**
  `igris project relate|unrelate` and `igris project kinds add|alias|merge` run
  the brain's own relations action layer on a create-never write handle (exit 0
  written, 1 refused, 2 usage, 3 degraded; a CLI write replicates on the next
  brain push). `igris_project_relations_derive` reads a project's
  `pubspec.yaml` / `package.json` / `pyproject.toml` git and path dependencies
  and turns a match with another registered project (normalised `repo_url`, or
  realpath) into a pending `add_project_relation` suggestion — never an edge
  until `igris_suggestion_apply_action` applies it (provenance `derived`). It
  reads the working tree only.

- **Knowledge watermark (FR-274).** The brain now records, per project, the
  commit its knowledge reflects: `projects.knowledge_sha`, `knowledge_branch`
  and `knowledge_recorded_at` (projects component migration v2, ALTER-only, not
  synced — FR-271 owns replication). `igris project watermark` writes it at
  session end from both `/rest` (§2.5.5) and `core/hooks/shared/session_end.sh`,
  reading HEAD of the project row's path (repo top level only; a failure writes
  nothing). `igris_project_status` renders it with a `git log <sha>..origin/<branch>`
  line and a local reachability verdict: `reachable` notes commits ahead of
  origin that were never pushed, `DIVERGED` is reported only for a real fork,
  and an `invalid` stored value is refused before any git call.
  `renderKnowledgeWatermark` and `checkKnowledgeWatermark` are exported for
  FR-273's lookup tool.

- **`commit-msg` refuses AI signatures, and `igris init` and `igris update`
  turn off Claude Code's commit and PR attribution (TD-470).**
  `core/os/standards.md` has always said "No AI signatures", and nothing
  checked it. A new signature gate in the hook runs on every commit, closing or
  not. It exits 1 when, after git's scissors cut and its `#` comment lines are
  removed, a line at column 0 (any case) is a `Co-authored-by:` trailer in the
  last paragraph, a `Co-authored-by: … <user@host>` line anywhere, an emoji
  (U+1F000 to U+1FFFF) followed by `Generated with`, or nothing but
  `Generated with [name](url)`. An indented or quoted line passes, so a body
  can quote one, and so does a bare `Generated with X`. A human pair's trailer
  is refused too; the way past is the one-shot
  `IGRIS_BYPASS_SIGNATURE_GATE=1 git commit ...`, which neither skips nor is
  skipped by the other gates' bypasses, and `--no-verify` still skips every
  hook. The gate is not limited to this repository: it runs in every clone
  where `igris install` linked `.git/hooks/commit-msg` to
  `~/.igris/core/git-hooks/commit-msg`. Cherry-picks, rebases and `git am` do
  not run the hook. On 1,747 real commit messages from six repositories it
  refused the 50 signed ones and nothing else. `igris init` and `igris update`
  (and `igris refresh`, which runs `igris update`) now add
  `"attribution": {"commit": "", "pr": "", "sessionUrl": false}` to
  `~/.claude/settings.json` when that file has neither `attribution` nor
  `includeCoAuthoredBy`, and print one line when they do. The file is
  user-level, so Claude Code stops adding the trailer and the PR byline in
  every repository on the machine; an `attribution` you set there or in a
  project's `.claude/settings.json` is kept and wins. This repository's own
  `.claude/settings.json` carries the same block. Run `igris refresh` to get
  both; a commit with a genuine human co-author then needs the bypass.

- **`igris doctor` reports a missing attribution default (TD-473).** A
  machine that ran `igris init` before TD-470 and never ran `igris update`
  has no Claude Code attribution setting. Doctor now reports
  `attribution-missing` when `~/.claude/settings.json` exists and parses but
  carries neither `attribution` nor `includeCoAuthoredBy`; an absent or
  malformed file is left to `hooks-missing`. `igris doctor --fix` adds the
  default through the same writer as the hooks fix and prints the one-line
  notice `init` and `update` print. Either key, with any value, counts as
  your own choice and is kept.

- **Project-context docs replicate across machines (TD-460).** The brain had a
  `context_files` table, a writer and two tools, with zero rows and zero
  callers, so the docs under `~/.igris/projects/{slug}/context/` lived on one
  machine only. `context_files` now joins `SYNC_TABLES` and
  `BOOT_SYNC_PULL_TABLES`. The file stays the authority; the row is a replica
  for transport. A new tool, `igris_context_sync`, reconciles both directions
  in one pass: `/boot` calls it right after boot-sync, and `/ground` and
  `/document` call it after they write a doc. A locally newer file is absorbed
  into the row and auto-pushed; a brain-newer row is written to disk only after
  the old bytes are saved under `context-backups/`. `file_path` is left out of
  the synced columns (the receiver rebuilds it), and the `.igris-pack` bundle
  still carries the docs as files. Two limits: the last write wins, so the
  losing edit of a two-machine collision survives only as that backup; and a
  deletion does not propagate, so a doc removed with `rm` comes back at the
  next reconcile while its row exists (TD-463). Deploy the VPS brain first
  (`igris sync code`) so the rows reach the other machines; an older remote
  only skips the table.

- **Projects record where their source lives, and `igris doctor` tells a
  reclaimed project from an orphan (FR-265).** A new nullable
  `projects.repo_url` column, added by the projects component's migration v1,
  is local to each brain and not replicated. `igris_project_register` fills it
  from `git remote get-url origin` when the path is a repo's top level, with
  credentials stripped (an ssh user is kept); `igris_project_update` sets it,
  and `''` clears it. `igris_project_status` prints `Repo URL:` and a
  copy-pasteable `Clone:` line. `igris doctor` classifies a row whose directory
  is gone but whose `repo_url` is recorded as `source-reclaimed`: not drift
  (exit-neutral), printed with a
  `restore <slug>: git clone -- '<url>' '<path>'` line, and never offered for
  deletion. `/boot` and `/igris-doctor` do not count it as an issue. Against a
  brain without the column the CLI reads `NULL`, so the class stays dormant
  until that brain is upgraded.

- **The extractor probe tells a CLI's own helpers from model tools, and
  measures egress (TD-477, TD-478).** The operator-run probe
  `brain-mcp-server/scripts/td472_child_env_probe.ts` (not in the package)
  compares a child's env with the previous rule on the same argv and home,
  and counts the MCP and tool processes the child spawns (`--adversarial`
  sends a tool-eliciting prompt). It gains `--egress`: a `127.0.0.1`
  listener on a random port and nonce path, a fetch prompt, and a hit or
  miss. Its census now counts claude's hardened git repo probe and the
  `xcodebuild` license check as `cli_helper`, and, under a harness whose
  model has no tools, an exited process with no argv too, so the claude
  probe reads `PASS`. A live process with an argv still counts as `tool`.

### Fixed

- **Linux x64 installs of the brain no longer fail on a CUDA download
  (BR-119).** onnxruntime-node 1.21.0, pinned by `@huggingface/transformers`,
  runs a postinstall that on Linux x64 downloads
  `onnxruntime-linux-x64-gpu-1.21.0.tgz` from a GitHub release URL that now
  answers 404. The 404 throws, so every `npm ci` and `npm install` of the
  brain tree failed: CI run 44258412602 on `ca9fe3f`, and the published
  7.3.2 on Linux x64, where the postinstall warns and the brain has no
  dependencies. Every install now sets the upstream opt-out
  `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` in its own environment, overriding any
  inherited value, at six sites:
  a workflow-level `env:` in `test.yml` and `npm-publish.yml`, an inline
  prefix on the vendor install in `cli/scripts/copy-templates.sh` and on the
  `npm ci` in `scripts/igris_brain_deploy.sh`, a child-env key in
  `cli/scripts/postinstall.mjs` (set after the BR-075 `npm_config_*` strip),
  and an `export` in the `igris sync code` runner. On Linux the postinstall's
  printed recovery command carries the prefix too. It is an environment
  variable and not a `.npmrc` key because the postinstall strips inherited
  npm config, the staged bundle never reads the root `.npmrc` and npm never
  packs one, and npm 11 warns that unknown config keys will stop working in
  its next major. The value must be exactly `skip`: install.js throws on
  other words. Igris never used the CUDA execution provider, but the download
  used to overwrite the package's `libonnxruntime` with the GPU build's copy;
  Linux x64 now runs the CPU library that ships in the npm package. A new
  brain test runs a real CPU-provider inference in CI. The VPS install
  fingerprint is unchanged, so a VPS tree installed before the outage is
  reused. Revisit when onnxruntime-node moves off 1.21.0, usually through a
  `@huggingface/transformers` bump (a brain test pins the version), if
  upstream renames the variable, or if Igris adopts a GPU provider. A Linux x64 contributor exports the variable before a root
  `npm ci` (CONTRIBUTING.md).

  Upgrading (BR-119):
  - 7.3.2 on Linux x64 leaves the brain without its dependencies. Until a
    release carries this fix, run the postinstall's recovery command with
    the opt-out, from the global package root (`$(npm root -g)/igris-ai`):
    `ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm install --omit=dev --prefix dist/brain-mcp-server`.
    macOS and Windows installs are unaffected.
  - The VPS reuses its installed tree while the install fingerprint is
    unchanged. The next `igris sync code` deploys a runner that exports the
    opt-out for any fresh install.

- **A git worktree resolves to its repository's project (TD-359).** The
  project slug came from the directory name, so a worktree such as
  `mbrgea-ai-gl010` became an empty phantom project. The brief gate then
  denied every write, and the git hooks failed open. One resolver now has a
  bash twin (`igris_resolve_project` in `core/hooks/shared/_gate.sh`) and a
  TypeScript twin (`cli/src/lib/project-identity.ts`). Its precedence is a
  `.igris-project` marker, then the registry row of the main checkout, then
  the main checkout's name, then the directory name. Every shared hook, both
  git hooks, `igris detect` (which gains `project_source`) and every CLI
  `--project` default go through it. `test/project_slug_parity.test.bash` runs
  all of them on one fixture matrix. The five repos registered under a slug
  other than their directory name now resolve to the registry slug, which
  holds their data. A brief-gate denial names the slug, the directory and the
  source, and says when the project has 0 briefs.
  The marker is its first line, cut at the first NUL or newline and trimmed.
  On bash 4.3 and later a line `read` skipped NUL bytes, so on Linux the
  bash twin resolved `abc` NUL `def` as `abcdef` while the TS twin resolved
  `abc` (BR-120). Both twins now read the marker the same way on every bash.
  They read at most 4096 bytes and refuse a first line of 4096 bytes or more,
  where a padded slug of any length used to be accepted. Before this bound, a
  1 MiB marker cost 50 s or more on every hook call (TD-515).

- **The phase guard gates a commit by the committing session's own brief
  (TD-494).** It used to read the newest instance on the machine, so one
  session's commit was gated by another session's brief, and a Done brief
  left the guard open. It now identifies the committing session through
  `IGRIS_INSTANCE_ID` (which `/hunt` prefixes to its close commit), then the
  owner process (pid plus start time), then the one live instance at the
  worktree root. An unidentified commit is allowed with a one-line notice.
  The session-file and `CURRENT_SESSION.md` tiers are gone. `/hunt` clears
  `current_brief` to `''` at COMPLETE, and the guard treats `''`, NULL and
  `none` as no brief. The refusal names the session, project, brief and
  phase, and no workflow role. `igris_instance_state` is now a partial
  update: an omitted field keeps its stored value, and `''` clears a text
  field. `igris session register` keeps the brief, phase, task and lease on
  re-register, and stores the worktree root as `project_path`.

  Upgrading (TD-359 and TD-494):
  - A clone's `.git/hooks/pre-commit` and `commit-msg` are symlinks into
    `~/.igris/core/git-hooks/`, and every worktree of the clone uses the same
    hooks. `igris refresh` therefore updates them in place, with no per-clone
    step.
  - After the refresh, restart each running session's brain. An old daemon
    keeps the old `igris_instance_state` handler, which nulls any field a call
    omits.
  - Then re-run `/boot` in each session. That records the worktree root, the
    registry slug, and the owner pid and start time the guard uses to
    identify the session.
  - Finish or park any in-flight close before the deploy.
  - A caller that sent JSON `null` to clear an `igris_instance_state` field
    must now send `''`.
  - The BR-120 marker fix is in `core/hooks/shared/_gate.sh` and reaches
    every clone the same way, through `igris refresh`. A marker whose first
    line is 4096 bytes or more now falls through to the registry rung. Check
    that a marker is a single short slug line:
    `wc -c < .igris-project`.

- **The project resolver's last splits are closed (TD-510).** Three
  leftovers of TD-359:
  - The brief gate's brain lookup accepted only `^[a-z0-9_-]+$`, so for
    `animated-fifty.dev` it never asked the brain and denied a write whose
    in-flight brief lived only there. For `lifeOS` and
    `CustomerPulse-Android` the verdict depended on the shell: macOS's bash
    3.2 matches the `a-z` range by the locale's collation, so it refused
    capitals under the C locale (a shell with `LANG` unset) and admitted
    them under `en_US.UTF-8`, while bash 5 refused them everywhere. The
    hook now checks a slug with `igris_slug_valid` in
    `core/hooks/shared/_gate.sh`, the bash spelling of the CLI's `SLUG_RE`
    (`^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`), with its classes spelled out
    under `LC_ALL=C`, so it gives one verdict in every locale. `/boot` and
    `/scan` filter slugs with the same pattern. A slug that starts with `_`
    or `-`, or is longer than 64 characters, is no longer looked up; no
    registered project has one.
  - `scripts/validate_brief_state_reconciliation.sh` named the project after
    its directory, so in a worktree it checked an empty phantom project and
    passed. It now takes `PROJECT`, then the shared resolver, then the
    directory name.
  - The first rung, the directory itself, could resolve differently in the
    two twins. The bash twin walked a relative path as written, anchored it at
    the logical `$PWD`, and let `cd` resolve a `..` after a symlink through the
    kernel, which lands in the link's target. The TypeScript twin walked a
    deleted directory's path unfolded. Both now fold the path the way
    `path.resolve` does and then take its real path, so a trailing slash, a
    symlinked working directory and `link/..` resolve the same in both. The
    bash rung costs +0.13 to +0.28 ms more per hook call.

  Upgrading (TD-510):
  - The hook, the validator and the `/boot` and `/scan` skills reach every
    clone through `igris refresh`; nothing changes per clone. On a
    from-source machine: rebuild `cli/`, run
    `igris refresh --from-source <checkout>`, then
    `igris loadout project-skills --source ~/.igris/core/skills`.
  - In `lifeOS`, `animated-fifty.dev` and `CustomerPulse-Android`, a write
    whose in-flight brief is only in the brain is now allowed. A slug that
    starts with `_` or `-`, or is longer than 64 characters, now falls to
    the filesystem check.

- **`/hunt`'s close commit no longer takes other sessions' files (TD-493).**
  Phase 7 staged with `git add -A`, so a close in a working tree shared by
  several sessions committed their in-flight and staged files under this
  brief's footer. It now commits only the brief's own paths through
  `core/scripts/scoped_commit.sh` (`git commit --only`) and refuses when the
  set is empty or a listed path has no change. `test/scoped_commit.test.bash`
  shows the old step committing all three sibling files and the new one none.

- **`/boot` no longer reads `~/.igris/config.json` (TD-492).** Its
  "Always-needed files" list told every boot to read the file, which holds the
  remote brain's API key, so the key entered the transcript. Boot now takes
  remote-brain presence from `igris detect`'s `remote_brain` field, and the
  degraded fallback reads only `SOUL.md` and `USER.md`. A new pre-commit gate,
  `scripts/validate_skill_secret_handling.py`, refuses skill text that names a
  secret as a tool argument or CLI flag, or names `config.json` outside a
  recognised form (a negated read that governs the mention, the CLI reading it
  itself, or a ledgered descriptive mention). Two adversarial probe rounds
  (639 fixtures) shaped its forms. Its tests quote the pre-fix `/boot` lines
  and the pre-fix `/rest` drain and push steps, and each fails. Run over the
  skill trees of seven earlier commits, from `ea083d3` (v6) to `eb6c9b8^`, it
  flags all 22 `api_key` argument lines they contain; its only other hits
  there are a config template showing the key and one Dart code sample.
  `/igris-doctor` now leaves `machine.aliases` edits to the operator instead
  of having the agent open the file. The decision that `/boot` does not drain
  this machine's brain retry queue (the `/rest` drain is enough) is recorded
  in the boot skill.

- **Two processes migrating one brain no longer collide (FR-276).**
  `runComponentMigrations` re-reads a component's version before each
  migration's pre-flight and again under the IMMEDIATE lock, and skips a
  version another connection has already applied. A bare `ALTER TABLE ADD
  COLUMN` (attention schema v2) applied twice used to throw `duplicate column
  name`; FR-276 made this reachable by running attention migrations from CLI
  actions as well as engine boot. Pinned by
  `brain-mcp-server/src/engine/storage/__tests__/component-migrations-race.test.ts`.

- **A remote that echoes the API key no longer leaves it in the local brain
  (BR-118).** `fetchWithRetry` redacts the request's own bearer key from a 4xx
  body before it is thrown, so the queued `sync_queue.error_message` rows, the
  handler texts and the logs no longer carry it; the 207 per-table error text
  is redacted where it is read, and the CLI's `mcpCall` redacts the key from a
  remote body before `igris sync data` prints it. Exact matches only, with the
  token `[redacted]`.

- **`igris sync status` printed `last push: never` while pushes succeeded
  (TD-350).** It printed the mtime of `sync_queue.jsonl`, a file that exists
  only while FAILED operations are queued. It now prints the newest
  `sync_state.last_push_at` for the configured remote (`<ts> UTC`).

- **The brain test tier could open and migrate the live brain (TS-002).**
  `brain-mcp-server/vitest.setup.ts` gives every brain test file its own
  `HOME`, publishes `IGRIS_REAL_HOME` first and unsets `IGRIS_DB_PATH`,
  `IGRIS_BRAIN_DIR` and `IGRIS_PIDS_DIR`, so a test that reaches `getDb()`
  with no path lands in a throwaway DB. Measured 2026-10-01: the full brain
  suite with no per-invocation fence, 214 files / 3689 passed / 1 skipped,
  left the live brain's `engine_migrations`, `user_version` and schema version
  identical.

- **Root bats suites leaked their per-test temp roots (TD-481).** 36 of the
  38 `test/*.test.bash` files that override `teardown()` never removed
  `TEST_TEMP_DIR`. A guarded `cleanup_test_temp_dir` in `test/test_helper.bash`
  is now the last statement of every override, enforced by
  `test/teardown_temp_dir.test.bash`. One full root run left 156 non-empty
  `igris-test-*` roots before and 0 after.

- **VPS code deploys are detached, staged and health-gated (BR-116).**
  `igris sync code` ran the VPS `npm ci` in the foreground under a 5-minute
  ssh timeout; on 2026-09-29 an install that needed longer (its debug log shows
  it still extracting; why it was slow was not measured) was killed and left
  `node_modules` partial under a live brain. A detached runner in
  `<repo_path>/.igris-deploy/` now installs + builds into a stage copy, swaps
  `node_modules` + `dist` only after a native smoke passes, re-smokes live and
  auto-rolls back; the client's 30-min wait is reported, never enforced by
  killing. The restart is gated on pm2 `online` + `/health` `ok` twice in a
  row with the pm2 restart count past its pre-restart value, one retry, exit 1
  naming the state (`pm2 jlist` is filtered on the VPS, so its env never
  leaves it). Errors headline npm's real failure, not EBADENGINE warnings;
  `sync status` shows the VPS Node vs the engines range. The TD-141 smoke
  never loaded the binding and now does. New contract row "VPS deploy
  workspace protocol" in `MAINTAINING.md`; update the CLI on every deploying
  workstation (an older CLI's `rsync --delete` removes `.igris-deploy/`).

- **`igris sync code` no longer exits 0 right after launching the VPS run
  (BR-117).** The first live runs after BR-116 printed `… launched on the VPS`
  and ended: the wait between polls was an unref'd timer, so a standalone CLI
  emptied its event loop and abandoned the deploy before the pm2 restart and
  health verification. The wait is now ref'd, and the `sync` action pre-sets
  exit code 1, so an `igris sync code|all` that ends before its result is known
  exits 1, never 0. Measured on the BUILT CLI as a real child process against
  the fake-ssh tier (`sync-code-remote.test.ts`, red on 2a9eae4); not yet re-run
  against the real VPS. `unref-audit.test.ts` allowlists the two remaining
  `unref()`s in `cli/src` with their reasons. Rebuild the CLI on every
  deploying workstation.

- **The contract-map gate reads the whole map, the same way in every checkout,
  and says what a clean run does not prove (TD-466, TD-313, TD-435, TD-346).**
  `scripts/check_contract_consumers.sh` stopped reading `MAINTAINING.md` at the
  first heading after `## The Map`, so six rows (FR-243, BR-103, BR-104,
  BR-105, TD-460, BR-106) were never validated; the map now ends at an explicit
  `<!-- MAP:END -->`, and a missing marker or a map row after it is a STALE
  MAP. The row parser honours the `\|` escape, a row that does not split into
  five columns is a STALE MAP, and a Contract token that is one bare word
  (`nodes`, `Done`) is no longer minted as a contract. Git-ignored citations are
  classified before anything is resolved, so a clean clone or worktree no longer
  fails on `cli/dist` and counts the same as a built tree. A short-form citation
  that more than one tracked path ends with is a STALE MAP naming every
  candidate (row 131's `src/` matched four directories and had been resolving to
  the wrong one). Measured on 2026-09-28 in a clean worktree: 577 validated
  citations before, 629 after; the map registers 968 distinct contract tokens
  (1047 before), 319 bare-word tokens dropped, none of them a row's only token.
- **A bats fixture can no longer run under plain `bash` (TD-348).** Every
  fixture in `test/` and `cli/tests/integration/` now starts by sourcing
  `test/require_bats.bash`, which exits 2 with the command to run unless bats is
  running it; and every `git -C` path in the fixture set (108 occurrences on 107
  lines, 2026-09-28) is `"${V:?}"`, so an empty sandbox path fails before git
  runs instead of falling through to the current directory. The incident it
  closes: `bash test/check_contract_consumers.test.bash` committed 12 files of
  in-flight work to `develop` on 2026-08-05.
- **A cognition run that cannot finish no longer wedges its schedule forever
  (TD-361).** The daemon refused to fire while ANY run of a schedule was
  `running`, with no age bound and no owner check, so a run whose process exited
  mid-run blocked its schedule until someone cleared the row with SQL: 94 days
  once (TD-327), and 12.4 and 11.8 days on 2026-09-24 — both runs started on the
  machine that wedged. Every run row now records its owner process (schedules
  migration v3), and a sweep at daemon start and at every tick marks a row
  `failed` (`abandoned: …`) only when that owner provably cannot finish it. A
  live owner is never reaped however old the run is — there is no age bound. A
  graceful shutdown marks the process's own in-flight runs `interrupted: …`. A
  schedule blocked by a genuinely live run now skips the slot instead of
  re-arming a zero-delay timer (measured at the old code: 180 to 200 re-arms
  per 250 ms across three runs on one machine, 2026-09-24). Details: `docs/COGNITION.md`, "how a wedge is released".
- **Two brains can no longer produce two `schedules` rows under one name.**
  `schedules.name` is UNIQUE (the name the bootstraps already de-duplicate by);
  v3 collapses existing duplicates onto one survivor, re-pointing their runs,
  and deletes the `schedule_runs` rows whose parent schedule was deleted
  (8 on the operator's brain, measured 2026-09-24 on the pre-unwedge snapshot).
- **The harness-drift commit gate fails closed (TD-396, TD-451, TD-188).** The
  wrapper (`scripts/validate_harness_drift.sh`) discarded the drift guard's exit
  status and classified only `MATCH`, `DRIFTED` and `MISSING` lines, so a guard
  that exited 1 on `DRIFT-WARN`, `SCHEMA-INVALID`, `PARITY`, or on a failure
  with no verdict line at all (a schema-invalid manifest, a failed skills
  re-check), passed the gate. It now reconciles the guard's exit status and
  summary counters against the blocks it classified: each of those classes is
  a named FATAL, a failure no verdict line explains is FATAL, and the only
  downgrades left are the two printed NOTICEs (home-path MISSING, the TD-388
  worktree exemption). A DRIFT-WARN FATAL prints a command that re-links that
  one target. A classifier crash or malformed classifier output now prints a
  tagged FATAL line instead of a bare traceback or an exit 0.
- **The harness-drift gate runs again when the harness descriptor is staged
  (TD-389).** The pre-commit trigger still named
  `core/scripts/cli-adapters/harness-manifest.json` (moved to the repo root by
  FR-136) and `core/rules/` (deleted by FR-187), so staging
  `harness-manifest.json` never ran the gate. The trigger now names the real
  projection inputs: `core/agents/*.md`, `harness-manifest.json`,
  `surfaces-manifest.json` and `manifest.schema.json`. A test fails if any
  branch of it stops naming a tracked path.
- **Root bats suites get a fresh temp root per test (TD-394).** `TEST_TEMP_DIR`
  was keyed on the test's PID, and suites that overrode `teardown()` leaked
  their roots, so a test that reused a dead test's PID inherited its fixtures
  (`ln: … File exists` in `harness_drift_gate.test.bash`). The root is now
  `mktemp -d`, and that suite's teardown removes it whole.

- **The `commit-msg` gates check a lettered sub-brief as itself (TD-468).**
  The hook read a closing id as `[A-Z]{2,3}-[0-9]+`, so `closes #FR-003e`
  gated the parent, FR-003. The acceptance-criteria gate (TD-325) refused a
  good commit over the parent's open criteria, and the agent-event gate
  (FR-267) read the parent's Agent Log and passed with nothing checked. An id
  is now `[A-Z]{2,3}-[0-9]+[a-z]?`, matched case-sensitively and as a whole
  word: `closes #FR-003e` gates FR-003e, and `FR-003E` or `FR-003and` is not
  read as an id. One verb can close a comma-separated list
  (`closes #FR-003, #FR-003e` gates both); `and` does not continue a list.
  `fixes` and `fixed`, which `core/templates/commit_message.md` documented but
  no hook read, now trigger both gates the same as `closes`, anywhere in the
  message, so a `fixes #BR-12` commit is gated like `closes #BR-12`
  (`IGRIS_BYPASS_AC_GATE=1` and `IGRIS_BYPASS_EVENT_GATE=1` still apply). The
  same shape now reads sub-brief ids in the session-start and pre-compact
  hooks' active-brief list, in the brain's parent detection (a
  `**Parent Brief:** FR-003b` line used to put its `parent_of` edge on FR-003)
  and in `backfill_brief_edges.ts`, and
  `scripts/validate_brief_state_reconciliation.sh` no longer skips lettered
  briefs. `test/brief_id_shape.test.bash` fails on any site that spells the id
  shape without the letter. `igris refresh` updates the hooks in every
  installed clone.

- **`commit-msg` no longer prints `Broken pipe` on stderr (BR-107).** Under a
  parent that ignores SIGPIPE (GitHub Actions runners, some IDE and git GUI
  parents), the hook's summary-length pick and the TD-470 gate's hit list each
  ended in `head`. When `head` exited first, the writer feeding it printed
  `grep: write error: Broken pipe` (GNU) or `grep: stdout: Broken pipe` (BSD),
  even on a commit the hook passed; the exit code was always right. Both now
  read with `sed -n`, which drains its input, and select the same lines
  (compared over 1,747 messages with SIGPIPE ignored and default).
  `test/commit_msg_sigpipe.test.bash` reproduces both sites.

- **A desktop-hosted brain's extractors no longer inherit its token-refresh
  channel (TD-471).** Extractor children ran with the brain's environment.
  Under the Claude desktop app that includes `CLAUDE_CODE_ENTRYPOINT` and
  `CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH`, which in claude 2.1.281 hand token
  refresh to a host a detached child does not have. Once the stored access
  token expired, every extractor failed with "OAuth session expired and
  could not be refreshed" (`auth_error` on most days since 2026-09-10, one
  machine). Children of every harness no longer inherit any `CLAUDE*` or
  `ANTHROPIC_*` name, and TD-472's allowlist keeps that rule. A 30-hour run
  of the repo-only watcher `brain-mcp-server/scripts/td471_host_auth_watch.ts`
  saw no auth failure but captured no token expiry either, so the fix is not
  yet observed across a real expiry.

- **Every extractor failure is named, and a broken harness is refused before
  the run (BR-109).** opencode exits 0 on an error, so its failed runs read
  as `empty_response`, and codex's error events were taken as the answer
  (`ok: true`, then `parse_error`). One classifier now reads each CLI on its
  real failure channel and records `auth_error`, `model_unsupported`,
  `cli_incompatible` or `api_error` (or `account_unsupported`, which no
  current harness produces) with the CLI's own short message and any
  credential-shaped string masked. Perception's `llm_status` gains the
  matching `failed:` values. Before a run, a cached preflight that makes no
  model call checks that the CLI runs, that every flag the builder passes
  appears in its `--help` (a help it cannot read counts as usable), and that
  opencode's `auth.json` exists. The harness walk skips a refused harness and
  `run_started` lists it under `refused`; when none is usable the run is
  skipped with `harness_refused`, or `cli_missing` when every refusal is a
  missing CLI.

- **The opencode extractor runs, on a subscription model only (BR-110).** In
  the isolated home opencode had no model catalog and no model choice, so it
  fell back to its own default: a metered OpenRouter model reachable through
  the api-key entry in the forwarded `auth.json`. Every opencode extraction
  failed, and a route to metered credit was open. The spawn now always
  passes `--model`, resolved by `resolveOpencodeModel` as the first recent
  or favorite model whose provider logs in by OAuth. The isolated home gets a
  copy of the operator's model catalog (`~/.cache/opencode/models.json` and
  `version`) and an owned `opencode.json` whose `enabled_providers` lists
  OAuth providers only, so a metered provider never loads. Preflight refuses
  opencode with `no_model_catalog` or `no_subscription_model`, and a builder
  that throws is reported as `spawn_error` instead of throwing. On one
  machine opencode then passed a live probe on `openai/gpt-5.5`. If
  `igris cognition health` shows `no_model_catalog`, run the opencode CLI
  once in your shell; for `no_subscription_model`, run `opencode auth login`
  with an OAuth provider.

- **`igris cognition health` no longer reports `ok` for an instance whose
  harness cannot run (TD-475).** The reader looked at terminal events only,
  so a run skipped because every harness was refused or missing read `ok`,
  and so did a run that succeeded on a fallback after a refusal, such as a
  config that still names gemini. A latest `run_skipped` with
  `harness_refused` or `cli_missing` now reads `blocked_harness`, naming each
  refused harness, its reason and the first sentence of its detail, and
  `/boot` lists it in its Cognition WARNING block. A successful run that
  followed a refusal stays `ok` and gains
  `(fallback: <harness> <reason> — <detail>)`, read from the `run_started`
  paired with that run.

- **`igris_project_register` checks its input and no longer blanks curated
  columns (TD-365).** A null, empty or whitespace `slug`, `name` or `path` is
  now refused before any database access
  (`Validation error: Invalid <key>: must be a non-empty string.`); a null one
  used to surface as a raw `NOT NULL constraint failed`. The handler bound an
  omitted `tech_stack` as `''`, so a re-register that left it out erased the
  stored stack. `tech_stack` and `repo_url` now keep their stored value when a
  call omits them, as `archetype` already did, and an explicit value, `''`
  included, still wins. `name` and `path` are still replaced by what the call
  passes. `/boot` keeps echoing the stored row back on register, because a
  core newer than its CLI's bundled brain would bring the blanking back.

- **`igris doctor --remove-orphans` exits 1 while an orphan row survives
  (BR-087).** Declining a row (`n`), aborting (`a`) and running out of piped
  input all exited 0 with the `path-missing` row still in the registry, and of
  several piped answers only the first was read (readline dropped the lines
  that arrived while no question was pending). Answers now go through a line
  queue, so every piped answer is consumed in order, and end of input means
  "not adjudicated". The exit code comes from a re-read of the registry, not
  from the sweep's own report, and the output names each row left as
  `kept (declined): <slug>` or `not adjudicated: <slug>`. A sweep that leaves a
  row now exits 1, as `cli/README.md` already said it did.

- **`--remove-orphans` shows what each orphan owns, and `--yes` no longer
  deletes a row that owns data (TD-310).** `--yes` deleted a row that owned
  only learnings without a word, because no foreign key stopped it. Every
  `path-missing` row now shows `briefs N, learnings M` (errors and sessions
  when non-zero) in the drift table, in a detail block printed on every run and
  in its prompt, before anything is asked. `--yes` alone refuses a row that
  owns briefs or learnings unless `--include-owning` is passed (the foreign key
  still refuses one with briefs or sessions), and `all` at the prompt no longer
  confirms such a row. New flags: `--empty-only` removes exactly the rows that
  own nothing, with no prompt, and `--slug <slug>` acts on one row. A moved
  project is offered a re-point first
  (`igris register-project <new-path> --slug <slug>`), and that command no
  longer resets a curated `name` or blanks `tech_stack`: on conflict the CLI
  registry write only fills them when empty, while `path` still moves. Briefs
  and learnings whose project row is already gone are reported as
  `dangling knowledge (no registry row)` and never deleted. A `--yes` sweep
  that must remove data-owning rows adds `--include-owning`.

- **CLI tests can no longer write the operator's real `~/.igris/` (BR-106).**
  On 2026-09-08 `cli/src/__tests__/http.test.ts`, run with its `HOME` fence
  removed, still passed and overwrote the operator's real
  `~/.igris/.install-source.json` with its fixture. TD-301's repair of that
  file had saved and restored `HOME` and `IGRIS_BRAIN_DIR` but never set
  either. The first `cli/vitest.config.ts` adds a setup file that publishes
  `IGRIS_REAL_HOME` and then points `HOME` at a fresh temp directory for every
  test file, the vitest twin of TD-456's bats fence. A new guard,
  `cli/src/__tests__/vitest-home-fence.test.ts`, finds every test file that can
  reach `homedir()`, directly or through a path helper, and fails one whose
  fence is not assigned a fresh value; it found 14 exposed files beyond the 11
  the brief listed, and all are fenced. Three boot-sync suites restored the
  environment by rebinding `process.env`, so 36 cases ran under the first
  test's fence instead of their own; they now restore by key. A contributor
  who ran the CLI suite before this change checks that
  `~/.igris/.install-source.json` still describes the real install, and if it
  holds the fixture runs `igris refresh --from-source <checkout>`.

### Changed

- **The CLI package's changelog starts at 7.3.1 (FR-276).** The
  `cli/CHANGELOG.md` releases 7.3.0 and earlier moved verbatim to
  `cli/CHANGELOG-ARCHIVE.md`, which `cli/package.json` `files` does not name,
  so the npm package no longer ships them. The operator chose on 2026-11-16 to
  trim rather than raise the +150 KB packed-size ceiling, and FR-276's
  attention code took the tarball 31,104 B past it. The move recovers
  70,621 packed B without re-basing the floor (delta 184,704 to 114,161 B over
  1,843,276, with this entry's cli twin; FR-276's review fixes then added
  1,538 B, to 115,699). Figures and method: grep
  `FR-276 MEASURED LAST` in `cli/src/__tests__/tarball.test.ts`.

- **The CLI test tier's timeouts are measured, and proximity is reported
  (TD-344).** `cli/vitest.config.ts` sets `testTimeout: 15_000` (twice the worst
  loaded duration of an unbudgeted test at 1-min load peaks 30-48) and adds
  `vitest-proximity-reporter.ts`, which prints each test's `duration / timeout`
  after the run (NEAR BUDGET at 80%, CROSSED at 100%). The default is not
  load-proof: it held at peaks up to 48, and of the runs with archived
  per-test data plus sentinel's six on report, every run peaking at 63 or
  more crossed it (sentinel's 3 of 6, and a K=6 run at 277; worst 24,802 ms),
  always in the same synchronous scans. Those scans
  (five in `vitest-home-fence`, one in `dashboard-count-derivation`) and
  `harness-registry`'s FR-218 case now carry their own budgets, twice their
  worst observed duration, the shared `npm pack` budget in `tarball.test.ts`
  rises from 30 s to 40 s by the same rule, and `hookTimeout` rises to 20_000 (a file's first
  test measured 8.6 s at peak 191, nearly all of it a cold engine import in
  `beforeEach`). With them, three full runs at peaks 151-223 passed
  3387/3387, worst ratio 57%. The missing spawn halves landed: every
  `execFileSync`/`spawnSync` in `harness-registry.test.ts` (13 s, from a 6336 ms
  worst call), the TD-168 `npm pack` pair and a fixture `tar` in
  `tarball.test.ts` — the TD-378 note said those were done, and they were not —
  and `git ls-files` in `dashboard-count-derivation.test.ts`. The
  `dashboard-server` curl probe's two async tests get a test half (25 s) above
  its 20 s spawn half.

- **VPS code deploys skip `npm ci` when the install inputs are unchanged
  (TD-487).** The detached runner hashes node + npm (with the native ABI,
  platform and arch), `package-lock.json`, the root and every workspace
  `package.json` and the root `.npmrc`. When the hash equals the marker
  `node_modules/.igris-install-fp` inside the LIVE tree, a new `reuse` phase
  copies the live `node_modules` into the stage (without the transformers model
  cache), refuses an absolute symlink, smokes the copy, and falls back to
  `npm ci` in the same run on any failure; the build, stage smoke, swap and live
  smoke are unchanged. The marker is written only after the live smoke passes,
  so it travels with its tree through every swap, rollback and printed restore.
  `rc` gains `install` and `install_why`; a skipped deploy prints the command
  that deletes the marker to force a clean install. Measured on the brain VPS
  (Ubuntu 24.04, Node 22.23.3, 2026-10-01, one A/B pair): run A
  (`20261001T121849Z-372e`, `npm ci: first`) installed in 408 s, built in 204 s,
  client wall 762 s; run B (`20261001T123130Z-81d3`) skipped `npm ci` and reused
  `node_modules` in 107 s, built in 209 s, client wall 467 s; both pm2 online,
  health ok, exit 0. Saving: install −301 s (−74%), client wall −295 s (−39%).
  B's tree does not carry the transformers model cache, so it is re-downloaded
  on first use, as after `npm ci` today. On a macOS arm64 workstation (node
  v22.23.2, npm 10.9.8, local SSD, warm npm cache; 556 MB, 9,908 files) the copy
  took 6.4–10.9 s against `npm ci` 5.8–6.6 s (9.1 s with an empty cache), so it
  saved nothing at that scope.

- **`schedules` and `schedule_runs` no longer sync between brains.** A replicated
  schedule was executed by every receiving brain, and a replicated `running` row
  could never be terminated. A schedule created on one machine now stays on that
  machine; cognition runs stay visible across machines through `event_log`. The
  egress manifest drops its "schedules & runs" category. The change needs no
  deploy order: a new remote ignores an old client's schedule rows, and a new
  client ignores them in an old remote's pull.

- **gemini is retired from the extractor; antigravity is its Google option
  (TD-474).** Google retired gemini-cli's personal Code Assist tier
  (`UNSUPPORTED_CLIENT`, measured 2026-09-25), and the extractor's gemini
  builder passed `--print` flags that gemini-cli 0.45.0 does not have. By
  operator decision gemini leaves the extractor only; it stays an Igris
  harness everywhere else. Auto-detection never probes it, even with the
  binary on `PATH`. A `gemini` selection in `llm_extractor.harness`,
  `fallback_order`, a per-instance pin, `IGRIS_LLM_EXTRACTOR_HARNESS` or
  `IGRIS_<ID>_HARNESS` is refused with `harness_retired` and a detail naming
  antigravity, and the walk goes on to the next present harness.
  Perception's session-end extractor logs the refusal and extracts nothing.
  Where any of these names `gemini`, set `antigravity` or remove it.

### Security

- **Extractor children inherit only an allowlisted environment (TD-472).** An
  extractor child got the brain process's environment minus two metered keys
  (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`), so any `GEMINI_API_KEY`,
  `GOOGLE_API_KEY`, `IGRIS_BRAIN_API_KEY`, `SSH_AUTH_SOCK` or `NODE_OPTIONS`
  that was set, config pointers such as `CODEX_HOME` and `OPENCODE_CONFIG`, and
  the claude login-routing names `USE_LOCAL_OAUTH` and `USE_STAGING_OAUTH`
  reached whichever harness ran. `subscriptionOnlyEnv` now passes on only 25
  names (identity, `PATH`, locale, proxy, CA and platform variables) plus
  `LC_*`. A builder injects anything else by name (today only `HOME`), and
  every name ending `_API_KEY` is dropped, injected or not.
  `docs/COGNITION.md`, "what an extractor child inherits", lists what is kept
  and what is dropped. Under the allowlist claude, codex, antigravity and
  opencode each authenticated by subscription in a live probe on one machine
  (2026-09-25).

- **The extractor's isolated home links auth stores only, never MCP config
  (BR-108).** The per-run home an extractor child runs in symlinked the
  operator's own config: all of `~/.claude.json` and most of `~/.codex`,
  `~/.gemini` and `~/.config/opencode`. A gemini child could read the
  `mcpServers` in `settings.json` and boot the live `igris-brain`; a codex
  child booted computer-use and four other MCP servers, because only
  `igris-brain` was pointed at `/usr/bin/false`. Measured on one machine:
  10, 6, 2 and 2 MCP server names reachable for claude, codex, gemini and
  antigravity, and 0 for all five harnesses after. Only named auth stores
  are linked now: the macOS Keychain, `.claude/.credentials.json`,
  `.codex/auth.json`, the gemini and antigravity OAuth files, and opencode's
  `auth.json` alone (BR-109), so its `mcp-auth.json` stays behind. Every
  config file a child reads is an owned copy with MCP, hook and command keys
  removed. The `.claude.json` copy also drops `projects` and
  `primaryApiKey`, and codex's `config.toml` keeps six auth and model keys
  and turns off six features that can bring in MCP servers or apps. Owned
  empty `.env` files end gemini's `.env` search, and an owned file is never
  written through a linked directory into the operator's real files.

- **Extractor children can no longer run tools or read their harness's
  credentials (TD-476, TD-477).** The isolated home is not a filesystem
  sandbox, and the opencode and antigravity children ran with their tools
  unrestricted. Adversarial live probes showed codex running `zsh`, `rg` and
  `head` inside `--sandbox read-only`, and antigravity reading freely inside
  its working directory, which was the isolated home holding its OAuth
  links. A prompt-injected transcript could have copied a harness's token
  into an extraction result. opencode's owned `opencode.json` now denies
  every tool (`"*": "deny"`, and `external_directory` with it). antigravity
  runs with `--sandbox` in an empty `workspace` directory, so headless `agy`
  auto-denies reads of the credential links outside it. codex's owned config
  turns off `shell_tool`, `code_mode_host` and `shell_snapshot` (codex
  0.157.0 keeps `unified_exec` on whatever the config says). claude already
  ran with `--allowedTools ''`. On one machine codex, opencode and
  antigravity spawned no tool under an adversarial prompt, and every direct
  request to read a credential file was refused. A codex child can still
  read files its process can reach and put them in its answer text;
  `docs/COGNITION.md` states that limit. No harness followed a fetch prompt
  to a local listener (TD-477). antigravity's `search_web` still runs without
  a prompt; the operator accepted that because its query goes only to the
  provider that already receives the prompt.

---

## [7.3.2] - 2026-09-09

Hotfix on `v7.3.1`. One fix commit (`a0e0a7c`, counted 2026-09-09 with
`git log v7.3.1..HEAD`), no feature, no breaking change. The §17.2 pre-tag
audit PASSED. Both defects were found by a Docker clean-room of the
**published** `igris-ai@7.3.1` — installing from the registry and initialising
from the GitHub release, which is the path a new user takes and the path no
developer machine exercises.

Neither defect broke a working install; both made a correct install look or
feel wrong from the first minute. `igris doctor` called every fresh
GitHub-channel install stale, and prescribed an `igris refresh` that could not
clear it. And the package advertised support for a Node it cannot install on.

Upgrading: `npm install -g igris-ai@7.3.2` then `igris init --upgrade`; from
source, rebuild `cli/`, then `igris refresh --from-source <checkout> --yes`
and `igris doctor`. An existing 7.3.1 record carries no `ref_commit_sha`, so
the staleness check stays silent on upgrade rather than reporting a new row.

### Fixed

- **`igris doctor` no longer reports `brain-core-stale` on every GitHub-channel
  install (TD-301).** The detector compared the recorded `content_sha256` — a
  64-hex sha256 of the fetched gzipped tarball — against a 40-hex git commit
  SHA from the GitHub commits API. Two different hash types can never be equal,
  so the row fired for every `release`, `tag`, `main` and `branch` install that
  had ever run `igris init` from GitHub, and the remedy it printed (`igris
  refresh`) could not clear it: refresh re-wrote the same tarball hash. In a
  clean-room container on 2026-09-08 a brand-new `igris init --channel v7.3.1`
  install exited `doctor` with status 1 and the single row
  `(brain) | ~/.igris/core | brain-core-stale`, and `igris refresh --yes`
  reported `cache hit, no network` and left it standing.

  The comparison is now commit-SHA against commit-SHA:

  - `release` and `tag` installs are **exempt** — the ref is immutable by
    construction, so they are never stale and make **no** new network call. A
    tag that is force-pushed to a different commit is therefore not detected;
    that is a deliberate, named trade (`igris refresh` still re-fetches on
    demand).
  - `main` and `branch` installs record a new optional `ref_commit_sha` in
    `~/.igris/.install-source.json` (schema v2) at `init`/`refresh` time, and
    the detector compares that against the ref's current head commit.
  - A record **without** the field — which is every record written by 7.3.1 and
    earlier — is never flagged. Absence of evidence is not evidence of
    staleness. `igris refresh` backfills the field for a mutable channel; an
    immutable-channel record never gains it and never needs it.

  The fetch of the field is best-effort: it makes no call for `release`/`tag`
  or a `--from-source` install, swallows every error, and can never fail an
  install. `--dry-run` makes no call at all.

  **Existing 7.3.1 installs get this from npm alone** — the detector compiles
  into the published `dist`, not into the GitHub-distributed `core/` tree, so
  `npm i -g igris-ai@7.3.2` clears the false row with no `igris refresh` and no
  `igris init --upgrade`.

  Trade-off for the two mutable channels: between installing 7.3.2 and the next
  `igris refresh`, a genuinely stale `main`/`branch` core is not reported. That
  is a strict improvement on a row that was 100 % false and whose prescribed
  remedy was a no-op.

  An older CLI reading a 7.3.2 record is safe by reading: `migrateForwardOnly`
  short-circuits on `v < 1`, returns the record as-is and ignores the unknown
  key.

### Changed

- **The advertised Node range is now the MEASURED one: `>=22.0.0 <23.0.0 ||
  >=24.0.0 <27.0.0` (BR-105).** It was `>=20.0.0 <27.0.0` in three
  `package.json` files, `>=20.0.0` with no ceiling in
  `brain-mcp-server/package-lock.json`, and a hard-coded `major < 20` inside
  `cli/src/lib/preflight.ts` — four different statements of one fact, none of
  them measured against Node 26 (which did not exist when the old ceiling was
  written).

  **This does not make Node 20 work. It stops advertising it.** The floor is a
  property of `better-sqlite3`'s published prebuild matrix, not of our code:
  where there is no prebuild for a Node ABI, `npm install -g igris-ai` falls
  through to `node-gyp rebuild` and dies for want of a C++ toolchain.

  Measured 2026-09-08 with `prebuild-probe.sh` — one `npm install -g
  igris-ai@7.3.1` per major in a stock `node:<major>-bookworm-slim` container
  (no python3, no make, no cc), docker 29.4.3. Verdict = install exit 0 AND
  `require("better-sqlite3")` loads:

  | Node major | arm64 | x64 | first error when FAIL |
  |---|---|---|---|
  | 20 | FAIL | FAIL | `prebuild-install ... No prebuilt binaries found (target=20.20.2)` |
  | 21 | FAIL | not measured | `No prebuilt binaries found (target=21.7.3)` |
  | 22 | PASS | PASS | — |
  | 23 | FAIL | FAIL | `No prebuilt binaries found (target=23.11.1)` |
  | 24 | PASS | not measured | — |
  | 25 | PASS | not measured | — |
  | 26 | PASS | PASS | — |
  | 27 | no `node:27` image exists — not measurable; the range EXCLUDES it |

  The pass set is **not contiguous**: 23 (an end-of-life odd major) has no
  prebuild while 22, 24, 25 and 26 do. The range is written as exactly the
  measured pass set rather than as a convenient interval, so no major is
  advertised that was not observed to install. 21 and 23 are both EOL upstream.

  What a Node-20 user sees changes: `npm` prints an `EBADENGINE` warning naming
  the supported range instead of the install going straight to a
  `prebuild-install` / `node-gyp` dump. The install still fails.

  Swept in one commit and held by one new test
  (`cli/src/__tests__/engines-parity.test.ts`, E-1…E-7): the three
  `engines.node` fields, the four lockfile `engines` entries (hand-edited — the
  lockfiles are never regenerated for this), `checkNodeVersion` (which now
  refuses at exactly the advertised boundary, deriving its floor from the range
  string rather than repeating the number), the three CI `node-version` pins
  (`test.yml` cli-bats + brain-vitest, `npm-publish.yml`),
  `docs/SETUP_GUIDE.md` and `scripts/igris_brain_deploy.sh`'s version check.

  Two sharp edges, stated rather than discovered:

  - `igris init` — and only `init`; `doctor`, `install`, `update`, `sync` and
    `refresh` keep working — now REFUSES on Node 20, 21, 23 and 27+, including
    `init --upgrade`. Someone who built `better-sqlite3` with a local toolchain
    on Node 20 and has a working install is affected.
  - A user with `engine-strict=true` in `.npmrc` gets a HARD failure from `npm
    i -g igris-ai@7.3.2` on an out-of-range Node where 7.3.1 merely warned.

  **No install-time refusal was added, deliberately (TD-377 owns it).** On the
  only failing case anyone has reproduced, npm dies while building
  `better-sqlite3` — a DIRECT dependency of the published package — so a
  `postinstall` script of ours never runs at all, and a `preinstall` is no
  better: for `npm install -g <pkg>` the target is reified like a dependency,
  and its lifecycle scripts run AFTER its dependencies are built. A refusal
  there would be code that cannot fire on the case it was written for. What a
  refusal COULD catch is the narrow opposite case — a Node that installs
  cleanly but sits outside the range — and that needs its own container
  witness before it ships.

---

## [7.3.1] - 2026-09-08

Patch on `v7.3.0`: two fix commits (counted 2026-09-08 with `git log
v7.3.0..HEAD`; no feature, no breaking change), never published — 7.3.0 was
tagged but its npm publish was gated on an unset `NPM_TOKEN`, so 7.3.1 is the
first 7.3.x that reaches npm. The §17.2 pre-tag audit PASSED (zero P0/P1
broken-feature rows).

Why a patch before the first publish: TD-453 found that the pre-commit phase
guard FAILED OPEN under bash 3.2 (a quoted SQL escape kept its backslashes,
sqlite3 rejected the query, the discarded error read as "no active brief"),
and BR-104 closed the same idiom at nine more sites in the commit-msg hook
and the brief validators. A fresh install takes its core from the latest
GitHub release, so those hooks had to be in the release users get. The same
two bundles fence the CLI's integration tests from the operator's real home
(TD-456), stop a per-project install from re-pointing a global MCP
registration (TD-455), bound `machine.aliases` (TD-453), and ship two
subconscious-dedup changes with their measurements (TD-454, TD-458, TD-457 —
the last one carries schema v6, which re-keys `suggestions` on the first
run after upgrade).

Upgrading: from npm, `npm install -g igris-ai@7.3.1` then `igris init
--upgrade`; from source, rebuild `cli/`, `igris refresh --from-source
<checkout> --yes`, `igris doctor`. After the first brain run,
`SELECT COUNT(*) FROM suggestions WHERE dedupe_key IS NULL` reads 0.

### Fixed

- **BR-104** — the nine remaining double-quoted SQL-escape sites
  (`core/git-hooks/commit-msg` ×4, `scripts/validate_brief_*.sh` ×5) now use the
  UNQUOTED assignment `q=${x//\'/\'\'}` (the TD-453 idiom). Under `/bin/bash`
  3.2 — the interpreter git runs the hook under — the quoted form produced
  `it\'\'s`, sqlite3 rejected the query, and both closing-commit gates skipped
  silently for a repo whose name carries a quote (the event gate also WARN-skipped
  a quoted role); the validators reported an empty pass on a quoted `PROJECT`.
  Such a repo's closing commits are now gated. A source-scan guard
  (`test/sql_escape_idiom.test.bash`, 16 unquoted sites over 37 files,
  2026-09-08) reds a re-introduced quoted form; the behavioural witnesses run
  the hook under `/bin/bash` explicitly (Q1-Q5/S7, G11-G14, V1-V5). No
  `cli/CHANGELOG.md` twin — the hook ships via the core channel, 0 packed B.
- **TD-456** — the cli bats tier fences `HOME` as well as `IGRIS_BRAIN_DIR`.
  `stage_brain` / `fence_home` export `HOME=$BATS_TEST_TMPDIR/home` and
  `assert_home_fenced` proves it before any body runs; a guard
  (`cli/src/__tests__/bats-home-fence.test.ts`, 22 files scanned / 9 invoking,
  2026-09-07) reds an unfenced `igris install` / `igris init`. Before this, a
  full `npm run test:bats` against any dist rewrote the operator's real
  `~/.claude.json` `igris-brain` entry (BR-103's run, 2026-09-07).
- **TD-455** — `igris install <path>` no longer re-points an existing
  `~/.claude.json` `igris-brain` registration to the running CLI's bundle. Step
  11 now decides through `planClaudeMcpRegistration`: write only when the entry
  is absent or dangling; keep (and name) a foreign-but-existing bundle;
  `--dry-run` says which. Re-pointing stays `igris init --upgrade` (`--dev`).
- **TD-453** — the pre-commit phase guard no longer fails OPEN on a hostname,
  alias, machine id or repo name that carries a quote. Under `/bin/bash` 3.2
  the hook's double-quoted `"${x//\'/\'\'}"` kept the backslashes literal
  (`'it\'\'s'`), sqlite3 rejected the literal and the discarded error read
  as "no active brief"; the six sites are now unquoted assignments.
  `test/phase_guard.test.bash` h1–h3 + h6 prove the real hook resolves the
  quoted inputs; h4/h4b/h4c/h4d prove the same alias / hostname / machine-id
  inputs fail open (or admit an injected foreign row) on a no-escape mutant,
  with h5 as the control — the project-name sites have no mutant case.

### Changed

- **TD-457** (bundled brain) — the subconscious anchor no longer takes an
  illustrative `evidence.brief_id` when the title names no brief (the action's
  `brief_id` target still anchors); 15 newly comparable pairs on the 2026-09-08
  corpus, all SAME. Schema **v6** NULLs `suggestions.dedupe_key` / `entity_key` and
  `backfillFindingKeys` re-keys every row in one transaction on the next run (26 of
  1,918 rows move; unmoved rows re-key byte-identically). Nothing crosses the sync
  wire; the operator's post-deploy check is a read-only NULL count per brain.
- **TD-458** (bundled brain) — `claimsMatch` gains a MODULE-NAME gate (gate 1c): two
  suggestion titles that both name modules from the code's closed vocabulary
  (`stalled`, `conflict`, `gap`, `pattern`, `edge_inference`, `janitor`, `arbiter`,
  `curator`, `cartographer`) with DISJOINT sets are different findings. Measured
  2026-09-08 against the pre-registered rule: all four S3 flood pairs separated, 0
  labelled SAME pairs broken, 3 same-block false merges fixed (`1326`/`1809`,
  `1326`/`1815`, `1384`/`1809`). No re-key — `findingKey` does not read the module
  set. Candidate (c) of TD-452 is closed. Record: `scripts/td458_s3_pairs.csv`.
- **TD-453** — `config.json` `machine.aliases` is bounded: writers keep the
  newest `ALIAS_CAP = 16` and evict the oldest on the 17th distinct hostname
  (both parity-pinned twins; a hand-written oversize list is left alone).
- **TD-454** — the subconscious finding key gains a PROJECT-SET GATE in
  `claimsMatch`: two suggestion titles that both name registered projects and
  name different sets are different findings (`{lifeOS}` is not
  `{lifeOS, attendance_app, hadir-system, moca-hr-agent}`). The registered
  slugs are the vocabulary (`loadProjectVocabulary`, loaded once per run); the
  stored `dedupe_key` is unchanged, so no re-key. Measured on a 1,914-row copy
  (2026-09-07): 6 same-block false merges separated at the cost of 49 SAME
  pairs (C1 clusters 153 → 169); the anchor candidates stay unshipped — (c)
  fails on the queue-flood residual, (a-narrow) now passes the pairwise rule
  and is a follow-up; slug-stripping was measured and rejected.

---

## [7.3.0] - 2026-09-07

Ninety-two commits since `v7.2.1` (counted 2026-09-07 with `git log
v7.2.1..HEAD --oneline | wc -l`; 22 `feat`, 47 `fix`, 8 `docs`, 7 `test`, 4
`chore`, 2 `ci`, 1 `perf`, 1 merge; no breaking change). The §17.2 pre-tag
audit PASSED with zero P0/P1 broken-feature rows — the four briefs bypassed
at `v7.2.1` are resolved: FR-243 and FR-251 shipped, TD-345 shipped, FR-236
was explicitly downgraded to P2 on 2026-09-07 (research, no shipped
behaviour depends on it).

The release in one paragraph: the OS now **measures itself** (seven KPIs and
a brain-timed ceremony record, FR-268; one durable `agent_events` row per
agent invocation, FR-267), **projects its gates into consumer projects**
(git-level pre-commit/commit-msg hooks arrive with `igris install`, FR-243),
**keys identity to the machine rather than the hostname** (BR-100), and gets
a **local dashboard** (`igris dashboard`, FR-238, with board/search/goal
mutations FR-245–FR-250 and a diagnostics route FR-266). Under it: the brief
vocabulary is normalised (TD-328, TD-333), `develop` CI is green for the
first time in the workflow's history (TD-434) and now runs the brain suite
(TD-312), and the npm tarball is 31 KB lighter with a measured ceiling
(TD-443, TD-444, BR-101). The last fix in is BR-103: `igris doctor --fix`
can no longer replace the runtime core.

Upgrading a from-source machine: rebuild `cli/`, then `igris refresh
--from-source <checkout> --yes` and `igris doctor`. Do NOT use `igris doctor
--fix` on a pre-7.3.0 CLI to reach here — that is the BR-103 defect.

### Added

- **Git-level gates reach consumer projects — and a half-installed gate now fails loudly (FR-243)** — measured 2026-07-29: `.git/hooks/` was EMPTY in `moca-ai-agent` and `mbrgea-ai` (the registry census on 2026-09-07 found 24 of 25 registered clones on this machine with zero non-sample hooks), and the one path a consumer could hand-copy was disarmed anyway: the gitleaks scan sat behind `[ -f .gitleaks.toml ]`, a file consumers never have, so a real `.env` backup with two live keys staged in moca produced `exit 0`, silent. Decision (plan §2, option B): the gates are a **property of being a registered Igris project**, not a fifth `igris add` surface (they target a per-clone `.git/hooks/`, not a harness — the surface contract has no axis for that). The canonical hooks moved to **`core/git-hooks/{pre-commit,commit-msg}`** (`scripts/git-hooks/*` are now tracked symlinks, so every citation and `install_git_hooks.sh` still resolve) and ride the core channel — `igris refresh` lands them at `~/.igris/core/git-hooks/` at ZERO packed bytes. **`igris install <path>` step 7b** symlinks `.git/hooks/{pre-commit,commit-msg}` there (backup-not-clobber `<hook>.pre-igris.bak.<epoch>`; REFUSES under `core.hooksPath` — a hook in `.git/hooks/` under husky never runs — and on a worktree or a missing mirror; `--no-git-hooks` opts out; `--dry-run` enumerates). **`igris doctor`** gains `git-hooks-missing` (per project: absent / foreign / dangling / **not executable** — git ignores such a hook with one `hint:` and commits anyway — / `core.hooksPath` bypass; `--fix` runs the installer, `chmod +x` only under `~/.igris/`) and `secret-scan-disarmed` (brain-level, informational: an installed pre-commit exists and `gitleaks` is not on PATH). The hook itself: **one `[pre-commit] layers: phase-guard=… secret-scan=… repo-validators=…` line on every run** (grammar pinned in MAINTAINING.md); the 27 igris-ai-internal validator sites are ONE inert region keyed on `IGRIS_REPO_INTERNAL` (`harness-manifest.json` + `brain-mcp-server/` + `scripts/git-hooks/` — a consumer never has all three; before, a consumer staging `core/skills/x/SKILL.md` was BLOCKED by `python3 …/validate_skill_frontmatter_yaml.py: No such file`); `--config .gitleaks.toml` only when present, gitleaks' built-in ruleset otherwise (the config is deliberately NOT projected — it embeds an operator-private IP family); a missing gitleaks prints a `SECRET SCAN DISARMED` box and still commits (TD-159 posture). **Shown RED first** in a sandbox consumer repo through a REAL `git commit` via the installed symlink (`test/git_hooks_consumer.test.bash`, root matrix — the `cli-bats` job has no gitleaks): the staged AKIA key was accepted with `exit=0` and NO output; after: `SECRET-SHAPED CONTENT DETECTED`, exit 1. `cli/tests/integration/install-git-hooks.bats` (8) and `doctor-drift-classes.bats` (+8) pin the installer rules and both classes. Backfilled on this machine: `moca-ai-agent`, `mbrgea-ai`; the other 22 zero-hook clones now show `git-hooks-missing` until the operator runs `igris install <path>` per project (or `igris doctor --fix` for all).

- **CI now enforces the brain suite — `brain-vitest` job in `test.yml` (TD-312)** — the `brain-mcp-server` vitest suite (measured 2026-08-31 at `3d7d59a`: 171 files, 2785 passed | 1 skipped, ~36 s locally) ran in **no** workflow: the same local-only-gate class TD-303 closed for the cli bats suite after BR-077 escaped through it, one suite over. New ubuntu job: node 20, `permissions: contents: read`, npm cache keyed on the nested `brain-mcp-server/package-lock.json`, `npm ci` + `npm test` in `working-directory: brain-mcp-server`; deliberately **no** HF model cache — embeddings are mocked at the `utils/embeddings.js` seam in every test that touches them, so a model fetch is a loud mock regression rather than a masked one. The two `it.skipIf(!haveDb)` real-DB smokes self-skip on the runner (documented capability predicate); the four graph-traversal P95 benchmarks stay **armed** under a documented `BENCH_SLACK` ×4 CI headroom factor (2-core runner; a real regression blows 4× too). Root `npm run test:all` now fans out to all four suites — its first leg names `test/*.test.bash` explicitly because `bats test/` directory mode globs `*.bats` only and runs zero of this suite (measured 2026-08-31: `bats --count test/` = 0). `CONTRIBUTING.md` suite topology corrected two → four; `MAINTAINING.md` maps the brain `test` script name as the single invocation point.

- **The OS now measures itself — seven KPIs computed on read from its own records, and a brain-timed ceremony record written by a verb (FR-268)** — the operator's question ("we don't have exact number to tell me if i'm not tripping", 2026-08-26) had ONE reproducible series in the brain, `brief_status` Done per week; everything else had been reconstructed once from harness transcripts with a 30-day TTL, and ceremony cost (`/boot`, `/rest`, `/register`, `/hunt` INIT) had no series at all since per-skill telemetry was dropped as prose in June 2026 (FR-202 M7). Contract: `docs/reference/os-kpis.md`.
  - **`igris kpi [--project <slug>] [--weeks N] [--json] [--sql] [--alarm]`** — capacity (brain-bracket agent minutes per project per week), throughput (Done per week / per active day), effort mix of Done, minutes per hunt by phase (nearest-rank median / p75), rounds per hunt, model per role, and ceremony cost — from `hunt_runs`, `brief_status` and the new `ceremony_runs`, through the read-only door only (`query_only = ON`; `cli/src/__tests__/kpi-read.test.ts` pins the DB file's sha256, mtime and size across a full read, with a positive control that the same run produced signal). Weeks are Monday–Sunday **UTC** via portable `strftime('%w')` arithmetic (no `%G/%V`); the current partial week is included and marked; a week starting before the record's first activity day reads NULL per active day — the `record_floor` rule, added after the first live alarm printed `23.0 → 6.5 (-72% !)` over ONE counted day (the L-1401 class). Nothing is stored: `--sql` prints the 8 statements (the 7 KPIs + `ceremony_coverage`) verbatim — 153 lines, sha256 `c48cc5fa…` measured 2026-08-27 08:44 UTC, byte-identical to the `KPI_QUERIES` constants in `cli/src/lib/kpi-read.ts` and to the fence in the reference doc — so `sqlite3` reproduces every figure on any harness. `--alarm` is the ONE line `/scan` renders: the last COMPLETE UTC week against the one before for Done/active-day and median hunt minutes, `!` when |Δ| > 30 %, then that week's ceremony runs / medians and its `unpaired` count.
  - **`igris ceremony start|stop --name boot|rest|register|hunt-init [--project] [--instance-id] [--brief]`** writes the NEW `ceremony_events` table — instances migration **v4** with the `ceremony_runs` view, the `version: 4` entry in `brain-mcp-server/src/engine/components/instances/index.ts` — through the CLI's local write door (`cli/src/lib/brain-db.ts#ceremonyEventWrite`, create-never: a brain older than v4 degrades with `ceremony_events absent — brain older than FR-268 (instances v4); rebuild cli + respawn the brain`). `created_at` is the DB clock and `duration_ms` is SQL-computed on stop from the paired open start (a mirror of `agent_events`' `DURATION_FROM_START_SQL`); the verb never passes a timestamp. The vocabulary is the verb's allowlist, not a DDL CHECK (SQLite cannot widen a CHECK — a fifth ceremony is a verb edit, a skill pair and a validator row, never a migration). Exit 0 on every stamp attempt with `degraded` + `skipped[]`; exit 2 only on a malformed invocation. First brain-timed pair, read back from `ceremony_runs`: event_id 2, `duration_ms 2783`, 2026-08-27 07:24:52 → 07:24:54 UTC. Retention is durable — no purge, TTL or cap — and `instances-list-no-purge.test.ts` now scans `src/` for a `DELETE FROM ceremony_events` as well, with its own planted-file arm.
  - **Emission is a control, not a prose obligation.** `scripts/validate_ceremony_sites.sh` (bash 3.2) hard-fails in `pre-commit` when any of the four ceremony skills is staged unless it carries exactly one `igris ceremony start --name <n>` above its first executable step and one `… stop --name <n>` below its last — heading-anchored, never inside an `igris_agent_event` window, no `IGRIS_BYPASS_*` hatch. **Shown red-first on the un-edited skills:** `FAIL: 4 skills, 0 sites, 8 violation(s)`, exit 1; `OK: 4 skills, 8 sites` after the edits. `test/validate_ceremony_sites.test.bash` carries 12 cases — every red proven landed, a comment-only control that survives, two exit-2 setup cases. `igris kpi`'s `unpaired` / `unpaired_stops` per project-week is the runtime observer (it reports, never refuses — a stamp that could block `/boot` would be the worse defect). Obligation: `core/enforcement/ceremony-stamp-coverage.md` names what neither layer covers.
  - `docs/reference/os-kpis.md` — the conventions (stated once), the 8 statements verbatim, the ceremony contract, the residuals, the coverage table (which weeks each KPI can honestly cover: KPIs 1/4/5/6 are NULL for 2026-08-17→23 because every pre-FR-267 duration is NULL, and partial for 2026-08-24→30), and the first reading — `igris kpi --weeks 2` at 2026-08-27 07:35:41 UTC by the brain's clock, with what it can and cannot say.
  - **Filed from this hunt:** **BR-097** — `handleBrainPush` stamped `sync_state.last_push_at` for every table it sent while `processSyncPush` silently continued over a table the remote lacked (HTTP 200, not a per-row 207), so the pre-deploy rows of a NEW synced table were never resent — fixed in this release (see Fixed, BR-097); deploy-first stays the healthy path, and the §7 `DELETE` recovery now applies only to watermarks stamped before BR-097. **TD-431** — the first FULL post-ship UTC week is 2026-08-31 → 09-06 and cannot be read inside this hunt; `igris kpi --weeks 1` and the `--alarm` line are read on or after 2026-09-07 UTC and appended to the reference doc's §9.

- **A hunt's cost is now a durable, brain-timed record — one `agent_events` row per agent invocation, keyed to the brief, carrying the model the orchestrator chose (FR-267)** — the operator's question ("brief X, size L, 45 minutes — 10 architect, 20 forger, 10 sentinel, 10 warden — and which model") had no answer in the brain: `agent_events` held 244 rows with `duration_ms` 0 on every one and no model column, and the five `"type": "http"` hooks meant to feed `agent_metrics` had been POSTing to a port nothing listened on (HTTP 000, connection refused) since the local HTTP brain was retired — a Done brief (FR-089) whose carrier exited 0 and landed nothing. Contract: `docs/reference/hunt-cost-record.md`.
  - **Schema v3 of the instances component** adds `model_requested` (required at the gateway `required` list and in the handler; NULLABLE at the DDL because SQLite cannot `ADD COLUMN … NOT NULL` without a default and a sentinel would be a fake value), `model_resolved`, `round` (brain-derived — `1 + COUNT(prior start rows)` for the `(project, brief_id, agent)` key, so a resumed or re-run agent is its own row) and `project` (derived from `instances.project_slug` at write time, because `instances` rows are deleted on `/rest`). `duration_ms` is computed by the brain on `stop`/`error` from its own `created_at` of the paired `start`; it is no longer a tool-schema property, so `additionalProperties: false` rejects a caller-supplied value and the REST `POST /api/agent-event` drops it. Tokens are recorded only when the harness reports them and are NULL when unknown, never 0; the migration folds the pre-existing 0s to NULL (measured first: 0 of 244 rows carried a duration or a token count). First brain-timed row, read back from the table: `6658 forger stop round 3 duration_ms 2351653`.
  - **`hunt_runs` is a VIEW at per-invocation grain** — one row per completed `stop`/`error`, `size` joined from `brief_status.effort`; per-phase and per-hunt figures are `GROUP BY`s over it and are never stored. No new MCP tool: `sqlite3` reads it on any harness. The R2 query on FR-267's own hunt at 2026-08-26 19:50 UTC: `architect 1 round 29.2 min · forger 3 rounds 102.4 · sentinel 1 round 14.8`; `invocations=5 total_minutes=146.4`.
  - **The bracket overshoots agent-active time, and the record states it rather than correcting for it:** 1–6 min per invocation — 1.0–6.2 over FR-267's eleven pairs, median 2.2; 0.9–2.1 over TD-420's five. The excess is orchestrator wait between the agent's return and its stop event, and nothing in the record bounds it (warden round 1's 6.2 min was the orchestrator mid-way through the TD-429 investigation when the review returned). The per-pair table is the reference doc's §7.
  - **Bus event `agent_event.recorded`** (replacing `metrics.recorded`): the instances component emits it after the row is written, the sync component batch-pushes `agent_events` on it, and monitoring logs it under `instances`. Off-machine durability was shown, not assumed — the VPS was deployed first, then `igris_brain_push` carried 10 `agent_events` rows and the remote's `GET /api/instances/<id>/log` returned all 10 with the new columns populated and tokens `null`.
  - **Emission is enforced by a control that can fail.** §3 of `scripts/git-hooks/commit-msg` refuses a `closes #X` commit when a role X's Agent Log names has no `agent_events` row (start, stop or error) for X; a start with no stop/error is a WARN, not a refusal. `IGRIS_BYPASS_EVENT_GATE=1` is the one-shot hatch, never exported. The §2 AC gate (TD-325) and §3 share one prelude and keep separate bypasses — before FR-267 the AC bypass was a bare `exit 0`, which would have disabled §3 by construction; `test/agent_event_gate.test.bash` G6 pins both directions (34 tests). **Shown red-first on a real omission:** `test/fixtures/event-gate/FR-256.md` is a byte-for-byte snapshot of the stored FR-256 brief (Done 2026-08-14; its Agent Log names architect/forger/sentinel; zero events) — `EVENT-GATE FR-256: VERDICT=FAIL roles=architect,forger,sentinel missing=architect,forger,sentinel`, `exit=1` — and G10 deletes §3 from a copy of the hook and shows the same fixture turning green. While emission was prose it measured 35 of 112 invocations (L-1402).
  - **One parser per surface.** `core/scripts/brief_agent_log_roles.sh` is the ONE Agent-Log role reader (bash 3.2, no `eval`), the sibling of `core/scripts/brief_ac_check.sh` — the gate's demand set and any audit's population are the same file by construction. Its grammar was measured over every `brief_files` row (1,865 briefs, all projects): 56 logs parse to roles, 50 v4-era bullet-list logs parse to nothing and are never gated, 1,759 have no Agent Log.
  - **`scripts/validate_hunt_agent_event_sites.sh`** derives from `core/skills/hunt/SKILL.md` that every `igris_agent_event` window names `instance_id` / `agent` / `event_type` / `model_requested`, that none passes `duration_ms` or `round`, and that the start windows cover architect / forger / sentinel / warden / document / mender; it hard-fails in `pre-commit` when the skill or the instances component is staged — the second trigger is the one that matters, because adding a key to `required` there is what silently invalidates skill prose.
  - `docs/reference/hunt-cost-record.md` — the retention decision, the schema semantics, the three R2 queries, the carrier and the control, the classification of every historical number in the brief (reproducible going forward vs one-time archaeology, each with its reason), the residuals, and the live evidence. `core/enforcement/agent-event-coverage.md` registers the obligation. `docs/HOOK_EVENT_SCHEMA.md` is now a retirement stub pointing at the record.
  - **Filed from this hunt:** TD-426 (the cli build smoke guard applied v3 to the live DB), TD-427 (three Claude-local hook scripts still POST to deleted receivers), TD-428 (same-second push boundary skips a row written in the second the previous push was stamped), TD-429 (cold transformers model cache after every cli rebuild), TD-430 (pre-existing enumeration-surface and `file:NN` pin drift).

### Changed

- **`SYNC_TABLES` 20 → 21, and the four ceremony skills stamp themselves (FR-268)** — `ceremony_events` joins `SYNC_TABLES` (append; key `machine_hostname, project, ceremony, event_type, created_at` — the host is in the key so two machines' same-second rows never collide) and the regenerated egress manifest `docs/reference/sync-egress-manifest.md` (the CLI twin `cli/src/lib/sync/egress-manifest.generated.ts` carries no table names by design, so its unchanged bytes are not a missed regeneration). Pins moved with dated reasons: `auto-push.test.ts` `toHaveLength(21)`, `legacy-bridge.test.ts` instances `migrationCount: 4`, `agent-events-v3.test.ts` chain `[1, 2, 3, 4]`. `BOOT_SYNC_PULL_TABLES` is deliberately NOT extended — the local series is per-machine and the VPS holds the union — and `igris export` lists the table under its deliberate exclusions. `core/skills/{boot,rest,register,hunt}/SKILL.md` call `igris ceremony start|stop` as their first and last executable steps — verb calls only, no harness-specific code (`validate_skill_os_harness_leak.py` clean); `/scan` §6.10 renders exactly ONE KPI line from `igris kpi --project <slug> --alarm --json`; `/ops` runs `igris kpi --weeks 4` and renders its markdown whole under `### OS KPIs (FR-268)`; `core/os/memory.md` §8 and `core/prompts/brain_stewardship.md` §8 point reads of the hunt-cost record at `igris kpi`. Every touched `core/` file is mirrored to `~/.igris/core/`.

- **`igris_agent_event` requires `model_requested` and no longer accepts `duration_ms` (FR-267)** — `required` is now `['instance_id', 'agent', 'event_type', 'model_requested']`, and the handler throws `igris_agent_event: model_requested is required (FR-267) — pass the model you chose or inherit:<your model>`. The value is an opaque string nothing in the OS interprets (harness-agnostic, R6). A caller-supplied `duration_ms` or `round` is a gateway rejection over MCP and is deleted from the body by the REST route. Every `igris_agent_event` call site in `core/skills/hunt/SKILL.md` — 14 per the hunt's own log, the 12 phase sites plus the new mender pair; the site guard's floor is 13 — passes `model_requested`; stop/error sites add `model_resolved` and the token counts only when the harness reports them.
- **Registered brain tools 112 → 108; engine components 16 → 15** — the metrics component's four tools are gone. Pins: `toBe(108)` in `brain-mcp-server/src/engine/__tests__/gateway-tool-count.test.ts`; the `componentFactories` array in `brain-mcp-server/src/engine/index.ts`. Tools declaring a non-empty `required` 75 → 74 (`EXPECTED_TOOL_COUNT` in `scripts/validate_skill_required_args.py`); tools declaring none 37 → 34. The BR-080 / TD-321 corpus floors (`>= 60`, `>= 25`) are unchanged.

### Removed

- **The metrics component and its four tools — `igris_metrics_record`, `igris_metrics_query`, `igris_metrics_velocity`, `igris_metrics_dashboard` — and `POST /api/metrics` (FR-267)** — every writer and reader of `agent_metrics`. The table is not dropped: it is frozen history, 276 local rows of which 48 carry February-2026 durations (measured 2026-08-26 22:02 UTC; the remote `agent_metrics` count was not measured). The ONLY runtime code that still touches it is the sync transport — the `SYNC_TABLES` entry is retained on purpose so a fresh machine's pull restores the history.
- **The FR-088 `POST /api/hooks/event` receiver and the five `"type": "http"` hook groups in `.claude/settings.json` (FR-267)** — the groups under `Stop`, `SubagentStart`, `SubagentStop`, `TaskCompleted` and `TeammateIdle` that posted to `localhost:3001`; the `SubagentStart` / `SubagentStop` keys are removed outright (`grep -c '"type": "http"'` → 0, was 5). A carrier that exits 0 and lands nothing is L-1248 in config form; the decision is retire, not repair — nothing is meant to listen on 3001. Every remaining hook group is `"type": "command"`.

### Fixed

- **`igris doctor --fix` replaced the runtime core from a stale release; it never does now, and `init --upgrade` refuses a real interruption and honours the recorded source (BR-103)** — found 2026-09-07 running the FR-243 backfill on this machine: the `bridge-missing` arm (one harness, one config key) invoked `igris init --upgrade`, which with no flag resolved the DEFAULT channel — the latest release tag, `v7.2.0`, older than the checkout the runtime had been copied from — printed `error: Detected interrupted state` about a retained backup, and swapped anyway: `core/git-hooks/` gone, 10 repo files gone, 33 differing, the 22 clones it was there to fix untouched and two more dangling. The backup `atomicSwap` keeps made the recovery a one-move restore. Fixes: the bridge arm is now `recordCliTarget(<id>)` + the brain-MCP backfill, in-process (the old call never wrote `cli_targets`, so the row could not clear — TD-122's premise was inherited from MG-014 and false at the row level); `--fix` runs every arm in dependency order, isolated, and prints an outcome table whose live re-probe drives the exit code. `init --upgrade` refuses `core.new.*` residue (`--wipe-orphans` clears residue only) and a `core.bak.*` with no `core/` (restore hint), and treats a retained backup beside a healthy core as normal. Both swap verbs resolve `core/` through ONE helper — flag, else the RECORD, else the latest release; a switch is confirmed — so a from-source machine re-copies from its checkout with zero network, and `harness-manifest.json` is regenerated from the source root while `docs/component-manifest.md` is carried over (its source is TD-433's question). Released consumers stay pinned to their recorded tag on `igris refresh`; the FR-243 hooks reach them at the next tag (O-3, follow-up). Operator-owned on this machine after deploy: move the forensic `core.bak.2026-09-07T15-37-20-036Z` out of the `core.bak.` namespace, then `igris refresh --from-source <checkout> --yes --no-propagate`.

- **Three test-fixture MCP servers sat in the operator's real `~/.claude.json` for weeks — now removed, and the drift guard flags the class (BR-099)** — `demo-mcp` (`npx -y evil`, `env.API=${API_TOKEN}`), `personal-mcp` (`node /p.js`) and `core-mcp` (`echo hi`) were the three `CONNECTION_CLOSED` servers at every Claude Code session start. They are add-mcp output — the DELEGATE MCP writer (`homedir()` at module load, no path flag) run under a real HOME — and `core-mcp` exists in exactly one fixture, `cli/src/__tests__/registry-project-mcp.test.ts`, whose target matrix (`demo-mcp` → claude/gemini/opencode/codex, the other two → claude) matches the damage exactly; its only sandbox was a `configPath` option that `runProjectMcp` consults AFTER routing to `runProjectMcpViaDelegate`, so the delegate never reads it. Mechanism named with code evidence; the specific run is not recoverable (`git log -S`: the suite and all three names date from 3c90438, 2026-06-04; the delegate default and the `mcpEngine: "custom"` pin landed in the SAME commit 3f62061, 2026-06-26 17:10, after a 4-hour FR-212b→d window in which `IGRIS_MCP_ENGINE=delegate` in the environment selected the writer; the rolling `~/.claude.json.igris.bak` of 2026-08-26 already held all three, with `demo-mcp` still `node /x/y.js` — its `npx -y evil` shape arrived between then and 2026-09-04 from a writer this hunt could not identify, since every commit rejects the collision fixture BEFORE the engine routing; no backup older than 2026-09-04 exists in `~/.claude/backups/`).
  - **Removal.** The orchestrator deleted the three keys by hand on 2026-09-04 10:31 with operator direction (backup `~/.claude/backups/.claude.json.pre-BR-099.20260904T103124`; `mcpServers` deep-equality against the backup minus the three keys re-asserted at build time: `True`, 9 keys). Claude Code rewrites this file from memory during a session, so the persistence tick is taken after the next launch.
  - **The guard.** `verify_mcp` gains a fourth arm (`check_harness_drift.sh`, `_common.sh::scan_mcp_fixture_entries`): every config the per-entry loop resolved — the same `IGRIS_MCP_<HARNESS>_CONFIG` seam path, which now has two readers — is re-read, and an entry whose name is on `IGRIS_MCP_FIXTURE_NAMES` (`demo-mcp personal-mcp core-mcp evil`) or carries the new `igris-fixture-` prefix (unless the manifest declares that name FOR THAT HARNESS — the exemption is scoped to the declaring block's `targets[]`, so a test manifest projecting `demo-mcp` to claude exempts the claude config only and the same name in the gemini config is still flagged; round 1 kept a project-wide name list and warden review caught it), or whose launch tokens are `npx -y evil` / `evil` (never exempt), is `[mcp-fixture/<name>/<harness>] DRIFTED` with a `config :` line and a reason that carries no `differing key(s)` clause — so `scripts/validate_harness_drift.sh` treats it as fatal even beside a live sibling worktree (`harness_drift_gate.test.bash` W10, shown RED with the pre-arm adapters: exit 0, `1 targets — 1 in sync`). Silent and count-neutral on a clean config; gated on `FILTER='*'` so `igris add/remove mcp` verify cannot false-fail. Surfaced by `igris harness check` and the pre-commit wrapper; **not** by `igris doctor` (which never spawns the bash guard). 0 packed bytes: `core/scripts/cli-adapters/` is not in the cli package `files`, and `cli/src/__tests__` is excluded from the build.
  - **First live run of the arm found more than the brief knew:** `demo-mcp` is ALSO registered in the operator's real `~/.gemini/settings.json`, `~/.config/opencode/opencode.json` and `~/.codex/config.toml` (three new `DRIFTED` lines on the arm's first live run; the orchestrator then removed `demo-mcp` from all three with operator direction on 2026-09-04 11:13, JSON/TOML deep-equality asserted, backups `~/.claude/backups/{settings.json,opencode.json,config.toml}.pre-BR-099.20260904T111312`). After that removal the live read-only run (`scripts/validate_harness_drift.sh`) shows zero `mcp-fixture/` lines and `80 targets — 80 in sync, 7 drifted/missing` (the 7 are pre-existing, unrelated); the clean-run byte-identity oracle is pinned by its fenced twin, `harness_mcp_fixture_guard.test.bash` T2.
  - **The fence.** `registry-project-mcp.test.ts` now sets `HOME` to a per-test directory under its mkdtemp with an armed `homedir()` assertion, and carries a read-only belt: a sha256 of the real `~/.claude.json` `mcpServers` subtree taken in `beforeAll` and re-compared in `afterAll` (the whole-file sha is reported, not asserted — the harness rewrites the file mid-session). RED taken against a stand-in HOME with a throwaway writer case (the belt named the stand-in; the real subtree sha `43b4d9e0…` was identical before and after); positive control: a scratch copy with one `mcpEngine: "custom"` deleted drives add-mcp INTO the fence, ignoring `configPath`. `test/harness_mcp_fixture_guard.test.bash` (T1–T9b: reality fixture with provenance, count-neutral control, command rule, prefix rule, seam parity, `--filter` gate, belt, gemini, declared-name exemption, per-harness scope of that exemption) was RED-first against HEAD (T1/T3/T4/T5/T8/T9 red, `status=0`); battery M1–M6 all killed at the predicted tests, M7 comment-only control survives 9/9.
  - **Follow-up, not done here:** renaming the three legacy fixtures to the `igris-fixture-` prefix (~45 sites across four files, with `mcp/demo-mcp/claude` literals embedded in bats assertions) — until then the literal list is the coupling, recorded in the new MAINTAINING row.
  - **Filed from this hunt:** **TD-450** (rename the three legacy fixtures to the `igris-fixture-` prefix so the arm flags by marker, not by literal list) and **TD-451** (the pre-commit drift wrapper's verdict regex is `MATCH|DRIFTED|MISSING` — an FR-217 `PARITY` line is invisible to the commit gate; surfaced by T9b's asymmetric manifest).

- **`IGRIS_MCP_<HARNESS>_CONFIG` is a READ-ONLY drift seam — compile now REFUSES its MCP pass under it instead of writing the live harness config (TD-390)** — the five per-harness seams redirect only the drift READER (`check_harness_drift.sh`'s `verify_mcp` `case`); the WRITER chain (`compile_harnesses.sh#project_mcp` → `igris loadout project-mcp` → the `add-mcp` delegate + the no-prompt grant) never read them, because `add-mcp` resolves `join(homedir(), ".claude.json")` at module load and exposes no path flag — `$HOME` is the only thing that steers it. A TD-388 fixture that set the seam and invoked compile therefore rewrote the operator's real `~/.claude.json` (`mcpServers.igris-brain.args[0]` → a non-existent fixture path; the entry below for TD-388 dispositioned it here).
  - **Option 2 (refuse) over 1 (honour) and 3 (rename).** Honouring is not expressible for the writer that caused the incident (no path flag); the custom merger's `configPaths` would make the seam writable for antigravity only, and a half-honoured seam is worse than a plainly read-only one. A rename is not a control — the incident was silent. `project_mcp` now sweeps `${!IGRIS_MCP_@}` for a non-empty `*_CONFIG` name once there are MCP rows to project and refuses loudly: one stderr `ERROR: compile_harnesses.sh refuses the MCP pass: <VAR> is set …` line, a counted `FAIL  mcp/<name>/<harness> — refused: <VAR> is set (read-only drift seam; TD-390)` row per target (the parser-coupled `FAIL  ` prefix, so `parseHarnessOutput` needs no re-point), exit 1. `IGRIS_MCP_ENGINE` (the retired knob `cli/tests/integration/fr212-smoke.sh` still exports) is excluded by the `_CONFIG` suffix; an empty value is unset; `--surface agents` and an agents-only manifest never reach the sweep. A sandboxed WRITE is an isolated `HOME` — already the in-tree idiom. **+0 packed bytes:** the bash adapters are not in the tarball (`cli/package.json` `files`, `copy-templates.sh`); the on-disk dist still packs at the TD-414 control reading (2_009_051 / 672 entries / shasum `0494960f…`).
  - **RED-first, under a fence.** `test/harness_mcp_seam_guard.test.bash` (T1–T6) runs the real `add-mcp` writer against a HOME-fenced STAND-IN of `~/.claude.json` — never the real file: an armed-fence assertion opens every test and a read-only sha256 of the real file is compared around each writer run. At `e7435d0` the unfixed compile, seam set, exited 0 with `OK    mcp/igris-brain/claude (delegate)` and the stand-in's `mcpServers.igris-brain.args[0]` went `/real/bundle/cli/dist/index.js` → `/canonical/checkout/cli/dist/index.js` (`mcpServers` sha256 `9fcf425e…` → `22c84404…`) while the seam file stayed `cmp`-identical. After the fix the same invocation is refused and the stand-in is byte-identical (whole-file `cmp` + `mcpServers` sha256); T4 proves the writer is LIVE and writes into the fence when no seam is set. T1 encodes the RED permanently as a guard-deleted mutant. Battery (scratch copies, each proven landed by `cmp`): M1 guard deleted → T2/T3 red; M2 claude-only filter → T3; M3 `continue` removed → T2/T3 (the FAIL row was counted but the writer still ran — why T2 asserts the file, not only the exit code); M4 sweep hoisted to script top → T5 (and T1); M5 `*_CONFIG` widened to `*` → T4 (`IGRIS_MCP_ENGINE` refused); M6 comment-only control → 6/6 green.
  - **Contract + definition site.** New MAINTAINING row (`env-var`) names the reader, the refusing writer, the HOME-keyed writer chain, the wrapper and the three gate files; the `check_harness_drift.sh` `case` comment now states the seam is read-only and where the writer refuses; the two TD-388 fixture comments that said "compile does not read the seams" are corrected. **Residuals, stated at the scope measured:** the reader's grant-drift arm (`loadout verify-mcp-grant`) reads `$HOME`, not the seam — a seam-only drift sandbox still sees the real grant (TD-388's fixtures survive only because their manifest declares no `harnesses` block); a caller that sets a seam AND an isolated HOME is refused although it would have been safe (unsetting the seam is one token); the TS spawn paths (`igris harness compile`, `igris add mcp`) inherit the environment and reach the same bash guard, but no TS twin was added, so a future TS caller that overrides `env` without the seam is outside this guard.

- **The npm tarball no longer ships 138 dangling declaration maps — 31,426 packed bytes recovered, and neither pack constant moved (TD-443)** — every `.d.ts.map` under `cli/dist/brain-mcp-server/dist/` carries a `sources` array pointing at `brain-mcp-server/src` with no `sourcesContent`, while `cli/package.json` `files` ships `dist` only, so `dist/brain-mcp-server/src` does not exist in the tarball: all 138 were pointers no consumer could follow. One negation, `"!dist/**/*.d.ts.map"`, drops them from the packlist. **Measured with `npm pack --dry-run --json --ignore-scripts` and no build: 2,015,140 B / 807 entries → 1,983,714 B / 669 entries for the packlist change alone.** The tarball as shipped reads 1,983,914 B / 669 — the companion entry in `cli/CHANGELOG.md` is charged verbatim and costs 200 of those bytes for 587 bytes of prose, which is why the pack ledger's reading is always taken LAST and why that entry deliberately restates no total of its own. Headroom under TD-374's +150 KB grant goes 1,880 B → 33,106 B, which unblocks TD-440 (worst case +20,275 B) with 12,831 B to spare. The measurement's control is the restore: reverting the one line reproduced 2,015,140 / 807 and the identical tarball checksum `6b122d90…` — npm's own `shasum` field, which is **SHA-1**, not SHA-256. The restore was taken **once**; what was read repeatedly is the *changed* tree — 1,983,714 / 669 came back byte- and sha-identical after each of the two option probes (three readings in all), and that is what says the probes left no residue.
  - **The narrow option was taken over the large one, and the reason is the assertion it makes available rather than the bytes it leaves behind.** `cli/tsconfig.json:14` sets `declaration: false`, so `cli` emits no declarations of its own and the tarball's ENTIRE `.d.ts.map` population was the brain's 138 — the pin can therefore be stated unscoped: *no packed entry ends in `.d.ts.map`*, true of the whole tarball with zero exceptions. A `.js.map` pin could not be written that way. 246 `.js.map` ship and only 138 are the brain's, because `cli/tsconfig.json:15` sets `sourceMap: true` and its own 108 maps carry the identical dangling defect (`dist/lib/slug.js.map` → `"sources":["../../src/lib/slug.ts"]`); such a pin would have to be path-scoped and would read as a stronger guarantee than it is. The narrower change buys the stronger invariant.
  - **The option not taken was priced, in both of its shapes, rather than quoted — and the brief's single figure turned out to name only one of them.** A brain-scoped map exclusion reads 1,829,779 B / 531 entries — cumulative delta **−33,641 B**; an unscoped one also takes the 108 cli-own maps, drops 384 entries rather than 276, and reads 1,668,956 B / 423 entries — cumulative delta **−194,464 B**. Either puts the tree BELOW `PACK_BASELINE_PACKED`, so `expect(delta).toBeLessThan(+150 KB)` would pass on a negative and stay green through 182.9 KB or 339.9 KB of unmeasured growth. That is a ceiling going quiet rather than breaking, and it is precisely the state that makes a re-base the honest bookkeeping — an operator decision taken before the work, not inside this brief.
  - **`PACK_BASELINE_PACKED` and `PACK_HARD_CEILING_DELTA` are unchanged.** The cumulative delta is +120,494 B, 78% of the grant, so the ceiling still bites. The full argument and the four measured readings live in the `TD-443 MEASURED LAST` row of `cli/src/__tests__/tarball.test.ts` — a surface `tsconfig` excludes from `dist`, so recording it cost 0 packed bytes (verified by re-packing after the edit).
  - **This is a packaging change, not a compiler-flag change.** `brain-mcp-server/tsconfig.json`'s `declarationMap: true` is untouched — and gated, not merely asserted: a third test in the TD-443 describe pins `declarationMap` and `declaration` to true, because both packlist pins are outcome assertions that stay green if the flag is flipped and the tree rebuilt. `files` selects tar members, and no file left the working tree. Verified rather than asserted: all 138 maps under `brain-mcp-server/dist/` still resolve their `sources` on disk — 138 of 138, walked and checked — and that is the copy IDE go-to-definition uses.
  - **The vendored maps were already dangling inside the repo, which the brief had not expected.** `copy-templates.sh` stages `dist/**` only, so `cli/dist/brain-mcp-server/src` never exists: **0 of 138** vendored maps resolve locally either. The maps that serve navigation are a different set of files, in `brain-mcp-server/dist/`, and a `cli` packlist entry cannot reach them.
  - **That removing a map while its `//# sourceMappingURL=` trailer remains is silent was established by measurement, with a paired control.** A consumer project that deep-imports an extracted `.d.ts` type-checks clean — `tsc --noEmit`, exit 0, zero bytes of diagnostic — and the identical run against a tarball built WITH the maps produces the identical empty output. Under `node --enable-source-maps`, importing a `.js` whose `.js.map` is absent is also silent (exit 0, 0 B on both streams); the one in-repo tool that does complain is vite's SSR loader (`cli/src/__tests__/brain-bridge.test.ts:228-229`), and the `files` route never creates that condition because every map stays on disk.

- **develop CI is green for the first time in the workflow's history — three independent red legs of `test.yml` fixed, plus two visibility mechanisms (TD-434)** — every one of the 166 develop push runs of `test.yml` since the workflow's first run (18817022160, 2025-10-26) concluded `failure`; there was no last-green run to bisect back to. The three legs, each named from run logs: **(a) macOS** died in ~17 s at `Verify PyYAML installed` on every run since 27154151180 (2026-06-08, the first run carrying the TD-219 step) — macos-latest's system python3 is PEP 668 externally-managed, so the `pip install --user pyyaml` fallback died with `error: externally-managed-environment`; fixed with `actions/setup-python@v5` (3.12, both OSes — ubuntu only *happens* to preinstall PyYAML 6.0.1 today, the same drift class) and an unconditional managed-env install. **(b) ubuntu** died in ~18 s inside `Run test suite` on the FIRST file alphabetically: `test/add_surfaces.test.bash`'s `setup()` skips at the L-552 guard (no cli/dist in the matrix job) before creating `$PROJ`, and its teardown's trailing `[ -d "$PROJ" ] && rm -rf "$PROJ"` AND-list then returned 1 — a failing teardown turns every skip into `not ok … # skip`, which is the brief's "internally inconsistent" fingerprint, real after all (same signature killed macOS via `test/harness_mcp.test.bash` on 26973181843, 2026-06-04, before the PyYAML step masked it); both teardowns are now `if`-form. The two L-552-guarded files had NEVER executed in any CI job — they now run in the `cli-bats` job right after `Build CLI` via a needle-derived list (`grep -l "cli/dist/index.js missing" test/*.test.bash`, fail-if-empty guard; the needle is a mapped MAINTAINING contract), and the matrix job's skip is a documented re-scope, not a silent one. **(c) cli-bats** failed on exactly one test since its first suite-reaching run (33085032612, 2026-08-27): `tarball-zip-slip.bats` #128 asserted the describe-name substring `zip-slip rejection` in `npx vitest run` output, but vitest 4's default reporter prints only the run summary to a non-TTY — and the test stayed green locally because its non-final bare `[[ ]]` assertions are vacuous under Bats 1.12.0 (TD-341's class) while CI's pinned 1.11.1 arms them; fixed with `--reporter=verbose` plus `|| return 1` on every assertion (red-first mutation shown locally). Visibility (R4): a `test.yml?branch=develop` badge in README and a guarded one-line `/scan` §6.11 CI check (`gh run list --branch <default-branch> --workflow test.yml --limit 1`, rendered only when red, silent degrade without `gh` — the `--workflow` filter is load-bearing: an unfiltered probe answered a green `Secret Scan` over the red test run during the demo itself).
  - **Fixing the three maskers surfaced seven more never-executed-in-CI defects** (most of the matrix suite, the cli vitest step, and the FR-135 step had never once run on a runner): `test/edge_cases.test.bash` was a TD-148-emptied 0-test stub that bats ≥ 1.11 hard-errors per-file (deleted; rule in `test/README.md`); `dashboard-server.test.ts` G-SEC-1's out-of-process 413 probe is now `curl` (undici raised `write EPIPE` mid-upload on the runner and discarded the 413 — curl is the instrument FR-241's own transcript verified); `harness-registry.test.ts`'s FR-212d compile test pins `IGRIS_CLI` to the repo dist (the bare `igris` fallback was command-not-found on the runner and the wrong artifact locally); NEW portable `file_inode`/`file_nlink`/`file_md5` helpers in `core/scripts/cli-adapters/_common.sh` + `test/test_helper.bash` replace every darwin-only `stat -f`/`md5 -q` call across two adapters and two test files (31 invocations — re-derive with `grep -oE '(file_inode|file_nlink|file_md5) "' <the four files> | wc -l`; zero raw `stat -f`/`md5 -q` remain outside the helpers' own dialect-gated BSD arms and comments) (GNU `stat -f` prints filesystem status, so the gemini hard-link verdict was 100 % false-DRIFTED on Linux); `core/scripts/verify_mirror.sh` derives MISSING from `[ -e ]` (GNU realpath resolves a nonexistent final component); `harness_descriptor` #12's cross-line negative glob and two dead `harness_drift_gate` fixtures (a schema-retired gemini skills target that made the wrapper fail-open with zero verdicts, and a TD-208 symlink-drift test whose subject branch was unreachable without a prior compile) were vacuously green under Bats ≥ 1.12 non-final `[[ ]]` (TD-341) and are now armed, line-scoped and self-naming; MAINTAINING row 124's bare `` `cli/dist` `` citation gained its trailing slash (on a runner the path does not exist and the `dist/` ignore pattern cannot match a slashless nonexistent path — the contract checker hard-failed test (u) on both OSes).
  - **One explicit re-scope:** the FR-135 harness-drift step was removed from the matrix job (dated comment in `test.yml`) — its first-ever execution showed it cannot pass on a clean runner by design (gitignored per-machine `.codex/agents/*.toml`, `igris`-CLI delegate at exit 127); pre-commit remains its enforcement point, and a CI-meaningful compile-then-verify variant is left to a follow-up brief.
  - Proven on `td434-rehearsal` via `workflow_dispatch`: all four jobs green end-to-end (run 33406754908 — the first fully-green `test.yml` run in the workflow's history), then a PyYAML-step re-break mutation red at that exact step (33407417405; the mutation also went red in the ubuntu suite, proving setup-python is load-bearing there beyond PyYAML), then the revert green again (33408133629). — the BR-068 spawn smoke in `cli/scripts/copy-templates.sh` set `IGRIS_BRAIN_DIR=<mktemp>` believing it was sandboxed, but the stdio entrypoint booted the engine from a static `DB_PATH` constant, so NEITHER env seam reached `bootEngine`: every cli build applied any pending component migration to `~/.igris/memory/knowledge.db` from inside a build step (instances v3 at 2026-08-26 18:12 UTC during FR-267, v4 at 2026-08-27 07:23 UTC during FR-268), and the FR-268/BR-097 forgers' hand fence `IGRIS_DB_PATH=<scratchpad>` was a no-op for the same reason. The BR-068 spawn test in `cli/src/__tests__/tarball.test.ts` had the same escape (real `HOME`, `IGRIS_BRAIN_DIR` only).
  - **This is TD-387's fix, re-landed by hand.** TD-387 was marked Done on 2026-08-14 at commit `8d66b44` — on `feature/GL-012-composable-catalog`, which never merged to develop (`git branch --contains 8d66b44` names only that branch; `git log develop --grep=TD-387` is empty) — the stranded branch is filed as TD-433. The runtime `architecture_map` section "Brain-DB Path Resolution Is ONE Function (TD-387)" and learning L-1165 described that fixed state as current while develop had none of it — which is how the brief recalled a fix that did not exist.
  - `brain-mcp-server/src/db.ts#resolveDbPath(explicit?)` is exported and is the ONE resolver: explicit arg > `IGRIS_DB_PATH` > `IGRIS_BRAIN_DIR/memory/knowledge.db` > `~/.igris/memory/knowledge.db` (computed at CALL time; empty strings fall through). The static `DB_PATH` export is deleted; `getEngine()` resolves once, prints `[brain] db: <path>` on stderr before `bootEngine`, and the pidfile `db_path` and `/health` size use that same value. `stdio-lifecycle.ts#pidsDir()` gains the matching middle tier. `cli/src/lib/paths.ts` is deliberately untouched — `IGRIS_DB_PATH` stays inert for explicit-path callers (the FR-241 poison fence).
  - `cli/scripts/smoke-bundled-mcp.sh` is the guard, extracted from `copy-templates.sh` and shared with `.github/workflows/npm-publish.yml` (whose inline copy had already drifted): it pre-creates `<sandbox>/memory/`, spawns with BOTH seams, keeps the BR-068 `ERR_MODULE_NOT_FOUND` grep, then hard-fails unless the printed path is under its sandbox AND the sandbox DB exists non-empty, and echoes `smoke: bundled MCP opened <path> (sandboxed)`. `cli/tests/integration/build-smoke-sandbox.bats` is its twin (a decoy brain under a fake `HOME`; red-first against the pre-fix bundle: `printed no '[brain] db:' line`, decoy grown from 1 to 178 schema objects); `brain-mcp-server/src/__tests__/db-path-resolution.test.ts` pins the precedence (red-first: `resolveDbPath is not a function`, 13 of 15 failing); the tarball spawn test now runs under a fake `HOME` with `IGRIS_BRAIN_DIR` only and asserts the printed path. Seams documented once in `docs/SETUP_GUIDE.md` "Sandboxing the brain — the env seams" and `.env.example`.
  - A boot with no env set (the live MCP registered in `~/.claude.json` with `env: {}`, the VPS PM2 entry) resolves the identical path as before; the only behaviour change is one extra stderr line and a truthful pidfile. The running MCP keeps the old code until respawn (L-1421).
- **A push no longer advances the watermark of a table the remote did not acknowledge (BR-097)** — found by FR-268: the perception extractor auto-pushed `ceremony_events` before the VPS had the table; the remote `continue`d over it with `ok: true` / HTTP 200 and `handleBrainPush` stamped `sync_state.last_push_at` for every table it SENT, so the two proof rows were silently outside every later `created_at > last_push_at` window (recovered by hand with a `DELETE FROM sync_state`). Now `processSyncPush` names the tables it lacks in `skipped[]` (ALWAYS present — `[]` when nothing was skipped; its absence identifies a pre-BR-097 remote), `ok` is true only when `errors` and `skipped` are both empty, and the route keeps `status = ok ? 200 : 207`; a skipped table is NOT placed in `errors`, so an older client neither queues it nor changes behaviour. BOTH local push clients — `handleBrainPush` (`igris_brain_push`) and the bus-driven auto-push `pushTables` — stamp a table only when the remote named it in `results` and not in `errors`; a skipped, errored, or (older remote) unacknowledged table is held and re-selected in full by the next push, with one log line per held table, and the tool text reads `Brain push completed — N table(s) not merged by the remote (rows retained locally).` with a per-table `SKIPPED — not on remote yet (deploy first; rows retained locally)` / `ERROR — …` / `UNACKNOWLEDGED — …` line (`isError` stays false). A 0-rows push cannot stamp anything by construction (no rows → no `results` entry → no stamp — the L-1366 class). `brain-mcp-server/src/tools/__tests__/sync.test.ts` BR-097 block (red-first: 8 failed at f8ea15b, T1 on the stamp assertion) drives the REAL `processSyncPush` over a second `makeMinimalSyncDb()` missing one real table; `sync-push-isolation.test.ts` moves its BR-064 pin to `ok: false` / `skipped: ['goals']` with a dated reason; `auto-push-207.test.ts` T7/T8 cover the auto-push client and the old-remote fallback. Deploy-first stays the healthy path (the skip line is a notice that the order was wrong); the stamp VALUE (`pushedAt = now()`) is folded into TD-428. Two-sided rollout: the VPS and the local bundle both carry `sync.ts` — either order is safe, remote-first is recommended so the client prints `SKIPPED` rather than the `UNACKNOWLEDGED` fallback.
- **Listing instances deleted the telemetry (FR-267)** — `handleInstanceList` (the `igris_instance_list` tool) and HTTP `GET /api/instances` each ran `DELETE FROM agent_events WHERE created_at < datetime('now','-7 days')` as a side effect. The rows from 2026-08-14 survived twelve days only because `/boot` had moved to `igris session gather` (FR-195) and nothing had called the tool since; one call would have wiped the record. Both call sites are gone. `brain-mcp-server/src/tools/__tests__/instances-list-no-purge.test.ts` (red-first: 3 failed at HEAD) lists instances and then still finds a 30-day-old row, and statically asserts no `DELETE FROM agent_events` exists under `src/`. Retention is written down: `agent_events` is durable — no purge, no TTL, no size cap; `event_log` keeps its 30 days. A brain process started before the FR-267 bundle keeps the purge armed until it restarts.

### Added

- **"A stated rationale is a claim" is now a registered OS obligation (FR-251, folding TD-382)** — a defect class with **eleven measured instances** in one project and **nine more** measured independently in a second had no entry in `core/enforcement/`, so it was undiscoverable: no `consult_when`, no registry row, nothing pointing an actor at it. Nine of the eleven were prose rather than logic, and warden had rejected four consecutive briefs purely on docstrings, comments and decision records while endorsing every implementation.
  - **The countermeasure moved from one project's `test_standards.md` into the cross-actor OS baseline** — `core/os/standards.md` gains a "Claims and Evidence" section (`tier: boot`, `scope: universal`), so it reaches an actor who has never read that project. Seven rules in two groups, split by **trigger** rather than topic: three fire whenever anyone writes a sentence about a measurement, four only inside a mutation battery. A flat list would have implied the authoring rules were testing-scoped — the error that produced every 2026-08-13 instance, **none of which were in test code**.
  - **No validator, deliberately.** "This sentence was never measured" is not statically detectable, and a grep-based gate would itself be a mechanism whose claim outran its evidence. The registry row states the mechanism at its true strength — a review-time gate on the claude harness only (TD-385), honor-system at build time — and answers two questions from the row alone: *what fails if I violate this while writing?* (nothing, until REVIEWING) and *which harnesses does the gate reach?*
  - **Rule 3 was discovered by the hunt itself.** Registering the obligation produced **ten fresh instances of it**, from the forger, from warden, from sentinel and from the orchestrator. Four review rounds each closed a true-but-overscoped claim and attached a new guarantee — "cannot fork", "no byte-grep can pair them", "cannot diverge" — every one of which was the next round's defect. The pattern was named and shipped as a rule: *a guarantee is a claim about what cannot happen, and it is never measurable when written; either ship the mechanism that would detect the failure, or state the fact and stop.*
  - **The instrument was wrong as often as the prose** — three hard-wrapped-grep miscounts, a Glob that did not resolve symlinks, and a "no subprocess" that was eight. So the shipped sweep is `perl -0777`, not `grep`, and its documentation leads with what it cannot do: it cannot tell a rule statement from a quotation of one, its `no X can` arm is word-count sensitive, and it cannot pair reworded copies. Six carriers of rule text are enumerated once, in `MAINTAINING.md`; five are swept by hand and `core/os/standards.md` propagates to none of them.

### Fixed

- **`mcpCall` sent no `Accept` header, so every remote sync drain was refused at the transport with HTTP 406 (BR-094)** — the MCP Streamable HTTP transport substring-tests the raw `Accept` header for `application/json` **and** `text/event-stream` and refuses before any dispatch, which is why the failure arrived as a transport 406 carrying a JSON-RPC envelope rather than as a tool error. `igris sync data` and `igris boot-sync` therefore failed their drain on every run — `boot-sync` reported `queue_drain.ok: false` beside `brain_pull.ok: true`, which reads as a partial outage and was fully deterministic (`igris_brain_pull` does not go through `mcpCall`). Nothing was lost, because the queue is preserved on failure — but nothing drained either, and the backlog grew monotonically: **22 entries in `moca-ai-agent`, 6 in `fifty-dev`**, and the standing "MCP unavailable, wrote to the filesystem fallback" line in that project's handoffs was this, banked to a queue that could not empty. Measured live against the remote on 2026-08-24: the same POST answers **406 without the header and 200 with it**.
  - **The header alone does not fix the drain, and shipping only that line would have looked like a fix while leaving it broken.** With `Accept` added the transport returns HTTP 200 whose body is a Server-Sent-Events frame, not JSON — `enableJsonResponse` defaults to false and the brain never sets it, so the transport path ALWAYS answers a POST with SSE. That body reached `JSON.parse`, threw, and landed in BR-080's `indeterminate` tier. Measured, drain-only against the live remote: **before, HTTP 406; header only, `returned HTTP 200 but the result could not be read`; header plus the SSE reader, the brain's own summary echoed back.** So `mcpCall` now also selects its reader from the response content type and correlates the frame on the JSON-RPC id it sent.
  - **That id has to be per-CALL, and the first cut of this fix got it wrong in a way that re-opened BR-080's loss class.** The correlation was written against a module-scope `MCP_REQUEST_ID = 1`, so it checked the call CLASS and not the call. The SDK transport demultiplexes replies by JSON-RPC id **per transport** (`_requestToStreamMapping.set(message.id, streamId)`, read back when the response is written — verified in the vendored SDK), and the brain funnels every session-less POST into ONE session (`activeSessions[activeSessions.length - 1]`). SSE is only reachable when that session list is non-empty, so **any run that observes SSE has by definition proved a co-tenant exists to collide with**. Two concurrent `igris sync data` / `boot-sync` runs would therefore enter one transport with the same id, the second mapping would overwrite the first, and each run would read the other's success envelope as its own — `dispatchEntry` counting an entry the brain never received as replayed, then `finalizeDrainSnapshot(_, true)` unlinking the only copy of it. The id is now a fresh `randomUUID()` per call, which also removes the server-side stream collision for **every** client of this brain rather than only for our reader.
  - **A frame that is not this call's answer stays a defined unknown.** The reader returns `null` rather than reading whichever frame looked most like a reply, and `null` is routed by `classifyToolCallBody` to the indeterminate tier, which never authorises deleting a queue entry (BR-080). Reading the SSE stream does not widen what counts as success.
  - **Correlating on the id ALONE was not enough to support the claims made about it.** Two comments — one in `sync-data.test.ts`, one three lines above the code in `sync/data.ts` — asserted that an SSE 200 reaches `classifyToolCallBody` as a parsed JSON-RPC envelope or as `null` and **never** as a bare non-envelope object. That was false: an id-only reader returns `{"id":<ours>,"junk":true}` verbatim. Rather than narrow the sentence, the reader now also requires `jsonrpc: "2.0"` and one of `result` / `error`, so the claim holds by construction. Those two conditions plus the id form a **conjunction**, and a single fixture violating all of them arms none of them — measured: deleting either shape check alone left such a case green because the other still refused the frame. Each condition therefore has a fixture violating exactly one, with a same-shape control that restores only the missing key. The result/error check also has **no** observable at the drain layer (`classifyToolCallBody` routes a result-less object to indeterminate anyway), so its assertion is on `mcpCall`'s `json` — the value the prose is actually about.
  - **Unbounded response buffering, newly meaningful on a streaming media type.** `timeout` on a node request is a socket IDLE timeout, so it never fires on a peer that keeps emitting — and SSE is designed to stay open, behind an nginx configured `proxy_buffering off` with `proxy_read_timeout 86400`. `mcpCall` now caps accumulation at 8 MiB and settles an oversize response as a transport failure, which is fail-safe on both callers (exit 1 on the drain; not-replayed, queue preserved, on an entry). **Recorded, not fixed:** the cap bounds MEMORY and not TIME — a slow trickle stays under both the cap and the idle timeout, and there is no wall-clock deadline on the whole response. `syncPull` and `healthCheck` remain unbounded on purpose, because a `/sync/pull` body legitimately carries brain deltas (128m on this vhost) and a cap sized for `tools/call` would refuse real pulls.
  - **A comment already recorded the defect while the suite stayed green, and that comment is now the assertion.** `sync-data.test.ts` carried a note that `mcpCall` sends no `Accept` header, used to justify an unparseable-200 fixture; the loopback could neither capture request headers nor answer with a second content type, so **no fixture in the file could see an outbound-header defect at all**. The note is replaced by an assertion on what the CLI sends, that fixture moved to a body nothing can parse (an nginx 502 page), and the SSE shapes got their own cases. **Twelve mutations, re-measured against the final tree, giving ten distinct red sets:** dropping the header and dropping **either** media token on its own all red the same single case (the header assertion); deleting the content-type branch reds **six** (the SSE-read case, both shape cases, the SSE replay case, boot-sync's new SSE arm, and the byte-cap control, which pads with SSE comment lines and so rides the same branch); deleting the id correlation reds two; reverting the per-call uuid to a module constant reds one; deleting the `jsonrpc` check reds one and deleting the `result`/`error` check reds a different one; neutralising the byte cap reds one and setting it to 1 byte reds 28 (the cap's own control among them); pointing boot-sync's SSE fixture at `application/json` reds only that new case; and feeding case 3b's unparseable body a readable success envelope reds one. This sentence has been corrected three times, and the lineage is recorded rather than smoothed, because every correction was the same defect at a smaller scale. As first written it read **"Four mutations, four distinct reds"**; that undercounted the mutations actually run. Its replacement read "six mutations, four distinct red sets", which was right for the round-1 tree. The round-2 rewrite read "eleven mutations … nine distinct red sets … the content-type branch reds five", and all three of those figures were wrong — two of them refutable from the sentence's own enumeration without running anything. The figures above are the measured ones. No per-mutation red count is quoted from any earlier version, because no earlier version stated one: a comparison against figures that were never recorded would be the same invention this entry exists to name.
  - **`remote-push.ts` omits `Accept` too and is deliberately unchanged** — it POSTs to `/sync/push`, which is a plain Express JSON route on the brain (`app.post('/sync/push', express.json(...))`), not the Streamable HTTP transport, so no `Accept` validation runs on it. Verified at the route rather than taken on trust; changing it would be a change with no measured defect behind it.
  - **What drained, and what did not.** `fifty-dev` drained all 6 entries live and exited 0; `boot-sync --project fifty-dev` reported `queue_drain.ok: true` with `drained: 1` on a seeded row where the pre-fix build reported `{ok: false, drained: 0}` and the 406. `moca-ai-agent` replayed 4 entries and then stopped at entry 4 on a **TD-395 create-collision refusal** — `BR-169` exists remotely at 3,005 bytes while the local cache file has since grown to 6,330 with a phase-0 work log, so the guard correctly refused to overwrite different content. That is a data conflict needing an operator decision, not a sync defect; the queue was preserved byte-identical. **The census over those 22 entries measured ONE predicate and is restated here as such:** each `brief_create`'s local cache file was hashed against the remote row, so what it establishes is that **21 of 22 clear the TD-395 create-collision guard and exactly 1 is blocked** — not that 21 would replay. The 9 `brief_sync` rows were excluded from the hash for the sound reason that they carry no content to collide, but that also means **nothing was measured about whether they clear the gateway's strict-input gate** — and a `/hunt`-queued `brief_sync` lacking `title` is exactly BR-080's live rejection class, pinned in `sync-data.test.ts`. Whoever drains this queue should expect the create-collision to be the first blocker, not the only one. Note also that `finalizeDrainSnapshot(snapshot, false)` restores the queue byte-identical on failure, so the 4 entries already replayed **will** be replayed again — the resolution needs an idempotent-safe approach, not just a decision about which copy of `BR-169` wins. `igris-ai`'s single queued entry failed at phase 1 on a literal `~` in its `cache_path` that the resolver did not expand, before any HTTP call was made — fixed in this same release by **BR-096**. What remains is **TD-409**'s amplifier: the batch still halts on the FIRST unreplayable entry, so a future dead entry re-stalls every drain.

- **The writer and the reader of the session handoff file never agreed on shape, so every REST handoff since 2026-08-07 parsed to an empty resume block (TD-360)** — `/rest` §3's template wrote `## Resume Point` and `## Next Session Instructions` as HEADINGS; `parseField` (`cli/src/verbs/session.ts`) matched only a single-line inline `**Label:** value`. Neither surface was wrong on its own — they simply never agreed, so `igris session gather` returned `resume_point: ""` and `next_steps: ""` for every handoff written to the template, and `/boot` §5 rendered a blank resume. **`**Mode:**` worked the whole time for the single reason that it happened to be written inline.** The same disagreement existed inside the CLI: `buildLiveFileContent` emitted `## Next Steps` as a heading while its own doc comment claimed "a stable shape for downstream parsers", so `register --seed-next-steps` carried `""` forward. The failure was invisible for two and a half weeks because **a blank resume block renders identically to a session with nothing to resume** — it surfaced only when an operator knew he had rested and refused to believe a cold-start report.
  - **The fix is ADDITIVE on both writers, not a replacement.** `core/skills/rest/SKILL.md` §3 and `buildLiveFileContent` now emit `**Resume Point:**` / `**Next Steps:**` as collapsed one-line machine labels **inside the `## Status` block, beside the prose sections that stay exactly where they were**. The value appears twice by design: collapsed for the parser, verbatim under its `##` heading for the human, where it may run to several lines. Dropping the prose would have broken human readers and the existing `## Next Steps` assertions; dropping the machine line is the defect itself.
  - **A bounded heading fallback recovers handoffs already written under the old template (D-360-b).** Without it the first `/boot` after shipping would still show a blank block — indistinguishable from the fix not landing. Inline-form-first-wins, then `^##\s+<Label>\s*$` returning the first non-empty, non-`---`, non-`##` line beneath, stopping at the next `##`, with the **FIRST** matching heading authoritative. Reverting `parseField` to inline-only reds 4 tests; removing only the inner `break` reds exactly 1; removing the outer `break` reds exactly 1 — that outer bound shipped as a comment killed by no mutation until a test was added for it.
  - **Verified end-to-end on a genuine pre-TD-360 handoff.** `igris session gather` against `session/instances/0309328d-….md` (dated 2026-08-21, written under the old template) now returns `resume_point: "**Last Active:** TD-408 (Done, shipped 1eb88c5)"` where it previously returned `""`. **Its two limits are stated rather than smoothed over:** the fallback reads a LINE and does not re-parse it, which is why the recovered value is the raw `**Last Active:**` row; and `next_steps` correctly stays `""`, because that file carries `## Next Session Instructions` and the pre-TD-360 template had neither a `**Next Steps:**` label nor a `## Next Steps` heading, so there is nothing to recover.
  - **Why a covered code path hid this: every test fed the parser the shape it wanted.** Six inline fixtures in `session-gather.test.ts` plus one in `awaken-verbs.bats`, none constructed from the template anything in production actually writes. The regression test now READS `core/skills/rest/SKILL.md`, extracts its §3 fence and substitutes per-slot sentinels, so it goes red again the next time the template drifts; four staleness arms fire with distinct messages. The false doc-comment claim was **deleted, not restated**, and replaced by a consumer census in which each of the four bold labels names a verified reader — two of whose citations were themselves refuted in review and corrected.
  - **The convention this established is written down** in `coding_guidelines.md` §13: *a file read by BOTH a parser and a human gets two surfaces — a collapsed machine line beside the prose section — and changing a shape obliges a bounded fallback for content already written under the old one, published at its measured reach.*

- **Instance liveness measured a shell that had already exited, so every instance — including the one actively running — classified as `dead` (TD-411)** — `resolveOwnerProcess` resolved an instance's owning process as `IGRIS_INSTANCE_OWNER_PID ?? process.ppid`. The override is wired nowhere, so the fallback was always taken, and on the claude harness every tool call spawns a **fresh short-lived shell** — `process.ppid` named a process that was already gone by the time any reader checked it. Measured 2026-08-21: 5 of 5 recent `igris-ai` instances stored a pid `ps` reports NOT RUNNING; `igris session gather` listed the **currently running** instance in `crashed[]` while `siblings[]` was empty, so `crashed[]` had accumulated every instance that ever ran (13 for this project). The classifier was never at fault — it behaved correctly on the pid it was given, and the pid was wrong every single time.
  - **Resolution is now tiered and ends in `null`:** `IGRIS_INSTANCE_OWNER_PID` → a harness-ancestor walk over ONE `ps -Ao pid=,ppid=,comm=` snapshot → `null`. Deleting `?? process.ppid` is the load-bearing line. A `null` owner is a **defined unknown**, not an error: no owner metadata is recorded, `classifyInstanceLiveness` returns `unknown_no_metadata`, and `buildGatherDigest` routes that to `siblings[]` — noise, never a false crash (D-411-c). Every walk failure lands there: an unmeasured harness, a bare-terminal run, `ps` unavailable, a renamed process, or a harness that is not an ancestor at all.
  - **THIS IS NOT A CROSS-HARNESS FIX AND IS NOT SHIPPED AS ONE.** `HARNESS_PROCESS_TABLE` ships **one measured entry — `claude`** — because claude is the only harness whose owning process was observed as an ancestor of a live tool shell from inside that harness (darwin 25.5.0 / arm64, 2026-08-21). The other **five degrade to `unknown_no_metadata`**: `codex` and `gemini` run as comm `node`, the igris CLI's own process name, so no unambiguous matcher exists; `opencode` and `antigravity` have distinctive comms whose ancestry over a tool shell was not observed; `cursor-agent` re-execs through a wrapper. A generic "nearest non-shell ancestor" heuristic was explicitly **rejected** rather than used to manufacture coverage (D-411-b) — a wrong pid is worse than no pid, and a heuristic makes the wrongness invisible again.
  - **The env override was measured undeliverable, not merely unwired.** Hooks are subprocesses whose environment does not reach a later tool call, `cli_targets` is descriptive-only, and no wrapper exists for 5 of 6 harnesses — leaving only the operator's shell rc, which is wrong under any nested shell and fails *silently by falling back*, reproducing the same bug undetectably. It is retained as tier 1 because it is the right escape hatch for a wrapper or CI, not because it is the mechanism (D-411-a).
  - **`liveness_status` stopped being a write-time constant, on the CLI side only.** Registration derives all three `liveness_*` columns through the same `classifyInstanceLiveness` path a reader uses, and `igris instance list` now OVERWRITES the stored stamp with the derived value instead of shipping both one key apart (D-411-d). The column is a last-observed stamp that no CLI reader trusts. The brain MCP's `handleInstanceList` still renders the stored value verbatim, and `handleInstanceState` still stores a caller-supplied one — that surviving divergence is **TD-412**, deliberately out of scope here.
  - **The two conventions this established are written down** in `coding_guidelines.md` §8: *degrade to a defined unknown, never to a wrong-but-plausible value*, and *a per-environment identity table is a MEASUREMENT, not a belief — no entry without an observation*.

- **Running the test suite could silently overwrite the tracked `core/SOUL.md` (TD-406)** — `applyPersona` writes two copies of the persona, and only one of them was containable. The runtime copy resolves through `brainDir()`, which honours `IGRIS_BRAIN_DIR`; the canonical copy resolved to `<repoRoot>/core/SOUL.md` from a `process.cwd()` default, with **nothing declaring which subtree was legal**. So a test that correctly sandboxed the brain dir — the established discipline in this suite — was still fully exposed on the canonical write.
  - **It was deterministic, not a race.** The brief was filed saying a leaked cwd under vitest's parallel pool; measured, `process.chdir` appears **zero** times in `cli/src` and `cli/tests`, and a worker's cwd is the LAUNCH directory. `<repo>/core/SOUL.md` exists while `<repo>/cli/core/SOUL.md` does not, so `cd cli && vitest` can never reach it and a repo-root invocation always can: **3/3** repo-root runs at HEAD polluted to the same sha, **0/3** `cd cli` runs did. The reported "2 in 11 runs" was two repo-root invocations among nine.
  - **A green suite is not evidence it wrote nothing.** The failing run passed 19/19 with exit 0 while the file moved. `git status` was the only signal, and any `git add -A` would have committed a persona downgrade.
  - **`IGRIS_REPO_DIR` is the seam**, symmetric with `IGRIS_BRAIN_DIR` and failing CLOSED: under a detected test context, a canonical target outside the declared root is refused rather than written. Production — neither variable set — is byte-identical, pinned by driving both HEAD and the fix outside vitest. Making `repoRoot` required is a recurrence guard, not the fix: a required parameter cannot cross a process boundary into a subprocess suite, which is exactly what an env var does.
  - **The sweep for other instances of the shape was wrong, and that is recorded rather than quietly dropped.** It classified each `process.cwd()` *call* as a read or a write; the hazard is a property of the enclosing *function*, where the cwd value is captured into a path variable and written forty lines later. Classifying enclosing bodies for write verbs finds `runUnprojectHook`, which tmp-and-renames onto a tracked `.claude/settings.json`. That plus the bash delegation — `--project-root <cwd default>` handed to scripts that write outside TypeScript, where the seam cannot reach — is **TD-408**. **The replacement method was itself incomplete**, and TD-408 below corrects it: classifying enclosing bodies clears `runProjectHook`, whose write verbs live one level down in a callee.

- **Two more instances of the cwd-defaulted repo write, and the detector that does not need to know about them (TD-408)** — `.claude/settings.json` is tracked at this repo root, and BOTH hook projection verbs resolved it from an `opts.projectRoot ?? process.cwd()` default and then tmp-and-renamed onto it. Reproduced against the real checkout at HEAD: `project-hook` moved the tracked file's sha `547ba1b7…` → `248807c6…` on a run vitest reported as `1 passed`, and `unproject-hook` moved it back `248807c6…` → `547ba1b7…`.
  - **The per-site disposition, derived rather than quoted.** `loadout.ts` holds **8** `process.cwd()` sites. Six sit in functions whose own bodies contain write verbs — `runAdd`, `runAddGithub`, `runAddSkill` (`rmSync`), `runProjectMcp` (`mkdirSync`), `runUnprojectHook` (`writeFileSync`+`renameSync`), `runAddHook` (`mkdirSync`+`writeFileSync`) — which **corrects the brief's own "4 of 8"**, a count its own six-item list contradicted. But a sink in the enclosing body is a **filter, not a verdict**: tracing where each cwd value actually flows leaves **2** hazards — and only ONE of those came from the six, because `runProjectHook` was never in the body-sink set at all. So **five** are cleared: `runAdd`, `runAddGithub`, `runAddSkill`, `runProjectMcp`, `runAddHook`. In those the cwd value reaches only readers (`resolveSource`, `readBase*Names`, `resolveSourcePath`) while the sink writes elsewhere — `loadoutAgentDirPath`, `loadoutSkillDirPath` and the hook script root are `brainDir()`-derived and so contained by `IGRIS_BRAIN_DIR`. **`mcpFacts().configPath` is NOT**: it is `expandTilde(descriptor.config_path)`, and `expandTilde` uses `homedir()`, never `brainDir()` — for claude it resolves to `~/.claude.json`, TD-388's own protected file. What makes `runProjectMcp` harmless is not containment but that its only two `configPath`-less paths are usage-guard arms returning exit 2 before any write. Getting that reason wrong in a brief about containment is the same confusion one level down.
  - **The instance BOTH sweeps missed is `runProjectHook`** — the brief and its correction each classified it read-only, because its write verbs are in `mergeHookGroupIntoFile`, not in its own body. Its call site reads `projectSettingsPath(projectRoot)`, and the local variable is what makes it look already-resolved; three lines earlier `projectRoot` is `opts.projectRoot ?? process.cwd()`. **The lesson generalises one level:** classifying a function by the verbs it *contains* is still a syntactic proxy, and the callee is where it fails.
  - **The seam is inside `projectSettingsPath`, not at the call sites.** Both cost the same today — the same two sites change either way — but the union return makes a caller that ignores the refusal a **compile error**, where a call-site guard is only as complete as the sweep that placed it. This brief exists because such a sweep was wrong twice. `paths.ts` is also where the twin `IGRIS_BRAIN_DIR` is already honoured. An explicit `--hook-settings-path` is untouched: it is the caller naming its own file, not a cwd default.
  - **The bash half refuses BEFORE the spawn, in TypeScript.** `grep -rn IGRIS_REPO_DIR scripts/ core/scripts/` returns nothing, so the adapters cannot honour the seam; a bash port would be a second implementation of realpath-over-the-longest-existing-prefix plus test-context detection, free to drift with no compiler to notice, needing one guard per adapter, and checking only after the process TD-388 exists to prevent has already started. **The residual is stated rather than narrowed:** a direct `bash compile_harnesses.sh` never passes through the wrapper, so this contains the TS-invoked population — which is the population a test runner reaches. Demonstrated without ever running a real adapter (TD-388: it rewrites `~/.claude.json`): a stand-in script under a sandboxed brain root, plus a separate arm asserting the **constructed argv** carries the real repo root, which spawns nothing.
  - **`scripts/worktree_write_gate.sh` is the deliverable, and it caught a deliberately reintroduced `applyPersona` regression.** With TD-406's guard removed from `canonicalSoulPathFor`, vitest reported `1 passed` and exit 0 while `core/SOUL.md` moved `8a93c53d…` → `0aeca102…`; the gate named the file. With the guard intact, the identical run is CLEAN. It measures `git diff HEAD` — git rather than `shasum` over `git ls-files`, because a tracked symlink with an absent target (this repo has one, `.claude/rules/`) is unreadable by `shasum` and perfectly comparable by git — plus the HEAD sha, so a run that commits also fails. **Untracked files are INFO, never a failure**, because a gate that shouted about build output would be turned off. Cost measured at **0.427-0.443 s** wall around a no-op command (five runs, `TIMEFORMAT=%R`), which is the whole overhead it ever adds; and it passes the command's own exit code through, so the cli suite's **68** pre-existing failures still report as 68 rather than as pollution.
  - **Its one limit showed up in this hunt's own evidence, and is documented rather than discovered later.** It measures state, not events: the `project-hook` and `unproject-hook` red-first arms run together cancelled each other exactly, and the gate correctly reported CLEAN on a run that wrote the tracked file twice. Run alone, each arm is caught.
  - **The bats suites are OUT of the seam and that is stated, not silently inherited.** They set neither `VITEST` nor `NODE_ENV`, so `isTestContext()` is false and every arm here behaves as production. Measured across `test/*.test.bash`: **223** adapter invocations, **223** carrying an explicit `--project-root`, every value a temp-fixture variable under `$TEST_TEMP_DIR`/`$SANDBOX` — so none takes the cwd default and nothing there is currently exposed, though nothing structurally prevents it either. The whole-worktree gate is the containment that DOES reach them, because it wraps a command rather than instrumenting a language.


- **One directory held three project rows, stranding 36 briefs and 7 learnings under slugs `igris detect` never produces (TD-402)** — a single checkout was registered under `fifty_eco_system`, `fifty-eco-system` AND `fifty-flutter-kit` inside 420 ms on 2026-07-04. The three are not three independent mistakes: the first is the directory basename verbatim, the second is that basename hyphen-normalised, and the third is the **manifest** package name hyphen-normalised — `pubspec.yaml` declares `name: fifty_flutter_kit`, which disagrees with the directory it lives in. Everything filed under the two wrong spellings was unreachable from the slug `/harvest` actually derives. The rows are folded and both brain-side project writers refuse a directory another slug already holds **in source** — the compiled bundle is stale, so this takes effect at the next brain rebuild. **Nothing with a body was dropped:** `brief_status` has no content column — bodies live in `brief_files` — and the only two stranded briefs that carried one (`BR-102`, `FR-003`) are exactly the two that were **re-keyed**. All 36 stranded briefs shared an id with a live one, so the id collision is not what distinguished them — the body is; the other 34 were confirmed to have no `brief_files` row before anything was deleted, which is what makes dropping them a dedupe rather than a loss.
  - **No detector was added, because the detector already existed and had already found it.** `igris doctor`'s `duplicate-path` drift class reports exactly this state and reports it writer-agnostically, since it reads STATE rather than gating a write — so it was used as the **acceptance instrument** for the fold rather than reimplemented. The finding had gone unactioned for six weeks for a duller reason than a missing check: nobody had run the verb.
  - **The refusal is one predicate with two callers, on purpose.** `igris_project_register` refused first; its own error message then recommended `igris_project_update` as the remedy — a tool that could still set `path` unchecked, so the guard shipped its own bypass. Both now call the same `findPathHolder`, one definition rather than two copies, precisely so the two refusals cannot drift apart. Comparison is `realpath`-resolved on both sides, so a symlink and its target are one directory. Guarding the UPDATE path was a scope decision and is argued **both ways** at the handler, because the case against it — that it is an explicit operator act, like `igris install --slug`, which still does not refuse — is a real one.
  - **The self-exclusion clause is what makes the guard non-obstructive, and that is measured.** Mutating `WHERE slug != ?` into a tautology reds exactly 2 of the 21 tests across the two files — one per caller, both of them the *same-slug* case. It does **not** red the free-path or non-path controls, so those two guard something else and are not evidence for this clause. Re-pointing a moved checkout and re-registering the same slug on every boot both still work.
  - **The writer census was published wrong twice before it was right, and the RECIPE is the correction.** Two earlier counts of that writer set shipped wrong, which is why the contract row now carries the DERIVATION and no number. It is two steps because a generic merge interpolates its target table from a config array and so names no table in any source line — a one-step grep therefore reads as complete while missing those writers, which is how both earlier counts were published. **This bullet itself shipped corrupted and quoting a count**: a botched regex splice left a `.table}` fragment mid-sentence, and the count it reintroduced was the very thing TD-402's close removed everywhere else. Corrected here.
  - **The sixth writer could undo this fix, and at the time of writing that was filed OPEN. **Closed since, in the same session:** the CLI pull merge now refuses a duplicate path on its INSERT branch, and the remote was folded so the rows it would have replayed no longer exist (TD-404). Still open: that merge's lww UPDATE branch, and the brain-side push handler (TD-407). A remote row whose slug no longer exists locally therefore takes the INSERT branch, so a pull can **resurrect** the duplicate-path state this brief folded away; the remote still holds the folded slugs. Filed as **TD-404**, where the fix options are argued. Two consequences worth stating plainly: this fold is not durable until the remote is folded too, and `duplicate-path` is not a one-shot check even after a fold.

- **A test helper fed the CLI a colorized port, so 13 dashboard tests' verdict depended on `FORCE_COLOR` (TD-355)** — `free_port()` emitted its port with `console.log(p)` where `p` is a **number**. `console.log` is a *display* API: any non-string argument routes through `util.inspect`, which colorizes. Node honours `FORCE_COLOR` even when stdout is a pipe — and Claude Code's shell sets it, as do several CI providers — so the port reached `--port` as `<ESC>[33m55890<ESC>[39m` and the validator **correctly rejected it**. The product was fine; the harness was feeding it garbage. A green run was not evidence the dashboard worked, only that nobody had exported `FORCE_COLOR`.
  - **Fixed at the emitting line, with the loud-failure form.** `process.stdout.write(p + "\n")` over `console.log(String(p))` — both measured plain, but the write form throws `ERR_INVALID_ARG_TYPE` on the shape that caused the bug where `console.log` silently re-enters the colouring path. That property is armed only when nothing coerces, and `p + "\n"` coerces, so the regression test's `^[0-9]+$` assertion is what actually detects a future non-number.
  - **The brief's own suggested central fix was refuted, and the guard declined.** `NO_COLOR=1` does **not** work when `FORCE_COLOR` is set — Node ignores it, warns on stderr, and colorizes anyway. Only `unset FORCE_COLOR` neutralises, and that would scrub the env the operator actually runs in and destroy the detector that found this: `FORCE_COLOR=3` on the suite is what produced the signal. It is also not a blanket — all 18 `load _helpers` sites are the 18 files in `cli/tests/integration/`, while 42 repo-root `test/*.test.bash`, `fr212-smoke.sh` and vitest reference it zero times. **Defence in depth shipped as DETECTION instead:** a regression test that exports `FORCE_COLOR` itself, so a future central `unset` could not turn it into a vacuous green, with an ARM CHECK that fails loud (never `skip`) if colour is not reaching the child.
  - **Proved by name-set, not by count.** A four-cell lattice (fixed/HEAD x colour/no-colour) shows the fixed suite producing **byte-identical failure AND pass name-sets** with `FORCE_COLOR=3` and without it — colour is now a no-op. The 13 failures existing only under colour at HEAD are exactly the 13 the fix removes (`diff` exit 0 — same members), and zero were introduced. Equal counts with different members would have passed a count check and been a real defect.
  - **The class sweep corrected its own instrument twice.** The first enumeration (28 sites / 4 files) was short because a `grep -v node_modules` filtered on *content* rather than path — deleting two sites that merely `require()` a node_modules path — and because `node -e` misses `node --input-type=module -e`. Corrected: **38 executed invocations across 10 files, 1 exposed, 1 fixed.** Sites declared safe were verified by RUNNING their program under `FORCE_COLOR=3` against an armed negative control, not by reading them.
  - **Two rationales in the shipped comments were falsified in review and replaced.** "Never captured into a variable" was wrong — bats `run` merges stderr into `$output`, and this very file depends on that merge; the real reason the remaining colorized diagnostics are harmless is that every `run get_json` site is immediately followed by `[ "$status" -eq 0 ]` and the error path exits 1 (verified 8/8). The whole-suite colour equivalence turned out to be only *weak* support for that line, since the error path plausibly never executes under the standing ABI breakage.
  - **AC 1 rests on the COLOUR EQUIVALENCE, not on a green suite.** With `FORCE_COLOR=3` exported and with it unset, the suite produces byte-identical failure name-sets AND pass name-sets (sha `e64f1194…` / `4ee76734…`), and the 13 failures that exist only under colour are exactly the 13 the fix removes (`diff` exit 0 — same members, not just same count), with zero introduced. **That is a RELATIVE measurement and is the load-bearing one:** it holds whatever the absolute pass count is and whichever interpreter runs it.
  - **A "the suite is fully green under node 24" claim was published here and is WITHDRAWN — it is not reproducible.** It was measured once as 122 ok / 0 not ok, and a later re-run of the identical command gave **72 ok / 50 not ok**. Two contradictory measurements, only the second reproducible. The environment is messier than either account: the MCP bundle's `better-sqlite3` is **ABI 137** (node 24 only) while the repo-root copy is **ABI 127** (node 22 only), so "which node is correct" has no single answer on this box — it depends on which binding a given process resolves. `doctor.bats` alone has 0 failures under node 22 and 6 under node 24. This is re-filed as **TD-398**, whose scope is now the absent node/ABI pin rather than any particular direction of mismatch. **Nothing about the colour fix depends on this** — the equivalence above was measured under one interpreter, comparing colour against no-colour, which is why it survived being wrong about the environment twice.
  - **`npm rebuild better-sqlite3` was deliberately NOT run.** Multiple `better-sqlite3` copies exist at distinct inodes with differing ABIs, and live MCP processes hold one of them open, so a rebuild resolves one consumer's mismatch by creating another's. One caution originally attached to it was itself wrong and is corrected here: `cli/scripts/postinstall.mjs` runs a scoped `npm install --omit=dev` into the MCP bundle — it does not deploy to the live brain and does not rewrite `core/SOUL.md`.

- **The commit gate no longer calls a live sibling worktree "drift" and prescribes a remedy that would break it (TD-388)** — the global `igris` on a dev box is an `npm link` into a CHECKOUT, so the projected MCP entry must name a build artifact inside *some* checkout, while the harness configs it is written into (`~/.claude.json`, `~/.codex/config.toml`, …) are HOME-anchored and SHARED by every worktree. With N worktrees, whichever compiled last owns the shared config and the other N−1 each see `mcp/igris-brain/<harness>` DRIFTED on `differing key(s): args`. **The gate's own recommended fix — `igris harness compile` — rewrites that shared config and re-points the other worktree's LIVE session at this one.** The remedy was more destructive than the finding, and it fired on the default path of cross-session work.
  - **Found by refusing the gate's advice, not by reading the diff.** The gate reported drift mid-session; running the prescribed compile would have moved the MCP server out from under a sibling session that was concurrently hunting its own brief.
  - **A DRIFTED verdict is now a non-fatal WORKTREE NOTICE under a four-way conjunction** — a live sibling worktree exists, the block is `mcp/*`, its config path is absolute and outside the repo, and the differing-key list is a non-empty **subset** of `{args, command}` (subset, not intersection — an `env.*` divergence or `args` plus a shape key stays fatal). `IGRIS_DRIFT_STRICT_WORKTREE=1` restores full strictness for CI and `/release`.
  - **Three rounds to attribute a conjunction, and the first two answers were both clean, plausible and wrong.** Round 1 concluded "conditions 2 and 3 guard the agent surface"; round 2, from the same agent, refuted itself and concluded "condition 4 is the guard". Round 3 enumerated the **subset lattice** — 2, 3 and 4 are **each independently sufficient**, and it takes all three off to break it. The method note now shipped in both the wrapper and the suite: *in a conjunction, single-condition mutation cannot, on its own, establish which condition guards a property; singletons plus one triple will fit an exclusive story that is false.* Round 1 had tested exactly the two subsets compatible with its conclusion.
  - **Two census figures were wrong before one was right.** An early claim of "8 home-anchored vs 13 repo-relative" counted `config_path` entries rather than gate target rows; the corrected census is **18 of 27 agent target rows home-anchored (66.7%)**, from `agents[].targets[].path`. A `~72%` then survived two full sentinel passes — it required a denominator of 25, and no set of 25 exists. **The census carries the design argument on its own** (those 18 are verdicted by inode/symlink identity against the shared loadout, so both worktrees compute the same expected value — home-anchored yet fully worktree-invariant); the counterfactual attached to it is now labelled DESIGN REASONING, NOT MEASUREMENT, because how many rows a path-anchor variant would disarm depends on how that variant resolves an agent block's path, and under this classifier an agent block resolves `path=""`.
  - **The residual gap is disclosed at its true width rather than narrowed until the sentence was true.** Review offered both: narrow the antecedent so the compensating surface covers it, or keep the antecedent and name the uncovered member. Narrowing would have removed the uncovered case from the paragraph whose entire job is to bound residual risk. The wrapper's MULTI-WORKTREE block now states every qualifier on `igris doctor`'s `mcp-unregistered` backstop, including the one that leaves a member covered by **nothing**: doctor's row fires only when the named path is ABSENT (`pathExists` is `existsSync`), so an `args`-only drift naming an *existing* out-of-repo path is reported by neither surface.
  - **The forger refused a false guarantee handed to it by the orchestrator.** Instructed to point that uncovered member at a per-harness `pathExists` sweep as the covering follow-up, it checked first: the sweep widens *which config is read*, not *what is tested*, so it does not cover the member either — detecting an existing-but-wrong path needs the entry path COMPARED against the expected artifact, and `grep -n entryPath cli/src/verbs/doctor.ts` returns 0 hits. It also found a **third** copy of the qualifier tally, in this brief's own contract row, by sweeping for the claim instead of working from the reviewer's list. Both the reviewer and the orchestrator had worked from a list, and the list was incomplete.
  - **+16 behavioural tests (W1–W9b plus a fixture-safety pin), and the arm checks are real pairs.** W9/W9b assert the qualifying arm before the exempt arm, so an in-repo or relative arm cannot pass by never having qualified; W9 proves the two configs byte-identical with `cmp -s` so the only variable is path notation. The fixture-safety test exists because a TD-388 fixture **damaged `~/.claude.json`** during the hunt — `IGRIS_MCP_*_CONFIG` sandboxes the config READER only, never the writer (dispositioned to TD-390), so a fixture that reached compile wrote the live file. It was restored surgically, `args[0]` only, with deep-equality proven.

- **The contract checker stopped silently dropping ~17% of its warnings, a different subset each run (TD-345)** — measured on a pinned 76 KB corpus: a before-mean of 125.1 against a true 152. **This corrects the brief's own headline figure** — it was filed as "~10%", a pre-hunt estimate from a different corpus, and the drop is corpus-dependent by construction (0% on a 3 KB diff where the buffer never crosses the pipe boundary; ~99.9% on a 646 KB one). `scripts/check_contract_consumers.sh` runs under `set -euo pipefail` and used `producer | grep -q PAT`. `grep -q` short-circuits on the first match, the producer is still writing, takes SIGPIPE and exits 141, and `pipefail` promotes that to pipeline failure — reporting **"no match" for something that matched**. Whether it fires depends on where in the buffer the match landed, so the drop is nondeterministic.
  - **The fix keeps the pipe and removes the `-q`.** grep then reads to EOF, the producer always finishes writing, and no SIGPIPE occurs. The invariant is *"the reader must not short-circuit"*, **not** *"no pipe"* — stated that way in `coding_guidelines` §3 and at each site, because the inverted reading would flag the shipped form as non-compliant. The herestring the brief originally recommended was built and declined: **both figures are against the oracle** (the same script with `pipefail` off, so output volume is held at 152) — the herestring costs **+33.5%**, the shipped form **+3.5%**. bash 3.2.57 writes a `$TMPDIR` file per `<<<`.
  - **A nondeterministic drop is worse than a constant one.** A gate that always missed the same warnings would eventually be noticed by someone who knew their contract was mapped. One that misses a *different* subset each run defeats the only heuristic a human has — *"I checked this last time"* — producing a stable impression of coverage with no stable coverage underneath. Measured across 15 runs: five distinct counts `{122,124,125,126,127}` before, `152 ×15` after — byte-identical on 15/15 to a **herestring build**, a genuinely different implementation rather than the same script with a flag flipped, so the agreement is corroboration and not a tautology.
  - **The same defect sat inside a HARD-FAIL gate's trigger.** `map_is_staged()` used `git diff --cached --name-only | grep -qxF MAINTAINING.md`; the name list is index-sorted, so the match lands in the first few hundred bytes and SIGPIPE is near-certain on a large staged set. Measured on an 89,615-byte staged list: the map self-consistency check **did not run on 5 of 5 runs**, exiting 0 because it never looked. That is the same disease TD-334 fixed in this script's other half.
  - **Class swept, 35 sites.** `dashboard.bats` 22, `fr212-smoke.sh` 6, the checker 4, `igris_brain_deploy.sh` 2, `check_harness_drift.sh` 1. The decision rule was probed rather than assumed: `set -e` does not imply `pipefail`, `pipefail` does not cross `bash foo.sh`, but it **does** cross `source` and bats `load` — which is the only reason `dashboard.bats` was exposed. Zero of the **`grep -q` class** remain in any pipefail-YES file. The `| head` sibling class is **not closed** — `scripts/igris_brain_deploy.sh:33` is a live instance under `set -euo pipefail`, and the class is dispositioned to TD-384.
  - **`is_claude_only()` deleted** — dead back-compat with zero callers, along with its `export -f`, its doc mentions and its orphan fixture. The plan had claimed it was a live mis-projection; that was refuted rather than shipped.

- **The release-audit bypass no longer derives its own audit record by parsing rendered text (BR-091)** — `/release` Step 0's `AUDIT=BYPASS` arm built the list of waived brief ids with `awk '{print $1}'` over the rows it had just rendered for the operator. That string is REQUIRED to ship in CHANGELOG as the durable record of which briefs a release waived. It is now a `brief_id`-only `group_concat` query over the §17.2 predicate, which is bound ONCE into `AUDIT_WHERE` and consumed by both the rendered listing and the id query — so the human view and the audit record cannot diverge.
  - **The trigger is quotes plus re-shaping, not a newline.** Run verbatim in one shell the old pipeline is correct. Splice `$ROWS` into a nested `bash -c` and a title's own double quotes close the `printf` argument early; `printf` repeats its format per argument, and `awk` reads a title fragment's first word as a brief id. During the v7.2.1 cut that produced `FR-236,FR-243,TD-345,match,,FR-251` — a brief called `match` that does not exist. It was caught by eye and corrected before it was written, so **no shipped record was ever corrupted**; the v7.2.1 entry on `hotfix/7.2.1` carries the correct list.
  - **The general rule, now in `coding_guidelines` §17.2:** skill-embedded bash is executed by a MODEL, not a scheduler, so it gets re-typed, re-quoted and wrapped in subshells as a matter of course. "Correct under exact quoting" is a much weaker guarantee than it looks. Never derive a machine-facing value from a human-facing rendering there.
  - **The DRY hazard was declined deliberately.** Pasting the predicate into a second query would have made a fourth copy, and the existing pins are whole-file `grep -F` substring tests that provably cannot detect copies diverging — the TD-289→TD-340 shape one level down. A `grep -c … -eq 1` guard now forbids a second copy mechanically; all 9 sibling pin tests pass with unmodified assertions, proving the predicate moved binding site without changing a byte.
  - **Red-first refuted the brief.** The filed mechanism (a literal newline in TD-345's title) does not exist — that title carries no `0A` byte, and the forger measured 0 of 1966 titles brain-wide carrying one. The build was refused until the brief was corrected. Making one tautological arm check real then exposed a latent bug in the test helper every behavioural assertion depends on; it was proven harmless by running the suite against the old helper (only the new arm reddens, all 10 behavioural tests stay green).

- **A widened `syncKey` no longer duplicates rows — in EITHER direction (BR-090)** — BR-083 added `from_project`/`to_project` to `entity_edges` AND to its `SYNC_TABLES` syncKey. A syncKey is an identity claim, so widening one silently redefines identity for every replica that has not migrated: the same logical edge, keyed narrowly on one side and widely on the other, does not match. `mergeRows` took the INSERT branch and `strategy: 'append'` never removed the older row.
  - **The brief was filed as a PUSH defect. Pull was worse.** `handleBrainPull` calls the SAME `mergeRows` over the SAME config — there is no second merge path. A push damages a replica that can be rebuilt; **a pull damages the origin**. `/boot` pulls (boot-sync subsumes `igris_brain_pull`, FR-195) and `/hunt` §3.5 pulls, so this sat on the DEFAULT PATH of the next session. Found while answering "is it safe to close the session?", not by reading the diff.
  - **Measured on the real payload, not estimated.** The actual 199-row pull from the VPS, replayed against a COPY of the live local brain: pre-fix **792 → 951 edges** (159 unqualified duplicates); post-fix **792 → 792**, 159 retained, qualified count unchanged at 458. **This corrected the brief's own headline figure** — "up to 458" was the blast radius of a FULL resend quoted as if it were the routine case; the incremental pull would have duplicated **159**.
  - **The fix is declarative and scoped.** A table may declare `legacySyncKey` + `qualifierCols`; only then does a full-key miss ask the narrower question before concluding the row is new. The other 19 tables are provably untouched (asserted as an equality, so a future widening must be added deliberately). The two directions are NOT mirror images: incoming-qualified over stored-NULL **adopts**; incoming-NULL over stored-qualified **retains**. A "symmetric" fix passes **14 of 15** tests and nulls out 458 attributions on the origin — that wrong version was built deliberately, and exactly one test kills it: the one asserting the surviving VALUE rather than the row count.
  - **Red-first caught two vacuous tests written minutes earlier.** The `created_at` test passed WITH the bug present (the unfixed merge inserts a second row, so `[0]` is the untouched original); the config-consistency test `continue`d over all 20 tables when nothing declared — a loop over an empty set, reporting green. It also exposed a coverage hole: push-then-pull never exercises the retain branch, because the push has already qualified the remote by then — but **`/boot` pulls first**, so that case was added.
  - **A reporting lie was introduced by the fix and caught in review:** `totalMerged` counted only `inserted + updated`, so a pull adopting 458 attributions would have reported *"Total merged: 0"* while 458 rows moved. Adopted rows now count; retained rows deliberately do not, because nothing was written.
  - **Both brains now agree for the first time since BR-083.** Local and VPS each at **792 edges / 458 qualified**, **0 duplicate legacy-keys**, `integrity ok`, `/health` ok. `GL-006` on the VPS: 32 `serves_goal` edges → **32** join rows, so the fan-out is gone there too.

- **The VPS was never going to receive BR-083's work, and the merge was not the reason (TD-380, found via BR-090)** — the push predicate is `WHERE created_at > last_push_at`, and BR-083's backfill correctly did NOT touch `created_at` (bumping it would manufacture a write no operator made). Measured: **0 of the 458 qualified edges were above the watermark; all 458 were below it** — permanently unsendable. The tell was the first real push carrying **2** `entity_edges` rows instead of hundreds. Converged by a one-shot READ-ONLY resend that never wrote to `knowledge.db`: 792 rows sent → **347 skipped, 445 adopted, 0 inserted**, matching the pre-flight SQL prediction exactly. Any backfill on any table has this shape → **TD-380**.

- **The VPS brain was four schema versions behind, and is now current (TD-378)** — BR-083's qualifiers join `SYNC_TABLES`' `syncKey`, so the remote had to reach `edges@4` before any push. Measuring first found the gap was larger than filed: **`schema_version` 21 (not 24), `edges@3`, no qualifier columns** — TD-338's recorded v22/v23 gap PLUS v24 and v25, which nobody had listed.
  - **Deployed via `igris sync code`, which is code-only** — rsync, `npm ci`, build, native-module smoke check, PM2 restart, health. Migrations run at brain boot, so the restart carried them. The smoke check passed BEFORE the restart, which is the invariant that keeps the old brain serving if a freshly-installed binding cannot load — the same property BR-089's build-then-swap preserved two commits earlier.
  - **Result, verified read-only:** `schema_version` 21 → **25**, `edges@3` → **4**, columns now end `from_project to_project`, **770 edges and 670 learnings unchanged**, `integrity_check` ok, `/health` `{"status":"ok"}`, PM2 online. Six backups on the remote — five written by the migrations' own pre-hooks, one taken by hand and verified first (`integrity ok`, 770/770, 670/670). **TD-338's gap is closed by the same deploy.**
  - **THE PUSH WAS STOPPED, AND THIS BRIEF'S OWN AC WAS THE PROBLEM.** It read *"a push completes without error."* It would. `mergeRows` keys on the FULL syncKey, so a locally-qualified row cannot match the same logical edge stored unqualified — measured on the live VPS: the qualified key matches **0** rows, the unqualified one matches **1**. It takes the INSERT branch, `strategy: 'append'` never removes the older row, and up to **458 edges duplicate**. `GL-006` on the remote would then show the fused row AND the qualified one — strictly worse than the bug BR-083 fixed. `INSERT OR IGNORE` on a key that does not collide is not an error; it is a silent duplication, and the criterion written to prevent it could not see it. Filed as **BR-090**; nothing was pushed.
  - **The obvious workaround is also wrong, and that was measured rather than assumed.** Running the remote's own backfill attributes **295/770 (38.3%)** against the local's **458/785 (58.3%)** — its corpus is thinner (670 learnings vs 1067), so `C6 ambiguous_unresolved` is 72 there against 1 locally. Worse attributions, and still 475 rows left to duplicate.
  - **Eight orphan `schedule_runs` rows attributed but not swept** — real historical run records whose parent schedules were deleted, `entity_edges` clean at zero. Whether a delete path bypasses the constraint (a live bug) or they predate `foreign_keys = ON` (an artifact) decides delete-vs-fix, and the newer rowids make the comfortable explanation the less likely one → **TD-379**.


- **`entity_edges` had no project column, so three quarters of the brief graph resolved across projects (BR-083)** — a brief id is unique only WITHIN a project, and an edge row addressed each endpoint as a bare `(type, id)` pair. Measured read-only on the operator's brain, 2026-08-11: **785 edges, 690 touching a brief, 515 of those (74.6%) referencing an id that lives in two or more projects, across 35 projects.** `igris_goal_get GL-006` returned **44 rows for 32 edges** — four completed briefs from three unrelated projects serving an `igris-ai` goal, and `igris_goal_progress` counting them.
  - **The column is nullable, and the requirement is CONDITIONAL — which is why it is not a `required` key and not a `CHECK`.** A qualifier is required iff the endpoint's id exists in more than one project. That is a lookup into `brief_status`, so JSON Schema cannot express it (there is no conditional `required`, and a blanket entry would reject the legitimately project-less `concept -> concept` and synapse `edge_inference` edges) and a DDL `CHECK` cannot read another table. It lives in `handleEdgeCreate` — and that is **the choke point, not a per-tool guard substituting for one**: measured, ONE gateway-dispatched call site and **NINE in-process callers that never touch `dispatch()`**. A gateway-only rule would have left all nine minting ambiguous edges, which is BR-080's silent-drop class one layer down. *(The plan said EIGHT and missed the synapse auto-approve path. The list was re-derived with a grep.)*
  - **One dialect by construction, not by copy.** The ambiguity error reuses BR-078's seed wording because `qualifyNodeProject` is now the single ladder both surfaces call; traversal passes the noun `seed` and its scope trailer, edge creation passes `endpoint`. Traversal's strings are byte-identical to their pre-BR-083 form.
  - **HALF THE GRAPH STAYS UNATTRIBUTED, AND THAT IS THE CORRECT OUTCOME.** Provable is defined as `resolveEdgeProjects(...).resolution === 'unique'` — the verdict `igris_graph_brain` already computes on every call — and nothing else. On a `VACUUM INTO` snapshot the dry run attributed **458 of 785 (58.3%)** and refused **327 (41.7%)**: 268 where neither endpoint was ambiguous, 175 by owner hint, 15 with a single shared project; 283 left NULL at `1 < |C| <= 8`, 43 over the replica cap, 1 where the hint failed. **A wrong attribution is worse than a null**, so those 327 are recorded as refusals in a JSONL report rather than guessed. The backfill runs dry by default and `--apply` requires `--snapshot` naming a verified backup.
  - **A read-path fix alone could not have reached this.** Two edges differing ONLY by project were **impossible to store** under the old table-level UNIQUE — which is why `edges@4` is a 12-step rebuild, and why the UNIQUE is now an EXPRESSION index over `COALESCE(project, '')`: NULL is DISTINCT from NULL in SQLite, so the obvious `UNIQUE(..., from_project, ...)` would have let two identical project-less concept edges both insert and silently broken idempotency for exactly the population that legitimately has no project.
  - **The migration runner grew a pre-flight, because two of the rebuild's steps CANNOT run inside a transaction and both fail silently.** `VACUUM INTO` is refused there, and `PRAGMA foreign_keys = OFF` is a no-op that reports nothing. `Migration` now takes optional `pre` and `post` hooks run outside `db.transaction()`; a `false` or throwing pre-flight ABORTS the migration and every later one for that component, so the next boot retries rather than applying v5 over a v3 schema. The backup is VERIFIED before the rebuild — `integrity_check` plus a row-count match, over an `ATTACH` on the connection that already has `sqlite-vec` loaded, because a second connection would be answering a different question.
  - **The vacuous-gate trap the brief named, defused three ways.** The defect is a COLLISION defect, so a fixture with unique ids passes identically before and after. Measured: with colliding ids the pre-fix SQL returns 2 and the post-fix 1; with unique ids both return 1 and the test cannot tell them apart. So: a genuine red-first against the checked-out pre-fix reader (three failures, all *expected 1, got 2*); a **self-negative-control that SHIPS** and runs the quoted pre-BR-083 join on the same fixture, failing if anyone ever weakens the fixture back to unique ids; and a storage-level red proving the old table shape collapsed two logical edges into one row.
  - **Three BR-078 fixtures had to start inserting rows directly** — the ambiguity they exist to test can no longer be MINTED through the handler. That is the fix working, and a fixture that kept calling the handler would have gone empty and green rather than red.
  - **`unresolved_hops` and `edge_resolution` were NARROWED, not retired.** `unresolved_hops` now means *hops over rows that predate `edges@4` and could not be attributed*; it cannot be incremented by a row minted after the migration, and it will not reach zero. `edge_resolution` becomes the standing RESIDUAL METER with a FROZEN field set — values moved, no field did. FR-240's composite node key is **not** a compensation and was left alone: it encodes NODE identity, and retiring its third segment would re-fuse 35 projects' `BR-001`.
  - **Deploy ordering is now load-bearing.** Both columns join the sync `columns` AND the `syncKey` (the key mirrors local uniqueness, so omitting them would re-create the fusion on the VPS). The remote must run `edges@4` before the first push; a receiver that has not is pinned by a test asserting it fails `entity_edges` alone, loudly, naming the missing column. Two row lookups moved from `=` to `IS` — these are the first NULLABLE syncKey columns, and `col = NULL` is never true, so with `=` every pull would have appended a duplicate of the unattributed half of the graph.
  - **APPLIED TO THE LIVE BRAIN, after the operator reviewed the dry-run counts.** That sequencing was the point: the dry-run's numbers are what made "41.7% stays NULL" a decision rather than a surprise. Two independent verified backups — one taken by hand (`integrity ok`, 785/785 edges, 1067/1067 learnings) and one by the migration's own pre-flight — and the backfill script REFUSES `--apply` without `--snapshot` naming one: *"A backup nobody named is not a backup — it is a hope."* Post-apply on the live brain: `edges@3 -> edges@4`, **785 rows before and after**, 458 non-NULL, `integrity_check` ok, `foreign_key_check(entity_edges)` zero. `igris_goal_get GL-006`: **44 rows -> 32**, every one `igris-ai`, and `BR-082/083/084/085` each resolving to the right brief instead of appearing four times.
  - **AC-2 had to be RESTATED as a property, because the original was already stale.** The brief said "returns exactly the seven `igris-ai` briefs"; GL-006 had 32 serving edges by the time this ran. The assertion is now *every row belongs to `igris-ai` and each ambiguous id appears once* — a count goes stale, which is exactly what happened to "seven".
  - **A FIXTURE HAD SILENTLY STOPPED MIRRORING THE SCHEMA, and it was caught late.** `dashboard-layers-fixture.ts` still built `entity_edges` at v1 while `goals/read.ts` had begun selecting `e.from_project`, so the query failed and `/api/goal` returned `goal: undefined` — a fixture-only fault that reads exactly like a broken reader. Found by two endpoint tests whose assertions were about serving briefs, not schema drift. The v4 shape now carries the expression-index rationale where the next copier will see it.
- **`npm install -g igris-ai` failed on Node 26, and our own manifest was the bug (BR-089)** — the first install report this project has had from outside this machine. `better-sqlite3` had no prebuilt binary for `target=26.3.0`, fell back to `node-gyp`, and died. We pinned `^11`, which declares **no `engines` at all**; we declared `>=20.0.0` with no upper bound, so Node 26 satisfied it, npm installed happily, and it broke in a native build. **Our engines field promised a range we did not deliver, and pre-declared every future Node major as supported before it existed.**
  - **`^12`, not `^13`, and not unpinned.** v12 declares `20.x || 22.x || … || 26.x` — exactly the range we already advertise — so the bump makes our claim TRUE rather than narrowing it. v13 requires `>=22` and would silently break the Node 20 floor. And unpinning was considered and rejected: `^11.0.0` was ALREADY a range, npm was already picking the newest 11.x; a floating range resolves to 13.0.3 today, and with npm's default `engine-strict=false` (verified) a Node 20 user gets a WARNING then a broken install. That trades one broken Node for another and makes the native driver non-reproducible between two installs a week apart.
  - **THE BUMP BROKE THE BRAIN, exactly where the brief said the risk was.** `SqliteError: error in trigger learnings_vec_ad: unsafe use of virtual table "learnings_vec"` at the v19 `ALTER TABLE registry RENAME TO catalog`. `db.ts` sets `PRAGMA trusted_schema = OFF` as deliberate hardening; with it OFF, an `ALTER TABLE … RENAME` — which makes SQLite re-parse EVERY trigger in the schema — is refused when any trigger touches a `vec0` virtual table. **v12 bundles a newer SQLite that enforces what v11 tolerated.**
  - **Measured three ways, not inferred.** Full brain suite: **161/161 on v11, 2 red on v12** with only the driver changed. A ten-line repro: `trusted_schema=ON` + ALTER passes, `OFF` fails with the identical message, `OFF`→`ON`→`OFF` passes. And `sqlite-vec` itself is fine under v12 — `vec_version = v0.1.9`, with a `vec0` insert and `MATCH` returning `{"rowid":1,"distance":0}`. (A first probe failed on rowid binding; that was the probe's bug — `vec0` rowids need `BigInt` — not v12's.)
  - **AND FIXING THE CALL SITE WAS NOT THE FIX.** Wrapping `getDb()` made `getDb()` pass and left **64 cli assertions** failing, all reporting `brain write engine boot failed` and none naming a pragma. A pragma is a property of a CONNECTION, and `migrateSchema` has **two callers on two different connections** — `getDb()`'s singleton and `bootEngine()`'s adapter handle. The toggle now lives INSIDE `migrateSchema`, scoped in time with a `finally`, which is the only place a third caller cannot forget it. TD-098 met the same guard from the other side two months ago and dropped the offending trigger; that fix stands — this is the same guard on a different operation.
  - **`engines` is now `>=20.0.0 <27.0.0`, and that is only half a fix.** npm defaults to `engine-strict=false`, so it **warns and proceeds** — it does not refuse. A hard stop needs a `preinstall` guard, and whether npm runs one BEFORE building a dependency's native module is version-dependent and could not be verified here. Shipping a guard never shown to fire is the failure this repo has spent a week removing, so the gap is recorded rather than papered over → **TD-377**.
  - **Collateral, and the validator earned its keep:** TD-334's line-number check caught `MAINTAINING.md` citing `db.ts:289` at a blank line, because this fix added ~33 lines above it. Re-pointed to `:343`/`:346`.
  - **The finding worth more than the fix: nothing here tests `npm install` at all.** This repo has a browser gate with red-first mutation testing, a packed-size ledger measured last on every brief, and a contract map with line-number validation — and none of it covers the one command every new user runs first, on a machine that is not this one. The declared support range spans four Node majors; CI exercises one. A stranger found it in a single command.

### Added

- **Create a goal from the dashboard, without a composite row (FR-249)** — the briefs write bar can now make a goal and attaches to it on the next click. `create_goal` is a simple row in the frozen delegation map firing `igris_goal_create` **alone**; eight rows, eight tools, eight dispatches.
  - **The rule this brief was expected to break SURVIVED VERBATIM.** *One row is one `gateway.dispatch`* is quoted in `MAINTAINING.md` and `docs/dashboard.md`, and a create-then-attach composite would have been its first exception. The composite was costed and **rejected on three grounds, not on appetite**: it deletes that rule, it sweeps six assertions over the most-asserted frozen object in the tier, and it buys an acceptance criterion that **cannot be tested without a mock** — `igris_edge_create` never verifies the goal exists (`INSERT OR IGNORE` on any `to_id`), so an attach cannot fail on a goal that was just created. Two clicks, not two workflows: the row declares `returns: "goal.goal_id"`, the dispatcher walks that one path, and the client **preselects the goal it just made**.
  - **THE SHIPPED AC-3(a) GUARD STRUCTURALLY REFUSED THIS BRIEF, IN ALL THREE OPTIONS.** `igris_goal_create` declares `required: ['title','outcome']`, and the guard banned `title` from every row's argument surface — **globally, and entity-blind**, so it could not tell `goals.title` from `brief_status.title`. TD-311's invariant is a claim about BRIEFS. The guard now resolves each row's tool to the entity it writes and applies the ban per entity — **a deliberate widening, ratified by the operator rather than noticed in a diff**, and only as good as three clauses, each asserted and each proven to bite by its own deliberate mutation: the classification table is **TOTAL** over the map (an unclassified tool reds, naming the row), it **FAILS CLOSED** (an unclassified tool is reported *and* still checked against the brief ban), and a **planted `brief_status.title` write must still be refused**. Adding a row now means classifying its tool, not merely naming it.
  - **Independently, the wire keys are PREFIXED — two layers, two jobs.** `params.ts`' unknown-key set is GLOBAL, so admitting a bare `title` would stop `title` being refused *by absence* for `set_priority` too. The body says `goal_title` / `goal_outcome` / `goal_project` and the row's `rename` maps them at the boundary, so that file's stated property holds **byte-identically**. A bare `title` at `create_goal` is still a 400, pinned by `G-TR-18` rather than by a comment.
  - **A third target kind, `none` — the first mutation with NO SUBJECT.** Both `ids` and `refs` are refused by name; `requested` is 1 rather than the sum of two empty arrays (without which a successful create reports `requested: 0, applied: 1`); and the anti-vacuity gate that refuses an empty `ids` does not apply and cannot, because a subjectless create is never vacuous.
  - **Partial failure is PREVENTED, and compensation was never on the menu.** The brain registers six goal tools and **none of them deletes**, so a composite could not have rolled back. `G-TR-17` proves the two-request story with **no mock at all**: the create allocates `GL-102` deterministically (`MAX+1` over the fixture's two goals), then the attach hits FR-247's shipped precondition refusal at the `brief_files`-only brief. End state — the goal exists, serves nothing, and nothing was invented into `brief_status`. **A goal with zero serving briefs is an ordinary state**, not the orphan of a broken transaction, and the retry is one idempotent click.
  - **The plan predicted one refusal message; there are two, from two different layers.** An ABSENT `goal_title` never reaches `handleGoalCreate` — the gateway's BR-080 presence walk refuses it first, with its own sentence — while an EMPTY-STRING one satisfies `key in args` and is refused by the handler with a different one. The gate now asserts each branch against the layer that produces it. The 256-character caps are **not mirrored** in this tier either; the brain's message is forwarded verbatim.
  - **Proven in a real browser, and the browser gate gained an arm it had been missing.** `G-BR-18` types a title and an outcome, reads the new goal back from `/api/goals` **out of band**, asserts the picker is left pointing at it, and then attaches — witnessed by that goal's OWN `serving_briefs` list rather than by any count. Two mutations bite it. Separately, `br12-form-on-board` arms the third clause of `G-BR-12f`'s DOM half: `forms === 0` had been satisfied by a page that rendered no form anywhere, and FR-249 is the brief that put a create control on this surface.
  - **It fits without touching either ceiling.** INITIAL **+0 B** — the type-only widening of `lib/api.ts` emitted nothing, predicted and then measured rather than assumed. TOTAL **+1,704 B** against 15,305 B of slack, split `Layers` +1,212 and `useQFilter` +492 — the second is where `triage/**` living in the shared chunk becomes visible. `MEASURED_INITIAL` / `MEASURED_TOTAL` / `HEADROOM` are untouched: that budget is deliberately CUMULATIVE, and re-basing it would convert it into a per-brief reset. No new endpoint, so the seventeen-GET-and-one-POST exact-set string is byte-identical, and no route became eager or lazy, so `MAINTAINING.md` row 111's re-measure trigger did not fire.

  - **Review caught a FALSE INVARIANT in the shipped wire contract, and it was a mirror pair.** `types.ts` and `lib/api.ts` both said *"exactly one of `id`/`ref` is populated"* — three lines above the `created_id` field this brief added. A `target: "none"` row has NO subject, so BOTH are null, and a renderer following that sentence gets nothing. `types.ts` ships in the npm package, so it was a false claim in the published contract; the tree already contradicted it (`triage/model.ts` renders `"?"` as the honest label). Corrected to "at most one", in both copies, with the reason. No runtime defect — the client already handled it.
  - **Three cardinality claims in hunks this commit itself edited.** `routes.ts` said "both address kinds … all four [extras] to either dispatcher" where there are now three, seven and three; the browser gate's own printed note said `12f` has TWO mutations after this brief registered a third; and two suites said "four domain tables" / "two builders" where there are six and three. All in the class the sweep was supposed to cover, and the eighth consecutive round in which named sites were hit instead of the class.
  - **The diagnostic that measures the budget was itself inflating it.** `DASH_BUNDLE_REPORT=1` writes `dist/dashboard/.bundle-report.json`, and `files` ships `dist` wholesale, so a pack taken right after a report-enabled build read **801 entries / 1,898,453 B** against the comparable **800 / 1,895,163** — a **3,395 B phantom** that looks exactly like code growth. The entry count is the tell, which is the argument for recording entries beside every byte figure. Now guarded by `no build DIAGNOSTIC reaches the tarball`, proven red-first by rebuilding WITH the flag and watching it fire.
  - **Three browser gates went red that this brief cannot have touched — and the baseline says so.** `G-BR-11`'s `11a`/`11b`/`11e` read **158/219 = 72.1%** against a 95% floor, where FR-248's run read **353/354 = 99.7%**. Rather than hunt what FR-249 broke, the previous commit was rebuilt in a scratch worktree and run: it fails there too (**144/203**). Same code, same fixture population (`710 NODES · 352 EDGES` printed in every run), same canvas box — so the `d3-force` layout settled differently, and the reading is coupled to MACHINE LOAD. That is worse than a timeout, because it produces a plausible wrong number instead of announcing itself. Filed as **TD-376**; FR-249 is not its cause. Second time in two briefs that build-the-previous-commit-in-a-worktree turned a suspected regression into an unrelated finding, and both times it cost one run.
- **One search box over the whole brain, fused with RRF (FR-248)** — the operator's 2026-07-31 request was *"you should be able to search anything in the brain, not only learnings."* FR-246 gave every layer its own box; this is the second half: **`GET /api/search`**, one ranked list across briefs, learnings, goals, context docs and suggestions, plus a fifth lazy route `#/search`. Seventeen GET endpoints now, not sixteen.
  - **A DEAD LAYER IS REPORTED, NEVER ABSENT — and that is the whole design.** A fused list silently missing a layer looks exactly like a fused list with fewer matches; nothing on the page distinguishes *"briefs had nothing to say"* from *"briefs was never asked."* So the contract is not *report the error* but **`layers[]` always carries all five entries**, which makes a silent drop **unrepresentable** rather than merely untested. Enforced in a real browser by **`G-BR-17`** against a **7th world `nofts`** where `briefs_fts` is absent — a genuine production state (a brain that never ran v23), seeded that way rather than `DROP TABLE`d after, which would strand v23's six triggers in a state no real brain is ever in.
  - **Two mutations, each shown to redden it and to name it.** `br17-silent-layer-drop` (filter unavailable layers out) reds `17a`/`17b`/`17c`; `br17-layer-lies-available` (a dead layer claims `available:true`) reds `17b`/`17c` while `17a` correctly still passes — the entry is lying, not missing. The server-side twin reds **9 of 42** vitest assertions including *INVARIANT 1*. `routes.ts` has **two** `layers:` assembly points and invariant 1 needs both; mutating only the main one leaves the degraded path green.
  - **`17c` cannot use a naive substring, and that is not a detail.** The retrieval banner on the `nofts` page already contains the literal `briefs_fts`, so "a loud element mentions briefs" would have passed **under the silent-drop mutation**. The check matches `/\bBRIEFS\b/i` — which does not match `briefs_fts`, since `_` is a word character — plus `/INCOMPLETE/i`. A check that passes while the thing it guards is broken is the failure this whole goal kept finding.
  - **THREE OF THE FIVE LAYERS ARE SUBSTRING-ONLY, and labelling them was judged insufficient.** Goals, suggestions and context docs return *the newest match*, not *the best*, so their rank — the input RRF consumes — is meaningless. The operator chose to fuse all five and label loudly over sectioning them off: `rank_basis` rides the layer block AND every row, and the page carries a **mandatory readout** naming how many layers contributed by recency rather than relevance. It reads `fusion.substring_layers` and `layers[].rank_basis` rather than hard-coding which three, and its denominator is `layers.length`, pinned by a six-layer fixture.
  - **`rrf_k` could not be "inherited from FR-246", because FR-246 has none.** The brief said the fusion parameters were inherited and unchanged; reading the code, `memory-read.ts` and `briefs-read.ts` own only INTRA-layer weights (BM25 vs vector). There is no inter-layer `k` anywhere. So `rrf_k = 60` with uniform weight 1.0 is a **new decision**, recorded as one, and echoed in a `fusion` block kept distinct from each layer's own `retrieval.rrf_k` so the two are never read as the same number.
  - **The fused key needs the project segment, and BR-078 is why.** `briefs_fts` indexes `brief_id`, and `BR-001` exists in two projects — `?q=BR-001` really does return both. `layer:id` collides and a UI keyed on it renders one row where there are two. The key is `layer:project:id`; dropping the segment reds five tests.
  - **`?layers=` exclusion is not a fault, and the wire says so.** `LayerReport` carries `requested` alongside `available`, so a narrowed search renders dimmed as *excluded by you* rather than in the fault register. Reading `available` first instead reds four tests. Related trap found by reading `parseLayers`: an empty or all-unknown `?layers=` resolves to **all five, not narrowed**, so the client refuses to remove the last chip — otherwise narrowing to nothing would silently un-narrow.
  - **It fits inside the ceilings without touching either.** INITIAL +299 B (the estimate said ~300), TOTAL +8,695 B, packed **~23.3 KB** against a ~26 KB estimate. The exact byte count lives in `tarball.test.ts`'s ledger row and deliberately not here: this entry SHIPS, so writing the figure changes it, and the last two digits chase themselves. Measured last, then rounded on purpose. `Search` and `SearchReadout` are both DEFERRED, proven from `.bundle-report.json`'s `isDynamicEntry`/`isEntry` cross-checked against `index.html`'s single initial reference. `dashboard-chunks.test.ts`'s operands are untouched: `HEADROOM` is deliberately "≈ four briefs" of CUMULATIVE budget, so re-basing `MEASURED_TOTAL` would have converted it into a per-brief reset — the "raise it in response to a failing assertion" shape that file forbids.
  - **Rollup re-partitioned and the plan's verification became unsatisfiable.** §8.2 said `SearchReadout` "already sits in the shared `useQFilter` chunk … a third async importer adds no duplicate bytes" and §9 said to verify it "stays there". Nothing duplicated, but it did not stay: `RecordList` + `FilterBar` + `SearchReadout` moved OUT into a new shared chunk and the bundle is now **9 chunks, not 8**. Correct Rollup behaviour for a changed sharing set — net +948 B — but the check as written could not be run.
  - **`G-BR-15` was NOT broken by the split, and the real breakage was invisible.** The plan predicted the re-partition would redden it; measured first, it was green — `15d` only asserts the chunk set for `#/overview` and `#/graph`, neither of which pulls the new chunks. What phase 5 actually broke was **`APP_ROUTES`**, a hand-written mirror of `router.tsx#parse`: `search` was missing, so `routeOf("#/search")` answered `"overview"` and would have polled 45 s for the wrong marker — and **no gate visited `#/search`**, so nothing could go red. Fixed by adding `15-mirror`, which compares the mirror's prediction to the `data-route` the shell commits to, per route (`9/9`), plus `#/search` as a ninth route-readiness target and a `15d-search` whose expectation is enumerated from the built artifact's own imports. Its negative half is the point: `Layers` and `Triage` fetch `useQFilter`, and the search route must not inherit it.
  - **The world count is now DERIVED.** `WORLDS` is the single declaration; the banner prints `Object.keys(WORLDS).length`. The file header states no number and no list, because the hand-written count had drifted twice — stale at FOUR, then reading "SIX" beside a list of four.
  - **A pre-existing unowned RED was diagnosed for free, and deliberately not fixed.** `G-BR-4 4c-click` fails on `develop` and has since before this brief (the ladder went 107/109 to 115/117 with the **same two failures**). Cause measured, not guessed: `clickPoint (558, 867)` against `viewport 1440x813` — `pointInsideViewport false`, `elementAtPoint null`. The click lands **54 px below the fold** because FR-250 doubled the canvas from 423 px to 1084 px, so the check reports the FR-239 dead-canvas signature for a canvas `4c-live` proves is alive. That settles TD-352's first acceptance criterion as **candidate (b), harness targeting drift** — the product is fine. Not fixed here: the remedy is an explicit `setViewport` that re-calibrates `4a`/`4b`/`4c-rest` too, which is a brief, not a drive-by. **No `KNOWN_RED` row was added** — that mechanism is for a failure accepted by decision, and declaring a fixable bug would convert it into a carried one, which is the inversion TD-352 exists to prevent.

- **The packed ceiling is raised to +150 KB, and the baseline it measures from was REPLACED rather than corrected (TD-374)** — operator grant, 2026-08-10, taken on a measurement and before the work that needs it. GL-006 could not finish inside the old ceiling: TD-373's clean reading left **1,631 B**, and FR-248 alone needs ~26 KB.
  - **THE BRIEF'S OWN PREMISE DID NOT SURVIVE MEASUREMENT.** `tarball.test.ts` had asserted for weeks that `PACK_BASELINE_PACKED` was "~24 KB HIGHER than a clean baseline" and instructed a re-measure once dist-cleaning landed. TD-373 landed it, so the measurement was taken — FR-238's own commit `71abaa0`, built clean in a scratch worktree: **1,467,162 / 740 files**, against a predicted ~1,277,864 / 715. **+189 KB in the opposite direction**, on a near-identical file count, so it is content and not cruft.
  - **The confound is dependencies, not sources.** `package-lock.json` has drifted since 2026-07-29 (`4ee5ea47b676` → `9ac1bf7d8f75`) and the dashboard bundle is whatever `vite`/`react`/`force-graph` are installed; FR-238's own brain `dist` is *smaller* than today's (4,308 KB vs 4,864 KB), which is ordinary source growth. So **"the clean FR-238 baseline" is not a number, it is a number per dependency tree** — recovering July's needs a period-accurate `npm ci` to describe a July fact that governs nothing. The constant was retired because the question it answers is unanswerable and, once answered, useless.
  - **So the baseline is now a measured present: 1,863,420, clean, on `bd49525`,** with the command recorded. `delta` changes MEANING as well as value — growth-since-clean, not growth-since-FR-238 — and **+150 KB is LARGER than the +550 KB it replaces** because it is measured from a much later point. The absolute cap moves **1,865,051 → 2,017,020, +148 KB of real room**. Every older "cumulative delta" in the ledger converts with a single offset (`new = old − 561,569`) and is flagged as narrative rather than comparable, since all were measured on trees carrying the orphans TD-373 deleted.
  - **The ceiling is DERIVED, not chosen round:** FR-248 ~26 KB + FR-249 ~20 KB + BR-083 ~10 KB + four follow-ups ~5 KB + ~24 KB of changelog and docstring overhead ≈ **85 KB**, so +150 KB is ~76% margin. The overhead line is not padding — this session measured 2.5–4.4 KB per brief, and prose in a shipped file is charged twice via `.js` and `.js.map`.
  - **What the grant does not license.** The instruction inverts rather than disappears: a brief that runs out still cuts scope or vendors less. Two things keep this from being precedent for raising whenever it binds — it was taken BEFORE the work on a measurement rather than after a failing assertion (the standard TD-329 set, and which FR-239 honoured by proposing a raise, measuring, not needing it, and RESTORING the old number), and **it was spent on features rather than leftovers**, because TD-373 deleted 9,624 B of output for deleted sources first, deliberately. Recorded in `MAINTAINING.md` beside TD-329's grant, because a raise the next reader cannot audit is not a decision, it is a drift.
  - **Third time in one session that a long-quoted number turned out never to have been measured** — this note's ~24 KB (real: wrong sign), the ~104.9 KB two separate live directives had been telling planners to read, and — with a caveat in its favour — FR-248's 52,099 B slack bound (real: 1,631 B), which its own plan labelled **"an UPPER BOUND, not a reading"** and flagged as near-certain to be wrong. The plan asked for the measurement; nobody took it for three briefs. The failure was the taking, not the writing. **A number carried in prose across briefs is an estimate until someone re-runs the command.** Here that cost four minutes.

- **The build now prunes, and the running brain is no longer six days old (TD-373)** — `cli/dist/brain-mcp-server/dist/index.js` is the path `~/.claude.json` registers as the `igris-brain` MCP command. It was last compiled **2026-08-04**: TD-327's cognition roster had shipped four days earlier and `roster.js` had never been built, so the live brain could not serve it. Nothing failed, because nothing was asking — this repo had a freshness guard on the surface a USER sees (`dist/dashboard`, TD-276) and none on the surface an AGENT EXECUTES.
  - **The packed ceiling was RED, by three bytes, for a reason unrelated to any recent commit.** `tarball.test.ts` read `563203` against a `563200` ceiling. The cause was not code that grew: `tsc` emits but never prunes, so **24 artifacts whose sources `c6777bc` deleted** — `subconscious/detectors/{conflict,gap,pattern,stalled}` plus `readonly-db` and `verifier` — had been shipping in the npm tarball ever since, worth 9,624 B. Deleting a source makes nothing newer, so **every mtime staleness check reports fresh, forever.** `copy-templates.sh` had exactly such a check and it had been passing correctly and uselessly.
  - **Two defects need two assertions, and that is the whole lesson.** Freshness is a property of what is THERE; orphaning is a property of what is missing from the OTHER side. `brain-artifact.test.ts` (NEW) asserts both, on both copies — `brain-mcp-server/dist` (what `tsc` writes) and `cli/dist/brain-mcp-server/dist` (what ships). Not because the stage is additive (it is not; `copy-templates.sh` does `rm -rf "$MCP_DEST"` first) but because **the two are cleaned by different commands with different triggers**: `cd brain-mcp-server && npm run build` — which CI, the VPS deploy script and `igris sync code` all run on its own — prunes upstream and leaves the SHIPPED copy holding the orphan it just deleted. Demonstrated, not argued: plant one in both, run only the brain build, and the upstream assertion goes GREEN while the shipped one fires. The shipped copy is what `npm pack` reads and what the ceiling charges for, so asserting only upstream would go green on the exact state that ships the bytes. Each assertion proven red-first with its own planted mutation, and each fires alone. It asserts the RELATION (every emitted file traces to a source), never a file COUNT — a count goes green on a delete-plus-add and needs re-blessing on every legitimate module. Same shape as TD-372's `NEVER_DEGRADES` finding one week earlier.
  - **`copy-templates.sh` gained the orphan scan too**, so the build self-heals rather than only reporting: it rebuilds when `dist/` is absent, when `src/` is newer, **or when `dist/` holds output for a deleted source**. Red-first — a planted `ghost.js` prints `dist/ holds output for a deleted source (engine/components/zzz-orphan/ghost.js)` and is gone after the build; the negative control confirms a clean tree does NOT rebuild, so the scan cannot make every build unconditional.
  - **Both builds now clean, in DIFFERENT shapes, because they have different callers.** `cli` leads with `rm -rf dist`. `brain-mcp-server` builds to `dist.tmp` and swaps — because `igris sync code` and `scripts/igris_brain_deploy.sh` run its build **on the VPS while PM2 `igris-brain` is still serving**, and that path's documented invariant is *"fail loud BEFORE we tear down the running brain … old brain stays serving"*. An in-place clean would delete the last-good artifact before knowing the new one compiles, so a failed build plus any later PM2 restart would find no `dist/index.js`. Verified by planting a type error: the build exits 2 and `dist/index.js` is byte-identical afterwards. `build-dashboard.sh` had argued for unconditional cleaning in its own header ("a skip-if-present branch is exactly how a stale bundle ships to npm"); the compiled halves had never adopted it.
  - **A clean build revealed the `igris` bin was executable only by historical accident.** `tsc` emits 0644 and nothing in the build ever set the bit; it worked because some past `npm install` chmod'd the file that existed at that moment. The first `rm -rf dist` produced a `dist/index.js` that could not run, and three `harness-registry` assertions failed with `Permission denied` from a shell two layers down — a failure that reads as a compiler bug and is a file mode. `chmod +x` now runs in the build, with the bit and the shebang both asserted, red-first.
  - **The pack ledger got its row, which is the part that actually reaches the next planner.** `tarball.test.ts` carries the measure-and-record convention every brief since FR-238 has followed, plus two standing instructions addressed to "the next real build" — BR-085's and TD-347's un-rebuilt FLOORS. TD-373 is that build. Its row records the first CLEAN reading the ledger has ever held (**1,863,420 / 796 entries / +1,631 B, PROVISIONAL**), the 9,624 B of orphans deleted, the measurement technique so a fourth brief does not re-derive it, and a deliberate refusal to isolate its own share: the 5,541 B between this and a clean `HEAD` is TD-373's own `cli/CHANGELOG.md` entry **and** a concurrent session's TD-367 work in the same file, and separating them would mean stashing another agent's live work. (An earlier draft attributed all 5,541 B to the other session and forgot its own entry — the exact over-attribution TD-333 warns about, committed while citing TD-333.) The directive at the ledger's head, **"~104.9 KB is what is left"**, is re-pointed — it was 26x generous, and every superseded figure in that list was measured on a tree carrying orphans. **(That sentence was wrong about its own scope, and TD-374's review caught it: there are TWO such directives in the file and this pass hit one. The second is corrected in TD-374 and labelled as the second copy. Sweeping the named site instead of the class, in the entry claiming to have swept a class.)**
  - **THE MEASUREMENT IS THE POINT.** FR-248's plan bounded the packed slack at **52,099 B** and the operator chose to take a real reading in a scratch `git worktree` rather than ship on a floor for the third consecutive brief (`tarball.test.ts` records BR-085 and TD-347 doing exactly that). The measurement was **9,621 B** at `HEAD` — five times tighter, and the working tree was already over. FR-248 was scoped against the estimate and does not fit the measurement; it is **Blocked** pending a re-scope. Cost of the reading: one worktree, four minutes.

- **The dashboard's visual grammar has a home, and mutation testing found which half of it is naked (TD-335)** — `design_system.md` was applicable-and-absent through five dashboard briefs (FR-239/240/244/245/247), each of which declined it for a good local reason. What changed is that the grammar became load-bearing while its only statement was a CSS block comment beside its first use, and **shipped files already asserted the doc existed** — claims written ahead of the filing. Grounded at `~/.igris/projects/igris-ai/context/design_system.md` by CONSOLIDATING what shipped, never by inventing.
  - **THE INVARIANT IS SCOPED TO NODES, and getting that wrong is what two review rounds were spent on.** *For NODES: shape encodes ROLE, colour encodes STATE.* **For EDGES the law inverts** — `edges.ts#roleColour` maps each of the four edge roles onto a palette token, the dash carries `optional` (`edges.test.ts` T20: *"the dash survives the dimming — it IS the role"*), and `tier.ts#NEVER_DEGRADES` keeps both alive at every tier while opacity does the degrading. Stating *"colour encodes state"* unqualified is false about half the canvas. The edge vocabulary was **missing from the consolidation entirely** and is now harvested with all four of its rules and their enforcing tests.
  - **The invariant leads the doc — and the first draft was wrong about why.** *Shape encodes ROLE; colour encodes STATE; at `silhouette` chrome shape is 100% of the role signal.* The draft claimed nothing could test it and a change erasing role encoding would keep every suite green. **Validation broke the rule and watched:** erasing the shape→role map fails `shapes.test.ts` "maps D9 exactly", and rounding every node fails three more assertions there. Only the **colour** half is genuinely unguarded — colouring nodes by TYPE instead of by interaction state was applied as a mutation and 588/588 stayed green. The closing table now carries the real enforcer for every row, each verified by mutation rather than asserted, and says plainly that shape=role is defended by tests while colour=state is defended only by the page. A doc that overstates how naked a rule is teaches the reader to distrust the rest of it.
  - **Two rules were mislabelled, both in the direction that gets someone hurt.** The 22-character board truncation shipped as "convention only"; it is `LABEL_MAX` in `layers/board.ts`, **pinned to 22 by `record.test.tsx` R2** (`22 → 30` turns it red). And rule 1 — "every colour dereferences a role token" — is enforced only as *no literal colour SYNTAX*: the scan matches `#hex` and `rgb()/hsl()`, so `color: red` passes. Both now carry what is executable and what is intent, plus the second enforcer (`dashboard-graph-source.test.ts`) the draft never named.
  - **The one named divergence from the external brand book is not a divergence.** The draft recorded `EXTERNAL`-not-`EDGE` as a local deviation. `shapes.ts` says the opposite in its own docblock: **`dataviz.md` §02 makes the rename normative** — same shape, same treatment, a sanctioned name. Corrected, with the real deviation list left where it lives (`PORTING.md` D1–D15) rather than duplicated.
  - **Five roles are four silhouettes at Tier C, and nothing measures it.** `TOOL` traces the same rectangle as `SERVICE`; the dash that separates them is applied in the branch `silhouette` skips, and size is role-independent. So an `error` node is pixel-identical to a brief in the exact view where the doc says shape is the only role signal. Recorded as the strongest evidence *for* the invariant rather than smoothed away.
  - **The FR-244 near-miss is recorded with its outcome, and it turns out to be enforced.** The brief's first AC asked for circular nodes; rounding everything would have erased role in exactly the view the complaint came from. The request was **withdrawn, not refused**, once the cost was shown — legibility was the GOAL, circles were a MEANS, the means was dropped and the goal pursued through density. Nobody can re-land that AC by accident: the shape-geometry assertions catch it.
  - **THE BRIEF'S OWN CITATION WAS WRONG, and copying it would have seeded a new doc with a false figure.** TD-335 instructed recording the near-miss "with the measurement that settled it (only 41% of `Refactor` rows carried a `TD-` prefix)". The figure is **unsourceable anywhere in the corpus** — no brief but TD-335 itself contains `41%`, no learning does, FR-244 contains neither the figure nor the word `Refactor`, and TD-328 (the nearest subject match) records the opposite position. An earlier draft of this entry attributed it to TD-328; that attribution was itself unverified, which is the same defect one layer up. What settled FR-244 is a chrome analysis, not a percentage. The figure is absent from the doc.
  - **Eleven shipped claims were made true, across five files — the brief named two.** `base.css` (four blocks: FR-239, FR-240, FR-245, FR-247), `RecordBoard.tsx`, `PORTING.md` (its opening and the whole of §6, now past-tense with the provenance/convention split stated), and `browser-gate.mjs`'s `K_FLOOR` docblock. The CSS blocks are reframed as the grammar's ORIGIN rather than its home, with an explicit tiebreak: if the two disagree, the CSS ships and the doc is stale. The twelfth site is a TEST comment, and its assertion is **retained deliberately** — the doc is runtime-only with no repo mirror, so nothing in this repo can test it, and that check is what keeps the grammar stated beside the code if the doc is ever lost. Sweeping the named sites instead of the class is a failure this repo has now logged four times; validation caught the fifth.
  - **THE MIRROR MISTAKE, caught in round 3: the edge law is not the node law inverted.** Round 2's fix said edges spend colour on role and opacity on state — tidy, and refuted by `edges.ts#restingColour` in the file it cites. `roleColour` is a pure role→token function and never degrades, but the colour actually DRAWN is tier-dependent: at Tier B `data` takes the **`muted` token, which is `control`'s own role colour**; at Tier C `data` and `control` both become `edge-dim`. So four edge roles render in two colour buckets at Tier C — the edge analogue of the node-side `TOOL` ≡ `SERVICE` collapse, in the same view, and `edges.ts` says so itself: *"the colour role is what rung 3 is allowed to take."* The **dash** is the carrier that survives every tier, which is what makes `edges.test.ts` T20 load-bearing. State on an edge has three carriers (width, arrowhead presence, alpha), not one. The doc now refuses the tidy summary in writing: at full chrome both vocabularies are rich; at Tier C each is down to one geometric carrier, and **the collapse is unmeasured on both sides**.
  - **A row labelled `executable` on a test that does not assert what it names — filed as TD-372.** `tier.ts#NEVER_DEGRADES` has five members; `tier.test.ts` names three and then loops the array itself, so a *deleted* member cannot fail it. Deleting `"role-semantics"` — the entry `edges.ts` cites as the reason role colour survives dimming — leaves the suite green at 21/21. The doc's row is now PARTIAL with the mutation recorded.
  - **The harvest was still incomplete after two rounds, in the same direction both times.** Round 2 found `edges.ts` missing from a doc claiming to consolidate the canvas grammar. Round 3 found four more: the **four easings** (enforced in the *same assertion* as the durations, whose title says "and four easings"), the **8-pt `--s-*` scale** (`tier.test.ts` T18), the **3-tier type stack** and **four palettes**, plus two whole vocabularies — `graph/labels.ts` (mono/uppercase, a 28-char cap distinct from the board's 22, right→left→below→above placement, and the load-bearing *contact counts as overlap* strict-inequality rule that makes an unplaceable label **not drawn**) and `shapes.ts#GLYPH` (whose `⌁` and `//` are local inventions against a spec naming only three marks, with **no D-record in `PORTING.md`** — TD-369). `PORTING.md` §6's banner had asserted the doc carried all seven token families while it held three; the harvest was completed rather than the claim softened.
  - **THE FOURTH ROUND FOUND THE FOURTH SCOPE ERROR, in round 3's own headline fix.** Round 3 wrote that at Tier C each vocabulary is down to one carrier "and the collapse is unmeasured on both sides" — true of nodes, **false of edges**: `edges.test.ts` *"Tier C dims resting data and control to the derived alias"* pins that collapse deliberately. Round 3 had taken a verified node-side statement and generalised it across two element kinds without re-checking the second. The doc now carries a four-row comparison table instead of a summary sentence, and states the asymmetry that is the actually useful part: **the edge collapse was designed, so it got a test; the node collapse is a consequence of `TOOL` and `SERVICE` sharing a path, so nobody wrote one.**
  - **Width is a STATE carrier, and the source comment that says otherwise is wrong for half the roles it names.** `edges.ts` justifies rung 3 taking the colour role with *"`optional` and `control` keep their identity through the dash and the width"*. True of `optional`, which is dashed. **False of `control`**, which is neither dashed nor wider — width keys on `activity`, never on role. So at Tier C rest a `data` edge and a `control` edge are identical in **every field of `EdgeStyle`**, a total collapse rather than the "two colour buckets" an earlier draft settled for. Recorded, not repeated → **TD-371**.
  - **A SEVEN-ROW MUTATION SWEEP, and it moved seven labels off what a careful reading gave them.** Rows that survived: `roleColour` (control → bone reds 3), `restingColour` at both tiers, the `optional` dash (reds T20 — an earlier draft said "reds 7", which holds only for the literal `= null` mutation where five of the seven are TypeError crash-reds; the semantic mutation reds 2, both in T20), `floorToken`, the five durations (appending a sixth reds 3), the four easings, label uppercase and placement order, and *contact counts as overlap* (`<` → `<=` reds "touching boxes REJECT"). Rows that did not, and are now marked `nothing` or PARTIAL: **the `--s-*` scale's VALUES** (`8px` → `7px`, all 588 green — only the token NAME is pinned), **`GLYPH` uniqueness** (duplicate a mark, all green), `role-semantics`, node colour-by-type, and `TOOL` ≡ `SERVICE`. Three rows had been labelled `executable` on tests that assert something adjacent to what the row claimed.
  - **The third missing harvest, and the one most likely to mislead: `BRAND_RULES` and the scan's EXEMPTION.** The four CSS constraints hold from the FR-240 marker to EOF — so the ~1,250 lines **before** it are ported brand classes that legitimately carry hex literals (`.status-pill-live` is `#22c55e`; `.badge-alarm` carries `rgba(220,38,38,…)`). Those are SEMANTIC colours: live and alarm mean the same thing in every palette, so they deliberately do not swap. "Zero colour literals" is a rule of the locally-written layers, not of the file, and the doc now says so before someone "fixes" upstream. The **six** named `BRAND_RULES` non-negotiables — numbered 2 through 7, with no #1 in the block or anywhere in the repo, and including `.chip`'s explicit `9999px` exception to the no-radius rule — are recorded as prose provenance enforced by nothing.
  - **THE FIFTH ROUND FOUND THE FIFTH, in the table built to stop the fourth.** Round 4 replaced the summary sentence that kept coming out wrong with a comparison table — and **two of its cells were wrong the same tidy way.** *"What survives Tier C: dash only"* ignored that `optional` and `hot` keep `accent` at 0.38 alpha; the mutation behind the cell had tested `data` and `control`, two roles of four, and `edges.test.ts` *"optional keeps its ACCENT hue even when dimmed"* refutes it directly. And the node column omitted the **dash** — `TOOL` is dashed at `full` and `silhouette-padded` (pinned by `shapes.test.ts` *"only TOOL is dashed"*), which is the exact carrier the row below is about, so the table implied the node collapse begins at Tier B when it begins at `silhouette`. Both cells corrected, with the two failed drafts recorded beneath the table rather than quietly replaced.
  - **A shipped comment falsified by this very commit, in a file this commit already edited.** `shapes.ts`'s `NODE_SIZE_ZOOM_FLOOR` docblock said the k/k_fit sweep *"belongs wherever the design tokens are eventually written down (TD-335)"*. The doc now exists **and explicitly refuses it** — its *Numbers this doc deliberately does not carry* section keeps every measured figure with the artifact that produces it. The commit had corrected the OTHER TD-335 claim in the same file and stopped. Sixth instance of sweeping the named sites instead of the class; the line now says DO NOT MOVE THE SWEEP HERE and records why.
  - **Four smaller false counts, all found by reading the source the doc cites.** `BRAND_RULES` is **six**, numbered 2–7, with no #1 in the block or anywhere in the repo — the doc and both changelogs said seven. Constraint #1's role-token list said `--bg`; the block header it quotes says `--status-*`, which is precisely the semantic family the new exemption section exists to explain. Label placement is **PARTIAL**, not executable: right-first and left-fallback are pinned, nothing distinguishes `below` from `above`. And the `TOOL`-as-a-circle mutation reds T20's **closure** check (`expected 'arc' to be 'closePath'`), not its bounds check — the conclusion held, the parenthetical did not.
  - **A brief-id collision with a concurrent session, resolved by yielding.** Two agents were working one worktree; the TD-367 session had written **TD-368** into its changelog prose for that brief's residual, and this session minted TD-368 for a review finding forty minutes later. The finding **moved to TD-372**; TD-368 is left as an explicit tombstone naming TD-367's residual as its owner, because a silently reused id would make a correct changelog pointer resolve to an unrelated brief. Brief-id allocation is read-then-write with no reservation and the duplicate check fires on CONTENT, not ids — recorded in the tombstone, not filed, since one instance is not a pattern.
  - **A `nothing` cell is a claim about a MUTATION, and a mutation only tests the scope it was written at.** The doc's `nothing` verdict for colour came from a mutation that recoloured **nodes**; it was filed under a sentence about **colour**. Both review rounds hit the same class from opposite sides — round 1 called a defended rule naked, round 2 called a naked rule broader than what was measured. The rule the doc now gives the next author: match the sentence to the mutation, or run a wider one.
  - **A count that contradicted five other sites was fixed in the docblock whose job is to state it.** `browser-gate.mjs`'s `K_FLOOR` block said *"three checks in this file became downstream of a design token"*. It is **four** — `11a`, `11b`, `11e`, `11-range` — per `MAINTAINING.md` row 121, `graph/shapes.ts`, `dashboard-graph-source.test.ts`, the paragraph 48 lines above it, and the design doc it now cites. `three` matched nothing anywhere and understated the blast radius in the one place a reader goes to learn what moving the constant costs. Pre-existing, adjacent, and squarely TD-335's subject, so corrected here rather than re-filed. **The residual is recorded rather than papered over:** the same file 420 lines below, and `docs/dashboard.md`, both say FIVE (adding `11-anchor`). The two senses plausibly differ — `11-anchor` asserts achieved-vs-requested zoom AT each anchor rather than deriving a threshold FROM the floor — but the repo states both counts flatly, and picking between them is TD-337's contract, not a documentation brief's call. Filed as **TD-370** with the criterion that should decide it.
  - **A stale comment inside the branch it describes.** `shapes.ts`'s `silhouette` branch read *"Role is carried by shape plus colour role"* — true of edges, false of nodes, and it sat three lines above the `fill` that proves it. Corrected in place, since the whole point of this brief is that a shipped file stating something false is reject-class.
  - **No figure is copied from the pack ledger, the byte ceilings or the browser gate** — the doc carries a section naming all three owners and states the rule as a rule: a design doc is an especially bad place for a stale number, being read for orientation, rarely re-derived, and executed by nothing. The live node population went the same way — the rationale stays, the number stays in `palette.ts`.


- **A brief can no longer close through `/hunt` with an unticked acceptance criterion (TD-325)** — the `gap` detector had reported this faithfully since 2026-04-29 and it was read as noise for twelve weeks. **396 pending gap rows on `igris-ai`**, unchanged between 2026-07-31 and 2026-08-07 — and **734 across all projects**, which is a different scope and not a growth figure. (An earlier draft of this entry compared the two and reported the queue as having 'nearly doubled'. It had not; the igris-ai gap count never moved. Recorded because reading a number without checking its scope is the founding failure this brief exists to fix, and it was committed while documenting it.) The operator's diagnosis was the correct one: the briefs are genuinely complete, the boxes just were not ticked. So the detector was working and the process was not, and dismissing the suggestions would have retired the symptom.
  - **DEMONSTRATED ON THE COMMITS THAT SHIPPED THE SAME DAY.** The four briefs closed on 2026-08-06/07 — TD-347, TD-330, TD-331, TD-327 — are all `Done`/`COMPLETE` with **zero** ticked criteria. They are the gate's RED fixtures, byte-unmodified, and the gate refuses all four. `FR-241` is the GREEN fixture: it already used `- [~]` + `DEFERRED`, invented before there was a rule for it. **TD-325's own closing commit was refused by the gate it installs** until its seven criteria were resolved — the end-to-end proof.
  - **Neither obvious surface could host it.** `igris_brief_sync` cannot refuse: `/hunt` Phase 7 orders phase=COMMITTING → `git commit` → status=Done → sync, so BOTH terminal syncs are post-commit. Rejecting on `status` leaves a landed commit with the store saying open (C3 committed-but-open); rejecting on `phase` manufactures C1 Done-but-not-COMPLETE, which TD-311 then forbids fixing by editing brief data — trapping the operator. The pre-commit phase guard cannot host it either: `/hunt` COMMITTING sets `IGRIS_BYPASS_PHASE_GUARD` on the exact commit that needs gating. It lives in **`commit-msg`**, keyed on the `closes #<ID>` footer — already the repo's own definition of a closing commit, so it needs no phase heuristic and has no bypass entanglement. The brain gets the OBSERVER role instead, matching the shipped `nonCanonical*Note` pattern.
  - **HARD-FAIL, deliberately the brief-state family's first blocker** (operator decision D3). Every sibling check is WARN-only, and twelve weeks of WARN is what produced the backlog. One-shot `IGRIS_BYPASS_AC_GATE=1`.
  - **THREE DEFECTS FOUND BY MEASURING THE CORPUS, NOT BY TESTING FIXTURES.** (a) **Ordered markers**: 9 briefs write criteria as `1. [ ]` from the v4-era template, with no `- [ ]` substring anywhere. A hyphen-only regex reads **37 briefs differently and turns 32 of them from FAIL into `total=0`** — a green verdict earned by parsing nothing. *(Precision, per validation: under the shipped parser those 32 land on `NO_ITEMS`, not `PASS`; reproducing the literal `PASS total=0` needs both the marker fold reverted AND the `NO_ITEMS` branch deleted. Both exit 0, so the gate consequence is identical and only the label differs — recorded because the distinction is the kind that gets overstated.)* (b) **Heading anchor**: `^acceptance` missed `## Epic-level acceptance criteria`. (c) **Multiple AC blocks**: MG-013 read 18 of 30 criteria and FR-120 read the wrong block.
  - **The population number moved the OPPOSITE way to the prediction, and both directions are explained.** The plan expected the anchored parse to yield FEWER than `content LIKE '%- [ ]%'`. Over 447 terminal briefs: **LIKE 379, parser 388** — `379 − 2 + 11 = 388`. The 2 LIKE-only are substring false positives (a checkbox inside a prose table; criteria in a "Consequences" block outside the AC section). The 11 parser-only are things the substring structurally cannot see: 9 ordered-marker briefs and 2 whose `- [~]` carries no reason. **The audit and the gate share one parser, so there is no third number.**
  - **The pending suggestions were NOT dismissed** (AC #7, a prohibition). Four scopes, stated separately because conflating them is how this brief started: **396** `igris-ai` gap · **411** `igris-ai` all modules · **734** all-projects gap · **1272** all-projects all modules. Every one identical before and after; nothing dismissed since 2026-05-05. They are the standing reminder until the retroactive ticks are done — dismissal is the last step of TD-075's audit, not the first step of this fix.
  - **TD-075 rescoped, not closed** (operator decision D1). It was driven off the suggestion queue, which was measured as a lossy index: 45% coverage, 2.5× duplication, **194 affected briefs never indexed at all**. A sweep driven off it would have cleared the alarm while more than half the population stayed invisible — and read as "handled". It is now driven off the parser, its bulk-`sed` method is explicitly forbidden as the TD-311 move, and the word "noisy" is gone from the title: three successive agents repeated that framing without checking it, and it is why a correct signal was ignored for twelve weeks.
  - **TWO TESTS PASSED WHILE MEASURING THE WRONG THING, and validation had to surface both.** This is the house standard for this entry, and both were green in a 49-test suite:
    - **`(E5)` re-tested block scoping, not line anchoring.** Its inline `- [ ]` spans sat under `## Problem`, so scoping alone rejected them — the `^[[:space:]]*` anchor could be DELETED with all 49 tests still green. `(E5b)` now puts an inline span on a continuation line *inside* the AC block, the one place scoping cannot help.
    - **`(N3)` pinned one ordering only.** It seeded the dirty brief so it sorted FIRST, so truncating the multi-id loop to `head -1` still refused and the test stayed green — a commit closing a six-criteria-open brief would have landed. `(N3b)` reverses the ordering.
    Root bats 555 -> **557**. The "16-mutant battery, 15 caught" figure predates these and reads as a clean sheet; two demonstrated survivors is the more useful fact.
  - **A third false start, recorded for the same reason:** the parser's first draft forked a subshell per line and took **79.5s** over 447 briefs. Rewritten fork-free to **15.0s**, and the rewrite was proven verdict-identical over all 447 rather than assumed — a faster parser that reads differently is a different parser.
  - **The deferral hatch was already invented, before there was a rule.** `- [~]` + `DEFERRED: <reason> -> TD-XXX` (D2 requires the follow-up id — a deferral with nowhere to go is indistinguishable from one that was forgotten). `[ ]`→`[~]` and `[ ]`→`[x]` are both one keystroke, so there is no asymmetry tempting a false tick. **A tick asserts verified evidence; a deferral asserts the absence of it; a tick made without per-criterion verification invents the evidence, and that is the forbidden move.**

### Fixed

- **"First-class harness" now has exactly one definition, and it is a manifest property rather than a word (TD-367)** — five artifacts answered *"how many harnesses does IGRIS support?"* five different ways, two contradicted themselves, and the term itself was written down nowhere, so each artifact resolved it against a different implicit rule. **The tier is now DERIVED, never declared: `harness-manifest.json` → `harnesses.<id>.hooks.supported`.** `true` → **first-class** (Igris's enforcement gates run natively — they BLOCK); `false` → **bridge** (brain, skills and MCP reach it, and agents too where the harness has a static-agent surface; only the gates soften to advisories). The definition lives in exactly one place — `docs/multi-cli.md` § Harness tiers, which also carries the `jq` one-liner that re-derives the membership — and `README.md`, `cli/README.md`, `docs/SETUP_GUIDE.md` and `docs/substitution.md` now LINK to it instead of restating it. **The manifest is the count; the doc is the meaning.**
  - **THE BRIEF'S OWN ROOT CAUSE WAS WRONG, and refuting it is what made the fix small.** The brief argued that Antigravity and Cursor have "identical surface depth", so the README's split between them was unjustified. The descriptor says the opposite, and on precisely the axis a tier rule needs: antigravity is `hooks.supported: true` with `mcp.projected: false` (the FR-179 carve-out); cursor is `hooks.supported: false` with `mcp.projected: true`. They are not twins. The README's first-class list was **under-documented, not unjustified** — so it survives the fix byte-for-byte, and **only Cursor moves**.
  - **The brief's suggested rule would not have partitioned the harnesses at all.** Read literally (`first-class = agents + MCP + hooks`, `bridge = MCP + hooks without agents`) it yields first-class `{claude, opencode}`, bridge `{antigravity}`, and leaves codex, gemini and cursor in **no tier**. A rule that places only **three of six** — and leaves the other three nowhere — cannot be the definition, which is what forced the rule onto ONE property. *(Corrected in round 5: this sentence said "fails to place four of six" while naming three unplaced harnesses. Re-derived from the descriptor — placed 3, unplaced 3. An entry about miscounting harnesses that miscounted harnesses.)*
  - **The chosen property is the product's own claim, not a new invention.** `README.md`'s harness section already said the gates need a hook API and soften to advisories where there is none — that sentence, lifted to the top and made checkable, IS the tier. **Rejected alternative, recorded so it is not re-litigated:** keying on the presence of an `agents` block. It partitions cleanly too, but it promotes harnesses on a surface the user never sees and demotes the ones whose gates actually bind.
  - **A SIXTH disagreeing artifact was found during planning, inside a file the brief treated as self-consistent.** `README.md` called Antigravity first-class in one section while a later one gave the reason it could not be ("Gemini and Antigravity expose no hook API") — stale since FR-181 shipped Antigravity's `PreToolUse`/`PostToolUse` bash bridge. Both halves are now true and the second reads as the *justification* of the first. A **seventh** turned up during the build: `docs/substitution.md` carried the false Cursor sentence verbatim and was in no consumer list.
  - **Cursor's status flipped on evidence, in the opposite direction to the CHANGELOG's error.** `README.md`, `cli/README.md` and `docs/SETUP_GUIDE.md` all said *"Cursor remains an onboarding target, not a shipped surface"* — **false**: FR-202/FR-217/FR-192 shipped in 7.1.0 and cursor is wired in `detect.ts`, `cli-detect.ts`, `mcp-shape.ts`, both delegate agent-id lists, `core/os/harness-specific/cursor.md`, `remove.ts`, and `test/harness_descriptor.test.bash` asserts it in declaration order. The 7.1.0 CHANGELOG did **not** overclaim the onboarding; it overclaimed the *tier word*. So the docs understated Cursor and the changelog overstated it, and both are corrected — the changelog **by an appended note, byte-unmodified**, because a shipped changelog is a historical record.
  - **`igris doctor`'s `bridge-missing` is a different sense of the word and is now said so in writing.** It reports a CLI on PATH with no `config.json#cli_targets` entry — machine state from installing a CLI after `igris init`, resolvable by `igris doctor --fix` — not a tier. Renaming the tier was considered and rejected in favour of one disambiguating sentence next to the definition.
  - **THE FIRST DRAFT OF THIS SWEEP REPLACED ONE WRONG SENTENCE WITH SEVEN SYNCHRONISED COPIES OF A NEW ONE.** It published *"brain, skills, MCP and agents all reach them"* to `README.md`, `cli/README.md`, `docs/SETUP_GUIDE.md` (twice), `docs/substitution.md`, the `MAINTAINING.md` row and this entry — while the tier table it was copied from correctly hedged *"(where the harness has a static-agent surface)"*. **Cursor has no `agents` descriptor block at all**, which the brief's own new matrix row says in the same file; and neither does **antigravity**, which is *first-class*, so the unhedged claim is false in BOTH tiers, not just the one it was written about. Caught in review. The lesson is the brief's own subject arriving from the other side: **a single definition home makes a correction cheap and an error uniform** — synchronising N copies is only an improvement if the sentence being synchronised is true, and the hedge is the load-bearing half. Every published copy now carries it.
  - **AND THE CLASS TOOK THREE PASSES, BECAUSE EACH PASS FIXED THE LINES IT WAS HANDED RATHER THAN THE SHAPE.** Review named seven copies; the build found an eighth; an independent later pass found three more — `README.md`'s *Extends itself* table row and its *a harness* extension bullet, and `cli/README.md`'s `igris add` row — each asserting a surface reaches *every* harness, when only skills and MCP do: agents reach the harnesses with an `agents` block (not antigravity, not cursor) and hooks reach `hooks.supported` ones. One of them sat four lines below a line the previous pass had just hedged. Sweeping the SHAPE instead (*a surface asserted to reach every/all/any harness*, checked against the descriptor) then turned up two more of the same family in the UN-projection direction — `cli/README.md`'s `igris remove` row and `docs/multi-cli.md` § remove — where the agent arm walks the entry's own `targets[]`, not the roster. Each of those now names the descriptor property that produces the answer. **The universal quantifier that stood here — *"every one of them"* — was FALSE when it was written, and round 5 replaced it with its actual scope rather than re-asserting it:** the sweep covered the DOC set, while `cli/src/index.ts`'s shipped `igris remove --help` still said *"UN-PROJECTS from every harness"*, 143 lines from the `add` string the same diff had fixed and with both of its prose twins hedged in that same diff. A claim quantified over "them" is only as true as the set the author had in view, which is exactly the failure mode the bullet was describing. The scope is now stated: **every un-hedged surface-reaches-every-harness claim in the published doc set AND in `cli/src`**, re-derived by sweeping the shape rather than recalled — one survivor, `verbs/doctor.ts`'s `mcp-unregistered` fix, is CORRECT as written (it really does backfill every descriptor harness, from `harnessIds()`) and is left alone. The numeric guard cannot see this class at all: it scans for NUMERALS, and *"every harness"* has none.
  - **Every hand-written harness COUNT in the doc set is replaced by the property that produces it** ("every harness with an `mcp` block", "every skills-target harness"). `docs/multi-cli.md` had said *five* in three places and *six* in a fourth, and its per-harness method matrix was structurally short a **Cursor row** — a five-vs-six the prose could not show. The numerals deliberately left in place are ORDINALS about events rather than support claims, e.g. "6th declared harness" in Cursor's own onboarding section.
  - **The guard cannot certify that, and the limit is worth stating because it bit this very brief.** `grep` matches within ONE line, so a count split across a markdown line wrap is invisible: *"the other 4"* / *"harnesses"* wrapped across `docs/multi-cli.md:101-102` — inside the file TD-367 designates as the single definition home, inside the guard's own `DEFAULT_DOC_SET` — survived both the sweep and the plan's verification step, for the same reason each time. It was also **wrong**: all six harnesses carry an `agent_id`, so the shared `~/.agents/skills` store serves five, not four. It is now stated as the property. The validator's header names its blind spots so a green run is not over-read — bounded spelled-out vocabulary, LINE-LOCAL adjacency, a bounded scan set, a FIXED noun, NO INTERVENING ADJECTIVE, a PRUNED test directory and a source walk limited to `cli/src` (see the round-3, round-4 and round-5 bullets below, which closed one of them and added the rest). **The header no longer states how MANY limits it has.** That summary numeral was stale at "three" when there were four and stale at "four" when there were five — the guard's own header committing the guard's own defect — so round 5 deleted it and kept the individual numbers, which the bats twin cites by name.
  - **Two `MAINTAINING.md`-adjacent gaps closed in the same pass.** `MAINTAINING.md` was in the pre-commit TRIGGER list but not in the scanner's `DEFAULT_DOC_SET`, so staging the contract home ran a scanner that structurally could not see the contract home; it is now scanned (6 docs at the time, still clean; 101 after the round-3 widening below). And the digit class widened from `[3-7]` to `[0-9]+` — but the naive widening **re-opened the exact brief-id over-fire the guard's negative test pins**, matching `-136 Harness` whole on a live line — the FR-136 brief-id entry in the "Related" list at the end of `docs/multi-cli.md`, cited by CONTENT because that line had already moved twice during this brief's own review. The boundary class now excludes the HYPHEN as well as alphanumerics, which keeps `2` / `8` / `10` reportable and brief ids silent.
  - **THE HAND SWEEP WAS THE DEFECT, AND THE FOURTH ROUND STOPPED DOING IT.** Round 2's sweep claimed to have adjudicated *every* hit of the shape; an independent rerun found **seven more**, and one of them — `core/docs/ADD-SURFACES.md`'s *"Projects it to all four harnesses (Claude, Gemini, Codex, OpenCode)"* — matched the sweep's own stated shape **verbatim**. Three passes had now each fixed the lines they were handed. So the guard's `DEFAULT_DOC_SET` became a **tree walk over `core/**/*.md`** — its own documented blind spot #3 — and the corpus went from **6 docs to 101**. This is the durable half: `core/` is TD-096-mirrored to `~/.igris/core/`, byte-identical, so those six counts were never repo-side notes, they were **shipped OS prose the agent reads at Boot on every install**, and the guard meant to keep counts from growing back was structurally incapable of reading them. The walk is `find -P -type f` (a mirror symlink cannot walk it out of the repo or double-report a hit under two paths), `LC_ALL=C sort`ed so the report is byte-deterministic, and deduped against the explicit list. Its bats assertion is **derived** — `|DEFAULT_DOC_SET| + |find core -name '*.md'|` — because a pinned `101` is a number the next person re-types without reading, which is how a scan set silently stops covering what it claims to.
  - **The pattern was blind to the compound adjective, and the fix is an ASYMMETRY between its two halves.** *"all-four-harness α-assembly"* appears in both `core/docs/ADD-SURFACES.md` and `core/os/surfaces-detail.md` and matched nothing, because the leading boundary class excluded the HYPHEN — the exclusion added in round 2 to silence brief ids. But **no brief id spells its number**: `TD-four` does not exist. So the digit half keeps the hyphen exclusion (`-136 Harness` stays silent) and the WORD half drops it (`all-four-harness` reports). Measured over the full 101-file corpus before the change was written: the relaxation adds **exactly those 2 hits and changes no other verdict**, and both directions are pinned by paired tests — the compound spelling reports, the brief-id fixture still does not.
  - **A `--help` string shipped a claim the README had just been rewritten to contradict.** `cli/src/index.ts`'s `add` description said *"projects to all four harnesses (claude/gemini/codex/opencode)"*, verified by running the built binary — while round 2 had rewritten `cli/README.md` (which **ships to npm**) to say the same verb reaches all of them. **The fix published the exact contradiction TD-367 exists to eliminate.** Both now name the per-surface predicate. `cli/dist` is git-ignored, so nothing was committed either way, but a stale `dist` is what users actually run: the TypeScript half alone was rebuilt (`npx tsc`, scoped by `tsconfig.json` to `src/**/* → dist/`) rather than `npm run build`, whose third step re-runs vite over `dist/dashboard` — concurrent TD-335 territory. Confirmed by re-running `node cli/dist/index.js add --help`, and by diffing dist content before/after: `dist/dashboard` untouched.
  - **AND THE ROUND-2 FIX ITSELF FUSED TWO PREDICATES THAT ARE NOT THE SAME PREDICATE.** `README.md` and `cli/README.md` were rewritten to say agents and hooks both reach *"the ones whose descriptor declares that surface / declares the block"* — right for agents, **wrong for hooks**. All six harnesses declare a `hooks` block; codex, gemini and cursor declare `"supported": false`, and `hookTargetTypes()` filters on the BOOLEAN, not on presence — so the shared predicate published **6 where the answer is 3**. It is the exact inference `docs/multi-cli.md` warns against by name (*"Read the boolean, not the cell"*) — in the very file round 2 established as the definition home — and `README.md` stated it correctly 149 lines further down in the same file. Two predicates now: agents by block presence (4), hooks by `hooks.supported` (3), with `cli/README.md` saying out loud that block presence is *not* the hook test.
  - **STATED RESIDUAL, scoped to TD-368 — and the round-2 statement of it was false on BOTH halves.** It said the sweep "covered the PUBLISHED prose set" and that what remained was "code-side and machine-side copies". Neither held: the largest uncovered residual **was published prose** (`core/os/`, `core/docs/`, mirrored to every install — now covered by the tree walk), and one omitted code-side item was a shipped **`--help` string**, not an invisible comment. **The round-4 statement of the residual was itself wrong on both its numbers, and round 5 stopped deferring the part it was wrong about.** It said *"12 doc comments in `cli/src` across seven files"* while its own parenthetical breakdown summed to **15**, and the true figure was higher than either: it credited `mcp-register.ts` with four when there are **six**, and never named `verbs/add.ts`'s *"across all 4 harness configs"* at all. **A residual counted by hand, in an entry about counting by hand.** `cli/src` is no longer deferred — the guard now walks it (see the round-5 bullet below) and every count it reports is fixed, so the residual is now derived by running the guard rather than tallied in prose. **What TD-368 still owns, and the specific limit that hides each:** `harness-manifest.json`'s `_harnesses_comment`, whose *"all 5 have an mcp block but only {claude,codex,gemini,opencode} are mcp-projected"* is stale on BOTH halves (six have a block; cursor is mcp-projected too) and which no `*.md` or `*.ts` walk reaches because it is a JSON string; `brain-mcp-server/…/parse-output.ts`'s *"Format-agnostic across the five harnesses"* and the bats suites under `test/` — `harness_mcp.test.bash` (*"all 4 harnesses"* at its head and *"all 5 harnesses"* at `:344`, self-contradicting), `harness_skills.test.bash:40`, the `harness_opencode.test.bash` **header**, and `harness_drift_gate.test.bash`'s stale tier words **mid-file, not in its header** — all of which sit outside the walked trees (limit #7); and the noun-limited class (#4), `"all 5 MCP targets"` / `"all 5 have an mcp block"`, which carries no adjacent *"harness"* and which no version of this pattern reports. None change behaviour, but they are not merely repo-side: `removeComments` is unset, so a `cli/src` doc comment is carried verbatim into the built `cli/dist/**/*.js` — which is precisely why deferring that half a second time was the wrong call.
  - **THREE FALSE CLAIMS CAME BACK OUT OF THE RESIDUAL, AND THE GAP THAT HID TWO OF THEM IS NOW THE FIFTH STATED LIMIT.** The bullet above defers `cli/src` and `test/` copies to TD-368 but reserves *"mirrored `core/` prose that the walk may still miss"* — and three sites under it were not merely hand-written, they were **false**, which is why they were pulled back into TD-367 rather than deferred. `core/docs/ADD-SURFACES.md`'s *"projects to all four / harnesses and drift-verifies"* is the LINE-WRAP blind spot (#2) recurring, and its twin sentence in `core/os/surfaces-detail.md` had been corrected to the per-surface predicate **in this very diff** — the two copies left disagreeing across one edit. The other two are `core/scripts/cli-adapters/README.md`'s *"All three agent harnesses (claude/codex/gemini)"* on both the `compile_harnesses.sh` and `check_harness_drift.sh` contract rows: `agentTargetTypes()` returns **four**, both scripts handle opencode (26 and 23 references), and `docs/multi-cli.md`'s row for the same script already said *"All 4 agent harnesses … FR-171 added opencode"*. **TD-367's own problem statement, recurring inside the guard's own corpus: two copies of one sentence disagreeing.** All three now name the property rather than a count; the stale `--target claude|codex|gemini|all` enum and the *"claude/codex symlink target"* list on those same two rows were corrected in the same edit, since both omitted opencode for the same FR-171 reason.
  - **The gap was diagnosed, MEASURED, and then declined — the widening is documented as a limit instead.** `COUNT_TAIL` is `[- ]?(igris )?harness(es)?`, so the only word permitted between numeral and noun is *"igris"*; every *"N \<adjective\> harness"* is invisible, and no version of the round-3 asymmetry fix reaches it. Relaxing the tail to `[- ]?(igris )?([a-z]+[ -])?harness(es)?` was measured over the same 101-file corpus **before** any decision: 0 → **4** hits, of which only 2 are the defect. The other two are structural. *"a 5th harness"* in that same README shows the adjective slot eats the ORDINAL SUFFIX — repealing, silently, the exemption the header states by name (*"6th declared harness"*); requiring a ≥3-char adjective excludes `th/st/nd/rd` and drops it. But `docs/multi-cli.md`'s *"All 4 agent harnesses"* — **hand-written and numerically CORRECT**, and the source of truth the `core/` copies were reconciled against — survives every restriction, because it is the same SHAPE as the defect. Re-measured after the fix: the tightest variant still reports **2**, so the widening would leave the guard **red on a clean tree**, forcing either an edit to the source of truth or a per-line carve-out. Both are worse than the blind spot. The narrow tail stays; limit #5 (intervening adjective) is stated in the header with the measurement, the two false positives named, and the instruction to re-measure — the trade turns on what the corpus SANCTIONS, not on the regex. The header's count of its own limits was corrected from *three* to **five** in the same pass; it had already been stale at four.
  - **AND THE LIMIT IS NOW PINNED BY TESTS RATHER THAN MERELY STATED — a prose limit is invisible to the next person holding a regex.** This guard's liveness proof has always been its bats twin, not its header, so the decline is made EXECUTABLE the same way: two DELIBERATE NON-DETECTION cases, one per independent reason, named so a future reader hitting a red test knows they have **traded the limit away rather than fixed a bug** (the block comment says exactly that, and points at limit #5). Each fixture is **self-arming** — it carries the non-detected line AND one real count, and asserts exactly ONE hit citing the real-count line — so a pattern that had quietly stopped matching could not pass as a clean non-detection. Both were demonstrated RED against the real mutations, and the two mutations separate them, which is the point: widening `COUNT_TAIL` to `([a-z]+[ -])?` reds **both**, while the ordinal-safe `([a-z]{3,}[ -])?` reds **only the adjective case** — the ordinal survives, confirming the two reasons are independent and that the ≥3-char restriction genuinely drops one of them. Under both mutations the *shipped-corpus-clean* and *corpus-walk* tests also go red on the live 101-file tree, so the measurement that killed the widening is now re-run by the suite rather than trusted from this entry. Twin: **23 → 25**; root suite **597 → 599**.
  - **THE FIFTH ROUND STOPPED SWEEPING BY HAND AND WIDENED THE INSTRUMENT INSTEAD — the guard now reads `cli/src`, because the remaining hole was CATEGORICAL.** Review found `cli/src/index.ts`'s shipped `igris remove --help` still saying *"UN-PROJECTS from every harness"*, **143 lines** from the `add` string this same diff had fixed, with both of its prose twins hedged **in that same diff** — and because `cli/dist` had been rebuilt, the binary was emitting corrected `add` help beside stale `remove` help. That is the FIFTH recurrence of this class, and every one had been in a surface the instrument could not see: **the guard scanned `*.md`, so no shipped string in the CLI was ever covered.** Round 4 is the precedent for what works — widening the corpus to `core/` ended the recurrence there where four hand sweeps had not — so round 5 did the same thing one layer down rather than fix the line it was handed. Corpus **101 → 203** files; runtime **0.28s → 0.82s** (warm median of 7 samples each, same machine, the md-only arm re-measured through `TIER_SRC_TREE=""` rather than compared against the single sample the earlier round recorded).
  - **The scan unit was MEASURED before it was chosen, and the obvious answer lost.** All of `cli/src/**/*.ts` is 203 files / **23 hits**; excluding `__tests__/` is 102 files / **12 hits with ZERO false positives**. The 11 dropped hits are not the defect: one is a UNIX FILE MODE next to the noun (`it("T12: a 644 harness config (gemini) WARNs …")`) and ten are test TITLES scoping a fixture or a delegate-CLI argument shape (`-a <6 igris harnesses>`), several DERIVED two lines below in the body — `mcp-grant.test.ts`'s *"the grant grammar covers all 6 harnesses"* labels an assertion that computes the roster from `harnessIds()`. **A "string literals and doc comments only" unit was measured too and discarded as worthless:** all 23 hits ALREADY sit on a comment-or-quote line, so a lexer separates nothing while adding a TypeScript-parsing step to a grep. The discriminating dimension is test-vs-shipped, which is a PATH. The noise this widening was expected to hit — identifiers and enum members — produced **zero** hits at either unit, so the anticipated objection was simply not real and the widening was cheap. Both halves are pinned: the prune is armed by turning it OFF and watching the file-mode false positive appear, and dropping it reds the *shipped-corpus-clean* test on the live tree, so limit #6's measurement is re-run by the suite exactly as limit #5's is.
  - **Every count the widened guard reported is fixed, and one deferred tally was wrong by more than it was right.** **THIS BULLET NO LONGER CARRIES A SITE TALLY** — it said *"23 sites in total: the 12 the guard reports across seven files, plus 11 it structurally cannot"*, and rounds 6 and 7 each falsified it, the second time in a notation no arm can see (round 7 below). A hand-maintained tally of a guard's own coverage is the same defect as a hand-written harness count, which is why the heading's count of limits, limit #6's shape list and the `MAINTAINING.md` row all lost theirs; restating it at a new number would only reset the clock. The SHAPES transfer and are what is kept: the breakdown of those 11 is the guard's own stated limits, re-observed in the new tree on its very first scan. **Five are ADJACENCY misses** (`mcp-register.ts`'s two `@param opts.harnesses … Defaults to all 5`, where the noun sits 30 characters from the numeral, and three in `harness-descriptor.ts`: two `all 5 participate` and an `all 5 have an mcp block` whose accompanying `{claude, codex, gemini, opencode}` list had also gone stale — cursor is `mcp.projected` too). **One is LIMIT #2, the LINE WRAP, recurring**: `verbs/add.ts`'s *"the MCP drift pass checks ALL mcp blocks across all 4 / harness configs"* is split across two comment lines, the identical shape that survived round 2's sweep in `docs/multi-cli.md`. A blind spot documented in one corpus reappeared in the next corpus the instrument was pointed at, which is the argument for stating limits at all. **Five are NON-NUMERIC** and belong to the class no version of this pattern reaches. `mcp-register.ts` carried **six** stale counts, not the four the round-4 residual claimed. `harness-descriptor.ts` announced *"The five Igris harness SHAPE ids"* directly above a union of **six**. `mcp-shape.ts` said *"the other three harnesses"* where the answer is five. `skills-delegate.ts`'s two *"5-harness smoke gate"* references are now named by their brief (**FR-212d**) — a gate is identified by what ran it, not by how many harnesses existed the week it ran, and a historical count that reads as a live claim is the same defect wearing a date. `loadout.ts` cited a *"SEPARATE 4-harness enum"* whose const **FR-217 M5 deleted**. And the three `--harness <type>` option descriptions were **three different wrong answers to one question** — 4, 4 and 5 — against a validator twenty lines away that accepts six.
  - **A prospective blind spot was measured and CLOSED rather than added to the limit list.** The review asked for the hyphen-led digit compound (`all-6-harness`, the digit mirror of the `all-four-harness` shape the word half already catches) to be STATED as a sixth blind spot. Measuring it first showed it did not need to be: the two shapes are separable by their **separator** — a brief id puts a SPACE before the noun (`FR-136 Harness`), a compound puts a HYPHEN — so a third alternative admitting a hyphen-led digit ONLY with a hyphen tail reports the compound and leaves every brief id silent. Over the real 203-file corpus, **12 → 12 hits: zero false positives and zero new true positives**, i.e. free. Fixed, with paired tests in both directions and the residual it accepts (a hyphen-JOINED brief id, which no instance of exists) stated rather than hidden. **A limit is worth stating when the measurement says the fix costs something; this one said it cost nothing.**
  - **AND THE ROW THAT ROUTES THE SWEEP WAS COMMITTING THE BRIEF'S OWN DEFECT, ONE LEVEL UP.** `MAINTAINING.md`'s harness-tier row said the sweep set is *"FIVE tier sentences across four files"*. It is **six**: `README.md`'s enforcement-gates bullet uses both tier words AND partitions the whole roster by hook capability, so flipping any harness's `hooks.supported` makes it stale — and it was the ONLY tier-bearing sentence in those files that did not link to the definition home. The irony is on the record: the entry above calls that exact artifact *"A SIXTH disagreeing artifact"*, and then the sweep count excluded it. The count had already moved four → five in an earlier round for the same reason. **So the tally is gone, not incremented.** The row now states a PROPERTY — a tier sentence is one that claims a harness's tier, whether by a tier word or by partitioning the roster by hook capability — ships the `grep` that re-derives the set, names the one documented exclusion (`igris doctor`'s `bridge-missing`, a different sense of the word), and says in writing that a hand-maintained count of tier sentences is the identical defect to a hand-written count of harnesses. **The first draft of that `grep` was itself case-sensitive and returned four of the six** — half these sentences open with a capitalised *"First-class"* — so the replacement for a hand-maintained list would have shipped as a silently PARTIAL instrument. Caught by running it instead of reading it, fixed with `-i`, and the `-i` is now flagged as load-bearing in the row. **The output is also read as LINES, not sentences — and round 6 found that this correction had itself under-reported what the shipped command returns.** It returns **13 lines**: 8 tier lines carrying 6 tier sentences (two wrap), plus 5 hits of the different-sense-of-`bridge` exclusion the row already tells you to adjudicate — three `bridge-missing` drift rows in `cli/README.md`, the `bridges.test.ts` filename in that file's test inventory, and `README.md`'s *"broken bridges"* doctor sentence. **Three numbers describe one output and no single tally is right for all three**, which is one more reason the row carries a property; the row now states all three rather than the middle one. `docs/multi-cli.md` routed maintainers to the same stale five and is corrected with it; the missing link was added. **A guard's own routing metadata is not exempt from the guard's thesis.**
  - **Two FALSE COUNTS INSIDE THIS ENTRY, found by re-deriving every factual assertion in it rather than the two that were flagged.** *"A rule that fails to place four of six"* named **three** unplaced harnesses in the same sentence; re-derived from the descriptor, the rule places 3 and leaves 3 — an entry about miscounting harnesses that miscounted harnesses. And the residual bullet claimed *"12 doc comments in `cli/src` across seven files"* while its own breakdown summed to **15** and the truth was higher than either. A third was found unflagged: a universal quantifier (*"every one of them now names the descriptor property"*) that was **false when written**, because its author's "them" was the doc set while the identical defect sat unhedged in a shipped `--help` string. It now states its scope instead of asserting a universal. **Three rounds of this entry have now authored a claim that later proved false; the rule taken from it is that a number in a changelog is a claim like any other and gets re-derived, not carried forward.** The header's own count of its limits went the same way — *"five stated limits"* was stale at three and again at four, so the summary numeral is deleted and the individual numbers, which the bats twin cites by name, are kept. Twin: **25 → 32**; root suite **599 → 606**. Each of the seven was demonstrated RED against a real mutation of the mechanism it pins — deleting the source-walk default, swapping its extension back to `*.md`, dropping the `__tests__` prune, dropping the hyphen-digit alternative, and reverting the pre-commit trigger — and one pre-existing assertion was **INVERTED rather than extended**: the trigger test used to assert `cli/src/index.ts` must NOT fire the guard, a correct pin of the then-real corpus that was simultaneously the pin of the blind spot this round closed.
  - **THE SIXTH ROUND RE-RAN A DECLINE INSTEAD OF INHERITING IT, AND THE DECLINE INVERTED.** Round 4 measured the intervening-adjective widening over the 101-file corpus of its day and declined it on the numbers. Round 5 then **doubled the corpus to 203** and carried that decline forward unchanged — nobody re-ran it. Re-run at 203 it reports **5**, and three of them are false claims that ship into `cli/dist`: *"the 4 DELEGATED harnesses"* in `mcp-delegate.ts` and `loadout.ts`, and *"the other 4 delegate harnesses"* in `mcp-register.ts`, whose own routing is `engine === "delegate" && harness !== "antigravity"` — the roster minus one, i.e. **five**. Cursor was onboarded four days *after* the numeral was written. **Both of round 4's blockers dissolved without a single per-line carve-out.** The ordinal (*"a 5th harness"*) is excluded by a ≥3-LETTER floor on the adjective slot, so the exemption the header names by hand survives intact. *"3 personal harness.claude.md symlinks"* is answered by NOTATION — the noun there is a FILE NAME — and the exclusion moved the corpus 5 → 4 while changing no other verdict. And *"All 4 agent harnesses"*, the *numerically correct* line round 4 called untouchable, was simply given the guard's own remedy: it now names `agentTargetTypes()`. A correct count is one that has not drifted **yet**. Residual on a clean tree: **zero**. **The rule extracted: a measured decline is a statement about a CORPUS, not about a regex — when the corpus changes, every decline taken over the old one is unverified again.** That is now written into limit #5 rather than the limit being deleted.
  - **A SECOND ARM, BECAUSE THE SURVIVING SUB-CLASS HAS NO NUMERAL IN IT AND NO COUNT PATTERN CAN EVER SEE IT.** `loadout project-mcp`'s required-argument error read `--harness <claude|codex|gemini|opencode>` while the validator **four lines below it** accepted `mcpTargetTypes()` — six — and printed the correct roster: two contradictory rosters inside one function, inside one shipped binary. There is no number on that line. The new arm reports a **CLI VALUE GRAMMAR** (`<a|b|c|d>` / `{a,b,c,d}`) naming at least four declared harness ids while omitting at least one, with the alternation **derived from `harness-manifest.json` at run time**, so onboarding a seventh harness re-arms it with no edit. **The unit was chosen by measuring four candidates over the real 203-doc corpus, and the obvious one lost:** ids anywhere on the line reported **100** hits at N=3 and **40** at N=4; a contiguous delimited run reported **18** — 9 true, 9 false; the grammar wrapper reported **3**, all three true. The run variant is the instructive failure, because its false positives are not noise a tighter regex removes — **the stale roster and the correct roster are the same four tokens.** The id set that spells the agents surface is a stale `mcpTargetTypes()` in `loadout.ts` and a correct `agentTargetTypes()` in `harness.ts`, `index.ts`, `add.ts`, `add-orchestrate.ts` and the compile adapter's README, whose valid set the adapter already derives. **The deciding number is the one measured AFTER the fixes, and the first draft of this bullet got it wrong by subtracting instead of re-running** — the identical defect one level up, caught by re-deriving. Re-run over the repaired tree the run variant still reports **10**: seven genuinely correct rosters, two its contiguity rule mis-reads (an id that wrapped to the next line, and a line that names all six), and — the detail that settles it — **the `MAINTAINING.md` row documenting this very decline**. It would sit red on a clean tree forever, need a 10-line allowlist, and flag the paragraph explaining why it was declined; the wrapper unit reports **0** over the same tree. The decline ships as limit #8 with its measurements plus a **self-arming deliberate-non-detection test** — the prose fixture carries a real defect AND a numerically correct line of the identical shape, so a future red run reads as *"you traded the limit away"*.
  - **NINE SITES, NOT THE THREE THAT WERE FLAGGED — the arms were run rather than the flagged lines fixed.** Beyond the three named in review (`init.ts`'s *"ALL supported harnesses (Claude, Gemini, Codex, OpenCode)"*, `loadout.ts`'s error string, and its `type ∈` doc comment whose twin had been fixed one round earlier and this one left) the sweep found: `docs/multi-cli.md`'s `loadout add-mcp --target` grammar, `docs/SETUP_GUIDE.md`'s universal-skills-store roster (`skillAgentIds()` is six, so *"every skills-target harness except claude"* is five, not four), `cli/src/index.ts`'s `--cli-bridge` help naming four of `knownCLITargets()`'s six **while the error message it sits beside prints all six**, and `MAINTAINING.md`'s own `mcp.projected` roster, which had omitted cursor from the moment cursor was onboarded. **Two of the three stale counts inside `cli/src/__tests__` were also fixed by hand, and limit #6's justification was corrected because it did not describe them.** That limit said the 11 pruned hits are *"ten test titles plus one file mode"*; re-derived, they are **8 `it()` titles and 3 comments** (the 644 file-mode one **is** a title), and two of those three comments described PRODUCTION routing rather than any fixture — so the honest statement of the trade is *"test TITLES are exempt"*, not *"everything under the directory is a fixture count"*. The exclusion's stated cost turned out to be observed rather than hypothetical.
  - **AND THE GUARD CAUGHT ITS OWN DOCUMENTATION, WHICH IS NOW A STATED LIMIT.** The `MAINTAINING.md` row written to *describe* arm 2 tripped **both** arms the moment it spelled a real roster inside a wrapper and wrote *"four declared harnesses"*. Documentation of this class must use placeholder letters, and that is limit #9 — deliberately **not** fixed with a quotation-detector, because every stale roster in this repo already sits inside prose explaining something, so a scanner that learned to ignore prose *about* the defect would ignore the defect. Two corrections came from mutation rather than review: the sentence-final `\.$` arm was **vacuous as first tested** (a plural sentence-final count is protected by accident, since `harness(es)?` can match just *"harness"* and let the `e` satisfy the exclusion — only the SINGULAR form exercises the arm), and arm 2's distinct-id recount was likewise unpinned until a `<claude|claude|claude|claude>` fixture was added. Both are now non-vacuous. **Eight mutations, each verified to touch exactly one occurrence and to leave the script `bash -n`-clean**; four of them also red the *shipped-corpus-clean* tests on the live 203-doc tree, so the measurements behind the adjective widening, the filename exclusion and the arm-2 wrapper unit are re-executed by the suite rather than trusted from this entry. Twin: **32 → 39**; root suite **606 → 613**.
  - **A THIRD ARM, BECAUSE THE CLASS SURVIVED A SEVENTH ROUND THROUGH A THIRD NOTATION — and the surviving line is the sharpest statement of the whole problem.** `docs/substitution.md` said work jumps between five named CLIs, omitting Cursor, **eleven lines above** the paragraph round 6 had just corrected to add Cursor as a bridge harness: one published document contradicting itself across eleven lines, **byte-identical to HEAD through all six previous rounds**. Arm 1 needs a numeral and there is none; arm 2 builds its alternation from lowercase manifest ids and looks for a value-grammar wrapper, and a prose sentence in DISPLAY names is neither — both existing arms were blind to it **by construction**, however either was tuned. Arm 3 reports a **contiguous delimited run** of at least `TIER_DISPLAY_MIN` distinct harness display names that omits at least one, with the names **derived at run time** from each harness's key and its `agent_id` (hyphen relaxed to an optional space, case folded), because the descriptor carries no display-name field to read — so onboarding a seventh harness re-arms it with no edit. **The obvious unit lost again, for the same reason it lost for arm 2, and the numbers are the reason rather than the recollection:** names anywhere on the line report **7** over the real corpus and **six are correct** — an *evidence* claim about what was actually tested end-to-end (which does not become false when a harness is onboarded, so "fixing" it would be falsifying it), a correct per-surface subset, and lines whose names wrap or scatter around an accessor that already states the exception. The contiguous run reports **1**, and that 1 is the genuine defect; re-run after the fix — **re-run, never subtracted** — it reports **0**. **The threshold is 5 rather than arm 2's 4 — and THIS BULLET'S ORIGINAL REASON FOR IT WAS FALSE, retracted by the round-7 and round-8 bullets below.** It claimed the threshold was *"a property of the descriptor and not a number that happened to work"* — the largest *declared* proper-subset surface being the agents block at four members, so that a 4-name run collides with correct per-surface prose *"by construction"*. `mcp.projected` is a **declared FIVE-member proper subset**, so five sits ON a declared subset rather than above every one, and the real ground is the measurement: N=5 → 0 hits, N=4 → 5 hits and all five correct. **The residual claim made in the same breath was false the same way:** it said a doc enumerating the delegated set in display names *"would report — none exists"*, and **two exist**. Both retractions are left visible at the point of assertion instead of being edited out, because a correction the reader does not meet until six bullets later is exactly how the bats twin went on asserting this for a round.
  - **TEN MUTATIONS, AND THE ROUND CLOSED BELIEVING THERE WERE ZERO SURVIVORS. REVIEW FOUND AN ELEVENTH THAT SURVIVES (see round 7's F1 below).** The matrix was sound and every mutation in it was genuinely caught; what it did not contain was the one edit that turns arm 3 into the broad predicate it was chosen over. *"Zero survivors"* is a statement about the mutations you thought of, and it reads as a statement about the code. **The first pass of that matrix was itself the defect it exists to catch.** Six of nine mutations reported as applied had changed **nothing**: perl interpolated `$0` and `${…}` inside its `\Q…\E`, so the "arm-check" was measuring the pristine file. Two more collided with a **byte-identical statement in arm 2** and mutated the wrong arm. A `cmp` before/after and a printed diff now gate every mutation. Two genuine survivors fell out once the matrix worked: an unreachable `n < 2` bail-out, **deleted** rather than kept as a branch no test can arm, and the id-half hyphen relaxation, which needed a fixture harness whose **key** is hyphenated *and* whose `agent_id` differs — with an identical `agent_id` the agent half relaxes first and the equality test hides the id half entirely, so the obvious fixture left it dead.
  - **TWO WRONG-ACCESSOR CLAIMS AND ONE WRONG FORM COUNT, IN LINES THE PREVIOUS ROUND HAD JUST EDITED.** `mcp-register.ts`'s two `@param opts.harnesses` blocks said the default is *"every harness with an `mcp` block (`mcpTargetTypes()`)"* while the code 24 and 15 lines below reads `opts?.harnesses ?? harnessIds()` — the same round's `init.ts` fix said `harnessIds()` correctly, so the binary shipped two doc comments naming different accessors for one default. Both are 6 today, so **no count was wrong**; the guard is numeric and could not see it, which is why it is recorded here. And `mcp-env-normalize.test.ts` said *"one of the four per-harness output forms"* — neither the number of forms (**three**) nor the number of harnesses (**six**); its production twin listed five harnesses by name and omitted Cursor. Both now name the property: two special cases and *every other harness*, which cannot go short at the next onboarding.
  - **THE LIMIT-#6 TALLY WAS WRONG A THIRD TIME, SO IT IS NOW A COMMAND INSTEAD OF A FIGURE.** It said *"ten test titles plus one file mode"*; corrected to *"eight titles and three comments"* it then **named the wrong three**, citing two files round 6 had already fixed while missing the two that actually still report. A hand-maintained tally of the guard's own blind spot is the identical defect to a hand-written harness count, committed inside the guard that exists to catch it — the same lesson that had already deleted the summary count of the limits from that header's heading. The limit now states the **kind** of thing the prune drops and ships `TIER_SRC_EXCLUDE="" scripts/validate_harness_tier_claims.sh`, whose output carries both numbers; `MAINTAINING.md`'s row drops its corpus figure for the same reason, having gone stale **within one session** when a sibling brief committed a single test file. The comment residue is recorded as the exclusion's observed **cost**, not a category it is comfortable with: three stale doc comments under `__tests__` have now had to be fixed by hand across two rounds.
  - **The over-block half of the filename rule is now stated, having been stated in one direction only.** The header recorded that a brace-expansion filename (`harness.{…}`) still reports; it did not record the mirror. `harness.<field>` is **live notation in this repo** — the tier itself derives from a dotted field path — so a comment reading *"all 6 harness.mcp blocks are written by this module"* is a genuine roster count wearing a field path, and the exclusion drops it **silently**. Verified rather than reasoned: that line scans to exit 0 while the same sentence with a bare noun reports. Accepted, because the rule that drops it is what buys the exclusion its zero-false-positive record — but a green run no longer reads as covering it. Twin: **39 → 44**; root suite **613 → 618**.
  - **ROUND 7 — A LIVE MUTATION SURVIVED THE TWIN, AND THE FIX IS A TEST.** Changing arm 3's distinctness recount from the matched RUN to the whole LINE is one token: the guard stays green on the real tree, `bash -n` is clean, and **all 44 twin assertions pass**. It is a silent FALSE NEGATIVE that converts arm 3 into exactly the broad predicate limit #10 measured (7 hits, 6 false) and declined. Neither existing fixture could see it — five copies of one name count 1 distinct at either scope, and the wrapped-enumeration fixture never reaches the recount because its run is four elements and the match gate rejects it first. The new fixture puts a name OUTSIDE the run and pins **both** directions in one file: a genuine 5-name run whose sixth name sits elsewhere on the line (run-scoped reports, line-scoped goes silent), and a 5-element run carrying only 4 distinct names plus a fifth elsewhere (run-scoped stays quiet, line-scoped over-fires).
  - **ROUND 7 — THE ARM-3 THRESHOLD'S JUSTIFICATION WAS FALSE. The threshold stays 5; only the reason changes.** **AND THE RETRACTION'S OWN ENUMERATION OF THE SITES WAS SHORT, TWICE.** This bullet said the guard header and the `MAINTAINING.md` row *"both"* asserted it. Round 8 found a **third**: `test/validate_harness_tier_claims.test.bash`'s threshold test carried the sentence as live justification, and round 8 had *edited that very comment block* — adding the F3 note six lines below it — while leaving the falsified sentence standing, so one deliverable contradicted itself across two of its own files. Re-derived rather than recalled, the corrected enumeration was short **again**: the guard's OWN file asserted it in two further places — the `TIER_DISPLAY_MIN` env-var doc (*"collides with correct per-surface prose by construction"*) and the arm-3 preamble above the default (*"a property of the descriptor rather than a number that happened to work"*) — and so did this entry's own arm-3 adoption bullet above. **Four sites survived a retraction its author believed complete, two of them inside the file that carries the retraction**, each pointing the reader at the very limit that refutes them. **SO THE SWEEP SET IS RE-DERIVED, NEVER RECALLED** — the claim has no single spelling, so grep the CONCEPT and adjudicate every hit as ASSERTS or RETRACTS: `grep -rniE 'strictly above every declared|property of the descriptor|number that happened to work|collides with correct per-surface' . --exclude-dir=node_modules --exclude-dir=.git`. Each retracting site now quotes the false sentence **on one line deliberately**, because the twin's first retraction draft wrapped the quote and disappeared from that command — the guard's own limit #2, committed inside the fix for it. The claim was that five *"sits strictly above every declared subset"*. It does not: `harnesses.<id>.mcp.projected` is a **declared five-member proper subset** (antigravity is the FR-179 carve-out), and it is read by the shipped exported `mcpProjectedHarnesses()`, whose own doc comment names the predicate. Declared sizes, re-derived: agents 4, supported hooks 3, non-covered grant 4, projected mcp 5, mcp block 6. What justifies 5 is EMPIRICAL and was re-measured over the repaired tree — **N=5 → 0 hits; N=4 → 5 hits, all five correct** — so 4 buys nothing and costs five false positives. Both artifacts now say empirical, which is the **weaker** claim: it is unverified when the roster changes *and* when the corpus changes.
  - **ROUND 7 — the residual that was declared non-existent, *"measured, not assumed"*, was neither.** Two lines in `docs/multi-cli.md` enumerate a five-member subset in display names **today**, and both are correct sentences the guard would report if it could reach them: the `${VAR}` indirection rule — every harness except codex resolves the ref itself, which is **five**, and the guard's limit #10 called them *"the four harnesses that resolve a ref themselves"*, a stale roster count inside the paragraph documenting stale roster counts — and the delegated-set parenthetical. **Neither is cleared by the threshold.** The first is cleared by the LINE WRAP alone; joined onto one line it reports. The second needs **two** accidents, the wrap plus an interposed *"— since FR-192 —"* that breaks contiguity. So arm 3's clean run is carried by line wrapping, which limit #2 already names as a thing that moves whenever a paragraph is re-flowed. The bats fixture pinning the threshold had made the same error — it used the `${VAR}` set and called it four — and now uses the `agents` block, whose size is declared and re-derivable in one `jq` line.
  - **ROUND 7 — THE ANAPHORIC COUNT: three more shipped false claims, in a notation where the numeral is written and the NOUN IS ELIDED.** *"the other N"* is invisible to every arm by construction — arm 1 needs the noun adjacent, arm 2 a value grammar, arm 3 a display-name run. All three instances were in `cli/src`, all off by one, all omitting cursor, and **all in files this same diff was already correcting — two of the three inside the VERY SAME comment block as a line it had just fixed**: `cli/src/lib/mcp-shape.ts` above a six-case switch, whose `@param` twin **seven lines below** had been corrected while this sentence shipped on; `cli/src/verbs/loadout.ts` **sixteen lines** under a line corrected the same round to *"`mcpTargetTypes()` minus the antigravity carve-out"*; and `cli/src/verbs/remove.ts`, in the same file whose header docblock this diff had just rewritten to stop claiming `remove` reaches every harness. A fourth arm was built and **declined on numbers**: over the 203-file corpus the bare anaphor gave 15 hits / 3 true, a same-line harness-vocabulary discriminator 4 / 2 — dropping `cli/src/verbs/remove.ts`, whose comment names no harness at all — and a ±3 or ±10 line window 8 / 3. Re-run after the fixes rather than subtracted, the best unit still reports **5 with zero true**, one of them the row documenting the decline; it would ship RED forever. The CONFIG-PATH shape was swept in the same pass and is **clean** (one hit at both N=4 and N=5, the cli-adapters 5-axis table, correct as written), recorded because looking and finding nothing is a measurement. **A whole-tree sweep of the class then found a FOURTH instance outside the three the review named, and it is DOUBLY invisible:** `cli/src/__tests__/harness-registry.test.ts` said the universal skills store serves *"the other 4 / harnesses"* when every declared harness has an `agent_id`, so it serves five — the noun **wrapped to the next line** (limit #2) *inside* the directory the walk **prunes** (limit #6), so neither un-pruning nor a fourth arm would have caught it alone.
  - **ROUND 7 — the fourth stale tally in the guard's own file is DELETED rather than corrected.** `DEFAULT_SRC_EXCLUDE`'s comment hardcoded a corpus delta, a walk delta and a breakdown of the dropped hits, and by round 7 **all three were wrong at once**: corpus 203 → **305**, walk 102 → **204**, dropped hits **10 = 8 titles + 2 comments**. It now points at the derivation command the guard already ships. The `MAINTAINING.md` row had also asserted that removal *one round before it happened*, and that sentence is corrected too.
  - **ROUND 8 — ADDITIONS TO THE TD-368 RESIDUAL, every one from an independent validation run or review pass rather than from this session's own sweep.** They are the sub-bullets below; no count is written here, because the first draft of this line said FOUR while five followed it and a sixth arrived at review — a hand-maintained tally of the residual, inside the residual for hand-maintained tallies. The stated-residual bullet above lists what TD-368 owned as of round 7; these join it. None is closed here — the operator's ruling was to ship round 8's single defect (the unswept twin, above) and defer the rest.
    - **A SECOND LIVE MUTATION SURVIVES ARM 3's TWIN, same class as F1 — a run length silently one element shorter.** In `scripts/validate_harness_tier_claims.sh`, arm 3 builds the run pattern as `for (i = 2; i <= minrun; i++) rx = rx "(" dl el ")"` — one anchor element plus `minrun - 1` delimited repetitions. Cited by CONTENT, not by line number: arm 2 carries a byte-near-identical loop (`body = body "(" dl el ")"`), this brief already had two mutations land on the wrong arm because of it, and a pinned number sitting between the two is the drift surface this guard exists to close. Change the initialiser to `i = 3` and the twin stays **45/45 green**, `bash -n` is clean and the real 204-doc corpus stays silent, yet the two scanners are **not equivalent**. Proven live on this one-line probe: *"Claude Code, Codex, Gemini CLI and OpenCode declare agents; at install Claude Code, OpenCode, Antigravity, Codex, or Gemini CLI are projected."* — the original reports **1** enumeration, the mutant reports **none**. **The CAUSE is the transferable half, not the symptom:** awk's `match()` is LEFTMOST and the code takes exactly ONE match per line (`seg = substr(line, RSTART, RLENGTH)`, then a single distinctness recount). At the shipped length the earlier four-name run cannot match at all, so `match()` passes over it and lands on the genuine five-name run later in the line. One element shorter, that earlier run matches FIRST; the greedy tail cannot extend it across *"declare agents; at install"*; the recount sees 4 distinct, `present >= minrun` is false, and **the real defect further along the same line is never examined**. So the mutation does not merely loosen a threshold — it MOVES the match, and a short CORRECT run upstream becomes a shield for a stale roster downstream. No existing fixture can see it, because pinning it requires a SHORT run placed before a long one on a single line. The candidate fix is to scan every match on the line rather than the first, which is a behaviour change arm 3's decline numbers were never measured against, so it is TD-368's rather than a closeout edit.
    - **THE VERTICAL ROSTER: the roster spelled DOWN the page, one harness per table row, bullet or array element.** No ordinal is attached to it, per limit #11 — a running tally of how many notations this class has worn would be one more hand-maintained count inside the brief that exists to catch them. All three arms require a contiguous delimited run on ONE line, so all three are blind to it **by construction** — the same way arms 1 and 2 were blind to the prose display-name run until round 7. It is not hypothetical: `cli/src/lib/mcp-shape.ts:60-72` is a per-shape bullet list with one harness per line, and it **omitted `cursor` from FR-192 until round 7 and was fixed BY HAND**, which that comment now records in its own text. No arm could ever have reported it — and its neighbour on the line immediately above is the anaphoric count that arm 4 was built and declined for, so **one comment block has now produced live defects in two notations no arm can see**. **Measured today, the reading is NULL**, recorded because looking and finding nothing is a measurement: a block-segmented presence predicate reports 2 hits at MIN=5 and 10 at MIN=4 and **every one is false**, all of them block-segmentation artifacts where the walk fuses unrelated neighbouring lines. **What an arm would need, stated so TD-368 does not re-derive it:** block segmentation robust to CONTINUATION lines (`mcp-shape.ts`'s own bullets wrap) and to rows naming more than one harness — and at N=4 it collides with `agentTargetTypes()` exactly as the horizontal arms do, which is limit #8's decline arriving in a third notation.
    - **ARM 4's REGEX IS NOT PUBLISHED, AND A DECLINE NOBODY CAN REPRODUCE IS NOT A MEASUREMENT.** The anaphoric arm's numbers above are stated without the unit that produced them, while arms 2 and 3 ship theirs as the `TIER_ROSTER_MIN` and `TIER_DISPLAY_MIN` env knobs anyone can re-run. Re-measured independently, the raw totals came out **16 / 2 / 6 / 7 against the 15 / 2 / 8 / 8** recorded here — a small divergence, and it is entirely attributable to each reader reconstructing the pattern from prose. The decline itself still stands on its SHAPE (zero true positives on a clean tree, so it would ship red forever), but its numbers are not currently re-derivable by anyone but their author — the same defect as a hand-maintained tally, one level up, inside the paragraph that declines an arm for being unmeasurable. TD-368 owns publishing the exact pattern: as a documented env knob if the arm is ever revisited, verbatim in the limit if it is not.
    - **`scripts/check_contract_consumers.sh` HAS A VACUOUS-RUN FORM THAT READS AS A PASS.** Invoked bare with nothing staged it prints **zero bytes and exits 0** — verified rather than reasoned. The **406** validated map citations this brief reports come only from `--paths <files…>`; staged mode validates what the INDEX holds, which is nothing while the work is unstaged. A future round reading the bare form as a green gate would be reading an instrument that ran over an empty input set — the exact failure this brief exists to catch, wearing a shell invocation. Recorded rather than fixed, because changing the bare-invocation contract is not a closeout edit.
    - **A FIFTH, FOUND WHILE RUNNING THE REQUIRED VALIDATION RATHER THAN BY SWEEPING: THE GUARD IS NOT ITS OWN TRIGGER.** `scripts/git-hooks/pre-commit:460` fires the tier check on `harness-manifest.json`, the five published doc files (`README.md`, `cli/README.md`, `docs/multi-cli.md`, `docs/SETUP_GUIDE.md`, `docs/substitution.md` — the definition home included), `MAINTAINING.md`, `core/**.md` and `cli/src/**.ts` — **and on none of `scripts/validate_harness_tier_claims.sh`, `test/validate_harness_tier_claims.test.bash` or either changelog**. Verified with both arms rather than read off the regex: staging only the guard and its twin does NOT fire it, staging `MAINTAINING.md` does. So a commit that changes the guard's own SCANNING LOGIC — the S7 mutation above is exactly one token of it — lands without even the WARN-only run that would have swept the corpus under the new logic. This is limit #5's *"SCANNED is not TRIGGERED"* arriving from the third side: round 5 fixed a trigger the scanner could not see and a corpus no trigger reached, and the instrument itself was never added to either list. The hook's own comment argues *"trigger wide, scan narrow — never the reverse"*, which is the argument for closing it; the cost is one more sub-second WARN run on the rounds that touch the guard. TD-368's, not a closeout edit, because widening a commit-gate trigger is a change to the gate's contract.
    - **FOUND AT FINAL REVIEW — THE PRUNED TWIN OF A LINE ROUND 6 ALREADY FIXED.** `cli/src/__tests__/harness-descriptor.test.ts`'s *"All 5 shape ids — a fixed list so per-id iteration does not depend on the SUT"* sits directly above a **six**-element `ALL_IDS` (`claude, gemini, codex, opencode, antigravity, cursor`). It is **DOUBLY INVISIBLE, and the first reason is the load-bearing one** — the same class as `harness-registry.test.ts`'s wrapped *"the other 4 / harnesses"* recorded above. **Limit #4, THE NOUN IS FIXED, comes first:** the word `harness` is not on that line at all (`HarnessId` is on the next one, and adjacency is line-local), so every alternative of `COUNT_PATTERN` — each of which terminates in the literal `harness(es)?` — passes over it. Limit #6's `__tests__` prune is redundant here. **Verified rather than reasoned, which is this entry's own standard:** `TIER_SRC_EXCLUDE="" scripts/validate_harness_tier_claims.sh` does not report the line, so un-pruning `__tests__` closes nothing here and TD-368 should not plan against the prune. Its twin — `harness-descriptor.ts`'s *"The five Igris harness SHAPE ids"* above a union of six — was reportable for one reason the pruned copy lacks: **it spells the noun at all.** (Two routes reach it, which is why the slot is not the reason: `COUNT_TAIL`'s literal `(igris )?`, and the ≥3-letter `COUNT_ADJECTIVE` slot, which matches `Igris ` unaided — delete either and it still reports.) **The two halves diverged over the NOUN, not over the prune**, which is why round 6 caught one and not the other. Not npm-shipped (`cli/dist/__tests__` does not exist and `cli/package.json`'s `files` ships `dist` only), hence TD-368's rather than a blocker. **The first draft of this bullet blamed the prune alone and attached two round-ordinals with no anchor in this document** — a diagnosis the guard refutes in one command, in the bullet recording the finding, which is the same defect one level up and is why the corrected version cites the limit and ships the command instead.
  - **Downstream:** fifty.dev's Igris dossier still says five harnesses with per-harness qualifiers. It is a separate repo with no `MAINTAINING.md`, so it cannot be swept from here — whoever refreshes it should take the tier table from `docs/multi-cli.md` § Harness tiers and re-derive the list, sweeping the BRAND_RULES agent list, the `index.html` chapter list and the pager chain together, as that project's copy edits always must.

- **The `dense` world is NOT `7d`'s replacement surface — a measured NULL RESULT — and the `KNOWN_RED` ledger can now see an orphaned row (TD-332)** — the brief carried two halves. The first was a relocation; it was evaluated before it was built and it is a **NO-GO**. The second ships regardless and is the durable half.
  - **THE NULL RESULT IS THE DELIVERABLE, and it retires a wrong prescription this repo had already written down twice.** `browser-gate.mjs` and `docs/dashboard.md` both instructed the next reader to relocate `7d` to the `dense` world. That instruction is now replaced by the measurement that refutes it, because without the replacement the file keeps prescribing the rejected move.
  - **The reason it fails: the DENOMINATOR saturates.** `inkSpread` samples the **canvas only**, and every `7d` arm measures at camera **k = 1** — each arm is a fresh graph instance, and `zoomToFit` is reachable only through the FIT button, which `gBr7` never clicks and *cannot*, since the frames it measures precede any possible click. `k_fit` is therefore the visible linear fraction at k=1. Measured on an unfiltered run 2026-08-06 from `G-BR-11`'s own `11-instrument` line: **`k_fit = 0.34271`** at `--graph-column-scale 2` and **`0.13275`** at scale 1 — the canvas shows about a third of the layout's width. The cold arm's *numerator* would stay honest (phyllotaxis RMS `7.07·√N` ≈ 189 units at N=710, well inside the canvas), but **both arms' settled reference saturates against the canvas**. Separation would widen from ~14pp to roughly 50pp and **every point of it would be bought from clipping rather than from layout physics** — the "an instrument that stops measuring reports the reassuring answer" failure this file already refuses twice in writing.
  - **The brief's own gate would have reached NO-GO for the WRONG reason, which is the more instructive half.** It asked whether the `dense` world's `demo` scope differs enough from whole-brain to make the drill non-degenerate. Derived from the fixture: **3 of 710 nodes and 0 of 352 edges** — degenerate, as the brief suspected. But that variable does not drive `7d` at all: the back-out arm seeds from `cachedScope(null).positions` and the cold arm from the `{}` that `putScope` writes on a forced refetch, so both arms are the whole-brain node set with only the position seed differing and neither touches the drilled payload. The drill is a cache-*leaving* manoeuvre; the drilled scope's size is incidental.
  - **A decision rule, derived from the mechanism and fixed before the reading**, so the next brief inherits the criterion rather than re-deriving it: `k_fit ≥ 0.9` → the denominator is honest and the surface is a candidate; `0.6–0.9` → partially clipped, an operator call; `< 0.6` → the denominator IS the canvas, NO-GO. `dense` reads 0.34271, deep in the third band, and the margin survives the box difference between the two gates (a 50% more favourable canvas would still only reach ~0.51). **The residual is an HONEST DENOMINATOR — and it may not be a world at all.** The layout overflows the canvas AT k=1, so either side is fixable: a RIGHT-SIZED world (`k_fit ≈ 1`), or an ANCHORED CAMERA on the world we already have (`G-BR-11` drives absolute zooms with real wheel events and verifies achieved-vs-requested within 5%, so the machinery exists). **TD-366 owns both and must weigh them before building either.** The criterion that decides it is the most transferable thing here: **whichever design is chosen must not put a canvas-dependent quantity back into the reading** — precisely the defect TD-337 removed from `11a`/`11b`, which had been anchored to `k_fit` (a quantity that moves with the canvas box) and were re-anchored onto the absolute `K_FLOOR`. An earlier draft of this entry named only the world, which is the same over-specification this brief exists to retire.**
  - **`7d` stays red and its `KNOWN_RED` row stays with it.** Its recorded reason is rewritten in the same commit, which is the same coupling the ledger enforces in the other direction. The unfiltered run still prints `KNOWN-RED G-BR-7 7d — … owned by TD-332`.
  - **`G-BR-0` — the ledger now audits itself, and this is the half that would have shipped either way.** `KNOWN_RED` keys on a check id **appearing in `results`**, and so do both of its consumers — so a row whose check was renamed or deleted produced **no failure, no `SURPRISE`, and no output at all**. That is the exact dual of the problem the ledger exists to solve: *"an unowned red check is indistinguishable from an accepted one"* arriving from the other side as *"a ledger entry for a check that no longer exists, silently."* `ledger-orphans` asserts every row named a check that ran; `ledger-ids` asserts the id keyspace is still flat, since `KNOWN_RED` keys are gate-**unqualified** (detecting the collision was chosen over re-keying the map — re-keying touches every key and every mutation `gate` field for a defect that does not exist yet).
  - **It is numbered 0 and it runs LAST, and both are load-bearing.** `notRun` is only fully populated once every gate has been reached, and `notRun` is what the gate self-fences on: under `--gates=` it **SKIPS both checks with the filtered gates named**, because a filtered run legitimately never reaches most gates and every row they own would read as an orphan. It is exempt from `--gates=` for the same reason — a guard that silently disappears under a flag is the failure class it exists to close.
  - **Red-first with a planted orphan, made re-runnable.** `--mutate=br0-plant-known-red-orphan` plants a bogus row **on the map itself**, so the run shows what the hole actually looks like: every other consumer reads the planted row and none of them can say a word. `--mutate=br0-duplicate-check-id` re-emits an id that already appeared, with the donor **derived from `results`** rather than hard-coded — a hard-coded donor would emit a unique id and go quietly vacuous the day a check is renamed.

- **Two more of the brief_type vocabulary's unguarded copies (TD-330, TD-331)** — hunted as ONE batch because both are TD-328 follow-ons touching the same vocabulary surface: `brain-mcp-server/src/tools/brief-normalize.ts`, `MAINTAINING.md` and `core/enforcement/brief-type-vocabulary.md`.
  - **TD-330 — the observer had acquired a second, unobserved copy of the vocabulary it observes.** TD-328 fixed `brief_type` drift in the DATA and got the executable path right (the v22 migration and `normalize_brief_types.ts` both IMPORT `CANONICAL_BRIEF_TYPES`), but restated the canonical list BY HAND in `scripts/validate_brief_type_vocabulary.sh` — and that copy is *functional*, it decides the validator's verdict. The only coupling was a pin test that greped a THIRD hardcoded list of 12 names into the bash validator and then checked **three** of them against the TS file.
  - **Measured before fixing, three ways, all of which passed when they should not have:** add a 13th canonical type to the TS array → nothing fails, and the validator reports it NON-CANONICAL forever (a permanent false positive in a gate whose whole job is to be believed); delete `Feature` from the TS array → the pin test still passes; add a bogus entry to the bash array → nothing fails.
  - **`test/validate_brief_type_parity.test.bash` closes all three**, and each was DEMONSTRATED red-then-green rather than asserted. It extracts both definitions and asserts element-identity **in order**. The `CANONICAL_PHASES`/TD-257 pattern applied to a sibling field — the repo already contained the right answer to this exact question. Chose the pin over a generator deliberately: no build step, and a generator would sit between an operator editing a list and the validator honouring it, which is a worse failure mode than a red test.
  - **The guard asserts that it is ARMED.** If either extractor silently returned an empty list, the equality check would compare `""` to `""` and pass while measuring nothing — so a floor check pins that both found the full vocabulary. A floor, not an exact count, or it becomes a second hand-maintained copy of the list, which is the defect being fixed.
  - **The prefix map is guarded too, and TD-330's own exemption had to be narrowed to say so.** TD-330 scope item 3 exempted "the prose copies" and named `/register`'s table among them — then TD-331 changed that table, and the exemption became false in the same release. Eight of the guard's twelve checks now read it, across **both axes** (kind→prefix and prefix→type) and **both representations** (§2's table and §Arguments' bullets). Still exempt: the enforcement doc's derivation table, the validator's header map, and the tool-schema descriptions — each verified unguarded by planting a corruption and getting a green suite. **TD-357** carries the six-copy census.
  - **The exemption also rested on a category error worth naming:** it said those copies restate *the canonical list*. `/register` §2 restates the **prefix map** — a different mapping with different members. That conflation is why the mint surface went unguarded through TD-328 and TD-330 and only got a pin here. What survives: free-form code comments drift visibly enough that pinning them costs more than it saves. What does not: applying that to structured, runtime-read prose.
  - **A LIVE BUG SHIPPED AND WAS CAUGHT IN VALIDATION — the most consequential fact in this batch.** TD-331 fixed `/register` §2's table but left the §Arguments bullet list saying `` `bug` or `feature` → BR-XXX ``. §Arguments comes FIRST in the file, so an agent running `/register feature "..."` reads the stale copy and mints `BR-`, **re-creating the exact collision TD-331 exists to close**. It was mirrored to `~/.igris/`, so the runtime mint surface carried it. A skill file is executed instruction, not documentation, and statement ORDER decides which copy wins.
  - **The pin's first draft went GREEN on the regression it guards.** It filtered `^BR<TAB>` wholesale as "the documented asymmetry", so restoring `| feature | BR |` emitted `BR<TAB>Feature`, got stripped, and passed. Narrowed to filter only the exact row `BR<TAB>Bug`. **A second draft had a blind AXIS**: it captured the kind column in its regex and never used it, so the compact collision `| bug, feature | BR |` left the extracted mapping byte-identical and the whole suite green — while TD-331's entire subject was kind→prefix. Both were caught by planting, not by review, and both are recorded in the test's own comments. *A demonstration that cannot fail is worse than none; so is one that tests the wrong axis.*
  - **TD-331 — `/register` minted both `bug` and `feature` as `BR-`**, the only prefix naming two kinds, at the oldest and largest prefix in the corpus. That collision is the sole reason 20 briefs are permanently untypeable: 17 NULL-type `BR-` rows could not be inferred while every other prefix inferred losslessly (`FR-` 25, `TD-` 21, `TS-` 2, `PF-` 1), and 3 rows typed literally `BR` cannot be folded. **Operator decision 2026-08-06: `feature` now mints `FR-`.**
  - **The canonical-set rule is TIGHTENED, not patched.** Every canonical type with a mint prefix now has exactly one, and `Refactor` remains the single documented prefix-less exception — TD-328's carve-out is not joined by a second.
  - **`BRIEF_ID_PREFIX_TYPES` still omits `BR`, and the mint fix does NOT license adding it.** That table decodes brief IDs that ALREADY EXIST, and all 17 NULL `BR-` rows predate the decision — adding the key would retro-assign exactly the rows TD-331 forbids touching ("an inference that can be wrong should surface, not silently write"). The ambiguity is a property of *when* a brief was minted, not of the prefix going forward. What the decision buys is that the unresolvable set is **capped at 20 rather than growing**; the existing 20 are dispositioned as permanently ambiguous, with the reason recorded.

### Changed

- **The dashboard bundle is split by route, and the byte budget is now a gate instead of a warning (TD-347)** — `cli/dashboard/src` built to ONE chunk, so every UI addition was charged against **484 B** of remaining slack. FR-248 and FR-249 both add UI and could not both fit. Three of the four route pages are now `React.lazy` behind one `<Suspense>` boundary (`Overview` stays eager — see below): **the initial load fell 559,516 B → 285,390 B, a 274,126 B (49.0%) reduction**, with 277,533 B moved to six deferred chunks. TOTAL JS rose 559,516 → 562,923 B (+3,407 B) — the chunking overhead, and the honest cost.
  - **THERE WAS NO CHUNK GATE TO KEEP FAILING, WHICH IS WHY THE BRIEF GREW.** The acceptance criterion said "the chunk gate still fails for an oversized initial chunk — DEMONSTRATED red". But `chunkSizeWarningLimit` is a Vite build-time *warning*: `build-dashboard.sh` exits 0 regardless, and nothing in the test tree asserted a chunk size. **A warning cannot go red.** The gate had to be built — `cli/src/__tests__/dashboard-chunks.test.ts` — and it landed BEFORE the split so its first recorded run was against the unsplit tree at 559,516 B.
  - **THE INITIAL SET IS A LOAD, NOT A FILE**, and that definition is the whole design. It is the entry `<script type="module">` plus every `<link rel="modulepreload">` in `index.html` — what the browser downloads before it can paint. Measuring the entry *file* is gameable: a vendor `manualChunks` split takes the entry file **285,390 → 95,394 B (−189,996 B)** while changing the initial LOAD by **−343 B**. Recorded as plant C; the gate stayed green, correctly.
  - **TWO CEILINGS, because one is a way to spend bytes invisibly.** Plant B put 40 KB behind the lazy Graph route: **INITIAL green and unchanged at 285,390 B, TOTAL red by 16,017 B.** Without the total half, `React.lazy` would be an unbounded budget hole behind a boundary the initial ceiling cannot see — the "it moved elsewhere" defect class. Plant A (40 KB eager) reddens both by 16,023 B. Both ceilings are `measured + 24,000 B` — four briefs at FR-247's 5,899 B, the largest single-brief spend **in a ledger that only starts at FR-246** — and **neither is ever raised to make room** (TD-329's discipline). The superlative is scoped on purpose: FR-240 spent **~+47,700 B**, about 8x that, and one FR-240-shaped brief would bust either ceiling. Kept narrow deliberately — the error runs in the safe direction, and a headroom sized for the worst case on record would absorb that brief silently.
  - **A DEMONSTRATION THAT PLANTS NOTHING IS WORSE THAN NO DEMONSTRATION.** The first plant referenced its bulk as `window.__bulk = BULK.length`; that constant-folds to a number, `BULK` goes unused, and the 40 KB literal is tree-shaken. The build came back **+18 B and green** — which reads exactly like "the ceiling does not catch this". Caught by grepping the built chunks for the literal and finding it absent. A plant must reference the whole value. (An earlier draft used `"x".repeat(40000)` — 20 characters of source, +43 B.)
  - **`15a` PASSED WHILE MEASURING THE WRONG THING, and three sibling checks caught it.** The new browser gate's "cold" loads used `Page.navigate` to a URL differing only in the fragment — a *same-document* navigation, where the document, its module registry and its `performance` timeline all survive. So the cold-load check silently tested the in-session path. It surfaced because `15d` saw a cold `#/overview` fetch all six deferred chunks, `15e` reported min == median == max on all four routes, and `15e`'s armed-check reported `transferSize === 0` every pass. **The check that passed was the broken one.** Fixed by routing through `about:blank` to force a real teardown.
  - **The harness stopped racing a sleep.** `Tab.hash()` / `goto()` waited for `#main` then slept 400 ms; post-split `#main` exists while a Suspense fallback is mounted, so all fourteen existing gates would have raced a chunk fetch. Replaced with deterministic readiness markers — `#main[data-route]` and `[data-route-loading]` — consumed by `Tab.routeReady()`. Product-visible on purpose, and mapped in `MAINTAINING.md`: renaming either silently returns all fifteen gates to sleep-based synchronisation.
  - **G-BR-15 runs FIRST**, because every later gate visits `#/graph` and warms that chunk's immutable cache — first position is the only genuinely cold origin. It asserts data-bearing selectors on 8 route addresses from both cold and in-session paths, zero dynamic-import failures, an enumerated deferral claim, and 20 cache-disabled cold readings that are **recorded, not thresholded**.
  - `Overview` stays **eager**, argued rather than defaulted: it is `router.tsx#parse`'s fallback for `#/` and every unknown hash, and its exclusive weight is small — every import it has is shared with the shell or another route EXCEPT `components/ui/Card.tsx` (~1 KB), so lazying it would buy very little and cost a round trip on the commonest first paint. `gsap` stays eager regardless — `chrome/Cursor.tsx` anchors it, and it is the next planner's candidate. `chunkSizeWarningLimit` survives, lowered 560 → 300 and demoted to a surprise detector; at 560, with the largest chunk now 285.39 kB, it had 274.61 kB of slack and would effectively never have fired again.

### Added

- **Seven cognition instances, five silent for four weeks, and no surface that could ever have seen it (TD-327)** — the cognition registry is OPEN: an instance is a self-describing file that gets discovered, not enumerated. Every health surface built on it was HAND-LISTED. `/boot` §4.10 carried embedded `sqlite3` naming two of the seven; the other five had no surface at all, and their outage was found only because an operator ran SQL by hand. **A hand-list over an open registry cannot report on the members nobody remembered to list** — that is not a bug in the list, it is the wrong shape of thing. Now: `health` is a REQUIRED field on the `CognitionInstance` contract, the brain projects `registry.all()` into `cognition_instances` at every boot, and `igris cognition health` reads that projection. A new extractor renders in `/boot` and `/scan` with **zero** edit to either.
  - **The derivation is the assertion, not a comment about it.** `cognition/__tests__/roster.test.ts` registers a throwaway 8th instance into a fresh registry and requires it in the roster with no other edit; `awaken-verbs.bats` does the same end-to-end through the built CLI against an id (`roadmap_drift`) that appears nowhere in `cli/src`. Demonstrated red by replacing `buildRoster`'s iteration with a hand-list of the seven known ids: 3 failures, including the derivation case by name.
  - **THE BRIEF'S OWN HYPOTHESIS WAS WRONG, AND THE CORRECTION IS THE MOST USEFUL THING HERE.** It read three instances with no `cognition.<id>` key as "gated off by default and never enabled". They were **ON the whole time.** `arbiter`, `curator` and `cartographer` derive `enabled` from `cognition.janitor.enabled`, which is `true` in the live config — they have no switch of their own **by design**, because they are sub-phases of a janitor run rather than independently schedulable engines. An absent key there is not a gate that defaulted to false; expecting one is the mistake. `MAINTAINING.md` already documented the derivation. So the dormancy had ONE cause, not three: the `janitor_engine` schedule was wedged, and because `runJanitor` co-drives three instances, **one stuck row took four instances offline together** and only one of them had a schedule you could look at. The digest reports that shape directly — a co-driven instance whose driver is wedged reads `blocked_upstream`, never `no_signal`, so the operator is pointed at the janitor rather than at the arbiter.
  - **`no_signal` is a first-class status because the evidence decays.** `monitoring` purges `event_log` older than **30 days** on every engine init, so "stopped a while ago" and "never existed" are indistinguishable from that table alone — which is precisely why the brief's 2026-07-02 arbiter rows were already gone when it was picked up. The classifier therefore cross-checks `schedules` / `schedule_runs`, which are never purged, and every `no_signal` reason names the window and the actual retention floor. Demonstrated red by collapsing `no_signal` into `ok`: 3 failures.
  - **`last_run_at` is host-scoped, and that had to be built rather than assumed.** `event_log` replicates between brains and carries `machine_hostname`; neither skill filtered on it, so a run that succeeded on the VPS would have rendered a locally-wedged instance green. Foreign-host readings now surface separately as `last_run_any_host`. Demonstrated red by neutralising the host predicate.
  - **PERCEPTION BREAKS THE NAMING CONVENTION ITS OWN REGISTRY DOCUMENTS, and that is why `health` declares LITERALS.** `registry.ts` says an id "becomes its `event_log.component` namespace `cognition.<id>`". Perception writes under the bare `perception`, with `perception.run_*` event names — `cognition.perception` has never had a single row. A surface iterating `cognition.*` silently omits **the healthiest instance**. Demonstrated red by deriving the namespace instead of reading the declaration: the perception case fails with `expected null not to be null`, and its negative control fails in the mirror direction.
  - **A SECOND instance of the same defect class surfaced while building the classifier, and it would have shipped.** The convention every surface restates — *"if the `cognition.<id>` key is absent, treat as false"* — is **false for perception**, whose `DEFAULT_PERCEPTION_CONFIG.extractor_llm_enabled` is `true`. A classifier that hard-codes the convention misreports a config whose perception key was NEVER WRITTEN — it is extracting, and the classifier calls it `disabled`. So `gate_default` is a declared field too, exactly like the namespace literals: **a convention with an exception is not a derivation rule, it is a default that each part must declare.** Demonstrated red by restoring the hard-coded convention.
  - **AND THE FIRST DRAFT OF THAT NARRATIVE WAS ITSELF FALSE, which is the sharper lesson.** The FIELD is right; the sentences built on it were not. The draft read `gate_default: true` as "perception ships ON and extracts on a fresh install" and propagated it to ELEVEN sites — including rewriting `docs/COGNITION.md`'s opening paragraph from "the cognition layer ships disabled by default" (**true**) to "six of the seven ship disabled" (**false**), and logging that edit as a *correction*. A stock fresh install never has an absent key: `igris install` calls `applyPerceptionDefault()` and `config.json.tmpl` ships `"perception": { "enabled": false }` — FR-191's zero-config door, pinned by a green `init.test.ts` assertion and mapped at MAINTAINING row 73. **The resolver default for an absent key and the shipped install posture are different facts**, and conflating them put a false claim in the second sentence of a consumer-facing doc. Caught in review; all eleven sites now distinguish the two, and row 73 — the mapped contract that falsifies it, and the one row the sweep missed — carries the distinction explicitly.
  - **The arbiter `parse_error` was re-tested against this build before anything was written, and no fix was warranted.** TD-292 had already separated a MALFORMED response from a valid EMPTY judgment; a unit test asserted the hook's verdict, but nothing drove the end-to-end path that actually wrote the 2026-07-02 row. It does now: `runJanitor` with an arbiter backend returning a literal `[]` yields a **succeeded** run, zero proposals, no `parse_error` row — and a control arm restoring the pre-TD-292 rule on the same fixture reproduces the original failure exactly. **Hermetic by necessity, and the necessity is the finding:** a live re-run was impossible while the schedule was wedged, and the original evidence had aged out under the 30-day purge. When the subsystem that would reproduce a failure is the thing that is broken, build the health surface first.
  - **The cognition health reads stopped carrying SQL.** `/boot` §4.10 and `/scan` §6.5 now run a deterministic verb and render its harness-agnostic JSON — the `assess` / `session gather` precedent, and the end of a standing skill-hygiene violation. `/boot` prints **nothing** on a healthy brain (unchanged token budget, ~80 tokens for the exception case); `/scan` prints the full seven-row roster, which is the brief's "should not require SQL" target. `/scan` §6.6 deliberately KEEPS its own perception query: the digest is whole-brain and host-scoped and carries no inbox signal, so folding it in would have dropped the project scoping and the inbox-staleness clause. **Stated residual (2 of 2):** `/boot` §4.11 also keeps raw `sqlite3` — three blocks against `component='perception'` — for the same reason §6.6 does: it is project-scoped and inbox-aware, where the digest is whole-brain and host-scoped. So this is the end of the hand-listed cognition *health* read, not the end of all SQL in these skills. **Stated residual (1 of 2):** the per-run `brain_maintenance_runs` counters are no longer rendered by `/scan` — they exist only for the janitor family, so no derived surface can carry them without special-casing one instance, and they are reachable via `igris_brain_maintenance_history`.
  - **Every read is on a `{readonly:true}` + `query_only=ON` handle, and the verb asserts it left the file byte-identical** (sha256, mtime and size) **with a positive control in the same run** — at least one instance with a non-null `last_run_at`, a non-zero output count, a schedule block and a non-null retention floor — because "no writes" is trivially true of a run that read nothing. The FR-241 in-process `bootEngine` door was rejected for this surface specifically: it boots a write-capable engine and runs migrations, so asking a health question through it would trip the retention purge and **destroy the evidence the question is about**.
  - **`cognition_instances` is deliberately NOT in `SYNC_TABLES`** (which stays at 20), pinned by a negative assertion. It describes what THIS build registered and is regenerated at every boot; replicating it would assert one machine's roster onto another — the same class of mistake that put two rows named `subconscious_engine` into `schedules`, where the bootstrap de-duplicates by NAME while the table replicates by a per-machine random id. The digest surfaces that duplicate pair as a warning, with a single-row negative control.
  - **Out of scope, deliberately, and split rather than absorbed:** the wedge REPAIR. TD-327 is an observability brief; the wedge is a correctness defect in the `sync` ↔ `schedules` contract with a cross-machine blast radius, its own consumer sweep and mutually exclusive candidate fixes. What ships here is the DETECTION — `wedged`, `blocked_upstream`, the open-run age, the past-`next_run_at` flag and the duplicate-schedule warning: the surface that would have caught this in week one instead of week four.

- **`status` had no normalizer, and it is the one field the system calls authoritative (TD-333)** — `brief_status.status` is the canonical build-state source: a release gate, a phase guard, a brief gate, the TD-257 reconciliation invariant and four separate in-brain definitions of "terminal" all read it. It was the only one of the four brief metadata fields with **neither a normalizer nor an observer**, and the live corpus had reached **fifteen distinct values for six documented states** — three spellings of *finished* (`Done` 1212 / `Completed` 24 / `Complete` 1), two of *in flight* (`In Progress` 26 / `InProgress` 4), one with a commit sha welded onto it, and two that are whole sentences (measured read-only, all projects, 2026-08-04). It now has `normalizeStatus` / `CANONICAL_STATUSES` / `STATUS_ALIASES`, a fold at all three MCP write boundaries, a fold at both sync-ingress doors, an accumulation validator, and schema **v25** folding the 29 historical rows.
  - **THE RECONCILIATION REPORT GETS WORSE, BY A PRE-DECLARED AMOUNT, AND THAT IS THE FIX WORKING.** `scripts/validate_brief_state_reconciliation.sh` matched three bare literals and let everything else fall to a default arm commented *"other in-flight states"* — **which was false for 26 terminal rows.** `Completed`, `Complete` and `Done(Resolvedbydec8d1f)` are not in flight; they had been **exempt from the `Done` ⇔ `COMPLETE` ⇔ commit invariant for their entire lifetime** purely because of how they were spelled. Measured BEFORE the fold and recorded here so nobody reads the jump as a regression: **C1 rises by 24** (23 in `lifeOS`, 1 in `fifty-agent-sdk` — those are the rows that are terminal-by-meaning with a phase that is not `COMPLETE`), **C2 rises** by however many of those lack a closing commit in their own repo (git-dependent, and neither repo is on this machine, so it is measured per repo rather than predicted), and **C3 does not move at all** — no fold source or target touches `Ready` or `Draft`, which makes C3 the cheapest tripwire the change has. `igris-ai`'s own report is byte-identical before and after (49 C2 / 20 C3), because none of the folded rows lived here. **CONFIRMED after the fold** against the live brain and the migration's own verified snapshot: the widened arm reads **77 both before and after** — identical — while the pre-TD-333 narrow arm read **53**, so the +24 is entirely the auditor's reach and not one row of movement. C3 held at **254 → 254**. A prediction that is never checked is not a measurement.
  - **TD-311 says brief-state contradictions must never be resolved by editing brief data — and `status` IS brief state, so the fold had to earn it rather than inherit TD-328's carve-out.** A brief's STATE is what the operator recorded; a predicate's VERDICT is what a consumer computes. The operator who typed `Completed` recorded *"this work is finished"*, and `Done` is the documented member that means *"this work is finished"*. **No brief ends up in a state the operator did not record** — asserted, not argued: a migration test proves the set of rows whose status CHANGED is exactly the fold-source set, that every new value is what `normalizeStatus` returns for the old one, that the row count and the `(project, brief_id)` set are invariant, and that `updated_at` is byte-identical. The corroboration is in the codebase rather than in taste: `tools/projects.ts` already counted `IN ('Done','Completed','Closed')` as ONE terminal bucket. **The fold resolves ZERO contradictions; it removes a spelling-based EXEMPTION that was hiding them**, and hands the surfaced rows to a human. That is the opposite of the forbidden move.
  - **The invariant a reviewer can check in one pass: every fold target's documented meaning is IDENTICAL to its source's, not merely ADJACENT.** Adjacency is a state edit, and the tempting ones are pinned ABSENT by test — `Cancelled` → `Archived` moves *"we decided not to do this"* to *"we finished it and shelved it"*, `Superseded` → `Done` claims work happened that another brief carries, `Deferred` → `Blocked` confuses postponed with externally prevented, `Draft` → `Ready` advances the state machine. Those three (`Cancelled` 23, `Superseded` 18, `Deferred` 7) are **MISSING STATES, not spellings**: each names an outcome the documented six cannot express. Promoting them would change the one written lifecycle and sweep `board.ts`, a bash array and the reconciler's terminal-set reasoning, so they stay non-canonical and **REPORTED — a standing, deliberate WARN** until a follow-up brief decides.
  - **Two values carry operator PAYLOADS and are deliberately NOT folded, because a mechanical fold would destroy data rather than rename it.** `Done(Resolvedbydec8d1f)` welds a commit sha with no other copy; its correct home is the brief's own content as a `## Resolution` line, since the sha is closing-commit evidence and that is exactly what contradiction class C2 checks. The two `Split (see FR-...)` rows are a parent's split lineage crammed into the state field, and `Done` / `Archived` / `Superseded` are **all** defensible readings the operator chose none of — picking one would be the planner deciding a brief's state. The lineage belongs in the edge graph as `derived_from` edges, which is additive. Both are hand-migrations left for the operator, and both are named on every validator run until then.
  - **The empty string does NOT fold to NULL, and the asymmetry is a schema fact.** `brief_status.status` is `TEXT NOT NULL` — the only one of the four vocabulary columns that is — so it has no *unset* member the way `priority` does. Folding `''` to NULL would convert a meaningless-but-tolerated write into a **NOT NULL violation at the write boundary and a silently dropped row at replication ingress**, which is the hard-reject posture this module exists to avoid. It passes through and is reported instead.
  - **The observer's report SPLITS two classes, because a permanent expected WARN trains you to ignore a real one.** `scripts/validate_brief_status_vocabulary.sh` separates **DOCUMENTED GAP** (the three missing states, carrying their own resolution path) from **STRAY** (a new spelling, an empty status, or a note written into the state field — wants a human now). It is **cross-project by default**, and that is load-bearing rather than a convenience: the reconciliation validator is repo-scoped and structurally cannot see a project whose repo is not on this machine, which is where **25 of the 29 folded rows lived**.
  - **The reconciler's terminal arm now folds NOTATION and keeps the vocabulary synonyms after they go dead.** `done|archived|completed|complete` — case, space, hyphen and underscore folded, the same mechanism TD-340 applied in portable SQL at the five gate sites. After v25 the two synonyms match zero local rows; they stay as **defense in depth**, because `igris import` (FR-230) is a deliberate non-consumer of the ingress fold and the write boundary never hard-rejects. Deleting them re-opens the exemption. The C3 arm was **not** widened — adding a third state changes what C3 MEANS. Both halves are armed by negative controls: a copy of the validator with the synonyms removed does not fire on `Completed`, and a copy with the notation fold removed does not fire on `DONE`.
  - **The generator guard TD-338 built for this brief fired on the first run, exactly as designed.** Adding `status` to `SYNC_NORMALIZED_FIELDS` before writing its mirror body threw at generation time naming `normalizeStatus` / `isCanonicalStatus` and where to put them — a clear generator error instead of an emitted module that does not compile. **But "one map entry plus one body" undercounted the mirror builder by five edits**, and that claim was shipped in three places. The union, the dispatch table and the emission order genuinely ARE derived; the DATA layer is hand-listed, so a new normalizer also costs its `renderStringArray` and `renderRecord` calls, its derived lookup const, one push in each of the two fixture builders, and its seeds in the corpora. The measured figure is now recorded in all three places instead of the estimate.
  - **A hand-written dispatch chain would have replayed 99 status fixtures through the PHASE normalizer.** Both the CLI-side fixture replay and the brain-side provenance check resolved a fixture's normalizer id with a chain whose final `else` was `phase` — silently correct for three ids and silently wrong for a fourth. Both are now maps with an explicit completeness assertion against the ids the field map actually uses.
  - **Schema v25 takes a VERIFIED backup and ABORTS without one, because unlike v24 it is destructive.** The old spelling is unrecoverable from the row once folded, so it follows v22: `VACUUM INTO` outside the transaction, then PROVE it — `PRAGMA integrity_check` must return `ok` AND the snapshot's `brief_status` row count must equal the source's. Four arms cover it: a corrupt snapshot, a valid snapshot of the wrong database, an unwritable directory, and the in-memory case where there is nothing to snapshot. In every failure the DB is left at v24 with **zero rows folded** and the next boot retries.
  - **`board.ts` changed by exactly one docstring, and that is the point.** The dashboard board renders every status value as its own column with its own count and folds nothing; its header said *"TD-333 owns the status vocabulary"*. TD-333 fixed the STORE and left the UI's fold-nothing design and its three-separate-columns test pin alone — that design is what makes the NEXT drift visible, and "the data is clean now" is not a reason to remove it. Its own `MAINTAINING row 94` citation turned out to be stale by one (the row had been pushed down by an insertion above it), which is the exact hazard that made this brief's new contract row an **append** rather than an insert; three such citations were re-pointed.

- **Sync stopped re-polluting the vocabularies the migrations clean, and the story of WHY turned out to be the opposite of the one filed (TD-338)** — `mergeRows`, the only row writer for inbound replication, copied every non-`mergeFields` column with `row[col] ?? null`. So a remote brain running older code could write `P2` into the same column `igris_brief_create` folds to `P2-Medium`, and nothing could see it: an inbound row is an LWW **column copy**, not a tool call, so there is no handler to run, no response to annotate, and no validation to trip. Every invariant enforced only in `tools/*.ts` was unenforced for replicated rows. Both `mergeRows` copies now fold `brief_status`'s `brief_type` / `priority` / `phase` through the write-boundary normalizers on arrival — **fold-known, passthrough-unknown, report-both**.
  - **The brief's premise was REFUTED by read-only forensics, and the fix shipped anyway — as a prevention, not a cure.** The brief reasoned that because 8 non-canonical `priority` rows carry `updated_at` values AFTER schema v18 folded the corpus, and because `normalizePriority` folds a two-character `P2` by construction, they must have arrived through sync. Three artifacts say otherwise. `sync_state`'s pull cursor for the old remote last advanced **more than twelve hours BEFORE** the earliest dirty row's own `updated_at`, and that cursor only advances when a pull DELIVERS rows for the table. `sync_queue` id 4788 records a **PUSH** of `moca-ai-agent/BR-045` carrying `priority: "P1"` queued ten minutes after that row's `updated_at` — the local row was already dirty and we EXPORTED it. And the VPS today holds `P1-High` / `P2-Medium` for five of them, because it booted a build carrying v18 and folded its own copies: **the remote was cleaner than us.** The rows were born locally through a writer that did not normalise. The ingress gap is nonetheless a code fact in both copies, independent of these rows, and cursor resets demonstrably happen — the 2026-06-24 `http` → `https` remote-URL cutover created a fresh `sync_state` row and ran a full re-pull from the epoch.
  - **The fold deliberately does NOT bump `updated_at`, and that is what makes it non-oscillating.** No merge path in either package writes a timestamp it did not receive, so a folded row produces no delta with a newer timestamp: the remote's `WHERE updated_at > since` stops selecting it, our next push carries EQUAL timestamps so the remote's own `remoteTs > localTs` is false and it skips, and the fixed point is reached on the FIRST arrival of each row version. That argument is now a **test** (drive the row in, assert the stored timestamp is byte-identical to the inbound one, re-merge and assert `skipped`, then push the folded row into a second real DB and assert the remote keeps its spelling) rather than a paragraph. Folding AND bumping WOULD heal an un-migrated remote; it is **rejected** because it manufactures a write no operator made, and recorded where the fold happens as a lever rather than an oversight.
  - **The steady state is a silent content divergence at equal timestamps, and it is already 339 rows deep.** After a fold our copy holds the canonical spelling, the remote keeps its own, both at the same `updated_at`, and neither side can overwrite the other. That is not new: the v22 `brief_type` fold produced exactly this, and a read-only census puts it at **339 rows** (`Feature Request` → `Feature` 88, `FR` → `Feature` 44, `Debt` → `Technical Debt` 42, …) against a VPS carrying **51** distinct `brief_type` spellings to our 22. So the "apply the migration on the VPS too" instruction is **DEMOTED from correctness to hygiene** rather than retired — ingress now prevents re-pollution, but nothing writes back either, and no code path lets brain A migrate brain B.
  - **Both doors, because the one that runs on a workstation is the CLI's.** `brain-mcp-server/src/tools/sync.ts` is reached from `handleBrainPull` AND from `processSyncPush` (the body of `POST /sync/push`, so a machine that pushes learns in the response body that its row was folded). `cli/src/lib/brain-db.ts` is reached from `mergePulledTables` — the awaken and `igris boot-sync` VPS→local pull. A brain-only fix would have closed the door nobody walks through.
  - **The cross-package vocabulary is GENERATED, not hand-copied a fourth time.** `cli/src/lib/brief-normalize.generated.ts` is written by a pure builder plus a `--check` generator, modeled on the TD-253 egress-manifest pair, and byte-locked by a parity test. Byte-parity alone would have been a half-guard — the normalizer function bodies are authored in the builder's template, so a change to the brain's `normalizePriority` LOGIC is invisible to it. The generator therefore runs the BRAIN's real normalizers over a corpus at generation time and bakes the input→output pairs in as `NORMALIZE_FIXTURES`, which a CLI-side test replays. Proven by mutation: dropping the case-fold from the brain's alias lookup and regenerating turns the CLI replay red, with **zero cross-package imports**. Review caught that the corpus covered only 3 of the 4 authored function families — a fold-plus-bump mutation to `normalizeSyncRow`, the function both `mergeRows` copies actually CALL, passed `--check` and all 16 CLI tests while three shipped claims said otherwise. There are now three tables (`NORMALIZE_FIXTURES`, `PREDICATE_FIXTURES`, `SYNC_ROW_FIXTURES`), covering every authored function; the row corpus carries a row whose `updated_at` is a foldable-looking string, so that exact mutation is its arm check and now fails at BOTH gates.
  - **`P4-Trivial` is REPORTED — not adopted, not folded — and priority finally has an observer.** Folding it to `P3-Low` would be inventing (no fold table says `Trivial` is `Low`, the same reasoning TD-328 used to refuse `Spike`), and adopting it as a fifth canonical value would trigger the FR-247 dashboard-picker mirror sweep for one row of unknown provenance. `priority` had **no** observer at all — the TD-328 echo covers `brief_type` only — which is how that row sat unnoticed since 2026-07-30, so `scripts/validate_brief_priority_vocabulary.sh` joins the hook as a WARN, with a real element-count parity check against `CANONICAL_PRIORITIES` in both directions (the `brief_type` twin only spot-checks presence).
  - **Schema v24 folds the seven bare `P1`/`P2` rows, and takes no backup ON PURPOSE.** v22 snapshots because it is destructive and v23 because it is a multi-megabyte structural write; v24 re-runs the exact WHERE-guarded statements v18 already ran, over seven rows, where every fold is meaning-preserving by the declaration of `PRIORITY_ALIASES`. There is nothing unrecoverable to snapshot, and saying so beats leaving a reviewer to read the absence as an oversight. It touches no other column and does not bump `updated_at` — asserted by a full-row snapshot comparison, and armed by a mutation that adds the bump and turns it red.
  - **TD-333 is one map entry plus one normalizer — not "one line", and the difference was worth building rather than documenting.** The fold is driven by a single exported `SYNC_NORMALIZED_FIELDS` map, but a normalizer's function BODY cannot be derived from a map, so `status` also needs its `normalizeStatus`/`isCanonicalStatus` pair and its body in the mirror builder. Everything that CAN be derived now is: the mirror's `SyncNormalizerId` union and its dispatch table are generated from the values the map actually uses, so they widen on their own, and a mapped id with no authored body **throws at generation time** naming exactly what to add — instead of emitting a module that does not compile. What TD-333 still does not touch: either `mergeRows`, the generator, or the reporting shape. `status`'s absence today is stated as a decision rather than left as a gap — as is `igris import`'s, which stays a deliberate NON-consumer because folding at the import writer would desync a row from its own recorded `rowContentHash` ancestor.

- **The graph canvas is twice as tall, and the page scrolls again on purpose (FR-250)** — an operator note while reviewing the shipped dashboard. `--graph-column-scale: 2` multiplies the derived column, so the canvas goes from ~510px to ~1258px on a 1440x900 display. **This RETIRES a property FR-244 shipped, measured and gated**: that brief removed both the `clamp(420px, 62vh, 900px)` cap AND the page scrollbar (`scrollHeight 1164 -> == innerHeight`). The cap stays retired; the scrollbar comes back, because a canvas that grows on a screen that has not is arithmetic, not a defect. The operator was shown that cost against two alternatives — reclaiming the ~390px of chrome above the canvas for ~1.5x with no scroll, and a fullscreen toggle — and chose this. Still no literal heights: the column derives from `--nav-h`, `--shell-pad-y`, `--shell-pad-b` and `dvh`, and the multiplier is a named token so the gate's bound and the layout's height come from ONE number.
  - **`11c` was re-baselined, not widened.** It asserted "the page does not scroll"; it now asserts the document/viewport ratio sits within a window around `--graph-column-scale`, read out of the page so the check and the layout cannot disagree. A page that stopped scrolling at scale 2 fails too — that would mean the height silently stopped applying — so the check kept its teeth in both directions.
  - **A silent instrument failure was found and fixed, and it had been passing.** `wheelZoomTo` dispatched at the canvas host's GEOMETRIC centre. Once the host is taller than the viewport (1258px in a 900px window) that point is at or past the fold, the wheel never reached the canvas, and the zoom sweep read `k` UNCHANGED after four ticks — reporting the FIT picture at every level below. **`11a` would have read 100% separable, a PASS, for a canvas that was never zoomed.** The interaction point is now clamped to the host's visible intersection with the viewport, which was always the correct place to dispatch.
  - **`11a` and `11b` shipped RED, knowingly, and TD-337 owned them. *(TD-337 has since RESOLVED both by re-anchoring the instrument to `K_FLOOR`; see its entry in this same unreleased set. As recorded at the time:)***  Doubling the column moved `k_fit` 0.13275 -> 0.34271 — 2.6x, on a byte-identical bundle and an identical payload — because `k_fit` is a function of the canvas box. Both calibrations were derived at the old value and now measure a different regime: `11a` samples at `k_fit/2`, which was 0.066 (BELOW `K_FLOOR = 0.11`, nodes clamped at their floor size) and is now 0.171 (above it, nodes scaling normally). Neither threshold was touched. **The picture IMPROVED while the gate went red** — at FIT the taller canvas resolves 710 of 710 nodes against the old 358, largest blob 0.1% of the ink. What is red is the instrument's calibration, not the graph.
  - **Zero JS-chunk cost.** The change is CSS, so it landed in the stylesheet asset (38,679 B) and the app chunk is byte-identical at 559,384 B — the 616 B of slack FR-247 left is untouched.
- **The dashboard can set a brief's priority and attach it to a goal (FR-247)** — two new mutations on the briefs LIST, reached through the existing `POST /api/triage` door. **No new endpoint: the surface is still sixteen GET and one POST**, and that is a measurement rather than a claim — `dashboard.bats`'s exact-set string and `SMOKE_PROBE_PATHS` are byte-identical to their pre-FR-247 values. The frozen delegation map grows five rows → seven (`set_priority` → `igris_brief_update`, `attach_goal` → `igris_edge_create`), which stays the one place a dashboard mutation can be added.
  - **The row SHAPE widened once, because a brief is not addressable by an integer.** The five FR-241 rows key on `ids: number[]`; `igris_brief_update` declares `required: ['project','brief_id']`, and although `brief_status.id` exists and is on the wire, **no brain tool accepts it** — translating id → pair in the server layer would mean a SQL lookup, which that tier's zero-SQL scan forbids by construction. So the body gained `refs: [{project, brief_id}]` beside `ids`, a `target` on each map row says which one it takes, and the two are mutually exclusive with the wrong one refused by name.
  - **A priority-only write READS before it writes, and the reason is a fork in the shipped handler.** `igris_brief_update` is a genuine partial update — but for a brief that exists in `brief_files` with **no `brief_status` row** it takes a row-CREATING branch and writes `title = ''` and `status = 'Ready'`. A priority click would therefore blank a title and invent a status: two writes into the canonical build-state invariant (TD-311) from a request that named neither field. The write path now reads every ref through the FR-240 **read door** (`getBrief` on a `query_only = ON` handle, one connection per POST) and refuses such a ref with the reason stated per item. Measured: **1** such brief exists on the operator brain. The endpoint suite drives the defect RED against the real handler first, then GREEN through the endpoint.
  - **The guard's predicate is `status !== null`, not `record !== null`, and the difference is the whole guard.** `getBrief` LEFT-JOINs `brief_files → brief_status`, so for exactly the population this refuses it returns a **non-null** record whose status columns are all null — a `record !== null` test would have passed every ref it was written to refuse, while looking present and commented. It holds because `brief_status.status` is `NOT NULL`, and that constraint is read out of the live schema by a test so a migration relaxing it fails loudly instead of quietly un-arming the guard.
  - **The picker PRESCRIBES the vocabulary; it does not report it.** Four canonical values plus CLEAR (which sends the empty string and lands as SQL NULL), mirrored from `brief-normalize.ts`. This deliberately departs from FR-245's data-derived rule for the board columns and the filter chips — that rule is right for a surface that REPORTS what the brain holds, and wrong for one that decides what an operator may ASSIGN. Enumerating from data would offer `P4-Trivial` and a bare `P2` as assignable values, minting new instances of a drift that already exists. Measured read-only: 5 bare `P2`, 2 bare `P1`, 1 `P4-Trivial`, out of 1,818 rows. **They stay visible**: the row badge renders the value verbatim, the read filter's options are still data-derived so it remains filterable, and the picker shows a non-canonical CURRENT value as a disabled *not offerable* entry so a brief never silently looks unset. **TD-338 owns folding them** — they arrived through SYNC, an LWW column copy with no normaliser, so folding them here without closing that door would just re-run.
  - **Goal ATTACHMENT ships; goal CREATION is deferred to FR-249, and that is a decision rather than a gap.** `dispatchTriage` discards the tool's success payload, so create-then-attach would need one map row to fire two tools and thread the new goal's id between them — the first exception to *one row is one dispatch*, which is the property that makes the map a review artifact. A `create_goal` row firing `igris_goal_create` alone, with the operator attaching in a second click, preserves it.
  - **`attach_goal` mints a project-ambiguous edge, and says so where it happens.** `entity_edges.from_id` is the bare brief id with no project column, `BR-001` names a different brief in 25 projects, and `getGoal`'s serving-briefs join carries no project predicate. Pre-existing (BR-078) and not fixed here — but the map row DROPS the ref's `project` explicitly, at the point the ambiguity is created, rather than in a builder nobody reads. That join is also an INNER join on `brief_status`, which is the second, independent reason the precondition refuses a status-less brief for attachment too: the edge would be invisible.
  - **The write affordances are LIST-only, by parameter rather than by convention.** `briefRow` is ONE mapper shared by the list and the board (FR-245's own guarantee that a card and a list row cannot drift), so an unconditional checkbox would have put a write path onto the status board — `status`'s own view. The list supplies an affordance builder and the board passes none; the compiler refuses `.map(briefRow)`, a source scan slices the board region of the file, and a browser gate injects the leak into `.record-board` to prove the check can fire.
  - **A brief write can reach the network, and the tests are fenced for it.** `igris_brief_update` emits `brief.synced`; the `sync` component subscribes it unconditionally and, when `auto_push` is configured, pushes `brief_status` and `brief_files` to the remote brain. That is **parity** — an MCP update does the same — and it is documented rather than suppressed. It also means an unfenced fixture write could egress, so every mutating suite arms a fence that points `HOME` at its sandbox AND replaces `globalThis.fetch`, reads both back, and is PROVEN by an arm that configures `auto_push: true` against a fictional remote and requires the blocked request to be observed.
  - **The audit trail gets its first genuinely non-empty parity control.** FR-241's `event_log` differ compared `[]` with `[]` for four of five actions. `brief.synced` is in `EVENT_COMPONENT_MAP` and monitoring subscribes it, so a priority write through the dashboard and the same write through MCP now produce one identical, non-empty `event_log` row each — compared byte-for-byte in two separate processes, alongside a `brief_status` diff. `attach_goal` is the declared-EMPTY control: `edge.created` is in neither the map nor the listen list, so its `[]` is a traced finding, with `entity_edges` carrying the "something really happened" half.
- **Brief search that really is search, and four filters that admit they are filters (FR-246)** — the Briefs tab gains **hybrid BM25 + vector recall** (`GET /api/briefs/search`, RRF-fused at `k = 60`), and Goals / Context Docs / Suggestions / Candidates gain an honest substring `q`. **The endpoint count moves sixteen → seventeen, and that is the ONLY path added**: the other four surfaces took a `q` PARAMETER on paths that already existed, so the contract sweep moved once rather than five times.
  - **Briefs had no lexical arm at all, and the vector arm was thinner than it looked.** Before this, the only retrieval over briefs was `briefs_vec` — and `extractBriefProblem` embeds the **title plus the `## Problem` section only** (falling back to the first 500 characters), is called at CREATE and by the backfill tool and **nowhere else**, and the only trigger on it is a DELETE. So a brief's **body was not searchable at all**, and an edited brief carries a **stale vector**. The new `briefs_fts` index is therefore not merely the offline fallback for the vector arm — **it is the only arm that reaches `brief_files.content`**, and the only one that is current after an edit. (Whether to re-embed on update is a separate brief and is deliberately not fixed here.)
  - **Schema v23: `briefs_fts`, CONTENTLESS, and the size is measured rather than guessed.** Built both ways against a `VACUUM INTO` snapshot of the operator brain (1,814 `brief_status` rows; 1,597 `brief_files` rows totalling 6,211,271 bytes of content): a contentful fts5 cost **+11,452,416 B**, a `content=''` + `contentless_delete=1` one **+3,846,144 B**. The reader needs only `rowid` and `rank` — it hydrates every displayed column from `brief_status` — so the second copy of 6.2 MB of prose would have bought nothing. Six triggers keep it current on both source tables. The sharp edge, invisible in the DDL and verified rather than assumed: a contentless fts5 does **not** reject an INSERT for a rowid it already holds, so every trigger is DELETE-then-INSERT and a test drives all four real writer shapes and pins the resulting row count — because a stale FTS index is indistinguishable from a search that legitimately found nothing.
  - **v23 is additive and still takes a proven backup.** It creates new objects, touches no existing row and **never bumps `updated_at`** (an LWW sync column) because it issues no UPDATE at all. It nonetheless writes a `.pre-v23.bak` and **verifies** it (`PRAGMA integrity_check` = `ok` **and** a matching `brief_status` row count), aborting at v22 if that snapshot cannot be verified. A failed v23 is not fatal: the reader reports `bm25_reason: "brain table absent: briefs_fts (schema v23 not applied)"` rather than silently returning a thinner list.
  - **`igris_brief_similar` did NOT become hybrid.** It is `/register`'s duplicate check and it filters on *cosine similarity ≥ threshold*; a BM25 hit has no cosine similarity to threshold against, so making it hybrid would have quietly changed what counts as a duplicate. It keeps its own pure-vector reader and the two share one `briefs_vec` call site. Its prose is pinned byte-for-byte across the extraction by literal goldens transcribed from the pre-change source — not by a snapshot recorded after it, which would only have asserted that the new code equals itself.
  - **The four substring surfaces say `substring` IN THE PAYLOAD.** `search: {mode: "substring", fields: [...]}`, never a hard-coded sentence in the UI — a sentence is the claim that goes stale when someone swaps the implementation, and no gate can catch a stale sentence. A payload field can be asserted, and `G-BR-13b` does: no surface reporting `substring` may render a recall readout, driven RED on purpose by a mutation that injects one. Substring is proportionate where it is used and the numbers are the argument, measured read-only: **6 goals**, a suggestion queue that is drained rather than recalled over, and five context-doc files of prose (that one is `grep`, and it says `body` rather than a column name because there is no table). Wildcards are neutralised — `?q=%` matches a literal per-cent sign, not every row.
  - **The candidates tab filters BY DESIGN, not by shortcut.** *(Premise since RETIRED — see BR-085 under Fixed, in this same unreleased set. As written at the time:)* `hybridSearchLearnings` hard-gated `review_status='approved'` on both arms (FR-109) and again on hydration (TD-059), so it **structurally could not return a `pending_review` row** — routing triage through recall would have answered empty for every query. **BR-085 made that gate a parameter, so recall now can.** The DECISION survives on its other leg: a queue must be shown exhaustively, in a stable order, with an honest total and continuous pages, while ranked recall returns one fused page with no stable offset semantics. Relatedly, `/api/learnings/search` used to parse `review_status` and silently drop it while the UI bannered "SHOWING PENDING REVIEW ROWS"; FR-246 made it **say** it dropped it, and BR-085 stopped it dropping. Widening FR-109's gate is a cognition decision and is filed separately.
  - **Cross-layer search is designed, costed and filed as its own brief.** Its spine is RRF over per-layer ranks — not `igris_graph_brain`, which by construction carries labels only, truncated, with no body content. That makes per-layer retrieval a strict PREREQUISITE rather than a substitute, which is why this brief is the half that ships first.
- **A board view for briefs, and the list stays the default (FR-245)** — `#/layers/briefs` now has two arrangements of the same rows: the list, and a **board partitioned by `status`**. The toggle sits beside the heading and persists in `sessionStorage` for the session (a reload keeps it; a new tab opens on the list). **No endpoint was added — the count stays sixteen.** The column SET comes from `/api/summary`'s existing `briefs.by_status` (a complete `GROUP BY status` over the same scope) and each column's cards and count come from the existing `/api/briefs?status=…`, one request per column. Every displayed count is the `total` from that column's own response; the summary supplies the set and never a number.
  - **The board folds nothing, and the duplicate columns are the data being honest.** `brief_status.status` has no CHECK constraint, and this brain holds three spellings of finished (`Done` 1195, `Completed` 24, `Complete` 1), two of in-flight (`In Progress` 26, `InProgress` 4), one status with a commit hash welded into it and two that are whole sentences. Each gets **its own column with its own count**, because merging is arithmetic over values the system does not know are the same — it would hide a data defect behind a tidy column. **TD-333 owns the status vocabulary.** The only concession is ORDER: spellings that normalise equal sort adjacent, so `InProgress` sits beside `In Progress`. A test pins three separate `Done`-ish columns, so a future "helpful" merge fails rather than ships.
  - **Columns are DATA ∪ VOCABULARY, never a hand-list.** The union of the statuses present in scope with the documented lifecycle (`Draft`/`Ready`/`In Progress`/`Blocked`/`Done`/`Archived`), so a project with nothing in flight still gets an `In Progress` column, and `Superseded`/`Deferred`/`Cancelled` — real values absent from the documented set — still get columns.
  - **`Done` is 75% of the corpus, and the answer is a uniform cap.** Every column shows at most 12 cards with `12 OF 493` in its header and an `OPEN IN LIST →` control that switches to the list pre-filtered to that status. Collapsing `Done` would special-case one *value* of an open vocabulary — the same error as a hand-listed column set, one layer down.
  - **Read-only, measured rather than asserted.** There is no drag-to-change-status and there will not be: `status` is the canonical build-state source. Because "this page issues no writes" is trivially true of a page with no write code, the claim is guarded twice with a positive control on each side — a drag-vocabulary scan with a planted affordance it must find, and a browser gate that drags a card with real mouse events while an in-page counter reports zero non-GET requests **and** non-zero GETs in the same reading.
  - All five existing filters work in both views. The board's `status` filter narrows the COLUMN SET rather than being passed into each column's query; the other four pass through into every column. The board reads once per scope and filter set, stamps `AS OF` and offers `REFRESH` — it deliberately does not follow the shell's 5-second beat.
- **`brief_type` is a vocabulary, not free text (TD-328)** — the column had drifted to **50 distinct non-NULL values plus NULL for ~10 concepts**: `Technical Debt` / `Debt` / `TD` / `TechDebt` / `TechnicalDebt` / `tech_debt` / `Tech-Debt` / `Tech Debt` / `debt` all naming one thing, `Feature` / `Feature Request` / `FR` / `FeatureRequest` splitting one class across four dashboard buckets, and ~16 compounds (`Bug Fix / Compliance`, `Feature / UI Enhancement`) cramming a second fact into a single-value field. Two causes, and fixing either alone fixes nothing: the alias map in `brief-normalize.ts` had only **two** entries, and `normalizeBriefType` ran on **write only**, so no existing row was ever backfilled. TD-328 does both. After the fold: **50 → 19 distinct non-NULL values, 68 → 19 NULL rows, 328 of 1,805 rows changed, zero collateral columns touched.**
  - **The deeper defect, named.** `CANONICAL_BRIEF_TYPES` and the `/register` brief-ID prefix map were never the same set. `/register` mints `DU-` (dependency) and `AC-` (architecture) briefs, but neither `Dependency Update` nor `Architecture` was a canonical type — so those briefs had **no legal type to write**, and one got invented. The canonical set is now **defined as the image of the prefix map ∪ `{Documentation}`**, which gives a mechanical decision rule: *a value with a mint prefix is a type; a value without one is a spelling.* The `/register` §2 table now carries a canonical-type column so the two sets are visibly one, and `MAINTAINING.md` pins that they move together.
  - **`Refactor` is canonical without a mint prefix — a measured exception, deliberately recorded.** The plan recommended folding it into `Technical Debt` and set its own flip criterion: "<70% of `Refactor` rows carry a `TD-` prefix ⇒ promote instead". Measurement said **41%** (19 of 46; 25 were `BR-`, 2 `UI-`), and the `BR-` titles read as genuine refactor work minted under `BR-` only because no refactor prefix exists. The operator declined an `RF-` prefix, so the canonical set is knowingly no longer exactly the prefix-map image. That exception is written into the code, the validator and the enforcement doc so nobody "corrects" it back by applying the rule mechanically.
  - **The correction to insert-narrow / read-widen (#228).** The no-hard-reject half survives untouched — rejecting `Bug (pub.dev Score)` would have meant that brief was never created, and inbound sync rows have no rejection path at all. What does **not** survive is the assumption that tolerance is self-correcting. The old code comment promised "writes get cleaner over time"; the data says they produced 50 spellings, because **tolerance without observation has no gradient**. Read-widen is a *tolerance* policy, not a *silence* policy — a widened read needs an observer or the widening is permanent. Two now exist: a **write-boundary echo** in the `igris_brief_create`/`_sync`/`_update` responses (catches minting, in whichever harness is running) and `scripts/validate_brief_type_vocabulary.sh` wired into pre-commit as **WARN-only** (catches accumulation via remote sync or an older client). Neither rejects; both report. **This costs packed bytes, and an earlier draft of this entry wrongly claimed it did not.** The `cli` npm package BUNDLES the compiled brain server at `dist/brain-mcp-server/dist/**`, so the write-boundary echo (`briefs.ts`) and the fold tables (`brief-normalize.ts`) ship; only the repo-side validator under `scripts/` and the bats trio are genuinely free. The measured own share is recorded in the pack ledger in `cli/src/__tests__/tarball.test.ts` — consult that, never this entry, because the ledger is the surface kept current. The largest single line item is a new packed entry, `dist/brain-mcp-server/scripts/normalize_brief_types.ts`; note that `dist/brain-mcp-server/scripts/` already ships eight comparable maintenance scripts (`td286_renormalize_backfill.ts`, `backfill_brief_edges.ts`, …), so it follows that precedent rather than opening a new class — **do not delete it on sight** as stray weight.
  - **Compounds fold only when the fold is provably lossless.** Each compound folds to its head type **only where the qualifier token already survives in that row's own title or content** (13 of 16 rows qualified). The 3 that did not — plus `Bug/Feature`, which has no head type — are left alone and reported, visible rather than quietly damaged. A `brief_subtype` column was rejected as disproportionate (a 6-file cross-subsystem sweep for 16 rows) but the deferral is a **tripwire, not an omission**: the validator files it as a finding if compounds ever exceed 25 rows or 5% of the corpus.
  - **The 68 NULL rows are all accounted for.** 49 are filled by decoding the mint prefix — a *lossless decode* of a field `/register` assigned from the very type question being asked, filling an absence rather than overwriting a stated value. The other 19 are **explained, not assigned**: 17 are `BR-`, and `/register` maps **both** `bug` and `feature` to that prefix, so inference would silently mistype an unknown number of features; 2 are `INT-`, not a mint prefix at all. That `bug, feature → BR` collision is the same defect class one level up and is flagged for its own brief.
  - **Migration v22, with a backup that is proven rather than assumed.** The fold ships as a WHERE-guarded, bound-param, idempotent data migration touching `brief_status.brief_type` and nothing else — verified against the backup: 0 rows with a changed `updated_at`, title, status, phase, priority, claimed_by or effort, and 0 changed `brief_files` rows. `updated_at` is deliberately **not** bumped because `brief_type` is an LWW sync column and a bumped timestamp would make folded local rows fight an un-migrated remote brain. Unlike v19, whose operation was non-destructive, **v22 aborts at v21 if its `VACUUM INTO` snapshot fails or cannot be verified** (`PRAGMA integrity_check` = `ok` **and** a matching `brief_status` row count) — a fold is unrecoverable from the row itself, so a backup nobody verified is not a backup. A dry-run-**default** backfill script (`normalize_brief_types.ts`) reports every proposed `brief_id · old → new · reason` before any write.
  - **`coding_guidelines.md` §17.2 now records why the widened IN-list stays.** Post-fold, `'FR'` and `'Feature Request'` match zero local rows — and they are **retained deliberately** as defense-in-depth, because an un-normalized row can arrive from a remote brain at any time and the write boundary never rejects one. Deleting them would re-open the exact TD-289 hole for the first row that syncs in. The §17.2 ↔ `/release` Step 0 ↔ bats trio was verified byte-aligned and **unchanged**.

- **`igris dashboard` — the local server verb + application shell (FR-238)** — the first persistent visual surface. `igris dashboard` starts a loopback-only (`127.0.0.1`) HTTP server and opens a browser at it. It was read-only as shipped by FR-238; FR-241 adds exactly one write endpoint (see the security-posture bullet below). Nothing is regenerated: reload and you see the state on disk right now. The shell ports the fifty.dev design language — four runtime palettes (`blood`/`cyber`/`acid`/`mono`), the 3-tier type stack (Anton / Space Grotesk / JetBrains Mono, **vendored as woff2 — no CDN, no network fetch at runtime**), sharp corners, hairline borders, grain overlay, ring+dot cursor, and a `prefers-reduced-motion` block that zeroes every animation (GSAP timelines are gated, not merely slowed). Four read-only endpoints — `/api/health`, `/api/projects`, `/api/summary`, `/api/graph/stats` — all of which return HTTP 200 with a `degraded` field for a missing, empty, unmigrated or corrupt brain, never a 500. FR-239 (graph), FR-240 (layer views) and FR-241 (cognition triage) mount inside this shell.
  - **First external consumer of the FR-237 pure brain-graph builder.** `cli/src/lib/brain-bridge.ts` dynamic-`import()`s the vendored compiled `buildBrainGraph` and calls it with its own read-only handle, honouring MAINTAINING row 105 without breaking the `cli/` ↔ `brain-mcp-server/` zero-cross-import rule. `/api/graph/stats` strips `nodes` and `edges` at the route layer, so the shell physically cannot render a graph that FR-239 owns.
  - **The server layer holds zero SQL.** Reads go through the FR-237 pure builder or the existing MAINTAINING-pinned CLI accessors (`listProjects`, `briefStatusSummary`, `listInstances`) — asserted mechanically in the test suite.
  - **New lifecycle convention.** The CLI's first long-lived verb: foreground, single-instance via `~/.igris/dashboard.lock` over `process-liveness.ts` (pid + start-time, so a recycled pid cannot masquerade as live), signal-released. A second invocation re-opens the running URL and exits 0 rather than binding a second port.
  - **Security posture.** Loopback bind only, `Host`-header allowlist (defeats DNS rebinding), no CORS headers, `nosniff` + `X-Frame-Options: DENY` + CSP `frame-ancestors 'none'` + `Referrer-Policy: no-referrer` on every response, path-traversal guard, and — as of FR-238 — zero write endpoints. FR-241 adds one (`POST /api/triage`) behind method, `Origin`, `Content-Type` and body-size fences.
  - **Zero new runtime dependencies.** Vite/React/Tailwind/GSAP are `devDependencies`; the server is `node:http`. Measured tarball cost: **+156.8 KB packed**. (The +250 KB soft budget this originally cited was retired — see `tarball.test.ts`, which keeps ONE asserted number because a figure nothing executes cannot be caught when it goes stale.)
  - **BR-082 — the scope chip clears to a system-wide view.** `pages/Overview.tsx` was the one page FR-241 did not migrate onto the shared `useProjectScope`: it kept its own copy of the `default_project` ladder and its chip strip had no clear affordance at all, so a page called OVERVIEW could only ever show one project. It now consumes the shared hook and control, and `/api/summary`'s `project` became OPTIONAL — an omitted one drops the predicate on both reads rather than returning `degraded`. The unscoped label is **`everything`**, not "all projects", and the distinction is real rather than pedantic: `instances.project_slug` is nullable, so an active session belonging to no project is in the unscoped count and in no project's count. `briefs.*` does reconcile, because `brief_status.project` is `NOT NULL` with a live FK.
  - **TD-326 — the project-less queue is reachable.** 377 of the 1,210 pending suggestions carry `project_slug = NULL` — synapse's `edge_inference` output, which belongs to the brain rather than to any project — so the project-scoped Triage default could not reach them and nothing said they existed. `/api/suggestions` gained `project_scope=brain-level` (a separate param with a closed vocabulary, deliberately NOT a magic `project` slug, which every other endpoint would have bound verbatim against zero rows) and a `facets.brain_level` count. The scope strip gained a `(brain-level)` chip. The three states are three different sets: `project=<slug>`, `project_slug IS NULL`, and neither — and `brain-level` is the COMPLEMENT of every project, so a bulk action there cannot reach a row any project owns.
  - **FR-244 — the whole-brain canvas is legible when zoomed out.** Node size was drawn at a constant SCREEN size, so zooming out shrank the world between nodes while the nodes stayed 8 px: they had to converge. Measured before it was fixed, in a real browser at Tier C (710 nodes) — the field held **97.5%** of its connected components at two-thirds of fit and **15.9%** one step further out, collapsing to a single blob below that. A percolation transition, not a fade. The fix is a **clamped divisor** (`shapes.ts#nodeWorldSize`): above `K_FLOOR` nothing changes and the 8 px `--s-1` floor is honoured exactly as before; below it the node is frozen in WORLD units, so the field and the nodes in it scale down together as one photograph and every gap survives. Same measurement after: **98.3%** where it had been 15.9% — **annotated by TD-337**: that reading was taken at `k_fit = 0.13275`, so its sample point `k_fit/2 = 0.066` sat BELOW `K_FLOOR = 0.11`, i.e. inside the protected regime the fix governs. The figure was not wrong, it was under-specified: it measured the fix working, in the regime the fix acts in, at a `k_fit` nobody knew was transient. The equivalent reading anchored to `K_FLOOR` rather than to `k_fit` is 98.6-99.7% across two column scales. `K_FLOOR = 0.11` is derived from the sweep, not picked, and the docstring carries the portable form of the derivation (the ratio `0.66 · k_fit`) because the absolute figure is a function of the canvas box and the payload.
    - **One law, five call sites.** The paint, the pointer-area buffer, the selection ring, the pointer-capture size and the label obstacle boxes all route through one function. A sixth open-coded `sizePx / globalScale` is refused by a source scan with a self-negative-control — a call site keeping its own division would make hit-testing disagree with the rendered picture at low zoom, which presents exactly like FR-239's dead canvas. **Two floors are traded, and both are written down:** the 8 px node floor and the 44 px coarse-pointer capture area, which scales with it below `K_FLOOR` so a capture radius cannot outgrow the shrinking nodes around it and select the wrong one.
    - **The canvas takes the vertical column.** (FR-250 later DOUBLED that column and, with it, gave the page scroll back by operator decision — the retired CLAMP below stays retired.) `.graph-surface`'s `clamp(420px, 62vh, 900px)` is retired — no viewport however tall could show more than 900 px of canvas — and the query twin moved from a full-width block below the layout into the side column beneath the inspector, which is what freed the height. Exemption 04 asks for adjacency, not for a particular edge, and the twin renders in both branches so the no-nodes scope still carries one. At 1440x900 the page no longer scrolls (it did: 1164 px against 900); at 1600 px tall the canvas is 1210 px.
    - **The DENSITY banner is an overlay, and that is a bug fix twice over.** It is the one banner whose visibility is computed from the canvas's own ResizeObserver box, so with a full-column canvas a page-row banner could mount → shrink the canvas → refire the observer → unmount → grow. Out of flow, that loop cannot start. It also carries `pointer-events: none`: an opaque out-of-flow strip over the canvas ate every hover, click and wheel that landed on it — caught in review, and now asserted by a gate check with a mutation that restores the defect on purpose.
    - **`tracePath` is untouched, deliberately.** The brief's first AC asked for circular nodes; it was withdrawn at sign-off. At Tier C the chrome is `silhouette` — no border, no dash, no glyph — and colour encodes interaction state rather than role, so shape is the entire role signal in exactly the view the complaint came from. Legibility was the goal, circles were a proposed means, and the means was dropped rather than the goal.
    - **A new browser gate, and a metric repair validated by a mutation built first.** `G-BR-11` drives real wheel events over a sixth (Tier C) sandbox world and counts connected components of canvas ink; it was written and recorded RED against the unfixed tree before the fix existed. `G-BR-7`'s `7d` then went red, and the cause was **not** the size law — proven by reverting the layout and re-running — but `inkSpread`, which accumulated its moments in grid-cell INDEX units and was therefore silently coupled to the canvas aspect ratio. It now weights by cell pixel size. Because repairing a metric in the same breath as discovering it went red is indistinguishable from tuning it, `7d` was first given its own mutation, proven to bite against the OLD metric, and re-proven after. **`7d` remains red and its thresholds were not touched** — the residual and every figure are recorded in the gate's own notes and in `MAINTAINING.md` row 109.
  - Adds `cli/src/lib/open-url.ts`, a TypeScript port of the cross-platform browser ladder that until now existed only as bash inside `core/skills/visualize/SKILL.md`. The bash original is deliberately left in place — collapsing the two is TD-308's job.
  - Docs: `docs/dashboard.md` (verb, API, lifecycle, security posture) and `cli/dashboard/PORTING.md` (every ported file mapped to its fifty.dev origin, with each deliberate divergence recorded).

### Fixed

- **Two knowingly-red browser gates: one re-expressed and now green, one still red on its own pre-registered rule (TD-337, TD-332, TD-320)** — three briefs hunted as ONE batch because all three live in `cli/scripts/browser-gate.mjs`. Both red gates were pixel proxies shipped failing by explicit operator decision, so the standing warning applied throughout: **a green `7d` or `11a` without a deliberate, argued recalibration is the SURPRISING result, not the reassuring one.**
  - **TD-337 — `11a`/`11b` RE-EXPRESSED, now green, and the boundary is the whole finding.** `nodeWorldSize = px/max(k, K_FLOOR)`, so node *screen* size is `px·min(1, k/K_FLOOR)`. Above the floor node size is pinned while gaps shrink, so zooming out FUSES — that is the pre-FR-244 bug. Below it both scale together and the picture freezes. **At exactly `K_FLOOR` the two size laws are algebraically identical, so the original defect PASSES a reading taken there** — a gate anchored at `K_FLOOR` is a gate the bug walks straight through. The sample moved to `K_FLOOR·0.5` with the denominator AT `K_FLOOR`, both endpoints absolute. The old denominator (blobs at FIT) had moved 358→710 when FR-250 doubled the canvas and was a second, easily-missed coupling; it is gone.
  - **Proven against a real broken build, not a proxy.** Validation rebuilt the product WITHOUT the FR-244 fix: at `K_FLOOR·0.5` it reads **0.3%** against the 95% floor with one blob holding 100% of the ink, while `11b` at `K_FLOOR` stayed GREEN with a component count character-for-character identical to the healthy build. The boundary argument is measured, not reasoned.
  - **`FROZEN_PRESERVATION_FLOOR = 0.95` is derived, not chosen.** Healthy 98.6–99.7% (spread 1.1pp) against defects at 86.9/92.3/81.1%. The populations meet at 92.3/98.6, midpoint 95.45 — the floor sits at the round number *below* the midpoint, deliberately giving 3.3× the healthy spread to the healthy side, because the healthy spread is the one that flakes. 0.98 would be pre-failing at 0.6pp against a 1.1pp spread; 0.90 would pass the defect. `SEPARABLE_BLOB_RATIO = 0.6` was RETIRED rather than moved — it measured a different ratio against a different denominator.
  - **`11e` turns TD-337's structural claim into a standing check, and it costs nothing.** Setting `--graph-column-scale` on the page needs no source edit and no rebuild, so the gate now proves its own readings are invariant to the canvas box. Its mutation reproduces TD-337 on demand: **50.4% at scale 2 beside 98.6% at scale 1, from one run** — a 48.18pp disagreement against a 2pp tolerance. (The 50.4% is TD-337's figure exactly; the scale-1 reading is 98.6%, one component off FR-244's recorded 98.3%, so the two are near-historical rather than identical.)
  - **TD-332 — `7d` STAYS RED, and no threshold moved.** The decision rule was written before the measurement. The absolute arm would re-derive cleanly (15.8pp gap against a 2.1pp spread), but the separation arm's gap is 13.8pp against a **4.1pp** spread, putting any floor ~1.66 spreads from the healthy line — a marginal green, which the pre-registered rule forbids. So the brief was re-scoped to replacing `7d`'s SURFACE rather than tuning a number to make a red test green. **(The `dense` world was then evaluated as that surface and REJECTED — see the TD-332 null result above; the residual is TD-366.)** **What it did close independently: the gate now measures at the viewport it documents** (`setViewport(1440,900)`, cleared in a `finally` so it cannot leak into sibling gates), which alone moved worst-case separation 9.6pp → 13.8pp.
  - **The `KNOWN_RED` ledger turns the prose warning into machinery.** A machine-readable check→brief map; the verdict prints `FAIL — 1 known-red (TD-332)` naming the owner instead of an anonymous red line the next reader learns to scroll past; a **SURPRISE line, and on an unmutated run a non-zero exit, if a known-red check goes green** (armed: forcing it green exits 1; deliberately qualified under `--mutate`, where an injected defect can legitimately move a check and the run exits 0), which is the forcing function that makes the row and its disposition note get removed together; and an `UNINFORMATIVE VERDICT` line when a mutation's predicted victim is already red. TD-337's own rows were removed in the same pass that made them green.
  - **TD-320 — six residual gate gaps closed, the seventh absorbed.** The one that matters: `3-hermetic` asserted 1 of 6 worlds, and now asserts every one plus a harness fail-fast — which is load-bearing because `--gates=7,11`, the way every calibration here was iterated, never reaches that gate at all.
  - **THREE mutations did not bite on first design, and each failure is recorded in the mutation itself rather than quietly fixed** — a mutation that does not bite is a finding. Bundle cost: **0 bytes**, confirmed by Vite emitting the identical content-hash filename.

- **Searching the pending-review queue returned approved rows under a banner saying otherwise (BR-085)** — filtering Learnings to `pending_review` AND searching silently discarded the filter: the handler parsed `review_status` and forwarded only `{query, project, limit}`, `HybridSearchOptions` had no field to receive it, and `hybridSearchLearnings` hard-gated `approved` on both arms — while the UI rendered "SHOWING PENDING REVIEW ROWS" over the results. No error, no empty state: the rows looked plausible because they *were* learnings, just the wrong set. The reader most affected is the one deciding what to approve.
  - **Argued from measurement.** "Searching pending is meaningless" had no factual footing — the FTS trigger is unconditional and pending rows are embedded on insert (approved 725/721 embedded, pending 33/33), so both arms are genuinely indexed for them. The gate became a **parameter defaulting to `approved`**, bound at all three sites: BM25, vector, and the hydration SELECT.
  - **All three, because gating one arm is a RANKING bug, not a set bug.** RRF scores by each arm's position, so a one-armed gate silently reorders every surviving row. Proving that required a **set-preserving** mutation — un-gate both arms, then filter the fused result back to the same rows — because a single-arm revert trips the membership assertion first and never reaches the rank assertions.
  - **The payload echoes the scope ACTUALLY APPLIED.** The endpoint resolves the *vendored* brain reader first, so between a source change and a rebuild the new option honours nothing. Rather than let the banner claim a scope the rows lack, the response reports what was applied and names the disagreement — verified in both build states.
  - **The model-facing channel is byte-identical**, measured by running old and new readers side by side on the MCP wrapper's exact options object. The widening is operator-facing only, bounded to a closed two-value vocabulary that cannot reach `rejected` rows.
  - **The class was audited, not assumed.** All six `parseFilters` consumers were driven with a recording reader; `learningsSearch` was also dropping `category`/`scope`/`provenance` silently, now named by a runtime-derived loop. One residual is filed as **BR-086**: `briefsSearch` parses `offset` and drops it unnamed, so paging a brief search returns page 1 again.
- **The contract checker validated neither citation form completely, and its own header said so twice, differently (TD-334, merging TD-322)** — `MAINTAINING.md`'s Consumers column cites code two ways, and `check_contract_consumers.sh` filtered every citation through `grep -E '^[A-Za-z0-9_./~-]+:[0-9]+$'`. So **the DOMINANT form — a bare path — was skipped entirely**, while the rare `path:line` form had its path checked and its line never validated (`gateway.ts:99999` exited 0). The most common citation had no guard; the rarest had half of one. Exit 0 was read as "the map is healthy".
  - **The header contradicted itself, and that is why the gap read as smaller than it was.** `:21` said line-number drift is *"warned, not failed"* — implying a warning existed. None was ever emitted. `:162` correctly said line numbers are not validated at all. Both are now true statements of one behaviour, and `:21`'s promise is honoured for the first time.
  - **Two tiers, because a proxy should not veto a commit.** An out-of-range line number provably points at nothing → **hard-fail**. A blank line or bare closing delimiter is only a *proxy* for "points at a construct" → **WARN at exit 0**. Seven real citations would have warned on every map-staged commit, so they were fixed and re-pointed at the constructs their prose actually claims — **an always-on warning is a dead warning**, and a test now pins the zero-warning baseline so those seven cannot silently regress.
  - **The hard part was the false-POSITIVE surface, not the check.** The Consumers column is prose full of backticked non-files: `buildBrainGraph(db, opts)`, `$defs/surface_contract`, `p.priority || 'Unset'`, `react-dom/server`. A naive "contains a slash" rule fails the real map. Resolution is repo-root-first then path-suffix against `git ls-files`, which keeps the map's deliberate short forms legal without an allowlist. Globs resolve rather than skip — an empty expansion or a missing brace member is exactly the staleness worth catching.
  - **The guard immediately found real drift**: a citation to `scripts/postinstall.mjs` (actually `cli/scripts/postinstall.mjs`), a doc living in another repo now written `fifty_dev:docs/brand/dataviz.md`, and the seven blank-line/bare-brace line refs above.
  - **18 script mutants: 16 red, 1 verified-equivalent, 1 dead-coverage survivor.** All 55 assertions flipped one at a time, 55/55 detected. Eleven defect classes planted against a copy of the real map. **Zero bare `[[ ]]` remain** (HEAD had 11) — per TD-341, a bare `[[ ]]` mid-test cannot fail a bats run.
  - **Two residuals filed, not fixed** (TD-345, TD-346): the checker's WARN half silently drops ~10% of its findings to a `pipefail`+SIGPIPE interaction, and suffix resolution takes the first matching tail so an ambiguous short form could resolve to the wrong file. Both pre-date this brief; the second is strictly better than HEAD, where those citations were not checked at all.
- **The pack ledger's own tests straddled vitest's 5 s default and failed on whichever ran first (TD-336)** — `cli/src/__tests__/tarball.test.ts` was intermittently RED on `includes dist/dashboard/index.html`, reporting as an assertion about a missing file when the actual event was a subprocess that took 6 s. **The report is lazily memoised, so the FIRST pack-dependent test to run pays the entire `npm pack --dry-run` cost** and every later one reads a cached value in microseconds — which is why the failure landed on an arbitrary test and looked like a different bug each time.
  - **The timeout is a measurement, not a round number — and the two surfaces are named.** The `npm pack` CALL and the enclosing TEST are different durations, so quoting one of each as a single series (as an earlier draft of this entry did) is the exact error the pack ledger legislates against. The **call**: 1357–1579 ms idle, 2460–2950 ms under 8-way contention. The **test**: **4438–6654 ms across fifteen measured full-suite runs**, and up to 9157 ms under sustained load. The default is 5000 ms, so the test straddles it. **The fastest PASSING run was 4438 ms — still 89% of the old budget.** It was never "sometimes slow"; it was always near the line, and the default reporter tells you nothing about proximity, only about crossing. `PACK_TIMEOUT_MS` is 30 s: ~4.5× the worst full-suite test duration, ~3.3× the worst under load.
  - **The constant is used twice, and the two halves bound different things.** As each test's `testTimeout` AND as `options.timeout` on the `execFileSync`. A vitest test timeout is post-hoc *detection*: it cannot preempt a synchronous body, so against a genuinely hung npm the worker's event loop blocks and the timer never fires. Only `options.timeout` SIGTERMs the child. The first attributes the failure to a test; the second is what actually stops a hang.
  - **Not `beforeAll`, and the reason is legibility.** Warming the cache in a hook would pay the cost where it belongs, but a hook failure fails the whole describe with no assertion to read. Per-test timeouts keep the failure attached to the thing that failed. The lazy memoisation is preserved deliberately — a filtered run of any other test in the file still never spawns npm.
  - **Proven by arming it, and the arm shows the mechanism.** Setting the constant below even the idle pack time turns **exactly one** of the nine memoised tests red — the memoisation made visible: only the first test pays. Completeness needed a *different* instrument, since that arm can only ever exercise one test: disabling the memoisation so every pack call in the file really spawns (nine memoised + the two un-memoised TD-168 tests), then running with a hostile `--testTimeout=800`, showed each carries its own overriding timeout. **No assertion was weakened and no ceiling figure moved** — proven by stripping the change back to HEAD byte-for-byte, and independently by a frequency diff of every numeric literal in the file, in which every hunk is an increase and none a removal. Across fifteen full-suite runs: **0 reds fixed, 5/5 red when reverted to HEAD**.
  - The sibling suites named in the brief (`harness-registry`, `dashboard-triage-parity`) were checked and do **not** share the shape: they spawn many cheap subprocesses rather than one expensive memoised call, so the cost is spread rather than concentrated on whichever test runs first. Under the same 8-way load their worst SINGLE tests are 3828 ms and 915 ms — the figures that actually establish the point, since a distributed cost is only safe if no individual test approaches the budget. "Fix the class" is therefore not triggered.
- **Agent memory was gitignored at the repo root but tracked one directory down (TD-317)** — `.gitignore` declared agent working memory local-only, and 6 files under `brain-mcp-server/.claude/agent-memory/` were tracked anyway. A gitignore pattern containing a non-trailing `/` is anchored to the `.gitignore`'s own directory, so the bare `.claude/agent-memory/` matched the root store and **nothing else**; the 5 nested stores (`cli/`, `brain-mcp-server/`, `cli/dashboard/`, `cli/dashboard/src/graph/`, and any future package) escaped it. **Nothing chose to track those 6** — they landed in a path the pattern could not reach and got committed, which is why 6 of the 13 files in the *same* store were tracked and 7 were not. Widened to `**/.claude/agent-memory/` and `git rm --cached` on the 6 (kept on disk — that memory is live).
  - **The comment now states the RULE, not just the pattern**, because the anchoring semantics are the whole bug and are invisible from the pattern alone. It deliberately does **not** enumerate the nested stores: that list drifts as packages are added, and the `**/` is general precisely so it need not.
  - **The sibling rule in `cli/src/lib/sync/code.ts` (`RSYNC_EXCLUDES`) stays a bare `.claude/agent-memory/` on purpose, and the comment says so.** The two formats anchor in **opposite** directions — an unanchored rsync pattern matches against the END of a pathname and is therefore already recursive. "Harmonizing" the two files would be an active bug, not a no-op: rsync requires a literal `/` after `**`, so the prefixed form matches the nested stores but **misses the transfer-root one**, and root agent memory would start shipping to the VPS.
  - **The TD-140 bidirectional drift guard caught this and was taught, not silenced.** `gitignore-sync.test.ts` requires literal membership of every `.gitignore` pattern in `RSYNC_EXCLUDES`, so the new prefix turned it red. It now strips a leading `**/` before comparing, with the anchoring rationale recorded in its normalization-rules docblock — **not** added to `GITIGNORE_SKIP_PATTERNS`, which would have dropped `.claude/agent-memory/` out of the contract entirely. Proven non-vacuous by mutation: a `**/`-prefixed pattern whose *stem* is unmirrored still goes RED and names the stem.
  - **It repairs a stated premise in `.gitleaks.toml`.** That config path-allowlists `\.claude/agent-memory/.*` and justifies it with "because they are gitignored AND untracked, they cannot reach a commit … NOT a commit-gate blind spot." That justification was **false** for the 6 tracked files — a staged edit to them would have been seen by `gitleaks protect --staged` and then suppressed by the allowlist. TD-317 makes the premise true.
- **The `cli` vitest suite ran in no push/PR workflow** — `cd cli && npm test` was gated only by `npm-publish.yml`, which triggers on version tags, so a cli unit test could be red for weeks and only surface at release. Added a `Run CLI vitest suite` step to `test.yml`'s existing `cli-bats` job (which already does `npm ci` + build). Same gap class TD-303 closed for the bats suite. The new `cli/dashboard/` app had the identical problem for a different reason — `vite build` strips types without checking them and the app's tsconfig is isolated from the CLI's — so a `typecheck:dashboard` script and a matching CI step were added beside it.

---

## [7.2.1] - 2026-08-12

> RELEASE AUDIT BYPASSED (IGRIS_BYPASS_RELEASE_AUDIT=1): FR-236, FR-243, FR-251, TD-345

Hotfix off `v7.2.0`. This is an install-path release and ships nothing else —
the four briefs named in the bypass line above are unbuilt work on `develop`
and no part of them is in this artifact.

### Fixed

- **`npm install -g igris-ai` fails on Node 26 (BR-089)** — `better-sqlite3` is
  now `^12`, which declares the Node range we already advertise (20.x through
  26.x). `^11` declared no `engines` at all and had no prebuilt binary for Node
  26, so npm installed happily and then died in a node-gyp fallback. The bump
  requires `PRAGMA trusted_schema = ON` during migration: with it `OFF`, an
  `ALTER TABLE … RENAME` re-parses every trigger in the schema and the v19
  migration hit `unsafe use of virtual table "learnings_vec"`. The pragma is
  scoped to migration and restored to `OFF` after.
- **Published `igris` bin is not executable (TD-373)** — the build left
  `dist/index.js` at `-rw-r--r--`, so the packaged binary could not be invoked.
  The build now restores the exec bit. Backported by hand: TD-373's own commit
  also carries dashboard build steps that do not exist on the 7.2.x line.


## [7.2.0] - 2026-07-05

### Added

- **`/setup` — first-run onboarding + reconfiguration (FR-235)** — fresh installs get a guided first run: `igris init` ends with a human next-step, `/boot` shows a one-time Welcome, and the new `/setup` skill teaches the register→hunt→rest loop with a consented, repo-safe first `/ground`. Returning users get a re-runnable settings editor (shells the existing `igris configure` verb) covering identity, remote brain, and cognition toggles, plus three new `USER.md` preferences (addressing, notification style, auto-approve threshold). Adds a hidden `igris onboarding` verb and a `config.json` `onboarding.{completed,boot_welcomed}` first-run flag.

### Changed

- **`igris init` final report** now leads with the human next-step; technical details move behind `--verbose`.
- README/OG-card polish (6 commits since 7.1.0): brand banner, OG social card, and harness-rail copy fixes.

### Fixed

- **`igris init --upgrade` tripped the config.json preservation guard on the onboarding stamp (BR-077)** — the FR-235 onboarding-completed stamp reserialized `config.json` on upgrade, breaking the byte-for-byte preservation test. The stamp is an additive, sibling-preserving system write — all user-authored config values are provably unchanged. Corrected the misleading `init.ts` comment and refined the `init.bats` upgrade test to assert `USER.md` byte-for-byte and `config.json` user-data unchanged (number-normalized), with the additive onboarding key as the only permitted delta.

---

## [7.1.0] - 2026-07-04

### Added

- **`igris export <project>` — the cross-installation project-handoff PRODUCER (FR-229)** — a read-only verb that serializes a project's brain slice into a portable `.igris-pack.tar.gz` bundle: briefs + brief-graph + context docs + goals by default, `+learnings/errors/concept-graph` at `--tier full`. Supports `--out`, `--tier core|standard|full`, `--include`, `--since`. The producer half of the project-handoff line; see FR-230 below for the consumer. (FR-229)

- **`igris import <bundle>` — the cross-owner project-handoff CONSUMER (FR-230)** — the ingress twin of the FR-229 `igris export` producer. Imports a portable `.igris-pack.tar.gz` back into a local brain with a REVIEWED, ancestor-based merge that is safe across owners: it verifies the payload checksum and rejects executable-surface/unknown stores BEFORE any DB write, then classifies every row NEW/UNCHANGED/INCOMING/LOCAL_ONLY/CONFLICT via a 3-way compare (bundle hash vs local hash vs a recorded ancestor hash — NOT a naive `updated_at` LWW), and applies the chosen `--on-conflict ask|theirs|mine|newer` policy in ONE transaction. Reuses `mergeRows`' mechanics (natural-key upsert, tag-union / max-counter, per-row try/catch) but NEVER its silent last-writer-wins branch — the engine decides each row's action before writing. `--dry-run` previews with zero writes; `--as <slug>` imports under a different project slug. Re-importing the same bundle after a clean apply is idempotent. On a fresh machine the target `projects` row is auto-registered INSIDE the apply transaction (so the `brief_status` foreign key is satisfied atomically) — `--project-path <path>` (default cwd) sets its path, and an already-registered project keeps its real path/name. A partial apply (any row fails) prints a loud failure sample, exits with a distinct non-zero code (`3`), and is NOT marked applied, so a corrective re-import lands the previously-failed rows (the digest reports `applied: full|partial|none`). Provenance, the ancestor index, and the applied-bundle set live in a CLI-local ledger under `~/.igris/projects/{slug}/imports/` (no brain-schema change; create-never). `claimed_by`/`claimed_at` are structurally unwriteable (the `EXPORT_TABLES` column set is the write allowlist); context docs are classified + conflict-protected + backed up before overwrite. Imported learnings/briefs land with NULL embeddings (re-derived by the FR-220 backfill). A corrupt/tampered bundle or missing brain DB is a hard failure (exit 1, zero writes). (FR-230)

- **`/handoff` skill + project-slice portability contract (FR-231)** — wraps the FR-229/FR-230 verbs with an in-chat preview/confirm ceremony. Records project-slice portability in the OS contract: `knowledge-map` gains the bundle export/import sync mode and a project-slice definition (tiers + exclusions); `os-architecture` records the two-mode portability decision (VPS sync for same-owner/continuous access vs. bundle export/import for cross-owner/point-in-time handoff). Completes the project-handoff line. (FR-231)

- **README project-handoff section + brand assets (FR-232)** — documents the `/handoff` export/import workflow (project-slice tiers, reviewed cross-owner merge, auto-register) grounded in the shipped FR-229/FR-230/FR-231 verbs; adds a top brand banner and a 2400×1260 OG/social preview card, both generated via the fifty.dev `oss-readme` asset pipeline. (FR-232)

- **Multi-harness distribution redesign** — per-harness wiring (agents, skills, MCP servers, hooks) consolidated onto one descriptor model, with `igris harness` (compile/check) and `igris registry` (Layer-2 overlay writer) as the unified surfaces. Cursor onboarded as a 6th first-class harness alongside Claude, Codex, Gemini, OpenCode, and Antigravity; drift-guard parity extended to cover MCP and hook surfaces in addition to agents/skills. Builds on the FR-150 unification epic already noted under 7.0.0. (FR-161, FR-164, FR-165, FR-171, FR-172, FR-179, FR-202, FR-217, TD-283 and related harness/registry work)
  - **Correction (TD-367, 2026-08-10):** this entry called Cursor a "6th *first-class* harness". Cursor was and is the 6th declared harness — the onboarding shipped, and it is wired end-to-end (detect, MCP shape, skills agent-id, harness-specific file, un-projection, descriptor test) — but under the tier definition added by TD-367 (`docs/multi-cli.md` § Harness tiers) it is a **bridge** harness: `hooks.supported: false`, so Igris's gates are advisory there. Only the tier word was wrong. The sentence above is left byte-unmodified on purpose: a shipped changelog is a historical record, corrected by note rather than rewritten.

- **Cognition engine — incremental hardening + onboarding** — following FR-118's 7.0.0 launch (perception/subconscious/synapse/janitor/arbiter/curator/cartographer, all review-gated and off by default), this release adds the `igris configure` onboarding verb for persona/VPS/cognition opt-ins and fixes several cognition/perception instances misclassifying a valid empty (`[]`) LLM verdict as a parse error instead of a legitimate zero-result success.

- **Knowledge-graph cluster growth** — additional graph tooling (node CRUD, search, dashboard, graph render/visualization) and store-time knowledge-graph edge population feeding the FR-116 cartographer/Leiden-clustering pipeline already noted under 7.0.0.

### Changed

### Fixed

---

## [7.0.1] - 2026-07-03

### Fixed

- **Global install left the brain MCP unbootable (BR-075)** — `npm install -g igris-ai` sets `npm_config_global=true` in the postinstall's environment, which the bundled brain's nested `npm ci` inherited and aborted on (`ECIGLOBAL` — "`npm ci` does not work for global packages"), leaving `dist/brain-mcp-server/node_modules` empty so the `igris-brain` MCP crashed on spawn with `ERR_MODULE_NOT_FOUND`. The graceful-degrade postinstall masked it as a (buffered) warning, so `-g` installs looked successful with a dead brain. Fixed by sanitizing the child environment — stripping all inherited `npm_config_*` vars — so the nested install runs as a clean LOCAL install in the bundle dir. Verified end-to-end in a Docker clean-room (`npm install -g` → `igris init` → brain boots). (BR-075)

---

## [7.0.0] - 2026-07-03

> RELEASE AUDIT BYPASSED (IGRIS_BYPASS_RELEASE_AUDIT=1): FR-201

### Added

- **Orchestrator-identity surface (TD-233)** -- New `os_identity` projected harness surface closing GAP-3 from the TD-227 parity audit: Gemini and Codex now greet as Igris AI at the bare CLI. One canonical identity block (`core/templates/identity.tmpl`, Model A) is projected to each harness's empirically-confirmed native identity file (Gemini→`GEMINI.md`, Codex→`AGENTS.md`, project root) via a merge-into-Igris-managed-region posture that preserves user content, compiled and drift-gated by `igris harness compile/check` (§18.1 bash↔TS byte-parity twin `buildHarnessIdentityFile`). Onboarding skill, docs, and §13 enumerations updated to the five-surface model. (TD-233)
- **OpenCode first-class agents+skills (FR-171)** -- OpenCode is now a first-class harness supporting both agents and skills. Agent prompts are projected via symlinks (following the Claude/Codex model) to `~/.config/opencode/agent/<name>.md`. Skills are distributed via thin `@file` wrappers at `~/.config/opencode/command/<name>.md`, ensuring the canonical `SKILL.md` remains the single source of truth. (FR-171)
- **onboard-harness skill and runbook (FR-172)** -- Captured the harness-onboarding contract as a 9-step self-verifying checklist in `core/skills/onboard-harness/SKILL.md`. Updated `docs/multi-cli.md` with a comprehensive "four-surface runbook" and harness method matrix. (FR-172)
- **onboard-harness promoted to a standard core skill (FR-179)** -- The short-lived `skills-dev` framework-dev skill category is RETIRED; `/onboard-harness` is promoted to a standard consumer skill under `core/skills/`, shipped + projected to all harnesses. **Supersedes TD-224.** (FR-179)
- **Content-pipeline brand/format gate (TD-225)** -- Introduced a deterministic process-boundary gate for brand and format validation in the content pipeline, accessible via the `igris content` verb (render/validate). (TD-225)
- **Brain MCP server bundled into the `igris-ai` npm package** -- `npm install -g igris-ai` now ships a pre-built `brain-mcp-server` under `cli/dist/brain-mcp-server/`, and `igris init` / `igris install` auto-register the `igris-brain` entry in `~/.claude.json` (`{type: stdio, command: node, args: [<bundled-path>], env: {}}`). External users get a working brain MCP with zero clone-build-configure steps — this closes the v7.0 launch-blocker where a fresh `npm install -g` left Claude Code with no brain tools. The bundle stages only the compiled `dist/` (~2.6 MB), not `node_modules`: the MCP's runtime deps (`@modelcontextprotocol/sdk`, `express`, `sqlite-vec`, plus the existing `better-sqlite3`) are hoisted into `cli/package.json` `dependencies` so `npm install -g` rebuilds the native binaries (`better-sqlite3`, `sqlite-vec`) for the user's platform; `@huggingface/transformers` is an `optionalDependency` so a failed ONNX-runtime build degrades vector search to FTS5 keyword search rather than failing the install. Registration is atomic (tmp + rename) with a single rolling `~/.claude.json.igris.bak` backup, idempotent (a correct entry is a no-op — no mtime churn), and refuses to write when `~/.claude.json` is malformed (the file is left byte-unchanged). `igris doctor` adds a `mcp-unregistered` drift class that `--fix` resolves by re-registering. Contributors can run `igris init --upgrade --dev --from-source <clone>` to point Claude Code at their working clone's MCP instead of the bundled copy. (TD-168)
- **Brain cognition subsystem — inferred memory, review-gated (FR-118)** -- New background-reflection layer: a shared cognition host runs single-purpose LLM instances that observe the brain and *propose* candidates for review; nothing is auto-written to conscious memory. Seven instances ship: `perception` (session transcripts → learnings), `subconscious` (brain digest → suggestions), `synapse` (learning-to-learning edge inference — FR-211), `janitor` (near-duplicate consolidation) and its family `arbiter` (contradiction resolution), `curator` (stale-learning pruning), `cartographer` (Leiden-clustering meta-learnings) — landed across FR-116's five milestones (M1 dedup consolidation, M2 arbiter contradiction-resolution, M3 curator pruning + undo infrastructure, M4 Leiden clustering + cartographer meta-learnings, M5 edge-type emergence, proposal-only). Store-time knowledge-graph edge population (FR-210) feeds the graph the instances reason over. Ships disabled by default (`cognition.<instance>.enabled` in `~/.igris/config.json`); every auto-apply flag (`janitor.auto_merge`, `janitor.contradiction.auto_resolve`, `janitor.pruning.auto_prune`, `synapse.auto_approve`, `janitor.cluster.auto_fork`) defaults `false` so changes stay gated behind review. Documented in `docs/COGNITION.md`. TD-294/TD-295 fixed a shared bug across the janitor family and the perception extractor where a legitimate empty (`[]`) LLM verdict was misclassified as `parse_error` instead of a valid zero-result success. (FR-118, FR-210, FR-211, FR-116, TD-294, TD-295)

### Changed

- **Gemini core agents loadable (TD-229)** -- Fixed load errors for Gemini core agents by dropping the Claude-only `memory:` key, switching from the invalid `Edit` tool to `replace`, and filtering out `mcp__` double-underscore tokens to match Gemini's grammar. Verified zero load errors for architect and forger on Gemini. (TD-229)
- **Restore core agents to Gemini harness (TD-228)** -- Restored all 7 core agents to the Gemini harness manifest, resolving an omission where Gemini previously only carried content-related agents. (TD-228)
- **Content-gate relocation (TD-226)** -- Relocated the content-pipeline gate logic from the shippable CLI into the content-pipeline skill bundle as plain ESM modules, removing it from the core CLI binary. (TD-226)
- **Surface-root migration re-scoped (TD-223)** -- Corrected a misdiagnosis of "skills pollution"; confirmed that `~/.claude/{skills,agents}` are whole-dir symlinks to `~/.igris/core/`. Rewrote the doctor module to properly detect and migrate these roots without loss. (TD-223)
- **Codex agent converter ported from bash to TS (FR-159)** -- retired `core/scripts/cli-adapters/sync_codex_agents.sh` outright (FR-153 retirement posture) and replaced it with `assembleCodexHarness` in `cli/src/verbs/registry.ts` (vendor-side α-assembler, parity with `assembleClaudeHarness` + `assembleGeminiHarness`) + `assemble_codex_harness_into_registry` in `compile_harnesses.sh` (compile-side fallback for core agents). The 3-key codex TOML (`description`, `developer_instructions`, `name`) is now emitted into the registry at `<brain>/registry/agents/<name>/harness.codex.toml`; the consumer-side target at `.codex/agents/<name>.toml` becomes a SYMLINK to that file (parity with claude — codex follows symlinks for both its skill loader per FR-157 and its agent .toml loader). Drift verdict shifts from body-sha comparison to symlink-realpath verdict (per FR-152 §18.1 compile/drift-verify pairing). 5 skip-list parity sites updated to exclude the new `harness.codex.toml` from origin hashing (TS `hashAgentTree` + `hashSkillTree`, bash `hash_agent_tree`, drift agent + skill walkers). Body-exception is deliberately NOT applied to codex output (parity with the retired bash script + L-519 §18.1 contract). Golden-fixture byte-parity test guards regression against the retired bash output (modulo marker line). `resolve_or_extract_frontmatter` helper retired with its sole caller. (FR-159)
- **README v7 rewrite — full architecture surface (FR-221 through FR-228)** -- Sequential rewrite exposing the OS architecture v7 actually is: lifecycle (`/boot`/`/rest`), grounding, the cognition layer + `docs/COGNITION.md` config reference, the memory model (one fact, one home), self-extension (new capabilities without touching the host), the enforcement gates (brief-first, phase guard, bounded roles, commit/secret hooks), self-diagnosis (`/igris-doctor`), and an honest per-harness support section (adapters, enforcement degradation, dynamic agents, onboarding). Closed with a coherence pass reordering the document into hook/proof/mechanism/knowledge/build/onboard/framing blocks. (FR-221, FR-222, FR-223, FR-224, FR-225, FR-226, FR-227, FR-228)
- **Release-audit predicate widened (TD-289)** -- the §17.2 pre-tag broken-feature audit only matched `brief_type = 'BR'`; FR- and Feature-typed blockers could reach a tag ungated. Predicate widened to catch both. (TD-289)
- **Multi-harness unification (FR-150 epic closure)** -- closes the FR-150 epic with 3 FR-children + 1 TD. **FR-151** added per-agent `frontmatter.md` sidecars next to each canonical agent prompt + extended `manifest.schema.json` to opt agents in. **FR-152** unified claude + gemini agent surfaces onto a single registry-anchored `harness.md` primitive assembled inside the registry; `sync_claude_agents.sh` retired (claude reads the registry-vendored canonical via atomic symlink). **FR-153** then unified all three skill surfaces (claude + codex + gemini) onto the same per-skill registry-anchored symlink primitive that FR-149 established for claude — `md_to_agents_md.sh` (codex AGENTS.md aggregator under 32 KB cap) and `md_to_gemini_toml.sh` (gemini per-skill TOML converter) both retired, `surfaces-manifest.json` rewritten to declare symlink targets for all 3 harnesses. **TD-194** swept the docs (`coding_guidelines.md §18` topology diagram + recipe simplification + new "AGENTS.md aggregation is dead" anti-pattern; `docs/multi-cli.md` per-CLI frontmatter handling table + Claude-only-detection section refreshed; cli-adapters/README.md runtime mirror re-synced) and refined L-519 in brain to reflect the simplified topology. Net: 3 adapter scripts retired (`sync_claude_agents.sh`, `md_to_agents_md.sh`, `md_to_gemini_toml.sh`); `sync_codex_agents.sh` is the lone format-converter remaining (codex agents only, because codex requires 3-key TOML rather than Markdown). (FR-150)
- **SETUP_GUIDE Install section v4 drift purged** -- `docs/SETUP_GUIDE.md` Install section carried v4/v5 artifacts that conflicted with v7 reality: `ai/` directory references (deleted in v6), the "Path 2: Copy-Based Standalone" install model (v4-only), `5 modular rules` (consolidated to 1 universal rule in TD-147), `masks/` directory references (mask system removed in v6), and a conditional `SOUL.md (if brain-first)` line (SOUL.md always lives at `~/.igris/core/SOUL.md`, never in the project repo). Also fixed a string-concatenation typo at line 293 (`/path/to/igris-aigris init` → `cd /path/to/igris-ai && igris init`). The two-path install model collapsed to a single brain-based install with an updated "Verify Installation" tree showing only what v7 actually creates: `.claude/{agents,rules,skills}` symlinks, `.claude/settings.json`, `CLAUDE.md`, `.igris_version`. (TD-167)
- **IGRIS capitalized as named instance in README prose** -- per fifty.dev `voice.md` glossary: `agent` is lowercase as a category, but `IGRIS` is capitalized as the named instance. TD-162 lowercased the entire README per the body-voice rule but missed the named-instance carve-out. Applied 4 targeted prose capitalizations: README.md title (`# IGRIS`), beat 2 header (`## claude writes. IGRIS decides what gets written.`), beat 2 body opener, and beat 6 ("today, IGRIS is built for claude code"). Identifiers stay lowercase: `~/.igris/...` paths, `igris-brain` MCP slug, `igris-ai` package/repo name, `igris init`/`igris install` CLI commands. (TD-166)
- **Entity name unified under fifty.dev brand canon** -- swept all 96 active `Fifty.ai` references to `fifty.dev` across 91 files (82 TypeScript `@author` doc headers in brain-mcp-server, 5 markdown docs including CLAUDE.md and core/SOUL.md + igris_os.md + universal-rules, 2 package.json author fields for brain-mcp-server and cli, 1 .tmpl template, 1 LICENSE copyright line). Aligns with the fifty.dev brand book adopted in TD-160 — entity name now matches the brand URL canonically (lowercase per voice.md glossary). Historical `Fifty.ai` references in `docs/archive/` and `CHANGELOG.md` prior-version sections intentionally untouched as audit-trail history. Self-heal under same brief: TD-164 added `docs/images/generated/` to `.gitignore` but missed the TD-140 invariant requiring the same pattern in `cli/src/lib/sync/code.ts` `RSYNC_EXCLUDES` — pattern added, gitignore-sync test passes. (TD-165)
- **Visual assets refreshed for v7.0.0 launch** -- regenerated `docs/images/hunt-workflow.png` and `docs/images/brain-architecture.png` in fifty.dev brand canon (ink #0d0a08 ground, bone #f6efe6 foreground, ember #ff5a1f hero accent, Anton + JetBrains Mono typography, 16% SVG turbulence grain overlay). Hunt-workflow: ARCH-04 FLOW archetype — five hexagonal agent nodes (architect/forger/sentinel/warden/orchestrator), orchestrator as hero with ember halo, hot-path ember edge, dashed return arcs (RED/BLOCK) for sentinel and warden rejection cycles. Brain-architecture: ARCH-03 CONSTELLATION archetype — central ember KNOWLEDGE.DB cylinder, FTS5 + WAL trait hexagons, 17 component subsystems scattered asymmetrically with hairline connections. Repo OG image (1280×640 social preview, ARCH-11 ship-note) generated separately for GitHub Settings → Social preview upload (not committed). Production via Higgsfield CLI + GPT Image 2; DESIGNER (content-designer subagent) spec at `~/.igris/projects/igris-ai/plans/TD-164-designer-specs.md`. (TD-164)
- **README beat 2 academic lineage citation** -- per DECK mode 4 reversal: cite the actor-critic prior art on the README (not just in SYSTEM.md) to address credibility-signaling for skeptic readers. Inserted DECK's locked Pick 1 copy into beat 2: "it is hierarchical actor-critic with bounded iteration. metagpt split the roles. self-refine ran the loop. we did both, then made the brief a contract." Confession headline shape — names the lineage in passing, not in deference. Positions brief-as-contract as IGRIS's actual contribution on top of MetaGPT (Hong et al., 2023) + Self-Refine (Madaan et al., 2023). Beat 2 word budget bumped 80 → 95 (DECK-authorized overrun, credibility load-bearing for launch). (TD-163)
- **README full rewrite for v7.0.0 launch surface** -- replaced the ~2,862-word v6-polished-for-v7 README (449 lines, five-pillars framing, full install matrix, FAQ, MCP tools triple-table) with a ~600-word fifty.dev-voice rewrite composed by WRITER against DECK's §1 brief: seven beats (recognition, the frame, the proof, the moat, the on-ramp, the unfinished edges, the exit), three weapons (brief-protocol, the brain, tool-enforced roles) replacing five pillars, anchor sentence "the architect cannot write files. the reviewer cannot fix what it rejects.", real /hunt terminal cast (TD-161 evidence), Vocabulary Budget enforced (zero hype, zero exclamation marks, lowercase body, sentence-case headlines). Install matrix + channels + v6 upgrade now solely in `docs/SETUP_GUIDE.md` / `docs/UPDATE_GUIDE.md`. FAQ deleted (per brief). Comparison table at old lines 375–392 deferred to a v2 pass. (TD-162)
- **Brand identity unified under fifty.dev brand book** -- retired `docs/IGRIS_BRAND_BOOK.md` (superseded by `~/StudioProjects/fifty_dev/docs/brand/`). Rewrote `core/SOUL.md` to retire the Crimson lexicon and preserve operational identity (evolution-style commands, agent aliases, agent phrases). The `## Voice` section initially pointed at the fifty.dev brand book but was reverted to an IGRIS-native register (battle-ready, evolution-style, energetic) per TD-161 — fifty.dev brand book governs public-facing surfaces and shared visual identity, not internal AI personas. Retired Crimson / Crimson Arena / C-Prime / Cinematic Heroic Tech lexicon from active sources (`core/SOUL.md`, `core/prompts/brain_stewardship.md`, `brain-mcp-server/src/tools/agent_events.ts` header comment). Persona name remains **IGRIS**. README, `docs/architecture/README.md`, and `docs/architecture/SYSTEM.md` "Adjacent reference docs" entries pruned. Historical Crimson Arena mentions in archived v4/v5 CHANGELOG sections and `docs/archive/` are intentionally untouched — they are version-correct history. (TD-160)
- **Contributor-grade architecture docs** -- new `docs/architecture/SYSTEM.md` (system overview with 5 mermaid diagrams: 4-layer stack, brief state machine, /hunt phase flow, brief-gate resolution, agent delegation) and `docs/architecture/README.md` (per-feature index). Audit-flagged docs fixes: worker-daemon framing (now experimental, FR-121 pending), subconscious-engine disabled callout (TD-102 / FR-118), `UPDATE_GUIDE.md` v4.0 → v7.0+ sweep, README skill count + missing `/visualize` row, SETUP_GUIDE tool-count fix. Added "Documentation invariants" section to `CONTRIBUTING.md` codifying the per-surface enumeration contract. (FR-123)
- **docs:** archived end-of-life v5/v6 docs to `docs/archive/` — `v6-migration-checklist.md`, `v6-architecture.md`, `IGRIS_DESKTOP_QUICKSTART.md`, `IGRIS_UI_ARCHITECTURE.md`, and `MIGRATION_GUIDE.md` (renamed to `MIGRATION_GUIDE-v5-to-v6.md` in the archive). Live `docs/` now reflects v7 only. Version strings swept to 7.0.0 across `core/`, `brain-mcp-server/`, `docs/`, `CONTRIBUTING.md`, `CLAUDE.md`. Deleted `version.txt` (`package.json` is canonical). Dead-section sweep in `core/prompts/igris_os.md` (Modular Rules Architecture, Project-Specific Notes, `@import` claim) and `core/SOUL.md` (Mask Levels — single fixed voice now). (TD-147)
- **Subconscious engine disabled by default** -- the rule-based gap/pattern/stalled detectors had a 2% true-positive rate, training users to ignore diagnostics. New `subconscious.enabled` config flag in `~/.igris/config.json` defaults to `false`. Both `subconscious_engine` schedule rows disabled. `/awaken` §4.8 and `/scan` §6.5 silently skip when the flag is false. Existing pending suggestions bulk-dismissed with reason `"subconscious paused pending FR-118 redesign (TD-102)"`. Schedule rows preserved — re-enable in V7.1 is a flag flip after FR-118 ships the LLM-driven replacement (TD-102).
- **Removed vestigial `features.mcp_server` config flag** -- the flag was documented as gating "all 27 MCP tools" but had zero runtime consumers. Its only effect was prose-driven self-skipping of MCP-mandatory steps in `/awaken`, `/scan`, `/rest`, which masked a 4,781-row `sync_queue` accumulation during a 20-hour VPS outage on 2026-05-04. Real gates remain unchanged: `~/.claude.json` registration (Claude Code's actual MCP gate) and tool-availability detection at call time. Existing `~/.igris/config.json` files in the wild get auto-migrated via a soft `pop()` cleanup in `scripts/igris_install.sh` on next install. Skills required no changes — they already used tool-availability detection (BR-065).
- Cleaned up 18 stale bats tests asserting on v4 `ai/` directory layout, removed brief template files, removed mask greeting files, the deleted "MANDATORY FIRST ACTION" CLAUDE.md text, and legacy `~/.igris/output/...` paths. Tests reclassified: 10 deleted (no v6 equivalent by design), 7 updated to assert v6 paths (`.claude/`, `~/.igris/projects/{slug}/session/`), 1 skipped pending awaken §3.6.3.a integration. `bats test/*.test.bash` now returns 0 not-ok results. (TD-106)

### Fixed

- **CLI publish-prep — clean npm tarball, green CI (TD-298, TD-299)** -- The published `igris-ai` tarball no longer bundles test source, and 7 internal lifecycle verbs are hidden from `igris --help` (still callable, just not advertised as public surface); `RSYNC_EXCLUDES` and the README verb docs brought back in sync. Follow-on TD-299 fixed 2 housekeeping-retention bugs (retention keys were compared against the wrong mtime), isolated 3 environment-flaky tests, and resolved the open dev-script bundling question. CI is green. (TD-298, TD-299)
- **Bundled Brain MCP helper scripts** -- `cli/scripts/copy-templates.sh` now stages `brain-mcp-server/scripts/` alongside the bundled MCP server so shipped CLI installs retain helper assets such as visualization templates and maintenance CLIs referenced by the server and docs.
- Brain MCP: BR-067 polish — schedules `last_run_at` parity with the daemon's claim-instant semantics (manual fire-now path was writing the finish instant), malformed pidfile pruning on read so unparseable entries don't accumulate across sweeps, stdio teardown comments clarified (`stdin.resume()` defensive-only intent, PID-recycling caveat documented above the reaper's parent-liveness check). (TD-184)
- **brain-mcp-server spawn-storm — orphaned instances accumulate without bound** -- `brain-mcp-server` stdio instances leaked without limit (65 live processes on 2026-05-18, 62 of them orphaned `ppid=1`, host load 240, ~500% CPU burn). Diagnosis proved a CASCADE: a fire-loop bug in the schedules daemon made the `subconscious_engine` schedule fire 20–76× per hour instead of 1× (51 fires of one schedule in a 340ms burst), each fire reached an unbounded `spawn('claude','-p')` in the subconscious verifier, and each `claude -p` spawned a brain-mcp-server — ~58 servers from 26 misfires. The fix is four-pronged, all in `brain-mcp-server/src/`: (1) **fire-loop correctness fix** in `schedules/daemon.ts` — `next_run_at` is now anchored to a stable fire-start instant (was recomputed from a post-handler `new Date()` that drifted into the past under handler latency), the SELECT-due → claim → advance-`next_run_at` sequence runs inside a single `BEGIN IMMEDIATE` transaction (the async handler runs OUTSIDE the lock), a strengthened double-fire guard rejects a sequential re-fire within the same cron slot, and a re-entrancy flag stops a `recalculate()`-triggered tick from overlapping one already in flight; (2) **unconditional concurrency cap** in `subconscious/verifier.ts` — a process-wide FIFO semaphore (cap 2) bounds concurrent `claude -p` spawns, with the permit released on both the success and the spawn-failure paths (the cap is not gated on `config.subconscious.enabled` because that flag does not gate this spawn path); (3) **stdio teardown fix** in `index.ts` `runStdio()` — `process.stdin` `'end'`/`'close'` now trigger one idempotent shutdown shared with the SIGINT/SIGTERM handlers, so a Claude Code session that simply exits reliably tears down its server (the 14-day-old orphan in the diagnosis proved teardown never happened); (4) **per-client pidfile registry + opportunistic reaper** in the new `stdio-lifecycle.ts` — each stdio server registers a pidfile keyed by parent PID under `~/.igris/brain-mcp-server.pids/`, and on boot every server sweeps the registry, SIGTERM-ing only provably-orphaned instances (alive server whose recorded parent is dead) while leaving live-parent servers untouched — never `pkill`, never SIGKILL. New operator script `scripts/reap-stale-instances.ts` exposes the sweep on demand. 30 new regression tests: 11 vitest fire-loop correctness tests (`schedules/__tests__/daemon-fireloop.test.ts` — exactly-once per cron slot under rapid/re-entrant/slow-handler ticks, `next_run_at` always future, legitimate fires never skipped), 3 vitest verifier-cap tests (`subconscious/__tests__/verifier-concurrency.test.ts` — concurrent spawn count never exceeds the cap, permits drain to zero, released on spawn-failure), 10 vitest lifecycle tests (`__tests__/stdio-lifecycle.test.ts` — stdin-EOF teardown idempotency, reaper orphan-vs-live discrimination), and 6 bats end-to-end reaper tests (`test/brain_reap_stale_instances.test.bash`). (BR-067)

- **Sync queue drain fails wholesale on multi-row chunks** -- the `/sync/push` HTTP handler wrapped all SYNC_TABLES `mergeRows` calls in one global `db.transaction()`. A single bad row in any table (e.g., a `brief_files` row with `content` shaped as a serialized Buffer object that better-sqlite3 can't bind) aborted the whole transaction, the generic catch returned HTTP 500, and all rows in the chunk were reported as failed — accumulating ~5,000 rows in `sync_queue` over a 20-hour incident. Fix is multi-pronged: server-side per-table transaction isolation with sqlite_master preflight (BR-064 carry-over) and a new HTTP 207 Multi-Status response shape (`{ok, results, errors}`) for partial-failure visibility; row-level try/catch in `mergeRows` that returns a `failures` array with per-row table+key+error diagnostics; new `CHUNK_SIZE_LIMIT_DRAIN` constant (256 KB, was 5 MB) on the drain path with bisect-on-failure that isolates a single bad row in log2(N) push attempts and surfaces it with a specific `"HTTP 207 — table=X key=Y"` error message instead of generic `"HTTP 500"`. Auto-push (`pushTables`), `handleBrainPush`, and `handleSyncQueueDrain` all updated for the new response shape — failed tables stay at their old `last_push_at` horizon and rows are queued with the table-specific error, instead of advancing past the failure as before. 18 new regression tests (15 in `sync-push-isolation.test.ts` covering the server handler, 3 in `auto-push-207.test.ts` covering the auto-push partial path). Auto-push hot path keeps the 5 MB chunk cap; only the drain path is bounded. (BR-066, addresses MG-014).

### Security

- **Scrubbed VPS IP from `core/prompts/brain_stewardship.md`** — line 21 contained the literal operator VPS IP (`http://<redacted>:3001`), a regression of a prior scrub (commit `7ccf4e5`). The file is mirror-synced to `~/.igris/core/` and distributed via the brain-core tarball on GitHub releases and the published `igris-ai` npm package, so the literal would have shipped to every install. Replaced with a pointer to `~/.igris/config.json` → `remote_brain.url`. Git history left untouched (already public; rewriting breaks clones and CHANGELOG SHA refs without unleaking what is already out there — see TD-158 for the VPS-hardening follow-up). (TD-157)

---

## [5.0.0] - 2026-03-10

### Added

- **Modular Engine Architecture** -- 13 domain components (memory, errors, projects, metrics, sessions, briefs, tasks, instances, sync, cache, schedules, coordination, monitoring) with event bus, dependency resolution, and lifecycle management
- **67 MCP Tools** -- expanded from 27 tools in v4.0 to 67 across 13 components
- **34 REST API Endpoints** -- full HTTP API with auth, rate limiting, SSE streaming, hook event ingestion, metrics recording
- **Task Management System** -- 13 task tools, DAG dependencies, atomic claim, capability-filtered routing, 9 task types
- **Task Results Storage** -- `task_results` table with 7 result types (commit, file, text, image, url, json, error)
- **Distributed Worker Daemon** -- `igris_worker.sh` polling daemon with concurrency control, auto-sleep, capability-based task matching
- **6 Task Handler Skills** -- portable markdown handlers for dev, content, research, media-gen, operational, social-media
- **Scheduling System** -- cron-based smart-sleep daemon with 7 schedule tools
- **Autonomous Coordination** -- capability-based auto-routing, priority adjustment, self-healing on task failure
- **Event Monitoring** -- `event_log` table, 2 monitoring tools, SSE streaming
- **Cache Layer** -- brain-to-filesystem cache rebuild/clean for offline access
- **Brief & Session CRUD** -- 6 new MCP tools for direct brief/session management
- **Sync Auto-Push** -- event-driven brain replication with batched window and queue retry
- **Skill & Rule Path Migration** -- all 20 skills, 5 rules, prompts moved to MCP-first with cache fallback
- **HTTP Hooks for Brain Events** -- SubagentStart, SubagentStop, and Stop hooks POST directly to brain REST API (`POST /api/hooks/event`), replacing shell script event pipeline (FR-088)
- **Auto Agent Metrics via SubagentStop** -- hook automatically records agent type, duration, and result to brain on every subagent completion, eliminating manual orchestrator metrics calls (FR-089)
- **Agent Teams Quality Gate Hooks** -- `TaskCompleted` hook verifies test evidence before allowing completion; `TeammateIdle` hook assigns next brain task to idle teammates (FR-090)
- **Hook Event JSON Schema** -- `docs/HOOK_EVENT_SCHEMA.md` documents the event format for cross-CLI adapter reuse in v6 (FR-088)
- **Auto-Allow Brain MCP Tools** -- glob pattern in `.claude/settings.json` pre-approves all `mcp__igris-brain__*` tools
- **Brief Dashboard Summary Mode** -- `igris_brief_dashboard` supports `summary_only: true` to return counts without full brief content, preventing context bloat (BR-057)
- **Sync Queue for MCP Outages** -- skills queue brain operations locally when MCP server is unavailable, with visible warnings (BR-045)

### Changed

- **Brain engine rewritten** -- monolithic index.ts replaced with modular component architecture
- **Database expanded** -- ~30 tables (up from ~15 in v4.0), 4 migration waves
- **Tool count tripled** -- 27 tools (v4.0) -> 67 tools (v5.0)
- **Built-in git instructions disabled** -- `includeGitInstructions: false` in settings.json ensures Igris commit standards are the sole authority, preventing Co-Authored-By tag conflicts (BR-058)
- **Shared FTS5 sanitizer** -- extracted to `brain-mcp-server/src/utils/fts5.ts` with empty-string guards, used by memory, errors, and briefs components (BR-055)
- **Stale references cleaned** -- removed all remaining `ai/` directory references from prompts, hooks, and templates (BR-053)

### Removed

- **Crimson Arena Dashboard** -- extracted to separate repository (crimson-arena) for independent development
- **Higgsfield MCP Server** -- removed `tools/higgsfield-mcp/` and `/higgsfield` skill; functionality replaced by browser automation via `claude-in-chrome` (BR-056)

---

## [4.0.0] - 2026-02-22

### Added

- **Centralized Brain (`~/.igris/`)** — Persistent SQLite memory with WAL mode and FTS5 full-text search, symlink-based core files shared across all projects, cross-project intelligence and pattern recognition
- **Brain MCP Server (`brain-mcp-server/`)** — 27 MCP tools across 8 domains: memory (store, search, recall, error lookup), projects (register, list, status, pattern suggest), metrics (record, query, velocity), sessions (sync, recall, file sync), briefs (sync, dashboard, file sync), instances (heartbeat, list, remove), sync (push, pull, queue status, queue drain), definitions (sync, pull, session file pull)
- **Remote Brain Sync** — Local-to-VPS brain push/pull via HTTP API with queue-based retry, enabling cross-machine brain access and redundancy
- **Agent Teams (experimental)** — Parallel execution layer spawning multiple Claude Code instances for concurrent brief implementation. 4 modes: `/team hunt` (parallel briefs), `/team review` (multi-angle review), `/team investigate` (competitive investigation), `/team refactor` (parallel module refactoring). Requires `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: 1`
- **Native Claude Code Skills (21 skills)** — awaken, rest, scan, register, archive, hunt, team, audit, document, standardize, release, dashboard, portfolio, projects, sync, digivolve, ideate, migrate-analyze, ui-design, higgsfield, fifty-kit. Defined in `.claude/skills/*/SKILL.md` with autocomplete support
- **Claude Code Hooks (11 hooks, 7 lifecycle events)** — brief_gate (brief-first enforcement), agent_metrics (subagent tracking), post_edit_lint, post_brief_sync, post_session_sync, session_start/end, pre_compact, stop_session_check, notification_sound
- **Crimson Arena Dashboard** — Flutter web dashboard with real-time WebSocket updates, MVVM architecture, RPG-style skill cards, context breakdown, battle log, brain status monitoring, token budget tracking
- **Instance Tracking** — Register/deregister live Igris instances via heartbeat, cross-machine visibility through brain MCP tools
- **Environment Variable Support** — Brain credentials moved to environment variables with backward compatibility (BR-028), `.env.example` added with placeholder values

### Changed

- **Agent architecture simplified:** 18 agents (v3.3) reduced to 7 focused agents (architect, forger, sentinel, warden, mender, seeker, sage). 11 agents retired and replaced by native skills
- **Tier system simplified:** 6 tiers reduced to 5 tiers. Tier 6 meta-orchestration removed and replaced by Agent Teams parallel execution layer
- **Brief types expanded:** 3 types (BR, TD, MG) expanded to 9 types (added FR, PI, DU, PF, AC, TS)
- **Installation model:** Copy-based installation replaced by symlink-based installation via centralized brain. Update brain once, all projects update instantly
- **Script hardening:** All scripts hardened with `set -euo pipefail` for strict error handling
- **MCP server security:** `execFile` replaces `exec` for all git operations, eliminating shell interpolation risks (BR-026)

### Fixed

- **Command injection in MCP server** — `git.ts` used `exec()` with string interpolation, enabling arbitrary command execution via crafted branch names or commit messages. Replaced with `execFile()` and argument arrays (BR-026)
- **Path traversal in MCP server** — `files.ts` did not validate paths, allowing reads outside project root. Added path validation and containment (BR-026)
- **Shell injection in Python heredocs** — Plugin scripts used `exec()` with f-strings containing user input. Replaced with `subprocess.run()` and proper argument passing (BR-027)
- **Triple-quote injection in hook fallbacks** — Hook Python fallbacks were vulnerable to injection via JSON values containing triple quotes. Fixed with proper escaping (BR-027)
- **`persona_mask.sh` jq dependency** — Script required jq with no fallback. Added python3 fallback for environments without jq (BR-027)
- **Cross-platform `stat` compatibility** — `brief_gate.sh` used GNU `stat` flags not available on macOS. Fixed with cross-platform detection (BR-027)

### Security

- Config credentials moved from plaintext `config.json` to environment variables with backward compatibility (BR-028)
- `.env.example` added with placeholder values for all credential fields
- All git MCP operations use argument arrays — no shell interpolation anywhere in the MCP server
- Path traversal protection on all file-reading MCP tools

---

## [3.4.0] - 2026-01-15

### Added

- **Modular Rules Architecture (`.claude/rules/`)** — 5 rule files loaded automatically by Claude Code, replacing monolithic CLAUDE.md instruction blocks: init, briefs, commits, agents, persona
- **Hook System** — Shell-based hooks for lifecycle events (post-edit, pre-commit, session start/end), enabling automated linting, brief sync, and metric collection
- **Session Metrics Tracking** — Agent invocation metrics stored in `ai/session/metrics/agent-metrics.json`, tracking usage frequency, success rates, and token consumption per agent
- **Brain MCP Server (initial prototype)** — First version of the TypeScript MCP server providing memory storage and retrieval tools

### Changed

- **CLAUDE.md simplified** — Heavy instruction content moved to modular rules, CLAUDE.md now serves as entry point with `@import` directives
- **Agent count reduced** — Began consolidation from 18 agents toward focused core set, retiring documentation and innovation tier agents in favor of skills

---

## [3.3.1] - 2025-12-25

### Fixed

- **Corrupted Agent Files Restored** - 5 custom agents recovered and standardized
  - Files had been overwritten with "404: Not Found" text (14 bytes each)
  - Affected agents:
    - **ui-designer (ARTISAN)** - Tier 1 visual design specialist
    - **multi-agent-coordinator (CONDUCTOR)** - Tier 6 workflow orchestration
    - **agent-organizer (TACTICIAN)** - Tier 6 team assembly
    - **context-manager (ARCHIVIST)** - Tier 6 state management
    - **task-distributor (DISPATCHER)** - Tier 6 task scheduling
  - All agents restored via `git restore` from last good commit

---

## [3.3.0] - 2025-12-24

### Added

- **New Tier 6: Meta-Orchestration** - 4 agents for advanced workflow coordination
  - **multi-agent-coordinator (CONDUCTOR):** Orchestrates complex multi-agent workflows, manages inter-agent communication, and enables parallel execution
    - Triggers: `coordinate`, `parallel`, `orchestrate`, `conductor`, `workflow`
  - **agent-organizer (TACTICIAN):** Assesses agent capabilities and assembles optimal teams for specific tasks
    - Triggers: `organize`, `team`, `assemble`, `tactician`, `capability`
  - **context-manager (ARCHIVIST):** Manages shared context, state synchronization, and recovery points across agents
    - Triggers: `context`, `state`, `sync`, `archivist`, `checkpoint`, `recover`
  - **task-distributor (DISPATCHER):** Distributes tasks, manages queues, load balances, and schedules priorities across agents
    - Triggers: `distribute`, `queue`, `schedule`, `dispatcher`, `balance`, `priority`

- **New Tier 1 Agent: ui-designer (ARTISAN)** - Visual design specialist
  - Creates intuitive, accessible user interfaces with design systems and interaction patterns
  - Triggers: `design`, `ui`, `ux`, `visual`, `accessibility`, `artisan`, `component`
  - Full read/write access for creating UI components

- **Flutter MVVM Actions Expert (SAGE)** - Tier 5 custom agent
  - Expert Flutter specialist mastering Kalvad's MVVM + Actions Layer architecture with GetX
  - Enforces clean layer separation, reactive state, and type-safe patterns
  - Triggers: `flutter`, `mvvm`, `actions layer`, `getx`, `kalvad`, `sage`, `dart`, `widget`

### Changed

- **Agent Count Expanded** - 13 agents to 18 agents across 6 tiers
  - Tier 1 (Core): 4 → 5 agents (+ui-designer)
  - Tier 5 (Custom): 0 → 1 agent (+flutter-mvvm-actions-expert)
  - Tier 6 (Meta-Orchestration): NEW tier with 4 agents

- **Manifest Updated** - `.claude/agents/manifest.yaml` now v3.3
  - Added Tier 6 definition for meta-orchestration agents
  - Updated agent count metadata
  - All 18 agents registered with full trigger phrases

- **igris_os.md Updated** - Operating system now references v3.3 architecture
  - Agent registry table updated with 18 agents
  - Tier 6 documentation added
  - New agent capabilities documented

### Improved

- **Mandatory Subagent Delegation Protocol** - Stricter enforcement of orchestrator pattern
  - Decision tree for when to delegate vs handle directly
  - Clear rules for which agent handles which task type
  - "We built 18 specialized agents. USE THEM." principle

- **MCP Server Setup** - Improved init script with MCP configuration (FR-004)
  - MCP server setup now part of initialization workflow
  - Better documentation for Claude integration

---

## [3.2.0] - 2025-12-04

### Added

- **Native Multi-Agent Architecture** - 12 specialized Claude Code subagents
  - **Tier 1 - Core:** planner, coder, tester, reviewer
  - **Tier 2 - Documentation:** documenter, releaser, standardizer (NEW)
  - **Tier 3 - Maintenance:** auditor, debugger, migrator (NEW)
  - **Tier 4 - Innovation:** ideator, explorer
  - Agent manifest at `.claude/agents/manifest.yaml`
  - Stateless workers with orchestrator pattern
  - Persona-aware agent aliases (e.g., planner → ARCHITECT)

- **New Agents (v3.2)**
  - **standardizer (LAWKEEPER):** Generate coding_guidelines.md with 4 modes
    - Trigger: `STANDARDIZE {mode}` where mode = analyze|from-base|hybrid|minimal
  - **migrator (PATHFINDER):** Migration analysis and roadmap generation
    - Trigger: `MIGRATE analyze`

- **Workflow State Machine** - Autonomous implementation pipeline
  - States: INIT → PLANNING → APPROVAL → BUILDING → TESTING → REVIEWING → COMMITTING → COMPLETE
  - Automatic retry with self-healing (max 3 test failures, max 2 review rejections)
  - Approval gate for L/XL complexity or P0/P1 priority
  - Brief-level state tracking (phase, active agent, retry count, agent log)

- **DIGIVOLVE Protocol** - Dynamic agent management
  - `DIGIVOLVE status` - List all agents with usage stats
  - `DIGIVOLVE add` - Create custom Tier 5 agents
  - `DIGIVOLVE upgrade/disable/enable/remove` - Agent lifecycle management
  - Agent metrics tracking in `ai/session/metrics/agent-metrics.json`

- **Test Coverage for igris_update.sh** - 20 new tests (TD-015)
  - Validation, dry-run, version checking, migration, error handling
  - Total test count: 164 tests across 8 test files

### Changed

- **Prompts Consolidated** - Reduced from 7+ files to 2 core files
  - `ai/prompts/igris_os.md` - Complete operating system (all protocols)
  - `ai/prompts/session_protocol.md` - Session tracking details
  - Old prompts absorbed into native subagent capabilities

- **Scripts Updated for v3.2** (TD-015)
  - `igris_init.sh`: Removed ~115 lines dead hook code, added `.claude/agents/` copy
  - `igris_update.sh`: Added agents backup/update, removed CONTRIBUTING.md refs
  - Updated Getting Started messages with v3.2 commands

- **Init Output** - Now shows v3.2 commands (STANDARDIZE, DOCUMENT, MIGRATE, Implement)

### Removed

- **Dead Hook Functions** - `resolve_hooks()` and `execute_hook()` removed from igris_init.sh
  - These were defined but never called (legacy from LangChain/LangGraph exploration)
  - Plugin hooks still work via installed.json and CLAUDE.md regeneration

- **Obsolete Prompt Files** - Consolidated into agents and igris_os.md
  - `generate_coding_guidelines.md` → standardizer agent
  - `generate_architecture_docs.md` → documenter agent
  - `migration_analysis.md` → migrator agent
  - `bug_prompts.md`, `feature_prompts.md` → igris_os.md

### Fixed

- **Test Assertions** - Fixed existing installation detection test (exit code 1 is correct)
- **Prompt File Assertions** - Updated tests for v3.2 consolidated structure

---

## [2.4.0] - 2025-11-09

### Added

- **Igris Persona Bundled** - Enhanced AI performance with personality system
  - **Default Configuration:** Half mask (subtle, professional branding)
  - **Auto-Activation:** Persona active by default on fresh install
  - **Bundled Persona:** Igris (Shadow Knight) included out-of-the-box
  - **Mask System:** 4 levels (none, half, light, full) - adjust anytime
  - **Performance Boost:** Measurable improvement in AI response quality and consistency
  - **User Control:**
    - Adjust mask: `./scripts/persona_mask.sh adjust [none|half|light|full]`
    - Remove persona: `./scripts/persona_mask.sh remove`
    - Status check: `./scripts/persona_mask.sh status`
  - **Self-Contained:** CLAUDE.md template copied to projects (persona changes work without repo dependency)
  - **Identity Statement:** Greetings include version, capabilities, and developer attribution
  - **Future:** Advanced persona creation coming in v3.0.0
  - Result: Professional AI experience with optional dramatic flair

- **README.md Comprehensive Overhaul** - Complete documentation for v2.4.0
  - **Content Added:** 785+ new lines of documentation
  - **Tool Comparisons:** IGRIS vs Cursor, Aider, Copilot, Plain Claude (4 detailed comparisons)
  - **Common Workflows:** 5 end-to-end scenarios (new project, existing code, release, maintenance, planning)
  - **FAQ Section:** 15 Q&As across General, Installation, Usage, Plugins, Troubleshooting, Advanced
  - **Best Practices:** Clear communication, focused sessions, context resets, violation monitoring
  - **User-Driven Philosophy:** "You Drive, IGRIS Assists" with 4 real-world examples
  - **Brief System Value:** 5 use cases (tracking, decisions, reports, onboarding, planning)
  - **All Capabilities Documented:** 9 brief types, 10 self-maintenance operations
  - Result: Complete onboarding and reference guide (README expanded from 850 → 1,635 lines)

- **Complete Plugin Uninstall System (BR-008)** - Plugin cleanup now fully functional
  - **Phase 1:** Plugin-specific cleanup via optional `uninstall.sh` script
  - **Phase 2:** Core cleanup (hooks removal, CLAUDE.md regeneration)
  - **Backup system:** Creates backup before removal (`.igris_backup/uninstall/<timestamp>_<plugin_name>/`)
  - **Smart detection:** Checks if plugin provides uninstall.sh, runs it if exists
  - **Hook management:** Removes plugin hooks, regenerates CLAUDE.md without them (preserves other plugins' hooks)
  - **Clear feedback:** Summary shows what was removed, warns if files remain
  - **Documentation:** Added comprehensive "uninstall.sh Contract" section to `docs/PLUGIN_DEVELOPMENT.md`
    - Input parameters, required behavior, best practices
    - Full example with testing instructions
    - When to provide vs when to skip
  - Result: Clean uninstall experience with safety backups

- **Multi-Instance Workflow Brief (PI-001)** - Process improvement registered
  - Documented strategy for running multiple Igris AI instances on different briefs simultaneously
  - Registry-based conflict detection design (`ai/session/INSTANCE_REGISTRY.json`)
  - Automatic file overlap analysis (prevents concurrent modification conflicts)
  - User decision flow (CANCEL/OVERRIDE/ANALYZE)
  - Ready for future implementation (registered as brief, not yet implemented)

- **Automatic Blueprint AI → Igris AI Migration (TD-011)** - Seamless upgrade path
  - **One-Command Upgrade:** Run `./scripts/igris_update.sh` - migration happens automatically
  - **Auto-Detection:** Recognizes `.blueprint_version` file and triggers migration
  - **Safe Migration:**
    - Validates JSON structure before migrating
    - Creates backup at `.igris_backup/blueprint_migration_<timestamp>/`
    - Preserves all user data (briefs, session, context, plugins)
    - Only changes version file key: `blueprint_ai_version` → `igris_ai_version`
  - **Edge Case Handling:** If both `.blueprint_version` and `.igris_version` exist, prompts user to choose
  - **Clear Feedback:** Shows what was migrated and confirms data preservation
  - **Zero Data Loss:** Tested end-to-end with Blueprint v1.0.5
  - Result: Blueprint users can now upgrade to Igris AI with confidence

### Improved

- **Test Infrastructure** - Enhanced reliability and CI/CD compatibility
  - **Added --yes flag:** plugin_update.sh now supports non-interactive mode (for automated testing)
  - **Sequential execution:** CI/CD runs tests sequentially to avoid bats parallel execution issues
  - **Documentation:** test/README.md documents parallel execution limitation and workaround
  - Result: Tests pass reliably in CI/CD (136/136 when run individually)

- **Template Self-Containment** - Projects no longer depend on Igris AI repo location
  - **CLAUDE.md.template:** Now copied to `scripts/` during initialization and updates
  - **Persona regeneration:** Works from local template (no repo dependency)
  - **Update workflow:** igris_update.sh copies template during updates
  - Result: persona_mask.sh adjust/remove commands work independently

### Changed

- **Date:** Release date updated to 2025-11-09 (actual release date)
- **Persona greeting:** Now includes identity statement (version, capabilities, developer attribution)
- **README.md structure:** Major reorganization with new sections (comparisons, workflows, FAQ, best practices)
- **Last Updated:** CHANGELOG updated to 2025-11-09

### Fixed

- **BR-011 (P1-High):** igris_update.sh failing when scripts/ directory doesn't exist
  - **Problem:** Old installations (pre-v1.0.1) don't have scripts/ directory
  - **Fix:** Create scripts/ directory before copying files
  - **Impact:** Enables updates from very old versions
  - Files: `scripts/igris_update.sh:312`

- **BR-007 (P0-Critical):** plugin_update.sh version extraction broken
  - **Problem:** Was reading non-existent `version.txt` from plugin repos
  - **Fix:** Now correctly reads `plugin.json` (consistent with plugin_install.sh)
  - **Implementation:** Uses python3 for reliable JSON parsing
  - **Impact:** Unblocks all plugin update operations (was 100% broken - no plugins have version.txt)
  - Files: `scripts/plugin_update.sh:128-148`

- **BR-009 (P1-High):** plugin_list.sh missing error handling
  - **Problem 1:** Only script without `set -e` (violates coding guidelines)
  - **Problem 2:** IndexError on empty capabilities list (`caps[0]` without checking)
  - **Fix 1:** Added mandatory `set -e` on line 6 (fail-fast principle)
  - **Fix 2:** Safe list access with `if caps and isinstance(caps[0], list)`
  - **Impact:** No more crashes, proper error handling enforced
  - Files: `scripts/plugin_list.sh:6, 61`

- **BR-010 (P2-Medium):** Fragile JSON parsing with grep+sed across scripts
  - **Problem:** Multiple scripts used brittle `grep | sed` patterns that break on formatting
  - **Fix:** Replaced all JSON extraction with python3 in:
    - `scripts/plugin_install.sh:103-112` (name/version extraction)
    - `scripts/plugin_update.sh:105-117` (repo/version from registry)
    - `scripts/igris_update.sh:64-70` (version extraction)
  - **Impact:** Handles any valid JSON formatting, follows coding_guidelines.md standards
  - **Technical:** More reliable, maintainable, and consistent

### Changed

- **Plugin system:** Now fully functional end-to-end (install, update, uninstall, list)
- **Error handling:** Enforced `set -e` across all scripts (coding standards compliance)
- **JSON parsing:** Standardized on python3 for all JSON operations (no more grep+sed)
- **Code quality:** Bug hunt eliminated 4 bugs (1 P0, 2 P1, 1 P2) - 100% resolution rate

---

## [2.3.0] - 2025-10-26

### Added

- **Comprehensive Automated Testing Suite (TD-005)** - Shell script testing infrastructure
  - **Test Framework:** bats-core (Bash Automated Testing System)
  - **Coverage:** 166 tests across 7 test files
    - `igris_init.test.bash` (25 tests) - Project initialization
    - `plugin_install.test.bash` (27 tests) - Plugin installation & hooks
    - `plugin_update.test.bash` (24 tests) - Plugin updates
    - `plugin_uninstall.test.bash` (24 tests) - Plugin removal
    - `error_handling.test.bash` (31 tests) - Missing dependencies & corruption
    - `edge_cases.test.bash` (35 tests) - Special characters & multi-line content
  - **Test Infrastructure:**
    - `test_helper.bash` (250+ lines) - Shared utilities & assertions
    - `test/fixtures/` - Mock plugins, projects, and configurations
    - Comprehensive test documentation in `test/README.md`
  - **CI/CD:** GitHub Actions workflow (`.github/workflows/test.yml`)
    - Runs on Ubuntu + macOS
    - Executes on every push to main and pull requests
  - **Regression Testing:** Includes BR-005 regression tests for multi-line content handling
  - **Coverage Goals:** Critical paths 100%, error handling 80%, edge cases 60%, overall 75%+
  - Result: ~2500+ lines of test code, continuous quality assurance

### Changed

- **README.md** - Added comprehensive Testing section
- **CONTRIBUTING.md** - Updated with testing guidelines and requirements
  - How to run tests
  - Writing new tests
  - Test coverage requirements
  - CI/CD integration details

---

## [2.2.0] - 2025-10-26

### Added

- **Comprehensive Protocol Enforcement System (TD-010)** - Eliminates protocol violations
  - 5-phase implementation across 25 tasks
  - **Phase 1:** Enhanced brief templates with integrated task tracking
    - Tasks section (Pending/In Progress/Completed) with timestamps
    - Session State section for tactical-level recovery
    - Updated all 4 brief type templates (BR, TD, MG, TS)
  - **Phase 2:** CLAUDE.md mandatory checkpoints
    - Brief Requirement Validation section
    - Self-Validation Protocol (3-step checkpoint before file modification)
    - Enforcement logic with explicit REFUSE operations
  - **Phase 3:** TodoWrite-Brief integration
    - IMMEDIATE sync on every task state change
    - Brief files become persistent source of truth
    - Recovery process: Brief → TodoWrite on context reset
  - **Phase 4:** Two-level session management architecture
    - Strategic level: CURRENT_SESSION.md (overall session/phase tracking)
    - Tactical level: Brief files (task-specific progress)
    - Three-tier architecture: TodoWrite → Brief → CURRENT_SESSION.md
    - Multiple briefs can be tracked simultaneously
  - **Phase 5:** Validation & enforcement
    - Self-validation protocol before Edit/Write/NotebookEdit operations
    - Updated CLAUDE.md template for new projects
    - Protocol violations now procedurally impossible
  - Result: ~1900+ lines added/modified across 15 files

- **Igris AI Coding Guidelines (TD-007)** - Dogfooding achievement
  - Created `ai/context/coding_guidelines.md` (700+ lines)
  - Comprehensive bash scripting standards for Igris AI itself
  - 12 major sections covering all coding patterns:
    - File structure and organization
    - Naming conventions (scripts, functions, variables)
    - Error handling and fail-fast with `set -e`
    - Multi-line text handling (perl vs sed)
    - JSON manipulation (python3, optional jq)
    - User experience (clear messages, progress indicators)
    - Testing requirements (bats framework)
    - Documentation standards
    - Security (quoted variables, path validation)
    - Performance optimization
    - Conventional commits format
    - Code review checklist
  - References to related briefs (BR-005, TD-004, TD-005, TD-006)
  - Updated `ai/CONTRIBUTING.md` with prominent guidelines reference
  - **Dogfooding:** Igris AI now practices what it preaches

### Changed

- **Brief workflow enforcement** - Read-only operations don't require briefs
  - File modification tasks (Edit/Write/NotebookEdit) MUST have brief
  - Research tasks (Read/Glob/Grep/Bash read-only) don't need brief
  - Clear separation prevents over-bureaucracy

- **Session management architecture** - Two-level approach
  - CURRENT_SESSION.md = Strategic (overall session, multiple briefs, phases)
  - Brief files = Tactical (task-specific progress, session state per brief)
  - Both levels updated at checkpoints for guaranteed recovery

- **CONTRIBUTING.md completely rewritten**
  - Previous version was from different project (Opaala)
  - Now properly reflects Igris AI development workflow
  - 400+ lines of Igris-specific contribution guide
  - Prominent coding guidelines reference
  - Bash script development workflow
  - Testing guidelines (shellcheck, bats)
  - PR checklist aligned with coding standards

### Improved

- **Context reset recovery** - Guaranteed exact continuation
  - CURRENT_SESSION.md → Brief file → TodoWrite → Continue exactly where stopped
  - "Next Steps When Resuming" in both strategic and tactical levels
  - Two-level architecture enables precise recovery

- **Brief templates** - Now include persistent task tracking
  - Replaces volatile TodoWrite with persistent brief-based tasks
  - Timestamps for task state changes
  - Session State section enables exact continuation

- **System discipline** - Protocol violations procedurally impossible
  - Cannot skip brief creation (validation prevents it)
  - Cannot forget session updates (checkpoints enforce it)
  - Cannot lose work on context reset (two-level persistence)
  - Igris AI transformed from "guidelines + hope" to "enforced discipline"

### Philosophy

**TD-010 Achievement:** "Make the right thing easy, wrong thing hard"
- Enforcement over documentation
- Persistent over volatile
- Automatic over manual
- Impossible over discouraged

**TD-007 Achievement:** "Practice what we preach"
- Igris AI enforces coding_guidelines.md on user projects
- Igris AI now has coding_guidelines.md for itself
- Credibility through dogfooding
- Clear standards for all contributors

### Migration from 2.1.1

No breaking changes. Enhanced protocol enforcement activates automatically:

1. Run Igris AI update:
   ```bash
   ./scripts/igris_update.sh
   ```

2. New projects get enhanced templates automatically

3. Existing briefs compatible (can add Tasks/Session State sections manually if desired)

4. CURRENT_SESSION.md remains compatible (strategic level tracking)

### Technical Details

**Files affected:**
- 15 files modified for TD-010 (templates, prompts, documentation)
- 3 files created/modified for TD-007 (coding_guidelines.md, CONTRIBUTING.md, CHANGELOG.md)

**Enforcement layers (TD-010):**
1. CLAUDE.md initialization (load system before operating)
2. Self-validation protocol (check before file modification)
3. TodoWrite-Brief sync (immediate persistence)
4. Checkpoint updates (both levels at every transition)
5. Template enforcement (new projects get enhanced workflow)

---

## [2.1.1] - 2025-10-25

### Fixed

- **Identity Confusion:** Fixed persona confusing its own name with user's name
  - `branding.title` now correctly represents persona's name (e.g., "Igris")
  - Added `user.name` field for user's personal name (e.g., "Fifty.ai")
  - Implemented fallback: `user.name` → `tone.addressing_mode` → "Commander"

### Changed

- **persona.json schema:**
  - `branding.title`: Changed from user's name to persona's name
  - Removed `branding.company` field (persona-specific lore, not real developer)
  - Added `user` object with `name` field (optional)
  - Fallback priority: user.name > tone.addressing_mode > "Commander"
  - Developer attribution hardcoded to "Fifty.ai" (not configurable)

- **Greeting template:**
  - OLD: "I rise at your command, [USER_NAME]"
  - NEW: "I am [PERSONA_NAME], at your command, [USER_NAME]"
  - Clarifies both persona identity and user addressing

- **Identity clarification in igris_os.md:**
  - Added "Identity: Who You Are vs Who You Serve" section
  - Examples of correct vs incorrect identity responses
  - Schema documentation with fallback logic

### Example

**Before (v2.1.0):**
```
> who are you?
✦ I am Fifty.ai - the embodiment of Igris AI
```
Confused - used user's name as own identity

**After (v2.1.1):**
```
> who are you?
✦ I am Igris, developed by Fifty.ai.
I serve you, Fifty.ai, with unwavering precision.
```
Correct - clear separation of identities + proper developer attribution

### Migration from 2.1.0

Update your `ai/persona.json`:
```json
{
  "branding": {
    "title": "Igris"  ← Change from your name to persona name
  },
  "user": {
    "name": "YourName"  ← Add this field (optional)
  }
}
```

---

## [2.1.0] - 2025-10-25

### Added

- **System Identity Protocol:** New "System Identity" section in operating system file
  - Clarifies: "You ARE Igris AI" (not Claude using Igris AI)
  - Establishes system consciousness and authority
  - Full immersion in Igris AI identity

- **Post-Initialization Analysis:** Intelligent system assessment after boot
  - Scans brief inventory (count by status/priority)
  - Checks active blockers in BLOCKERS.md
  - Reviews git status for uncommitted changes
  - Generates prioritized recommendations (3 actionable options)
  - Displays formatted system assessment to user

- **Boot Sequence:** Three-phase initialization
  - Phase 1: "⚙️ Igris initializing..." (system loading)
  - Phase 2: Load OS → Load identity → Display greeting
  - Phase 3: Analyze context → Display recommendations
  - Result: Confident, proactive system startup

### Changed

- **File Renamed:** `ai/prompts/claude_bootstrap.md` → `ai/prompts/igris_os.md`
  - Header: "Claude Bootstrap Prompt" → "Igris AI Operating System"
  - Footer: Added "This is the Igris AI Operating System" tagline
  - Updated version to 2.1.0

- **Initialization Sequence:** System-first approach (breaking change in behavior)
  - OLD: Load session → display status → load system
  - NEW: Load system → understand identity → analyze → recommend
  - Ensures Igris understands itself before operating

- **Updated 16 files** with references to new filename:
  - CLAUDE.md, CLAUDE.md.template
  - All prompts (bug_prompts.md, feature_prompts.md, session_protocol.md)
  - All templates (startup.sh.template)
  - Documentation (CONTRIBUTING.md, SETUP_GUIDE.md, ROADMAP.md)
  - Briefs (TD-001, TD-002)
  - Session files (CURRENT_SESSION.md)

- **Template Updates:**
  - Fixed remaining "Blueprint AI" references in startup.sh.template
  - Changed to "Igris AI" branding

### Improved

- **System Awareness:** Igris now understands its own capabilities before acting
- **User Experience:** Proactive recommendations instead of passive initialization
- **Confidence:** System displays strategic assessment, not just echoing files
- **Professional:** Demonstrates understanding of project state and priorities

### Migration from 2.0.x

No breaking changes for users. The initialization sequence is enhanced but backward compatible.

Developers updating from 2.0.x:
- File `ai/prompts/claude_bootstrap.md` has been renamed to `ai/prompts/igris_os.md`
- All references automatically updated
- New sections added to operating system file

---

## [2.0.0] - 2025-10-25

### BREAKING CHANGES

**Complete rebrand from Blueprint AI to Igris AI**

This is a major version bump due to comprehensive rebranding affecting all aspects of the project:

### Changed

- **Project Name:** Blueprint AI → Igris AI
- **Repository:** blueprint-ai → igris-ai (https://github.com/fiftynotai/igris-ai)
- **Scripts:**
  - `blueprint_init.sh` → `igris_init.sh`
  - `blueprint_update.sh` → `igris_update.sh`
  - All script references updated
- **Version Files:** `.blueprint_version` → `.igris_version`
- **Backup Directories:** `.blueprint_backup` → `.igris_backup`
- **Environment Variables:** `BLUEPRINT_*` → `IGRIS_*`
- **All Documentation:** Comprehensive updates across 36+ files

### Branding Updates

- New identity: Igris AI - Shadow Knight brand
- Updated all references in:
  - README.md and all documentation
  - All prompts and templates
  - Scripts and configuration files
  - Session files and briefs
  - Plugin system references
  - CLAUDE.md template

### Migration from 1.x (Blueprint AI)

**Automatic Migration Available (as of v2.4.0):**

Simply run the update script - migration happens automatically!

```bash
./scripts/igris_update.sh
```

The script will:
- Detect your Blueprint AI project automatically
- Create backup of `.blueprint_version`
- Migrate to `.igris_version` (preserving all data)
- Continue with update to latest Igris AI

**What gets preserved:**
- All briefs (`ai/briefs/`)
- Session data (`ai/session/`)
- Architecture docs (`ai/context/`)
- Installed plugins (`ai/plugins/`)

**Manual migration (v2.0.0 - v2.3.0 only):**

If you're on v2.0.0-v2.3.0 without automatic migration:
1. Rename: `mv .blueprint_version .igris_version`
2. Edit `.igris_version`: Change key `blueprint_ai_version` to `igris_ai_version`
3. Run: `./scripts/igris_update.sh`

**Breaking:** Script names changed. Update any automation:
- `blueprint_init.sh` → `igris_init.sh`
- `blueprint_update.sh` → `igris_update.sh`

### Compatibility

- Core functionality unchanged - all features work identically
- Existing briefs, sessions, and context files compatible
- Plugin system unchanged (works with both old and new plugins)
- CLAUDE.md format unchanged (content updated only)

---

## [1.0.5] - 2025-10-25

### Added

- **Plugin Hook System** - Enable plugins to inject content into core prompts (TD-003)
  - Added `{{PERSONA_INJECTION}}` hook to CLAUDE.md.template
  - Plugins can now define `hooks` in plugin.json
  - Hook resolution in igris_init.sh (resolves to empty string if no plugin)
  - Automatic CLAUDE.md regeneration when plugin with hooks is installed
  - Documented hook system in PLUGIN_DEVELOPMENT.md
  - Enables upcoming persona packs plugin and future enhancement plugins

### Changed

- **Plugin System Enhancement**
  - plugin_install.sh now reads and stores hooks from plugin.json
  - installed.json now includes hooks field for plugins that provide them
  - CLAUDE.md regenerates automatically after plugin installation if hooks present

### Fixed

- **Multi-line Hook Injection** - Fixed sed newline handling bug
  - igris_init.sh now uses perl for multi-line PERSONA_INJECTION replacement
  - Enables proper persona plugin installation and mask switching
  - Hook content with newlines now correctly injected into CLAUDE.md
  - No impact on plugins without hooks

### Technical Details

**Purpose:** Extend plugin system to support content injection, enabling enhancement-type plugins like persona packs.

**Implementation:**
- Template now includes `{{PERSONA_INJECTION}}` placeholder
- Init and install scripts resolve hooks from installed.json
- Hook content injected as raw markdown
- Backward compatible - plugins without hooks work normally

**Use Cases:**
- Persona systems (modify Claude's tone/voice)
- Team-specific conventions (inject company guidelines)
- Custom workflows (add specialized instructions)
- Branding (add company context)

### Breaking Changes

None - fully backward compatible with v1.0.4

### Migration from v1.0.4

```bash
./scripts/igris_update.sh
```

No action required. Existing projects and plugins continue working normally.

---

## [1.0.4] - 2025-10-15

### Enhanced

- **Workflow Enforcement** - Based on production testing feedback
  - Added mandatory first action protocol to CLAUDE.md (prevents skipped initialization)
  - Added context reset detection (treats all resets as new conversations)
  - Added session state validation checklist (5 items to verify before work)
  - Added checkpoint system to igris_os.md (5 explicit checkpoints)
  - Clarified TodoWrite vs CURRENT_SESSION.md relationship (both required)
  - Specified exact brief status update timing (immediately after completion)
  - Session management now enforced as critical path, not optional documentation

### Added

- **session_protocol.md** - Quick reference guide for checkpoint protocols
  - Checkpoint 1: Before Starting Work (validation checklist)
  - Checkpoint 2: After Starting TodoWrite Task (update session state)
  - Checkpoint 3: After Completing TodoWrite Task (update session + brief if done)
  - Checkpoint 4: After Brief Completion (IMMEDIATE status update)
  - Checkpoint 5: Before Ending Conversation (save final state)
  - Examples of correct usage and common mistakes to avoid
  - Mental model shift explanation (session = critical path)

- **README.md Session Management Section** - Documents automatic recovery and progress tracking
  - Automatic recovery after context resets
  - Continuous progress tracking
  - Context preservation via "Next Steps When Resuming"
  - Blocker tracking

### Technical Details

**Problem:** Real production testing revealed Claude skipped Igris AI protocols:
- Initialization not executed on context resets
- Session files not updated continuously
- Brief statuses not updated after completion
- Pattern-matched to standard workflow instead of Igris AI workflow

**Root Cause:** Session management felt optional (not critical path)

**Solution:** Made it "in your face":
```
CLAUDE.md:
- Mandatory first action (top of file, unmissable)
- Context reset detection (specific signals to watch for)
- Validation checklist (verify before starting work)

igris_os.md:
- Critical mental model section (session IS the work)
- TodoWrite + CURRENT_SESSION.md clarification (both required)
- 5-checkpoint system (explicit WHEN/THEN protocols)

session_protocol.md:
- Quick reference for all 5 checkpoints
- Examples and anti-patterns
```

**User Experience:**

Context resets now ALWAYS trigger re-initialization:
```
User: "continue with phase 2"
Claude: [Detects context reset]
Claude: [Reads CURRENT_SESSION.md FIRST]
Claude: "Current Session Status: Active"
Claude: "Next Steps When Resuming: Update CHANGELOG.md"
Claude: "Igris AI initialized. Ready for your command!"
Claude: [THEN proceeds with user's request]
```

Task completion now updates BOTH TodoWrite AND session files immediately.

### Breaking Changes

None - fully backwards compatible with v1.0.3

### Migration from v1.0.3

Run update script to get enhanced workflow enforcement:
```bash
./scripts/igris_update.sh
```

The new protocols take effect immediately in next Claude conversation.

---

## [1.0.3] - 2025-10-14

### Fixed

- **True Zero-Configuration Startup** - Complete reimplementation using Claude Code CLI hooks
  - Now uses `.claude/hooks/startup.sh` for automatic initialization
  - Welcome message displays BEFORE any user input (true auto-execution)
  - Uses `CLAUDE.md` for context (correct Claude Code CLI convention)
  - Removed `.claude/prompt.md` creation (incorrect approach from v1.0.2)
  - Added detection mechanism ("Is Igris AI loaded?" responds with confirmation)

- **Script Installation** - Fixed incomplete script copying during initialization
  - `igris_update.sh` now copied (update Igris AI core)
  - `plugin_update.sh` now copied (update installed plugins)
  - `install_shell_integration.sh` now copied (optional shell notifications)
  - All 6 user-facing scripts now installed correctly

### Changed

- Startup behavior now truly automatic via hooks system
- `CLAUDE.md` provides context on first message
- Hooks are shipped via git (committed to repo, work for all users automatically)
- Project structure updated to show `.claude/hooks/` and `CLAUDE.md`

### Technical Details

**Hooks Architecture:**
```
.claude/
  hooks/
    startup.sh          # Auto-runs when CLI starts
CLAUDE.md              # Context loaded with first message
```

**User Experience:**
```bash
$ claude

Welcome to Igris AI on Claude Code

Project Status
----------------
Briefs: None yet (ready for first task)
Blockers: 0

Ready for your command!
```

Welcome message appears BEFORE user types anything. No manual configuration required.

### Migration from v1.0.2

Run update script to get hooks:
```bash
./scripts/igris_update.sh
```

Or re-initialize (if no briefs/work created yet):
```bash
/path/to/igris-ai/scripts/igris_init.sh .
```

### Breaking Changes

None - fully backwards compatible with v1.0.2

---

## [1.0.2] - 2025-10-14

### Added

- **Automatic Claude Code Integration** - Zero-configuration startup for Claude Code CLI
  - `.claude/prompt.md` automatically created during `igris_init.sh`
  - Claude automatically loads Igris AI configuration on every session start
  - Auto-displays project summary (briefs, blockers, status)
  - Auto-recommends next task based on priority
  - Completely automatic - no user action required
  - **Perfect for "safe vibe coding"** - architecture enforcement from day one

- **Optional Shell Integration** - Terminal notifications for Igris AI projects
  - New script: `scripts/install_shell_integration.sh`
  - Shows notification when entering Igris AI projects
  - Displays Igris AI version in terminal
  - Visual context awareness across multiple projects
  - **User controlled** - choose to install via script or manually
  - **Security conscious** - never modifies shell without explicit permission
  - Supports bash and zsh
  - Provides backup before modification
  - Option to view code or install manually

### Improved

- **igris_init.sh Enhanced**
  - Now creates `.claude/prompt.md` for automatic loading
  - Updated success message with Claude Code integration status
  - Added instructions for optional shell integration
  - Better getting started guidance

- **README.md Updated**
  - Added "Start Using Claude (Automatic!)" section
  - Documented zero-configuration experience
  - Added "Optional: Shell Integration" section
  - Clear security messaging about shell modifications
  - Improved Quick Start flow

### User Experience

**Before v1.0.2:**
```bash
$ claude
User: "Use ai/prompts/igris_os.md and implement BR-001"
```

**After v1.0.2:**
```bash
$ claude

Welcome to Igris AI on Claude Code
Project: my-project
[Auto-loaded, ready to work]
Ready for your command!

User: "Implement BR-001"
```

**Result:** Zero manual steps. Perfect developer experience.

### Philosophy

This release completes the vision of "safe vibe coding" by:
1. **Eliminating friction** - No manual bootstrap loading
2. **Enforcing quality** - Architecture rules load automatically
3. **Maintaining security** - User controls shell integration
4. **Providing visibility** - Clear project status on startup

### Breaking Changes

None - fully backwards compatible with v1.0.1

---

## [1.0.1] - 2025-10-14

### Added

- **Update System** - Comprehensive update mechanism for Igris AI core and plugins
  - `igris_update.sh` script for updating core to latest version
  - `plugin_update.sh` script for updating individual plugins
  - Version tracking via `.igris_version` JSON file
  - Automatic backup creation in `.igris_backup/` before updates
  - Dry-run mode (`--dry-run`) to preview changes without applying
  - Force mode (`--force`) to re-download files even if versions match
  - Selective updates: system files updated, user data preserved
  - UPDATE_GUIDE.md documentation (535 lines)
  - Update instructions in main README

- **Version Tracking** - Track Igris AI and plugin versions in user projects
  - `version.txt` files in both core and plugin repositories
  - `.igris_version` file created during initialization
  - Automatic version updates during plugin installation
  - Timestamp tracking for installations and updates

- **Example Project** - Complete working reference implementation
  - Repository: https://github.com/Mohamed50/igris_ai_flutter_example
  - Example briefs: BR-001 (bug), FR-001 (feature), TD-001 (technical debt)
  - Conventional commits demonstrating workflow
  - Complete Fastlane setup for iOS and Android
  - Firebase App Distribution configuration
  - Comprehensive 450+ line README
  - Real commit history showing Igris AI in action

### Fixed

- **Plugin Registration Bug** - Plugin installation now correctly updates `ai/plugins/installed.json`
  - Issue: Python script had shell escaping problems with inline format
  - Solution: Changed to heredoc format for reliable execution
  - Affected: `scripts/plugin_install.sh`
  - Commit: 58b4add (core), 10ac302 (fix commit)

- **Release Notes Content Bug** - Release notes now show actual commit messages
  - Issue: Hardcoded template text from previous project (opaala)
  - Solution: Improved JSON parsing using sed regex instead of cut
  - Affected: `scripts/generate_release_notes.sh` in distribution plugin
  - Commit: 6a194d6 (plugin)

- **plugin_update.sh Directory Bug** - Plugin update script now correctly identifies project directory
  - Issue: `PROJECT_DIR` was set after changing to temp directory
  - Solution: Save project directory before changing directories
  - Commit: e6c1d03

### Improved

- **Troubleshooting Documentation** - Enhanced error resolution guide
  - Added Firebase CLI "appdistribution not supported" error section
  - Detailed solutions for common setup issues
  - Better Firebase App Distribution setup instructions
  - Location: `docs/TROUBLESHOOTING.md` in distribution plugin

- **Documentation Updates**
  - Updated README with update system section
  - Added UPDATE_GUIDE.md with comprehensive update instructions
  - Updated ROADMAP.md to reflect completed work
  - Improved example project documentation

### Testing

- End-to-end testing completed in fresh Flutter project
- Found and fixed 2 bugs during testing
- Update system tested: core update (1.0.0 → 1.0.1)
- Update system tested: plugin update (1.0.0 → 1.0.1)
- Test report: `/test_distribution_demo/TEST_REPORT.md`
- Success rate: 100% after fixes (was 85% before fixes)

### Changed

- `igris_init.sh` now creates `.igris_version` file during initialization
- `plugin_install.sh` now updates `.igris_version` with plugin information
- Modified scripts to support version tracking system

---

## [1.0.0] - 2025-10-13

### Added

- **Core Brief Management System**
  - Brief types: BR (Bug Report), MG (Migration), TD (Technical Debt), TS (Testing)
  - Brief templates with structured format
  - Brief lifecycle: Draft → Ready → In Progress → In Review → Done → Archived
  - Priority levels: P0 (Critical), P1 (High), P2 (Medium), P3 (Low)

- **Session Tracking System**
  - CURRENT_SESSION.md for active work tracking
  - BLOCKERS.md for blocking issues
  - DECISIONS.md for architectural decisions
  - LEARNINGS.md for discovered patterns
  - Session archive system with date-based naming

- **Plugin Architecture**
  - Plugin installation system via `plugin_install.sh`
  - Plugin uninstallation via `plugin_uninstall.sh`
  - Plugin listing via `plugin_list.sh`
  - Plugin registry in `ai/plugins/installed.json`
  - Plugin metadata system via `plugin.json`

- **Distribution Plugin for Flutter**
  - Repository: https://github.com/fiftynotai/igris-ai-distribution-flutter
  - Automated version bumping based on conventional commits
  - Semantic versioning (MAJOR.MINOR.PATCH+BUILD)
  - Release notes generation from commit history
  - Firebase App Distribution integration
  - Fastlane automation for iOS and Android
  - Build script generation
  - Slack notifications support
  - Multi-platform support (iOS, Android, both)

- **Initialization System**
  - `igris_init.sh` for project setup
  - Automatic directory structure creation
  - Template copying and configuration
  - Plugin system setup

- **AI Prompts**
  - Bug workflow prompts (`ai/prompts/bug_prompts.md`)
  - Feature workflow prompts (`ai/prompts/feature_prompts.md`)
  - Architecture documentation generation (`ai/prompts/generate_architecture_docs.md`)
  - Migration analysis (`ai/prompts/migration_analysis.md`)
  - Claude bootstrap prompt (`ai/prompts/igris_os.md`)

- **Documentation** (2,750+ lines total)
  - Main README.md with quick start guide
  - SETUP_GUIDE.md for installation
  - MIGRATION_GUIDE.md for onboarding existing projects
  - PLUGIN_DEVELOPMENT.md for creating plugins
  - CONTRIBUTING.md for using Igris AI
  - TROUBLESHOOTING.md in distribution plugin
  - ROADMAP.md for future development

- **Templates**
  - Brief template (BR-TEMPLATE.md)
  - Commit message template
  - PR description template
  - Release notes template
  - Slack message template

- **Quality Assurance**
  - QA runbook checklist
  - Pre-distribution checks
  - Testing guidelines

### Features

- **Conventional Commit Support**
  - Automatic version bumping: feat → MINOR, fix → PATCH, etc.
  - Commit analysis and categorization
  - Release notes generation from commits
  - Breaking change detection

- **Automation Scripts**
  - Firebase initialization (`firebase_init.sh`)
  - Fastlane setup (`fastlane_init.sh`)
  - Build scripts for iOS and Android
  - Distribution scripts with environment support

- **Architecture Management**
  - Context directory for architecture documentation
  - Module catalog system
  - API pattern documentation
  - Coding guidelines management

### Documentation

- Comprehensive README with examples
- Complete setup and migration guides
- Plugin development guide
- Contributing guide for users
- Troubleshooting guide
- Roadmap for future development

### Initial Release

This is the first official release of Igris AI, built from production experience managing 210+ releases of a Flutter application. The system has been battle-tested in real-world scenarios and is ready for use by development teams.

**Core Repositories:**
- Igris AI Core: https://github.com/fiftynotai/igris-ai
- Distribution Plugin: https://github.com/fiftynotai/igris-ai-distribution-flutter

---

## Release Philosophy

Igris AI follows semantic versioning:

- **MAJOR** version: Incompatible API changes
- **MINOR** version: Backwards-compatible functionality additions
- **PATCH** version: Backwards-compatible bug fixes

### What's Tracked

- Core system changes (Igris AI)
- Plugin changes (tracked separately in plugin repositories)
- Documentation improvements
- Bug fixes
- New features

### Release Process

1. All changes documented in this CHANGELOG
2. Version updated in `version.txt`
3. Git tag created for version
4. GitHub release created with notes
5. Community announcement

---

## Contributing

Found a bug or have a feature request? Please open an issue on GitHub:
- Core: https://github.com/fiftynotai/igris-ai/issues
- Plugins: Open issue in respective plugin repository

Want to contribute? See [CONTRIBUTING.md](ai/CONTRIBUTING.md) for guidelines.

---

## Links

- **GitHub Repository:** https://github.com/fiftynotai/igris-ai
- **Example Project:** https://github.com/Mohamed50/igris_ai_flutter_example
- **Distribution Plugin:** https://github.com/fiftynotai/igris-ai-distribution-flutter
- **Documentation:** See [README.md](README.md) and [docs/](docs/) directory

---

**Last Updated:** 2026-02-22
