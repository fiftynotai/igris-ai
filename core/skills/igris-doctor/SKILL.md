---
name: igris-doctor
tier: essential
description: Model-invocable diagnostic skill over the existing `igris doctor` CLI verb; runs, interprets, and safely orchestrates repairs without reimplementing checks.
disable-model-invocation: false
allowed-tools:
  - Bash
  - Read
  - Grep
  - mcp__igris-brain__igris_memory_recall
  - mcp__igris-brain__igris_error_lookup
triggers:
  - "IGRIS DOCTOR"
  - "igris-doctor"
  - "diagnose igris"
  - "health check"
  - "repair igris"
  - "fix igris"
---

# Igris Doctor

Run and interpret the existing `igris doctor` diagnostic verb. This skill is the
model layer only: it invokes the CLI engine, explains the results in operator
language, and carefully coordinates repairs. It must never duplicate the
deterministic checks from `cli/src/verbs/doctor.ts`.

## Contract

- **Engine:** `igris doctor` is the source of truth for all checks and drift
  classes. If a missing check is discovered, extend the CLI verb, not this skill.
- **Harness-agnostic:** do not add harness-specific branches, rules, or
  assumptions here. The CLI verb, drift gates, adapters, and docs own
  harness-specific knowledge.
- **Safe repair boundary:** only run `igris doctor --fix` automatically when every
  reported non-clean class is a safe deterministic repair. Never auto-delete
  rows, never auto-chmod secret-bearing files, and never resolve judgment calls
  without explicit operator direction.
- **`--fix` never replaces `~/.igris/core/`** (BR-103). Its one wholesale action
  is `brain-core-missing` — an ABSENT core, refreshed from the recorded source
  after a live re-check. Every other repair is scoped to the row it names.
  `--fix` prints a per-fix outcome table (class, target, action, outcome, now —
  `now` is a live re-probe that also drives the exit code): read it and report
  it row by row; a `failed` or `refused` row is the operator's next decision.

## Usage

`$ARGUMENTS` is optional:

- Empty: run `igris doctor`, interpret the report, and recommend next actions.
- `--fix`: run `igris doctor`, decide whether `--fix` is safe, then either run it
  or ask the operator for judgment.
- `--remove-orphans`: explain that this can delete registry rows and requires
  explicit operator confirmation before invoking the CLI flag (see §5).

## Execution

### 1. Run the Diagnostic

Run from the current project:

```bash
igris doctor
```

Capture stdout/stderr and the exit code. Exit code `0` means no drift: every
row is `clean` or `source-reclaimed` (the one exit-neutral class). Exit code
`1` means at least one drift row or a failed repair condition; do not treat it
as a tool failure.

### 2. Parse the Drift Table

Parse rows from the markdown table:

```text
| slug | path | drift-class | recommended-fix |
```

Ignore rows whose `drift-class` is `clean` or `source-reclaimed` — neither is
an issue (`source-reclaimed` is a deliberate, recorded state; see §3). Group the
remaining rows by `drift-class`, preserving representative slugs and paths for
the report.

If the table shape changes, do not invent parsing. Report that the CLI output
shape changed and show the raw summary; the CLI remains authoritative.

### 3. Prioritize Findings

Render in this order:

1. **Broken:** `brain-core-missing`, `bridge-missing`, `mcp-unregistered`,
   `brain-node-mismatch`, `hooks-missing`, `hooks-stale`, `skills-pollution`,
   `antigravity-skills-link`, `path-missing`, `git-hooks-missing` (a
   registered git repo whose `.git/hooks/{pre-commit,commit-msg}` are absent,
   foreign, dangling, not executable, or bypassed by `core.hooksPath` — every
   git-level gate is inert there; the row's text names the cause)
2. **Degraded / needs judgment:** `secret-perms`, `brain-core-stale`,
   `channel-mismatch`, `duplicate-path`, `secret-scan-disarmed` (`gitleaks` is
   not on PATH, so every installed Igris `pre-commit` on this machine runs with
   `secret-scan=DISARMED` — commits are NOT scanned for credentials; the fix is
   an operator install, `brew install gitleaks`)
3. **Cosmetic / informational:** `slug-basename-mismatch`, `symlink-target`,
   `machine-identity` (the machine's hostname drifted from its recorded
   identity, or local rows carry hostnames its alias list does not cover — an
   alias is an operator claim, so read the row's text and decide by hand),
   `source-reclaimed` (exit-neutral — NOT drift and not counted as an issue:
   the project's directory was removed on purpose and its `repo_url` is
   recorded; relay the `restore <slug>: git clone …` line doctor prints; never
   offer deletion — `--remove-orphans` refuses these rows)

For each group, explain:

- What is wrong in plain language.
- The likely symptom the operator may see.
- Whether `igris doctor --fix` is safe for that group.
- The next command or manual decision.

Keep the report short: top issues first, then a compact class count summary.

### 4. Safe `--fix` Orchestration

The safe deterministic classes are:

- `brain-core-missing` — refreshes an ABSENT core from the recorded source
  (the only repair that writes under `~/.igris/core/`; a healthy core is never
  touched)
- `bridge-missing` — records the named harness in `config.json#cli_targets` and
  backfills the brain MCP; never `init`, never a core replace (BR-103)
- `mcp-unregistered`
- `brain-node-mismatch`
- `hooks-missing`
- `hooks-stale`
- `antigravity-skills-link`
- `git-hooks-missing` — EXCEPT a row whose text says `core.hooksPath=…
  bypasses .git/hooks`: that one is reported, never fixed (the operator adds
  the hooks to their husky/lefthook pipeline). `--fix` backs up any
  non-symlink hook as `<hook>.pre-igris.bak.<epoch>` before replacing it, and
  refuses (row stays) when `~/.igris/core/git-hooks/` is absent — run
  `igris refresh` first.

Treat `skills-pollution` as **mixed**, not blanket-safe. It can contain safe
migration/stray-projection cleanup, but it can also contain unexpected target
roots or non-projection strays that the CLI itself tells the operator to resolve
manually. If any `skills-pollution` row is present, read its
`recommended-fix`/warning text. Only include it in the auto-fixable set when the
row contains no manual-resolution language such as `resolve manually`,
`unexpected target`, or `non-projection stray`. Otherwise ask for explicit
operator confirmation.

If `$ARGUMENTS` includes `--fix` and **all** non-clean rows are in the safe set
above, plus any `skills-pollution` rows pass the safe-row check, run:

```bash
igris doctor --fix
```

Then run `igris doctor` again and report the before/after class counts.

If any non-clean row is outside the safe set, do not auto-run `--fix`. Explain
which class blocks automatic repair and ask for explicit operator direction.
This is especially important for:

- `secret-perms`: `--fix` may chmod secret-bearing config files. Flag it; never
  auto-chmod from this skill.
- `path-missing`: first relay what the row owns (doctor shows `briefs N,
  learnings M` in the table and the orphan detail block). A row that owns data
  is usually a MOVED project: offer the re-point doctor prints
  (`igris register-project <new-path> --slug <slug>`), or recording its repo URL
  (`igris_project_update` with `slug` and `repo_url`, which turns it
  `source-reclaimed`).
  Deletion needs `igris doctor --remove-orphans` and explicit confirmation; a
  row that owns nothing can go with `--remove-orphans --empty-only`.
- `skills-pollution`: mixed class; unexpected targets and non-projection strays
  require manual review before any repair attempt.
- `duplicate-path`, `slug-basename-mismatch`, `symlink-target`: these may reflect
  intentional aliases or workspace layout.
- `machine-identity`: informational and never auto-fixed. Report it to the
  operator; never read or edit `config.json` yourself (it holds the remote
  brain's API key). The operator adds to its `machine.aliases`, by hand, ONLY
  hostnames this machine has actually used; a name from another machine would
  attribute its rows to this one. The writer keeps the
  newest 16; a name you need to keep past that goes back in by hand (a
  hand-edited list is never trimmed — only a fresh append evicts).
- `secret-scan-disarmed`: informational and never auto-fixed — the fix is a
  binary the operator installs (`brew install gitleaks`, or the gitleaks
  releases page). Until then every commit in every hook-installed project
  prints a DISARMED box and is NOT scanned.
- `brain-core-stale` / `channel-mismatch`: these may require a channel or upgrade
  decision.

### 5. Orphan Removal

If the operator asks for orphan cleanup, first summarize the `path-missing` rows
WITH their counts (briefs, learnings — doctor prints them before any prompt), and
name which look moved (offer the re-point) and which own nothing. Only after
explicit confirmation run one of:

```bash
igris doctor --remove-orphans --empty-only   # non-interactive: only rows that own nothing
igris doctor --remove-orphans                 # interactive: one prompt per row, counts shown
igris doctor --remove-orphans --slug <slug>   # one row
```

Prefer `--empty-only` for non-interactive cleanup. `--yes` alone refuses a row
that owns briefs or learnings; never add `--include-owning` unless the operator
named the rows to delete. `source-reclaimed` rows are never offered. The exit
code comes from a re-read of the registry: a declined, refused, aborted or
unanswered row (end of input is not an answer) keeps it at `1`. The
`dangling knowledge (no registry row)` lines after the sweep are a report only.

### 6. Output Format

When clean:

```markdown
## Igris Doctor
Clean. No drift detected.
```

When drift exists:

```markdown
## Igris Doctor
N issue(s) across M drift class(es).

### Priority Findings
- [class] count - explanation; next action.

### Repair Plan
- Safe to auto-fix: ...
- Needs operator judgment: ...
```

Do not include secret values. Do not print full config contents. Paths and drift
class names are safe to show.

## Boot Integration Contract

`/boot` may run `igris doctor` as a read-only diagnostic after the regular system
assessment. It should parse the same table and render exactly one line only when
rows other than `clean` and `source-reclaimed` exist:

```text
Igris Doctor: N issue(s) across M drift class(es) - run /igris-doctor.
```

When `igris doctor` is clean, `/boot` must stay silent. If the command is missing
or the output is unparsable, `/boot` should skip the surface silently rather than
blocking session start.
