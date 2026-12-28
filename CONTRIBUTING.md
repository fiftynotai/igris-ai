# Contributing to Igris AI

Welcome! Igris AI is an open-source code quality and architecture management system. We welcome contributions that improve the system.

---

## 🚀 Quick Start

1. **Fork** the repository
2. **Clone** your fork
3. **Create a branch** from `main`
4. **Make your changes** following our coding guidelines
5. **Test your changes**
6. **Submit a pull request**

---

## 📋 Coding Guidelines

**All contributions MUST follow the Igris AI Coding Guidelines:**

📄 **`~/.igris/projects/{project}/context/coding_guidelines.md`**

This document defines:
- Bash, TypeScript, and Python standards
- Error handling patterns
- Hook and MCP conventions
- Testing requirements
- Documentation standards
- Security best practices
- Commit message format

**Please read the coding guidelines before contributing.**

---

## 🐛 Reporting Bugs

### Before Reporting

1. **Search existing issues** - Check if it's already reported
2. **Check latest version** - Update and test again
3. **Reproduce** - Can you consistently reproduce it?

### Bug Report Template

Create an issue with:

```markdown
**Bug Description:**
Clear description of what's broken

**Steps to Reproduce:**
1. Step one
2. Step two
3. Bug occurs

**Expected Behavior:**
What should happen

**Actual Behavior:**
What actually happens

**Environment:**
- OS: (macOS 14.0, Ubuntu 22.04, etc.)
- Igris AI Version: (run `node -p "require('./package.json').version"`)
- Shell: (bash 5.2, zsh, etc.)

**Error Messages:**
Paste relevant error output
```

---

## ✨ Suggesting Features

### Feature Request Template

Create an issue with:

```markdown
**Feature Name:**
Brief name

**Problem:**
What problem does this solve?

**Proposed Solution:**
How should it work?

**Alternatives Considered:**
What other approaches did you consider?

**Additional Context:**
Screenshots, examples, references
```

---

## 🔧 Development Workflow

### 1. Set Up Development Environment

```bash
# Clone your fork
git clone https://github.com/YOUR_USERNAME/igris-ai.git
cd igris-ai

# Add upstream remote
git remote add upstream https://github.com/fiftynotai/igris-ai.git

# Create development branch
git checkout -b feature/my-feature
```

### 2. Make Changes

Follow the coding guidelines:
- Use `set -e` in all scripts
- Validate dependencies upfront
- Use perl for multi-line substitution
- Quote all variables
- Provide clear error messages

### 3. Test Your Changes

```bash
# Run shellcheck on modified scripts
shellcheck scripts/*.sh

# Suite 1 — repo shell/script tests (test/*.test.bash)
# Name the files explicitly: `bats test/` (directory mode) globs *.bats only,
# so on this suite's .test.bash files it runs ZERO tests and exits green
# (measured 2026-08-31: `bats --count test/` = 0).
bats test/*.test.bash

# Suite 2 — CLI integration tests (cli/tests/integration/*.bats)
# Requires a built cli/dist/ — see "Testing" below for why.
npm ci                       # repo root (workspaces); Linux x64: run as ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci (BR-119)
cd cli && npm run build && npm run test:bats && cd ..

# Suite 3 — CLI vitest (cli/src/__tests__/*.test.ts; also needs cli/dist/)
cd cli && npm test && cd ..

# Suite 4 — brain vitest (brain-mcp-server; no build step needed — the root
# `npm ci` above already installed its deps)
cd brain-mcp-server && npm test && cd ..

# All four in one go (needs bats >= 1.7 on PATH; builds the cli first):
npm run test:all

# TypeScript (if modifying MCP server)
cd brain-mcp-server && npm run build

# Manual testing — bootstrap brain from this checkout, then install in test project
node cli/dist/index.js init --from-source .
mkdir -p /tmp/test-project
node cli/dist/index.js install /tmp/test-project
```

run `npm ci` at the REPO ROOT — running it inside a workspace member
reinstalls the root tree and empties the sibling workspaces' `node_modules`
(observed 2026-08-31; restore with a root `npm ci`).

All four suites are CI-enforced by `.github/workflows/test.yml` — on pushes to
`main`/`develop` and on every pull request regardless of base branch. Run them
before opening a PR (`npm run test:all` is the one-shot local equivalent).

### 3.1 Brief-gate escape hatch (emergency only)

The `pre_tool_use.sh` hook enforces the brief-first protocol: no Write/Edit
proceeds unless an `In Progress` brief exists in the brain DB (or, as a
fallback, in the v6 filesystem brief-cache at
`~/.igris/projects/<slug>/briefs/`). In an emergency where the brief gate
is wrongly blocking work (e.g. a corrupt brain DB during recovery, or you
need a one-off escape hatch while you fix the underlying problem), the
hook honours the env var **`IGRIS_BYPASS_BRIEF_GATE=1`**:

```bash
# One-shot per command — DO NOT `export` this variable.
IGRIS_BYPASS_BRIEF_GATE=1 <command>
```

When the bypass fires, the hook emits a loud WARNING on stderr and writes
a `brief_gate.bypassed` row into the brain DB's `event_log` table, so the
bypass leaves an audit trail. Symmetric with `IGRIS_BYPASS_PHASE_GUARD=1`
in `scripts/git-hooks/pre-commit`, `IGRIS_BYPASS_AC_GATE=1` in
`scripts/git-hooks/commit-msg` (TD-325 — the acceptance-criteria gate; the
healthy path past an unmet criterion is `- [~] **DEFERRED: <why>** -> TD-XXX`,
not the bypass) and `IGRIS_BYPASS_EVENT_GATE=1` in the same hook (FR-267 —
the agent-event coverage gate; the healthy path past a missing event is to
emit it), and `IGRIS_BYPASS_SIGNATURE_GATE=1` in the same hook (TD-470 — the
AI-signature gate; it exists for a genuine human co-author, and the healthy
path past an AI trailer is to delete it), and `IGRIS_BYPASS_REVIEW_MODEL_GATE=1`
in the same hook (FR-277 — the review-model gate; the healthy path past a
review on the author's model is to re-run warden with
`model_tier.sh resolve --agent warden --differ-from <author model>`). The four
`commit-msg` gates are independent: bypassing one never silences another.

**Critical:** never `export IGRIS_BYPASS_BRIEF_GATE=1` in your shell or rc
file. Exported env vars inherit into every subprocess — including subagent
spawns (forger, sentinel) during a `/hunt` — and would silently disable
the brief gate across the whole session. Always pass it one-shot, prefixed
to the single command that needs it.

### 3.2 Insecure-sync override (trusted-LAN only)

Remote VPS sync sends the brain `api_key` as a Bearer header on every
request. The transport classifier in `cli/src/lib/sync-transport.ts`
therefore **refuses** sync over plain `http://` to a non-local host — the
key would travel in cleartext. `https://` and `http://` to localhost
(`127.0.0.1`/`::1`) are always allowed (the latter is what the test
fixtures use).

If you knowingly run a permanent `http://` VPS on a trusted LAN, the
classifier honours **`IGRIS_ALLOW_INSECURE_SYNC=1`** — sync proceeds with
a loud per-sync warning:

```bash
# One-shot per command — DO NOT `export` this variable (TD-252).
IGRIS_ALLOW_INSECURE_SYNC=1 igris sync data
```

It can also be set persistently as `config.json` `remote_brain.allow_insecure: true`.
Same `export`-discipline as `IGRIS_BYPASS_*`: never `export` the env var —
it would inherit into subagent spawns and silently weaken transport for the
whole session.

### 4. Commit Your Changes

Follow conventional commits format:

```bash
git commit -m "feat(skills): add sync skill for VPS deployment

Implemented /sync skill with code, data, and status modes.

closes #FR-045"
```

**Commit types:**
- `feat` - New feature
- `fix` - Bug fix
- `refactor` - Code refactoring
- `docs` - Documentation
- `chore` - Maintenance
- `test` - Tests

**See the coding guidelines (section 17: Conventional Commits) for details.**

**Changelog text goes in a fragment file.** Write your brief's text to
`docs/changelog.d/root/<BRIEF_ID>.md`, and to `docs/changelog.d/cli/<BRIEF_ID>.md`
when it changes what the npm package ships. Do not edit `CHANGELOG.md` or
`cli/CHANGELOG.md`: `/release` moves the fragments there. The format is in
`docs/changelog.d/README.md`. Check your files before you commit:

```bash
bash core/scripts/changelog_fragments.sh check
```

### 5. Push and Create PR

```bash
# Push to your fork
git push origin feature/my-feature

# Create pull request on GitHub
# Use the PR template (will be auto-populated)
```

---

## 🎯 Pull Request Guidelines

### PR Checklist

Before submitting, ensure:

- [ ] Code follows coding guidelines (`~/.igris/projects/{project}/context/coding_guidelines.md`)
- [ ] All scripts pass `shellcheck`
- [ ] Tests added/updated (if applicable)
- [ ] Documentation updated (if needed)
- [ ] Changelog fragment written, and `changelog_fragments.sh check` passes
- [ ] Commit messages follow conventional format
- [ ] PR description explains changes clearly
- [ ] Tested on macOS and/or Linux
- [ ] No hardcoded paths
- [ ] Variables are quoted
- [ ] Error messages are clear and actionable

### PR Description Template

```markdown
## Summary
What does this PR do?

## Related Issue
closes #XX
fixes #YY

## Changes
- Change 1
- Change 2

## Testing
How was this tested?

## Screenshots
(if applicable)
```

---

## 🧪 Testing

### Automated Testing

Igris AI has **four** test suites — two bats, two vitest (TD-312 corrected
this section from two). They are separate on purpose — different extensions,
different roots, different prerequisites — and **all four are gated by CI**
(`.github/workflows/test.yml`). `npm run test:all` at the repo root fans out
to all four locally.

| Suite | Root | Extension | Run with | CI job |
|---|---|---|---|---|
| Repo shell/script tests | `test/` | `.test.bash` | `bats test/*.test.bash` | `test` (ubuntu + macOS matrix) |
| CLI integration tests | `cli/tests/integration/` | `.bats` | `cd cli && npm run test:bats` | `cli-bats` (ubuntu) |
| CLI vitest | `cli/src/__tests__/` | `.test.ts` | `cd cli && npm test` | `cli-bats` (ubuntu — FR-238 step; also at tag time in `npm-publish.yml`) |
| Brain vitest | `brain-mcp-server/` (`src`/`scripts`/`eval` `__tests__/`) | `.test.ts` | `cd brain-mcp-server && npm test` | `brain-vitest` (ubuntu — TD-312) |

**Test Framework:** [bats-core](https://github.com/bats-core/bats-core)

**Install bats:**

```bash
# macOS
brew install bats-core

# Ubuntu/Debian
sudo apt install bats
```

> The CLI integration suite needs **bats ≥ 1.7.0** —
> `cli/tests/integration/awaken-verbs.bats` calls
> `bats_require_minimum_version`, which older builds do not define (the file
> then errors at *load*, not as a test failure). CI pins `bats@1.11.1` via
> `npm install -g`; do the same locally if your distro ships an older build.

#### Suite 1 — repo shell/script tests

**Run all tests** (name the files — `bats test/` directory mode globs `*.bats`
only and silently runs zero of this suite's `.test.bash` files):

```bash
bats test/*.test.bash
```

**Run specific test file:**

```bash
bats test/verify_mirror.test.bash
```

**Run with verbose output:**

```bash
bats test/*.test.bash --tap
```

#### Suite 2 — CLI integration tests

These drive the compiled CLI end-to-end (`igris init`, `install`, `doctor`,
`refresh`, `sync`, the awaken verbs, …). They are the sole enforcement point
for several install/lifecycle contracts — notably the `init --upgrade`
config.json user-data preservation guard in `init.bats` (the BR-077 regression
class).

**Prerequisites — the #1 reason a first run fails:**

```bash
npm ci                  # at the REPO ROOT: /package-lock.json is the only
                        # lockfile covering the `cli` workspace
cd cli && npm run build # tests/integration/_helpers.bash resolves CLI_DIST
                        # from cli/dist — without a build EVERY file fails at load
```

On Linux x64, `export ONNXRUNTIME_NODE_INSTALL_CUDA=skip` before that root
`npm ci`. Without it, onnxruntime-node's postinstall tries to download CUDA
binaries from a URL that now returns 404, and the install fails (BR-119;
`npm run build`'s own vendor install sets it already).

Also needed on PATH: `node` ≥ 20, `python3`, `sqlite3`, `shasum`, `tar`.

**Run the suite:**

```bash
cd cli && npm run test:bats
```

**Run a single file:**

```bash
cd cli && npx bats tests/integration/init.bats
```

Nothing in this suite is skipped, and nothing should be: a `skip` here
silently disarms a mapped contract (see `MAINTAINING.md` rows for
`install-symlinks.bats` and `awaken-verbs.bats`). If a test is
environment-coupled, isolate it with the `stage_home()` helper in
`tests/integration/_helpers.bash` rather than skipping it.

> **Heads-up for local runs.** Three files — `install.bats`,
> `install-symlinks.bats`, `default-install-installs-hooks.bats` — do not
> override `$HOME`. They run `igris install`, whose register-only path writes
> your real `~/.claude.json` and leaves a `~/.claude.json.igris.bak` beside it
> (measured against a clean throwaway `$HOME`; no other global surface is
> touched). Harmless on an ephemeral CI runner; back the file up if that
> matters to you locally. Sandboxing these three is tracked as a follow-up —
> the fix is to adopt `stage_home()` in their `setup()`, as
> `doctor-drift-classes.bats` now does.
>
> Note the contrast: `doctor --fix` has a much wider reach than `install`. It
> writes `~/.claude.json`, `~/.claude/settings.json`, `~/.codex/config.toml`,
> `~/.gemini/settings.json`, `~/.gemini/config/mcp_config.json`,
> `~/.cursor/mcp.json`, `~/.config/opencode/opencode.json` and can migrate the
> `~/.claude/skills` + `~/.claude/agents` roots. That is why every test in
> `doctor.bats` and `doctor-drift-classes.bats` sandboxes `$HOME` — never add a
> `doctor --fix` test that does not.

#### Suite 3 — CLI vitest

`cli/src/__tests__/*.test.ts`, run with `cd cli && npm test`. Several tests
assert against `cli/dist/`, so it needs the same `npm ci` + `cd cli && npm run
build` prerequisites as Suite 2. CI runs it as a step inside the `cli-bats`
job (FR-238) and again at tag time in `npm-publish.yml`.

#### Suite 4 — brain vitest (TD-312)

The brain server's entire test surface — graph engine, cognition, perception,
sync, embeddings guards, every MCP handler. Measured 2026-08-31 at `3d7d59a`:
171 files, 2785 passed | 1 skipped, ~36 s locally. No build step needed —
and no `npm ci` here either: run `npm ci` at the REPO ROOT (a member-dir
`npm ci` reinstalls the root tree and empties the sibling workspaces'
`node_modules`; observed 2026-08-31, restored with a root `npm ci`). CI's
dedicated job is the one place that installs from the nested lockfile,
on a clean runner with no siblings to empty:

```bash
# npm ci at the REPO ROOT only — a member-dir npm ci empties sibling workspaces
cd brain-mcp-server && npm test
```

CI runs it in the dedicated `brain-vitest` job. Determinism notes (the TD-312
isolation audit):

- Embeddings are **mocked at the `utils/embeddings.js` seam** in every test
  file that touches them — no HF model fetch, and the CI job deliberately has
  no model cache so a fetch regression is loud rather than masked.
- Engine tests use `:memory:`/`mkdtemp` databases, never your live `~/.igris`.
- Exactly **2 tests** self-skip on CI via a documented capability predicate:
  the `it.skipIf(!haveDb)` "real DB smoke" pair in
  `graph-traversal.integration.test.ts`, which needs a live
  `~/.igris/memory/knowledge.db`.
- The four wall-clock P95 benchmarks stay **armed** on CI under the
  documented `BENCH_SLACK` ×4 headroom factor (same file, TD-312) — sized for
  GitHub's 2-core runners, never a skip.

### Writing Tests

When adding new functionality:

1. **Add tests for new scripts** - Create `test/script_name.test.bash`
2. **Use test helpers** - Load `test_helper.bash` for common utilities
3. **Follow test patterns** - See existing tests for examples
4. **Test error handling** - Add negative test cases
5. **Test edge cases** - Special characters, empty inputs, etc.

**Test helper utilities:**

```bash
load test_helper

@test "example test" {
  # Setup
  setup_test_project

  # Execute
  run "$SCRIPTS_DIR/your_script.sh" "args"

  # Assert
  assert_success
  assert_file_exists "$TEST_PROJECT_DIR/some/file"
  assert_file_contains "$TEST_PROJECT_DIR/file" "content"
}
```

See `test/README.md` for full testing documentation.

### Manual Testing

Test your changes on a real project:

```bash
# Bootstrap the brain from your checkout, then install into a test project
node cli/dist/index.js init --from-source .
mkdir -p /tmp/test-project
node cli/dist/index.js install /tmp/test-project

# Test the feature/fix
# ...
```

### Test Coverage Requirements

**For new scripts:**
- ✅ Critical paths: 100% coverage
- ✅ Error handling: 80% coverage
- ✅ Edge cases: 60% coverage

**For modified scripts:**
- ✅ Add tests for new functionality
- ✅ Ensure existing tests still pass
- ✅ Add regression tests if fixing bugs

### CI/CD

Tests run automatically on:
- Every push to `main` and `develop`
- Every pull request (any target branch)
- `test` job: repo shell suite, Ubuntu **and** macOS
- `cli-bats` job: CLI integration suite + CLI vitest suite (FR-238) +
  dashboard typecheck, Ubuntu only
- `brain-vitest` job: brain-mcp-server vitest suite, Ubuntu only (TD-312)

To run CI on a session branch: `git push -u origin <branch>`, then
`gh workflow run test.yml --ref <branch>`. The secret scan runs only on `main`,
`develop` and pull requests.

At tag time, `npm-publish.yml` additionally gates publishing on the bundled-MCP
spawn smoke (`smoke-bundled-mcp.sh`, BR-068/TD-426), the BR-070
embeddings-resolve check, and a second run of the CLI vitest suite. It runs
neither bats suite nor the brain suite — those gate upstream on push/PR here.

See `.github/workflows/test.yml` for CI configuration.

---

## 📖 Documentation

### What Needs Documentation

- **New features:** Update README.md and relevant docs
- **Changed behavior:** Update affected docs
- **New scripts:** Add inline documentation
- **API changes:** Update integration guides

### Documentation Standards

See the coding guidelines (section 14: Documentation)

**Key points:**
- Comment the WHY, not the WHAT
- Use clear, actionable language
- Provide examples
- Keep docs up to date

---

## 🔍 Code Review Process

### What Reviewers Look For

1. **Follows guidelines:** All coding standards met
2. **Tests pass:** shellcheck clean, tests green
3. **Clear purpose:** PR has clear objective
4. **No breaking changes:** Unless absolutely necessary
5. **Documentation:** Changes are documented
6. **Security:** No vulnerabilities introduced

### Review Timeline

- **Initial response:** Within 2-3 days
- **Full review:** Within 1 week
- **Merge (if approved):** Within 1-2 days after approval

---

## 🏗️ Project Structure

```
igris-ai/
├── .claude/
│   ├── agents/              # Symlinks → ~/.igris/core/agents/
│   ├── hooks/               # Hook scripts
│   ├── skills/              # Symlinks → ~/.igris/core/skills/
│   └── settings.json        # Claude Code config
├── core/                    # Distribution source for ~/.igris/core/
│   ├── agents/              # Native subagents
│   ├── os/                  # OS context modules + generated INDEX (boot-loaded)
│   ├── prompts/             # brain_stewardship + session_protocol (reference)
│   ├── skills/              # Skills
│   ├── scripts/             # Mirrored helpers (verify_mirror.sh, gen_os_index.sh, cli-adapters/)
│   ├── templates/           # PR/brief templates
│   └── SOUL.md              # Persona identity
├── brain-mcp-server/        # Brain MCP server (TypeScript)
├── cli/                     # The `igris` npm CLI (TypeScript)
├── docs/                    # Documentation
├── scripts/                 # Repo-only scripts (validators, brain ops; see "scripts/ inventory")
├── test/                    # Tests (bats framework)
└── CLAUDE.md                # Slim context pointer (v7)
```

Project version lives in `package.json` (`node -p "require('./package.json').version"`); the machine-local `.igris_version` stamp written by the CLI installer is gitignored.

---

## 🧰 scripts/ inventory

Every script under `scripts/` and `core/scripts/`, and how each is invoked. If
you add or remove a script here, update this table in the same PR.

| Script | Invoked by | Purpose |
|--------|-----------|---------|
| `core/git-hooks/pre-commit` (canonical; `scripts/git-hooks/pre-commit` is a tracked symlink to it — FR-243) | symlinked into `.git/hooks/pre-commit` (one-time, via `scripts/install_git_hooks.sh`); in a CONSUMER project by `igris install <path>` (→ `~/.igris/core/git-hooks/pre-commit`) | Conditional pre-commit validators (enum drift, lockfile sync, harness drift) inside ONE `IGRIS_REPO_INTERNAL` region that runs only on the igris-ai checkout; the PI-004 phase guard; the gitleaks secret scan (`--config .gitleaks.toml` when present, built-in rules otherwise). Prints a `[pre-commit] layers:` line on every run stating which of the three is active. |
| `core/git-hooks/commit-msg` (canonical; `scripts/git-hooks/commit-msg` is a tracked symlink — FR-243) | symlinked into `.git/hooks/commit-msg` (one-time, via `scripts/install_git_hooks.sh`); in a consumer by `igris install <path>` | Six checks, then one addition to the message. (1) Hard-fails a commit whose summary (first non-comment, non-blank line) exceeds 72 characters (TD-180; ≤72). (1b) TD-470 signature gate: hard-fails ANY commit carrying a col-0 `Co-authored-by:` trailer or a "Generated with" signature line (`core/os/standards.md`); silent on pass. (1c) FR-280 chore rule: refuses a commit that declares itself a chore (`Chore: <kind>`) unless it stays inside `.igris-chores` and 10 changed lines; no bypass variable, remove the line. (2) TD-325 AC gate: hard-fails a CLOSING commit — one carrying a `closes #<BRIEF_ID>` footer — when that brief still has an unticked acceptance criterion, or a `- [~]` deferral with no reason or no follow-up brief. Reads `brief_files.content` read-only and delegates the verdict to `core/scripts/brief_ac_check.sh`; fail-open at every tier. (3) FR-267 event gate: on the same footer, hard-fails when a role the brief's Agent Log names has no `agent_events` row for that brief; roles from `core/scripts/brief_agent_log_roles.sh`; a start with no stop/error is a WARN. (4) FR-277 review-model gate: on the same footer, hard-fails when the brief's latest warden row records the same model as a forger or orchestrator row, on a provider whose tiers compile projects (`core/scripts/cli-adapters/model_tier.sh review`; an equal pair on another provider and UNKNOWN are printed, not refused). Then (5) FR-278, not a check: a closing commit that no check refused gets a `Closed-on: <branch>` line in its message; it prints nothing, and the hook header lists when no line is written. Bypass (1b) with `IGRIS_BYPASS_SIGNATURE_GATE=1`, (2) with `IGRIS_BYPASS_AC_GATE=1`, (3) with `IGRIS_BYPASS_EVENT_GATE=1`, (4) with `IGRIS_BYPASS_REVIEW_MODEL_GATE=1` (each skips only its own section), or all six with `git commit --no-verify`, which skips (5) too. |
| `scripts/install_git_hooks.sh` | manual (one-time, per contributor / fresh checkout) | Symlinks every file in `scripts/git-hooks/` into `.git/hooks/` (chaining through to `core/git-hooks/`); backs up any pre-existing non-symlink hook before clobbering (TD-072 F3); refuses when `core.hooksPath` is set (FR-243). Idempotent. Contributor path only — consumers use `igris install`. |
| `scripts/validate_brain_stewardship_enums.sh` | `scripts/git-hooks/pre-commit` (and standalone) | Asserts every `memory_store` enum value (`category`/`scope`/`provenance`) appears in the `brain_stewardship` section of `core/prompts/brain_stewardship.md`, plus schema-shrinkage reverse check. (Renamed from `validate_memory_agency_enums.sh` in TD-148.) |
| `scripts/validate_lockfile_in_sync.sh` | `scripts/git-hooks/pre-commit` (and standalone) | Asserts `npm ci --dry-run --ignore-scripts` from repo root succeeds — the workspace lockfile is in sync with all `package.json` files. |
| `scripts/validate_agent.sh` | manual / docs (`docs/archive/MIGRATION_GUIDE-v5-to-v6.md`); its bats twin `test/validate_agent.test.bash` | Checks an agent definition against the mechanical subset of the agent-prompt standard (TD-497; REPORT §3.5 rule 12a): portable frontmatter keys only and no `memory:`, body ≤6,144 B (WARN over 4,096 B), a verdict line, at most 3 emphasis words, no slogan, no project literals. Not wired into pre-commit; the core agents not yet rewritten (architect, forger, seeker) fail it. |
| `scripts/igris_brain_backup.sh` / `scripts/igris_brain_restore.sh` | manual | Backup / restore `~/.igris/memory/knowledge.db` (`sqlite3 .backup`; backup rotates the last 5; restore safety-backs-up before overwriting). |
| `scripts/igris_brain_switch.sh` | manual | Switch `~/.claude.json` brain mode: local / remote / dual. Local mode re-points at the bundled brain MCP that `igris install` registered (resolved from the existing `mcpServers["igris-brain"]` entry). Remote/dual refuses a non-local `http://` URL unless `IGRIS_ALLOW_INSECURE_SYNC=1` / `remote_brain.allow_insecure` (TD-256, mirrors the TD-252 sync-transport guard). The VPS half is populated by `igris_brain_deploy.sh`. |
| `scripts/igris_brain_deploy.sh` | manual (on a VPS) | Deploy the brain MCP server with PM2 + nginx reverse-proxy config + API-key generation; copies `brain-mcp-server/` source into `~/.igris/mcp-server/`. |
| `core/scripts/verify_mirror.sh` | forger MIRROR_SYNC protocol, the deploy step after merge (from the main checkout), igris-ai `test_standards.md` → Reviewer checks (the review-time mirror rule `/hunt` passes to sentinel), architect plan template | Byte-equality check between repo `core/*` files and their `~/.igris/core/*` runtime mirrors (realpath-resolved, exit-code-checked, verdict-per-pair output). |
| `core/scripts/brief_ac_check.sh` | `scripts/git-hooks/commit-msg`, `scripts/validate_brief_ac_completion.sh`, `core/skills/hunt/SKILL.md` (Phase 5 step 0 / Phase 7 step 0), `acGateNote` in `brain-mcp-server/src/tools/briefs.ts` | THE acceptance-criteria checkbox parser (TD-325). Pure and DB-free: content on stdin or a file path, one machine-readable verdict line (`PASS` / `FAIL` / `NO_AC` / `NO_ITEMS` / `DEGRADED`) plus the offending criteria. Every consumer reads THIS file — a second implementation would give the gate and the audit different populations, which is the defect TD-325 removes. |
| `core/scripts/brief_agent_log_roles.sh` | `scripts/git-hooks/commit-msg` §3, `test/agent_event_gate.test.bash` | THE Agent-Log role parser (FR-267). Pure and DB-free, bash 3.2: content on stdin or a file path; `--roles` prints one normalized role per line, the default prints one verdict line (`OK` / `NO_LOG` / `NO_ROWS` / `DEGRADED`); exit 0 always. Second table cell of every row under an `Agent Log` heading, fenced tables ignored; orchestrator/user/operator/system/none/dash placeholders never gated. Every consumer reads THIS file — a second reader would give the gate and any audit different populations. |
| `core/scripts/review_worktree.sh` | `core/skills/hunt/SKILL.md` (Phase 4 and Phase 5 steps 3.7 and 5: every sentinel and warden run), `core/skills/do/review-and-land.md` (parts 2 and 3), `test/review_worktree.test.bash` | THE review-worktree door (TD-497). `open` builds a detached worktree of HEAD plus the claimed paths under `$TMPDIR`, writes `env.sh` (enter it, temp HOME and `IGRIS_BRAIN_DIR`, `IGRIS_DB_PATH`/`IGRIS_PIDS_DIR` unset) and records the stash list, ref names, checked-out branch and claimed content; `close` compares them, removes the worktree, and exits 1 on any change. Validates the set with `scoped_commit.sh --dry-run`. bash 3.2. |
| `core/scripts/scoped_commit.sh` | `core/skills/hunt/SKILL.md` (Phase 7 step 2, the close commit), `core/skills/do/SKILL.md` (step 6.1), `test/scoped_commit.test.bash` | THE close-commit door (TD-493). Commits ONLY the named paths with `git commit --only` under literal pathspecs; new files are added by explicit path first. Refuses, committing nothing, on an empty set, a path with no change, a directory (on disk, in HEAD or in the index), a `.`, `..` or empty segment or a path outside the repository (exit 1); a hook refusal exits 3 with the new paths unstaged again. bash 3.2. |
| `core/scripts/brief_closes.sh` | `core/scripts/brief_integration.sh`, `core/scripts/changelog_fragments.sh` (`is-id`), `test/brief_closes.test.bash` | The reader of closing commits (FR-278, TD-311). `scan` lists which commits of a repository close a brief and which only name it, with the branch the commit-msg hook recorded; `ids` reads one message; `is-id` tests an id; `grammar` prints the hook's two patterns. Exit 0 ran, 1 only for `is-id`, 2 usage, 3 no readable repository or message. Read-only. bash 3.2. |
| `core/scripts/brief_integration.sh` | `scripts/validate_brief_state_reconciliation.sh`, `core/skills/scan/SKILL.md` §6.12, manual, `test/brief_integration.test.bash` | Lists the Done briefs whose closing commit is not on the project's integration branch (FR-278), and gives every brief one class. `--tsv` prints the classes, `--all-projects` reads every registered project. The branch and the sibling repositories come from git config (`igris.integrationBranch`, `igris.siblingRepo`). Exit 0 ran, whatever it found; 2 usage; 3 could not check, with the reason on stderr. Read-only. bash 3.2. |
| `core/scripts/land_commit.sh` | `core/skills/do/SKILL.md` (step 6.2), `test/land_commit.test.bash` | Merges one finished commit into the local integration branch, by fast-forward only (FR-279). Exit 0 landed, 1 refused, 2 wrong call, 3 no local branch, 4 the branch moved, 5 busy. Never pushes, rebases or stashes. bash 3.2, perl for the lock. |
| `core/scripts/changelog_fragments.sh` | `core/skills/release/SKILL.md` (Step 3), `core/skills/document/SKILL.md`, contributors, `test/changelog_fragments.test.bash` | Changelog fragments (FR-278). `check` names each broken format rule with its file; `collate` moves every fragment into the new version section of its changelog and deletes it, or refuses and writes nothing. Exit 0 ok, 1 malformed or refused, 2 usage, 3 no work tree or no fragments kept. Never stages or commits. bash 3.2. |
| `scripts/validate_brief_state_reconciliation.sh` | `scripts/git-hooks/pre-commit` (WARN-only, when one of its trigger files is staged; and standalone), `test/validate_brief_state_reconciliation.test.bash` | Compares each brief's status, phase and closing commit (TD-257): C1 Done but not COMPLETE, C2 Done with no commit, C3 closed by a commit but still open. C2 and C3 read the classes of `core/scripts/brief_integration.sh` in the same checkout; without it only C1 runs, and the output says so. Exit 1 when it finds a contradiction. |
| `scripts/validate_skill_secret_handling.py` | `scripts/git-hooks/pre-commit` (and standalone), `test/validate_skill_secret_handling.test.bash` | The skill secret-handling gate (TD-492), HARD-FAIL. Refuses skill text (`core/skills/**/*.md`) that names a secret-shaped argument (`api_key = ...`, `"apiKey": ...`, `pass the access_token`, or `with api_key` at a tool call site) or a secret-carrying flag (`--api-key`), or names `config.json` or `remote_brain.api_key` where no negated read governs the mention, no program reads it itself, and the sentence is not ledgered (fail-closed). Imports its window rule from `validate_skill_required_args.py`. Exit 0 clean, 1 a violation or a ledger count mismatch, 2 setup error. |
| `scripts/validate_set_mirrors.py` | `core/git-hooks/pre-commit` (HARD-fail when a path it reads, itself included, or `MAINTAINING.md` is staged, deleted or renamed; nothing runs when a commit removes the script; and standalone), `test/validate_set_mirrors.test.bash` | The set-mirror check (TD-527). Compares each registered set of names (Python, bash, TypeScript, or a delimited span of text) with every header, doc or test registered as listing it completely, both ways. A new UPPERCASE set of plain strings in the files it scans must be registered or ledgered with a reason. It does not parse shell or TypeScript, and a registered TypeScript set must be declared read-only; `core/enforcement/set-mirrors.md` says what it reads. `--list` shows each pair, `--list-paths` the files it reads. Exit 0 clean, 1 findings, 2 setup error. |
| `scripts/validate_hunt_agent_event_sites.sh` | `scripts/git-hooks/pre-commit` (HARD-fail when `core/skills/hunt/SKILL.md` or the instances component is staged; and standalone) | FR-267 derivation guard over the hunt skill's `igris_agent_event` call sites: every window names `instance_id`/`agent`/`event_type`/`model_requested`, none passes `duration_ms` or `round`, start sites cover the six gated roles, at least 13 sites. Prints `OK: <n> sites` or the offending line numbers. |
| `scripts/validate_brief_ac_completion.sh` | `scripts/git-hooks/pre-commit` (WARN-only, and standalone) | TD-325 L3 observer: names every TERMINAL brief whose acceptance criteria are still open, or whose deferral lacks a reason or a follow-up brief. `--list` emits the bare-id worklist that drives TD-075's retroactive sweep. Deliberately never touches the cognition candidate queue (AC #7). |
| `core/scripts/cli_smoke.sh` | manual diagnostic | CLI smoke test. |
| `core/scripts/cli-adapters/model_tier.sh` | `core/skills/hunt/SKILL.md` (Phase 2, 3 and 5 step 2.5), `core/skills/do/review-and-land.md` (part 2), `scripts/git-hooks/commit-msg` §4, `test/model_tier_resolver.test.bash`, `test/review_model_gate.test.bash` | FR-277. `resolve` reads one agent's tier, model and effort from `harness-manifest.json` `model_tiers` (a per-run override lighter than the role default exits 1; `--differ-from` steps heavier past an author's model); `review` is the reviewer ≠ author check (exits 0 PASS, 1 EQUAL, 3 UNKNOWN, 4 NO_REVIEW, 5 unreadable, 6 EQUAL_UNPROJECTED). bash 3.2; runs the one python core in `_common.sh`. |
| `core/scripts/cli-adapters/_common.sh` | sourced by every adapter | Shared helpers (parse_frontmatter, atomic_symlink, validate_manifest, merge_overlay_manifest, toml_escape*). FR-153 RETIRED `md_to_agents_md.sh` + `md_to_gemini_toml.sh` (codex + gemini now read SKILL.md natively via symlink — no aggregation/conversion). FR-152 RETIRED `sync_claude_agents.sh` (claude reads symlink to loadout-vendored canonical). FR-159 RETIRED `sync_codex_agents.sh` (codex MD → TOML emit moved to TS `assembleCodexHarness` in `cli/src/verbs/loadout.ts` for vendor-side + bash `assemble_codex_harness_into_loadout` in `compile_harnesses.sh` for compile-side fallback; the .toml is the target of a symlink to `<brain>/loadout/agents/<name>/harness.codex.toml`, parity with claude). No format-converter scripts remain. |

> Build-time helpers (not under top-level `scripts/`): `cli`'s `npm run build` is `rm -rf dist && tsc && chmod +x dist/index.js && bash scripts/copy-templates.sh && bash scripts/build-dashboard.sh`. `copy-templates.sh` copies template assets into `cli/dist/` and stages the compiled `brain-mcp-server`; `build-dashboard.sh` builds the dashboard bundle. The `rm -rf` and the `chmod` are TD-373: `tsc` emits but never prunes, so artifacts for deleted sources shipped for months, and it emits 0644, so the `igris` bin was executable only because a past `npm install` had chmod'd it. `brain-mcp-server`'s own build deliberately differs — it compiles to `dist.tmp` and swaps, so a failed build on the VPS leaves the running brain's last-good `dist/` intact.

---

## 📚 Documentation Invariants

Docs rot when no rule says "when you change X, update Y". The list below is
the contributor maintenance contract. Every item names what to update and
the surface that holds it. Mirror this list during code review (warden
enforces) and during pre-commit (the §13 "Enumeration surfaces" rule in
`~/.igris/projects/igris-ai/context/coding_guidelines.md` is the wider
form of this contract).

1. **When you add a brain MCP tool** → list it in:
   - `docs/architecture/SYSTEM.md`'s "Brain DB" section (or the relevant
     per-feature doc — the tool count + the component bullet).
   - The relevant `docs/architecture/<component>.md` per-feature doc (e.g.,
     a new edges tool → `docs/architecture/typed_edges.md`).
   - `core/prompts/brain_stewardship.md` decision trigger if the tool is a
     READ surface (per L-95 / `coding_guidelines.md` §13).

2. **When you add or remove a hook handler** → list it in:
   - `docs/HOOK_EVENT_SCHEMA.md` (handler table + behavior).
   - `docs/multi-cli.md` if the handler is cross-CLI-aware.
   - The `events_covered` list in `~/.igris/config.json:cli_targets.*.hooks`.

3. **When you add or remove an agent** → register it in:
   - `core/agents/<name>.md` (the agent definition itself — its frontmatter
     is the canonical roster source).
   - `core/scripts/gen_os_index.sh` discovers the agent frontmatter into the
     `core/os/INDEX.md` roster (FR-187 Phase 2b — re-run it).
   - `docs/architecture/SYSTEM.md`'s agent roster table.
   - `README.md` if agent count or list appears.
   - Do NOT write the agent into `CLAUDE.md` — it carries no enumeration
     (TD-267; the boot-pointer defers identity/routing to `/boot` +
     `core/os/INDEX.md`).

4. **When you add or remove a skill** → register it in:
   - `core/skills/<name>/SKILL.md` (the skill itself — the `core/skills/*`
     tree is the canonical roster).
   - `docs/architecture/SYSTEM.md` §7.2 grouped skill table (the
     human-readable enumeration surface).
   - `README.md` slash-command tables (both the Workflow section and the
     Skills section).
   - `docs/<feature>.md` if a feature doc references the skill.
   - Do NOT write the skill into `CLAUDE.md` — it carries no enumeration
     (TD-267; the boot-pointer defers the skill roster to `core/skills/*`
     + the SYSTEM.md §7.2 table).

5. **When you change a `core/` file that has a runtime mirror** → follow
   the **TD-096 mirror-sync protocol**:
   ```bash
   cp <repo-core-file> ~/.igris/core/<same-path>
   bash core/scripts/verify_mirror.sh <file>
   # Verdict must say MATCH.
   ```
   This applies to: `core/agents/*.md`, `core/os/**`, `core/skills/*/SKILL.md`,
   `core/prompts/*.md`, `core/SOUL.md`,
   `core/hooks/**`, `core/scripts/**`. The `cp` and the check run at
   deploy, after merge, from the main checkout; a review of an unmerged
   change lists the mirror under Not run (igris-ai `test_standards.md` →
   Reviewer checks, TD-497).

   Harnesses read a second copy of the skills, which `verify_mirror.sh` does
   not check. After a change under `core/skills/`, also run (TD-511):
   ```bash
   igris loadout project-skills --source ~/.igris/core/skills
   igris loadout verify-skills    # must say MATCH
   ```
   `igris refresh` does both.

6. **When you change the `/hunt` state machine** → update:
   - `docs/architecture/SYSTEM.md`'s state-machine diagram (the mermaid
     block).
   - `core/skills/hunt/SKILL.md` (the canonical state machine — the sole
     source since the `igris_os.md` monolith was retired in FR-187).

7. **When you bump a current-system version string** → sweep ALL of:
   - `package.json:version` (canonical).
   - `CONTRIBUTING.md` "Project structure" version notes.
   - Any README banner or footer that names a version.
   - Do NOT add `CLAUDE.md` to the sweep — it carries no version string
     (TD-267; the boot-pointer holds no identity/version line).
   - This is the **TD-147 lesson**: a v6→v7 sweep missed multiple
     surfaces and shipped self-contradicting docs.

8. **When you add a deprecated or disabled feature** → add a
   prominent callout at the top of its docs immediately under the H1.
   - Format: `> **Status (vN): DISABLED/EXPERIMENTAL/DEPRECATED.** <reason>.
     See <brief-id>.` followed by the technical content.
   - Example: `docs/architecture/subconscious_engine.md` carries the
     TD-102 / FR-118 callout. (Without it, a contributor reading the
     doc wastes time troubleshooting an engine that's switched off.)

9. **When you author docs, configs, or examples containing
   URLs/IPs/keys/credentials, use placeholders** (`<your-vps-host>`,
   `<api-key>`, `${SECRET_NAME}`, `https://example.com`) and reference the
   source-of-truth config — never literals. Pre-commit `gitleaks` will refuse
   the commit otherwise (TD-159, the four-layer secret-scanning model). If a
   legitimate inline literal is needed (e.g., a public address in user-facing
   docs), add an explicit `# gitleaks:allow` marker on the same line with a
   one-line rationale. Full guidance — what gitleaks checks, how to allowlist,
   and how to remediate a real leak — is in
   [`docs/operations/secret-scanning.md`](docs/operations/secret-scanning.md).

### Pre-commit reflex

Before any PR that touches an enumeration surface (skill, agent, tool,
component, hook, brief type, config key), run:

```bash
# Find every place the thing's name appears
git grep -n "<thing-name>" -- ':!*.lock' ':!node_modules'
```

Cross-check the hits against the table above. If a surface that should
list the thing doesn't, or one that shouldn't still does, fix it in this
commit. Warden enforces this in /hunt REVIEWING; do not let a PR with
drift across surfaces reach the gate.

---

## 🎨 Code Style

### Shell Scripts

```bash
#!/bin/bash
set -e  # MANDATORY

# Good function
check_dependency() {
  if ! command -v "$1" &> /dev/null; then
    echo "❌ Error: $1 is required but not installed"
    exit 1
  fi
}

# Good variable naming
IGRIS_VERSION="7.0.0"  # Constants: UPPERCASE
target_dir="/path"      # Local vars: lowercase

# Good error message
echo "❌ Error: Python 3 is required but not installed"
echo ""
echo "Install Python 3:"
echo "  macOS:  brew install python3"
echo "  Ubuntu: sudo apt install python3"
```

**Full standards:** `~/.igris/projects/{project}/context/coding_guidelines.md`

---

## ⚠️ Common Mistakes

### DON'T

- ❌ Skip `set -e`
- ❌ Use sed for multi-line substitution
- ❌ Leave variables unquoted
- ❌ Write cryptic error messages
- ❌ Hardcode paths
- ❌ Skip dependency validation
- ❌ Use eval with user input

### DO

- ✅ Use `set -e` in all scripts
- ✅ Use perl for multi-line substitution
- ✅ Quote all variables: `"$VAR"`
- ✅ Provide actionable error messages
- ✅ Use variables for paths
- ✅ Validate dependencies upfront
- ✅ Use safe command substitution

---

## 🤝 Getting Help

### Documentation

- **[README.md](README.md)** - Project overview
- **`~/.igris/projects/{project}/context/coding_guidelines.md`** - Coding standards
- **`~/.igris/core/os/INDEX.md`** - Igris OS module index (boot context)

### Questions?

- **GitHub Issues** - For bugs and feature requests
- **GitHub Discussions** - For questions and ideas

---

## 📜 License

By contributing to Igris AI, you agree that your contributions will be licensed under the same license as the project.

---

## 🙏 Recognition

Contributors who make significant improvements will be recognized in:
- **README.md** - Contributors section
- **CHANGELOG.md** - Release notes
- **GitHub releases** - Release announcements

---

**Thank you for contributing to Igris AI!**

We build better code together.

---

**Created:** 2025-10-26
**Last Updated:** 2026-02-22
**Maintained By:** Igris AI Team
