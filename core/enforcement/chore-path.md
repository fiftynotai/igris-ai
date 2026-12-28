---
obligation: "A commit declared as a chore stays inside the project's list and 10 changed lines"
mechanism: gate
status: shipped
lives_in: "scripts/git-hooks/commit-msg"
summary: "FR-280 chore rule, section 1c of the commit-msg hook. A commit whose last paragraph holds a `Chore: <kind>` line, in a project whose commit before the change holds .igris-chores, is refused when it has a closing footer, is a merge, changes a path that is not on the list or is not a plain file, or changes more than 10 lines (a modified lockfile does not count). No bypass variable: remove the line. Does NOT cover: --no-verify, commits that never run commit-msg, whether the declared kind is true, and an amend with --reset-author or --date where ps cannot be read."
---

# Chores stay small (FR-280)

The rule itself is in `core/os/standards.md`, "Chores". This page says how it is
enforced.

## Mechanism

- **The list** is `.igris-chores` at the repository root; its header gives the
  format. The hook reads it from the commit before the change, so a commit
  cannot widen its own list. A chore can never change the list.
- **The count** is `git diff-index --cached --numstat` against that commit.
- **An amend** is measured against the parent of the commit it replaces. git
  does not tell the hook that it amends. The hook reads the arguments of the
  `git commit` process above it. When it cannot read that process, it compares
  the author date with HEAD's.
- **The comment character.** With another `core.commentChar` than `#`, the hook
  cannot know whether git will drop the lines that start with it. It reads the
  message with and without them, and either reading makes the commit a chore.
- **A failure refuses.** When git cannot list the change, the chore is refused.
- **There is no bypass variable.** The rule judges only a commit that asked for
  it, so removing the `Chore:` line is the way out.
- **Afterwards** nothing in an installed Igris lists chores;
  `git log --grep='^Chore:'` finds them. Only the igris-ai repository has a
  weekly audit (its `docs/reference/weekly-audit.md`, list 3), which shows each
  declared chore on its branch with paths and lines.

## What is not covered

- `git commit --no-verify`, and a checkout without the hooks.
- Commits that never run `commit-msg`: a plain cherry-pick or revert, and a
  rebase's picks, squash and fixup.
- Whether the change really is a typo, wording or formatting.
- An amend with `--reset-author` or `--date` while `ps` cannot be read. It is
  measured as a new commit, so the whole commit can be over the limit.
- An amend whose parent a shallow clone does not hold.
- A normal commit read as an amend, because its `-m` text holds ` --am`, or
  because `ps` cannot be read and it shares its author second with HEAD. What
  undoes HEAD's own change is then seen by neither the path check nor the line
  count, so a file that is not on the list can go through. When HEAD is the
  commit that added the list, nothing is checked. `-F <file>` avoids the first
  case.
- A project without a list, where the line is plain text.
- CI. For a modified lockfile the hook says that a green run is still owed.
  Nothing checks it.
