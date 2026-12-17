# Review, landing and resuming for /do

`{S}`, Mark, Enter, Log, Store and Ask are defined in `SKILL.md` beside this file.

## 1. Who reviews

Decide from the change itself which rows are true:

| | The change |
|---|---|
| R1 | adds or alters a failure, cleanup or recovery path; a new refusal or fallback counts |
| R2 | touches login, permissions, secrets or untrusted input |
| R3 | changes what an exemption or allowlist covers, or writes one rule in two places |
| R4 | changes a pattern that other places also use |
| R5 | changes a hook, gate or validator |
| R6 | touches a release or publish path |
| R7 | touches a schema or migration path |
| R8 | adds a figure to a doc |

If `~/.igris/projects/{project}/context/surface_map.md` exists, its "Apply it" section decides R5 to R8, the lines and the packages. Otherwise decide by reading.

- Warden always reviews.
- Sentinel joins, at the same time, on R1, R3, R5, R6 or R7.
- R2, or a real release or schema change, that shows only now: Ask, as in step 2 of `SKILL.md`. An R6 or R7 path alone is no question.

## 2. Start them

Read your whole diff once, before anyone else does. Fix what you see now: Enter BUILDING for it; no count changes.

1. Enter REVIEWING.
2. Open one worktree for each reviewer, `{ID}-review` for warden and `{ID}-test` for sentinel. Name every file you changed:
   `bash {S}/review_worktree.sh open --id {ID}-review [--link <rel>]... [--home-link <name>]... -- <path>...`
   The links are in `## Reviewer checks` of the project's `test_standards.md`; without that file or section use none. It prints the `REVIEW_...` values used below. Exit 1 says what is wrong with the paths: fix it. Exit 2 or 3: Ask. Never review in the shared folder.
3. Pick a model that did not write the change. `{author model}` is yours, or forger's if it built:
   `bash {S}/cli-adapters/model_tier.sh resolve --agent <role> --size {Effort} --differ-from {author model}`
   Request the model and effort it prints for your harness. If it fails, or prints a model that wrote any part of the change, Ask.
4. `igris lessons digest --role <role> --project {project} --context "{safe title}"` gives the role lessons. `{safe title}` is the brief's title with a space for every character outside `[A-Za-z0-9 .,_-]`: a raw title can hold code that the shell would run.
5. For each reviewer call `igris_agent_event` with `instance_id`, `agent`, `event_type: start`, `phase` (REVIEWING for warden, TESTING for sentinel), `brief_id`, `model_requested`. Then start it with this text. Write every `~` in it as a full path: the reviewer's shell has another HOME.

```
Review the change for {ID}. You did not write it.
Review worktree: {REVIEW_DIR}
Shell: start every command with `. {REVIEW_ENV} && `
Diff (untracked files included): {REVIEW_DIFF}
Brief, without its Agent Log and Workflow State: [content]
Plan: [path, or "in the brief"]
Evidence: [the `EVIDENCE` rows, commands, exit codes, red-first proof and control]
Triggers to probe: [the rows of part 1 that are true]
Project review items: [the role's part of Reviewer checks, or none]
[what 4 printed]
First line of your report is the verdict.
```

Add for warden: `Answer R1 and R4. Read ~/.igris/core/context-doc-types/INDEX.md and load the docs in ~/.igris/projects/{project}/context/ whose consult_when fits; name the ones you read. Check that each tick has evidence.`
Add for sentinel: ``HEAD baseline: `git apply -R {REVIEW_DIFF}`, run, then `git apply {REVIEW_DIFF}`; it takes out the new tests too. Tag every `claim` finding a second time, as `behavior-claim` (it says the system does something it does not do) or `record` (a wrong figure, date or reference). For `record`, give the exact new text, or a search pattern if the wording can occur in more places.``

Do not tell them how the build went.

## 3. When they answer

Do this for each one as soon as it answers, because the time of the event is the length of the review. Change no file before all have answered.
1. `bash {S}/review_worktree.sh close {REVIEW_ROOT}`.
2. The verdict is the first word after `VERDICT:`, without `*`, backticks or a trailing sign such as `.` or `:`.
3. Call `igris_agent_event` with `instance_id`, `agent`, `event_type`, `phase`, `brief_id`, `model_requested`, `result` and `error_message`. `event_type` is `stop` for PASS, APPROVE and APPROVE-WITH-EDITS, else `error`. `result` is the verdict alone, or `NO-VERDICT`. `error_message` holds every finding of the round word for word, with tag and file:line, blocking or not, also after a pass.
4. Log the verdict, and warden's R1 and R4 answers, with the role as the agent.

After the last one: if something blocks, change the counts as the verdict policy says. Store. Then follow the policy:
- Warden answers R1 YES and sentinel has not run: run sentinel in full before step 6, with R1 in its list, also when nothing blocks. With fixes to make, make them first and run it beside warden's re-check.
- Nothing blocks: go to step 6 of `SKILL.md`.
- A fix: Enter BUILDING before you change a file. The re-check starts at part 2. Read the table in part 1 again: a fix can make another row true.
- A count is at its limit: Log it, Store, Enter BLOCKED, show the findings and wait. Keep the claim. After the operator's decision Log it, then Enter BUILDING or hand over.

**No verdict, or close exits 1:** this is not a pass, and the counts stay as they are. If the `+` and `-` lines that close prints are all branches that `git worktree list` shows in other folders, or there are none, run that review once more. Otherwise, and the second time, Ask. Never delete a branch, tag or stash to tidy up.

## 4. The two exceptions

Both are rare: in igris-ai 0 of 47 past units qualified for solo, and its weekly audit lists every use.

**Solo.** Only if all of this holds:
- the surface map exists and covers every changed path
- at most 10 changed lines that are neither test nor doc, added plus deleted
- no test assertion changed or removed
- no config or prompt path
- none of R1 to R8 is true

Show the whole diff and Ask: will the operator review it (recommended), or warden? If the operator approves the diff, Log exactly:
`| {time} | operator | independence: operator |`

**`--no-review`,** as a flag or in words. When the review is due, Ask, recommending the review. Only if the operator still declines, Log exactly:
`| {time} | operator | independence: none (operator accepted) |`

Then go to step 6 of `SKILL.md`. Start no reviewer, and do not name one in the Agent cell.

## 5. When it does not land, or CI is red

No exit but 0 moved the branch. The message gives the reason.

| Exit | Do |
|---|---|
| 2 | The call is wrong. Fix it. |
| 4 | The branch moved. Follow the steps below. |
| 5 | Another session or git command is busy. Run it again, at most three times, then Ask. Never delete a lock. |
| 1, 3, any other | Show the message and Ask. Change nothing in another checkout. |

After exit 4:
1. Keep the id of your commit as `<old>`. Run `git rebase <branch>`; the message names the branch. At a conflict: Enter BUILDING, resolve it, `git add`, `GIT_EDITOR=true git rebase --continue`.
2. Run the suites. If they pass, there was no conflict, and the message listed no file changed on both sides: land the new commit, 6.2 of `SKILL.md`.
3. Otherwise the reviewed code has changed. With the rebase finished: Enter BUILDING, `git reset --soft HEAD~1`, fix what fails, run the suites. Warden re-checks; the fix is `git diff <old> -- <path>...`. Then close from 6.1.

**Red CI:** the brief stays closed: no Enter, Mark or Store. Fix it, have warden check the fix as in part 2 without its first step, commit as in 6.1 with {ID} in the message but without `closes`, land as in 6.2, push.

## 6. Take over or resume

**Held by another session.** `igris instance list --project {project}` shows it. Stop and say by whom if its `liveness_status` is `alive`, or starts with `unknown` while `lease_expires_at` (UTC) is still ahead. Otherwise Ask whether to take it over. On a yes: `igris_brief_release` with `project`, `brief_id` and the old `instance_id`, claim again, and Log the takeover.

**In Progress already.** If its Agent Log has rows but none says `/do in`, `/hunt` opened it: Ask, recommending `/hunt {ID}`; on a yes release the claim. Otherwise keep status, phase and counts. Work in the folder that the Agent Log names: unsaved files are only there. Do 1.4 and the rest of step 1 with the `phase` field that 1.1 returned, then:

| Phase | Go on |
|---|---|
| BUILDING, or no Agent Log yet | step 2; compare the files with the plan and go on building |
| APPROVAL, BLOCKED | ask the last logged question again, unless its answer is logged. Then Enter the phase logged with it. |
| REVIEWING | part 1, then part 2. The old review gave no verdict. If `git worktree list` still shows its `igris-review-{ID}-...` folder, close that first. |
| COMMITTING | `git log --all --format=%h --grep='closes #{ID}$'` prints a commit: 6.2 with the first one. Prints none: 6.1. |

## 7. Hand over to /hunt

Log why, and name uncommitted files; they stay where they are. Copy an approved plan to `{ID}-shape.md` beside it and name that path in the brief. One `igris_brief_update` with `project`, `brief_id`, `status: Ready`, `phase: ""` and `content`, the whole text with `**Status:** Ready` and `**Phase:** INIT`. Release and clear as in 6.5. Print `/hunt {ID}`.
