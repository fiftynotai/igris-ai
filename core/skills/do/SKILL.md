---
name: do
tier: essential
description: "Implement, fix or build a brief, or start working on one: build, review, merge. Usage: /do FR-008"
disable-model-invocation: false
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - Grep
  - Glob
  - Agent
  - mcp__igris-brain__igris_brief_get
  - mcp__igris-brain__igris_brief_update
  - mcp__igris-brain__igris_brief_claim
  - mcp__igris-brain__igris_brief_release
  - mcp__igris-brain__igris_agent_event
triggers:
  - "implement"
  - "implement brief"
  - "fix brief"
  - "build brief"
  - "start working on"
---

# DO - Build one brief, have it reviewed, merge it

`{S}` is `~/.igris/core/scripts`. The **review file** is `~/.igris/core/skills/do/review-and-land.md`. `/boot` gives `{project}` and `{instance_id}`; run it if you have none.

**Mark {PHASE}**: `igris_agent_event` with `instance_id`, `agent: orchestrator`, `event_type: start`, `phase`, `brief_id`, `model_requested: inherit:{your model id, no [..] suffix}`. Never send a stop.

**Enter {PHASE}**: `igris_brief_update` with `project`, `brief_id`, `phase`, then Mark it.

**Log**: add a row to the brief's `## Agent Log`: UTC time, `orchestrator` as the agent, no `|` inside a cell. **Store**: `igris_brief_update` with `project`, `brief_id`, `content`: the whole brief text, its `**Status:**` and `**Phase:**` lines as last set. Commit hooks read only what is stored.

**Ask**: let running agents finish. Log the question and the current phase, Store, Enter APPROVAL. Put one question, recommendation first. After the answer, before you touch a file: Log it, Store, Enter the earlier phase. In step 1, instead: stop the ceremony, ask, and start step 1 again with the answer.

## 1. Open
`igris ceremony start --name brief-open --skill do --project {project} --brief {ID} --instance-id {instance_id} 2>/dev/null || true`

1. `igris_brief_get` with `project`, `brief_id`. The brain does not answer: stop. No such brief: `/register` it first. Draft: Ask whether to shape it (`/shape {ID}`, recommended) or build it as it is. Other than Ready or In Progress: stop and say so.
2. `igris_brief_claim` with `project`, `brief_id`, `instance_id`. Held by another session, or In Progress already: go on with part 6 of the review file, not with 3.
3. `igris_brief_update` with `project`, `brief_id`, `status: In Progress`, `phase: BUILDING`.
4. `igris instance state --project {project} --instance-id {instance_id} --current-brief {ID} --current-phase {phase} --current-task "do" --lease-minutes 120`. No `igris` command: say the commit guard is off.
5. Set `**Active Brief:** {ID}` in `~/.igris/projects/{project}/session/instances/{instance_id}.md`.

Then, and also when you stop early: `igris ceremony stop --name brief-open --skill do --project {project} --brief {ID} --instance-id {instance_id} 2>/dev/null || true`

Mark the phase that is set.

## 2. Check the premise
Use the plan that the brief names. Without one, add `## Plan`, at most 8 lines: Premise (file:line), Files, Approach, Verification, Out of scope. Add what is missing: `- [ ]` boxes for the criteria; `## Workflow State` with `**Phase:**` and `**Retry Count:** testing 0, review 0`; `## Agent Log` with `| Time | Agent | Event |`. Log `/do in <your folder>`. Store.

Ask, recommending `/hunt {ID}`, when you see now or later that:
- the premise is wrong: the problem is gone, the cause is another, or the fix needs other files or another approach (a moved line, or one more place for the same fix, is a note)
- the size is L or XL, or must go up
- it really releases or publishes, or changes how; or really changes a schema or runs a migration
- it touches login, permissions, secrets or untrusted input
- the brief or the operator asks for `/hunt`

On a yes, hand over (review file, part 7). Going lighter than asked is an Ask too.

## 3. Build
- Build it yourself. Use forger, with its own start and stop events, only for over 5 non-test files or 300 non-test lines, or for 3 or more packages (`package` rows of the project's `surface_map.md`, if it has one).
- For each behavior change: a test that fails before it (never `git stash`) and passes with it, and a control: a nearby case that must not change.
- Search the whole tree for each pattern you changed. Fix or list every place.
- Run once each suite that covers a changed path (the project's docs name them), lint and type checks. If one fails, try it without your change, in a temporary `git worktree`; log a failure that is there too.

## 4. Record, before any review
- Tick each criterion you can prove. Log `EVIDENCE: AC<n>`, the command, its exit code, a new test's failing run and the control; no reviewer, verdict or finding. Else: `- [~] **DEFERRED: <why>** -> <follow-up brief>`.
- Make every changelog, maintenance-table and context-doc edit now. Where `changelog.d/` has a `TARGETS` file, write a fragment.
- Store.

## 5. Review
Follow the review file from part 1, and `~/.igris/core/docs/verdict-policy.md` for findings. Two exceptions, solo and `--no-review`, are in part 4.

## 6. Close
1. Enter COMMITTING. Write the message to a temporary file, its last line `closes #{ID}`. Run `IGRIS_INSTANCE_ID={instance_id} bash {S}/scoped_commit.sh -F <file> -- <path>...` with every file you changed. Never stage by hand. If a hook refuses, fix what it names; after a fix to a reviewed file go back to 5.
2. `bash {S}/land_commit.sh <new commit>` merges it into the local integration branch. Exit 0 only; else review file, part 5.
3. Mark COMPLETE with `result: merged <new commit>`.
4. Once: `igris_brief_update` with `project`, `brief_id`, the final `content` (Status Done, Phase COMPLETE), `status: Done`, `phase: COMPLETE`. Never write the brief again.
5. `igris_brief_release` with `project`, `brief_id`, `instance_id`. Run 1.4 again with `--current-brief "" --current-phase COMPLETE`; Active Brief `None`.
6. With a remote and your own session branch, push it and start CI as the project's docs say. If they do not say how, or it does not start, say so. Red CI: review file, part 5. Then do the plan's after-merge steps. Pushing the integration branch or a tag, or by force, needs a yes.
