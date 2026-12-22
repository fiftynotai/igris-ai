---
obligation: "An enumerated set and every header, doc or test that lists it agree member for member"
mechanism: gate
status: shipped
lives_in: "scripts/validate_set_mirrors.py"
summary: "TD-527 pre-commit validator, HARD-FAIL, in the igris-ai repo only (the pre-commit IGRIS_REPO_INTERNAL region). It compares each source set in its REGISTRY (a Python literal; a bash array, optionally one field of a pipe-separated record; a bash word string; a TypeScript const string array; or a delimited span of text) with every mirror registered as listing it completely, and fails when a member is on one side only, when a mirror anchor no longer matches, or when a registered set is unreadable as a literal, or a registered TypeScript set is not declared read-only (the compiler then refuses writes to it). It does not parse shell: from a bash file it reads sets on definition lines only (NAME= or NAME+= at the start of a line, after an optional declare, typeset, local, readonly or export). It is fail-closed over a named discovery population (scripts/validate_*.py; the bash files in scripts/*.sh, core/scripts, core/git-hooks and core/hooks; three named TS files): an UPPERCASE name there that it reads as a non-empty collection of plain strings, with no option-like or pattern-like member, must be registered or be in LEDGER_UNMIRRORED with a factual reason, and a stale ledger entry fails too. Bats twin test/validate_set_mirrors.test.bash (CI). Does NOT cover: sets outside the registry and the discovery population; a set consistent but wrong (dropped from code and every doc); semantic drift; a mirror outside its declared span or never registered; count claims; a bash set changed outside a definition line (read, unset, an assignment after a semicolon); a Python run-time write not listed in set-mirrors.md; a TypeScript write the compiler accepts (behind a cast or @ts-ignore, or through Object.assign); a write to a registered name from another file; other projects; --no-verify or a checkout without hooks."
---

# Set mirrors (TD-527)

A set of names that a header, doc or test also lists can lose a member on one
side unnoticed: when a member that no test plants, such as `bearer` in
`SECRET_LAST`, is dropped, the set's own suite
(`test/validate_skill_secret_handling.test.bash`) stays green on any bash.
TD-497's dry runs dropped `authorization` from `SECRET_LAST` while three docs
still listed it. Test S6 plants that member and expects `FAIL: 5`; the
validator then prints `FAIL: 4`, but S6's count line is a bare `[[ ]]`, which
bash 3.2 does not enforce in the middle of a test (TD-341), so the suite
stayed green on the Mac where it ran. With a reviewer instruction to diff the
members, 0 of 3 counted runs caught the drop; without it, 1 of 2 A/B runs on the
new prompt did. So the check is mechanical.

`scripts/validate_set_mirrors.py` runs in pre-commit when any path it reads
(`--list-paths`, the validator included) or `MAINTAINING.md` is staged: added,
modified, deleted, or renamed in either direction. A commit that removes or
renames the validator itself runs nothing, because the script is gone. It
hard-fails on:

- **a mismatch** — a registered mirror lacks a source member, or lists one
  the source lacks;
- **a stale anchor** — a mirror's start or end anchor no longer matches, or a
  registered source constant is gone ("update the registry");
- **an unreadable set** — a registered bash set that is not a literal
  list, a registered bash word string in another form, a registered TypeScript
  set that is not a literal array or not declared read-only, or a registered
  Python set that its own file writes in a form on list B (all below);
- **an unclassified constant** — a set constant in the discovery population
  that is neither registered nor ledgered;
- **a stale ledger entry** — a `LEDGER_UNMIRRORED` line whose constant is
  gone, or a constant both registered and ledgered.

## What counts as a set constant

For discovery, a set constant is an UPPERCASE name that the check reads as a
non-empty collection of plain strings: a Python literal, a bash set or a
TypeScript `const` array. Lowercase names, a collection with an option-like
member (an argument list), one with a pattern-like member (a pattern table) and
scalar word strings are ordinary values, not sets. Word strings are a shape for
registered sources only.

## What is read from a bash file

The check does not parse shell. A **definition line** starts, after blanks, with
an optional `declare`, `typeset`, `local`, `readonly` or `export` and its
`-flags`, then `NAME=` or `NAME+=`. Sets and word strings are read from these
lines and the lists they open, from nothing else in the file.

A **bash set** is a name with exactly one `NAME=` definition line in the file,
which holds a non-empty literal list `( ... )`. Its members are that list plus
the list of every `NAME+=( ... )` definition line in the file; the check does
not ask whether or when a line runs. A list may run over several lines and hold
comments. Its members are plain words and quoted strings: none of
``$ ` \ * ? [ ] { } ~ ( < > ; & |`` may stand outside quotes, and no `$`,
backtick or backslash inside double quotes.

A name is **not a literal list** when it has a second `NAME=` definition line
(an empty `NAME=()` or a scalar `NAME=x` included), a `NAME+=` definition line
without a list, no `NAME=` definition line or an empty one, or a list that never
closes or holds anything else. Discovery skips such a name; a registered set
like that fails, with the line and the reason.

A **bash word string** is a name with exactly one definition line,
`NAME="a b c"`: one double-quoted run without `$`, backtick or backslash, and
nothing but a comment after it.

Two limits follow:

- A write to a bash set outside a definition line is not detected: `read`,
  `mapfile`, `for`, `unset`, `NAME[i]=`, or a `NAME=` after `;`, `&&`, `then` or
  `{`. A set defined there is not discovered.
- A line of the definition form inside a here-document or a multi-line string is
  read as a definition. Discovery can then ask for a ledger line, or a
  registered set can fail as defined twice. Add the ledger line or reword the
  text.

## What is read from a Python file

A **Python set** is a name whose first module-level definition is a non-empty
set, list, tuple or frozenset literal of strings or tuples of strings, optionally
inside `frozenset()`, `set()`, `tuple()`, `list()` or `sorted()`. Its members are
that literal plus every later module-level `NAME |= ...` or `NAME += ...`
statement with such a literal.

## What is read from a TypeScript file

The check does not parse TypeScript. A **declaration** of a name is any place in
the file's text, comments and strings included, where the name follows `const`,
`let` or `var`, or stands before `=` or `: type =`. A **TypeScript set** is an
UPPERCASE name with exactly one declaration, on a line that starts, after blanks
and an optional `export`, with `const NAME = [`. A type may follow the name, and
a line break, `Object.freeze(` or `new Set(` may stand before the `[`. The list
holds one or more plain strings (no backslash, no template string), commas
between them and comments. Only casts (`as` or `satisfies` with a type name, an optional
`readonly` and `[]`) and the closing `)` may stand between the list and the `;`.
Any other name is **not a literal array**: discovery skips it, and a registered
set like that fails, with the line and the reason.

The check does not look for writes to a TypeScript set. A registered one must be
**declared read-only**, or it fails: `as const` on an array, a type that starts
with `readonly`, `ReadonlyArray<` or `ReadonlySet<`, or `Object.freeze(` without
a type. The compiler (`npm run build` in `cli/`, which CI runs) then refuses a
write, also through a second name. It accepts one behind a cast or
`@ts-ignore`, and `Object.assign`, `Reflect.set` or a borrowed method
(`Array.prototype.push.call(NAME, ...)`).

One limit follows: a set whose only declaration stands in a comment or a string,
while its live value comes from an `import` or a destructuring, is read from
there.

## Run-time writes in Python (list B)

List B is the finite list of run-time writes the check detects in a Python set's
own file. A registered set that its file writes in a listed form fails as "built
at runtime"; discovery skips a constant that its file writes in a listed form.

- Any other binding of the module's `NAME`, at module level or under
  `global NAME` in a function or class: an assignment, `for`, `with ... as`,
  `except ... as`, `import`, `def`, `class`, a `match` capture or `del`.
  Python's own `symtable` decides this, so a function's local `NAME` is not a
  write.
- By the name alone, anywhere in the file: `NAME := ...`, an augmented
  assignment other than the ones read above, a store or `del` of `NAME[...]`,
  and `NAME.method` for one of the Python mutating methods: add, update, extend,
  append, insert, remove, discard, pop, popitem, clear, setdefault, sort,
  reverse, intersection_update, difference_update, symmetric_difference_update.
- A binding of the call around the literal (the file defines its own `sorted`).

Other forms are not detected, among them: a second name for the set, the set
passed to a function (`set.add(NAME, x)`, `bisect.insort(NAME, x)`,
`getattr(NAME, "add")(x)`), a dunder method such as `__ior__`, a write through
the module's namespace (`globals()`, `vars()`, `setattr`, `exec`), `import *` and
a write from another file.

The method list is a registered set of the validator itself, with this section
and the validator docstring as its mirrors.

## The registry and the ledger

`REGISTRY` and `LEDGER_UNMIRRORED` are explicit constants in the validator,
keyed on content (constant names, anchor regexes), never on line numbers. Only
mirrors that claim a complete list are registered; a deliberate subset or a
count is not a mirror. Editing a registered set or rewording a mirror's
anchored sentence updates the registry entry in the same commit. A new set
constant in the discovery scope is registered or ledgered with a factual
reason. Never ledger a pair to get a commit through.

The generated `INDEX.md` is not registered: its parity with these summaries is
`test/gen_enforcement_registry.test.bash`.
