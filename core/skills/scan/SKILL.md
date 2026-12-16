---
name: scan
tier: essential
description: Show system status report - briefs, session, blockers, git status
disable-model-invocation: false
allowed-tools:
  - Read
  - Grep
  - Glob
  - Bash
  - mcp__igris-brain__igris_project_status
  - mcp__igris-brain__igris_brief_dashboard
  - mcp__igris-brain__igris_goal_list
  - mcp__igris-brain__igris_goal_progress
  - mcp__igris-brain__igris_suggestion_list
  - mcp__igris-brain__igris_event_log
  - mcp__igris-brain__igris_session_file_get
  - mcp__igris-brain__igris_session_file_list
  - mcp__igris-brain__igris_instance_list
triggers:
  - "SCAN"
  - "REPORT"
  - "show status"
  - "show brief status"
  - "show bug status report"
  - "show feature status report"
  - "brief overview"
---

# SCAN - System Status Report

Display comprehensive status of the Igris AI system.

## Arguments

`$ARGUMENTS` can optionally filter results:
- Empty: Full status report
- `P0` or `P1`: Filter by priority
- `bugs` or `features`: Filter by type
- `--suggestions`: Append a "Subconscious Suggestions" section (FR-106) below the regular report
- `--yield`: Append a "Cognition Yield" table (TD-423) under the Cognition Roster — per-instance produced/judged/kept with every denominator named

## Execution

### 1. Load Session State

Read the per-instance session file for:
- Current session mode (Active/REST MODE)
- Active briefs
- Resume point

`/scan` may run *before* this harness's `/boot` (the operator just opens a terminal and types `SCAN`), so resolve the file gracefully:

1. If a `**Instance ID:**` is discoverable for this harness, read `~/.igris/projects/{project}/session/instances/<instance_id>.md`.
2. Otherwise, call `igris_session_file_list` with `project=<slug>` (no `state` filter) to enumerate all session files, and read the one with the most-recent `updated_at`.
3. If no session file exists at all, treat the session as "no session" and render the `### Session` block with `Mode: None` / `Active Brief: None` — do NOT error.

`/scan` is read-only and must NEVER error if no session file exists. Degrade gracefully in every branch.

### 1.5. Active Instances

Call `igris_instance_list` with `status='active'` to surface the live instance registry (Lock 1: the registry is the source of liveness). Render a compact table — this feeds the `### Active Instances` block in §6:

```
### Active Instances
| Instance | Project | Current Brief | Last Active |
|----------|---------|---------------|-------------|
| a1b2c3d4 | igris-ai | FR-132 | 2026-05-18 14:22 |
| e5f6g7h8 | other-app | BR-009 | 2026-05-18 13:50 |
```

Show the short form of each `instance_id` (first 8 chars). If `igris_instance_list` is unavailable (older brain) or returns no rows, omit the section entirely. Do NOT block `/scan`.

### 2. Scan Briefs

Call `igris_brief_dashboard` with `project` and `summary_only=true`, fallback to cache glob at `~/.igris/projects/{project}/briefs/` (exclude templates):
- The dashboard returns aggregate counts by status and priority — no need to fetch individual briefs
- Apply filter if `$ARGUMENTS` provided (e.g., pass `status` parameter for status filter)
- Build-state is read here from the canonical `igris_brief_dashboard`/`brief_status` source — NEVER inferred from plan docs (plans are pre-build INTENT, not state; #811). Scope: this governs only the source of truth for build-state, not whether to read plans — plans stay valid input for design/intent/rationale. See `docs/architecture/brief-state-source-of-truth.md`.

### 2.5. Scan Goals (FR-110)

Call `igris_goal_list` with `project` and `status='active'` to list active goals for the current project. Then for each returned goal, call `igris_goal_progress` to compute completion. Render a compact table with text-progress bars:

```
### Goals (Active)
| Goal | Outcome | Deadline | Progress |
|------|---------|----------|----------|
| GL-003 "Ship v6.1" | shipped | 2026-05-01 | [########--] 7/8 |
| GL-001 "Compliance audit" | audited | 2026-05-12 | [##--------] 1/5 |
```

Progress bar conventions:
- 10 cells; fill ratio = round(completion_pct * 10)
- When `completion_pct` is `null` (no serving briefs), render `[----------] 0/0` with a faded/dimmed style
- Cap rendered table at 10 active goals; if more exist, append `(+N more — use /ops for full view)`

If no active goals exist, omit the section entirely.

If the goal tools are unavailable (older brain), skip the section silently.

### 3. Check Blockers

Read `~/.igris/projects/{project}/session/BLOCKERS.md`:
- Count active blockers (not in Resolved section)
- Flag critical blockers

### 4. Agent Roster

Discover the agent roster from the harness-agnostic canonical sources — never hand-list the agents, and never count the per-harness agent directory (it is adapter-owned, so reading it would couple the report to one harness's projection).

Two discovered sources, used together:

1. **Roster membership** — the `## Agent roster` table in `~/.igris/core/os/INDEX.md` is the live set of registered agents (the same source the report has always used for the agent *count*). The INDEX is regenerated by `gen_os_index.sh` scanning each agent's frontmatter, so `igris add agent` / `igris remove agent` keep it current.
2. **Role + tier per agent** — `~/.igris/core/agents/manifest.yaml` carries a `tier` and a `role` for each agent under its `agents:` list. This is the canonical agent registry; render `role`/`tier` straight from it (do NOT infer or invent them).

Build the roster by reading the `manifest.yaml` `agents:` entries (each has `name`, `tier`, `role`) and rendering one row per agent. The os/ INDEX agent roster confirms membership/count; the manifest supplies the role + tier columns. Order rows by ascending `tier`, then by manifest order within a tier.

Do NOT add a "status", "state", or "invocation" column — there is no per-agent status field anywhere in the system (a disabled/enabled marker is not read by the compiler, drift engine, or delegation), so a status column would be fabricated. The roster shows only what is genuinely discoverable: agent → role → tier.

**Fallbacks (degrade gracefully, in order):**
- If `manifest.yaml` is unreadable but the os/ INDEX agent roster exists, render a name-only roster (one column) from that roster plus the total count — omit the role/tier columns rather than invent them.
- If neither source exists, glob `~/.igris/core/agents/*.md` and render a name-only roster from the filenames, or render the `### Agents` count line alone.
- This section must NEVER error or block `/scan`.

### 5. Git Status

Run: `git status --short`

### 5.5. Query Brain Stats (Optional)

If the `igris-brain` MCP server is available:
- Call `igris_project_status` for the current project slug
- Get learning count, error count, recent metrics

If brain MCP is not available, skip this step silently. No errors, no warnings.

### 6. Display Report

Format as:

```
## System Status Report

### Session
- Mode: [Active | REST MODE | None]
- Active Brief: [ID or None]
- Resume Point: [description]

### Active Instances
[The §1.5 table — or omit if no active instances / tool unavailable]

### Briefs Inventory
| Status | Count |
|--------|-------|
| Ready | X |
| In Progress | X |
| Done | X |
| Draft | X |

[If filtered: "Showing: P0 only" or "Showing: bugs only"]

### Priority Distribution
- P0 (Critical): X briefs
- P1 (High): X briefs
- P2 (Medium): X briefs
- P3 (Low): X briefs

### Agents
X agents registered (Y skills available)

| Agent | Role | Tier |
|-------|------|------|
| architect | Implementation planning | 1 |
| forger | Code implementation | 1 |
| sentinel | Test execution | 1 |
| warden | Code review + security | 1 |
| mender | Error recovery | 3 |
| seeker | Codebase research | 4 |
| sage | Flutter MVVM + Actions architecture | 5 |

(The table is DISCOVERED from `core/agents/manifest.yaml` per §4 — the rows above are an illustration of the current registry, not a hand-maintained list. If the manifest is unreadable, render a name-only roster from the os/ INDEX agent roster; if neither exists, render only the count line above.)

### Blockers
[None | X active (Y critical)]

### Git Status
[Clean | X uncommitted files]

### Brain (if connected)
- Learnings: X (Y global)
- Errors cataloged: Z
- Cross-project patterns: N available
- Last brain sync: [timestamp]

### Context Docs
[The §6.8 table/nudge — or omit if the primitive is unavailable]

### Harness Drift
[The §6.7 line — or omit if the guard / manifest is absent]

### Not Integrated
[The §6.12 rows — or omit when every close it could check is on the integration branch]

### Recommendations
1. [Primary recommendation]
2. [Secondary recommendation]
```

### 6.5. Cognition Roster + Subconscious Suggestions (FR-106 / TD-327)

> **TD-102 / FR-118 / FR-191 (V7.1):** This entire section is gated behind the
> `cognition.subconscious.enabled` config flag (default `false`). FR-118 SHIPPED the
> LLM-driven replacement: the subconscious is now a cognition instance
> (digest → isolated LLM call → open-typed suggestions); the old rule engine
> (`stalled`/`gap`/`conflict`/`pattern` detectors) was deleted. The section
> stays silent until `cognition.subconscious.enabled` is flipped to `true`.

The SUGGESTIONS TABLE below is rendered ONLY when ALL of the following are true:
1. The `subconscious` entry of the `igris cognition health` digest (see the
   Cognition Roster sub-section below) has `enabled: true`. That field is the
   resolution of the instance's OWN declared `gate_keys` — read it from the
   digest rather than re-reading `~/.igris/config.json`, so a gate that moves
   brain-side sweeps itself. An absent entry or a `degraded` digest = `false`.
2. `$ARGUMENTS` contains the literal token `--suggestions`.

If either gate fails, skip the suggestions table silently — render nothing, do
not call any suggestion MCP tools. **The Cognition Roster sub-section below is
NOT gated by either condition**: it renders whenever `/scan` runs, because the
whole point of TD-327 is that a disabled or silent instance is exactly the thing
an operator needs to see.

If both gates pass and the `igris-brain` MCP is available:

1. Call `igris_suggestion_list` with:
   - `status` = `'pending'`
   - `project_slug` = current project slug
   - `limit` = `1000` (handler caps at this value; >1000 pending is a degenerate state)
2. Group the returned suggestions by **`source_instance`** — the PRODUCER that
   wrote the row (`subconscious`, `synapse`, `janitor`, `arbiter`, `curator`,
   `cartographer`). Do NOT group by `source_module`: it is OPEN post-FR-118 (the
   LLM names the kind, `type_inferred=1`) and one producer has used 195 distinct
   values (TD-437's audit, 2026-09-01), so grouping by it renders 195 sections
   where there are six producer values written by eight sites. Rows written
   before the producer column existed carry no `source_instance`; group those
   under `Unattributed`. Sort the groups by their highest-priority member, then
   alphabetically. Within each group the handler already returns rows ordered
   by `priority` (high > medium > low) then `created_at` DESC, so client-side
   iteration preserves that order.
3. Render each non-empty group as its own subsection (heading = the
   `source_instance` string, title-cased). Render `source_module` as a
   per-row sub-label in the `Kind` column, not as a heading. Empty groups are
   omitted entirely. If the global `total` is `0`, render the single line
   `No pending suggestions.` and skip every subsection.
4. When a row's `seen_count` is greater than 1, append `(seen Nx)` to its title.
   A finding the brain has re-derived on many runs is a PRIORITY signal, not N
   rows — that is the whole of TD-440 — so the count is the thing worth showing.

#### Render template

```
## Suggestions ({total} pending)

### Subconscious (N)
| ID | Priority | Kind | Title | Project |
|----|----------|------|-------|---------|
| 12 | high     | stalled_brief | TD-005 stalled in In Progress for 35 days (seen 6x) | igris-ai |
| 19 | medium   | abandoned_project | Project "old-app" has been quiet for 95 days | old-app |

### Synapse (N)
| ID | Priority | Kind | Title |
|----|----------|------|-------|
| 47 | low      | edge_inference | Edge: learning #112 derived_from #389 |

### Janitor (N)
| ID | Priority | Kind | Title |
|----|----------|------|-------|
| 51 | low      | near_dupe | Two near-duplicate learnings in igris-ai |

### Unattributed (N)
| ID | Priority | Kind | Title |
|----|----------|------|-------|
| 3  | medium   | pattern | Pattern: brief activity skews toward Monday in igris-ai |
```

If `total` exceeds 1000 (the handler ceiling), append the trailing line:
`(+N more — use igris_suggestion_list for full pagination)`.

End the section with the action hint:
`Use igris_suggestion_dismiss <id> --reason "..." to silence noisy suggestions.`

If `igris-brain` MCP is unavailable, render this single line instead:
`Subconscious suggestions unavailable (brain MCP offline).`

#### Cognition roster — every instance, DERIVED (TD-327)

`/scan` is the deliberate-inspection surface, so unlike `/boot` (which prints
only exceptions) this renders the FULL roster: one row per registered cognition
instance, always. That is the brief's "instance health should not require SQL"
target.

Run the deterministic verb. Do NOT read `config.json` and do NOT run SQL here —
the digest already resolves each instance's declared gate keys, reads the local
`event_log` / `schedules` / `schedule_runs`, and scopes every reading to THIS
machine (the TD-080 rationale: `igris_event_log` routes to the REMOTE brain and
would miss local-only runs).

```bash
igris cognition health --json 2>/dev/null || true
```

This replaced a hand-listed pair of embedded `sqlite3` blocks that covered two
of seven instances by name. The roster is now DERIVED from the brain's projected
extractor registry, so an instance added tomorrow renders here with no edit to
this skill — which is exactly the failure the previous version could not catch.

Render every entry of `instances[]`, in the order the digest returns them, under
a `### Cognition Roster` heading:

```
### Cognition Roster
| Instance | Status | Last run (this host) | Gate | Output rows |
|---|---|---|---|---|
| perception | OK | 2026-08-06 20:40 | cognition.perception.enabled | 50 |
| synapse | OK | 2026-08-06 23:01 | cognition.synapse.enabled | 411 |
| janitor | WEDGED | — | cognition.janitor.enabled | 0 |
| arbiter | BLOCKED_UPSTREAM | — | cognition.janitor.enabled | 1 |
| cartographer | DISABLED | — | cognition.janitor.cluster.enabled | 17 |
```

Column rules:
- **Status** — `status` uppercased.
- **Last run (this host)** — `last_run_at` formatted `YYYY-MM-DD HH:MM`, or `—`
  when null. When `last_run_at` is null but `last_run_any_host` is not, render
  `— (other host)`: `event_log` syncs, so a run that succeeded elsewhere must
  never be read as this machine being healthy.
- **Gate** — `disabled_by` when the instance is disabled (it names WHICH of the
  declared `gate_keys` is off, and the two gates on a double-gated instance have
  different remedies); otherwise `gate_keys` joined with ` AND `. Do NOT restate
  the "an absent key means off" convention when explaining a gate: it is false
  for perception, whose `gate_default` is `true`. The digest already resolved
  the key against the instance's declared default — report `enabled`, not your
  own reading of `config.json`.
- **Output rows** — `output_rows`, or `—` when null (the declared output
  expression is not a countable predicate). Hover-equivalent detail lives in the
  entry's `output` string.

Below the table, render each non-`ok` entry's `reason` as its own bullet, then
each entry of `warnings[]` as a bullet. Render nothing extra when both are
empty.

Read the statuses as declared:
- `no_signal` means "silent for at least `event_log_retention_days` days"
  (the brain purges `event_log` on every engine init), **NOT** "never ran".
  Say so when rendering the reason; do not paraphrase it as "never ran".
- `blocked_upstream` names the DRIVER to fix. The blocked instance has no switch
  or schedule of its own — investigating it is investigating the wrong thing.
- `wedged` means the schedule cannot fire because an earlier run never reached a
  terminal status. Report the open run's age; do not clear it from `/scan`.

If the verb is unavailable or the digest is `degraded`, render the single line
`Cognition roster unavailable (<degraded_reason>).` and move on. Do NOT block
`/scan`.

**When `$ARGUMENTS` does NOT contain `--yield`**, render exactly ONE line under
the roster table and nothing else:

```
Per-instance yield: igris cognition yield --json
```

That is the whole unconditional cost of the yield surface. The table below is
opt-in for the same reason the suggestions table is: `/scan` runs every session
and a table nobody asked for is a token tax on all of them.

#### Cognition yield (opt-in, TD-423)

Rendered ONLY when `$ARGUMENTS` contains the literal token `--yield`. The
liveness roster above answers *"is this instance running?"*; this answers
*"is what it produces worth anything?"*.

Run the deterministic verb. Do NOT run SQL here and do NOT compute a rate
yourself — every rate the digest returns already carries its own numerator,
denominator and denominator LABEL, and re-deriving one loses exactly the part
that makes it honest.

```bash
igris cognition yield --json 2>/dev/null || true
```

Render every entry of `instances[]`, in the order the digest returns them, under
a `### Cognition Yield` heading. The list includes derived `(unclaimed:<table>)`
buckets — rows no registered instance claims — and those are rendered like any
other row, because an orphaned population is exactly what an operator needs to
see:

```
### Cognition Yield
| Instance | Produced | Judged | Kept | Keep rate (judged only) | Pending share | Expired |
|---|---|---|---|---|---|---|
| perception | 569 (surviving) | 224 | 223 | 99.6% (of 224 judged) | unmeasured (0 pending) | 345 |
| subconscious | 360 | 360 | 186 | 51.7% (of 360 judged) | unmeasured (0 pending) | 0 |
| synapse | 450 | 450 | 133 | 29.6% (of 450 judged) | unmeasured (0 pending) | 0 |
| janitor | 0 | 0 | 0 | unmeasured (no verdicts) | unmeasured (0 pending) | 0 |
| (unclaimed:suggestions) | 844 | 844 | 2 | 0.2% (of 844 judged) | unmeasured (0 pending) | 0 |
```

Column rules — **every one of them is about not overstating a number**:

- **Every count column obeys the same rule, and it cuts BOTH ways.** Render the
  number, or `—` when the field is `null`. `null` means the reading could not be
  made; it does NOT mean zero and must never render as `0`. The converse binds
  just as hard: a MEASURED `0` renders as `0`, never as `—`, or the table claims
  a reading was unavailable when it was taken and came back empty. The janitor
  row above is that case — it produced nothing, so every count on it is a
  measured zero.
- **Produced** — `produced_rows`. Append ` (surviving)` when
  `produced_is_surviving_count` is true: that channel hard-deletes on a reject
  path, so the count is what SURVIVES, not what the instance ever wrote.
- **Judged** — `judged`. This is `kept + rejected_judged` and it deliberately
  EXCLUDES expired and lapsed rows: nobody looked at those.
- **Kept** — `kept`.
- **Keep rate (judged only)** — `keep_rate_of_judged`. When `value` is `null`
  render `unmeasured (no verdicts)` — **never `0%`**. When it is a number, render
  the percentage AND the denominator: `79.3% (of 29 judged)`. A percentage
  without its denominator is the defect this whole surface exists to fix.
- **Pending share** — `pending_share_of_queue`, same rule: `null` renders
  `unmeasured (0 pending)`, a number renders `28.4% (of 1554 pending)`.
- **Expired** — `expired_not_judged` + `pending_expired`. Rows that LAPSED
  instead of being judged. Never describe these as rejections.

Below the table:

- Render each entry's `unmeasured_reason` as a bullet when `measured` is false.
  An unmeasured instance is a finding about the REVIEW RECORD, not a bad score.
- Render every entry of `warnings[]` as a bullet, verbatim. Those carry the
  standing bounds — what `kept` means on each channel, the 30-day `event_log`
  window, and any auto-apply switch that makes a produced count under-report.
- Render `channels[]` as one line each:
  `<table>: <total_rows> rows — <claimed_rows> claimed, <unclaimed_rows> unclaimed`.
  If `reconciled` is false, say so loudly: the shares above were computed over a
  population that is not the table.

Read the numbers as declared:

- **`unmeasured` is not zero.** An instance with no verdicts has not been scored
  badly; it has not been scored. Do not rank it, do not average it in, and do
  not describe it as underperforming.
- **A keep rate is a JUDGED-SUBSET rate.** It says nothing about the rows nobody
  reviewed, and on a large pending queue that is most of them.
- **An expired row is not a rejection.** Bulk expiry and human judgment write
  different things; the digest separates them and so must the rendering.
- **The judgment-event counts are a LOWER BOUND**, bounded by the 30-day
  `event_log` purge. Never reconcile them against the row-state counts — report
  the divergence if the digest does.

If the verb is unavailable or the digest is `degraded`, render the single line
`Cognition yield unavailable (<degraded_reason>).` and move on.

### 6.6. Perception Engine (TD-074, TD-080)

Surface the latest detached perception extraction run so operators can see
when the LLM extractor last fired, succeeded, failed, or got skipped by the
60s min-window guard. Token budget: ~150 tokens.

> **TD-327 — why this section KEEPS its own query.** §6.5's Cognition Roster
> covers perception like every other instance, but it answers a different
> question: it is WHOLE-BRAIN and host-scoped, and it carries no inbox signal.
> This section is PROJECT-scoped (`project_slug = '$PROJECT_SLUG'`) and reports
> inbox size and staleness. Folding it into the roster would drop both, so it
> stays. What it must NOT do is contradict the roster: both read the same
> `component = 'perception'` LITERAL (the legacy namespace — perception does
> NOT write under `cognition.perception`, and deriving that name is the L-857
> trap). If the two ever disagree, the roster's host scoping is the difference.

#### Query

**TD-080 fix (Gap A):** read directly from the local DB via `sqlite3`. The
local DB is the merged superset (post any prior pull) and includes
local-only perception runs that have not yet propagated to the remote.
`igris_event_log` MCP routes to the remote brain — using it here would miss
this machine's unpushed runs even when the call "succeeds".

Primary query (substitute `$PROJECT_SLUG`):
```bash
# Defense-in-depth (TD-080 Q-3): refuse to interpolate if slug doesn't match
# the registered slug shape. Belt-and-suspenders against any future code path
# that broadens slug sourcing (e.g., env var override). Same posture as the
# other defensive guards in this section — skip silently if the slug came
# from an unexpected source.
if [[ ! "$PROJECT_SLUG" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$ ]]; then  # cli/src/lib/slug.ts SLUG_RE
  return 0  # do not surface this section this run
fi

sqlite3 "$HOME/.igris/memory/knowledge.db" \
  "SELECT event_name, payload, created_at FROM event_log
   WHERE component = 'perception' AND project_slug = '$PROJECT_SLUG'
   ORDER BY created_at DESC LIMIT 1;"
```

Fallback (only when `sqlite3` is absent on this machine — older / minimal
installs): call `igris_event_log` with:
- `component` = `'perception'`
- `project_slug` = current project slug
- `limit` = `1`

The MCP handler returns rows ordered `created_at DESC`, matching the sqlite3
query shape. Note the fallback inherits the original blind spot: it shows
remote-only state. That's an acceptable degradation when the local read is
unavailable.

Also stat the inbox for staleness:
```bash
INBOX="$HOME/.igris/projects/$PROJECT/session/perception_inbox.jsonl"
[ -f "$INBOX" ] && wc -c < "$INBOX" || echo 0
```

#### Render

When the latest event exists, render two lines under a `### Perception Engine`
heading. Format the timestamp as `YYYY-MM-DD HH:MM` (local), parsed from the
ISO `created_at` field. The status word is uppercase, mapped from the event
suffix:
- `perception.run_succeeded` → `SUCCEEDED`
- `perception.run_failed` → `FAILED`
- `perception.run_skipped` → `SKIPPED`
- `perception.run_started` → `RUNNING` (no terminal event has followed)

Detail clause depends on the status:
- SUCCEEDED → `· N candidates` (from `payload.candidates_count`; default 0 if missing)
- FAILED → `· (reason)` (parenthesized; from `payload.reason`; fallback `(unknown reason)` if blank)
- SKIPPED → `· (reason, Ns elapsed)` when `reason='min_window_guard'`, else `· (reason)`
- RUNNING → `· started Nm ago (may be stuck)` if `>5 min` elapsed since the
  `run_started` row; otherwise omit the detail clause.

Inbox clause: `· inbox NKB` always (round to nearest KB; show `0KB` for an
empty file). Append ` stale` when the file is non-empty AND its mtime is
more than 1 hour old.

```
### Perception Engine
Last run: 2026-05-01 04:22 — SUCCEEDED · 3 candidates · inbox 0KB
```

```
### Perception Engine
Last run: 2026-05-01 04:22 — FAILED (epipe_on_llm_stdin) · inbox 3.4MB stale
```

```
### Perception Engine
Last run: 2026-05-01 04:22 — SKIPPED (min_window_guard, 12s elapsed) · inbox 0KB
```

When no event_log rows exist for the project (older brain or never run):
```
### Perception Engine
No perception runs yet for this project.
```

If `sqlite3` is absent AND the `igris_event_log` MCP fallback also fails,
omit the section entirely. Do NOT block /scan.

### 6.7. Harness Drift (FR-135, TD-021)

Surface whether the generated agent-prompt harnesses are in sync with their
canonical `core/agents/*.md` prompts. Read-only — this NEVER blocks /scan and
NEVER regenerates anything. Token budget: ~80 tokens.

#### Query

Run the drift gate wrapper and capture its output AND exit status, then pick
out the guard's summary line and the gate's own FATAL lines BY PATTERN:
```bash
GUARD="$REPO_ROOT/core/scripts/cli-adapters/check_harness_drift.sh"
MANIFEST="$REPO_ROOT/harness-manifest.json"

# Silent-degradation posture (matches §5.5 / §6.6): if the adapter layer or
# manifest is absent, render NOTHING for this section. The guard's verdict is
# only meaningful when the guard itself is present.
if [ -f "$GUARD" ] && [ -f "$MANIFEST" ]; then
  gate_rc=0
  gate_out="$(bash "$REPO_ROOT/scripts/validate_harness_drift.sh" 2>&1)" || gate_rc=$?
  # grep reads to EOF (never `| head` or `grep -q` on a producer).
  printf '%s\n' "$gate_out" | grep -E 'targets — [0-9]+ in sync' || true
  printf '%s\n' "$gate_out" | grep -F '[harness-drift] FATAL' || true
  echo "gate exit: $gate_rc"
fi
```

Not `| tail -1`: since TD-396 the gate fails closed and prints a NOTICE or a
FATAL section after the guard's report on most failing runs, so the last line
is rarely the summary. The wrapper checks every agent the repo-root harness
manifest declares, merged with the personal overlay (FR-136). The guard's
summary line reads `N targets — M in sync, K drifted/missing`; each gate FATAL
line names its class (DRIFTED, MISSING, DRIFT-WARN, SCHEMA-INVALID, PARITY, or
"not attributable to a verdict line").

#### Render

When the guard ran, render a single line under a `### Harness Drift` heading
from the summary line:

```
### Harness Drift
N agent targets — N in sync
```

When any target is out of sync (DRIFTED or MISSING), name the count and the
remedy:
```
### Harness Drift
N agent targets — M in sync, K drifted/missing — run `compile_harnesses.sh` to resync
```

When the gate exit is non-zero, append the classes named by its FATAL lines
(a line with no class word reads as `unattributed`):
```
### Harness Drift
N agent targets — M in sync, K drifted/missing — gate: FATAL (DRIFTED, DRIFT-WARN)
```
A NOTICE-only run exits 0 and adds nothing.

If the guard script or the manifest is absent, omit the section entirely.
Do NOT block /scan, do NOT print an error.

### 6.8. Context Docs (FR-209)

Surface the shared project-context-doc inventory in `/scan`. This is a SOFT
presence nudge, not a gate; `/scan` reports status and remediation commands only.

Run:

```bash
igris context-docs inventory --project <slug> 2>/dev/null || true
```

The `context-docs inventory` verb owns the catalog/project/doc matching:
`core/context-doc-types/*.md` frontmatter (`applies_when`, `target`) × the
project profile (`archetype`, `tech_stack`) ×
`~/.igris/projects/{project}/context/`. `/scan` must not re-implement or
reinterpret that logic.

When the command returns markdown output, render it under:

```
### Context Docs
<inventory markdown>
```

If the primitive is unavailable or errors, omit the section entirely. Do not
block `/scan`, do not author docs automatically, and do not print a stack trace.

### 6.9. Janitor Engine (FR-119, folded into §6.5 by TD-327)

The janitor's lifecycle status, its gate, and its output count are rendered by
the §6.5 Cognition Roster like every other instance — the janitor is one of
seven, and a section that named it by hand was half of the hand-list TD-327
removed. Do NOT re-add a janitor-specific `sqlite3` query here.

**State the residual plainly:** the per-run `brain_maintenance_runs` counters
(`merges_proposed` / `merges_applied` / `confidence_bumps` / `stale_rejected`)
are no longer rendered by `/scan`. They are engine-internal run detail rather
than health, they exist only for the janitor family (so no derived surface can
carry them without special-casing one instance), and they are reachable on
demand:

- `igris_brain_maintenance_history` — the audit rows with every counter.
- `igris_suggestion_list` with `source_module='janitor'` / `'arbiter'` /
  `'curator'` / `'cartographer'` — the PROPOSALS themselves, which is what an
  operator acts on.

If an operator asks "what did the last maintenance run actually do", call
`igris_brain_maintenance_history`. Do not block `/scan` on it.

### 6.10. OS KPI line (FR-268)

ONE line, for the current project, from the OS's own records — never a second
line and never a table here (`/ops` renders the full digest cross-project).

Run:

```bash
igris kpi --project <slug> --alarm --json 2>/dev/null || true
```

The verb owns every derivation: weeks are Monday–Sunday **UTC**; the line
compares the last COMPLETE week with the one before it for Done per active
day and median hunt minutes (`!` marks a |Δ| > 30 % move), then lists each
ceremony's runs and median minutes for that week and the `unpaired` count
(ceremony starts without a stop — the runtime observer of the FR-268 stamp
contract). `/scan` reads `alarm.line` only and never re-derives a number.

Render, when the digest has `degraded: false` and a non-null `alarm`:

```
### KPI
<alarm.line>
```

If the verb is unavailable, errors, or returns `degraded: true`, omit the
section entirely. Do NOT block `/scan`, do NOT print an error.

### 6.11. CI status line (TD-434)

ONE line, only when the repo's default-branch CI is RED — a green pipeline
prints nothing (silence is the healthy state; this line exists because a red
default branch went unnoticed across every push run for weeks, TD-352's
class).

Run (guarded — degrade silently when `gh` is absent, unauthenticated, the
directory is not a repo with GitHub Actions, or no workflow named `test.yml`
exists). `<default-branch>` is the repo's default working branch (`develop`
here). The `--workflow test.yml` filter is load-bearing, not decoration: the
latest run of ANY workflow can be a green run of some other pipeline sitting
on top of a red test run (measured during TD-434's own demo — an unfiltered
query answered a green `Secret Scan` while `test.yml` was red).

```bash
gh run list --branch <default-branch> --workflow test.yml --limit 1 \
  --json conclusion,workflowName,displayTitle,url 2>/dev/null || true
```

Render, ONLY when the command returned a run whose `conclusion` is non-empty
and not `success`:

```
### CI
RED on <default-branch>: <workflowName> — "<displayTitle>" — <url>
```

If the command errors, prints nothing, returns `[]`, or the latest run's
conclusion is `success` or empty (a run still in progress), omit the section
entirely. Do NOT block `/scan`, do NOT print an error. Exactly one line —
never a table, never a second line (the run URL is where the detail lives).

### 6.12. Not integrated (FR-278)

Lists Done briefs whose closing commit is not on the project's integration
branch. The command is read-only and reports; it never changes a brief.

Run from the project folder:

```bash
bash ~/.igris/core/scripts/brief_integration.sh --limit 10 2>&1
```

Act on the exit code:

| Exit | Render |
|---|---|
| `0` | Only when the `project ...` line says `not integrated` or `unchecked` above 0: that line and the rows under it. Otherwise omit the section. |
| `3` | One line, with the text after `brief_integration: ` on the last line of output as the reason. Omit the section when that text starts with `not a git repository` or `no brain database`. |
| anything else | Omit the section. `127` means the script is not installed. |

On exit `0`:

```
### Not Integrated
project <slug>  branch <branch> (default)  Done N: integrated N, not integrated N, ...
  <id>  <short sha>  <date>  <age>d  <branch> (recorded)
  +N more
```

On exit `3`:

```
### Not Integrated
Not integrated: not checked (<reason>)
```

Read the rows this way:

- `recorded` is the branch the commit-msg hook wrote into the closing commit.
  `inferred` is a branch that holds the commit today. `on no branch` means that
  no branch holds it, `branch not known` that git could not say.
- A brief that waits for its merge is listed too. The age says how long.
- A `brief_integration: sibling skipped...` line names a declared repository
  that could not be read. When you render the section, show that line too.
- `unchecked` briefs are counted, not listed. `--tsv` names them, as the rows
  that start with `UNCHECKED`.

The word after the branch name says where the name came from. Unless it is
`(declared)`, add this line once:
`To declare the branch: git config igris.integrationBranch <branch>`.

- `(default)`: nothing is declared, and the branch is the first one that exists
  in a fixed order.
- `(none)`: nothing is declared, and no branch of that order exists.
- `(declared, not found)`: the declared branch does not exist. Say so.

Do NOT block `/scan`, and do not change a brief's status from this list. The
script header states the classes and what the check misses.
