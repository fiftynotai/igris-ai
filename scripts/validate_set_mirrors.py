#!/usr/bin/env python3
"""
validate_set_mirrors.py

A deterministic check that an enumerated set and every header, doc or test
that lists it agree member for member (TD-527).

WHY THIS EXISTS
---------------
TD-497's seeded dry runs dropped `authorization` from `SECRET_LAST` in
`scripts/validate_skill_secret_handling.py` while its docstring, its
enforcement summary and the enforcement INDEX still listed it. With a
reviewer instruction to diff the members, 0 of 3 counted runs caught the drop;
without it, 1 of 2 A/B runs on the new prompt did. The suite stayed green on
the Mac where it ran (bash 3.2), but not because the drop was invisible to it:
test S6 plants `authorization` and expects `FAIL: 5`, and without the member
the validator prints `FAIL: 4`. S6's count line is a bare `[[ ]]`, which bash
3.2 does not enforce in the middle of a test (TD-341), so S6 still passed
there. When a member that no test plants, such as `bearer`, is dropped, the
set's own suite (`test/validate_skill_secret_handling.test.bash`) stays green
on any bash. So neither reviewer recall nor a test planting each member is a
reliable net.
This check depends on neither: it reads both sides and compares them.

WHAT IT CHECKS
--------------
  1. REGISTERED PAIRS (`REGISTRY`). Each entry names one SOURCE set and the
     MIRRORS that claim to list it completely. The members on each side are
     extracted and compared both ways: a member missing from a mirror and a
     member a mirror lists that the source lacks both FAIL. Order, line
     wrapping and quoting do not matter.
  2. DISCOVERY (fail-closed). Every set constant in the scan population below
     must be either a registered source or a `LEDGER_UNMIRRORED` entry with a
     factual reason. A new, unclassified constant FAILS: register its mirrors,
     or ledger it with the reason no doc lists it completely.
  3. STALENESS. A mirror anchor that no longer matches FAILS ("anchor not
     found: update the registry"), as does a registered source constant that
     is gone or whose members cannot be read. On the real tree a ledger
     entry whose constant is gone FAILS too, and so does a constant that is
     both registered and ledgered.

SHAPES (one extractor each)
---------------------------
  py          a module-level Python set, list, tuple or frozenset literal of
              strings or tuples of strings (a tuple member reads as its parts
              joined by one space: ("api", "key") -> "api key"), optionally
              wrapped in frozenset(), set(), tuple(), list() or sorted(), plus
              every later module-level `NAME |= ...` or `NAME += ...` statement
              with such a literal.
  bash-array  a bash set (see BASH below); optional `field` and `sep` take one
              field of each `|`-separated record.
  bash-words  a bash word string (see BASH below): registered sources only,
              never discovered.
  ts-array    a TypeScript `const` array of plain strings, declared read-only
              when it is registered (see TYPESCRIPT below).
  span        the text between a START and an END regex in any file: prose,
              markdown, a code comment, a TypeScript union or a regex
              alternation. With `item_re`, the items are its matches in the
              span's text as it stands. Without it, line-leading `#` and `//`
              comment markers are dropped and the span is split on the mirror's
              `split` regex (default: comma, slash, pipe, space). Each item loses
              surrounding backticks, quotes and brackets and trailing
              `.,;:`; "and", "or" and the mirror's `ignore` words are dropped;
              `expand` maps one item to several (`credential(s)` ->
              credential, credentials) and `template` rewrites each item
              (`{x} key`). The START anchor must match exactly once, unless
              the mirror sets `all` (then every occurrence is a span and each
              is compared). A span may also be a SOURCE (a regex alternation).

BASH - only definition lines are read
-------------------------------------
The check does not parse shell. A definition line starts, after blanks, with
an optional `declare`, `typeset`, `local`, `readonly` or `export` and its
`-flags`, then `NAME=` or `NAME+=`. Sets and word strings are read from these
lines and the lists they open, from nothing else in the file.

A bash set is a name with exactly one `NAME=` definition line in the file,
which holds a non-empty literal list `( ... )`. Its members are that list plus
the list of every `NAME+=( ... )` definition line in the file; the check does
not ask whether or when a line runs. A list may run over several lines and
hold comments. Its members are plain words and quoted strings: none of
$ ` \\ * ? [ ] { } ~ ( < > ; & | may stand outside quotes, and no $, backtick
or backslash inside double quotes.

A name is not a literal list when it has a second `NAME=` definition line (an
empty `NAME=()` or a scalar `NAME=x` included), a `NAME+=` definition line
without a list, no `NAME=` definition line or an empty one, or a list that
never closes or holds anything else. Discovery skips such a name; a registered
set like that FAILS, with the line and the reason.

A bash word string is a name with exactly one definition line, `NAME="a b c"`:
one double-quoted run without $, backtick or backslash, and nothing but a
comment after it.

Two limits follow. A write to a bash set outside a definition line is not
detected: `read`, `mapfile`, `for`, `unset`, `NAME[i]=`, or a `NAME=` after
`;`, `&&`, `then` or `{`; a set defined there is not discovered. And a line of
the definition form inside a here-document or a multi-line string is read as a
definition: discovery can then ask for a ledger line, or a registered set can
fail as defined twice. Add the ledger line or reword the text.

TYPESCRIPT - one plain, read-only declaration
---------------------------------------------
The check does not parse TypeScript. A declaration of a name is any place in the
file's text, comments and strings included, where the name follows `const`,
`let` or `var`, or stands before `=` or `: type =`. A TypeScript set is an
UPPERCASE name with exactly one declaration, on a line that starts, after blanks
and an optional `export`, with `const NAME = [`. A type may follow the name, and
a line break, `Object.freeze(` or `new Set(` may stand before the `[`. The list
holds one or more plain strings (no backslash, no template string), commas
between them and comments. Only casts (`as` or `satisfies` with a type name, an optional
`readonly` and `[]`) and the closing `)` may stand between the list and the `;`.
Any other name is not a literal array: discovery skips it, and a registered set
like that FAILS, with the line and the reason.

The check does not look for writes to a TypeScript set. A registered one must be
declared read-only, or it FAILS: `as const` on an array, a type that starts with
`readonly`, `ReadonlyArray<` or `ReadonlySet<`, or `Object.freeze(` without a
type. The compiler (`npm run build` in `cli/`, which CI runs) then refuses a
write, also through a second name. It accepts one behind a cast or `@ts-ignore`,
and `Object.assign`, `Reflect.set` or a borrowed method
(`Array.prototype.push.call(NAME, ...)`).

One limit follows: a set whose only declaration stands in a comment or a string,
while its live value comes from an `import` or a destructuring, is read from
there.

LIST B - run-time writes in Python
----------------------------------
List B is the finite list of run-time writes the check detects in a Python set's
own file. A registered set that its file writes in a listed form FAILS as "built
at runtime"; discovery skips a constant that its file writes in a listed form.
  - Any other binding of the module's NAME, at module level or under
    `global NAME` in a function or class: an assignment, `for`, `with ... as`,
    `except ... as`, `import`, `def`, `class`, a `match` capture or `del`.
    Python's own `symtable` decides this, so a function's local NAME is not a
    write.
  - By the name alone, anywhere in the file: `NAME := ...`, an augmented
    assignment other than the ones SHAPES reads, a store or `del` of
    `NAME[...]`, and `NAME.method` for one of the Python mutating methods: add,
    update, extend, append, insert, remove, discard, pop, popitem, clear,
    setdefault, sort, reverse, intersection_update, difference_update,
    symmetric_difference_update.
  - A binding of the call around the literal (the file defines its own
    `sorted`).
Other forms are not detected, among them: a second name for the set, the set
passed to a function (`set.add(NAME, x)`, `bisect.insort(NAME, x)`,
`getattr(NAME, "add")(x)`), a dunder method such as `__ior__`, a write through
the module's namespace (`globals()`, `vars()`, `setattr`, `exec`), `import *`
and a write from another file.

SCOPE - read this before trusting a green run
---------------------------------------------
A set constant, for discovery, is an UPPERCASE name that the extractors above
read as a non-empty collection of plain strings. Out: lowercase names; a
collection with an option-like member (`-x`, `--x`: an argument list); a
collection with a pattern-like member (one holding `^`, `$`, a backslash, `[`,
`(?`, `.*` or `.+`: a pattern table); a bash name that is not a literal list; a
TypeScript name that is not a literal array; a Python constant written in a
list-B form; scalar strings (a word string cannot be told from prose).
The discovery population is:
  - Python: module-level string collections in `scripts/validate_*.py`;
  - bash: the bash sets in the files `scripts/*.sh`,
    `core/scripts/**/*.sh`, `core/git-hooks/*` and `core/hooks/**/*.sh`;
  - TypeScript: UPPERCASE `const` arrays of string literals in the three named
    files only, `brain-mcp-server/src/tools/brief-normalize.ts`,
    `cli/src/verbs/ceremony.ts` and `cli/src/lib/lessons-ingest.ts`. The wider
    TS tree is not discovered.
A clean run means "every registered pair agrees and every constant in the
population is classified", never "every set in the repo agrees with its docs".

Does NOT cover:
  - sets outside the registry and outside the discovery population;
  - a set that is consistent but wrong (a member dropped from the code AND
    every mirror);
  - semantic drift where the names agree but the meaning differs;
  - a mirror written in free prose outside its declared span, or a mirror
    nobody registered;
  - a count claim ("the six gated roles") - only listed members are compared;
  - scalar word strings, unless registered;
  - a write to a bash set outside a definition line, a write to a Python set in
    a form that is not on list B, and any write to a TypeScript set (the
    compiler refuses those to a read-only one, see TYPESCRIPT);
  - a write to a registered name from ANOTHER file (only the source file's
    own writes are read; names such as REQUIRED are too generic to police
    across files);
  - every other project: the check lives in the igris-ai repo and runs only in
    the pre-commit hook's IGRIS_REPO_INTERNAL region;
  - commits made with --no-verify or without hooks (CI's bats G case catches
    those after the push).
The generated `core/enforcement/INDEX.md` is not registered: its parity with
the `core/enforcement/*.md` summaries is `test/gen_enforcement_registry.test.bash`.

THE REGISTRY AND THE LEDGER
---------------------------
Both are keyed on content (constant names, anchor regexes), never on line
numbers (L-448). Editing a registered set or rewording a mirror's anchored
sentence updates its REGISTRY entry in the same commit. Never ledger a pair to
get a commit through: a ledger reason states why no doc lists the set
completely, or which existing guard owns it.

Usage:
    python3 scripts/validate_set_mirrors.py
    python3 scripts/validate_set_mirrors.py --list
    python3 scripts/validate_set_mirrors.py --list-paths
    SET_MIRRORS_ROOT=/tmp/fx python3 scripts/validate_set_mirrors.py

Flags:
    --list         Also print every registered set, each mirror and its member
                   count. Diagnostic; the exit code is unchanged. A mirror
                   with `all` prints one MIRROR line per span, so there can be
                   more MIRROR lines than the mirror count in the OK line.
    --list-paths   Print every repo-relative path the check reads (registry
                   files and the discovery population), one per line, and exit
                   0. The pre-commit trigger must cover each of them.

Environment:
    SET_MIRRORS_ROOT   Read the tree under this root instead of the repo (the
                       bats twin's scratch copies). Under an override root the
                       stale-ledger check is skipped: a scratch tree holds only
                       what the test copied.

Exit codes:
    0 - prints `OK: <n> sets, <m> mirrors agree; <k> constants classified`
    1 - a mismatch, an anchor not found, a source constant gone, built at run
        time or not a literal list or array, an unclassified constant, or a
        stale or doubled ledger entry (`path:line -> reason` per finding, then
        a FAIL line)
    2 - setup error: an unknown argument, a root that is not a directory, a
        registered file missing, a file in scope unreadable or a Python file
        unparseable

See: TD-527, TD-497, TD-492, L-448 (validator + explicit ledger), L-1248.
"""
from __future__ import annotations

import ast
import glob
import os
import pathlib
import re
import symtable
import sys
from typing import NamedTuple

HERE = pathlib.Path(__file__).resolve().parent
REPO_ROOT = HERE.parent

# --- The discovery population ------------------------------------------------
PY_GLOBS = ("scripts/validate_*.py",)
BASH_GLOBS = ("scripts/*.sh", "core/scripts/**/*.sh", "core/git-hooks/*",
              "core/hooks/**/*.sh")
TS_FILES = ("brain-mcp-server/src/tools/brief-normalize.ts",
            "cli/src/verbs/ceremony.ts",
            "cli/src/lib/lessons-ingest.ts")

# --- The registry (explicit constant - L-448) --------------------------------
#
# One entry per source set. `mirrors` holds only COMPLETE-list mirrors: a doc
# that names a deliberate subset or a count is not a mirror and is not here.

_SECRET = "scripts/validate_skill_secret_handling.py"
_SECRET_DOC = "core/enforcement/skill-secret-handling.md"
_HUNT_SITES = "scripts/validate_hunt_agent_event_sites.sh"
_CEREMONY = "scripts/validate_ceremony_sites.sh"
_STATUS = "scripts/validate_brief_status_vocabulary.sh"
_SELF = "scripts/validate_set_mirrors.py"
_SET_DOC = "core/enforcement/set-mirrors.md"

REGISTRY: tuple[dict, ...] = (
    {
        "set": "SECRET_LAST",
        "source": {"kind": "py", "path": _SECRET, "name": "SECRET_LAST"},
        "mirrors": (
            {"label": "validator docstring, rule S", "kind": "span",
             "path": _SECRET,
             "start": r"base64\)\s+are\s+dropped:\s+", "end": r"; or the last TWO",
             "expand": {"credential(s)": ("credential", "credentials")}},
            {"label": "enforcement summary", "kind": "span",
             "path": _SECRET_DOC,
             "start": r"\(by last component ", "end": r", or last two ",
             "expand": {"credential(s)": ("credential", "credentials")}},
        ),
    },
    {
        "set": "SECRET_LAST_TWO",
        "source": {"kind": "py", "path": _SECRET, "name": "SECRET_LAST_TWO"},
        "mirrors": (
            {"label": "validator docstring, rule S", "kind": "span",
             "path": _SECRET,
             "start": r"or\s+the\s+last\s+TWO:\s+", "end": r"\. Names may be",
             "split": r"\s*,\s*"},
            {"label": "enforcement summary", "kind": "span",
             "path": _SECRET_DOC,
             "start": r", or last two ", "end": r" key; snake",
             "split": r"/", "template": "{x} key"},
        ),
    },
    {
        "set": "GENERIC_SUFFIX",
        "source": {"kind": "py", "path": _SECRET, "name": "GENERIC_SUFFIX"},
        "mirrors": (
            {"label": "validator docstring, rule S", "kind": "span",
             "path": _SECRET,
             "start": r"after\s+generic\s+suffixes\s+\(", "end": r"\)\s+are\s+dropped"},
        ),
    },
    {
        "set": "ALLOWLIST_SUFFIXES",
        "source": {"kind": "py", "path": "scripts/validate_skill_os_harness_leak.py",
                   "name": "ALLOWLIST_SUFFIXES"},
        "mirrors": (
            {"label": "validator docstring, Allowlist", "kind": "span",
             "path": "scripts/validate_skill_os_harness_leak.py",
             "start": r"Allowlist \(explicit, commented constant", "end": r"\nDiscovers:",
             "item_re": r"(?m)^\s+- (\S+) — "},
        ),
    },
    {
        "set": "REQUIRED (hunt agent-event sites)",
        "source": {"kind": "bash-array", "path": _HUNT_SITES, "name": "REQUIRED"},
        "mirrors": (
            {"label": "validator header (a)", "kind": "span", "path": _HUNT_SITES,
             "start": r"\(a\) every window names ", "end": r" as an ARGUMENT"},
            {"label": "CONTRIBUTING scripts inventory", "kind": "span",
             "path": "CONTRIBUTING.md",
             "start": r"call sites: every window names ", "end": r", none passes "},
        ),
    },
    {
        "set": "FORBIDDEN (hunt agent-event sites)",
        "source": {"kind": "bash-array", "path": _HUNT_SITES, "name": "FORBIDDEN"},
        "mirrors": (
            {"label": "validator header (b)", "kind": "span", "path": _HUNT_SITES,
             "start": r"\(b\) no window passes ", "end": r" \(`key:`"},
            {"label": "CONTRIBUTING scripts inventory", "kind": "span",
             "path": "CONTRIBUTING.md",
             "start": r"`model_requested`, none passes ", "end": r", start sites "},
        ),
    },
    {
        "set": "EXPECTED_START_AGENTS",
        "source": {"kind": "bash-array", "path": _HUNT_SITES,
                   "name": "EXPECTED_START_AGENTS"},
        "mirrors": (
            {"label": "validator header (c)", "kind": "span", "path": _HUNT_SITES,
             "start": r"in START windows covers ", "end": r" — the roles"},
        ),
    },
    {
        "set": "RULES field 0 (ceremony skills)",
        "source": {"kind": "bash-array", "path": _CEREMONY, "name": "RULES",
                   "field": 0, "sep": "|"},
        "mirrors": (
            {"label": "validator header (c) anchor table", "kind": "span",
             "path": _CEREMONY,
             "start": r"\(c\) the start site sits ABOVE", "end": r"\(d\) no site line",
             "item_re": r"(?m)^#\s+([a-z]+)\s+start [<>]"},
            {"label": "validator usage line", "kind": "span", "path": _CEREMONY,
             "start": r"must contain the SKILL\.md of ", "end": r"\.\n"},
            {"label": "pre-commit trigger alternation", "kind": "span",
             "path": "core/git-hooks/pre-commit",
             "start": r"grep -qE '\^core/skills/\(", "end": r"\)/SKILL"},
            {"label": "enforcement doc skill-path brace list", "kind": "span",
             "path": "core/enforcement/ceremony-stamp-coverage.md",
             "start": r"core/skills/\{", "end": r"\}/SKILL", "split": r",",
             "all": True},
        ),
    },
    {
        "set": "DOCUMENTED_GAP_STATUSES",
        "source": {"kind": "bash-array", "path": _STATUS,
                   "name": "DOCUMENTED_GAP_STATUSES"},
        "mirrors": (
            {"label": "validator header class (1)", "kind": "span", "path": _STATUS,
             "start": r"\(1\) DOCUMENTED GAP — ", "end": r"\. These are"},
            {"label": "validator GAP_FOLLOW_UP text", "kind": "span", "path": _STATUS,
             "start": r"uses nine\. Promote ", "end": r", or document"},
            {"label": "pre-commit status-check comment", "kind": "span",
             "path": "core/git-hooks/pre-commit",
             "start": r"WARNs BY DESIGN — ", "end": r" await"},
            {"label": "pre-commit header, status validator", "kind": "span",
             "path": "core/git-hooks/pre-commit",
             "start": r"two classes — DOCUMENTED GAP \(", "end": r", non-canonical"},
            {"label": "reconciliation enforcement doc table", "kind": "span",
             "path": "core/enforcement/brief-state-reconciliation.md",
             "start": r"\| \*\*DOCUMENTED GAP\*\* \| ", "end": r" \|"},
        ),
    },
    {
        "set": "DENYLIST (Agent-Log roles)",
        "source": {"kind": "bash-array", "path": "core/scripts/brief_agent_log_roles.sh",
                   "name": "DENYLIST"},
        "mirrors": (
            {"label": "parser header", "kind": "span",
             "path": "core/scripts/brief_agent_log_roles.sh",
             "start": r"DENYLIST \(never gated\): ", "end": r" and the empty",
             "ignore": ("the", "dash", "placeholders", "header", "cell")},
        ),
    },
    {
        "set": "IGRIS_MCP_FIXTURE_NAMES",
        "source": {"kind": "bash-words", "path": "core/scripts/cli-adapters/_common.sh",
                   "name": "IGRIS_MCP_FIXTURE_NAMES"},
        "mirrors": (
            {"label": "MAINTAINING MCP fixture-name guard row", "kind": "span",
             "path": "MAINTAINING.md",
             "start": r"`IGRIS_MCP_FIXTURE_NAMES` \(`", "end": r"`\) \+ "},
            {"label": "harness-drift enforcement doc", "kind": "span",
             "path": "core/enforcement/harness-drift.md",
             "start": r"literal list `IGRIS_MCP_FIXTURE_NAMES` \(`", "end": r"`\)"},
            {"label": "cli-adapters README, fixture reasons", "kind": "span",
             "path": "core/scripts/cli-adapters/README.md",
             "start": r"`IGRIS_MCP_FIXTURE_NAMES` = `", "end": r"`"},
        ),
    },
    {
        "set": "IGRIS_SURFACE_IDS",
        "source": {"kind": "bash-words", "path": "core/scripts/cli-adapters/_common.sh",
                   "name": "IGRIS_SURFACE_IDS"},
        "mirrors": (
            {"label": "MAINTAINING surface-plugin contract row", "kind": "span",
             "path": "MAINTAINING.md",
             "start": r"in `_common\.sh`, now FOUR: `", "end": r"` after FR-202"},
            {"label": "cli-adapters README, identity retirement", "kind": "span",
             "path": "core/scripts/cli-adapters/README.md",
             "start": r"registry is back to four:\s+`", "end": r"`"},
            {"label": "cli-adapters README, surface list", "kind": "span",
             "path": "core/scripts/cli-adapters/README.md",
             "start": r"`IGRIS_SURFACE_IDS` \(the ids: `", "end": r"`"},
        ),
    },
    {
        "set": "INGEST_STORE_KEYS",
        "source": {"kind": "ts-array", "path": "cli/src/lib/lessons-ingest.ts",
                   "name": "INGEST_STORE_KEYS"},
        "mirrors": (
            {"label": "MAINTAINING agent-memory export row", "kind": "span",
             "path": "MAINTAINING.md",
             "start": r"a subset of `INGEST_STORE_KEYS` \(", "end": r"; all strings"},
        ),
    },
    {
        "set": "INGEST_TOOLS",
        "source": {"kind": "ts-array", "path": "cli/src/lib/lessons-ingest.ts",
                   "name": "INGEST_TOOLS"},
        "mirrors": (
            {"label": "MAINTAINING agent-memory export row", "kind": "span",
             "path": "MAINTAINING.md",
             "start": r"the two `INGEST_TOOLS` \(", "end": r"\) through"},
        ),
    },
    {
        "set": "CEREMONY_NAMES",
        "source": {"kind": "ts-array", "path": "cli/src/verbs/ceremony.ts",
                   "name": "CEREMONY_NAMES"},
        "mirrors": (
            {"label": "CeremonyName union type", "kind": "span",
             "path": "cli/src/types.ts",
             "start": r"export type CeremonyName = ", "end": r";"},
        ),
    },
    {
        "set": "VALID_ACTIONS (ceremony)",
        "source": {"kind": "ts-array", "path": "cli/src/verbs/ceremony.ts",
                   "name": "VALID_ACTIONS"},
        "mirrors": (
            {"label": "CeremonyAction union type", "kind": "span",
             "path": "cli/src/verbs/ceremony.ts",
             "start": r"export type CeremonyAction = ", "end": r";"},
        ),
    },
    {
        "set": "emphasis words (validate_agent.sh rule e)",
        "source": {"kind": "span", "path": "scripts/validate_agent.sh",
                   "start": r"grep -owE '", "end": r"'"},
        "mirrors": (
            {"label": "validator header (e)", "kind": "span",
             "path": "scripts/validate_agent.sh",
             "start": r"case-sensitive emphasis words[\s#]+\(", "end": r"\);"},
            {"label": "fail and warn messages", "kind": "span",
             "path": "scripts/validate_agent.sh",
             "start": r"emphasis words \(", "end": r"\)", "all": True},
        ),
    },
    # This validator's own discovery population, against its SCOPE docstring.
    # The anchors use `\s+` so the regex text here never matches itself.
    {
        "set": "PY_GLOBS (this validator)",
        "source": {"kind": "py", "path": _SELF, "name": "PY_GLOBS"},
        "mirrors": (
            {"label": "SCOPE docstring, Python", "kind": "span", "path": _SELF,
             "start": r"module-level\s+string\s+collections\s+in\s+",
             "end": r";\s+-\s+bash:", "split": r"[\s,]+"},
        ),
    },
    {
        "set": "BASH_GLOBS (this validator)",
        "source": {"kind": "py", "path": _SELF, "name": "BASH_GLOBS"},
        "mirrors": (
            {"label": "SCOPE docstring, bash", "kind": "span", "path": _SELF,
             "start": r"the\s+bash\s+sets\s+in\s+the\s+files\s+",
             "end": r";\s+-\s+TypeScript", "split": r"[\s,]+"},
        ),
    },
    {
        "set": "TS_FILES (this validator)",
        "source": {"kind": "py", "path": _SELF, "name": "TS_FILES"},
        "mirrors": (
            {"label": "SCOPE docstring, TypeScript", "kind": "span", "path": _SELF,
             "start": r"the\s+three\s+named\s+files\s+only,\s+",
             "end": r"\.\s+The\s+wider", "split": r"[\s,]+"},
        ),
    },
    # This validator's own list B: the code's method list against the docstring
    # and the enforcement doc.
    {
        "set": "PY_MUTATORS (this validator, list B)",
        "source": {"kind": "py", "path": _SELF, "name": "PY_MUTATORS"},
        "mirrors": (
            {"label": "docstring, list B Python", "kind": "span", "path": _SELF,
             "start": r"of\s+the\s+Python\s+mutating\s+methods:\s+",
             "end": r"\.\n", "split": r"[\s,]+"},
            {"label": "enforcement doc, list B Python", "kind": "span", "path": _SET_DOC,
             "start": r"of\s+the\s+Python\s+mutating\s+methods:\s+",
             "end": r"\.\n", "split": r"[\s,]+"},
        ),
    },
)

# --- The ledger of discovered constants that are NOT registered (L-448) ------
#
# "<repo-relative path>::<NAME>" -> the reason, stated as a fact.

_TD356 = ("count-only parity with brief-normalize.ts today; element identity "
          "owned by TD-356")
LEDGER_UNMIRRORED: dict[str, str] = {
    "core/scripts/brief_ac_check.sh::NON_BRIEF_TOKENS":
        "a denylist of shape collisions; no header, doc or test lists it",
    "scripts/validate_brief_priority_vocabulary.sh::CANONICAL_PRIORITIES": _TD356,
    "scripts/validate_brief_status_vocabulary.sh::CANONICAL_STATUSES": _TD356,
    "brain-mcp-server/src/tools/brief-normalize.ts::CANONICAL_PRIORITIES": _TD356,
    "brain-mcp-server/src/tools/brief-normalize.ts::CANONICAL_STATUSES": _TD356,
    "scripts/validate_brief_state_reconciliation.sh::CANONICAL_PHASES":
        "guarded by test/validate_canonical_phase_parity.test.bash",
    "brain-mcp-server/src/tools/brief-normalize.ts::CANONICAL_PHASES":
        "guarded by test/validate_canonical_phase_parity.test.bash",
    "scripts/validate_brief_type_vocabulary.sh::CANONICAL_BRIEF_TYPES":
        "guarded by test/validate_brief_type_parity.test.bash",
    "brain-mcp-server/src/tools/brief-normalize.ts::CANONICAL_BRIEF_TYPES":
        "guarded by test/validate_brief_type_parity.test.bash",
    "brain-mcp-server/src/tools/brief-normalize.ts::CANONICAL_EFFORTS":
        "guarded by the test/fixtures/effort-spellings.tsv oracle "
        "(brief-effort-normalize.test.ts, effort-fold-parity.test.ts)",
    "scripts/validate_set_mirrors.py::DEFAULT_IGNORE":
        "this validator's span stop words; the docstring names them in a"
        " sentence, not as a list",
    "cli/src/lib/lessons-ingest.ts::REQUIRED":
        "MAINTAINING states it only as 'the first four' INGEST_STORE_KEYS, a"
        " positional claim, not a list",
}


class SetupError(Exception):
    """A registered file is missing or a source cannot be parsed (exit 2)."""


class Finding(Exception):
    """One exit-1 finding raised while reading a registry entry."""

    def __init__(self, path: str, line: int, reason: str) -> None:
        super().__init__(reason)
        self.path, self.line, self.reason = path, line, reason


# --- Reading files ------------------------------------------------------------

def _read(root: pathlib.Path, rel: str) -> str:
    p = root / rel
    if not p.is_file():
        raise SetupError(f"{rel}: missing file")
    try:
        return p.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        raise SetupError(f"{rel}: unreadable ({exc})") from exc


def _line_of(text: str, offset: int) -> int:
    return text.count("\n", 0, offset) + 1


# --- Extractors -----------------------------------------------------------------

# A set constant, for discovery: an UPPERCASE name (an optional leading `_`)
# whose value is known from the file alone, a non-empty collection literal of
# plain strings. A member that starts like an option is an argument list; a
# member with regex syntax is a pattern table. Neither is a set of names.
RE_SET_NAME = re.compile(r"_?[A-Z][A-Z0-9_]*\Z")
RE_OPTION_MEMBER = re.compile(r"--?[A-Za-z0-9]")
RE_PATTERN_MEMBER = re.compile(r"[\^$\\\[]|\(\?|\.[*+]")


def _disqualified(members: list[str]) -> str | None:
    """"option" or "pattern" when a member makes the collection an argument
    list or a pattern table rather than a set of names; None otherwise."""
    for m in members:
        if RE_OPTION_MEMBER.match(m):
            return "option"
        if RE_PATTERN_MEMBER.search(m):
            return "pattern"
    return None


def _literal_members(node: ast.AST) -> list[str] | None:
    """Members of a set/list/tuple/frozenset literal of strings or tuples of
    strings, optionally wrapped in one frozenset(), set(), tuple(), list() or
    sorted() call; None when the node is not one."""
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) \
            and re.fullmatch(r"frozenset|set|tuple|list|sorted", node.func.id) \
            and len(node.args) == 1 and not node.keywords:
        node = node.args[0]
    if not isinstance(node, (ast.Set, ast.List, ast.Tuple)) or not node.elts:
        return None
    out: list[str] = []
    for e in node.elts:
        if isinstance(e, ast.Constant) and isinstance(e.value, str):
            out.append(e.value)
        elif isinstance(e, ast.Tuple) and e.elts and all(
                isinstance(x, ast.Constant) and isinstance(x.value, str)
                for x in e.elts):
            out.append(" ".join(x.value for x in e.elts))
        else:
            return None
    return out


# Per-file results of py_constants, keyed on (path, text): each registry entry
# reads its file again.
_MEMO: dict[tuple, dict] = {}


# --- Python: literals and run-time writes (LIST B in the module docstring) -------

# A use of `NAME.<one of these>` builds a Python set constant at run time. The
# list is a set constant under this validator's own rule, so it is REGISTERED
# (see REGISTRY) against the docstring and core/enforcement/set-mirrors.md.
PY_MUTATORS = ("add", "update", "extend", "append", "insert", "remove",
               "discard", "pop", "popitem", "clear", "setdefault", "sort",
               "reverse", "intersection_update", "difference_update",
               "symmetric_difference_update")

# Expressions with a scope or a text of their own.
_PY_INNER = (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp, ast.Lambda,
             ast.JoinedStr, getattr(ast, "TemplateStr", ast.JoinedStr))


class _BindingsOnly(ast.NodeTransformer):
    """Drops the statements in `skip` and every _PY_INNER expression."""

    def __init__(self, skip: list[ast.stmt]) -> None:
        self.skip = {id(node) for node in skip}

    def visit(self, node: ast.AST) -> ast.AST:
        if id(node) in self.skip:
            return ast.Pass()
        return ast.Constant(None) if isinstance(node, _PY_INNER) else self.generic_visit(node)


def _py_rebound(tree: ast.Module, skip: list[ast.stmt], rel: str) -> set[str]:
    """The module-level names that the statements outside `skip` bind: at module
    level, or under `global` in a function or class. Python's own `symtable`
    decides what binds a name and in which scope, so a function's local name
    does not count. An expression binds only with `:=`, which the caller finds
    by name; those with their own scope are dropped, because Python versions
    differ in where they put its names. Changes `tree`."""
    source = ast.unparse(_BindingsOnly(skip).visit(tree))
    found: set[str] = set()
    module = symtable.symtable(source, rel, "exec")
    stack = [module]
    while stack:
        scope = stack.pop()
        stack.extend(scope.get_children())
        for s in scope.get_symbols():
            if (scope is module or s.is_declared_global()) \
                    and (s.is_assigned() or s.is_imported()):
                found.add(s.get_name())
    return found


def py_constants(text: str, rel: str) -> dict[str, tuple[int, list[str] | None]]:
    """Every module-level string collection: NAME -> (line, members). The
    members are those of its first literal definition plus those of every
    later module-level `NAME |= <literal>` / `NAME += <literal>`. They are None
    when the file also writes the name in a list-B form, or binds the name of
    the call around the literal (its own `sorted`)."""
    key = (rel, text)
    if key in _MEMO:
        return dict(_MEMO[key])
    out: dict[str, tuple[int, list[str] | None]] = {}
    plain: list[ast.stmt] = []
    bare: list[ast.stmt] = []
    written: set[str] = set()
    wrapped: dict[str, set[str]] = {}
    try:
        tree = ast.parse(text)
        for node in tree.body:
            if isinstance(node, ast.Assign) and len(node.targets) == 1:
                target = node.targets[0]
            elif isinstance(node, ast.AnnAssign):
                target = node.target
                if node.value is None:  # `NAME: type` alone binds nothing
                    bare.append(node)
                    continue
            elif isinstance(node, ast.AugAssign) and isinstance(node.op, (ast.BitOr, ast.Add)):
                target = node.target
            else:
                continue
            members = _literal_members(node.value)
            if members is None or not isinstance(target, ast.Name) \
                    or isinstance(node, ast.AugAssign) != (target.id in out):
                continue
            line, before = out.get(target.id, (node.lineno, []))
            out[target.id] = (line, before + members)
            plain.append(node)
            if isinstance(node.value, ast.Call):
                wrapped.setdefault(node.value.func.id, set()).add(target.id)
        for node in ast.walk(tree):
            if (isinstance(node, ast.Subscript)
                    and isinstance(node.ctx, (ast.Store, ast.Del))
                    or isinstance(node, ast.Attribute) and node.attr in PY_MUTATORS) \
                    and isinstance(node.value, ast.Name):
                written.add(node.value.id)
            elif isinstance(node, (ast.AugAssign, ast.NamedExpr)) \
                    and isinstance(node.target, ast.Name) and node not in plain:
                written.add(node.target.id)
        written |= _py_rebound(tree, plain + bare, rel)
    except SyntaxError as exc:
        raise SetupError(f"{rel}: unparseable Python ({exc.msg}, line {exc.lineno})") from exc
    for call in written & set(wrapped):
        written |= wrapped[call]
    for name in written & set(out):
        out[name] = (out[name][0], None)
    _MEMO[key] = out
    return dict(out)


# --- Bash: definition lines only (BASH in the module docstring) ------------------

# Groups: name, `+`, `(` (a list follows).
RE_BASH_DEFINITION = re.compile(
    r"(?m)^[ \t]*"
    r"(?:(?:declare|typeset|local|readonly|export)(?:[ \t]+-[A-Za-z]+)*[ \t]+)?"
    r"([A-Za-z_][A-Za-z0-9_]*)(\+?)=(\(?)")
# One step inside a list: blanks, a comment, or a member (the group).
RE_BASH_LIST_STEP = re.compile(
    r"[ \t\n]+|#[^\n]*"
    r"|((?:'[^']*'|\"[^\"$`\\]*\"|[^ \t\n'\"$`\\*?\[\]{}~()<>;&|]+)+)")
RE_BASH_QUOTED = re.compile(r"'([^']*)'|\"([^\"]*)\"")
# The value of a word string: one plain double-quoted run, then a comment at most.
RE_BASH_WORDS_VALUE = re.compile(r"\"([^\"$`\\]*)\"[ \t]*(?:[ \t]#.*)?\Z")


class BashDefinition(NamedTuple):
    """One bash definition line. `members` is None when it holds no literal
    list; `why` then says what is wrong and `why_line` where."""

    line: int
    append: bool
    value: str
    members: list[str] | None
    why: str
    why_line: int


def _bash_list(text: str, i: int) -> tuple[list[str] | None, str, int]:
    """(members, "", offset) of the list whose text starts at `i`, or
    (None, what is wrong, its offset)."""
    start, members = i, []
    while i < len(text):
        if text[i] == ")":
            return members, "", i
        m = RE_BASH_LIST_STEP.match(text, i)
        if m is None:
            return None, ("the list holds text that is not a plain word or"
                          " a plain quoted string"), i
        if m.group(1) is not None:
            members.append(RE_BASH_QUOTED.sub(
                lambda q: q.group(1) or q.group(2) or "", m.group(1)))
        i = m.end()
    return None, "the list never closes", start


def bash_definitions(text: str) -> dict[str, list[BashDefinition]]:
    """Every definition line of a bash file, by name, in file order."""
    out: dict[str, list[BashDefinition]] = {}
    line, seen = 1, 0
    for m in RE_BASH_DEFINITION.finditer(text):
        name, plus, paren = m.groups()
        line += text.count("\n", seen, m.start(1))
        seen = m.start(1)
        end = text.find("\n", m.end())
        value = text[m.end():end if end >= 0 else len(text)]
        if paren:
            members, why, at = _bash_list(text, m.end())
        else:
            members, why, at = None, "the value is not a list", m.end()
        why_line = line + text.count("\n", seen, at) if why else line
        out.setdefault(name, []).append(
            BashDefinition(line, bool(plus), value, members, why, why_line))
    return out


def bash_set(name: str, lines: list[BashDefinition], rel: str) -> tuple[int, list[str]]:
    """(line, members) of the bash set that the definition lines of `name`
    make. Raises Finding, with the line and the reason, when they make none."""
    def bad(line: int, why: str) -> Finding:
        return Finding(rel, line, f"registered set {name} is not a literal list: {why}")

    first = [d for d in lines if not d.append]
    if not first:
        raise bad(lines[0].line, f"no {name}= line defines it")
    if len(first) > 1:
        raise bad(first[1].line, f"defined again here, first on line {first[0].line}")
    for d in lines:
        if d.members is None:
            raise bad(d.why_line, d.why)
    if not first[0].members:
        raise bad(first[0].line, "the list is empty")
    return first[0].line, [x for d in lines for x in d.members]


def bash_words(name: str, lines: list[BashDefinition], rel: str) -> tuple[int, list[str]]:
    """(line, words) of the bash word string `NAME="a b c"`. Raises Finding,
    with the line and the reason, when the definition lines make none."""
    def bad(line: int, why: str) -> Finding:
        return Finding(rel, line, f"registered set {name} is not a word string: {why}")

    if len(lines) > 1:
        raise bad(lines[1].line, f"defined again here, first on line {lines[0].line}")
    m = RE_BASH_WORDS_VALUE.match(lines[0].value)
    if lines[0].append or m is None:
        raise bad(lines[0].line, f'the line is not {name}="..." with plain words')
    return lines[0].line, m.group(1).split()


def bash_sets(text: str, rel: str) -> dict[str, tuple[int, list[str]]]:
    """Every bash set in the file: NAME -> (line, members). A name that is not
    a literal list is skipped."""
    out: dict[str, tuple[int, list[str]]] = {}
    for name, lines in bash_definitions(text).items():
        try:
            out[name] = bash_set(name, lines, rel)
        except Finding:
            continue
    return out


# --- TypeScript: one plain declaration (TYPESCRIPT in the module docstring) ------

# Blanks and comments. Each comment is matched to its end or not at all.
_TS_GAP = (r"(?:\s|//[^\n\r\u2028\u2029]*(?![^\n\r\u2028\u2029])"
           r"|/\*(?:[^*]|\*(?!/))*\*/)*")
RE_TS_GAP = re.compile(_TS_GAP)
# A declaration of an UPPERCASE name (the last group), anywhere in the text:
# the name after `const`, `let` or `var`, or before `=` or `: type =`.
RE_TS_DECLARATION = re.compile(
    r"(\b(?:const|let|var)\b" + _TS_GAP + r")?(?<![\w$.])(_?[A-Z][A-Z0-9_]*)\b"
    r"(?(1)|(?=" + _TS_GAP + r"(?::[^=;\n]*)?=(?![=>])))")
# The one form that is read, up to the first member. Groups: the name, its
# type, the call around the list.
RE_TS_OPEN = re.compile(
    r"[ \t]*(?:export[ \t]+)?const[ \t]+(\w+)[ \t]*(?::[ \t]*([^=/;(){}\n]+))?"
    r"=\s*(?:(Object\.freeze|new Set)(?:<[\w\[\] ]+>)?\(\s*)?\[")
RE_TS_STRING = re.compile(r"\"([^\"\\\n]*)\"|'([^'\\\n]*)'")
# What may stand between the list and the `;`. Groups: the casts, the `)` of
# the call, the casts after it.
_TS_CASTS = r"((?:(?:as|satisfies)\s+(?:readonly\s+)?[\w$.]+(?:\[\])?\s*)*)"
RE_TS_CLOSE = re.compile(r"\s*" + _TS_CASTS + r"(\)\s*)?" + _TS_CASTS + ";")
RE_TS_READONLY = re.compile(r"readonly\b|ReadonlyArray<|ReadonlySet<")


def ts_set(name: str, declarations: list[re.Match], text: str,
           rel: str) -> tuple[int, list[str], bool]:
    """(line, members, declared read-only) of the TypeScript set that the
    declarations of `name` make. Raises Finding, with the line and the reason,
    when they make none."""
    first = declarations[0].start(2)
    line = _line_of(text, first)

    def bad(offset: int, why: str) -> Finding:
        return Finding(rel, _line_of(text, offset),
                       f"registered set {name} is not a literal array: {why}")

    if len(declarations) > 1:
        raise bad(declarations[1].start(2), f"declared again here, first on line {line}")
    m = RE_TS_OPEN.match(text, text.rfind("\n", 0, first) + 1)
    if m is None or m.start(1) != first:
        raise bad(first, f"the line does not start with `const {name} = [`")
    members, i = [], RE_TS_GAP.match(text, m.end()).end()
    while text[i:i + 1] != "]":
        s = RE_TS_STRING.match(text, i)
        if s is not None:
            members.append(s.group(1) if s.group(1) is not None else s.group(2))
            i = RE_TS_GAP.match(text, s.end()).end()
        if s is None or text[i:i + 1] not in (",", "]"):
            raise bad(i, "the list never closes or holds something other than"
                         " plain strings")
        if text[i] == ",":
            i = RE_TS_GAP.match(text, i + 1).end()
    if not members:
        raise bad(first, "the list is empty")
    end = RE_TS_CLOSE.match(text, i + 1)
    if end is None or bool(end.group(2)) != bool(m.group(3)):
        raise bad(i, "the statement goes on after the list")
    casts = re.findall(r"\bas\s+(.*?)\s*(?=\bas\b|\bsatisfies\b|$)",
                       end.group(1) + end.group(3), re.S)
    if m.group(2):
        read_only = RE_TS_READONLY.match(m.group(2)) is not None
    else:
        read_only = casts == ["const"] and m.group(3) != "new Set" \
            or not casts and m.group(3) == "Object.freeze"
    return line, members, read_only


def ts_declarations(text: str) -> dict[str, list[re.Match]]:
    """Every declaration of an UPPERCASE name, by name, in file order."""
    out: dict[str, list[re.Match]] = {}
    for m in RE_TS_DECLARATION.finditer(text):
        out.setdefault(m.group(2), []).append(m)
    return out


def ts_arrays(text: str, rel: str) -> dict[str, tuple[int, list[str]]]:
    """Every TypeScript set in the file, read-only or not: NAME -> (line,
    members). A name that is not a literal array is skipped."""
    out: dict[str, tuple[int, list[str]]] = {}
    for name, declarations in ts_declarations(text).items():
        try:
            out[name] = ts_set(name, declarations, text, rel)[:2]
        except Finding:
            continue
    return out


DEFAULT_SPLIT = r"[\s,/|]+"
DEFAULT_IGNORE = frozenset({"and", "or"})
STRIP_CHARS = "`\"'“”‘’()[]{}"


def _clean(item: str) -> str:
    prev = None
    while prev != item:
        prev = item
        item = item.strip().strip(STRIP_CHARS).rstrip(".,;:")
    return item


def span_members(text: str, rel: str, spec: dict) -> list[tuple[int, list[str]]]:
    """Members of each span the spec selects: [(line, members), ...]. Raises
    Finding when the START anchor is missing or ambiguous, or an END anchor
    is missing."""
    starts = list(re.finditer(spec["start"], text))
    label = spec.get("label", "source")
    if not starts:
        raise Finding(rel, 1, f"anchor not found: update the registry ({label}: start"
                              f" /{spec['start']}/)")
    if len(starts) > 1 and not spec.get("all"):
        raise Finding(rel, _line_of(text, starts[1].start()),
                      f"anchor matches {len(starts)} times: update the registry"
                      f" ({label}: start /{spec['start']}/)")
    end_re = re.compile(spec["end"])
    out: list[tuple[int, list[str]]] = []
    for s in starts:
        e = end_re.search(text, s.end())
        if e is None:
            raise Finding(rel, _line_of(text, s.start()),
                          f"anchor not found: update the registry ({label}: end"
                          f" /{spec['end']}/)")
        raw = text[s.end():e.start()]
        if spec.get("item_re"):
            items = [g if isinstance(g, str) else g[0]
                     for g in re.findall(spec["item_re"], raw)]
        else:
            flat = re.sub(r"\n[ \t]*(?:#+|//+)?", " ", raw)
            items = re.split(spec.get("split", DEFAULT_SPLIT), flat)
        ignore = DEFAULT_IGNORE | frozenset(spec.get("ignore", ()))
        expand = spec.get("expand", {})
        members: list[str] = []
        for it in items:
            it = re.sub(r"\s+", " ", it).strip().strip("`\"'").rstrip(".,;:")
            if it not in expand:
                it = _clean(it)
            if not it or it in ignore:
                continue
            for x in expand.get(it, (it,)):
                members.append(spec["template"].format(x=x) if "template" in spec else x)
        out.append((_line_of(text, s.start()), members))
    return out


def read_source(root: pathlib.Path, src: dict) -> tuple[int, list[str]]:
    """(line, members) of a registered source."""
    rel = src["path"]
    text = _read(root, rel)
    kind = src["kind"]
    if kind == "span":
        found, = span_members(text, rel, src)
        return found
    name = src["name"]
    if kind in ("bash-array", "bash-words"):
        read = bash_set if kind == "bash-array" else bash_words
        lines = bash_definitions(text).get(name)
        found = {name: read(name, lines, rel)} if lines else {}
    elif kind == "ts-array":
        found = {}
        declarations = ts_declarations(text).get(name)
        if declarations:
            line, members, read_only = ts_set(name, declarations, text, rel)
            if not read_only:
                raise Finding(rel, line, f"registered set {name} is not declared"
                              " read-only: use `as const`, a `readonly` type,"
                              " `ReadonlySet` or `Object.freeze`")
            found[name] = (line, members)
    else:
        found = py_constants(text, rel)
    if name not in found:
        raise Finding(rel, 1, f"source constant {name} not found ({kind}):"
                              " update the registry")
    line, members = found[name]
    if members is None:
        raise Finding(rel, line, f"registered set {name} is built at runtime (line"
                                 f" {line}): the extractor cannot see its members")
    if "field" in src:
        members = [m.split(src.get("sep", "|"))[src["field"]] for m in members]
    return line, members


# --- Discovery ------------------------------------------------------------------

def population(root: pathlib.Path) -> dict[str, str]:
    """Repo-relative path -> shape family ("py", "bash", "ts") of every file
    in the discovery population that exists under `root`."""
    out: dict[str, str] = {}
    for fam, globs in (("py", PY_GLOBS), ("bash", BASH_GLOBS)):
        for g in globs:
            for p in glob.glob(str(root / g), recursive=True):
                if os.path.isfile(p):
                    out[os.path.relpath(p, root)] = fam
    for rel in TS_FILES:
        if (root / rel).is_file():
            out[rel] = "ts"
    return out


def is_set_constant(name: str, members: list[str] | None) -> bool:
    """The discovery rule: an UPPERCASE name whose value is known from the
    file alone, a non-empty collection literal of plain strings that is
    neither an argument list nor a pattern table."""
    return bool(RE_SET_NAME.match(name)) and bool(members) \
        and _disqualified(members) is None


def discover(root: pathlib.Path) -> dict[str, int]:
    """`<path>::<NAME>` -> line of every set constant in the population.
    Word strings are never discovered; only `read_source` reads them."""
    out: dict[str, int] = {}
    for rel, fam in sorted(population(root).items()):
        text = _read(root, rel)
        if fam == "py":
            found = py_constants(text, rel)
        elif fam == "ts":
            found = ts_arrays(text, rel)
        else:
            found = bash_sets(text, rel)
        for name, (line, members) in found.items():
            if is_set_constant(name, members):
                out[f"{rel}::{name}"] = line
    return out


def list_paths(root: pathlib.Path) -> list[str]:
    """Every repo-relative path the check reads."""
    paths = set(population(root))
    for entry in REGISTRY:
        paths.add(entry["source"]["path"])
        paths.update(m["path"] for m in entry["mirrors"])
    return sorted(paths)


# --- The check ------------------------------------------------------------------

def check(root: pathlib.Path, real_tree: bool, verbose: bool) -> int:
    findings: list[str] = []
    registered = {f"{e['source']['path']}::{e['source'].get('name')}" for e in REGISTRY}
    n_mirrors = 0

    def add(path: str, line: int, reason: str) -> None:
        findings.append(f"{path}:{line} -> {reason}")

    for entry in REGISTRY:
        name = entry["set"]
        try:
            sline, src_members = read_source(root, entry["source"])
        except Finding as f:
            add(f.path, f.line, f"{name}: {f.reason}")
            continue
        src = set(src_members)
        if verbose:
            print(f"SET {name}: {entry['source']['path']}:{sline} ({len(src)} members)")
        for mirror in entry["mirrors"]:
            n_mirrors += 1
            rel = mirror["path"]
            try:
                spans = span_members(_read(root, rel), rel, mirror)
            except Finding as f:
                add(f.path, f.line, f"{name}: {f.reason}")
                continue
            for mline, mm in spans:
                got = set(mm)
                missing = sorted(src - got)
                extra = sorted(got - src)
                if verbose:
                    state = "agrees" if not (missing or extra) else "DISAGREES"
                    print(f"  MIRROR {mirror['label']}: {rel}:{mline} ({len(got)} members) {state}")
                where = f"{name} ({entry['source']['path']}:{sline})"
                if missing:
                    add(rel, mline, f"{where} has {', '.join(missing)}; the mirror"
                                    f" '{mirror['label']}' does not list it")
                if extra:
                    add(rel, mline, f"the mirror '{mirror['label']}' lists"
                                    f" {', '.join(extra)}; {where} does not have it")

    found = discover(root)
    for key, line in sorted(found.items()):
        path, cname = key.split("::", 1)
        if key in registered and key in LEDGER_UNMIRRORED:
            add(path, line, f"{cname} is both registered and in LEDGER_UNMIRRORED:"
                            " drop the ledger line")
        elif key not in registered and key not in LEDGER_UNMIRRORED:
            add(path, line, f"unclassified constant {cname}: register it and its"
                            " mirrors in REGISTRY, or add a LEDGER_UNMIRRORED line"
                            " with the factual reason no doc lists it completely")
    if real_tree:
        for key in sorted(set(LEDGER_UNMIRRORED) - set(found)):
            path, cname = key.split("::", 1)
            add(path, 1, f"stale LEDGER_UNMIRRORED entry: {cname} is no longer a"
                         " discovered constant; remove the ledger line")

    if findings:
        for f in findings:
            print(f)
        print(f"FAIL: {len(findings)} set-mirror finding(s)")
        return 1
    print(f"OK: {len(REGISTRY)} sets, {n_mirrors} mirrors agree;"
          f" {len(found)} constants classified")
    return 0


def main(argv: list[str]) -> int:
    """Entry point; returns the exit code."""
    if "-h" in argv or "--help" in argv:
        print(__doc__)
        return 0
    unknown = [a for a in argv if a not in ("--list", "--list-paths")]
    if unknown:
        print(f"error: unknown argument {unknown[0]} (see --help)", file=sys.stderr)
        return 2
    override = os.environ.get("SET_MIRRORS_ROOT")
    root = pathlib.Path(override).resolve() if override else REPO_ROOT
    if not root.is_dir():
        print(f"error: SET_MIRRORS_ROOT {override} is not a directory", file=sys.stderr)
        return 2
    if "--list-paths" in argv:
        for p in list_paths(root):
            print(p)
        return 0
    try:
        return check(root, real_tree=not override, verbose="--list" in argv)
    except SetupError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
