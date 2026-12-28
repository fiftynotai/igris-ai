---
name: shape
tier: essential
description: "Discuss, shape or plan a brief before any code: decisions, plan, approval. Usage: /shape FR-008"
disable-model-invocation: false
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - Grep
  - Glob
  - mcp__igris-brain__igris_brief_get
  - mcp__igris-brain__igris_brief_update
  - mcp__igris-brain__igris_brief_claim
  - mcp__igris-brain__igris_brief_release
  - mcp__igris-brain__igris_brief_similar
  - mcp__igris-brain__igris_memory_recall
triggers:
  - "shape"
  - "discuss brief"
  - "plan brief"
---

# SHAPE - Decide and plan a brief, without code

The result is an approved plan. Write only the brief and files in the plan folder, `~/.igris/projects/{project}/plans/`. Change no project file and commit nothing. Never run `igris instance state` with `--current-brief`: nothing is being built. `/boot` gives `{project}` and `{instance_id}`: run it first if you have none.

When you ask, give your recommendation first and say what each choice costs. Use plain words. Put one question per message and wait for the answer.

Whenever you stop before step 7, for any reason, also release the claim if you hold it (7.1) and run the last line of this file.

## 0. Open
`igris ceremony start --name shape --project {project} --brief {ID} --instance-id {instance_id} 2>/dev/null || true`

1. `igris_brief_get` with `project`, `brief_id`. The brain does not answer: stop. No such brief, or only an idea: register it first with `/register`. Go on only with Draft, Ready, Backlog, Deferred or Blocked; otherwise stop and say why.
2. `igris_brief_claim` with `project`, `brief_id`, `instance_id`. Do not change the status. Held by another session: follow the paragraph of that name in part 6 of `~/.igris/core/skills/do/review-and-land.md`.
3. If the plan that the brief names, or `{ID}-plan.md`, has a `## Decision Ledger`, go on from it. Do not ask an answered question again.

## 1. Look, without talking
- One `igris_memory_recall` with `project`, `context` (the title and the problem).
- One `igris_brief_similar` with `query`, `project`.
- Read the code that the brief names.
- `igris context-docs inventory --project {project} --json`, then read the docs that fit.

Report only what changes a decision.

## 2. Frame
At most 6 lines: the problem, what "done" looks like, what is out of scope, and whether the brief's premise is true, with file:line. Ask if this is the right problem. If the premise is wrong, recommend changing or parking the brief.

## 3. Decisions
Ask at most 5 questions in one round, first the ones that others depend on, and only those whose answer changes the plan. Settle the rest yourself and list them in the plan as assumptions.

After every answer, here and in steps 2, 4 and 6, add a row to `{ID}-plan.md` before you go on. "By" is the operator, or igris when the operator left it to you.

```markdown
## Decision Ledger
| # | Date | Checkpoint | Question | Options (rec.) | Decision | By | Reason |
|---|---|---|---|---|---|---|---|
```

## 4. Options
Only for a choice that shapes the design and is hard to undo: 2 or 3 options, what each costs, what it rules out, your pick. Skip this step when there is no such choice.

## 5. Plan
Complete `{ID}-plan.md` and keep its ledger:
- **Premise and approach:** the cause with file:line, and how the change solves it
- **Files and interfaces:** each file, what changes, and names that others will call
- **Out of scope**
- **Acceptance criteria:** `- [ ]` items that a command or a file can prove
- **Expected triggers:** which of R1 to R8 (the table in `~/.igris/core/skills/do/review-and-land.md`) will be true
- **One end-to-end check**
- **Route:** `/hunt`. `/do` only when the operator asks for it, and never for L and XL, a release, a schema change, or security work
- **Assumptions**
- **Decision Ledger**

Read it once more as the person who will build from it, and fix what is unclear.

## 6. Approval
Show the plan in a few lines with its path. Ask: approve, adjust, split or park?
- **Approve:** For the route `/hunt`, first copy the plan to `{ID}-shape.md` beside it and use that path, because `/hunt` writes `{ID}-plan.md` itself. Read the brief again. Then one `igris_brief_update` with `project`, `brief_id`, `status: Ready`, `effort` if the size changed, and `content`. It replaces the stored text, so send the whole brief text with these changes: the plan's criteria, `**Status:** Ready`, the new size, and the line `- **Plan:** <path> (approved {date}, route {route}; its Decision Ledger is settled)` under Metadata.
- **Adjust:** change the plan, add a ledger row, ask again.
- **Split:** name the parts and register each with `/register`. Then ask again for this one.
- **Park:** leave the status as it is and keep the plan file.

## 7. Hand over
1. `igris_brief_release` with `project`, `brief_id`, `instance_id`.
2. Print the next command, `/hunt {ID}` or `/do {ID}`, and recommend a new session for it. After Park, print none.

`igris ceremony stop --name shape --project {project} --brief {ID} --instance-id {instance_id} 2>/dev/null || true`
