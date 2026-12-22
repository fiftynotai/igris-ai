#!/usr/bin/env bats
source "${BATS_TEST_DIRNAME:-$(dirname "${BASH_SOURCE[0]}")}/require_bats.bash" || exit 2
# validate_set_mirrors.test.bash — TD-527. Tests for scripts/validate_set_mirrors.py,
# the deterministic check that an enumerated set and every header, doc or test
# that lists it agree member for member.
#
# Why a check and not a reviewer instruction: TD-497's seeded dry runs dropped
# `authorization` from SECRET_LAST while its docstring and enforcement summary
# still listed it. With a reviewer instruction to diff the members, 0 of 3
# counted runs caught the drop; without it, 1 of 2 A/B runs on the new prompt
# did. The suite stayed green on that Mac only because S6's `FAIL: 5` count line
# (the validator printed `FAIL: 4`) is a bare `[[ ]]`, which bash 3.2 does not
# enforce mid-test (TD-341). When a member no test plants, such as `bearer`, is
# dropped, that set's own suite (validate_skill_secret_handling.test.bash) stays
# green on any bash. R-TD492 below replays the `authorization` seed.
#
# Codes: G green on the real tree, R red on a mutated scratch copy (one per
# extractor shape, plus both directions), C a control that must SURVIVE, D the
# fail-closed discovery and the ledger, O an ordinary value that discovery must
# NOT flag, B the bash reader (definition lines only: accepted lists, names that
# are not a literal list, the documented limits), TS the TypeScript reader (one
# plain, read-only `const` declaration, names that are not one, reads that must
# stay OK, the documented limits), RW one record per list-B run-time write form
# in Python (and RW-ctl reads that must stay OK), A arguments, E error handling,
# T the pre-commit trigger pinned by extracting it from the real hook
# (test_standards §5a).
#
# Every R/C/D/O/B/TS/RW/E case mutates a SCRATCH copy of every path the validator
# reads (`--list-paths`) and first asserts the mutation LANDED (a grep count
# moved, the file is gone or differs from the original or, for a table record,
# is exactly the original plus it). The scratch copy is read through
# SET_MIRRORS_ROOT, except where a case needs real-tree mode: there it runs the
# scratch copy of the validator itself, whose repo root is the scratch tree.
# SET_MIRRORS_HOOK_SRC points T1 at a frozen hook. Every `[[ ]]` carries
# `|| return 1` (TD-341). Run with `bats`, never `bash`.

load test_helper

VALIDATOR="$IGRIS_ROOT/scripts/validate_set_mirrors.py"

setup() {
  [ -f "$VALIDATOR" ] || { echo "validator not found at $VALIDATOR"; return 1; }
  SCRATCH="$(mktemp -d "${BATS_TMPDIR:-/tmp}/sm.XXXXXX")"
  local paths n
  paths="$(python3 "$VALIDATOR" --list-paths)" || { echo "--list-paths failed"; return 1; }
  [ -n "$paths" ] || { echo "--list-paths printed nothing"; return 1; }
  # One tar pipe, not a cp per path: every case runs this setup.
  printf '%s\n' "$paths" | (cd "$IGRIS_ROOT" && tar -cf - -T -) | tar -xf - -C "$SCRATCH" \
    || { echo "copying the --list-paths files failed"; return 1; }
  n="$(cd "$SCRATCH" && find . -type f | grep -c .)"
  [ "$n" -eq "$(printf '%s\n' "$paths" | grep -c .)" ] \
    || { echo "scratch copy holds $n files, --list-paths names more"; return 1; }
}

teardown() {
  [ -n "${SCRATCH:-}" ] && rm -rf "$SCRATCH"
  cleanup_test_temp_dir
}

# count <fixed string> <file> — occurrences (lines) of a fixed string; 0 when none.
count() {
  grep -cF -- "$1" "$2" || true
}

# count_re <regex> <file> — the same for an extended regex.
count_re() {
  grep -cE -- "$1" "$2" || true
}

# line_of <regex> <file> — the line number of the first match. Cases compute line
# numbers and anchor on the set's own line, not on its last member, so that an
# ordinary edit of a registered set leaves this file green.
line_of() {
  grep -m 1 -nE -- "$1" "$2" | cut -d: -f1
}

# run_scratch — run the validator over the scratch copy (override-root mode).
run_scratch() {
  run env SET_MIRRORS_ROOT="$SCRATCH" python3 "$VALIDATOR"
}

# sm_forms <rel> <expect> <count> — the table runner. Reads records from stdin:
# a line `@@ <label>` starts one, the lines after it are its text. For each
# record it restores <rel> in the scratch tree from the real tree, appends the
# text, asserts it landed (the file is exactly the original plus the text),
# runs the validator over the scratch tree and checks <expect>:
#   runtime:NAME       exit 1 and "registered set NAME is built at runtime"
#   unclassified:NAME  exit 1 and "unclassified constant NAME:"
#   has:NAME           exit 1, one finding: "NAME (...) has <what>; the mirror",
#                      where <what> follows " = " in the label: the members the
#                      record adds, sorted (`@@ B-one-line = x, y`)
#   refused:NAME       exit 1 and "<rel>:<line> -> NAME: registered set NAME is
#                      not a <what>", where the label ends " = +<n> <what>" and
#                      <line> is <n> lines after the record's first line;
#                      "<def>" in <what> is the line that defines NAME in <rel>
#   ok                 exit 0 and the OK line of the untouched scratch tree
# Speed: the records run in ONE python process that imports the validator and
# calls its main([]), the function the CLI's `sys.exit(main(...))` runs, with
# SET_MIRRORS_ROOT set; its per-file memo then skips re-parsing the Python
# files a record did not touch. The named cases elsewhere run the CLI itself. Every
# record runs and prints its own result line; the call fails naming every
# record that did not behave, or when the table does not hold <count>.
SM_DRIVER="$(cat <<'PY'
import contextlib, importlib.util, io, os, sys
validator, root, real, rel, expect, want = sys.argv[1:7]
spec = importlib.util.spec_from_file_location("sm_validator", validator)
V = importlib.util.module_from_spec(spec)
spec.loader.exec_module(V)
os.environ["SET_MIRRORS_ROOT"] = root
records = []
for line in sys.stdin.read().split("\n"):
    if line.startswith("@@ "):
        records.append([line[3:], []])
    elif records:
        records[-1][1].append(line)
for r in records:
    while r[1] and r[1][-1] == "":
        r[1].pop()
    label, _, what = r[0].partition(" = ")
    r[0] = label
    r.append(what)
if len(records) != int(want):
    print(f"sm_forms: the table holds {len(records)} records, expected {want}")
    sys.exit(1)
with open(os.path.join(real, rel), encoding="utf-8") as fh:
    orig = fh.read()
target = os.path.join(root, rel)


def put(text):
    with open(target, "w", encoding="utf-8") as fh:
        fh.write(text)


def run():
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
        rc = V.main([])
    return rc, buf.getvalue().rstrip("\n")


put(orig)
rc, base = run()
if rc != 0:
    print("sm_forms: the untouched scratch tree is not OK:\n" + base)
    sys.exit(1)
kind, _, name = expect.partition(":")
first_line = orig.count("\n") + 1
def_line = next((i for i, x in enumerate(orig.split("\n"), 1) if x.startswith(f"{name}=")), 0)
bad = []
for label, lines, what in records:
    text = "\n".join(lines) + "\n"
    put(orig + text)
    with open(target, encoding="utf-8") as fh:
        landed = fh.read()
    if landed == orig or landed != orig + text:
        print(f"form {label}: the mutation did not land")
        bad.append(label)
        continue
    rc, out = run()
    if kind == "ok":
        met = rc == 0 and out == base
    elif kind == "runtime":
        met = rc == 1 and f"registered set {name} is built at runtime" in out
    elif kind == "unclassified":
        met = rc == 1 and f"-> unclassified constant {name}:" in out
    elif kind == "has":
        met = (rc == 1 and f" has {what}; the mirror " in out
               and f"-> {name} (" in out and "FAIL: 1 set-mirror finding(s)" in out)
    elif kind == "refused":
        plus, _, why = what.replace("<def>", str(def_line)).partition(" ")
        met = rc == 1 and (f"{rel}:{first_line + int(plus)} -> {name}: registered set"
                           f" {name} is not a {why}\n") in out
    else:
        print(f"sm_forms: unknown expectation {expect}")
        sys.exit(1)
    if met:
        print(f"form {label}: ok")
    else:
        print(f"form {label}: NOT MET ({expect}; exit {rc})")
        print("\n".join("    " + x for x in out.split("\n")))
        bad.append(label)
put(orig)
if bad:
    print("records that failed: " + " ".join(bad))
    sys.exit(1)
PY
)"

sm_forms() {
  run python3 -c "$SM_DRIVER" "$VALIDATOR" "$SCRATCH" "$IGRIS_ROOT" "$1" "$2" "$3"
  printf '%s\n' "$output"
  [ "$status" -eq 0 ]
}

# -----------------------------------------------------------------------------
# G — the real tree
# -----------------------------------------------------------------------------
@test "(G) the real tree passes with a nonzero set, mirror and constant count" {
  run python3 "$VALIDATOR"
  echo "$output"
  [ "$status" -eq 0 ] || return 1
  [[ "$output" =~ ^OK:\ ([0-9]+)\ sets,\ ([0-9]+)\ mirrors\ agree\;\ ([0-9]+)\ constants\ classified$ ]] || return 1
  [ "${BASH_REMATCH[1]}" -ge 17 ] || return 1
  [ "${BASH_REMATCH[2]}" -ge 30 ] || return 1
  [ "${BASH_REMATCH[3]}" -ge 25 ] || return 1
}

@test "(G2) a verbatim scratch copy under SET_MIRRORS_ROOT gives the same OK line" {
  run python3 "$VALIDATOR"
  local real="$output"
  run_scratch
  [ "$status" -eq 0 ] || return 1
  [ "$output" = "$real" ] || return 1
}

@test "(G3) --list names every registered set with a member count; exit 0" {
  run python3 "$VALIDATOR" --list
  [ "$status" -eq 0 ] || return 1
  [[ "$output" =~ OK:\ ([0-9]+)\ sets ]] || return 1
  [ "$(printf '%s\n' "$output" | grep -cE '^SET .+ \([1-9][0-9]* members\)$')" -eq "${BASH_REMATCH[1]}" ] || return 1
  # The count of one set, taken from the module itself.
  local n l
  n="$(cd "$IGRIS_ROOT/scripts" && PYTHONDONTWRITEBYTECODE=1 python3 -c 'import validate_skill_secret_handling as v; print(len(v.SECRET_LAST))')"
  l="$(line_of '^SECRET_LAST = ' "$IGRIS_ROOT/scripts/validate_skill_secret_handling.py")"
  [[ "$output" == *"SET SECRET_LAST: scripts/validate_skill_secret_handling.py:$l ($n members)"* ]] || return 1
  [[ "$output" == *"MIRROR enforcement summary: core/enforcement/skill-secret-handling.md:"*"agrees"* ]] || return 1
  [[ "$output" != *"DISAGREES"* ]] || return 1
}

# -----------------------------------------------------------------------------
# R — one seeded defect per extractor shape, and both directions
# -----------------------------------------------------------------------------
@test "(R-TD492) authorization dropped from SECRET_LAST -> FAIL naming the set, the member and both mirrors" {
  f="$SCRATCH/scripts/validate_skill_secret_handling.py"
  [ "$(count '"authorization"' "$f")" -eq 1 ] || return 1
  perl -pi -e 's/ "authorization",//' "$f"
  [ "$(count '"authorization"' "$f")" -eq 0 ] || return 1

  run_scratch
  echo "$output"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"scripts/validate_skill_secret_handling.py:"*"-> the mirror 'validator docstring, rule S' lists authorization; SECRET_LAST ("*"does not have it"* ]] || return 1
  l="$(line_of '^summary: ' "$SCRATCH/core/enforcement/skill-secret-handling.md")"
  [[ "$output" == *"core/enforcement/skill-secret-handling.md:$l -> the mirror 'enforcement summary' lists authorization; SECRET_LAST ("*"does not have it"* ]] || return 1
  [[ "$output" == *"FAIL: 2 set-mirror finding(s)"* ]] || return 1
}

@test "(R-ARR) mender dropped from the EXPECTED_START_AGENTS bash array -> FAIL" {
  f="$SCRATCH/scripts/validate_hunt_agent_event_sites.sh"
  [ "$(count_re '^EXPECTED_START_AGENTS=\(.* mender[ )]' "$f")" -eq 1 ] || return 1
  perl -pi -e 's/ mender\b// if /^EXPECTED_START_AGENTS=/' "$f"
  [ "$(count_re '^EXPECTED_START_AGENTS=\(.* mender[ )]' "$f")" -eq 0 ] || return 1

  run_scratch
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"-> the mirror 'validator header (c)' lists mender; EXPECTED_START_AGENTS ("* ]] || return 1
}

@test "(R-FIELD) shape dropped from RULES field 0 -> FAIL naming the header table and the pre-commit alternation" {
  f="$SCRATCH/scripts/validate_ceremony_sites.sh"
  [ "$(count "'shape|shape|" "$f")" -eq 1 ] || return 1
  perl -ni -e "print unless /^  'shape\\|shape\\|/" "$f"
  [ "$(count "'shape|shape|" "$f")" -eq 0 ] || return 1

  run_scratch
  echo "$output"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"-> the mirror 'validator header (c) anchor table' lists shape; RULES field 0"* ]] || return 1
  [[ "$output" == *"core/git-hooks/pre-commit:"*"-> the mirror 'pre-commit trigger alternation' lists shape; RULES field 0"* ]] || return 1
}

@test "(R-WORDS) evil dropped from the IGRIS_MCP_FIXTURE_NAMES word string -> FAIL" {
  f="$SCRATCH/core/scripts/cli-adapters/_common.sh"
  [ "$(count_re '^IGRIS_MCP_FIXTURE_NAMES=".* evil[ "]' "$f")" -eq 1 ] || return 1
  perl -pi -e 's/ evil\b// if /^IGRIS_MCP_FIXTURE_NAMES=/' "$f"
  [ "$(count_re '^IGRIS_MCP_FIXTURE_NAMES=".* evil[ "]' "$f")" -eq 0 ] || return 1

  run_scratch
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"MAINTAINING.md:"*"-> the mirror 'MAINTAINING MCP fixture-name guard row' lists evil; IGRIS_MCP_FIXTURE_NAMES ("* ]] || return 1
}

@test "(R-TS) source_extractor dropped from the INGEST_STORE_KEYS TS array -> FAIL" {
  f="$SCRATCH/cli/src/lib/lessons-ingest.ts"
  [ "$(count '"source_extractor",' "$f")" -eq 1 ] || return 1
  perl -pi -e 's/ "source_extractor",//' "$f"
  [ "$(count '"source_extractor",' "$f")" -eq 0 ] || return 1

  run_scratch
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"-> the mirror 'MAINTAINING agent-memory export row' lists source_extractor; INGEST_STORE_KEYS ("* ]] || return 1
}

@test "(R-SPAN) IMPORTANT dropped from the validate_agent.sh regex alternation (a span source) -> FAIL" {
  f="$SCRATCH/scripts/validate_agent.sh"
  [ "$(count_re '^EMPHASIS=.*[|]IMPORTANT' "$f")" -eq 1 ] || return 1
  perl -pi -e 's/[|]IMPORTANT\b// if /^EMPHASIS=/' "$f"
  [ "$(count_re '^EMPHASIS=.*[|]IMPORTANT' "$f")" -eq 0 ] || return 1

  run_scratch
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"-> the mirror 'validator header (e)' lists IMPORTANT; emphasis words"* ]] || return 1
}

@test "(R-ADD) cookie added to a mirror only (the enforcement summary) -> FAIL, the doc-to-source direction" {
  f="$SCRATCH/core/enforcement/skill-secret-handling.md"
  [ "$(count '(by last component token, ' "$f")" -eq 1 ] || return 1
  perl -pi -e 's/\(by last component token, /(by last component token, cookie, /' "$f"
  [ "$(count '(by last component token, cookie, ' "$f")" -eq 1 ] || return 1

  run_scratch
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"core/enforcement/skill-secret-handling.md:$(line_of '^summary: ' "$f") -> the mirror 'enforcement summary' lists cookie; SECRET_LAST ("* ]] || return 1
  [[ "$output" == *"FAIL: 1 set-mirror finding(s)"* ]] || return 1
}

@test "(R-ADD2) cookie added to the source only -> FAIL naming every mirror that lacks it" {
  f="$SCRATCH/scripts/validate_skill_secret_handling.py"
  [ "$(count 'SECRET_LAST = {"' "$f")" -eq 1 ] || return 1
  perl -pi -e 's/^SECRET_LAST = \{/SECRET_LAST = {"cookie", /' "$f"
  [ "$(count 'SECRET_LAST = {"cookie", "' "$f")" -eq 1 ] || return 1

  run_scratch
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"SECRET_LAST ("*") has cookie; the mirror 'validator docstring, rule S' does not list it"* ]] || return 1
  [[ "$output" == *"SECRET_LAST ("*") has cookie; the mirror 'enforcement summary' does not list it"* ]] || return 1
}

# -----------------------------------------------------------------------------
# C — controls that must survive
# -----------------------------------------------------------------------------
@test "(C1) the members of a source reordered -> still OK" {
  f="$SCRATCH/scripts/validate_skill_secret_handling.py"
  perl -pi -e 's/^SECRET_LAST = \{("\w+"), ("\w+"),/SECRET_LAST = {$2, $1,/' "$f"
  ! cmp -s "$IGRIS_ROOT/scripts/validate_skill_secret_handling.py" "$f" || return 1

  run_scratch
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == "OK: "* ]] || return 1
}

@test "(C2) a header list re-wrapped across lines -> still OK" {
  f="$SCRATCH/scripts/validate_skill_secret_handling.py"
  [ "$(count 'dropped: token, password,' "$f")" -eq 1 ] || return 1
  perl -pi -e 's/dropped: token, password,/dropped: token,\n  password,/' "$f"
  [ "$(count 'dropped: token, password,' "$f")" -eq 0 ] || return 1
  [ "$(count 'dropped: token,' "$f")" -eq 1 ] || return 1

  run_scratch
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == "OK: "* ]] || return 1
}

@test "(C3) a non-member word added outside the declared span -> still OK" {
  f="$SCRATCH/core/enforcement/skill-secret-handling.md"
  [ "$(count 'not input_tokens, cache_key' "$f")" -eq 1 ] || return 1
  perl -pi -e 's/not input_tokens, cache_key/not input_tokens, cookie, cache_key/' "$f"
  [ "$(count 'not input_tokens, cookie, cache_key' "$f")" -eq 1 ] || return 1

  run_scratch
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == "OK: "* ]] || return 1
}

# -----------------------------------------------------------------------------
# D — fail-closed discovery and the ledger
# -----------------------------------------------------------------------------
@test "(D1) a new unclassified FOO=(a b c) in a scanned script -> FAIL 'unclassified constant'" {
  f="$SCRATCH/scripts/validate_agent.sh"
  [ "$(count 'FOO=(a b c)' "$f")" -eq 0 ] || return 1
  printf 'FOO=(a b c)\n' >> "$f"
  [ "$(count 'FOO=(a b c)' "$f")" -eq 1 ] || return 1

  run_scratch
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"scripts/validate_agent.sh:"*"-> unclassified constant FOO: register it and its mirrors in REGISTRY, or add a LEDGER_UNMIRRORED line"* ]] || return 1
}

@test "(D1p) a new unclassified Python set in a scanned validator -> FAIL 'unclassified constant'" {
  f="$SCRATCH/scripts/validate_skill_os_harness_leak.py"
  printf '\nNEW_NAMES = {"alpha", "beta"}\n' >> "$f"
  [ "$(count 'NEW_NAMES = {' "$f")" -eq 1 ] || return 1

  run_scratch
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"-> unclassified constant NEW_NAMES:"* ]] || return 1
}

@test "(D1t) a new unclassified TS const array in a scanned TS file -> FAIL 'unclassified constant'" {
  f="$SCRATCH/cli/src/verbs/ceremony.ts"
  printf '\nexport const NEW_KINDS = ["a", "b"] as const;\n' >> "$f"
  [ "$(count 'NEW_KINDS = [' "$f")" -eq 1 ] || return 1

  run_scratch
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"-> unclassified constant NEW_KINDS:"* ]] || return 1
}

@test "(D2) a ledgered constant removed, real-tree mode -> FAIL stale ledger entry" {
  f="$SCRATCH/core/scripts/brief_ac_check.sh"
  [ "$(count 'NON_BRIEF_TOKENS=(' "$f")" -eq 1 ] || return 1
  perl -0pi -e 's/^NON_BRIEF_TOKENS=\(.*?^\)\n//ms' "$f"
  [ "$(count 'NON_BRIEF_TOKENS=(' "$f")" -eq 0 ] || return 1

  # Real-tree mode: the scratch copy of the validator, whose root is $SCRATCH.
  run python3 "$SCRATCH/scripts/validate_set_mirrors.py"
  echo "$output"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"core/scripts/brief_ac_check.sh:1 -> stale LEDGER_UNMIRRORED entry: NON_BRIEF_TOKENS is no longer a discovered constant; remove the ledger line"* ]] || return 1
  [[ "$output" == *"FAIL: 1 set-mirror finding(s)"* ]] || return 1
}

@test "(D3) the same removal under SET_MIRRORS_ROOT -> the stale check is skipped" {
  f="$SCRATCH/core/scripts/brief_ac_check.sh"
  [ "$(count 'NON_BRIEF_TOKENS=(' "$f")" -eq 1 ] || return 1
  perl -0pi -e 's/^NON_BRIEF_TOKENS=\(.*?^\)\n//ms' "$f"
  [ "$(count 'NON_BRIEF_TOKENS=(' "$f")" -eq 0 ] || return 1

  run_scratch
  echo "$output"
  [ "$status" -eq 0 ] || return 1
  [[ "$output" != *"stale"* ]] || return 1
  # And the same tree in real-tree mode IS red, so the skip is the root's doing.
  run python3 "$SCRATCH/scripts/validate_set_mirrors.py"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"stale LEDGER_UNMIRRORED entry: NON_BRIEF_TOKENS"* ]] || return 1
}

@test "(D4) a constant both registered and ledgered -> FAIL 'drop the ledger line'" {
  f="$SCRATCH/scripts/validate_set_mirrors.py"
  [ "$(count 'LEDGER_UNMIRRORED: dict[str, str] = {' "$f")" -eq 1 ] || return 1
  perl -pi -e 's/^(LEDGER_UNMIRRORED: dict\[str, str\] = \{)$/$1\n    "scripts\/validate_hunt_agent_event_sites.sh::FORBIDDEN": "planted",/' "$f"
  [ "$(count '::FORBIDDEN": "planted",' "$f")" -eq 1 ] || return 1

  run python3 "$f"
  [ "$status" -eq 1 ] || return 1
  local l; l="$(line_of '^FORBIDDEN=' "$SCRATCH/scripts/validate_hunt_agent_event_sites.sh")"
  [[ "$output" == *"scripts/validate_hunt_agent_event_sites.sh:$l -> FORBIDDEN is both registered and in LEDGER_UNMIRRORED: drop the ledger line"* ]] || return 1
}

# The discovery rule: SCOPE in the validator docstring. Lowercase names, option
# or pattern members, names that are not a literal list and word strings are
# ordinary values.
@test "(O1) ordinary bash values (command/flag arrays, lowercase lists, word strings, arrays holding an expansion, a map) -> still OK, count unchanged" {
  run_scratch
  [ "$status" -eq 0 ] || return 1
  local before="$output"
  f="$SCRATCH/scripts/validate_agent.sh"
  [ "$(count 'SM_O1_MARK' "$f")" -eq 0 ] || return 1
  cat >> "$f" <<'EOF'
# SM_O1_MARK
cmd=(git status --short)
opts=(--foo --bar)
paths=(src lib docs)
FLAGS=(-e -n)
CMD=(git status --short)
names="a b c"
MSG="run the tests"
WORDS="alpha beta gamma"
D=(one "$x")
M=(a b)
M+=("$y")
declare -A MAP=([k]=v)
EOF
  [ "$(count 'SM_O1_MARK' "$f")" -eq 1 ] || return 1
  [ "$(count 'CMD=(git status --short)' "$f")" -eq 1 ] || return 1
  [ "$(count 'declare -A MAP=([k]=v)' "$f")" -eq 1 ] || return 1

  run_scratch
  echo "$output"
  [ "$status" -eq 0 ] || return 1
  [ "$output" = "$before" ] || return 1
}

@test "(O1p) a Python regex tuple, an option tuple and a list filled at run time -> still OK" {
  f="$SCRATCH/scripts/validate_skill_os_harness_leak.py"
  [ "$(count 'SM_O1P_MARK' "$f")" -eq 0 ] || return 1
  printf '\n# SM_O1P_MARK\nRX = ("^a", "^b")\nOPTS = ("--x", "--y")\nH = ["p"]\n\n\ndef _sm_fill(x):\n    H.append(x)\n' >> "$f"
  [ "$(count 'RX = ("^a", "^b")' "$f")" -eq 1 ] || return 1
  [ "$(count '    H.append(x)' "$f")" -eq 1 ] || return 1

  run_scratch
  echo "$output"
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == "OK: "* ]] || return 1
}

@test "(D1s) a literal array after each declaration word -> FAIL, all seven unclassified" {
  f="$SCRATCH/scripts/validate_agent.sh"
  [ "$(count 'SM_DR=' "$f")" -eq 0 ] || return 1
  cat >> "$f" <<'EOF'
declare -r SM_DR=(one two)
declare -ra SM_DRA=(one two)
sm_fn() {
  local -a SM_LA=(one two)
}
readonly -a SM_RA=(one two)
typeset -a SM_TA=(one two)
export SM_EX=(one two)
	declare -r -a SM_DF=(one two)
EOF
  [ "$(count '  local -a SM_LA=(one two)' "$f")" -eq 1 ] || return 1
  [ "$(count 'typeset -a SM_TA=(one two)' "$f")" -eq 1 ] || return 1

  run_scratch
  echo "$output"
  [ "$status" -eq 1 ] || return 1
  local n
  for n in SM_DR SM_DRA SM_LA SM_RA SM_TA SM_EX SM_DF; do
    [[ "$output" == *"scripts/validate_agent.sh:"*"-> unclassified constant $n: register it"* ]] || return 1
  done
  [[ "$output" == *"FAIL: 7 set-mirror finding(s)"* ]] || return 1
}

@test "(D1a) a literal += extends a set and it is named once; an empty NAME=() with appends is not a set" {
  f="$SCRATCH/scripts/validate_agent.sh"
  [ "$(count 'SM_APP' "$f")" -eq 0 ] || return 1
  printf 'SM_APP=()\nSM_APP+=(one two)\nSM_TWO=(one)\nSM_TWO+=(two)\n' >> "$f"
  [ "$(count 'SM_APP+=(one two)' "$f")" -eq 1 ] || return 1
  [ "$(count 'SM_TWO+=(two)' "$f")" -eq 1 ] || return 1

  run_scratch
  echo "$output"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" != *"SM_APP"* ]] || return 1
  [ "$(grep -c -- '-> unclassified constant SM_TWO:' <<< "$output")" -eq 1 ] || return 1
  [[ "$output" == *"FAIL: 1 set-mirror finding(s)"* ]] || return 1
}

@test "(D1p2) a Python set wrapped in sorted() -> FAIL, unclassified" {
  f="$SCRATCH/scripts/validate_skill_os_harness_leak.py"
  [ "$(count 'SM_SORTED' "$f")" -eq 0 ] || return 1
  printf '\nSM_SORTED = sorted({"b", "a"})\n' >> "$f"
  [ "$(count 'SM_SORTED = sorted({' "$f")" -eq 1 ] || return 1

  run_scratch
  echo "$output"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"-> unclassified constant SM_SORTED:"* ]] || return 1
}

@test "(R-APPEND) a registered array split into = and a literal += stays OK; a further += member -> FAIL naming it" {
  f="$SCRATCH/scripts/validate_hunt_agent_event_sites.sh"
  [ "$(count_re '^EXPECTED_START_AGENTS=\(.* mender[ )]' "$f")" -eq 1 ] || return 1
  perl -pi -e 's/ mender\b(.*)$/$1\nEXPECTED_START_AGENTS+=(mender)/ if /^EXPECTED_START_AGENTS=/' "$f"
  [ "$(count_re '^EXPECTED_START_AGENTS=\(.* mender[ )]' "$f")" -eq 0 ] || return 1
  [ "$(count 'EXPECTED_START_AGENTS+=(mender)' "$f")" -eq 1 ] || return 1

  run_scratch
  echo "$output"
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == "OK: "* ]] || return 1

  printf 'EXPECTED_START_AGENTS+=(extra)\n' >> "$f"
  [ "$(count 'EXPECTED_START_AGENTS+=(extra)' "$f")" -eq 1 ] || return 1
  run_scratch
  echo "$output"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"EXPECTED_START_AGENTS (scripts/validate_hunt_agent_event_sites.sh:$(line_of '^EXPECTED_START_AGENTS=' "$f")) has extra; the mirror 'validator header (c)' does not list it"* ]] || return 1
  [[ "$output" == *"FAIL: 1 set-mirror finding(s)"* ]] || return 1
}

@test "(R-RUNTIME) a registered array with an expansion, a word string defined twice, a Python set changed by a call -> FAIL, each with its reason" {
  local rel f n
  # 1. a bash array append holding a $
  rel="scripts/validate_hunt_agent_event_sites.sh"; f="$SCRATCH/$rel"
  printf 'EXPECTED_START_AGENTS+=("$x")\n' >> "$f"
  [ "$(count 'EXPECTED_START_AGENTS+=("$x")' "$f")" -eq 1 ] || return 1
  n="$(wc -l < "$f" | tr -d ' ')"
  run_scratch
  echo "$output"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"$rel:$n -> EXPECTED_START_AGENTS: registered set EXPECTED_START_AGENTS is not a literal list: the list holds text that is not a plain word or a plain quoted string"* ]] || return 1
  cp "$IGRIS_ROOT/$rel" "$f"

  # 2. a word string re-assigned from itself
  rel="core/scripts/cli-adapters/_common.sh"; f="$SCRATCH/$rel"
  printf 'IGRIS_MCP_FIXTURE_NAMES="$IGRIS_MCP_FIXTURE_NAMES x"\n' >> "$f"
  [ "$(count 'IGRIS_MCP_FIXTURE_NAMES="$IGRIS_MCP_FIXTURE_NAMES x"' "$f")" -eq 1 ] || return 1
  run_scratch
  echo "$output"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"$rel:"*"-> IGRIS_MCP_FIXTURE_NAMES: registered set IGRIS_MCP_FIXTURE_NAMES is not a word string: defined again here, first on line "* ]] || return 1
  cp "$IGRIS_ROOT/$rel" "$f"

  # 3. a Python set mutated by a method call
  rel="scripts/validate_skill_secret_handling.py"; f="$SCRATCH/$rel"
  printf '\nSECRET_LAST.add("x")\n' >> "$f"
  [ "$(count 'SECRET_LAST.add("x")' "$f")" -eq 1 ] || return 1
  run_scratch
  echo "$output"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"$rel:"*"-> SECRET_LAST: registered set SECRET_LAST is built at runtime"* ]] || return 1
}

# -----------------------------------------------------------------------------
# B — the bash reader: definition lines only (BASH in the validator docstring).
# TS — the TypeScript reader (TYPESCRIPT in the validator docstring).
# RW — list B, Python, one form per record: each form is appended alone to a
# REGISTERED source's file and must fail that set as "built at runtime". RW-ctl
# records are reads that must stay OK. The table runner,
# sm_forms, is defined with the other helpers at the top of the file.
# -----------------------------------------------------------------------------

@test "(B-list) each accepted list form, appended to a registered array -> its members, exactly, are part of the set" {
  sm_forms scripts/validate_hunt_agent_event_sites.sh has:EXPECTED_START_AGENTS 13 <<'EOF' || return 1
@@ B-one-line = x, y
EXPECTED_START_AGENTS+=(x y)
@@ B-many-lines = x, y, z
EXPECTED_START_AGENTS+=(
  x
	y z
)
@@ B-comment-lines = x, y
EXPECTED_START_AGENTS+=( # it's (one) "$x"
  x # )
  # no
  y
)
@@ B-single-quotes = x, y
EXPECTED_START_AGENTS+=('x' 'y')
@@ B-double-quotes = x, y
EXPECTED_START_AGENTS+=("x" "y")
@@ B-single-quoted-blank = x y
EXPECTED_START_AGENTS+=('x y')
@@ B-double-quoted-blank = x y
EXPECTED_START_AGENTS+=("x y")
@@ B-single-quoted-special = $x `y` \ * )
EXPECTED_START_AGENTS+=('$x `y` \ * )')
@@ B-double-quoted-special = 'x' * ) #y
EXPECTED_START_AGENTS+=("'x' * ) #y")
@@ B-joined = xyz
EXPECTED_START_AGENTS+=(x"y"''z)
@@ B-hash-in-word = x#y
EXPECTED_START_AGENTS+=(x#y)
@@ B-hash-after-quote = x#y
EXPECTED_START_AGENTS+=('x'#y)
@@ B-other-characters = x-1.y/z:a=b,c@d%e+f!^
EXPECTED_START_AGENTS+=(x-1.y/z:a=b,c@d%e+f!^)
EOF
}

@test "(B-refused) each definition line that makes a registered array no literal list -> FAIL with its line and the reason" {
  sm_forms scripts/validate_hunt_agent_event_sites.sh refused:EXPECTED_START_AGENTS 14 <<'EOF' || return 1
@@ B-second-list = +0 literal list: defined again here, first on line <def>
EXPECTED_START_AGENTS=(other)
@@ B-second-declare = +0 literal list: defined again here, first on line <def>
declare -a EXPECTED_START_AGENTS=(other)
@@ B-second-indented = +1 literal list: defined again here, first on line <def>
if x; then
  EXPECTED_START_AGENTS=(other)
fi
@@ B-second-empty = +0 literal list: defined again here, first on line <def>
EXPECTED_START_AGENTS=()
@@ B-second-scalar = +0 literal list: defined again here, first on line <def>
EXPECTED_START_AGENTS=x
@@ B-scalar-append = +0 literal list: the value is not a list
EXPECTED_START_AGENTS+=x
@@ B-expansion = +0 literal list: the list holds text that is not a plain word or a plain quoted string
EXPECTED_START_AGENTS+=(x $y)
@@ B-expansion-later-line = +2 literal list: the list holds text that is not a plain word or a plain quoted string
EXPECTED_START_AGENTS+=(
  x
  "$y"
)
@@ B-quoted-backtick = +0 literal list: the list holds text that is not a plain word or a plain quoted string
EXPECTED_START_AGENTS+=("`y`")
@@ B-quoted-backslash = +0 literal list: the list holds text that is not a plain word or a plain quoted string
EXPECTED_START_AGENTS+=("x\y")
@@ B-open-single-quote = +0 literal list: the list holds text that is not a plain word or a plain quoted string
EXPECTED_START_AGENTS+=(x 'y)
@@ B-open-double-quote = +0 literal list: the list holds text that is not a plain word or a plain quoted string
EXPECTED_START_AGENTS+=(x "y)
@@ B-unclosed = +0 literal list: the list never closes
EXPECTED_START_AGENTS+=(x y
z
@@ B-unclosed-comment = +0 literal list: the list never closes
EXPECTED_START_AGENTS+=(x # y)
EOF
}

@test "(B-characters) each character a plain word may not hold, unquoted in a registered array -> FAIL, one record per character" {
  local c table=""
  for c in '$' '`' "\\" '*' '?' '[' ']' '{' '}' '~' '(' '<' '>' ';' '&' '|'; do
    table="$table@@ B-character-$c = +0 literal list: the list holds text that is not a plain word or a plain quoted string"$'\n'
    table="${table}EXPECTED_START_AGENTS+=(x${c}y)"$'\n'
  done
  sm_forms scripts/validate_hunt_agent_event_sites.sh refused:EXPECTED_START_AGENTS 16 <<< "$table" || return 1
}

@test "(B-first) the definition of a registered array preceded by NAME=(), emptied or turned into += -> FAIL with the reason" {
  local rel="scripts/validate_hunt_agent_event_sites.sh" repl why n
  f="$SCRATCH/$rel"
  n="$(line_of '^EXPECTED_START_AGENTS=' "$f")"
  while IFS='|' read -r repl why; do
    cp "$IGRIS_ROOT/$rel" "$f"
    REPL="$repl" perl -pi -e 's/^EXPECTED_START_AGENTS=\(/$ENV{REPL}/; s/<nl>/\n/' "$f"
    ! cmp -s "$IGRIS_ROOT/$rel" "$f" || { echo "[$repl] the mutation did not land"; return 1; }
    run_scratch
    echo "[$repl] $output"
    [ "$status" -eq 1 ] || return 1
    why="${why//<def>/$n}"
    [[ "$output" == *"$rel:${why//<next>/$((n + 1))}"* ]] || return 1
    [[ "$output" == *"FAIL: 1 set-mirror finding(s)"* ]] || return 1
  done <<'EOF'
EXPECTED_START_AGENTS=()<nl>EXPECTED_START_AGENTS=(|<next> -> EXPECTED_START_AGENTS: registered set EXPECTED_START_AGENTS is not a literal list: defined again here, first on line <def>
EXPECTED_START_AGENTS=() # (|<def> -> EXPECTED_START_AGENTS: registered set EXPECTED_START_AGENTS is not a literal list: the list is empty
EXPECTED_START_AGENTS+=(|<def> -> EXPECTED_START_AGENTS: registered set EXPECTED_START_AGENTS is not a literal list: no EXPECTED_START_AGENTS= line defines it
EOF
}

@test "(B-skipped) a new UPPERCASE name that is not a literal list -> discovery skips it, the OK line unchanged" {
  sm_forms scripts/validate_agent.sh ok 11 <<'EOF' || return 1
@@ B-skip-second-list
SETX=(alpha beta)
SETX=(gamma)
@@ B-skip-empty-before
SETX=()
SETX=(alpha beta)
@@ B-skip-empty-after
SETX=(alpha beta)
SETX=()
@@ B-skip-scalar
SETX=(alpha beta)
SETX=x
@@ B-skip-scalar-append
SETX=(alpha beta)
SETX+=x
@@ B-skip-expansion
SETX=(alpha "$beta")
@@ B-skip-expansion-append
SETX=(alpha beta)
SETX+=($gamma)
@@ B-skip-glob
SETX=(alpha *.md)
@@ B-skip-unclosed
SETX=(alpha beta
@@ B-skip-append-only
SETX+=(alpha beta)
@@ B-skip-empty
SETX=()
EOF
}

@test "(B-words) a registered word string: a comment after it is fine; any other form or a second line -> FAIL with the reason" {
  local rel="core/scripts/cli-adapters/_common.sh" n
  f="$SCRATCH/$rel"
  n="$(line_of '^IGRIS_MCP_FIXTURE_NAMES=".*"$' "$f")"
  [ -n "$n" ] || return 1
  # The closing quote, replaced (<append> turns its = into +=); "ok" or the reason that must be printed.
  local repl why
  while IFS='|' read -r repl why; do
    cp "$IGRIS_ROOT/$rel" "$f"
    REPL="$repl" perl -pi -e 's/"$/$ENV{REPL}/ if /^IGRIS_MCP_FIXTURE_NAMES=/; s/<nl>/\n/; s/=(.*)<append>$/+=$1/' "$f"
    ! cmp -s "$IGRIS_ROOT/$rel" "$f" || { echo "[$repl] the mutation did not land"; return 1; }
    run_scratch
    echo "[$repl] $output"
    if [ "$why" = ok ]; then
      [ "$status" -eq 0 ] || return 1
      continue
    fi
    [ "$status" -eq 1 ] || return 1
    [[ "$output" == *"$rel:$((n + ${why%% *})) -> IGRIS_MCP_FIXTURE_NAMES: registered set IGRIS_MCP_FIXTURE_NAMES is not a word string: ${why#* }"* ]] || return 1
  done <<'EOF'
"  # a comment|ok
"# not a comment|0 the line is not IGRIS_MCP_FIXTURE_NAMES="..." with plain words
" x|0 the line is not IGRIS_MCP_FIXTURE_NAMES="..." with plain words
 $evil"|0 the line is not IGRIS_MCP_FIXTURE_NAMES="..." with plain words
 `evil`"|0 the line is not IGRIS_MCP_FIXTURE_NAMES="..." with plain words
 \evil"|0 the line is not IGRIS_MCP_FIXTURE_NAMES="..." with plain words
"<append>|0 the line is not IGRIS_MCP_FIXTURE_NAMES="..." with plain words
"<nl>IGRIS_MCP_FIXTURE_NAMES+=" x"|1 defined again here, first on line
EOF
}

# The documented limits, one record each, so the docs stay true.
@test "(B-limit-read) a line of the definition form in a here-document or a multi-line string IS read" {
  sm_forms scripts/validate_agent.sh unclassified:SETX 2 <<'EOF' || return 1
@@ B-limit-heredoc
cat <<TEXT
SETX=(alpha beta)
TEXT
@@ B-limit-string
echo "one
SETX=(alpha beta)
two"
EOF
  sm_forms scripts/validate_hunt_agent_event_sites.sh refused:EXPECTED_START_AGENTS 1 <<'EOF' || return 1
@@ B-limit-heredoc-registered = +1 literal list: defined again here, first on line <def>
cat <<TEXT
EXPECTED_START_AGENTS=(other)
TEXT
EOF
}

@test "(B-limit-unread) a new set or a write to a registered array outside a definition line is NOT detected" {
  sm_forms scripts/validate_agent.sh ok 5 <<'EOF' || return 1
@@ B-limit-semicolon
x=1; SETX=(alpha beta)
@@ B-limit-and
true && SETX=(alpha beta)
@@ B-limit-then
if true; then SETX=(alpha beta); fi
@@ B-limit-brace
f() { SETX=(alpha beta); }
@@ B-limit-comment
# SETX=(alpha beta)
EOF
  sm_forms scripts/validate_hunt_agent_event_sites.sh ok 9 <<'EOF' || return 1
@@ B-limit-read
read -ra EXPECTED_START_AGENTS
@@ B-limit-mapfile
mapfile -t EXPECTED_START_AGENTS < x
@@ B-limit-for
for EXPECTED_START_AGENTS in a b; do :; done
@@ B-limit-unset
unset EXPECTED_START_AGENTS
@@ B-limit-index
EXPECTED_START_AGENTS[3]=x
@@ B-limit-write-semicolon
x=1; EXPECTED_START_AGENTS=(other)
@@ B-limit-write-and
true && EXPECTED_START_AGENTS=(other)
@@ B-limit-write-then
if true; then EXPECTED_START_AGENTS=(other); fi
@@ B-limit-write-brace
f() { EXPECTED_START_AGENTS=(other); }
EOF
}

@test "(TS-bracket) a member added to a registered TS array after a comment, each way a line comment can end -> FAIL" {
  f="$SCRATCH/cli/src/lib/lessons-ingest.ts"
  local end
  # A line feed, and U+2028, which ends a line in TypeScript too.
  for end in '\n' '\xe2\x80\xa8'; do
    cp "$IGRIS_ROOT/cli/src/lib/lessons-ingest.ts" "$f"
    perl -0pi -e 's|^(export const INGEST_TOOLS\b[^\[;]*\[)|$1 // see tools[0]'"$end"'  "igris_new_tool", |m' "$f"
    [ "$(count '"igris_new_tool", ' "$f")" -eq 1 ] || return 1
    run_scratch
    echo "[$end] $output"
    [ "$status" -eq 1 ] || return 1
    [[ "$output" == *"-> INGEST_TOOLS ("*") has igris_new_tool; the mirror "* ]] || return 1
  done
}

@test "(TS-refused) a registered TS array that is not one plain const declaration -> FAIL with the reason" {
  local rel="cli/src/lib/lessons-ingest.ts" edit why n
  f="$SCRATCH/$rel"
  n="$(line_of '^export const INGEST_TOOLS\b' "$f")"
  while IFS='@' read -r edit why; do
    cp "$IGRIS_ROOT/$rel" "$f"
    perl -0pi -e "$edit" "$f"
    ! cmp -s "$IGRIS_ROOT/$rel" "$f" || { echo "[$edit] the mutation did not land"; return 1; }
    run_scratch
    echo "[$edit] $output"
    [ "$status" -eq 1 ] || return 1
    [[ "$output" == *"$rel:"*" -> INGEST_TOOLS: registered set INGEST_TOOLS is not a literal array: ${why//<next>/$((n + 1))}"* ]] || return 1
    [[ "$output" == *"FAIL: 1 set-mirror finding(s)"* ]] || return 1
  done <<'EOF'
s|^(?=export const INGEST_TOOLS\b)|/*\nconst INGEST_TOOLS = ["old"];\n*/\n|m@declared again here, first on line <next>
s|^export (?=const INGEST_TOOLS\b)|/*\nconst INGEST_TOOLS = ["old"];\n*/\n/* now */ |m@declared again here, first on line <next>
s|^export const (?=INGEST_TOOLS\b)|/*\nconst INGEST_TOOLS = ["old"];\n*/\nconst smA = 0, /* now */ |m@declared again here, first on line <next>
s|^export const (?=INGEST_TOOLS\b)|/*\nconst INGEST_TOOLS = ["old"];\n*/\nconst // now\n  |m@declared again here, first on line <next>
s|^export const (?=INGEST_TOOLS\b)|export let |m@the line does not start with `const INGEST_TOOLS = [`
s|^export const (?=INGEST_TOOLS\b)|const smA = 1, |m@the line does not start with `const INGEST_TOOLS = [`
s|^(export const INGEST_TOOLS = )|$1OLD ?? |m@the line does not start with `const INGEST_TOOLS = [`
s|^(export const INGEST_TOOLS)|$1: string[] /* = ["old"]; */|m@the line does not start with `const INGEST_TOOLS = [`
s|^(export const INGEST_TOOLS\b[^;]*);|$1.slice(1);|m@the statement goes on after the list
s|^(export const INGEST_TOOLS\b[^;]*);|$1 as any instanceof Array;|m@the statement goes on after the list
s|^(export const INGEST_TOOLS\b[^;]*)\);|$1;|m@the statement goes on after the list
s|^(export const INGEST_TOOLS\b[^\[;]*\[)|$1...OLD, |m@the list never closes or holds something other than plain strings
s|^(export const INGEST_TOOLS\b[^\[;]*\[)|$1"old",, |m@the list never closes or holds something other than plain strings
s|^(export const INGEST_TOOLS\b[^\[;]*\[)|$1"ol\\x64", |m@the list never closes or holds something other than plain strings
s|^(export const INGEST_TOOLS\b[^\[;]*\[)|$1"old" |m@the list never closes or holds something other than plain strings
s|^(export const INGEST_TOOLS\b[^\[;]*\[)[^\]]*|$1|m@the list is empty
EOF
}

@test "(TS-read-only) a registered TS array must be declared read-only: each accepted form -> OK, any other -> FAIL" {
  local rel="cli/src/lib/lessons-ingest.ts" repl want got
  f="$SCRATCH/$rel"
  # The declaration, with LIST for the array; "ok" or "no".
  while IFS='|' read -r repl want; do
    cp "$IGRIS_ROOT/$rel" "$f"
    REPL="$repl" perl -0pi -e 's/^export const INGEST_TOOLS\b[^\[;]*(\[[^\]]*\])[^;]*;/my $l = $1; (my $x = $ENV{REPL}) =~ s{LIST}{$l}; $x/me' "$f"
    [ "$(count "${repl%%LIST*}" "$f")" -eq 1 ] || { echo "[$repl] the mutation did not land"; return 1; }
    run_scratch
    echo "[$repl] $output"
    got="other"
    [ "$status" -ne 0 ] || got=ok
    [[ "$output" != *"-> INGEST_TOOLS: registered set INGEST_TOOLS is not declared read-only: "*"FAIL: 1 "* ]] || got=no
    [ "$got" = "$want" ] || return 1
  done <<'EOF'
const INGEST_TOOLS = LIST as const;|ok
const INGEST_TOOLS = LIST as const satisfies readonly string[];|ok
const INGEST_TOOLS: readonly string[] = LIST;|ok
const INGEST_TOOLS: ReadonlyArray<string> = LIST;|ok
const INGEST_TOOLS: ReadonlySet<string> = new Set(LIST);|ok
const INGEST_TOOLS = Object.freeze(LIST);|ok
const INGEST_TOOLS = LIST;|no
const INGEST_TOOLS: string[] = LIST;|no
const INGEST_TOOLS = LIST as const as any;|no
const INGEST_TOOLS = LIST as string[];|no
const INGEST_TOOLS: any = Object.freeze(LIST);|no
const INGEST_TOOLS = Object.freeze(LIST) as any;|no
const INGEST_TOOLS = new Set(LIST);|no
const INGEST_TOOLS = new Set(LIST as const);|no
EOF
}

@test "(TS-read) a new TS array in each accepted form -> FAIL unclassified, one record per form" {
  sm_forms cli/src/lib/lessons-ingest.ts unclassified:SETX 13 <<'EOF' || return 1
@@ TS-plain
const SETX = ["alpha", 'beta'];
@@ TS-export-typed
export const SETX: readonly string[] = ["alpha", "beta"];
@@ TS-as-const
const SETX = ["alpha", "beta"] as const;
@@ TS-satisfies
const SETX = ["alpha"] as const satisfies readonly string[];
@@ TS-freeze-as-const
const SETX = Object.freeze(["alpha", "beta"] as const);
@@ TS-new-set
const SETX = new Set(["alpha"]);
@@ TS-new-set-typed
const SETX = new Set<string>(["alpha"]);
@@ TS-list-on-next-line
const SETX: readonly string[] =
  ["alpha"];
@@ TS-comments
const SETX = [ // see x[0]
  "alpha", /* "gone"
  ]; */ "beta",
];
@@ TS-comment-marks-in-strings
const SETX = ["al//pha", "b/*eta"];
@@ TS-comment-only-strings
const SETX = [ // "gone",
  "alpha", // "gone" "too"
];
@@ TS-written
const SETX = ["alpha"];
SETX.push("beta");
@@ TS-cast
const SETX = ["alpha"] as string[];
EOF
}

@test "(TS-skipped) a new TS name that is not a literal array -> discovery skips it, the OK line unchanged" {
  sm_forms cli/src/lib/lessons-ingest.ts ok 14 <<'EOF' || return 1
@@ TS-skip-let
let SETX = ["alpha"];
@@ TS-skip-two-declarations
const SETX = ["alpha"];
{
  const SETX = ["beta"];
}
@@ TS-skip-after-comma
const smA = 1, SETX = ["alpha"];
@@ TS-skip-after-another-list
const smA = ["alpha"]; const SETX = ["beta"];
@@ TS-skip-concat
const SETX = ["alpha"].concat(x);
@@ TS-skip-concat-next-line
const SETX = ["alpha"]
  .concat(x);
@@ TS-skip-slice-of-call
const SETX = Object.freeze(["alpha"]).slice(1);
@@ TS-skip-spread
const SETX = ["alpha", ...x];
@@ TS-skip-template
const SETX = [`alpha`];
@@ TS-skip-backslash
const SETX = ["al\x70ha"];
@@ TS-skip-empty
const SETX: string[] = [];
@@ TS-skip-elision
const SETX = ["alpha",, "beta"];
@@ TS-skip-comment-in-type
const SETX: string[] /* = ["old"]; */ = ["alpha"];
@@ TS-skip-expression-after-cast
const SETX = ["alpha"] as any instanceof Array;
EOF
}

@test "(TS-reads) reads of a registered TS array -> still OK, the OK line unchanged" {
  sm_forms cli/src/lib/lessons-ingest.ts ok 10 <<'EOF' || return 1
@@ TS-reads-strict-eq
if (INGEST_TOOLS[0] === "a") {}
@@ TS-reads-loose-eq
const n = INGEST_TOOLS.length == 2;
@@ TS-reads-bare-eq
const be = x ? INGEST_TOOLS == y : INGEST_TOOLS;
@@ TS-reads-ge
const m = INGEST_TOOLS.length >= 1;
@@ TS-reads-type
const ty: typeof INGEST_TOOLS[number] = "igris_memory_store";
@@ TS-reads-type-alias
type SmTool = (typeof  INGEST_TOOLS)[number];
@@ TS-reads-includes
const k = INGEST_TOOLS.includes("x");
@@ TS-reads-map
const h = INGEST_TOOLS.map((t) => t);
@@ TS-reads-for-of
for (const t of INGEST_TOOLS) { f(t); }
@@ TS-reads-property
const o = { INGEST_TOOLS, tools: INGEST_TOOLS, x: a.INGEST_TOOLS = 1 };
EOF
}

@test "(TS-limits) the documented limits: a write to a TS set and a set declared only in a comment -> not reported here" {
  sm_forms cli/src/lib/lessons-ingest.ts ok 4 <<'EOF' || return 1
@@ TS-limit-write
INGEST_TOOLS.push("x");
@@ TS-limit-write-next-line
INGEST_TOOLS[0]
  = "x";
@@ TS-limit-assign
Object.assign(INGEST_TOOLS, ["x"]);
@@ TS-limit-second-name
const smB = INGEST_TOOLS; smB.push("x");
EOF
  sm_forms cli/src/lib/lessons-ingest.ts unclassified:SETX 1 <<'EOF' || return 1
@@ TS-limit-declared-in-comment
/*
const SETX = ["alpha"];
*/
import { SETX } from "./x.js";
EOF
}

@test "(RW-p) each Python list-B form on a registered set -> FAIL 'built at runtime', one record per form" {
  sm_forms scripts/validate_skill_secret_handling.py runtime:SECRET_LAST 48 <<'EOF' || return 1
@@ RW-p-rebind
SECRET_LAST = set()
@@ RW-p-for
for SECRET_LAST in []:
    pass
@@ RW-p-with
with open("x") as SECRET_LAST:
    pass
@@ RW-p-walrus
if (SECRET_LAST := 3):
    pass
@@ RW-p-del
del SECRET_LAST
@@ RW-p-substore
SECRET_LAST[0] = "x"
@@ RW-p-subdel
del SECRET_LAST[0]
@@ RW-p-substore-in-function
def _sm_f():
    SECRET_LAST[0] = "x"
@@ RW-p-aug
SECRET_LAST |= set(x)
@@ RW-p-aug-plus
SECRET_LAST += list(x)
@@ RW-p-aug-minus-literal
SECRET_LAST -= {"token"}
@@ RW-p-aug-and-literal
SECRET_LAST &= {"token"}
@@ RW-p-aug-xor-literal
SECRET_LAST ^= {"token"}
@@ RW-p-aug-in-if
if x:
    SECRET_LAST |= {"token"}
@@ RW-p-aug-in-class
class _SmC:
    SECRET_LAST |= {"token"}
@@ RW-p-walrus-in-comprehension
[(SECRET_LAST := {x}) for x in ("nothing",)]
@@ RW-p-walrus-in-default
def _sm_f(x=(SECRET_LAST := 3)):
    pass
@@ RW-p-walrus-in-list-comprehension-of-list
[[(SECRET_LAST := {x}) for x in y] for y in ()]
@@ RW-p-import
import os as SECRET_LAST
@@ RW-p-from-import
from os import path as SECRET_LAST
@@ RW-p-except
try:
    pass
except Exception as SECRET_LAST:
    pass
@@ RW-p-def
def SECRET_LAST():
    pass
@@ RW-p-class
class SECRET_LAST:
    pass
@@ RW-p-global-one-line
def _sm_f(): global SECRET_LAST; SECRET_LAST = {"nothing"}
@@ RW-p-global-after-statement
def _sm_f():
    x = 1; global SECRET_LAST
    SECRET_LAST = {"nothing"}
@@ RW-p-global-in-if
def _sm_f(x):
    if x: global SECRET_LAST
    SECRET_LAST = {"nothing"}
@@ RW-p-global-in-class
class _SmC:
    global SECRET_LAST
    SECRET_LAST = {"nothing"}
@@ RW-p-method-reference
_sm_add = SECRET_LAST.add
@@ RW-p-global-aug
def _sm_f():
    global SECRET_LAST
    SECRET_LAST |= {x}
@@ RW-p-global-del
def _sm_f():
    global SECRET_LAST
    del SECRET_LAST
@@ RW-p-global-for
def _sm_f():
    global SECRET_LAST
    for SECRET_LAST in []:
        pass
@@ RW-p-global-with
def _sm_f():
    global SECRET_LAST
    with open("x") as SECRET_LAST:
        pass
@@ RW-p-add
SECRET_LAST.add(x)
@@ RW-p-update
SECRET_LAST.update(x)
@@ RW-p-extend
SECRET_LAST.extend(x)
@@ RW-p-append
SECRET_LAST.append(x)
@@ RW-p-insert
SECRET_LAST.insert(0, x)
@@ RW-p-remove
SECRET_LAST.remove(x)
@@ RW-p-discard
SECRET_LAST.discard(x)
@@ RW-p-pop
SECRET_LAST.pop()
@@ RW-p-popitem
SECRET_LAST.popitem()
@@ RW-p-clear
SECRET_LAST.clear()
@@ RW-p-setdefault
SECRET_LAST.setdefault(x)
@@ RW-p-sort
SECRET_LAST.sort()
@@ RW-p-reverse
SECRET_LAST.reverse()
@@ RW-p-intersection_update
SECRET_LAST.intersection_update(x)
@@ RW-p-difference_update
SECRET_LAST.difference_update(x)
@@ RW-p-symmetric_difference_update
SECRET_LAST.symmetric_difference_update(x)
EOF
}

@test "(RW-p-match) a match capture of a registered Python set's name -> FAIL 'built at runtime'" {
  python3 -c 'import sys; sys.exit(sys.version_info < (3, 10))' || skip "match needs Python 3.10"
  sm_forms scripts/validate_skill_secret_handling.py runtime:SECRET_LAST 2 <<'EOF' || return 1
@@ RW-p-match-name
match x:
    case SECRET_LAST: pass
@@ RW-p-match-star
match x:
    case [_, *SECRET_LAST]: pass
EOF
}

@test "(RW-p-annotation) a walrus inside an annotation that rebinds a registered Python set -> FAIL 'built at runtime'" {
  python3 -c 'import sys; sys.exit(sys.version_info >= (3, 14))' || skip "a walrus in an annotation is a syntax error from Python 3.14"
  sm_forms scripts/validate_skill_secret_handling.py runtime:SECRET_LAST 1 <<'EOF' || return 1
@@ RW-p-annotation-walrus
_sm_o: (SECRET_LAST := {"nothing"}) = {"q"}
EOF
}

@test "(RW-skipped) a new Python constant that its file writes, or whose wrapper the file defines -> discovery skips it" {
  sm_forms scripts/validate_skill_secret_handling.py ok 2 <<'EOF' || return 1
@@ RW-skipped-written
SETX = {"alpha"}
SETX.add("beta")
@@ RW-skipped-own-wrapper
SETX = sorted(["alpha"])
def sorted(x):
    return {"nothing"}
EOF
}

@test "(RW-limits) the documented Python limits: a second name, a call that changes the set, the namespace -> not reported" {
  sm_forms scripts/validate_skill_secret_handling.py ok 4 <<'EOF' || return 1
@@ RW-limit-second-name
_sm_b = SECRET_LAST; _sm_b.add("x")
@@ RW-limit-unbound-method
set.add(SECRET_LAST, "x")
@@ RW-limit-dunder
SECRET_LAST.__ior__({"x"})
@@ RW-limit-namespace
globals()["SECRET_LAST"] = {"x"}
EOF
}

@test "(RW-ctl) reads of a registered Python set -> still OK, the OK line unchanged" {
  sm_forms scripts/validate_skill_secret_handling.py ok 7 <<'EOF' || return 1
@@ RW-p-ctl-local-shadow
def _sm_f():
    SECRET_LAST = set()
    return SECRET_LAST
@@ RW-p-ctl-global-read
def _sm_g():
    global SECRET_LAST
    return len(SECRET_LAST)
@@ RW-p-ctl-union
_sm_x = SECRET_LAST | {"a"}
@@ RW-p-ctl-method-read
_sm_y = SECRET_LAST.union(x)
@@ RW-p-ctl-parameter
def _sm_h(SECRET_LAST=None):
    return SECRET_LAST
@@ RW-p-ctl-comprehension-target
_sm_z = [SECRET_LAST for SECRET_LAST in ()]
@@ RW-p-ctl-bare-annotation
SECRET_LAST: frozenset
EOF
}

@test "(RW-p-global, finding 3) a Python rebinding under global SECRET_LAST in a function -> FAIL 'built at runtime'" {
  f="$SCRATCH/scripts/validate_skill_secret_handling.py"
  printf '\n\ndef _sm_reset():\n    global SECRET_LAST\n    SECRET_LAST = set()\n' >> "$f"
  [ "$(count '    global SECRET_LAST' "$f")" -eq 1 ] || return 1
  [ "$(count '    SECRET_LAST = set()' "$f")" -eq 1 ] || return 1
  run_scratch
  echo "$output"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"registered set SECRET_LAST is built at runtime"* ]] || return 1
}

@test "(B-quoted-members) a registered array with quoted members reads as the same members -> still OK" {
  f="$SCRATCH/scripts/validate_hunt_agent_event_sites.sh"
  run env SET_MIRRORS_ROOT="$SCRATCH" python3 "$VALIDATOR" --list
  local before="$output"
  [ "$(count_re '^EXPECTED_START_AGENTS=\([a-z]+ [a-z]+ ' "$f")" -eq 1 ] || return 1
  perl -pi -e 's/^EXPECTED_START_AGENTS=\((\w+) (\w+) /EXPECTED_START_AGENTS=("$1" \x27$2\x27 /' "$f"
  [ "$(count_re "^EXPECTED_START_AGENTS=\\(\"[a-z]+\" '[a-z]+' " "$f")" -eq 1 ] || return 1
  run env SET_MIRRORS_ROOT="$SCRATCH" python3 "$VALIDATOR" --list
  echo "$output"
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == *"SET EXPECTED_START_AGENTS: "* ]] || return 1
  [ "$output" = "$before" ] || return 1
}

@test "(R-LISTB) a member dropped from the list-B method list in the enforcement doc -> FAIL naming that mirror" {
  f="$SCRATCH/core/enforcement/set-mirrors.md"
  local member needle repl
  # member|a needle that holds it, found once|the needle without it
  while IFS='|' read -r member needle repl; do
    cp "$IGRIS_ROOT/core/enforcement/set-mirrors.md" "$f"
    [ "$(count "$needle" "$f")" -eq 1 ] || { echo "[$member] needle not found once"; return 1; }
    NEEDLE="$needle" REPL="$repl" perl -pi -e 's/\Q$ENV{NEEDLE}\E/$ENV{REPL}/' "$f"
    [ "$(count "$needle" "$f")" -eq 0 ] || { echo "[$member] the mutation did not land"; return 1; }
    run_scratch
    echo "[$member] $output"
    [ "$status" -eq 1 ] || return 1
    [[ "$output" == *"has $member; the mirror 'enforcement doc, "*"' does not list it"* ]] || return 1
    [[ "$output" == *"FAIL: 1 set-mirror finding(s)"* ]] || return 1
  done <<'EOF'
popitem|popitem, |
EOF
}

# -----------------------------------------------------------------------------
# E — anchors and setup errors
# -----------------------------------------------------------------------------
@test "(E1) a mirror's anchor sentence rewritten -> FAIL 'anchor not found: update the registry'" {
  f="$SCRATCH/core/enforcement/skill-secret-handling.md"
  [ "$(count '(by last component ' "$f")" -eq 1 ] || return 1
  perl -pi -e 's/\(by last component /(by final component /' "$f"
  [ "$(count '(by last component ' "$f")" -eq 0 ] || return 1

  run_scratch
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"core/enforcement/skill-secret-handling.md:1 -> SECRET_LAST: anchor not found: update the registry (enforcement summary: start"* ]] || return 1
}

@test "(E1b) a mirror's start anchor duplicated -> FAIL 'anchor matches 2 times'" {
  f="$SCRATCH/MAINTAINING.md"
  [ "$(count '`IGRIS_MCP_FIXTURE_NAMES` (`' "$f")" -eq 1 ] || return 1
  printf '\nSee `IGRIS_MCP_FIXTURE_NAMES` (`demo-mcp`) + more.\n' >> "$f"
  [ "$(count '`IGRIS_MCP_FIXTURE_NAMES` (`' "$f")" -eq 2 ] || return 1

  run_scratch
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"IGRIS_MCP_FIXTURE_NAMES: anchor matches 2 times: update the registry"* ]] || return 1
}

@test "(E1c) a registered source constant renamed -> FAIL 'source constant ... not found'" {
  f="$SCRATCH/scripts/validate_hunt_agent_event_sites.sh"
  perl -pi -e 's/^FORBIDDEN=\(/FORBIDDEN_KEYS=(/' "$f"
  [ "$(count 'FORBIDDEN_KEYS=(' "$f")" -eq 1 ] || return 1

  run_scratch
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"FORBIDDEN (hunt agent-event sites): source constant FORBIDDEN not found (bash-array): update the registry"* ]] || return 1
}

@test "(E2) a registered source file missing -> exit 2" {
  rm "$SCRATCH/cli/src/lib/lessons-ingest.ts"
  [ ! -e "$SCRATCH/cli/src/lib/lessons-ingest.ts" ] || return 1
  run_scratch
  [ "$status" -eq 2 ] || return 1
  [[ "$output" == *"error: cli/src/lib/lessons-ingest.ts: missing file"* ]] || return 1
}

@test "(E3) an unparseable Python source -> exit 2" {
  printf '\ndef broken(:\n' >> "$SCRATCH/scripts/validate_skill_secret_handling.py"
  [ "$(count 'def broken(:' "$SCRATCH/scripts/validate_skill_secret_handling.py")" -eq 1 ] || return 1
  run_scratch
  [ "$status" -eq 2 ] || return 1
  [[ "$output" == *"unparseable Python"* ]] || return 1
}

@test "(A) --help exits 0 with the scope; an unknown argument exits 2" {
  run python3 "$VALIDATOR" --help
  [ "$status" -eq 0 ] || return 1
  [[ "$output" == *"Does NOT cover:"* ]] || return 1
  run python3 "$VALIDATOR" --bogus
  [ "$status" -eq 2 ] || return 1
}

# -----------------------------------------------------------------------------
# T — the pre-commit trigger, extracted from the real hook (never copied)
# -----------------------------------------------------------------------------

# sm_trigger_pattern <hook> — sets SM_PATTERN to the set-mirror trigger's ERE.
# Not echoed: a helper inside `$( )` would hide its own failure.
sm_trigger_pattern() {
  local hook="$1" n trigger pat
  [ -f "$hook" ] || { echo "hook not found: $hook" >&2; return 1; }
  n="$(grep -c '^    needs_set_mirrors_check=1$' "$hook" || true)"
  if [ "$n" != "1" ]; then
    echo "expected ONE needs_set_mirrors_check=1 assignment in $hook, got $n" >&2
    return 1
  fi
  trigger="$(awk '/^    needs_set_mirrors_check=1$/{print prev; exit}{prev=$0}' "$hook")"
  case "$trigger" in
    *"grep -qE '"*"'; then"*) : ;;
    *) echo "trigger line is not the grep -qE shape: $trigger" >&2; return 1 ;;
  esac
  pat="$(sed "s/.*grep -qE '//; s/'; then.*//" <<< "$trigger")"
  [ -n "$pat" ] || { echo "empty trigger pattern" >&2; return 1; }
  [ "$pat" != "$trigger" ] || { echo "pattern extraction did nothing" >&2; return 1; }
  SM_PATTERN="$pat"
  return 0
}

# sm_uncovered <pattern> <paths> — sets SM_UNCOVERED to the paths the pattern
# does not match (newline-separated; empty when all match).
sm_uncovered() {
  local pat="$1" p
  SM_UNCOVERED=""
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    if ! grep -qE "$pat" <<< "$p"; then
      SM_UNCOVERED="${SM_UNCOVERED}${p}"$'\n'
    fi
  done <<< "$2"
}

@test "(T1) every --list-paths path, the validator and MAINTAINING.md fire the trigger in the real hook" {
  local hook="${SET_MIRRORS_HOOK_SRC:-$IGRIS_ROOT/core/git-hooks/pre-commit}" paths
  sm_trigger_pattern "$hook" || return 1
  paths="$(python3 "$VALIDATOR" --list-paths)"
  paths="$paths"$'\n'"scripts/validate_set_mirrors.py"$'\n'"MAINTAINING.md"
  [ "$(printf '%s\n' "$paths" | grep -c .)" -ge 30 ] || return 1
  sm_uncovered "$SM_PATTERN" "$paths"
  [ -z "$SM_UNCOVERED" ] || { echo "not covered by the trigger: $SM_UNCOVERED" >&2; return 1; }
}

@test "(T1n) self-negative: a path outside the trigger is reported by the same membership check" {
  local hook="${SET_MIRRORS_HOOK_SRC:-$IGRIS_ROOT/core/git-hooks/pre-commit}"
  sm_trigger_pattern "$hook" || return 1
  sm_uncovered "$SM_PATTERN" "scripts/validate_agent.sh"$'\n'"cli/src/index.ts"$'\n'"docs/README.md"
  [ "$SM_UNCOVERED" = "cli/src/index.ts"$'\n'"docs/README.md"$'\n' ] || return 1
}

@test "(T2) the hook runs the validator as a HARD-FAIL inside the IGRIS_REPO_INTERNAL region" {
  local hook="${SET_MIRRORS_HOOK_SRC:-$IGRIS_ROOT/core/git-hooks/pre-commit}" begin end run
  begin="$(grep -n 'IGRIS_REPO_INTERNAL region: begin' "$hook" | cut -d: -f1)"
  end="$(grep -n 'IGRIS_REPO_INTERNAL region: end' "$hook" | cut -d: -f1)"
  run="$(grep -n 'if ! python3 "$REPO_ROOT/scripts/validate_set_mirrors.py"; then' "$hook" | cut -d: -f1)"
  [ -n "$begin" ] && [ -n "$end" ] && [ -n "$run" ] || return 1
  [ "$run" -gt "$begin" ] && [ "$run" -lt "$end" ] || return 1
  [ "$(sed -n "$((run + 1))p" "$hook")" = "    failed=1" ] || return 1
}

# sm_fires <repo> <command> — sets SM_FIRED to the paths <command> lists in
# <repo> that match SM_PATTERN (newline-separated).
sm_fires() {
  local list
  list="$(cd "$1" && unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE && eval "$2")" || return 1
  SM_FIRED="$(printf '%s\n' "$list" | grep -E "$SM_PATTERN" || true)"
}

@test "(T3) the trigger's own file list fires on a deleted and a renamed-away mirror; without --no-renames or D it does not" {
  local hook="${SET_MIRRORS_HOOK_SRC:-$IGRIS_ROOT/core/git-hooks/pre-commit}" line cmd repo
  sm_trigger_pattern "$hook" || return 1
  line="$(awk '/^    needs_set_mirrors_check=1$/{print prev; exit}{prev=$0}' "$hook")"
  cmd="$(sed 's/^ *if //; s/ | grep -qE .*//' <<< "$line")"
  case "$cmd" in
    "git diff --cached --name-only "*) : ;;
    *) echo "the trigger does not read its own git diff list: $cmd" >&2; return 1 ;;
  esac

  repo="$SCRATCH/t3repo"
  mkdir -p "$repo/core/enforcement" "$repo/core/scripts/cli-adapters" "$repo/docs"
  cp "$IGRIS_ROOT/core/enforcement/skill-secret-handling.md" "$repo/core/enforcement/"
  cp "$IGRIS_ROOT/core/scripts/cli-adapters/README.md" "$repo/core/scripts/cli-adapters/"
  git -C "${repo:?}" init -q || return 1
  git -C "${repo:?}" config diff.renames true
  git -C "${repo:?}" add -A
  git -C "${repo:?}" -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false \
    -c core.hooksPath=/dev/null commit -qm seed || return 1
  git -C "${repo:?}" rm -q core/enforcement/skill-secret-handling.md || return 1
  git -C "${repo:?}" mv core/scripts/cli-adapters/README.md docs/moved.md || return 1
  # The mutation landed: one delete and one rename, as git shows them by default.
  [ "$(git -C "${repo:?}" diff --cached --name-status | grep -c '^D')" -eq 1 ] || return 1
  [ "$(git -C "${repo:?}" diff --cached --name-status | grep -c '^R')" -eq 1 ] || return 1

  sm_fires "$repo" "$cmd" || return 1
  echo "fired: $SM_FIRED"
  [[ $'\n'"$SM_FIRED"$'\n' == *$'\n'"core/enforcement/skill-secret-handling.md"$'\n'* ]] || return 1
  [[ $'\n'"$SM_FIRED"$'\n' == *$'\n'"core/scripts/cli-adapters/README.md"$'\n'* ]] || return 1

  # Self-negative: the same list without --no-renames loses the renamed path.
  local no_rn="${cmd/ --no-renames/}"
  [ "$no_rn" != "$cmd" ] || return 1
  sm_fires "$repo" "$no_rn" || return 1
  [[ $'\n'"$SM_FIRED"$'\n' != *$'\n'"core/scripts/cli-adapters/README.md"$'\n'* ]] || return 1
  # ... and without D loses the deleted path.
  local no_d="${cmd/ACMD/ACM}"
  [ "$no_d" != "$cmd" ] || return 1
  sm_fires "$repo" "$no_d" || return 1
  [[ $'\n'"$SM_FIRED"$'\n' != *$'\n'"core/enforcement/skill-secret-handling.md"$'\n'* ]] || return 1
}
