#!/usr/bin/env bats
source "${BATS_TEST_DIRNAME:-$(dirname "${BASH_SOURCE[0]}")}/require_bats.bash" || exit 2
# harness_drift_gate.test.bash - Tests for the FR-135 harness drift gate.
#
# FR-135 wires the TD-021 drift guard (core/scripts/cli-adapters/
# check_harness_drift.sh) into the quality gates. These tests exercise the
# guard's three load-bearing verdicts against a self-contained temp project,
# built with the real adapters (compile_harnesses.sh) so the fixtures are
# byte-identical to what the production path produces:
#
#   1. DRIFTED      — a mutated harness body -> guard exits 1, report DRIFTED.
#   2. MATCH        — freshly compiled, in-sync harness -> guard exits 0.
#   3. MISSING      — generated harness never compiled -> guard exits 1, with
#                     a "MISSING" verdict (NOT a false "DRIFTED"); the wrapper
#                     surfaces a compile hint.
#
# These three drive the CLAUDE target type, a link to the loadout file. A codex
# target is a copy with a verdict of its own; the BR-135 tests cover it.
#
# The wrapper (scripts/validate_harness_drift.sh) scopes the strict guard:
# DRIFTED is always fatal (exit 1); MISSING is fatal for PROJECT-RELATIVE
# targets (FR-138 flipped this back from the FR-135 STOPGAP, now that codex is
# un-gated and compiled), but a MISSING home/absolute-path target (e.g. the
# core agent at ~/.codex/agents) is an out-of-scope NOTICE (exit 0).
# The wrapper-level tests below build a synthetic git repo whose manifest uses a
# core-agent name (`forger`) with a project-relative claude target, plus one
# test that injects a home-path agent target to exercise the scoping.

load test_helper

setup() {
  ADAPTERS="$IGRIS_ROOT/core/scripts/cli-adapters"
  GUARD="$ADAPTERS/check_harness_drift.sh"
  COMPILE="$ADAPTERS/compile_harnesses.sh"
  WRAPPER="$IGRIS_ROOT/scripts/validate_harness_drift.sh"

  [ -x "$GUARD" ] || skip "check_harness_drift.sh missing at $GUARD"
  [ -x "$COMPILE" ] || skip "compile_harnesses.sh missing at $COMPILE"
  require_python3

  # Isolate from the live brain dir so the guard/compile do NOT
  # auto-discover the user's personal overlay manifest at
  # ~/.igris/loadout/harness-manifest.personal.json (FR-146 leaves this in
  # place between runs; without isolation it merges into every test's
  # manifest and breaks synthetic-root tests).
  ISOLATED_BRAIN="$TEST_TEMP_DIR/brain_$BATS_TEST_NUMBER"
  mkdir -p "$ISOLATED_BRAIN"
  export IGRIS_BRAIN_DIR="$ISOLATED_BRAIN"

  # Per-test scratch project root. FR-152: the claude target is a SYMLINK that
  # the compiler creates atomically; we don't pre-author a harness file at
  # $PROJ/.claude/agents/sample.md anymore (that was the FR-149-era Case C
  # back-compat path, retired by FR-152).
  PROJ="$TEST_TEMP_DIR/harness_drift_$BATS_TEST_NUMBER"
  mkdir -p "$PROJ/canon" "$PROJ/.claude/agents"

  # A canonical agent prompt (frontmatter + body). The compile-time α-assembly
  # extracts the frontmatter inline (TD-195 fallback — no FR-151 sidecar
  # present) and produces a loadout-resident harness.claude.md the symlink points at.
  cat > "$PROJ/canon/sample.md" <<'EOF'
---
name: sample
description: a sample canonical agent prompt
---

# SAMPLE AGENT

This is the canonical body. It must match the harness body exactly.

- rule one
- rule two
EOF

  # A project-local manifest declaring one claude-target agent. Canonical is
  # unversioned (a literal file), so no glob resolution is involved.
  MANIFEST="$PROJ/harness-manifest.json"
  cat > "$MANIFEST" <<'EOF'
{
  "version": 1,
  "agents": [
    {
      "name": "sample",
      "canonical": { "dir": "canon", "file": "sample.md", "versioned": false },
      "targets": [
        { "type": "claude", "path": ".claude/agents/sample.md" }
      ]
    }
  ]
}
EOF
}

teardown() {
  # TD-394: remove the WHOLE per-test root, not just $PROJ. Every other
  # fixture under it (wrap_*, fr149_agent_*, td193_*, …) used to leak, and a
  # leaked root plus a reused PID was the `ln: … File exists` flake. TD-481
  # moved the guarded removal into test_helper (one rule for every suite).
  cleanup_test_temp_dir
}

@test "in-sync compiled harness yields exit 0 and MATCH" {
  # FR-152: compile creates a loadout-anchored symlink (Case A); MATCH verdict
  # is symlink containment + final-component equality against harness.claude.md.
  run bash "$COMPILE" --project-root "$PROJ" --manifest "$MANIFEST" --target claude
  [ "$status" -eq 0 ]
  [ -L "$PROJ/.claude/agents/sample.md" ]

  run bash "$GUARD" --project-root "$PROJ" --manifest "$MANIFEST"
  [ "$status" -eq 0 ]
  [[ "$output" == *"[sample/claude] MATCH"* ]]
  [[ "$output" == *"loadout-anchored"* ]]
  [[ "$output" == *"1 targets — 1 in sync, 0 drifted/missing"* ]]
}

@test "drifted symlink (repointed outside loadout) yields exit 1 and DRIFTED" {
  # FR-152: replace the symlink with one pointing OUTSIDE the loadout. The
  # guard reports DRIFTED with "not loadout-anchored".
  run bash "$COMPILE" --project-root "$PROJ" --manifest "$MANIFEST" --target claude
  [ "$status" -eq 0 ]

  mkdir -p "$PROJ/elsewhere"
  echo "stale body" > "$PROJ/elsewhere/sample.md"
  rm -f "$PROJ/.claude/agents/sample.md"
  ln -s "$PROJ/elsewhere/sample.md" "$PROJ/.claude/agents/sample.md"

  run bash "$GUARD" --project-root "$PROJ" --manifest "$MANIFEST"
  [ "$status" -eq 1 ]
  [[ "$output" == *"[sample/claude] DRIFTED"* ]]
  [[ "$output" == *"not loadout-anchored"* ]]
  [[ "$output" == *"1 targets — 0 in sync, 1 drifted/missing"* ]]
}

@test "never-compiled harness yields exit 1 and MISSING, not a false DRIFTED" {
  # FR-152: symlink absent (compile never ran). MISSING verdict — never
  # DRIFTED — so the operator is told to COMPILE rather than chase a phantom
  # body diff. The target dir exists but no symlink inside.
  run bash "$GUARD" --project-root "$PROJ" --manifest "$MANIFEST"
  [ "$status" -eq 1 ]
  [[ "$output" == *"[sample/claude] MISSING"* ]]
  [[ "$output" == *"absent"* ]]
  # Crucially NOT reported as DRIFTED.
  [[ "$output" != *"DRIFTED"* ]]
  [[ "$output" == *"1 targets — 0 in sync, 1 drifted/missing"* ]]
}

@test "wrapper exits 0 cleanly when the adapter layer is absent (fail-open)" {
  # A repo-root with no core/scripts/cli-adapters at all: the wrapper must
  # skip rather than hard-crash the commit hook on a partial checkout.
  local bare="$TEST_TEMP_DIR/bare_repo_$BATS_TEST_NUMBER"
  mkdir -p "$bare"
  ( cd "$bare" && git init -q )

  run bash -c "cd '$bare' && bash '$WRAPPER'"
  [ "$status" -eq 0 ]
  [[ "$output" == *"skipping drift check"* ]]
}

# ---------------------------------------------------------------------------
# Wrapper-level tests. The wrapper resolves its repo root via
# `git rev-parse --show-toplevel`, runs the guard ONCE against the repo-root
# harness-manifest.json (FR-136 retired the FR-135 CORE_AGENTS stopgap loop)
# and classifies each verdict block by class and by its RESOLVED path (FR-138:
# a project-relative MISSING is FATAL, a home-path one is a NOTICE; TD-396:
# PARITY and any failure no verdict line explains
# are FATAL). To exercise that in isolation we build a synthetic git repo: copy
# the real cli-adapters in (so the guard + _common.sh resolve), drop in a
# manifest declaring ONE agent (`forger`) with a self-contained CLAUDE target,
# and copy the wrapper alongside so it resolves the synthetic root rather than
# the live repo. TD388_WRAPPER_SRC is the one wrapper red-first seam (shared
# with build_mcp_repo): point it at a frozen pre-fix copy.
# ---------------------------------------------------------------------------

# build_wrapper_repo <state>  where state is: match | drifted | missing
# Echoes the synthetic repo root.
build_wrapper_repo() {
  local state="$1"
  local root="$TEST_TEMP_DIR/wrap_${state}_$BATS_TEST_NUMBER"
  mkdir -p "$root/core/scripts/cli-adapters" "$root/scripts" \
           "$root/canon" "$root/.claude/agents"
  ( cd "$root" && git init -q )

  # Real adapters (guard + compiler + helpers) so the guard runs for real.
  cp "$ADAPTERS"/*.sh "$root/core/scripts/cli-adapters/"
  # body-exceptions/ is referenced relative to the adapter dir; copy if present.
  [ -d "$ADAPTERS/body-exceptions" ] \
    && cp -R "$ADAPTERS/body-exceptions" "$root/core/scripts/cli-adapters/"

  # The wrapper under test, copied so it resolves THIS root. TD388_WRAPPER_SRC
  # is the red-first seam (the same one build_mcp_repo reads).
  cp "${TD388_WRAPPER_SRC:-$WRAPPER}" "$root/scripts/validate_harness_drift.sh"

  # Canonical prompt for `forger` (any agent name works: the wrapper has no
  # per-agent list since FR-136; the guard reads the manifest).
  cat > "$root/canon/forger.md" <<'EOF'
---
name: forger
description: synthetic canonical for the wrapper test
---

# FORGER (synthetic)

Canonical body the harness must match.
EOF

  # Manifest at the path the wrapper expects (FR-136: repo root), declaring
  # forger -> claude.
  cat > "$root/harness-manifest.json" <<'EOF'
{
  "version": 1,
  "agents": [
    {
      "name": "forger",
      "canonical": { "dir": "canon", "file": "forger.md", "versioned": false },
      "targets": [
        { "type": "claude", "path": ".claude/agents/forger.md" }
      ]
    }
  ]
}
EOF

  if [ "$state" = "missing" ]; then
    # No harness symlink at all -> guard reports MISSING.
    :
  else
    # FR-152: compile creates a loadout-anchored symlink (no pre-authored
    # real file). Use the synthetic repo's IGRIS_BRAIN_DIR-isolated brain so
    # the assembly lands in the test's loadout, not the live one.
    IGRIS_BRAIN_DIR="$ISOLATED_BRAIN" bash "$root/core/scripts/cli-adapters/compile_harnesses.sh" \
      --project-root "$root" \
      --manifest "$root/harness-manifest.json" \
      --target claude >/dev/null
    if [ "$state" = "drifted" ]; then
      # Replace the symlink with one pointing outside the loadout — guard
      # reports DRIFTED with "not loadout-anchored".
      mkdir -p "$root/elsewhere"
      echo "stale" > "$root/elsewhere/forger.md"
      rm -f "$root/.claude/agents/forger.md"
      ln -s "$root/elsewhere/forger.md" "$root/.claude/agents/forger.md"
    fi
  fi

  echo "$root"
}

@test "wrapper: DRIFTED harness is FATAL -> exit 1" {
  local root
  root="$(build_wrapper_repo drifted)"

  run bash -c "cd '$root' && IGRIS_BRAIN_DIR='$ISOLATED_BRAIN' bash scripts/validate_harness_drift.sh"
  [ "$status" -eq 1 ]
  [[ "$output" == *"[forger/claude] DRIFTED"* ]]
  [[ "$output" == *"FATAL"* ]]
  # A drifted (existing-but-diverged) harness must NOT be excused as MISSING.
  [[ "$output" != *"NOTICE:"* ]]
}

@test "wrapper: project-relative MISSING harness is FATAL -> exit 1 (FR-138)" {
  # FR-138 flipped MISSING back to FATAL for PROJECT-RELATIVE targets. The
  # forger claude target is project-relative (.claude/agents/forger.md), so a
  # never-compiled (absent) harness now hard-fails the gate — it means "you
  # forgot to compile", not "gated and not built yet".
  local root
  root="$(build_wrapper_repo missing)"

  run bash -c "cd '$root' && IGRIS_BRAIN_DIR='$ISOLATED_BRAIN' bash scripts/validate_harness_drift.sh"
  [ "$status" -eq 1 ]
  [[ "$output" == *"[forger/claude] MISSING"* ]]
  [[ "$output" == *"FATAL"* ]]
  [[ "$output" == *"project-relative"* ]]
  [[ "$output" == *"forgot to compile"* ]]
  # The old STOPGAP NOTICE language must be gone.
  [[ "$output" != *"STOPGAP"* ]]
}

@test "wrapper: home-path MISSING target does NOT hard-fail the gate (FR-138 scoping)" {
  # The dominant FR-138 risk: the guard checks every declared target, and
  # home-anchored targets (e.g. ~/.codex/agents/*.toml) are MISSING on any
  # machine that never projected them; that must NOT hard-fail the commit
  # gate — it is out of the gate's scope. Build a repo whose project-relative
  # agent is in sync (MATCH) and whose ONLY MISSING verdict is a home-path
  # agent target.
  #
  # TD-434 (2026-08-31): the original fixture injected a skills surface with a
  # `gemini` converter target — a shape the surfaces schema has since RETIRED
  # (enum is now agents/claude/opencode), so validate_manifest refused the
  # manifest and the wrapper fail-opened (exit 0, ZERO verdicts). Every
  # assertion here except the final `!= *FATAL*` was a non-final bare [[ ]] —
  # vacuous under Bats >= 1.12 (TD-341's class) — which is how a dead fixture
  # stayed "green" on dev machines while ubuntu's bats 1.10 failed it armed
  # (run 33404539413). Re-pinned on a home-anchored AGENT target (the same
  # class the real repo's NOTICE names), under a sandboxed HOME so the target
  # is deterministically MISSING.
  local root
  root="$(build_wrapper_repo match)"

  python3 - "$root/harness-manifest.json" <<'PY'
import json
import sys

path = sys.argv[1]
with open(path, "r", encoding="utf-8") as fh:
    m = json.load(fh)
m["agents"][0]["targets"].append(
    {"type": "codex", "path": "~/.codex/agents/forger.toml"}
)
with open(path, "w", encoding="utf-8") as fh:
    json.dump(m, fh, indent=2)
PY
  local sandbox_home="$TEST_TEMP_DIR/wrap_home_$BATS_TEST_NUMBER"
  mkdir -p "$sandbox_home"

  run bash -c "cd '$root' && HOME='$sandbox_home' IGRIS_BRAIN_DIR='$ISOLATED_BRAIN' bash scripts/validate_harness_drift.sh"
  echo "status=$status output: $output" >&2
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == *"[forger/claude] MATCH"* ]] || return 1
  # The home-path codex agent target is reported MISSING by the guard...
  [[ "$output" == *"[forger/codex] MISSING"* ]] || return 1
  # ...but the wrapper classifies it OUT OF SCOPE: NOTICE, never FATAL.
  [[ "$output" == *"NOTICE:"* ]] || return 1
  [[ "$output" == *"out-of-scope"* ]] || return 1
  [[ "$output" != *"FATAL"* ]] || return 1
}

@test "wrapper: all-MATCH compiled harness -> exit 0, no NOTICE, no FATAL" {
  local root
  root="$(build_wrapper_repo match)"

  run bash -c "cd '$root' && IGRIS_BRAIN_DIR='$ISOLATED_BRAIN' bash scripts/validate_harness_drift.sh"
  [ "$status" -eq 0 ]
  [[ "$output" == *"[forger/claude] MATCH"* ]]
  [[ "$output" != *"NOTICE:"* ]]
  [[ "$output" != *"FATAL"* ]]
}

# ---------------------------------------------------------------------------
# TD-193: ttype-gated body_exception in the drift verifier.
#
# `compile_harnesses.sh` only routes the body-exception sidecar into the
# claude adapter — the codex emitter writes the plain canonical body via
# strip_frontmatter (no appendix). The drift verifier used to apply the
# appendix unconditionally, which produced a false-DRIFTED (body sha
# mismatch) for any agent that combined `body_exception` with a codex
# target. The fix gates `canonical_body_with_exception` on
# `ttype == "claude"`; for non-claude targets the expected body is the
# plain canonical body. The two tests below pin that contract.
# ---------------------------------------------------------------------------

# build_td193_repo <target_type>  where target_type is: claude | codex
# Builds a self-contained scratch project with: canonical containing the
# anchor, a body-exception sidecar JSON under the per-test isolated
# IGRIS_BRAIN_DIR's loadout/body-exceptions/ dir (already exported by
# setup()), a manifest declaring the agent with `body_exception` +
# `layer: "personal"` (so the sidecar resolves under the isolated brain dir,
# NOT the live in-repo body-exceptions/) + the requested target. Echoes the
# project root path.
build_td193_repo() {
  local ttype="$1"
  local root="$TEST_TEMP_DIR/td193_${ttype}_$BATS_TEST_NUMBER"
  mkdir -p "$root/canon" "$IGRIS_BRAIN_DIR/loadout/body-exceptions"

  # Canonical body with the anchor line that the sidecar will append after.
  cat > "$root/canon/sample.md" <<'EOF'
---
name: sample
description: canonical for TD-193 body_exception gate test
---

# SAMPLE AGENT

Body with the anchor below.

## CONSTRAINTS

- rule one
- rule two
EOF

  # Body-exception sidecar under the isolated brain's loadout dir. The
  # `personal` layer keys sidecar resolution to
  # IGRIS_BRAIN_DIR/loadout/body-exceptions/<name>.json — see the `exc_abs`
  # resolution in verify_agents (check_harness_drift.sh) and in
  # project_agents (compile_harnesses.sh).
  cat > "$IGRIS_BRAIN_DIR/loadout/body-exceptions/test_excerpt.json" <<'EOF'
{
  "anchor": "## CONSTRAINTS",
  "insert": ["", "Extra rule for the appendix.", ""]
}
EOF

  if [ "$ttype" = "claude" ]; then
    mkdir -p "$root/.claude/agents"
    # FR-152: claude target is a loadout-anchored symlink the compiler
    # creates; no pre-authored harness file.
    cat > "$root/harness-manifest.json" <<'EOF'
{
  "version": 1,
  "agents": [
    {
      "name": "sample",
      "layer": "personal",
      "canonical": { "dir": "canon", "file": "sample.md", "versioned": false },
      "body_exception": "test_excerpt",
      "targets": [
        { "type": "claude", "path": ".claude/agents/sample.md" }
      ]
    }
  ]
}
EOF
  else
    mkdir -p "$root/.codex/agents"
    cat > "$root/harness-manifest.json" <<'EOF'
{
  "version": 1,
  "agents": [
    {
      "name": "sample",
      "layer": "personal",
      "canonical": { "dir": "canon", "file": "sample.md", "versioned": false },
      "body_exception": "test_excerpt",
      "targets": [
        { "type": "codex", "path": ".codex/agents/sample.toml" }
      ]
    }
  ]
}
EOF
  fi

  echo "$root"
}

@test "TD-193: codex + body_exception compiles + drift-checks MATCH (no false DRIFTED)" {
  # The fix this brief lands. Without the ttype gate the guard applies the
  # appendix to the expected body but the codex emitter wrote the PLAIN
  # canonical body — body sha mismatch -> false DRIFTED. With the gate the
  # expected body for codex is the plain canonical body, matching what the
  # codex emitter actually wrote.
  local root
  root="$(build_td193_repo codex)"

  # Real compile (setup() exports IGRIS_BRAIN_DIR -> the scratch brain that
  # holds the body-exception sidecar; no live overlay is auto-discovered).
  run bash "$COMPILE" --project-root "$root" \
                      --manifest "$root/harness-manifest.json" \
                      --target codex
  [ "$status" -eq 0 ]
  [ -f "$root/.codex/agents/sample.toml" ]

  # Real drift check — must MATCH, not false-DRIFTED.
  run bash "$GUARD" --project-root "$root" \
                      --manifest "$root/harness-manifest.json"
  [ "$status" -eq 0 ]
  [[ "$output" == *"[sample/codex] MATCH"* ]]
  [[ "$output" != *"DRIFTED"* ]]
  [[ "$output" != *"body sha mismatch"* ]]
}

@test "TD-193: claude + body_exception still MATCH (FR-144 regression guard)" {
  # Proves the gate did not regress the claude path under FR-152 α-assembly:
  # claude + body_exception must still ASSEMBLE WITH the appendix into the
  # loadout-resident harness.claude.md, and the symlink resolves there → MATCH.
  # If the gate accidentally bypasses the appendix for claude or the assembly
  # never applies it, this test would surface as a missing appendix in the
  # loadout file (we assert content end-to-end below).
  local root
  root="$(build_td193_repo claude)"

  run bash "$COMPILE" --project-root "$root" \
                      --manifest "$root/harness-manifest.json" \
                      --target claude
  [ "$status" -eq 0 ]
  # Symlink resolves to the loadout-resident harness.claude.md.
  [ -L "$root/.claude/agents/sample.md" ]
  # The assembled harness.claude.md contains the body-exception appendix.
  local resolved
  resolved="$(realpath "$root/.claude/agents/sample.md")"
  grep -q "Extra rule for the appendix." "$resolved"

  run bash "$GUARD" --project-root "$root" \
                      --manifest "$root/harness-manifest.json"
  [ "$status" -eq 0 ]
  [[ "$output" == *"[sample/claude] MATCH"* ]]
  [[ "$output" == *"loadout-anchored"* ]]
  [[ "$output" != *"DRIFTED"* ]]
}

# ---------------------------------------------------------------------------
# FR-149: claude as a first-class harness consumer of the loadout.
#
# Compile-side behavior emits loadout-anchored symlinks for the common case
# (Case A new, Case B repoint). FR-152 retired the Case C real-file body-
# refresh adapter — a regular-file claude target now hard-errors at compile
# (refuse-to-clobber). The drift verifier MUST report the symlink target's
# realpath containment under $BRAIN_DIR/loadout/ (L-515). Pairs line-for-line
# with compile.
# ---------------------------------------------------------------------------

# build_fr149_agent_project: helper to seed a per-test project with ONE
# loadout-anchored canonical (so $BRAIN_DIR/loadout/agents/<name>/<file>
# points at a real file) and a claude target at .claude/agents/<name>.md.
# Returns project root via stdout.
build_fr149_agent_project() {
  local name="$1"
  local root="$TEST_TEMP_DIR/fr149_agent_${name}_$BATS_TEST_NUMBER"
  local loadout_dir="$IGRIS_BRAIN_DIR/loadout/agents/$name"
  mkdir -p "$root/.claude/agents" "$loadout_dir"
  cat > "$loadout_dir/system-prompt-v1.0.md" <<EOF
---
name: $name
description: canonical body for FR-149 loadout-anchored test
---

# $name AGENT

Loadout-anchored canonical body.
EOF
  cat > "$root/harness-manifest.json" <<EOF
{
  "version": 1,
  "agents": [
    {
      "name": "$name",
      "layer": "personal",
      "canonical": {
        "dir": "$loadout_dir",
        "versioned": true,
        "glob": "system-prompt-v*.md"
      },
      "targets": [
        { "type": "claude", "path": ".claude/agents/$name.md" }
      ]
    }
  ]
}
EOF
  echo "$root"
}

@test "FR-149: loadout-anchored claude AGENT symlink yields MATCH" {
  local root
  root="$(build_fr149_agent_project demo)"
  # Compile creates the symlink (Case A — target absent).
  run bash "$COMPILE" --project-root "$root" \
                      --manifest "$root/harness-manifest.json" --target claude
  [ "$status" -eq 0 ]
  [[ "$output" == *"creating claude symlink"* ]]
  # The symlink resolves under $BRAIN_DIR/loadout/. Realpath both sides so
  # macOS `/var` → `/private/var` doesn't produce a false negative.
  [ -L "$root/.claude/agents/demo.md" ]
  local resolved loadout_real
  resolved="$(realpath "$root/.claude/agents/demo.md")"
  loadout_real="$(realpath "$IGRIS_BRAIN_DIR/loadout")"
  case "$resolved" in
    "$loadout_real"/*) : ;;
    *)  printf 'expected under %s, got: %s\n' "$loadout_real" "$resolved" >&2; false ;;
  esac
  # Drift verifier returns MATCH on the symlink path.
  run bash "$GUARD" --project-root "$root" \
                      --manifest "$root/harness-manifest.json"
  [ "$status" -eq 0 ]
  [[ "$output" == *"[demo/claude] MATCH"* ]]
  [[ "$output" == *"loadout-anchored"* ]]
}

@test "FR-149: legacy claude AGENT symlink (non-loadout) yields DRIFTED" {
  local root
  root="$(build_fr149_agent_project demo)"
  # Pre-create a symlink pointing OUTSIDE the loadout — simulates legacy
  # reference-mode state pre-FR-149.
  mkdir -p "$root/consumer-side"
  cat > "$root/consumer-side/demo.md" <<'EOF'
legacy consumer-side body
EOF
  ln -s "$root/consumer-side/demo.md" "$root/.claude/agents/demo.md"
  # Drift verifier WITHOUT a recompile reports DRIFTED with the migrate hint.
  run bash "$GUARD" --project-root "$root" \
                      --manifest "$root/harness-manifest.json"
  [ "$status" -eq 1 ]
  [[ "$output" == *"[demo/claude] DRIFTED"* ]]
  [[ "$output" == *"not loadout-anchored"* ]]
  [[ "$output" == *"igris harness compile"* ]]
}

@test "FR-149: claude AGENT repoint then drift MATCH (auto-migration end-to-end)" {
  local root
  root="$(build_fr149_agent_project demo)"
  # Pre-create a legacy non-loadout symlink.
  mkdir -p "$root/consumer-side"
  echo "legacy" > "$root/consumer-side/demo.md"
  ln -s "$root/consumer-side/demo.md" "$root/.claude/agents/demo.md"
  # Compile auto-migrates (Case B repoint).
  run bash "$COMPILE" --project-root "$root" \
                      --manifest "$root/harness-manifest.json" --target claude
  [ "$status" -eq 0 ]
  [[ "$output" == *"migrating legacy claude symlink"* ]]
  # Symlink now points at the loadout. Realpath both sides for macOS.
  local resolved loadout_real
  resolved="$(realpath "$root/.claude/agents/demo.md")"
  loadout_real="$(realpath "$IGRIS_BRAIN_DIR/loadout")"
  case "$resolved" in
    "$loadout_real"/*) : ;;
    *)  printf 'expected under %s, got: %s\n' "$loadout_real" "$resolved" >&2; false ;;
  esac
  # Drift verifier returns MATCH.
  run bash "$GUARD" --project-root "$root" \
                      --manifest "$root/harness-manifest.json"
  [ "$status" -eq 0 ]
  [[ "$output" == *"[demo/claude] MATCH"* ]]
}

@test "FR-152: real-file claude AGENT target refuses-to-clobber at compile" {
  # FR-152 retires the FR-149 Case C back-compat (the script that did
  # body-refresh on a real-file claude target is deleted). A pre-existing
  # regular file at the claude target now HARD-ERRORS at compile time, and
  # the drift verifier reports it DRIFTED with the same "remove manually"
  # message. The file is left UNCHANGED so the operator can inspect.
  local root
  root="$(build_fr149_agent_project demo)"
  cat > "$root/.claude/agents/demo.md" <<'EOF'
---
name: demo
description: hand-authored harness file
---

placeholder body — should NOT be clobbered by compile
EOF
  local before
  before="$(cat "$root/.claude/agents/demo.md")"

  # Compile: hard-error refuse-to-clobber, the file is unchanged.
  run bash "$COMPILE" --project-root "$root" \
                      --manifest "$root/harness-manifest.json" --target claude
  [ "$status" -ne 0 ]
  [[ "$output" == *"refuse to clobber"* ]]
  [[ "$output" == *"$root/.claude/agents/demo.md"* ]]
  # TD-209: batched refuse-to-clobber summary block. Per-file ERROR line + FAIL
  # row are preserved above; the consolidated block emits a header, lists the
  # refused path, and ends in a copy-pasteable recovery command line.
  [[ "$output" == *"Refuse-to-clobber: 1 non-symlink target(s) blocked compile:"* ]]
  [[ "$output" == *"Recovery — inspect the files above"* ]]
  [[ "$output" == *"rm "*"$root/.claude/agents/demo.md"*" && igris harness compile"* ]]
  # File unchanged + still a regular file (NOT a symlink).
  [ -f "$root/.claude/agents/demo.md" ]
  [ ! -L "$root/.claude/agents/demo.md" ]
  [ "$(cat "$root/.claude/agents/demo.md")" = "$before" ]

  # Drift verifier returns DRIFTED with the matching "non-symlink target" reason.
  run bash "$GUARD" --project-root "$root" \
                      --manifest "$root/harness-manifest.json"
  [ "$status" -eq 1 ]
  [[ "$output" == *"[demo/claude] DRIFTED"* ]]
  [[ "$output" == *"non-symlink target"* ]]
  [[ "$output" == *"remove manually"* ]]
}

# Helper for claude/symlink SKILLS drift tests. Seeds a per-test project
# whose source is loadout-anchored (under $IGRIS_BRAIN_DIR/loadout/skills/).
build_fr149_skill_project() {
  local skill_name="$1"
  local loadout_skill_dir="$IGRIS_BRAIN_DIR/loadout/skills/$skill_name"
  mkdir -p "$PROJ/.claude/skills" "$loadout_skill_dir"
  cat > "$loadout_skill_dir/SKILL.md" <<EOF
---
name: $skill_name
description: loadout-anchored skill for FR-149 drift
---

body
EOF
  cat > "$PROJ/harness-manifest.json" <<EOF
{
  "version": 1,
  "agents": [],
  "surfaces": {
    "skills": [
      {
        "source": "$IGRIS_BRAIN_DIR/loadout/skills",
        "layer": "personal",
        "targets": [
          { "type": "claude", "method": "symlink", "path": ".claude/skills" }
        ]
      }
    ]
  }
}
EOF
}

@test "FR-149: loadout-anchored claude SKILL symlink yields MATCH on drift" {
  skip "FR-212d: custom claude SKILL symlink drift retired (skills delegate to the skills CLI; drift = tool idempotent re-check)"
  build_fr149_skill_project demo
  # Compile creates the symlink.
  run bash "$COMPILE" --project-root "$PROJ" --surface skills
  [ "$status" -eq 0 ]
  [ -L "$PROJ/.claude/skills/demo" ]
  # Drift verifier returns MATCH.
  run bash "$GUARD" --project-root "$PROJ"
  [ "$status" -eq 0 ]
  [[ "$output" == *"[skills/claude] MATCH"* ]]
}

@test "FR-149: non-loadout claude SKILL symlink yields DRIFTED" {
  skip "FR-212d: custom claude SKILL symlink drift retired (skills delegate to the skills CLI; drift = tool idempotent re-check)"
  build_fr149_skill_project demo
  # Pre-create a symlink pointing OUTSIDE the loadout.
  mkdir -p "$PROJ/.claude/skills" "$PROJ/elsewhere/demo"
  echo "x" > "$PROJ/elsewhere/demo/SKILL.md"
  ln -s "$PROJ/elsewhere/demo" "$PROJ/.claude/skills/demo"
  # Drift verifier WITHOUT recompile reports DRIFTED.
  run bash "$GUARD" --project-root "$PROJ"
  [ "$status" -eq 1 ]
  [[ "$output" == *"[skills/claude] DRIFTED"* ]]
  [[ "$output" == *"not loadout-anchored"* ]]
  [[ "$output" == *"igris harness compile"* ]]
}

# ---------------------------------------------------------------------------
# FR-152: agent harness unification — each target type gets its own
# loadout-resident file `<BRAIN_DIR>/loadout/agents/<name>/harness.<label>.<ext>`,
# assembled from frontmatter + body at compile/vendor time. See L-519 §18.1.
# ---------------------------------------------------------------------------

# build_fr152_agent_project <name> <ttype>  where ttype ∈ claude|codex.
# Seeds a project with FR-151-shape vendored frontmatter.claude.md + system-prompt-v1.md
# at $IGRIS_BRAIN_DIR/loadout/agents/<name>/ and a manifest declaring the
# requested target type. Mirrors build_fr149_agent_project but addresses the
# new FR-151 split-canonical shape. Echoes the project root.
build_fr152_agent_project() {
  local name="$1"
  local ttype="$2"
  local root="$TEST_TEMP_DIR/fr152_agent_${name}_${ttype}_$BATS_TEST_NUMBER"
  local loadout_dir="$IGRIS_BRAIN_DIR/loadout/agents/$name"
  local target_dir target_path
  case "$ttype" in
    claude) target_dir="$root/.claude/agents"; target_path=".claude/agents/$name.md" ;;
    codex)  target_dir="$root/.codex/agents";  target_path=".codex/agents/$name.toml" ;;
    *) echo "unknown ttype: $ttype" >&2; return 1 ;;
  esac
  mkdir -p "$target_dir" "$loadout_dir"
  # FR-151 sidecar shape: separate frontmatter.claude.md + system-prompt-vN.md.
  cat > "$loadout_dir/frontmatter.claude.md" <<EOF
---
name: $name
description: FR-152 split-shape canonical for $ttype
---
EOF
  cat > "$loadout_dir/system-prompt-v1.0.md" <<EOF
# $name AGENT

FR-152 body from the FR-151 split-shape sidecar.
EOF
  cat > "$root/harness-manifest.json" <<EOF
{
  "version": 1,
  "agents": [
    {
      "name": "$name",
      "layer": "personal",
      "canonical": {
        "dir": "$loadout_dir",
        "versioned": true,
        "glob": "system-prompt-v*.md"
      },
      "targets": [
        { "type": "$ttype", "path": "$target_path" }
      ]
    }
  ]
}
EOF
  echo "$root"
}

@test "FR-152: claude AGENT cold compile creates symlink to loadout harness.claude.md" {
  local root
  root="$(build_fr152_agent_project demo claude)"
  run bash "$COMPILE" --project-root "$root" \
                      --manifest "$root/harness-manifest.json" --target claude
  [ "$status" -eq 0 ]
  [[ "$output" == *"creating claude symlink"* ]]
  # Symlink resolves under $BRAIN_DIR/loadout/agents/<name>/harness.claude.md.
  [ -L "$root/.claude/agents/demo.md" ]
  local resolved expected
  resolved="$(realpath "$root/.claude/agents/demo.md")"
  expected="$(realpath "$IGRIS_BRAIN_DIR/loadout/agents/demo/harness.claude.md")"
  [ "$resolved" = "$expected" ]
  # Drift verifier returns MATCH.
  run bash "$GUARD" --project-root "$root" \
                      --manifest "$root/harness-manifest.json"
  [ "$status" -eq 0 ]
  [[ "$output" == *"[demo/claude] MATCH"* ]]
  [[ "$output" == *"loadout-anchored"* ]]
}

@test "FR-152/FR-158: claude and opencode symlinks resolve to DIFFERENT per-harness files" {
  # FR-158: one derived file per harness (claude → harness.claude.md, opencode →
  # harness.opencode.md), both loadout-resident in the SAME agent dir.
  local root="$TEST_TEMP_DIR/fr152_both_$BATS_TEST_NUMBER"
  local loadout_dir="$IGRIS_BRAIN_DIR/loadout/agents/twin"
  mkdir -p "$root/.claude/agents" "$root/.opencode/agent" "$loadout_dir"
  cat > "$loadout_dir/frontmatter.claude.md" <<'EOF'
---
name: twin
description: FR-158 per-harness derived outputs
---
EOF
  cat > "$loadout_dir/system-prompt-v1.0.md" <<'EOF'
# TWIN AGENT

Shared body across claude + opencode consumers.
EOF
  cat > "$root/harness-manifest.json" <<EOF
{ "version": 1, "agents": [ {
  "name": "twin", "layer": "personal",
  "canonical": { "dir": "$loadout_dir", "versioned": true, "glob": "system-prompt-v*.md" },
  "targets": [
    { "type": "claude", "path": ".claude/agents/twin.md" },
    { "type": "opencode", "path": ".opencode/agent/twin.md" }
  ] } ] }
EOF
  run bash "$COMPILE" --project-root "$root" \
                      --manifest "$root/harness-manifest.json"
  [ "$status" -eq 0 ]
  # Claude side — realpath traverses the symlink to harness.claude.md.
  [ -L "$root/.claude/agents/twin.md" ]
  local c_resolved
  c_resolved="$(realpath "$root/.claude/agents/twin.md")"
  [[ "$c_resolved" == *"/harness.claude.md" ]]
  [ -L "$root/.opencode/agent/twin.md" ] || return 1
  local o_resolved
  o_resolved="$(realpath "$root/.opencode/agent/twin.md")"
  [[ "$o_resolved" == *"/harness.opencode.md" ]] || return 1
  # Both loadout-resident files live in the SAME agent dir.
  local c_dir o_dir
  c_dir="$(dirname "$c_resolved")"
  o_dir="$(dirname "$o_resolved")"
  [ "$c_dir" = "$o_dir" ]
}

@test "FR-159: codex AGENT compile via TS assembleCodexHarness path emits 3-key TOML + drift MATCH" {
  # FR-159 retires sync_codex_agents.sh in favor of TS assembleCodexHarness
  # (vendor-side) + bash assemble_codex_harness_into_loadout (compile-side
  # fallback for core agents). Compile dispatch routes through
  # compile_md_agent_target "codex", which copies
  # <BRAIN_DIR>/loadout/agents/<name>/harness.codex.toml to the target. The
  # drift verdict compares the two files (BR-135).
  local root
  root="$(build_fr152_agent_project demo codex)"
  run bash "$COMPILE" --project-root "$root" \
                      --manifest "$root/harness-manifest.json" --target codex
  [ "$status" -eq 0 ]
  # Target is a regular file, not a symlink: Codex refuses a linked agent file.
  [ -f "$root/.codex/agents/demo.toml" ] || return 1
  [ ! -L "$root/.codex/agents/demo.toml" ] || return 1
  # It has the bytes of the loadout-resident harness.codex.toml.
  cmp "$root/.codex/agents/demo.toml" \
      "$IGRIS_BRAIN_DIR/loadout/agents/demo/harness.codex.toml" || return 1
  # The TOML's description came from the FR-151 frontmatter.claude.md sidecar.
  grep -q 'description = "FR-152 split-shape canonical for codex"' \
       "$root/.codex/agents/demo.toml"
  # The TOML's developer_instructions body came from the system-prompt-v1.0.md.
  grep -q "FR-152 body from the FR-151 split-shape sidecar" \
       "$root/.codex/agents/demo.toml"
  # And `name` came from the frontmatter sidecar.
  grep -q 'name = "demo"' "$root/.codex/agents/demo.toml"

  # Drift verifier returns MATCH for codex (content verdict, BR-135).
  run bash "$GUARD" --project-root "$root" \
                      --manifest "$root/harness-manifest.json"
  [ "$status" -eq 0 ]
  [[ "$output" == *"[demo/codex] MATCH"* ]]
}

@test "FR-152: codex AGENT compile with inline-frontmatter canonical (TD-195 fallback)" {
  # No frontmatter.claude.md sidecar; canonical has inline frontmatter (the shape of
  # today's 7 igris-core agents). The compile-side resolve_or_extract_frontmatter
  # helper extracts to a tempfile and passes it to the refactored adapter.
  local root="$TEST_TEMP_DIR/fr152_inline_$BATS_TEST_NUMBER"
  mkdir -p "$root/canon" "$root/.codex/agents"
  cat > "$root/canon/inline.md" <<'EOF'
---
name: inline
description: TD-195 fallback — inline frontmatter only
---

# INLINE AGENT

Body for the TD-195 fallback path.
EOF
  cat > "$root/harness-manifest.json" <<'EOF'
{ "version": 1, "agents": [ {
  "name": "inline",
  "canonical": { "dir": "canon", "file": "inline.md", "versioned": false },
  "targets": [ { "type": "codex", "path": ".codex/agents/inline.toml" } ]
} ] }
EOF
  run bash "$COMPILE" --project-root "$root" \
                      --manifest "$root/harness-manifest.json" --target codex
  [ "$status" -eq 0 ]
  [ -f "$root/.codex/agents/inline.toml" ]
  grep -q 'description = "TD-195 fallback — inline frontmatter only"' \
       "$root/.codex/agents/inline.toml"
  grep -q "Body for the TD-195 fallback path" "$root/.codex/agents/inline.toml"
}

@test "FR-152: claude AGENT cold compile with inline-frontmatter canonical (TD-195 compile-time α-assembly fallback)" {
  # Core agents don't have an FR-151 frontmatter.claude.md sidecar yet. The compile-
  # side assemble_agent_harness_into_loadout helper extracts inline
  # frontmatter from the canonical and builds harness.claude.md in the loadout; the
  # claude symlink then resolves there. This pins the D4 fallback path.
  local root="$TEST_TEMP_DIR/fr152_inline_claude_$BATS_TEST_NUMBER"
  mkdir -p "$root/canon" "$root/.claude/agents"
  cat > "$root/canon/core.md" <<'EOF'
---
name: core
description: TD-195 fallback — inline frontmatter only (claude side)
---

# CORE AGENT (TD-195)

Body assembled from inline frontmatter + canonical body.
EOF
  cat > "$root/harness-manifest.json" <<'EOF'
{ "version": 1, "agents": [ {
  "name": "core",
  "canonical": { "dir": "canon", "file": "core.md", "versioned": false },
  "targets": [ { "type": "claude", "path": ".claude/agents/core.md" } ]
} ] }
EOF
  run bash "$COMPILE" --project-root "$root" \
                      --manifest "$root/harness-manifest.json" --target claude
  [ "$status" -eq 0 ]
  [ -L "$root/.claude/agents/core.md" ]
  # The loadout's harness.claude.md was assembled by the D4 fallback.
  local loadout_file="$IGRIS_BRAIN_DIR/loadout/agents/core/harness.claude.md"
  [ -f "$loadout_file" ]
  # Both frontmatter (preserved) + body are present in harness.claude.md.
  grep -q '^name: core$' "$loadout_file"
  grep -q "Body assembled from inline frontmatter" "$loadout_file"
  # Drift MATCH.
  run bash "$GUARD" --project-root "$root" \
                      --manifest "$root/harness-manifest.json"
  [ "$status" -eq 0 ]
  [[ "$output" == *"[core/claude] MATCH"* ]]
}

@test "FR-152: claude AGENT compile is idempotent — no churn on a second run" {
  # FR-152: assembly is deterministic, so two compiles produce identical
  # loadout harness.claude.md bytes and the symlink's resolved target is unchanged.
  local root
  root="$(build_fr152_agent_project demo claude)"
  run bash "$COMPILE" --project-root "$root" \
                      --manifest "$root/harness-manifest.json" --target claude
  [ "$status" -eq 0 ]
  local first_sha
  first_sha="$(shasum "$IGRIS_BRAIN_DIR/loadout/agents/demo/harness.claude.md" \
                | awk '{print $1}')"
  local first_resolved
  first_resolved="$(realpath "$root/.claude/agents/demo.md")"

  run bash "$COMPILE" --project-root "$root" \
                      --manifest "$root/harness-manifest.json" --target claude
  [ "$status" -eq 0 ]
  local second_sha
  second_sha="$(shasum "$IGRIS_BRAIN_DIR/loadout/agents/demo/harness.claude.md" \
                 | awk '{print $1}')"
  local second_resolved
  second_resolved="$(realpath "$root/.claude/agents/demo.md")"

  [ "$first_sha" = "$second_sha" ]
  [ "$first_resolved" = "$second_resolved" ]
}

@test "FR-158: drift on harness.claude.md does NOT flag harness.opencode.md (independent verdicts)" {
  # Per-harness derived outputs mean per-harness drift verdicts. Corrupt one;
  # the other stays MATCH.
  local root="$TEST_TEMP_DIR/fr158_indep_$BATS_TEST_NUMBER"
  local loadout_dir="$IGRIS_BRAIN_DIR/loadout/agents/indep"
  mkdir -p "$root/.claude/agents" "$root/.opencode/agent" "$loadout_dir"
  cat > "$loadout_dir/frontmatter.claude.md" <<'EOF'
---
name: indep
description: per-harness independent verdicts
---
EOF
  cat > "$loadout_dir/system-prompt-v1.0.md" <<'EOF'
# INDEP

Body for independent-verdict test.
EOF
  cat > "$root/harness-manifest.json" <<EOF
{ "version": 1, "agents": [ {
  "name": "indep", "layer": "personal",
  "canonical": { "dir": "$loadout_dir", "versioned": true, "glob": "system-prompt-v*.md" },
  "targets": [
    { "type": "claude", "path": ".claude/agents/indep.md" },
    { "type": "opencode", "path": ".opencode/agent/indep.md" }
  ] } ] }
EOF
  run bash "$COMPILE" --project-root "$root" \
                      --manifest "$root/harness-manifest.json"
  [ "$status" -eq 0 ]
  # Corrupt only the claude derived output by repointing the symlink off-loadout.
  rm "$root/.claude/agents/indep.md"
  mkdir -p "$root/elsewhere"
  echo "stale" > "$root/elsewhere/indep.md"
  ln -s "$root/elsewhere/indep.md" "$root/.claude/agents/indep.md"
  run bash "$GUARD" --project-root "$root" \
                      --manifest "$root/harness-manifest.json"
  [ "$status" -eq 1 ]
  [[ "$output" == *"[indep/claude] DRIFTED"* ]]
  [[ "$output" == *"[indep/opencode] MATCH"* ]]
}

# ---------------------------------------------------------------------------
# TD-388: the sibling-worktree MCP exemption.
#
# MECHANISM UNDER TEST. The harness MCP configs (~/.claude.json and friends) are
# HOME-anchored, so every worktree of a repo SHARES them; the projected entry
# names a build artifact INSIDE one checkout. With N worktrees, the N-1 that did
# not compile last each see `mcp/<name>/<harness>` DRIFTED on `args`, and the
# gate's own remedy (`igris harness compile`) would re-point the shared config
# away from the other worktree's live session. The wrapper therefore downgrades
# EXACTLY that class to a non-fatal WORKTREE NOTICE.
#
# WHICH CONDITION EACH TEST ACTUALLY GUARDS — rewritten after mutation testing
# refuted the first version of this map. Read the "guards" column as a claim
# that a mutation of that condition turns the listed test RED, because that is
# how each row was established.
#
#   1. >=1 LIVE sibling worktree  -> W2 (none), W3a (removed), W3b (prunable).
#      GUARDED: mutating condition 1 reds these.
#   2. block is `mcp/*`           -> NO TEST, and none is possible today.
#      NOT GUARDED, deliberately. Condition 2 is REDUNDANT with condition 4:
#      the clause condition 4 requires is emitted at exactly one line in the
#      whole tree (the `DRIFTED:*)` arm of `verify_mcp_entry_drift`),
#      so no non-mcp block can reach the branch anyway. Deleting condition 2
#      alone reds NOTHING. It stays as defence-in-depth against a FUTURE
#      surface that starts printing `differing key(s)`; it cannot be pinned
#      until such an emitter exists. Do not claim W5/W5b cover it — they do not
#      (though condition 2 IS one of the three that jointly hold the agent
#      surface; see the lattice below).
#   3. config is out-of-repo      -> W9 and W9b, one per CLAUSE.
#      GUARDED, by two behavioural PAIRS, because the condition has two halves
#      with different reachable red states:
#        * W9  — the "outside REPO_ROOT" half. Identical args-only drift, same
#          live sibling, config INSIDE vs OUTSIDE the repo. Hardwiring
#          condition 3 to True reds the inside arm.
#        * W9b — the "ABSOLUTE" half, which is the ONLY thing separating
#          is_out_of_repo() from the naive `not is_project_relative(path)`:
#          the two agree on every absolute path, so W9 alone cannot tell them
#          apart. W9b names the same out-of-repo file by a RELATIVE path — an
#          ACCEPTED INPUT class to the guard, not an observed operator practice
#          (every default config path is absolute, and IGRIS_MCP_CLAUDE_CONFIG
#          is documented only as the test-sandbox seam) — real wrapper FATAL,
#          naive inversion exempt.
#      Before these existed the condition had ZERO coverage: swapping in the
#      naive inversion, hardwiring True, and deleting condition 2 alongside
#      either, all survived the entire suite.
#   4. only args|command differ   -> W4a (env only), W4b (args+env), W6 (a
#      reason with no `differing key(s)` clause at all), W1c (command-only IS
#      exempt). NOT W5/W5b — see the lattice below.
#      GUARDED: deleting the whole condition reds W4a, W4b and W6.
#
# THE AGENT SURFACE IS HELD BY A SUFFICIENCY LATTICE, NOT BY ANY ONE ROW ABOVE.
# Measured over every subset of {2,3,4}:
#
#     turned off:  {2} {3} {4} {2,3} {2,4} {3,4}  -> W5/W5b GREEN
#     turned off:  {2,3,4}                        -> W5/W5b RED
#
# Conditions 2, 3 and 4 are EACH INDEPENDENTLY SUFFICIENT, because an agent
# DRIFTED block fails all three simultaneously: it is named `forger/claude`
# (no `mcp/` prefix, cond 2); it prints `target :` / `expected :` /
# `symlink target:`, none of which pathline_re matches, so path="" and
# is_out_of_repo("") is False (cond 3); and no agent reason carries a
# `differing key(s)` clause (cond 4).
#
# METHOD NOTE — this is why two earlier versions of this map were wrong: in a
# conjunction, SINGLE-CONDITION mutation cannot, on its own, establish which
# condition guards a property. When MORE THAN ONE condition is independently
# sufficient — as all three are here — NO singleton mutation can red the test,
# so every singleton looks harmless and the exclusive story built from that is
# false.
# (With exactly one sufficient condition the singleton DOES red, and does
# attribute; you cannot know which case you are in without measuring.)
# Attribution needs the SUBSET LATTICE; singletons plus one triple will
# fit an exclusive story that is false. Do not write a third exclusive claim.
#
# Plus W7 (IGRIS_DRIFT_STRICT_WORKTREE=1) and W8 (the pathline_re no-op).
#
# COVERAGE LIMIT, stated rather than implied: every fixture here drives the
# CLAUDE harness. The predicate reads only the block-name prefix, the config
# path and the reason text, so it is harness-agnostic by construction — but no
# non-claude harness has been driven through the exemption by a test.
#
# HERMETIC BY CONSTRUCTION: every fixture is a synthetic git repo under
# $TEST_TEMP_DIR with its own worktrees, an isolated IGRIS_BRAIN_DIR, and a
# scratch MCP config reached through the documented IGRIS_MCP_CLAUDE_CONFIG
# seam. No test reads or writes the operator's real ~/.claude.json, and no test
# runs `igris harness compile` against a real harness config.
#
# IGRIS_CLI=false in every drift run: the guard's descriptor<->npx agent-id
# probe (`igris loadout list-mcp-agents`) has no business running here, and its
# documented graceful degradation is a stderr SKIP, not a verdict.
# ---------------------------------------------------------------------------

# The canonical MCP shape the fixture manifest declares. The claude expected
# shape derived from it is {args, command, env, type} — so an on-disk entry that
# differs ONLY in args[0] yields exactly `differing key(s): args`.
TD388_CANON_ARG="/canonical/checkout/cli/dist/index.js"

# build_mcp_repo <slug> [with_agent]
#   Echoes the synthetic repo root. `with_agent` = "agent" also declares a
#   project-relative claude AGENT target (used by the mixed-verdict tests).
build_mcp_repo() {
  local slug="$1"
  local with_agent="${2:-}"
  local root="$TEST_TEMP_DIR/td388_${slug}_$BATS_TEST_NUMBER"
  mkdir -p "$root/core/scripts/cli-adapters" "$root/scripts" \
           "$root/canon" "$root/.claude/agents"
  (
    cd "$root" || exit 1
    git init -q
    # `git worktree add` needs a born HEAD.
    git -c user.email=td388@example.invalid -c user.name=td388 \
        commit -q --allow-empty -m init
  )

  cp "$ADAPTERS"/*.sh "$root/core/scripts/cli-adapters/"
  [ -d "$ADAPTERS/body-exceptions" ] \
    && cp -R "$ADAPTERS/body-exceptions" "$root/core/scripts/cli-adapters/"

  # The wrapper under test. TD388_WRAPPER_SRC is the red-first seam: point it at
  # a pre-fix copy to reproduce the failure the exemption removes.
  cp "${TD388_WRAPPER_SRC:-$WRAPPER}" "$root/scripts/validate_harness_drift.sh"

  cat > "$root/canon/forger.md" <<'EOF'
---
name: forger
description: synthetic canonical for the TD-388 worktree tests
---

# FORGER (synthetic)

Canonical body the harness must match.
EOF

  local agents_json='[]'
  if [ "$with_agent" = "agent" ]; then
    agents_json='[
    {
      "name": "forger",
      "canonical": { "dir": "canon", "file": "forger.md", "versioned": false },
      "targets": [
        { "type": "claude", "path": ".claude/agents/forger.md" }
      ]
    }
  ]'
  fi

  cat > "$root/harness-manifest.json" <<EOF
{
  "version": 1,
  "agents": $agents_json,
  "surfaces": {
    "mcp_servers": [
      {
        "name": "igris-brain",
        "canonical": {
          "command": "node",
          "args": ["$TD388_CANON_ARG"],
          "env": {},
          "startup_timeout_sec": 30
        },
        "targets": [ { "type": "claude", "method": "merge" } ]
      }
    ]
  }
}
EOF

  if [ "$with_agent" = "agent" ]; then
    # DANGER, LEARNED THE HARD WAY (TD-388 build incident): a bare
    # `compile_harnesses.sh` runs the MCP projection pass too, and that pass
    # writes the harness config at its DEFAULT home-anchored path. The
    # IGRIS_MCP_*_CONFIG seams are DRIFT-SIDE ONLY — at the time of the
    # incident neither compile_harnesses.sh nor the TS projector read them —
    # so pointing them at a temp dir would have been a guard that proves
    # nothing. The first version of this fixture therefore merged its own
    # canonical `args` straight into the operator's REAL ~/.claude.json: the
    # fixture performed the exact destructive act this brief exists to stop
    # the gate from recommending.
    #
    # The guarantee is now STRUCTURAL, not an argument: compile is handed a
    # SEPARATE, agents-only manifest that contains no `surfaces` key at all, so
    # there is no MCP block for any pass to project, whatever flags it gets.
    # `--surface agents` is kept as a second, weaker belt. The drift run still
    # uses the full harness-manifest.json (with the MCP block), because drift
    # DOES honour IGRIS_MCP_CLAUDE_CONFIG.
    # Since TD-390 compile REFUSES its MCP pass when any IGRIS_MCP_*_CONFIG is
    # set (test/harness_mcp_seam_guard.test.bash); the agents-only manifest
    # stays this fixture's primary, structural guard and the refusal is the
    # belt — it would fire only if an MCP row ever reached the pass.
    # Pinned by the "fixture safety" test below — do not fold the two manifests
    # back together.
    local compile_manifest="$root/.td388-compile-agents-only.json"
    cat > "$compile_manifest" <<EOF
{
  "version": 1,
  "agents": $agents_json
}
EOF
    IGRIS_BRAIN_DIR="$ISOLATED_BRAIN" \
      bash "$root/core/scripts/cli-adapters/compile_harnesses.sh" \
        --project-root "$root" \
        --manifest "$compile_manifest" \
        --surface agents \
        --target claude >/dev/null
  fi

  echo "$root"
}

# add_sibling_worktree <repo_root> <slug>
#   Sets TD388_SIBLING and returns NON-ZERO if the worktree is not live.
#
# It deliberately does NOT echo the path, so it cannot be called inside `$( )`
# — a helper in a command substitution runs in a subshell and its failure is
# invisible to the test. Every caller must write:
#
#     add_sibling_worktree "$root" <slug> || return 1
#     sib="$TD388_SIBLING"
#
# WHY THE ASSERTION LIVES IN THE HELPER. A test whose premise is "a LIVE
# sibling worktree exists" proves nothing if `git worktree add` silently
# failed: W5b would quietly degrade into W2 (agent drift, NO sibling -> FATAL)
# and still pass. That is not hypothetical — sentinel hit exactly this failure
# mode from a concurrent bats run, because test_helper.bash uses
# TEST_TEMP_DIR was PID-keyed (igris-test-$$) and leaked roots, so a test on a
# reused PID inherited a dead test's fixtures (TD-394). Putting the check in one
# place makes it impossible for a new test to forget it.
add_sibling_worktree() {
  local root="$1"
  local sib="$TEST_TEMP_DIR/td388_sib_${2}_$BATS_TEST_NUMBER"
  git -C "${root:?}" worktree add -q -b "td388-$2-$BATS_TEST_NUMBER" "$sib" >/dev/null 2>&1
  if [ ! -d "$sib" ]; then
    echo "FIXTURE PRECONDITION FAILED: sibling worktree not live at $sib" >&2
    return 1
  fi
  TD388_SIBLING="$sib"
  return 0
}

# write_mcp_config <file> <args0> [extra_env_json]
# Writes an on-disk claude entry that matches the expected shape EXCEPT for
# args[0] (and, when given, an extra env key).
write_mcp_config() {
  local cfg="$1"
  local args0="$2"
  # NOT `${3:-{\}}` — bash 3.2 (the macOS system bash this suite runs under)
  # leaves the backslash in, producing `{\}` and therefore an UNPARSEABLE
  # config. Every 2-arg caller would then get a `config unparseable` DRIFTED
  # and a FATAL, i.e. the negative tests would pass for the wrong reason.
  local extra_env="$3"
  [ -n "$extra_env" ] || extra_env='{}'
  cat > "$cfg" <<EOF
{
  "mcpServers": {
    "igris-brain": {
      "args": ["$args0"],
      "command": "node",
      "env": $extra_env,
      "type": "stdio"
    }
  }
}
EOF
}

# run_wrapper <repo_root> <config> [extra env assignments...]
run_wrapper() {
  local root="$1"
  local cfg="$2"
  shift 2
  run bash -c "cd '$root' && IGRIS_BRAIN_DIR='$ISOLATED_BRAIN' IGRIS_CLI=false \
    IGRIS_MCP_CLAUDE_CONFIG='$cfg' $* bash scripts/validate_harness_drift.sh"
}

# --- W1: the core case ------------------------------------------------------

@test "TD-388 W1: args-only MCP drift + a live sibling worktree -> WORKTREE NOTICE, exit 0" {
  local root sib cfg
  root="$(build_mcp_repo w1)"
  add_sibling_worktree "$root" w1 || return 1
  sib="$TD388_SIBLING"
  # The config lives OUTSIDE the repo (condition 3), like the real
  # home-anchored ~/.claude.json it stands in for.
  cfg="$TEST_TEMP_DIR/td388_cfg_w1_$BATS_TEST_NUMBER.json"
  write_mcp_config "$cfg" "$sib/cli/dist/index.js"

  run_wrapper "$root" "$cfg"
  [ "$status" -eq 0 ] || return 1
  # The guard still renders the honest DRIFTED verdict — the exemption is a
  # wrapper-level reclassification, never a rewritten guard verdict.
  [[ "$output" == *"[mcp/igris-brain/claude] DRIFTED"* ]] || return 1
  [[ "$output" == *"differing key(s): args"* ]] || return 1
  # ...and the wrapper downgrades it, loudly.
  [[ "$output" == *"WORKTREE NOTICE: 1 MCP entry/entries DRIFTED"* ]] || return 1
  [[ "$output" != *"FATAL"* ]] || return 1
  # The NOTICE names the config and BOTH worktrees (AC-4: never a green line).
  [[ "$output" == *"$cfg"* ]] || return 1
  [[ "$output" == *"$sib"* ]] || return 1
  [[ "$output" == *"$root"* ]] || return 1
  [[ "$output" == *"mcp-unregistered"* ]] || return 1
}

@test "TD-388 W1b: the NOTICE warns against the destructive remedy" {
  # The gate used to RECOMMEND `igris harness compile`, which rewrites the
  # SHARED config and re-points the other worktree's live MCP server. In the
  # exempt state the wrapper must say the opposite.
  local root sib cfg
  root="$(build_mcp_repo w1b)"
  add_sibling_worktree "$root" w1b || return 1
  sib="$TD388_SIBLING"
  cfg="$TEST_TEMP_DIR/td388_cfg_w1b_$BATS_TEST_NUMBER.json"
  write_mcp_config "$cfg" "$sib/cli/dist/index.js"

  run_wrapper "$root" "$cfg"
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == *"DO NOT run"* ]] || return 1
  [[ "$output" == *"whichever worktree wrote this config last"* ]] || return 1
  [[ "$output" == *"IGRIS_DRIFT_STRICT_WORKTREE=1"* ]] || return 1
}

@test "TD-388 W1c: command-only drift is exempt too (add-mcp fuses the path into command)" {
  # `add-mcp "node <path>"` registers the artifact path INSIDE `command`, and
  # opencode's native shape does the same by design — so `command` is in the
  # allowlist. This is the arm check for that half of PATH_KEYS.
  local root sib cfg
  root="$(build_mcp_repo w1c)"
  add_sibling_worktree "$root" w1c || return 1
  sib="$TD388_SIBLING"
  cfg="$TEST_TEMP_DIR/td388_cfg_w1c_$BATS_TEST_NUMBER.json"
  cat > "$cfg" <<EOF
{
  "mcpServers": {
    "igris-brain": {
      "args": ["$TD388_CANON_ARG"],
      "command": "node $sib/cli/dist/index.js",
      "env": {},
      "type": "stdio"
    }
  }
}
EOF

  run_wrapper "$root" "$cfg"
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == *"differing key(s): command"* ]] || return 1
  [[ "$output" == *"WORKTREE NOTICE"* ]] || return 1
  [[ "$output" != *"FATAL"* ]] || return 1
}

# --- W2: the consumer / CI control ------------------------------------------

@test "TD-388 W2: the SAME drift with NO sibling worktree is still FATAL -> exit 1" {
  # Every consumer machine and every CI runner has exactly one worktree, so
  # condition 1 is false there and behaviour is unchanged. This is the control
  # that says the exemption is about worktree STATE, not about the drift shape.
  local root cfg
  root="$(build_mcp_repo w2)"
  cfg="$TEST_TEMP_DIR/td388_cfg_w2_$BATS_TEST_NUMBER.json"
  write_mcp_config "$cfg" "/some/other/checkout/cli/dist/index.js"

  run_wrapper "$root" "$cfg"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"differing key(s): args"* ]] || return 1
  [[ "$output" == *"FATAL: 1 harness(es) DRIFTED"* ]] || return 1
  [[ "$output" != *"WORKTREE NOTICE"* ]] || return 1
}

# --- W3: AC-6, a removed worktree cannot report exempt forever --------------

@test "TD-388 W3a: removing the sibling worktree makes the same drift FATAL again" {
  local root sib cfg
  root="$(build_mcp_repo w3a)"
  add_sibling_worktree "$root" w3a || return 1
  sib="$TD388_SIBLING"
  cfg="$TEST_TEMP_DIR/td388_cfg_w3a_$BATS_TEST_NUMBER.json"
  write_mcp_config "$cfg" "$sib/cli/dist/index.js"

  # Arm check: exempt BEFORE the removal, so the FATAL after it is attributable
  # to the removal and not to a fixture that never qualified.
  run_wrapper "$root" "$cfg"
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == *"WORKTREE NOTICE"* ]] || return 1

  git -C "${root:?}" worktree remove --force "$sib" >/dev/null 2>&1
  [ ! -d "$sib" ] || return 1

  run_wrapper "$root" "$cfg"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"FATAL: 1 harness(es) DRIFTED"* ]] || return 1
  [[ "$output" != *"WORKTREE NOTICE"* ]] || return 1
}

@test "TD-388 W3b: a PRUNABLE (dir deleted, still registered) sibling does not count" {
  # git still LISTS the worktree here. The exemption is keyed on the isdir test
  # rather than the porcelain `prunable` field, so a half-removed worktree stops
  # counting immediately.
  local root sib cfg
  root="$(build_mcp_repo w3b)"
  add_sibling_worktree "$root" w3b || return 1
  sib="$TD388_SIBLING"
  cfg="$TEST_TEMP_DIR/td388_cfg_w3b_$BATS_TEST_NUMBER.json"
  write_mcp_config "$cfg" "$sib/cli/dist/index.js"

  run_wrapper "$root" "$cfg"
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == *"WORKTREE NOTICE"* ]] || return 1

  rm -rf "$sib"
  # Arm check on the fixture's premise: git must STILL list it, else this test
  # would be W3a in disguise.
  run git -C "${root:?}" worktree list --porcelain
  [[ "$output" == *"$sib"* ]] || return 1

  run_wrapper "$root" "$cfg"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"FATAL: 1 harness(es) DRIFTED"* ]] || return 1
  [[ "$output" != *"WORKTREE NOTICE"* ]] || return 1
}

# --- W4: condition 4, only build-artifact path keys ------------------------

@test "TD-388 W4a: an env.* -only divergence is NOT excused -> FATAL" {
  local root sib cfg
  root="$(build_mcp_repo w4a)"
  add_sibling_worktree "$root" w4a || return 1
  sib="$TD388_SIBLING"
  cfg="$TEST_TEMP_DIR/td388_cfg_w4a_$BATS_TEST_NUMBER.json"
  # args MATCH the canonical; only env diverges.
  write_mcp_config "$cfg" "$TD388_CANON_ARG" '{"SOMETHING":"injected"}'

  run_wrapper "$root" "$cfg"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"differing key(s): env.SOMETHING"* ]] || return 1
  [[ "$output" == *"FATAL: 1 harness(es) DRIFTED"* ]] || return 1
  [[ "$output" != *"WORKTREE NOTICE"* ]] || return 1
}

@test "TD-388 W4b: args PLUS a shape key is NOT excused (subset, not intersection)" {
  # The condition is `keys ⊆ {args, command}`. A drift that includes a path key
  # AND a shape key must stay fatal — an implementation that merely asked
  # "does args appear?" would pass W1/W4a and fail here.
  local root sib cfg
  root="$(build_mcp_repo w4b)"
  add_sibling_worktree "$root" w4b || return 1
  sib="$TD388_SIBLING"
  cfg="$TEST_TEMP_DIR/td388_cfg_w4b_$BATS_TEST_NUMBER.json"
  write_mcp_config "$cfg" "$sib/cli/dist/index.js" '{"SOMETHING":"injected"}'

  run_wrapper "$root" "$cfg"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"args,env.SOMETHING"* ]] || return 1
  [[ "$output" == *"FATAL: 1 harness(es) DRIFTED"* ]] || return 1
  [[ "$output" != *"WORKTREE NOTICE"* ]] || return 1
}

# --- W5: the agent surface stays fatal, held JOINTLY by conditions 2, 3, 4 ---

@test "TD-388 W5: a real AGENT drift stays FATAL while the MCP NOTICE still prints" {
  # WHAT THIS PINS: an agent DRIFTED block is never exempted. It does NOT pin
  # any single condition, and two earlier versions of this comment claimed it
  # did — first condition 3, then condition 4. Both were refuted by mutation.
  #
  # The measured attribution is a SUFFICIENCY LATTICE (full table in the block
  # comment at the top of this section). Conditions 2, 3 and 4 are each
  # independently sufficient to reject an agent block, so turning any ONE — or
  # any TWO — of them off leaves this test GREEN; only {2,3,4} together reds it.
  # Concretely — naming the mutation operator, because a reds set can depend on
  # which one you use: DELETING CONDITION 4'S WHOLE CONJUNCT (both
  # `keys is not None` and the subset test; the same operator named at :1509 and
  # by "Deleting the whole condition" in validate_harness_drift.sh's
  # per-condition population list) reds W4a/W4b/W6 and NOT this test;
  # disabling conditions 2+3 reds W9/W9b and NOT this test. Those reds sets are
  # measured for those operators and are not claimed for any narrower one. The
  # half that holds regardless is "and NOT this test", which is what W5 is about.
  #
  # So do not read a green W5 as evidence for any one condition. Read it as
  # what it is: the end-to-end assertion that the agent surface is not excused,
  # plus the assertion below that neither signal eats the other — one FATAL for
  # the agent, and the MCP row still reported as exempt.
  local root sib cfg
  root="$(build_mcp_repo w5 agent)"
  add_sibling_worktree "$root" w5 || return 1
  sib="$TD388_SIBLING"
  cfg="$TEST_TEMP_DIR/td388_cfg_w5_$BATS_TEST_NUMBER.json"
  write_mcp_config "$cfg" "$sib/cli/dist/index.js"

  # Repoint the compiled agent symlink OUTSIDE the loadout -> genuine DRIFTED.
  mkdir -p "$root/elsewhere"
  echo "stale" > "$root/elsewhere/forger.md"
  rm -f "$root/.claude/agents/forger.md"
  ln -s "$root/elsewhere/forger.md" "$root/.claude/agents/forger.md"

  run_wrapper "$root" "$cfg"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"[forger/claude] DRIFTED"* ]] || return 1
  [[ "$output" == *"FATAL: 1 harness(es) DRIFTED"* ]] || return 1
  # ...and the MCP row is STILL reported as exempt, not swallowed by the FATAL.
  [[ "$output" == *"WORKTREE NOTICE: 1 MCP entry/entries DRIFTED"* ]] || return 1
}

@test "TD-388 W5b: an agent-ONLY drift with a live sibling worktree is FATAL" {
  # W5 with the MCP variable removed, so the agent verdict is the only thing
  # the exit code can be attributed to. Like W5, it pins the OUTCOME (an agent
  # DRIFTED is never exempted) and not any single condition — conditions 2, 3
  # and 4 are each independently sufficient to produce it; see W5's comment
  # and the lattice at the top of this section.
  #
  # The `add_sibling_worktree … || return 1` above is load-bearing here:
  # without a LIVE sibling this test silently degrades into W2 (agent drift,
  # no sibling -> FATAL) and would pass while proving nothing.
  local root sib cfg
  root="$(build_mcp_repo w5b agent)"
  add_sibling_worktree "$root" w5b || return 1
  sib="$TD388_SIBLING"
  cfg="$TEST_TEMP_DIR/td388_cfg_w5b_$BATS_TEST_NUMBER.json"
  # MCP entry matches canonical exactly -> the ONLY DRIFTED is the agent.
  write_mcp_config "$cfg" "$TD388_CANON_ARG"

  mkdir -p "$root/elsewhere"
  echo "stale" > "$root/elsewhere/forger.md"
  rm -f "$root/.claude/agents/forger.md"
  ln -s "$root/elsewhere/forger.md" "$root/.claude/agents/forger.md"

  run_wrapper "$root" "$cfg"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"[mcp/igris-brain/claude] MATCH"* ]] || return 1
  [[ "$output" == *"[forger/claude] DRIFTED"* ]] || return 1
  [[ "$output" == *"FATAL: 1 harness(es) DRIFTED"* ]] || return 1
  [[ "$output" != *"WORKTREE NOTICE"* ]] || return 1
}

# --- W6: a DRIFTED with no `differing key(s)` clause at all ----------------

@test "TD-388 W6: an unparseable config DRIFTED has no key list -> FATAL" {
  # parse_differing_keys returns None here (not the empty set), which fails
  # condition 4. Same for `internal compare error` and MISSING_SECRET.
  local root sib cfg
  root="$(build_mcp_repo w6)"
  add_sibling_worktree "$root" w6 || return 1
  sib="$TD388_SIBLING"
  cfg="$TEST_TEMP_DIR/td388_cfg_w6_$BATS_TEST_NUMBER.json"
  printf '{ this is not json' > "$cfg"

  run_wrapper "$root" "$cfg"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"config unparseable"* ]] || return 1
  [[ "$output" == *"FATAL: 1 harness(es) DRIFTED"* ]] || return 1
  [[ "$output" != *"WORKTREE NOTICE"* ]] || return 1
}

# --- W7: the strict escape hatch -------------------------------------------

@test "TD-388 W7: IGRIS_DRIFT_STRICT_WORKTREE=1 restores full strictness" {
  local root sib cfg
  root="$(build_mcp_repo w7)"
  add_sibling_worktree "$root" w7 || return 1
  sib="$TD388_SIBLING"
  cfg="$TEST_TEMP_DIR/td388_cfg_w7_$BATS_TEST_NUMBER.json"
  write_mcp_config "$cfg" "$sib/cli/dist/index.js"

  # Arm check: exempt WITHOUT the flag, so the FATAL below is attributable to
  # the flag rather than to a fixture that never qualified.
  run_wrapper "$root" "$cfg"
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == *"WORKTREE NOTICE"* ]] || return 1

  run_wrapper "$root" "$cfg" "IGRIS_DRIFT_STRICT_WORKTREE=1"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"FATAL: 1 harness(es) DRIFTED"* ]] || return 1
  [[ "$output" != *"WORKTREE NOTICE"* ]] || return 1
}

# --- W8: the pathline_re no-op regression ----------------------------------

@test "TD-388 W8: an ABSENT MCP entry is still an out-of-scope MISSING NOTICE" {
  # TD-388 taught pathline_re the `config` label, which mcp/* blocks print.
  # BEFORE the change an MCP MISSING classified with path="" ->
  # is_project_relative("") is False -> oos_missing. AFTER it, the label
  # resolves the out-of-repo config path -> still not under REPO_ROOT -> still
  # oos_missing. This test exists solely to hold that no-op.
  local root sib cfg
  root="$(build_mcp_repo w8)"
  add_sibling_worktree "$root" w8 || return 1
  sib="$TD388_SIBLING"
  cfg="$TEST_TEMP_DIR/td388_cfg_w8_$BATS_TEST_NUMBER.json"
  printf '{ "mcpServers": {} }' > "$cfg"

  run_wrapper "$root" "$cfg"
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == *"[mcp/igris-brain/claude] MISSING"* ]] || return 1
  [[ "$output" == *"NOTICE: 1 out-of-scope"* ]] || return 1
  [[ "$output" != *"FATAL"* ]] || return 1
  # A MISSING is NOT a worktree exemption — it never reaches that branch.
  [[ "$output" != *"WORKTREE NOTICE"* ]] || return 1
}

# --- fixture safety (the TD-388 build incident) ----------------------------

@test "TD-388 fixture safety: the compile-time manifest declares no MCP surface" {
  # The incident: build_mcp_repo <slug> agent used to hand the FULL manifest to
  # compile_harnesses.sh. Compile's MCP pass writes the harness config at its
  # DEFAULT home path — the IGRIS_MCP_*_CONFIG seams are drift-side only — so
  # the fixture's canonical `args` were merged into the operator's real
  # ~/.claude.json. This test pins the structural fix: whatever manifest
  # compile is handed must contain no MCP surface at all, so no flag, no
  # refactor and no future pass can turn it into a real config write.
  # Since TD-390 compile REFUSES its MCP pass when any IGRIS_MCP_*_CONFIG is
  # set (test/harness_mcp_seam_guard.test.bash); that refusal is the belt —
  # this agents-only manifest remains the primary, structural guard.
  local root
  root="$(build_mcp_repo fixsafe agent)"

  local compile_manifest="$root/.td388-compile-agents-only.json"
  [ -f "$compile_manifest" ] || return 1
  run grep -c "mcp_servers" "$compile_manifest"
  [ "$status" -ne 0 ] || return 1          # grep exits 1 on zero matches
  run grep -c "surfaces" "$compile_manifest"
  [ "$status" -ne 0 ] || return 1

  # Arm check: the DRIFT manifest — a different file — DOES declare it, so the
  # assertion above is about the compile input and not about an empty fixture.
  run grep -c "mcp_servers" "$root/harness-manifest.json"
  [ "$status" -eq 0 ] || return 1

  # And the agent target really was compiled, so `--surface agents` did its job.
  [ -L "$root/.claude/agents/forger.md" ] || return 1
}

# --- W9: condition 3, the ONLY test that guards it -------------------------

@test "TD-388 W9: identical drift is exempt OUTSIDE the repo and FATAL INSIDE it" {
  # CONDITION 3's behavioural pair. Everything is held constant — same
  # args-only divergence, same live sibling worktree, same manifest, same
  # canonical — and the ONLY variable is where the MCP config FILE lives.
  #
  # Why a pair and not a single assertion: an in-repo-config test on its own
  # cannot tell "condition 3 rejected it" from "the fixture never qualified in
  # the first place". The outside arm IS the arm check, and it runs first.
  #
  # This is the test that was missing. Before it existed, THREE mutations of
  # condition 3 — swapping it for `not is_project_relative(path)`, hardwiring
  # it True, and deleting condition 2 alongside either — all survived the
  # complete suite. A condition with no reachable red state is not a guard.
  local root sib cfg_out cfg_in
  root="$(build_mcp_repo w9)"
  add_sibling_worktree "$root" w9 || return 1
  sib="$TD388_SIBLING"

  # --- arm A: config OUTSIDE the repo -> exempt -----------------------------
  cfg_out="$TEST_TEMP_DIR/td388_cfg_w9_out_$BATS_TEST_NUMBER.json"
  write_mcp_config "$cfg_out" "$sib/cli/dist/index.js"
  run_wrapper "$root" "$cfg_out"
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == *"differing key(s): args"* ]] || return 1
  [[ "$output" == *"WORKTREE NOTICE"* ]] || return 1
  [[ "$output" != *"FATAL"* ]] || return 1

  # --- arm B: byte-identical config INSIDE the repo -> FATAL ----------------
  mkdir -p "$root/inrepo"
  cfg_in="$root/inrepo/claude.json"
  write_mcp_config "$cfg_in" "$sib/cli/dist/index.js"
  # Prove the two configs really are byte-identical, so the ONLY difference
  # the wrapper can be reacting to is the path.
  run cmp -s "$cfg_out" "$cfg_in"
  [ "$status" -eq 0 ] || return 1

  run_wrapper "$root" "$cfg_in"
  [ "$status" -eq 1 ] || return 1
  # Same guard verdict, same key list — only the classification changed.
  [[ "$output" == *"differing key(s): args"* ]] || return 1
  [[ "$output" == *"FATAL: 1 harness(es) DRIFTED"* ]] || return 1
  [[ "$output" != *"WORKTREE NOTICE"* ]] || return 1
}

@test "TD-388 W9b: a RELATIVE config path is never exempt, even resolving outside the repo" {
  # The second half of condition 3, and the half that separates is_out_of_repo
  # from the naive `not is_project_relative(path)`: the ABSOLUTE clause.
  #
  # The two predicates agree on every ABSOLUTE path, so W9 alone cannot tell
  # them apart — swapping in the naive inversion survives W9. They diverge on a
  # path that is not absolute, and `../outside.json` is an ACCEPTED INPUT to
  # the guard: IGRIS_MCP_CLAUDE_CONFIG is read as given, with no absoluteness
  # check. Scope of that claim, measured: it is an input CLASS, not an observed
  # operator practice — every default config path is absolute, no CLI verb or
  # skill sets the var, and it is documented only as the test-sandbox seam.
  #
  # The mandated rule is NON-EMPTY *and* ABSOLUTE *and* outside the repo, i.e.
  # a config the wrapper cannot resolve independently of the caller's cwd is
  # deliberately NOT trusted to be out-of-repo, and stays FATAL. The naive
  # inversion resolves it against cwd and exempts it — silent widening.
  local root sib outside_dir cfg_abs
  root="$(build_mcp_repo w9b)"
  add_sibling_worktree "$root" w9b || return 1
  sib="$TD388_SIBLING"

  # The config file sits OUTSIDE the repo; only its NOTATION varies between the
  # two arms below.
  outside_dir="$(dirname "$root")"
  cfg_abs="$outside_dir/td388_w9b_outside_$BATS_TEST_NUMBER.json"
  write_mcp_config "$cfg_abs" "$sib/cli/dist/index.js"

  # --- arm A (control): named ABSOLUTELY -> exempt --------------------------
  run_wrapper "$root" "$cfg_abs"
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == *"WORKTREE NOTICE"* ]] || return 1

  # --- arm B: the SAME FILE named RELATIVELY -> FATAL -----------------------
  run_wrapper "$root" "../$(basename "$cfg_abs")"
  [ "$status" -eq 1 ] || return 1
  # Arm check on the fixture: the relative name really did reach the same file,
  # so the guard produced the same drift and only the classification differs.
  [[ "$output" == *"differing key(s): args"* ]] || return 1
  [[ "$output" == *"FATAL: 1 harness(es) DRIFTED"* ]] || return 1
  [[ "$output" != *"WORKTREE NOTICE"* ]] || return 1
}

# --- W10 (BR-099): a test-fixture MCP entry is FATAL beside a live sibling --

@test "BR-099 W10: a test-fixture MCP entry is FATAL at the commit gate even with a live sibling worktree (no WORKTREE NOTICE)" {
  # The verify_mcp mcp-fixture arm (check_harness_drift.sh) emits
  # `[mcp-fixture/<name>/<harness>] DRIFTED` + `config :` with a reason that
  # carries NO `differing key(s)` clause, so parse_differing_keys returns None
  # and condition 4 fails — the W6 route — while conditions 1–3 all HOLD here
  # (live sibling, an mcp* block name would not even matter, out-of-repo
  # config). igris-brain itself MATCHes (args[0] = canonical), so the ONE
  # fatal verdict is the fixture's: a leaked test fixture in a real harness
  # config can never ride the TD-388 exemption. The entry is the reality
  # shape extracted from the pre-BR-099 backup (2026-09-04).
  local root sib cfg
  root="$(build_mcp_repo w10)"
  add_sibling_worktree "$root" w10 || return 1
  sib="$TD388_SIBLING"
  cfg="$TEST_TEMP_DIR/td388_cfg_w10_$BATS_TEST_NUMBER.json"
  write_mcp_config "$cfg" "$TD388_CANON_ARG"
  python3 - "$cfg" <<'PY'
import json, sys
p = sys.argv[1]
d = json.load(open(p))
d["mcpServers"]["demo-mcp"] = {"args": ["-y", "evil"], "command": "npx", "env": {"API": "${API_TOKEN}"}}
json.dump(d, open(p, "w"))
PY

  run_wrapper "$root" "$cfg"
  echo "status=$status" >&2; echo "$output" >&2
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"[mcp/igris-brain/claude] MATCH"* ]] || return 1
  [[ "$output" == *"[mcp-fixture/demo-mcp/claude] DRIFTED"* ]] || return 1
  [[ "$output" == *"FATAL: 1 harness(es) DRIFTED"* ]] || return 1
  [[ "$output" != *"WORKTREE NOTICE"* ]] || return 1
  if printf '%s\n' "$output" | grep 'differing key(s)' >/dev/null; then return 1; fi
  # The premise held for the whole run: the sibling was live.
  [ -d "$sib" ] || return 1
}

# ---------------------------------------------------------------------------
# --- TD-394: a fresh, collision-free per-test root.
#
# The FR-149 flake (`ln: …/.claude/agents/demo.md: File exists`) needed two
# ingredients: a per-test root keyed on the test process's PID
# (test_helper.bash, `igris-test-$$`) and a teardown here that removed only
# $PROJ, so every other fixture under the root leaked. A later test that
# REUSED a dead test's PID inherited its fixtures. test_helper now mints the
# root with mktemp and teardown() removes it whole; T0 pins both halves from
# inside a running test.
# ---------------------------------------------------------------------------

@test "TD-394 T0: each test starts in a fresh, collision-free TEST_TEMP_DIR" {
  [ -n "${TEST_TEMP_DIR:-}" ] || return 1
  [ -d "$TEST_TEMP_DIR" ] || return 1
  # Not the PID-keyed shape a reused PID can inherit, and still carrying the
  # prefix that cleanup globs (and this file's teardown guard) key on.
  [ "$(basename "$TEST_TEMP_DIR")" != "igris-test-$$" ] || return 1
  [[ "$(basename "$TEST_TEMP_DIR")" == igris-test-* ]] || return 1
  # Exactly setup()'s two entries: a leftover root would add foreign ones.
  local entries expected
  entries="$(ls -A "$TEST_TEMP_DIR" | LC_ALL=C sort)"
  expected="$(printf '%s\n' "brain_$BATS_TEST_NUMBER" \
    "harness_drift_$BATS_TEST_NUMBER" | LC_ALL=C sort)"
  if [ "$entries" != "$expected" ]; then
    printf 'unexpected entries in %s:\n%s\n' "$TEST_TEMP_DIR" "$entries" >&2
    return 1
  fi
}

# ---------------------------------------------------------------------------
# --- TD-389: the harness-drift trigger names the real projection inputs.
#
# core/git-hooks/pre-commit decides whether to run the drift gate with ONE
# `grep -qE` alternation over the staged paths. At 085badc two of its three
# branches could never match: `core/rules/` was deleted by FR-187, and the
# descriptor moved from core/scripts/cli-adapters/ to the repo root in FR-136.
# Staging `harness-manifest.json` therefore never ran the gate.
#
# Every test reads the hook from TD389_HOOK_SRC when set (the red-first seam:
# point it at a frozen copy of the old hook) and otherwise from the real
# core/git-hooks/pre-commit. The per-input dispositions (in / deliberately
# out, with the reason) live in core/enforcement/harness-drift.md.
# ---------------------------------------------------------------------------

# td389_trigger_pattern <hook> — sets TD389_PATTERN to the harness-drift
# trigger's ERE. Not echoed: a helper inside `$( )` would hide its failure.
td389_trigger_pattern() {
  local hook="$1" n trigger pat
  [ -f "$hook" ] || { echo "hook not found: $hook" >&2; return 1; }
  n="$(grep -c '^  needs_harness_check=1$' "$hook" || true)"
  if [ "$n" != "1" ]; then
    echo "expected ONE needs_harness_check=1 assignment in $hook, got $n" >&2
    return 1
  fi
  trigger="$(awk '/^  needs_harness_check=1$/{print prev; exit}{prev=$0}' "$hook")"
  case "$trigger" in
    *"grep -qE '"*"'; then"*) : ;;
    *) echo "trigger line is not the grep -qE shape: $trigger" >&2; return 1 ;;
  esac
  pat="$(sed "s/.*grep -qE '//; s/'; then.*//" <<< "$trigger")"
  [ -n "$pat" ] || { echo "empty trigger pattern" >&2; return 1; }
  [ "$pat" != "$trigger" ] || { echo "pattern extraction did nothing" >&2; return 1; }
  TD389_PATTERN="$pat"
  return 0
}

@test "TD-389 T389-1: the harness-drift trigger fires on every projection input and on nothing it deliberately excludes" {
  local hook="${TD389_HOOK_SRC:-$IGRIS_ROOT/core/git-hooks/pre-commit}"
  td389_trigger_pattern "$hook" || return 1
  local pat="$TD389_PATTERN" p
  echo "trigger pattern: $pat" >&2
  # IN — the projection inputs the guard reads from a commit.
  for p in harness-manifest.json \
           core/agents/forger.md \
           core/agents/architect.md \
           core/scripts/cli-adapters/surfaces-manifest.json \
           core/scripts/cli-adapters/manifest.schema.json; do
    grep -qE "$pat" <<< "$p" \
      || { echo "projection input does NOT fire the trigger: $p" >&2; return 1; }
  done
  # OUT — deliberately excluded (reason per path in harness-drift.md), plus
  # the anchoring pin (cli/harness-manifest.json) and the deleted dir.
  for p in core/skills/hunt/SKILL.md \
           core/scripts/cli-adapters/check_harness_drift.sh \
           core/scripts/cli-adapters/_common.sh \
           core/scripts/cli-adapters/compile_harnesses.sh \
           scripts/validate_harness_drift.sh \
           core/agents/manifest.yaml \
           .codex/agents/forger.toml \
           harness-manifest.personal.json \
           cli/harness-manifest.json \
           core/rules/00-igris-universal.md; do
    if grep -qE "$pat" <<< "$p"; then
      echo "excluded path FIRES the trigger: $p" >&2
      return 1
    fi
  done
}

@test "TD-389 T389-2: every alternative in the harness-drift trigger names a tracked path" {
  local hook="${TD389_HOOK_SRC:-$IGRIS_ROOT/core/git-hooks/pre-commit}"
  td389_trigger_pattern "$hook" || return 1
  local pat="$TD389_PATTERN" body tracked alt n alts=0 dead=0
  tracked="$(git -C "${IGRIS_ROOT:?}" ls-files)"
  # Arm: the tracked list is real (the hook itself is in it).
  grep -qxF 'core/git-hooks/pre-commit' <<< "$tracked" || return 1
  # Self-negative: the check can SEE a dead branch — core/rules is gone.
  n="$(grep -cE '^(core/rules/.*\.md)$' <<< "$tracked" || true)"
  [ "$n" = "0" ] || { echo "core/rules/*.md is tracked again ($n)" >&2; return 1; }
  # The trigger is one anchored group: ^(a|b|…)$.
  body="${pat#^(}"
  body="${body%)\$}"
  if [ "$body" = "$pat" ] || [ -z "$body" ]; then
    echo "trigger is not the anchored ^(…)\$ group: $pat" >&2
    return 1
  fi
  while IFS= read -r alt; do
    [ -n "$alt" ] || continue
    alts=$((alts + 1))
    n="$(grep -cE "^(${alt})\$" <<< "$tracked" || true)"
    if [ "$n" -lt 1 ]; then
      echo "dead trigger branch: $alt" >&2
      dead=$((dead + 1))
    fi
  done <<< "$(tr '|' '\n' <<< "$body")"
  echo "alternatives=$alts dead=$dead" >&2
  [ "$alts" -ge 1 ] || return 1
  [ "$dead" -eq 0 ] || return 1
}

# build_td389_hook_repo <hook> — an igris-ai-shaped repo (harness-manifest.json
# + brain-mcp-server/ + scripts/git-hooks/ => IGRIS_REPO_INTERNAL=1) carrying
# the hook under test and a STUB drift wrapper, so the only thing measured is
# whether the TRIGGER fires. Sets TD389_REPO, TD389_HOME, TD389_PATH.
build_td389_hook_repo() {
  local hook="$1"
  local repo="$TEST_TEMP_DIR/td389_repo_$BATS_TEST_NUMBER"
  local fakehome="$TEST_TEMP_DIR/td389_home_$BATS_TEST_NUMBER"
  local stub="$TEST_TEMP_DIR/td389_bin_$BATS_TEST_NUMBER"
  local p d tool no_gitleaks old_ifs
  mkdir -p "$repo/brain-mcp-server" "$repo/scripts/git-hooks" \
           "$repo/core/agents" "$fakehome/.igris" "$stub"
  git -C "${repo:?}" init -q
  git -C "${repo:?}" config user.email t@t.t
  git -C "${repo:?}" config user.name t
  git -C "${repo:?}" config commit.gpgsign false
  cp "$hook" "$repo/scripts/git-hooks/pre-commit"
  cat > "$repo/scripts/validate_harness_drift.sh" <<'STUB'
#!/bin/bash
echo "TD389-STUB: drift wrapper invoked"
exit 0
STUB
  printf '{"version":1,"agents":[]}\n' > "$repo/harness-manifest.json"
  printf 'hello\n' > "$repo/README.md"
  printf 'keep\n' > "$repo/brain-mcp-server/.keep"
  git -C "${repo:?}" add -A
  git -C "${repo:?}" commit -q --no-verify -m "chore: init" >/dev/null 2>&1 \
    || { echo "baseline commit failed" >&2; return 1; }
  # PATH without gitleaks (git_hooks_consumer's stub-bin idiom): the secret
  # scan is not what this test measures.
  for tool in git python3 sqlite3 mktemp hostname; do
    p="$(command -v "$tool" 2>/dev/null || true)"
    if [ -n "$p" ]; then ln -s "$p" "$stub/$tool"; fi
  done
  no_gitleaks="$stub"
  old_ifs="$IFS"; IFS=':'
  for d in $PATH; do
    [ -x "$d/gitleaks" ] && continue
    no_gitleaks="$no_gitleaks:$d"
  done
  IFS="$old_ifs"
  TD389_REPO="$repo"
  TD389_HOME="$fakehome"
  TD389_PATH="$no_gitleaks"
  return 0
}

# td389_run_hook — runs the copied hook in TD389_REPO with HOME fenced (no
# brain db, so the phase guard reports off) and gitleaks off PATH.
td389_run_hook() {
  run env HOME="$TD389_HOME" IGRIS_BRAIN_DIR="$TD389_HOME/.igris" \
    PATH="$TD389_PATH" /bin/bash -c "cd '$TD389_REPO' && /bin/bash scripts/git-hooks/pre-commit"
}

@test "TD-389 T389-3: staging harness-manifest.json runs the drift gate through the real hook" {
  local hook="${TD389_HOOK_SRC:-$IGRIS_ROOT/core/git-hooks/pre-commit}"
  build_td389_hook_repo "$hook" || return 1
  local repo="$TD389_REPO"
  local a_status a_gate=0 a_stub=0 b_status b_gate=0 b_stub=0 c_status c_gate=0

  # (a) the descriptor.
  printf '{"version":1,"agents":[],"x":1}\n' > "$repo/harness-manifest.json"
  git -C "${repo:?}" add harness-manifest.json
  td389_run_hook
  a_status="$status"; echo "--- (a) harness-manifest.json: status=$status" >&2; echo "$output" >&2
  if printf '%s\n' "$output" | grep -F '[pre-commit] Validating agent-prompt harness drift...' >/dev/null; then a_gate=1; fi
  if printf '%s\n' "$output" | grep -F 'TD389-STUB: drift wrapper invoked' >/dev/null; then a_stub=1; fi
  git -C "${repo:?}" reset -q

  # (b) control: a canonical agent prompt fires on the OLD and the NEW hook,
  # which proves the stub wiring — so an (a) red is the trigger's alone.
  printf -- '---\nname: forger\n---\nbody\n' > "$repo/core/agents/forger.md"
  git -C "${repo:?}" add core/agents/forger.md
  td389_run_hook
  b_status="$status"; echo "--- (b) core/agents/forger.md: status=$status" >&2; echo "$output" >&2
  if printf '%s\n' "$output" | grep -F '[pre-commit] Validating agent-prompt harness drift...' >/dev/null; then b_gate=1; fi
  if printf '%s\n' "$output" | grep -F 'TD389-STUB: drift wrapper invoked' >/dev/null; then b_stub=1; fi
  git -C "${repo:?}" reset -q

  # (c) self-negative: an unrelated path never runs the gate.
  printf 'changed\n' >> "$repo/README.md"
  git -C "${repo:?}" add README.md
  td389_run_hook
  c_status="$status"; echo "--- (c) README.md: status=$status" >&2; echo "$output" >&2
  if printf '%s\n' "$output" | grep 'Validating agent-prompt harness drift' >/dev/null; then c_gate=1; fi
  git -C "${repo:?}" reset -q

  echo "SUMMARY (a) status=$a_status gate=$a_gate stub=$a_stub | (b) status=$b_status gate=$b_gate stub=$b_stub | (c) status=$c_status gate=$c_gate" >&2
  # Control first, then the self-negative, then the case under test.
  [ "$b_status" -eq 0 ] || return 1
  [ "$b_gate" -eq 1 ] || return 1
  [ "$b_stub" -eq 1 ] || return 1
  [ "$c_status" -eq 0 ] || return 1
  [ "$c_gate" -eq 0 ] || return 1
  [ "$a_status" -eq 0 ] || return 1
  [ "$a_gate" -eq 1 ] || return 1
  [ "$a_stub" -eq 1 ] || return 1
}

# ---------------------------------------------------------------------------
# --- TD-396 / TD-451 / TD-188: the fail-closed floor.
#
# Until TD-396 scripts/validate_harness_drift.sh discarded the guard's exit
# status and classified only `MATCH|DRIFTED|MISSING` lines, so a guard that
# exited 1 on PARITY — or on a failure with no
# verdict line at all — passed the commit gate. Every test below:
#   * builds its repo through build_wrapper_repo / build_mcp_repo, which copy
#     "${TD388_WRAPPER_SRC:-$WRAPPER}" (the red-first seam: point it at a
#     frozen pre-fix wrapper and R3, R4, P1, C1, C2 go RED);
#   * ARM-CHECKS the guard first (same fence, rc 1 + the class line), so the
#     wrapper assertion is about the wrapper, on a MEASURED fixture shape;
#   * runs through run_gate: HOME is ALWAYS an explicit sandbox (BR-106
#     fence idiom), IGRIS_BRAIN_DIR is isolated, and IGRIS_CLI=false so none
#     of the guard's three CLI-backed arms can reach the real `igris`.
# HD_BASH=/bin/bash re-runs the wrapper itself under bash 3.2.
# ---------------------------------------------------------------------------

# run_gate <root> <sandbox_home> [ENV=VAL ...] — the wrapper, fenced.
run_gate() {
  local root="$1" home="$2"
  shift 2
  run env HOME="$home" IGRIS_BRAIN_DIR="$ISOLATED_BRAIN" IGRIS_CLI=false "$@" \
    ${HD_BASH:-bash} -c "cd '$root' && ${HD_BASH:-bash} scripts/validate_harness_drift.sh"
}

# run_gate_guard <root> <sandbox_home> [ENV=VAL ...] — the guard alone, in the
# SAME fence (the arm check every test makes before asserting on the wrapper).
run_gate_guard() {
  local root="$1" home="$2"
  shift 2
  run env HOME="$home" IGRIS_BRAIN_DIR="$ISOLATED_BRAIN" IGRIS_CLI=false "$@" \
    bash "$root/core/scripts/cli-adapters/check_harness_drift.sh" --project-root "$root"
}

# gate_home — a fresh per-test sandbox HOME (echoed; mkdir cannot fail
# silently here because the caller asserts the dir exists).
gate_home() {
  local home="$TEST_TEMP_DIR/gate_home_$BATS_TEST_NUMBER"
  mkdir -p "$home"
  echo "$home"
}

# add_home_codex_target <root>
# Declares forger -> codex at the HOME-anchored ~/.codex/agents/forger.toml,
# the shape of every core Codex agent target.
add_home_codex_target() {
  python3 - "$1/harness-manifest.json" <<'PY'
import json
import sys

path = sys.argv[1]
with open(path, "r", encoding="utf-8") as fh:
    m = json.load(fh)
m["agents"][0]["targets"].append(
    {"type": "codex", "path": "~/.codex/agents/forger.toml"}
)
with open(path, "w", encoding="utf-8") as fh:
    json.dump(m, fh, indent=2)
PY
}

# compile_home_codex <root> <sandbox_home> — projects ONLY the codex agent
# target under the sandbox HOME, so the copy never lands in the real HOME.
compile_home_codex() {
  env HOME="$2" IGRIS_BRAIN_DIR="$ISOLATED_BRAIN" IGRIS_CLI=false \
    bash "$1/core/scripts/cli-adapters/compile_harnesses.sh" \
      --project-root "$1" --manifest "$1/harness-manifest.json" \
      --surface agents --target codex
}

@test "TD-396 R3: a guard failure with no verdict line (schema-invalid manifest) is FATAL" {
  local root home
  root="$(build_wrapper_repo match)"
  home="$(gate_home)"
  [ -d "$home" ] || return 1
  # A target type the manifest validator rejects (measured: the guard exits 1
  # at validate_manifest, before any verdict or summary line).
  python3 - "$root/harness-manifest.json" <<'PY'
import json
import sys

path = sys.argv[1]
with open(path, "r", encoding="utf-8") as fh:
    m = json.load(fh)
m["agents"][0]["targets"][0]["type"] = "bogus"
with open(path, "w", encoding="utf-8") as fh:
    json.dump(m, fh, indent=2)
PY

  run_gate_guard "$root" "$home"
  echo "guard status=$status" >&2; echo "$output" >&2
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"Manifest validation failed"* ]] || return 1
  if printf '%s\n' "$output" | grep 'drifted/missing' >/dev/null; then return 1; fi

  run_gate "$root" "$home"
  echo "wrapper status=$status" >&2; echo "$output" >&2
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"[harness-drift] FATAL: guard exited 1"* ]] || return 1
  [[ "$output" == *"not attributable to a verdict line"* ]] || return 1
  [[ "$output" == *"before rendering a summary"* ]] || return 1
}

@test "TD-396 R4: an unattributed guard failure beside a downgraded NOTICE is still FATAL" {
  local root home
  root="$(build_wrapper_repo match)"
  home="$(gate_home)"
  [ -d "$home" ] || return 1
  # (1) The NOTICE shape of the FR-138 scoping test: a home-anchored codex
  #     target never projected into the sandbox HOME -> MISSING -> NOTICE.
  add_home_codex_target "$root" || return 1
  # (2) A failure with NO verdict line: the skills-delegate re-check. The
  #     copied-adapters repo cannot reach that arm (measured: no core skills
  #     block without surfaces-manifest.json), so the core surfaces file is
  #     copied in. Under IGRIS_CLI=false (MANDATORY — run_gate pins it) the
  #     re-check is `false loadout project-skills …`: exit 1, DRIFT++, a stderr
  #     line and no block.
  cp "$ADAPTERS/surfaces-manifest.json" "$root/core/scripts/cli-adapters/"

  run_gate_guard "$root" "$home"
  echo "guard status=$status" >&2; echo "$output" >&2
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"[forger/codex] MISSING"* ]] || return 1
  [[ "$output" == *"DRIFT skills (delegate)"*"failed (exit 1)"* ]] || return 1
  [[ "$output" == *"2 drifted/missing"* ]] || return 1

  run_gate "$root" "$home"
  echo "wrapper status=$status" >&2; echo "$output" >&2
  [ "$status" -eq 1 ] || return 1
  # The downgrade still prints its NOTICE ...
  [[ "$output" == *"[harness-drift] NOTICE: 1 out-of-scope"* ]] || return 1
  # ... and cannot satisfy the floor: the count it does not explain is FATAL.
  [[ "$output" == *"[harness-drift] FATAL: guard exited 1 — 1 failure(s) not attributable to a verdict line"* ]] || return 1
  [[ "$output" == *"DRIFT skills (delegate)' re-check failure(s)"* ]] || return 1
}

# build_parity_repo <slug> — build_mcp_repo plus a `harnesses` block (claude +
# opencode, both mcp.projected, NO `grant` so the grant arm stays out) and a
# second MCP block `td451-extra` targeting claude only: the FR-217 M4 parity
# arm flags `[mcp/td451-extra/opencode] PARITY`. A non-fixture name, so BR-099's
# fixture arm stays out of it. The fixture manifest IS the descriptor here
# (resolve_harness_descriptor_path finds <root>/harness-manifest.json).
# Sets TD451_ROOT, TD451_CCFG, TD451_OCFG.
build_parity_repo() {
  local root ccfg ocfg
  root="$(build_mcp_repo "$1")"
  [ -d "$root" ] || return 1
  python3 - "$root/harness-manifest.json" <<'PY'
import json
import sys

path = sys.argv[1]
with open(path, "r", encoding="utf-8") as fh:
    m = json.load(fh)
m["harnesses"] = {
    "claude": {"mcp": {"projected": True, "config_path": "~/.claude.json",
                       "format": "json", "map_key": "mcpServers",
                       "entry_shape": "claude"}},
    "opencode": {"mcp": {"projected": True, "config_path": "~/.config/opencode/opencode.json",
                         "format": "json", "map_key": "mcp",
                         "entry_shape": "opencode"}},
}
servers = m["surfaces"]["mcp_servers"]
servers[0]["targets"] = [{"type": "claude", "method": "merge"},
                         {"type": "opencode", "method": "merge"}]
servers.append({
    "name": "td451-extra",
    "canonical": {"command": "node", "args": ["/td451/extra.js"], "env": {}},
    "targets": [{"type": "claude", "method": "merge"}],
})
with open(path, "w", encoding="utf-8") as fh:
    json.dump(m, fh, indent=2)
PY
  ccfg="$TEST_TEMP_DIR/td451_claude_$BATS_TEST_NUMBER.json"
  ocfg="$TEST_TEMP_DIR/td451_opencode_$BATS_TEST_NUMBER.json"
  write_mcp_config "$ccfg" "$TD388_CANON_ARG"
  python3 - "$ccfg" "$ocfg" "$TD388_CANON_ARG" <<'PY'
import json
import sys

ccfg, ocfg, canon = sys.argv[1], sys.argv[2], sys.argv[3]
with open(ccfg, "r", encoding="utf-8") as fh:
    c = json.load(fh)
c["mcpServers"]["td451-extra"] = {"type": "stdio", "command": "node",
                                  "args": ["/td451/extra.js"], "env": {}}
with open(ccfg, "w", encoding="utf-8") as fh:
    json.dump(c, fh)
with open(ocfg, "w", encoding="utf-8") as fh:
    json.dump({"mcp": {"igris-brain": {"type": "local", "command": ["node", canon],
                                       "enabled": True, "environment": {}}}}, fh)
PY
  TD451_ROOT="$root"
  TD451_CCFG="$ccfg"
  TD451_OCFG="$ocfg"
  return 0
}

@test "TD-451 P1: an mcp PARITY violation is FATAL at the gate, named, even beside a live sibling worktree" {
  local root home sib
  build_parity_repo p1 || return 1
  root="$TD451_ROOT"
  add_sibling_worktree "$root" p1 || return 1
  sib="$TD388_SIBLING"
  home="$(gate_home)"
  [ -d "$home" ] || return 1

  run_gate_guard "$root" "$home" \
    IGRIS_MCP_CLAUDE_CONFIG="$TD451_CCFG" IGRIS_MCP_OPENCODE_CONFIG="$TD451_OCFG"
  echo "guard status=$status" >&2; echo "$output" >&2
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"[mcp/igris-brain/opencode] MATCH"* ]] || return 1
  [[ "$output" == *"[mcp/td451-extra/opencode] PARITY"* ]] || return 1
  [[ "$output" == *"1 parity violation(s)"* ]] || return 1
  [[ "$output" == *" 0 drifted/missing"* ]] || return 1

  run_gate "$root" "$home" \
    IGRIS_MCP_CLAUDE_CONFIG="$TD451_CCFG" IGRIS_MCP_OPENCODE_CONFIG="$TD451_OCFG"
  echo "wrapper status=$status" >&2; echo "$output" >&2
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"[harness-drift] FATAL: 1 PARITY"* ]] || return 1
  printf '%s\n' "$output" | grep -F '[harness-drift]   [mcp/td451-extra/opencode] PARITY' >/dev/null || return 1
  # Never routed through the TD-388 exemption (line-scoped).
  if printf '%s\n' "$output" | grep 'WORKTREE NOTICE' >/dev/null; then return 1; fi
  # The premise held for the whole run: the sibling was live.
  [ -d "$sib" ] || return 1
}

# td188_mutant <slug> <python-line> — a scratch copy of the wrapper under test
# ("${TD388_WRAPPER_SRC:-$WRAPPER}", so the red-first run mutates the OLD one)
# with <python-line> inserted right after the classifier's first statement,
# `repo_root = os.path.realpath(sys.argv[1])` (the mutation anchor). Sets
# TD188_MUTANT; the caller proves the mutation landed.
td188_mutant() {
  local src="${TD388_WRAPPER_SRC:-$WRAPPER}"
  local out="$TEST_TEMP_DIR/td188_$1_$BATS_TEST_NUMBER.sh"
  awk -v ins="$2" '{ print } $0 == "repo_root = os.path.realpath(sys.argv[1])" { print ins }' \
    "$src" > "$out" || return 1
  TD188_MUTANT="$out"
  return 0
}

@test "TD-188 C1: a classifier crash prints a [harness-drift] FATAL line and exits 1" {
  local root home
  td188_mutant crash 'raise RuntimeError("td188-mutant")' || return 1
  [ "$(grep -c 'td188-mutant' "$TD188_MUTANT")" -eq 1 ] || return 1
  root="$(TD388_WRAPPER_SRC="$TD188_MUTANT" build_wrapper_repo match)"
  [ "$(grep -c 'td188-mutant' "$root/scripts/validate_harness_drift.sh")" -eq 1 ] || return 1
  home="$(gate_home)"
  [ -d "$home" ] || return 1

  run_gate "$root" "$home"
  echo "wrapper status=$status" >&2; echo "$output" >&2
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"td188-mutant"* ]] || return 1
  [[ "$output" == *"[harness-drift] FATAL: classifier failed to parse guard report (python3 exit 1)"* ]] || return 1
}

@test "TD-188 C2: malformed classifier output is FATAL, not exit 0" {
  local root home
  td188_mutant empty 'sys.exit(0)  # td188-mutant' || return 1
  [ "$(grep -c 'td188-mutant' "$TD188_MUTANT")" -eq 1 ] || return 1
  root="$(TD388_WRAPPER_SRC="$TD188_MUTANT" build_wrapper_repo match)"
  [ "$(grep -c 'td188-mutant' "$root/scripts/validate_harness_drift.sh")" -eq 1 ] || return 1
  home="$(gate_home)"
  [ -d "$home" ] || return 1

  run_gate "$root" "$home"
  echo "wrapper status=$status" >&2; echo "$output" >&2
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"[harness-drift] FATAL: classifier produced malformed counts"* ]] || return 1
}

# ---------------------------------------------------------------------------
# FR-277: model tiers. The wrapper pin — a hand-edited stamped `model:` line is
# `[forger/model-tier] DRIFTED`, which the commit-gate wrapper treats as FATAL
# (exit 1); the all-MATCH twin exits 0.
# ---------------------------------------------------------------------------

# fr277_tier_wrapper_repo — build_wrapper_repo match plus a model tier map
# giving forger a role, compiled so the canonical carries the stamp.
fr277_tier_wrapper_repo() {
  local root
  root="$(build_wrapper_repo match)"
  python3 - "$root/harness-manifest.json" <<'PY'
import json, sys
p = sys.argv[1]
m = json.load(open(p, encoding="utf-8"))
def col(pr, mo, e): return {"provider": pr, "model": mo, "effort": e}
m["model_tiers"] = {"tiers": {
    "deep":   {"claude": col("anthropic", "fable", "high"),    "codex": col("openai", "gpt-6.2-astra", "high")},
    "strong": {"claude": col("anthropic", "opus", "medium"),   "codex": col("openai", "gpt-6.2-astra", "medium")},
    "fast":   {"claude": col("anthropic", "sonnet", "medium"), "codex": col("openai", "gpt-6.2-sol", "medium")},
    "light":  {"claude": col("anthropic", "haiku", "low"),     "codex": col("openai", "gpt-6-luna", "low")}},
  "roles": {"forger": {"tier": "strong"}}}
json.dump(m, open(p, "w", encoding="utf-8"), indent=2)
PY
  IGRIS_BRAIN_DIR="$ISOLATED_BRAIN" bash "$root/core/scripts/cli-adapters/compile_harnesses.sh" \
    --project-root "$root" --manifest "$root/harness-manifest.json" --target claude >/dev/null
  echo "$root"
}

@test "FR-277 wrapper: all-MATCH including [forger/model-tier] -> exit 0" {
  local root
  root="$(fr277_tier_wrapper_repo)"
  grep -qx 'model: opus' "$root/canon/forger.md" || { cat "$root/canon/forger.md"; return 1; }
  run bash -c "cd '$root' && IGRIS_BRAIN_DIR='$ISOLATED_BRAIN' bash scripts/validate_harness_drift.sh"
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  [[ "$output" == *"[forger/model-tier] MATCH"* ]] || { echo "$output"; return 1; }
}

@test "FR-277 wrapper: a hand-edited stamped model: line is [forger/model-tier] DRIFTED -> FATAL, exit 1" {
  local root
  root="$(fr277_tier_wrapper_repo)"
  sed -i.bak -e 's/^model: opus$/model: haiku/' "$root/canon/forger.md"
  grep -qx 'model: haiku' "$root/canon/forger.md" || return 1
  run bash -c "cd '$root' && IGRIS_BRAIN_DIR='$ISOLATED_BRAIN' bash scripts/validate_harness_drift.sh"
  [ "$status" -eq 1 ] || { echo "$output"; return 1; }
  [[ "$output" == *"[forger/model-tier] DRIFTED"* ]] || { echo "$output"; return 1; }
  [[ "$output" == *"FATAL"* ]] || { echo "$output"; return 1; }
}

# ---------------------------------------------------------------------------
# TD-504: a personal overlay from an older Igris may still name gemini. Compile
# and check skip those targets with one NOTE, and never write the overlay.
# ---------------------------------------------------------------------------

@test "TD-504 T4: gemini targets in a personal overlay are skipped with one NOTE by compile and by check" {
  local root home overlay before script
  root="$(build_wrapper_repo match)"
  home="$(gate_home)"
  overlay="$ISOLATED_BRAIN/loadout/harness-manifest.personal.json"
  mkdir -p "$ISOLATED_BRAIN/loadout/agents/older" "$BATS_TEST_TMPDIR/tmp"
  printf -- '---\nname: older\ndescription: d\n---\nbody\n' > "$ISOLATED_BRAIN/loadout/agents/older/older.md"
  cat > "$overlay" <<EOF
{ "version": 1,
  "agents": [ { "name": "older", "layer": "personal",
    "canonical": { "dir": "$ISOLATED_BRAIN/loadout/agents/older", "file": "older.md", "versioned": false },
    "targets": [ { "type": "gemini", "path": "~/.gemini/agents/older.md" },
                 { "type": "claude", "path": "~/.claude/agents/older.md" } ] },
              { "name": "retired-only", "layer": "personal",
    "canonical": { "dir": "$ISOLATED_BRAIN/loadout/agents/older", "file": "older.md", "versioned": false },
    "targets": [ { "type": "gemini", "path": "~/.gemini/agents/retired-only.md" } ] } ],
  "surfaces": { "mcp_servers": [ { "name": "older-mcp", "layer": "personal",
    "canonical": { "command": "node" },
    "targets": [ { "type": "gemini", "method": "merge" } ] } ] } }
EOF
  before="$(file_md5 "$overlay")"
  [ -n "$before" ] || return 1
  for script in compile_harnesses.sh check_harness_drift.sh; do
    run env HOME="$home" IGRIS_BRAIN_DIR="$ISOLATED_BRAIN" IGRIS_CLI=false TMPDIR="$BATS_TEST_TMPDIR/tmp" \
      bash "$root/core/scripts/cli-adapters/$script" --project-root "$root"
    echo "$script status=$status output: $output" >&2
    [ "$status" -eq 0 ] || return 1
    [ "$(printf '%s\n' "$output" | grep -c '^NOTE  Gemini CLI is no longer supported')" -eq 1 ] || return 1
    [[ "$output" == *"skipped 3 'gemini' target(s) in $overlay"* ]] || return 1
    [[ "$output" != *"retired-only"* ]] || return 1
    # The stripped copy of the overlay is gone.
    [ -z "$(ls -A "$BATS_TEST_TMPDIR/tmp")" ] || { ls -A "$BATS_TEST_TMPDIR/tmp" >&2; return 1; }
    [ "$(printf '%s\n' "$output" | grep -c 'gemini')" -eq 1 ] || return 1
  done
  # The other target of the same agent is still projected.
  [ -L "$home/.claude/agents/older.md" ] || return 1
  [ ! -e "$home/.gemini" ] || return 1
  [ "$(file_md5 "$overlay")" = "$before" ] || return 1
}

# ---------------------------------------------------------------------------
# TD-385: the core Codex agents are HOME-anchored, and the check compares the
# target with the loadout file, not with the canonical.
# ---------------------------------------------------------------------------

@test "TD-385 T10: a regular file at a home codex path is refused; moved away it is a NOTICE; compiled it is a MATCH" {
  local root home target
  root="$(build_wrapper_repo match)"
  home="$(gate_home)"
  add_home_codex_target "$root" || return 1
  target="$home/.codex/agents/forger.toml"
  mkdir -p "$home/.codex/agents"
  echo 'name = "my own file"' > "$target"

  run_gate "$root" "$home"
  [ "$status" -eq 1 ] || { echo "$output"; return 1; }
  [[ "$output" == *"[forger/codex] DRIFTED"* ]] || { echo "$output"; return 1; }
  run compile_home_codex "$root" "$home"
  [ "$status" -ne 0 ] || { echo "$output"; return 1; }
  [ ! -L "$target" ] || return 1
  [ "$(cat "$target")" = 'name = "my own file"' ] || return 1

  mv "$target" "$home/moved.toml"
  run_gate "$root" "$home"
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  [[ "$output" == *"[forger/codex] MISSING"* ]] || { echo "$output"; return 1; }
  [[ "$output" == *"NOTICE: 1 out-of-scope"* ]] || { echo "$output"; return 1; }

  run compile_home_codex "$root" "$home"
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  run_gate "$root" "$home"
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  [[ "$output" == *"[forger/codex] MATCH"* ]] || { echo "$output"; return 1; }
}

@test "TD-385 T11: an edited canonical is still MATCH, and the command in harness-drift.md reports it stale" {
  local root home cmd
  root="$(build_wrapper_repo match)"
  home="$(gate_home)"
  add_home_codex_target "$root" || return 1
  # The documented command reads ~/.igris, so the loadout must be there.
  ISOLATED_BRAIN="$home/.igris"
  mkdir -p "$ISOLATED_BRAIN"
  compile_home_codex "$root" "$home" || return 1
  # The command under test is the one the doc prints.
  cmd="$TEST_TEMP_DIR/measure_$BATS_TEST_NUMBER.sh"
  sed -n '/^t="$(mktemp -d)"$/,/^done$/p' "$IGRIS_ROOT/core/enforcement/harness-drift.md" > "$cmd"
  [ "$(grep -c 'cmp -s' "$cmd")" -eq 1 ] || { cat "$cmd"; return 1; }

  run env HOME="$home" TMPDIR="$TEST_TEMP_DIR" bash -c "cd '$root' && bash '$cmd'"
  [[ "$output" == *"forger current"* ]] || { echo "$output"; return 1; }

  echo 'one more rule' >> "$root/canon/forger.md"
  run_gate_guard "$root" "$home"
  [[ "$output" == *"[forger/codex] MATCH"* ]] || { echo "$output"; return 1; }
  run env HOME="$home" TMPDIR="$TEST_TEMP_DIR" bash -c "cd '$root' && bash '$cmd'"
  [[ "$output" == *"forger stale"* ]] || { echo "$output"; return 1; }
}

# ---------------------------------------------------------------------------
# BR-135: Codex refuses an agent file that is a symbolic link, so compile writes
# a copy of the loadout file, and the check compares the content. Compile
# replaces a regular file only when its first line is the marker of the Codex
# assembler. The marker is written out here, not read from _common.sh: a changed
# marker would orphan the files that Igris placed before.
# ---------------------------------------------------------------------------
CODEX_MARKER_LINE='# Generated by igris assembleCodexHarness (FR-159)'

# br135_setup — one personal agent `demo` with a codex target. Sets ROOT, TARGET
# and LOADOUT_FILE.
br135_setup() {
  ROOT="$(build_fr152_agent_project demo codex)" || return 1
  TARGET="$ROOT/.codex/agents/demo.toml"
  LOADOUT_FILE="$IGRIS_BRAIN_DIR/loadout/agents/demo/harness.codex.toml"
}

br135_compile() {
  run bash "$COMPILE" --project-root "$ROOT" --manifest "$ROOT/harness-manifest.json" --surface agents
}

br135_check() {
  run bash "$GUARD" --project-root "$ROOT" --manifest "$ROOT/harness-manifest.json" --surface agents
}

# br135_put <path> — put stdin at <path> as a regular file, also over a link.
br135_put() {
  cat > "$TEST_TEMP_DIR/br135_new" && mv -f "$TEST_TEMP_DIR/br135_new" "$1"
}

# br135_is_copy — the target is a regular file, not a link, with the loadout bytes.
br135_is_copy() {
  [ ! -L "$TARGET" ] || { echo "$TARGET is a link"; return 1; }
  [ -f "$TARGET" ] || { echo "$TARGET is not a regular file"; return 1; }
  cmp "$TARGET" "$LOADOUT_FILE" || return 1
  [ -z "$(find "$(dirname "$TARGET")" -name '*.tmp-*')" ] || { echo "a temp file is left"; return 1; }
}

@test "BR-135 AC1: compile places a Codex agent as a copy, not a link, and the check says MATCH" {
  br135_setup || return 1
  br135_compile
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  br135_is_copy || return 1
  [ "$(head -n 1 "$TARGET")" = "$CODEX_MARKER_LINE" ] || { head -n 1 "$TARGET"; return 1; }
  br135_check
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  [[ "$output" == *"[demo/codex] MATCH"* ]] || { echo "$output"; return 1; }
}

@test "BR-135 AC2: compile replaces a link into the loadout from an earlier version" {
  local before
  br135_setup || return 1
  br135_compile
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  before="$(cat "$LOADOUT_FILE")"
  [ -n "$before" ] || return 1
  ln -sf "$LOADOUT_FILE" "$TARGET"
  [ -L "$TARGET" ] || return 1
  br135_compile
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  br135_is_copy || return 1
  [ ! -L "$LOADOUT_FILE" ] || return 1
  [ "$(cat "$LOADOUT_FILE")" = "$before" ] || return 1
}

@test "BR-135 AC2: compile replaces a link to another file and leaves that file as it is; a broken link too" {
  local own="$TEST_TEMP_DIR/br135_own.toml"
  br135_setup || return 1
  echo 'name = "mine"' > "$own"
  ln -s "$own" "$TARGET"
  br135_compile
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  br135_is_copy || return 1
  [ "$(cat "$own")" = 'name = "mine"' ] || return 1
  ln -sf "$TEST_TEMP_DIR/br135_absent.toml" "$TARGET"
  [ ! -e "$TARGET" ] || return 1
  br135_compile
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  br135_is_copy || return 1
  [ ! -e "$TEST_TEMP_DIR/br135_absent.toml" ] || return 1
}

@test "BR-135 AC2: compile refreshes an outdated file from Igris; one more compile writes nothing" {
  local inode
  br135_setup || return 1
  printf '%s\ndescription = "old"\n' "$CODEX_MARKER_LINE" > "$TARGET"
  br135_compile
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  br135_is_copy || return 1

  echo "One more rule." >> "$IGRIS_BRAIN_DIR/loadout/agents/demo/system-prompt-v1.0.md"
  br135_compile
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  br135_is_copy || return 1
  grep -q "One more rule." "$TARGET" || return 1

  inode="$(ls -i "$TARGET" | awk '{print $1}')"
  br135_compile
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  [[ "$output" != *"$TARGET"* ]] || { echo "$output"; return 1; }
  [ "$(ls -i "$TARGET" | awk '{print $1}')" = "$inode" ] || return 1
}

@test "BR-135 AC3: compile refuses a file that Igris did not write, keeps its bytes and prints no rm command for it" {
  local shape own="$TEST_TEMP_DIR/br135_own.toml"
  br135_setup || return 1
  for shape in none line2 crlf bom; do
    case "$shape" in
      none)  printf 'name = "mine"\n' > "$own" ;;
      line2) printf 'name = "mine"\n%s\n' "$CODEX_MARKER_LINE" > "$own" ;;
      crlf)  printf '%s\r\nname = "mine"\r\n' "$CODEX_MARKER_LINE" > "$own" ;;
      bom)   printf '\357\273\277%s\nname = "mine"\n' "$CODEX_MARKER_LINE" > "$own" ;;
    esac
    br135_put "$TARGET" < "$own"
    br135_compile
    [ "$status" -eq 1 ] || { echo "$shape: $output"; return 1; }
    [ ! -L "$TARGET" ] || return 1
    cmp "$TARGET" "$own" || { echo "$shape: bytes changed"; return 1; }
    [[ "$output" == *"refuse to clobber"*"$TARGET"*"not written by Igris"* ]] || { echo "$shape: $output"; return 1; }
    if printf '%s\n' "$output" | grep -E '(^|[[:space:]])rm '; then echo "$shape: rm printed"; return 1; fi
  done
}

@test "BR-135 AC3: a file that compile cannot read counts as the user's and keeps its bytes" {
  [ "$(id -u)" -ne 0 ] || skip "root can read a file with mode 000"
  br135_setup || return 1
  echo 'name = "mine"' > "$TARGET"
  chmod 000 "$TARGET"
  br135_compile
  chmod 644 "$TARGET"
  [ "$(cat "$TARGET")" = 'name = "mine"' ] || { echo "$output"; return 1; }
  [ "$status" -eq 1 ] || { echo "$output"; return 1; }
  [[ "$output" == *"refuse to clobber"*"$TARGET"*"not written by Igris"* ]] || { echo "$output"; return 1; }
}

@test "BR-135 AC3: a folder at a Codex path is refused and stays" {
  br135_setup || return 1
  mkdir "$TARGET"
  echo keep > "$TARGET/file"
  br135_compile
  [ "$status" -eq 1 ] || { echo "$output"; return 1; }
  [[ "$output" == *"refuse to clobber"* ]] || { echo "$output"; return 1; }
  [ "$(cat "$TARGET/file")" = keep ] || return 1
  br135_check
  [ "$status" -eq 1 ] || { echo "$output"; return 1; }
  [[ "$output" == *"[demo/codex] DRIFTED"*"not a regular file"* ]] || { echo "$output"; return 1; }
}

@test "BR-135: a copy that fails is a FAIL row and leaves the old file and no temp file" {
  [ "$(id -u)" -ne 0 ] || skip "root can write into a read-only folder"
  br135_setup || return 1
  printf '%s\nold\n' "$CODEX_MARKER_LINE" > "$TARGET"
  chmod 555 "$(dirname "$TARGET")"
  br135_compile
  chmod 755 "$(dirname "$TARGET")"
  [ "$status" -eq 1 ] || { echo "$output"; return 1; }
  [[ "$output" == *"FAIL  demo/codex"* ]] || { echo "$output"; return 1; }
  [[ "$output" != *"refreshing"* ]] || { echo "$output"; return 1; }
  [ "$(tail -n 1 "$TARGET")" = old ] || return 1
  [ -z "$(find "$(dirname "$TARGET")" -name '*.tmp-*')" ] || return 1
}

# br135_stub_cp <line...> — a `cp` for br135_compile that runs these lines ($1 is
# the source, $2 the temp file) and records the call. Sets STUB_BIN.
br135_stub_cp() {
  STUB_BIN="$TEST_TEMP_DIR/br135_bin"
  mkdir -p "$STUB_BIN" || return 1
  rm -f "$STUB_BIN/called"
  { echo '#!/bin/bash'; echo "echo x >> '$STUB_BIN/called'"; printf '%s\n' "$@"; } > "$STUB_BIN/cp"
  chmod +x "$STUB_BIN/cp"
}

@test "BR-135: a cp that writes a part and fails is a FAIL row, keeps the old file and leaves no temp file" {
  br135_setup || return 1
  printf '%s\nold\n' "$CODEX_MARKER_LINE" > "$TARGET"
  cp "$TARGET" "$TEST_TEMP_DIR/br135_old"
  br135_stub_cp 'head -c 20 "$1" > "$2"' 'exit 1' || return 1
  PATH="$STUB_BIN:$PATH" br135_compile
  [ -s "$STUB_BIN/called" ] || { echo "the stub cp did not run"; return 1; }
  cmp "$TARGET" "$TEST_TEMP_DIR/br135_old" || return 1
  [ "$status" -eq 1 ] || { echo "$output"; return 1; }
  [[ "$output" == *"FAIL  demo/codex"* ]] || { echo "$output"; return 1; }
  [ -z "$(find "$(dirname "$TARGET")" -name '*.tmp-*')" ] || { echo "a temp file is left"; return 1; }
}

@test "BR-135: a compile stopped by TERM during the copy keeps the old file and leaves no temp file" {
  br135_setup || return 1
  printf '%s\nold\n' "$CODEX_MARKER_LINE" > "$TARGET"
  cp "$TARGET" "$TEST_TEMP_DIR/br135_old"
  # TERM, not INT: a job in the background ignores INT, and so would this compile.
  br135_stub_cp '/bin/cp "$1" "$2"' 'kill -TERM $PPID' 'kill -TERM $$' || return 1
  PATH="$STUB_BIN:$PATH" br135_compile
  [ -s "$STUB_BIN/called" ] || { echo "the stub cp did not run"; return 1; }
  [ "$status" -gt 128 ] || { echo "status $status: $output"; return 1; }
  cmp "$TARGET" "$TEST_TEMP_DIR/br135_old" || return 1
  [ -z "$(find "$(dirname "$TARGET")" -name '*.tmp-*')" ] || { echo "a temp file is left"; return 1; }
}

@test "BR-135 AC4: a link into the loadout is DRIFTED with the compile command, and FATAL at the commit gate" {
  local root home
  br135_setup || return 1
  br135_compile
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  ln -sf "$LOADOUT_FILE" "$TARGET"
  br135_check
  [ "$status" -eq 1 ] || { echo "$output"; return 1; }
  [[ "$output" == *"[demo/codex] DRIFTED"* ]] || { echo "$output"; return 1; }
  [[ "$output" == *"reason    : Codex does not load an agent file that is a symbolic link"* ]] || { echo "$output"; return 1; }
  [[ "$output" == *"\`igris harness compile --surface agents --target codex --project-root \"$ROOT\" --manifest \"$ROOT/harness-manifest.json\"\`"* ]] || { echo "$output"; return 1; }

  root="$(build_wrapper_repo match)"
  home="$(gate_home)"
  add_home_codex_target "$root" || return 1
  compile_home_codex "$root" "$home" || return 1
  ln -sf "$ISOLATED_BRAIN/loadout/agents/forger/harness.codex.toml" "$home/.codex/agents/forger.toml"
  run_gate "$root" "$home"
  [ "$status" -eq 1 ] || { echo "$output"; return 1; }
  [[ "$output" == *"FATAL"* ]] || { echo "$output"; return 1; }
  [[ "$output" == *"[forger/codex] DRIFTED"* ]] || { echo "$output"; return 1; }
}

@test "BR-135 AC4: current bytes are a MATCH; old bytes and a foreign file are DRIFTED, each with its reason" {
  br135_setup || return 1
  br135_compile
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  br135_put "$TARGET" < "$LOADOUT_FILE"
  br135_check
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  [[ "$output" == *"[demo/codex] MATCH"* ]] || { echo "$output"; return 1; }

  echo '# old' >> "$TARGET"
  br135_check
  [ "$status" -eq 1 ] || { echo "$output"; return 1; }
  [[ "$output" == *"[demo/codex] DRIFTED"*"differs from the loadout file"*"igris harness compile --surface agents --target codex"* ]] || { echo "$output"; return 1; }
  [[ "$output" != *"not written by Igris"* ]] || { echo "$output"; return 1; }

  echo 'name = "mine"' > "$TARGET"
  br135_check
  [ "$status" -eq 1 ] || { echo "$output"; return 1; }
  [[ "$output" == *"[demo/codex] DRIFTED"*"not written by Igris"*"move it away"* ]] || { echo "$output"; return 1; }
  [[ "$output" != *"differs from the loadout file"* ]] || { echo "$output"; return 1; }
}

@test "BR-135 AC4: a file from Igris whose loadout file is gone is DRIFTED" {
  br135_setup || return 1
  br135_compile
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  br135_put "$TARGET" < "$LOADOUT_FILE"
  mv "$LOADOUT_FILE" "$TEST_TEMP_DIR/br135_moved.toml"
  br135_check
  [ "$status" -eq 1 ] || { echo "$output"; return 1; }
  [[ "$output" == *"[demo/codex] DRIFTED"*"no loadout file"* ]] || { echo "$output"; return 1; }
}

@test "BR-135 AC6: beside a codex copy, claude and opencode stay links with MATCH, and their regular files are refused" {
  local h
  br135_setup || return 1
  python3 - "$ROOT/harness-manifest.json" <<'PY' || return 1
import json, sys
m = json.load(open(sys.argv[1], encoding="utf-8"))
m["agents"][0]["targets"] += [{"type": "claude", "path": ".claude/agents/demo.md"},
                              {"type": "opencode", "path": ".opencode/agent/demo.md"}]
json.dump(m, open(sys.argv[1], "w", encoding="utf-8"))
PY
  br135_compile
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  br135_check
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  [[ "$output" == *"3 targets — 3 in sync, 0 drifted/missing"* ]] || { echo "$output"; return 1; }
  for h in claude:.claude/agents opencode:.opencode/agent; do
    [ -L "$ROOT/${h#*:}/demo.md" ] || { echo "$h is not a link"; return 1; }
    [ "$(realpath "$ROOT/${h#*:}/demo.md")" = "$(realpath "$IGRIS_BRAIN_DIR/loadout/agents/demo/harness.${h%%:*}.md")" ] || return 1
    # The Codex marker means nothing at another harness's path.
    printf '%s\nmine\n' "$CODEX_MARKER_LINE" | br135_put "$ROOT/${h#*:}/demo.md"
  done
  br135_compile
  [ "$status" -eq 1 ] || { echo "$output"; return 1; }
  [[ "$output" == *"Refuse-to-clobber: 2 non-symlink target(s) blocked compile:"* ]] || { echo "$output"; return 1; }
  for h in .claude/agents .opencode/agent; do
    [ ! -L "$ROOT/$h/demo.md" ] || return 1
    [ "$(tail -n 1 "$ROOT/$h/demo.md")" = mine ] || return 1
  done
}
