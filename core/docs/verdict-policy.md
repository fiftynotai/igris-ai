# Verdict policy

What to do with a reviewer's findings. `/do` and `/hunt` both follow this file.

"Reviewer" is sentinel (tests the change) or warden (reads the change). "You" is the session that runs the brief.

## 1. Read the tags

The reviewer tags each finding that blocks. You never change a tag to a lighter one and never drop a finding. If you think a finding is wrong, show the operator the finding and your evidence, and let the operator decide.

| Tag | Meaning |
|---|---|
| `mechanism` | Behavior or security is wrong, or code or a test must change |
| `behavior-claim` | A sentence says that the system does something it does not do |
| `record`, point | A wrong count, date, reference or figure about this change, in one place |
| `record`, class | The same, but it can occur in many places; the reviewer gives a search pattern |

- Sentinel writes `claim` for the last three, and is asked for a second tag, `behavior-claim` or `record`. If that is missing or in doubt, it is `behavior-claim`.
- A tagged finding blocks, also under PASS or APPROVE: treat that review as FAIL or REJECT. Untagged findings need no fix when they come with a pass, or when the reviewer calls them not blocking.
- A blocking finding without a tag is `mechanism`. A FAIL, REJECT or APPROVE-WITH-EDITS that names no finding is no verdict.
- If a `record` finding does not say point or class, a search pattern makes it a class; without one it is a point.
- With several findings, treat each by its own tag and fix them all in one round.

## 2. Fix

Before you change a file, count the round (section 4) and take the first snapshot (section 3). If a finding shows that a ticked criterion is not met, untick it; tick it again, with a new evidence row in place of the old one, when the fix proves it.

| Tag | Fix | Proof before the re-check |
|---|---|---|
| `mechanism` | The cause, with a test that failed before the fix | The suites, run again |
| `behavior-claim` | The sentence if the code is right, else the code. Treat a code change as `mechanism`. | The command that shows the sentence is true now, and the suites |
| `record`, point | The reviewer's exact text, or delete the statement. Deleting is better. The old text must occur once at the place named. | `grep -nF` with one line of the old text: gone. With one line of the new text, if any: there. |
| `record`, class | In the repository root, `git grep -n --untracked` with the reviewer's pattern. It must find the place named, else the pattern is wrong. Fix every hit. Only history, or a test that looks for the old text, may keep it. | The same search with no hits, pasted. Leave out each file that keeps the text by name, as in `-- ':!CHANGELOG.md'`, and say why. |

Log one line for each fix. It starts `EVIDENCE: edit`, then the file, the command and the exit code. If a `record` edit cannot be made as written, treat it as `mechanism`.

`mechanism` and `behavior-claim` findings are never accepted as a known rest or moved to a later brief.

## 3. Re-check

Every round ends with a narrow re-check, also when only `record` edits were made. Use a fresh reviewer, a new review worktree with every file of the brief, and this added to the usual text:

`Narrow re-check. Review only this fix and what it touches. Earlier findings: [word for word]. The fix: [diff].`

- The role that found it checks it.
- If anything but a `record` edit changed after warden's last review, warden checks that change too.
- A new finding in a re-check follows this file from the top.

To get the diff of only the fix, run this in the repository root before you start fixing, with every file that you have changed, and keep the id that it prints:

```bash
i="$(mktemp -u "${TMPDIR:-/tmp}/snap.XXXXXX")"
GIT_INDEX_FILE="$i" git read-tree HEAD &&
GIT_INDEX_FILE="$i" git update-index --add --remove -- <path>... &&
GIT_INDEX_FILE="$i" git write-tree
rm -f "$i"
```

Run it again after the fix, with every file that you have changed by then. `git diff <first id> <second id> -- <path>...` is the fix. No id, or an empty diff although you changed a file: a path or the folder was wrong. An edit to the brief or the plan is not in this diff: quote its old and new text. Your own index is not touched.

## 4. Count

The brief's `## Workflow State` holds both counts on one line. Add the line, with both at 0, if the brief has none:

`**Retry Count:** testing 0, review 0`

- Before each round of fixes, add 1 to `testing` if sentinel has a blocking finding and 1 to `review` if warden has one.
- Limits: 3 for testing, 2 for review. If a count is already at its limit and that reviewer has a blocking finding again, do not fix: set phase BLOCKED, show the findings and stop. The operator decides what happens next.
- A resumed brief keeps its counts. When the operator lets a BLOCKED brief go on, both start at 0. A single number from an older brief counts for both.
- A review that gave no verdict, or that failed because something outside it changed, is not a round of fixes.

## 5. Record

The event for each review holds every finding of that round in `error_message`, word for word, with tag and file:line. That includes findings that do not block, and findings that came with a pass.
