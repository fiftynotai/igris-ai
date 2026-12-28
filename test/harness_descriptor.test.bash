#!/usr/bin/env bats
source "${BATS_TEST_DIRNAME:-$(dirname "${BASH_SOURCE[0]}")}/require_bats.bash" || exit 2
# harness_descriptor.test.bash — FR-217 (harness-wiring consolidation).
#
# Covers the bash side of the canonical harness descriptor:
#   1. read_harness_descriptor — the ONE bash reader (the bash twin of
#      cli/src/lib/harness-descriptor.ts). List + field-lookup queries.
#   2. validate_manifest schema<->descriptor cross-check (§4): each schema
#      harness-enum MUST equal the descriptor-derived set; a mutated schema is a
#      HARD fail.
#   3. The drift parity guard (§5, M4): the TD-228 class — an agent that projects
#      to SOME agent-target-row harnesses but DROPPED one is flagged PARITY; a
#      complete-row agent (incl. antigravity correctly absent) is NOT.
#
# The validation runs the STRUCTURAL fallback path on machines without the
# `jsonschema` python module (the common case here); the cross-check runs in
# BOTH paths.

load test_helper

setup() {
  ADAPTERS="$IGRIS_ROOT/core/scripts/cli-adapters"
  COMMON="$ADAPTERS/_common.sh"
  SCHEMA="$ADAPTERS/manifest.schema.json"
  GUARD="$ADAPTERS/check_harness_drift.sh"
  COMPILE="$ADAPTERS/compile_harnesses.sh"
  DESCRIPTOR="$IGRIS_ROOT/harness-manifest.json"

  [ -f "$COMMON" ] || skip "_common.sh missing at $COMMON"
  [ -f "$SCHEMA" ] || skip "manifest.schema.json missing at $SCHEMA"
  [ -f "$DESCRIPTOR" ] || skip "harness-manifest.json missing at $DESCRIPTOR"
  require_python3

  # Isolate from the live brain dir so the guard/compile do NOT auto-discover the
  # user's personal overlay manifest (which would merge synthetic-root tests).
  ISOLATED_BRAIN="$TEST_TEMP_DIR/brain_$BATS_TEST_NUMBER"
  mkdir -p "$ISOLATED_BRAIN"
  export IGRIS_BRAIN_DIR="$ISOLATED_BRAIN"

  # TD-281: the mcp parity arm runs under `--surface mcp`, which also fires the
  # grant-drift invariant (igris loadout verify-mcp-grant). Stub the delegated CLI
  # so that check is a hermetic no-op (exit 0 = grant present) — parity is computed
  # independently, so this only suppresses unrelated grant noise + real-binary
  # spawns. `true` ignores its args and exits 0. (Unused by the agents/read tests.)
  export IGRIS_CLI=true

  PROJ="$TEST_TEMP_DIR/harness_descriptor_$BATS_TEST_NUMBER"
  mkdir -p "$PROJ/canon" "$PROJ/.claude/agents"

  cat > "$PROJ/canon/sample.md" <<'EOF'
---
name: sample
description: a sample canonical agent prompt
---

# SAMPLE AGENT

Canonical body.
EOF
}

# Write a project manifest declaring ONE agent named "forger" with the given
# JSON targets array (so the parity guard has a CORE-named agent to examine).
write_forger_with_targets() {
  local targets_json="$1"
  cat > "$PROJ/harness-manifest.json" <<EOF
{
  "version": 1,
  "agents": [
    {
      "name": "forger",
      "canonical": { "dir": "canon", "file": "sample.md", "versioned": false },
      "targets": $targets_json
    }
  ]
}
EOF
}

# --- 1. read_harness_descriptor ---------------------------------------------

@test "read_harness_descriptor: harness_ids lists all 5 in declaration order" {
  run bash -c "source '$COMMON' && read_harness_descriptor '$DESCRIPTOR' harness_ids"
  [ "$status" -eq 0 ]
  [ "$(printf '%s' "$output" | tr '\n' ',')" = "claude,codex,opencode,antigravity,cursor" ]
}

@test "read_harness_descriptor: agent_ids maps claude->claude-code, and names no gemini-cli" {
  run bash -c "source '$COMMON' && read_harness_descriptor '$DESCRIPTOR' agent_ids"
  [ "$status" -eq 0 ]
  [ "$(printf '%s' "$output" | tr '\n' ',')" = "claude-code,codex,opencode,antigravity,cursor" ]
}

@test "read_harness_descriptor: agent_target_row_harnesses = {codex,opencode} (claude symlink + antigravity excluded)" {
  run bash -c "source '$COMMON' && read_harness_descriptor '$DESCRIPTOR' agent_target_row_harnesses"
  [ "$status" -eq 0 ]
  [ "$(printf '%s' "$output" | tr '\n' ',')" = "codex,opencode" ]
}

@test "read_harness_descriptor: hook_target_types = {claude,opencode,antigravity}" {
  run bash -c "source '$COMMON' && read_harness_descriptor '$DESCRIPTOR' hook_target_types"
  [ "$status" -eq 0 ]
  [ "$(printf '%s' "$output" | tr '\n' ',')" = "claude,opencode,antigravity" ]
}

@test "read_harness_descriptor: mcp_projected_harnesses = {claude,codex,opencode,cursor} (TD-281; antigravity carve-out excluded)" {
  # PROJECTED (mcp.projected==true) is a STRICT subset of mcp_target_types (block
  # presence = all 5) — antigravity has an mcp block but is the FR-179 carve-out
  # (the ONLY exclusion). FR-192: cursor is mcp.projected:true → in the set.
  run bash -c "source '$COMMON' && read_harness_descriptor '$DESCRIPTOR' mcp_projected_harnesses"
  [ "$status" -eq 0 ]
  [ "$(printf '%s' "$output" | tr '\n' ',')" = "claude,codex,opencode,cursor" ]
}

@test "read_harness_descriptor: hook_projected_harnesses = {claude,opencode,antigravity} (TD-281)" {
  # No hook carve-out today → projected mirrors supported (hook_target_types).
  run bash -c "source '$COMMON' && read_harness_descriptor '$DESCRIPTOR' hook_projected_harnesses"
  [ "$status" -eq 0 ]
  [ "$(printf '%s' "$output" | tr '\n' ',')" = "claude,opencode,antigravity" ]
}

@test "read_harness_descriptor: grant_harnesses = all 5; field lookups resolve" {
  run bash -c "source '$COMMON' && read_harness_descriptor '$DESCRIPTOR' grant_harnesses"
  [ "$status" -eq 0 ]
  [ "$(printf '%s\n' "$output" | grep -c .)" = "5" ]
  run bash -c "source '$COMMON' && read_harness_descriptor '$DESCRIPTOR' 'grant_path:antigravity'"
  [ "$status" -eq 0 ]
  [ "$output" = "~/.gemini/antigravity-cli/settings.json" ]
  run bash -c "source '$COMMON' && read_harness_descriptor '$DESCRIPTOR' 'mcp_config_path:codex'"
  [ "$status" -eq 0 ]
  [ "$output" = "~/.codex/config.toml" ]
}

@test "read_harness_descriptor: an unknown query is a hard error" {
  run bash -c "source '$COMMON' && read_harness_descriptor '$DESCRIPTOR' bogus_query"
  [ "$status" -ne 0 ]
}

@test "TD-504 T2: the core manifest has no gemini harness and no gemini target" {
  run python3 - "$DESCRIPTOR" <<'PY'
import json, sys
m = json.load(open(sys.argv[1], encoding="utf-8"))
hits = [k for k in m["harnesses"] if k == "gemini"]
blocks = list(m["agents"])
for surface in (m.get("surfaces") or {}).values():
    blocks += surface if isinstance(surface, list) else [surface]
hits += [b.get("name") for b in blocks for t in b.get("targets", []) if t.get("type") == "gemini"]
print(hits)
PY
  [ "$status" -eq 0 ] || return 1
  [ "$output" = "[]" ] || { echo "$output"; return 1; }
}

# --- 2. schema <-> descriptor cross-check (§4) ------------------------------

@test "validate_manifest: a valid manifest passes (schema enums agree with descriptor)" {
  write_forger_with_targets '[ { "type": "claude", "path": ".claude/agents/forger.md" } ]'
  run bash -c "source '$COMMON' && validate_manifest '$PROJ/harness-manifest.json' '$SCHEMA'"
  [ "$status" -eq 0 ]
}

@test "validate_manifest: a schema whose mcp harness-enum diverges from the descriptor is a HARD fail" {
  # Drop antigravity from the schema's mcp-surface target enum → it no longer
  # equals the descriptor's mcp set (all of them). The cross-check must reject.
  local drifted="$PROJ/drifted-schema.json"
  python3 - "$SCHEMA" "$drifted" <<'PY'
import json, sys
s = json.load(open(sys.argv[1]))
e = s["$defs"]["mcp_surface"]["properties"]["targets"]["items"]["properties"]["type"]["enum"]
s["$defs"]["mcp_surface"]["properties"]["targets"]["items"]["properties"]["type"]["enum"] = [x for x in e if x != "antigravity"]
json.dump(s, open(sys.argv[2], "w"))
PY
  write_forger_with_targets '[ { "type": "claude", "path": ".claude/agents/forger.md" } ]'
  run bash -c "source '$COMMON' && validate_manifest '$PROJ/harness-manifest.json' '$drifted'"
  [ "$status" -ne 0 ]
  [[ "$output" == *"schema<->descriptor drift"* ]]
  [[ "$output" == *"mcp target"* ]]
}

@test "validate_manifest: a schema whose agent harness-enum diverges from the descriptor is a HARD fail" {
  local drifted="$PROJ/drifted-schema2.json"
  python3 - "$SCHEMA" "$drifted" <<'PY'
import json, sys
s = json.load(open(sys.argv[1]))
e = s["$defs"]["agent"]["properties"]["targets"]["items"]["properties"]["type"]["enum"]
s["$defs"]["agent"]["properties"]["targets"]["items"]["properties"]["type"]["enum"] = [x for x in e if x != "opencode"]
json.dump(s, open(sys.argv[2], "w"))
PY
  write_forger_with_targets '[ { "type": "claude", "path": ".claude/agents/forger.md" } ]'
  run bash -c "source '$COMMON' && validate_manifest '$PROJ/harness-manifest.json' '$drifted'"
  [ "$status" -ne 0 ]
  [[ "$output" == *"schema<->descriptor drift"* ]]
  [[ "$output" == *"agents target"* ]]
}

# --- 3. drift parity guard (§5, M4) -----------------------------------------

@test "parity (TD-228 shape): a sibling has opencode, forger DROPPED it → PARITY + non-zero" {
  # The literal TD-228 shape: 'architect' projects to both row-harnesses, but
  # 'forger' dropped opencode. The manifest footprint includes opencode, so
  # forger's strict-subset row set is the anomaly. The per-target drift can't see
  # the dropped target; parity can.
  cat > "$PROJ/harness-manifest.json" <<'EOF'
{
  "version": 1,
  "agents": [
    {
      "name": "architect",
      "canonical": { "dir": "canon", "file": "sample.md", "versioned": false },
      "targets": [
        { "type": "codex",    "path": ".codex/agents/architect.toml" },
        { "type": "opencode", "path": "~/.config/opencode/agent/architect.md" }
      ]
    },
    {
      "name": "forger",
      "canonical": { "dir": "canon", "file": "sample.md", "versioned": false },
      "targets": [
        { "type": "codex",    "path": ".codex/agents/forger.toml" }
      ]
    }
  ]
}
EOF
  run bash "$GUARD" --project-root "$PROJ" --surface agents
  [ "$status" -ne 0 ] || return 1
  [[ "$output" == *"[forger/opencode] PARITY"* ]] || return 1
  # TD-434 (2026-08-31): line-scoped negative. The old cross-line glob
  # `!= *"[architect/"*"PARITY"*` matched ANY architect verdict line followed
  # by forger's later PARITY line — e.g. on a CI runner, where the ~-anchored
  # targets are MISSING, "[architect/opencode] MISSING … [forger/opencode] PARITY"
  # satisfied the glob and failed the test (ubuntu run 33403567637). It looked
  # green everywhere else only because a non-final bare [[ ]] is vacuous under
  # Bats >= 1.12 (TD-341's class) — hence the `|| return 1` arms too.
  if printf '%s\n' "$output" | grep -q '\[architect/.*PARITY'; then return 1; fi
  [[ "$output" == *"parity violation"* ]] || return 1
}

@test "parity (intentional single-row project): a codex-only agent is NOT flagged" {
  # No sibling establishes opencode as expected → the manifest footprint is
  # just {codex} → the codex-only agent is consistent, NOT a parity miss. This is
  # the false-positive class the footprint heuristic forecloses (the synthetic
  # single-harness fixtures the existing drift suites rely on).
  write_forger_with_targets '[ { "type": "codex", "path": ".codex/agents/forger.toml" } ]'
  run bash "$GUARD" --project-root "$PROJ" --surface agents
  [[ "$output" != *"PARITY"* ]]
}

@test "parity (antigravity correctly absent): full-row agent {codex,opencode} → NO PARITY false-positive" {
  # The OPEN-DECISION #1 boundary: antigravity has no agents block → it is NOT an
  # expected agent-row harness, so its absence must NOT be flagged.
  write_forger_with_targets '[
    { "type": "codex",    "path": ".codex/agents/forger.toml" },
    { "type": "opencode", "path": "~/.config/opencode/agent/forger.md" }
  ]'
  run bash "$GUARD" --project-root "$PROJ" --surface agents
  [[ "$output" != *"PARITY"* ]]
}

@test "parity (clean compiled run): claude agent compiles to MATCH → exit 0, no PARITY" {
  # A claude-only agent has ZERO row-harnesses → an intentional non-row projection,
  # never a parity miss. Compiled, it is MATCH → exit 0 with no parity noise (the
  # byte-identical-clean baseline).
  write_forger_with_targets '[ { "type": "claude", "path": ".claude/agents/forger.md" } ]'
  run bash "$COMPILE" --project-root "$PROJ" --target claude
  [ "$status" -eq 0 ]
  run bash "$GUARD" --project-root "$PROJ" --surface agents
  [ "$status" -eq 0 ]
  [[ "$output" == *"[forger/claude] MATCH"* ]]
  [[ "$output" != *"PARITY"* ]]
}

# --- 4. drift parity guard — MCP + HOOK surfaces (TD-281) --------------------
# NOTE on bats: a non-LAST failing command does NOT fail a test (bats 1.x runs
# without set -e). So each must-hold assertion below uses `|| return 1`, and the
# single discriminating assertion is LAST — otherwise the check would be dead.
# The mcp/hook arms use the SAME footprint heuristic as agents (a block whose
# projected-target set is a STRICT non-empty subset of the manifest footprint is
# flagged), keyed on the TD-281 mcp.projected / hooks.projected flags.

@test "parity mcp (TD-281): a sibling mcp block declares opencode, another DROPPED it → PARITY + non-zero" {
  # TD-228 shape on the MCP surface: 'full-mcp' projects to 3 mcp-projected
  # harnesses; 'partial-mcp' dropped opencode. The footprint includes opencode
  # (full-mcp establishes it), so partial-mcp's strict-subset set is the anomaly.
  # antigravity is mcp.projected:false → never expected → neither block flagged.
  cat > "$PROJ/harness-manifest.json" <<'EOF'
{
  "version": 1,
  "agents": [],
  "surfaces": {
    "mcp_servers": [
      { "name": "full-mcp",
        "canonical": { "command": "node", "args": ["/a.js"], "env": {} },
        "targets": [
          { "type": "claude",   "method": "merge" },
          { "type": "codex",    "method": "merge" },
          { "type": "opencode", "method": "merge" }
        ] },
      { "name": "partial-mcp",
        "canonical": { "command": "node", "args": ["/b.js"], "env": {} },
        "targets": [
          { "type": "claude",   "method": "merge" },
          { "type": "codex",    "method": "merge" }
        ] }
    ]
  }
}
EOF
  run bash "$GUARD" --project-root "$PROJ" --surface mcp
  [ "$status" -ne 0 ] || return 1
  printf '%s\n' "$output" | grep -q 'parity violation' || return 1
  # full-mcp (complete) is NOT flagged; only partial-mcp's dropped row is.
  ! printf '%s\n' "$output" | grep -q '\[mcp/full-mcp/.*\] PARITY' || return 1
  printf '%s\n' "$output" | grep -q '\[mcp/partial-mcp/opencode\] PARITY'
}

@test "parity mcp (TD-281 carve-out): a complete block omitting antigravity → NO false-positive" {
  # Mirrors the real igris-brain block: targets 3 mcp-projected harnesses,
  # omits antigravity (mcp.projected:false — the FR-179 carve-out). A single
  # complete block == its own footprint → not a strict subset → no PARITY. This is
  # the byte-identical-clean shape the carve-out flag legitimizes.
  cat > "$PROJ/harness-manifest.json" <<'EOF'
{
  "version": 1,
  "agents": [],
  "surfaces": {
    "mcp_servers": [
      { "name": "brainlike-mcp",
        "canonical": { "command": "node", "args": ["/a.js"], "env": {} },
        "targets": [
          { "type": "claude",   "method": "merge" },
          { "type": "codex",    "method": "merge" },
          { "type": "opencode", "method": "merge" }
        ] }
    ]
  }
}
EOF
  run bash "$GUARD" --project-root "$PROJ" --surface mcp
  ! printf '%s\n' "$output" | grep -q 'PARITY'
}

@test "parity hook (TD-281): a sibling hook block declares antigravity, another DROPPED it → PARITY" {
  # TD-228 shape on the HOOK surface: 'full-hook' → all 3 hook-projected harnesses;
  # 'partial-hook' dropped antigravity. The footprint includes antigravity (the
  # sibling declares it) → partial-hook's strict-subset set is flagged.
  cat > "$PROJ/harness-manifest.json" <<'EOF'
{
  "version": 1,
  "agents": [],
  "surfaces": {
    "hooks": [
      { "name": "full-hook", "event": "PostToolUse",
        "canonical": { "command": "/tmp/full-hook.sh" },
        "targets": [
          { "type": "claude",      "method": "merge" },
          { "type": "opencode",    "method": "merge" },
          { "type": "antigravity", "method": "merge" }
        ] },
      { "name": "partial-hook", "event": "PostToolUse",
        "canonical": { "command": "/tmp/partial-hook.sh" },
        "targets": [
          { "type": "claude",   "method": "merge" },
          { "type": "opencode", "method": "merge" }
        ] }
    ]
  }
}
EOF
  run bash "$GUARD" --project-root "$PROJ" --surface hook
  [ "$status" -ne 0 ] || return 1
  ! printf '%s\n' "$output" | grep -q '\[hook/full-hook/.*\] PARITY' || return 1
  printf '%s\n' "$output" | grep -q '\[hook/partial-hook/antigravity\] PARITY'
}

@test "parity (TD-281): a complete mcp + hook manifest yields NO parity violations" {
  # The complete shape (every block declares its full projected set) is parity-
  # clean. The whole-guard exit is non-zero here ONLY because the synthetic sandbox
  # has no on-disk entries to MATCH (entry/presence drift is ORTHOGONAL to parity);
  # the live `igris harness check` against the real (compiled) manifest is the
  # exit-0 oracle (0 drifted/missing/parity). This pins the parity contract: a
  # complete manifest never produces a PARITY verdict on any surface.
  cat > "$PROJ/harness-manifest.json" <<'EOF'
{
  "version": 1,
  "agents": [],
  "surfaces": {
    "mcp_servers": [
      { "name": "complete-mcp",
        "canonical": { "command": "node", "args": ["/a.js"], "env": {} },
        "targets": [
          { "type": "claude",   "method": "merge" },
          { "type": "codex",    "method": "merge" },
          { "type": "opencode", "method": "merge" }
        ] }
    ],
    "hooks": [
      { "name": "complete-hook", "event": "PostToolUse",
        "canonical": { "command": "/tmp/complete-hook.sh" },
        "targets": [
          { "type": "claude",      "method": "merge" },
          { "type": "opencode",    "method": "merge" },
          { "type": "antigravity", "method": "merge" }
        ] }
    ]
  }
}
EOF
  run bash "$GUARD" --project-root "$PROJ" --surface all
  ! printf '%s\n' "$output" | grep -q 'PARITY'
}
