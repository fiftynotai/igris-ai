---
name: audit
tier: opt-in
description: Codebase audit - 8 audit types for quality, security, architecture, and process analysis
disable-model-invocation: false
allowed-tools:
  - Read
  - Grep
  - Glob
  - Bash
  - Agent
  - mcp__igris-brain__igris_brief_create
triggers:
  - "AUDIT"
  - "INQUISITOR"
  - "audit code_quality"
  - "audit bugs"
  - "audit standards"
  - "audit process"
  - "audit dependencies"
  - "audit performance"
  - "audit architecture"
  - "audit security"
  - "audit full"
  - "run audit"
---

# Audit Skill

Comprehensive codebase audit workflow. Supports 8 audit types to detect quality, security, and architectural issues. Creates briefs for findings.

## Arguments

`$ARGUMENTS` selects the audit type:
- `code_quality` -> Technical debt detection (creates TD-XXX briefs)
- `bugs` -> Potential bug identification (creates BR-XXX briefs)
- `standards` -> Guideline compliance check (creates TD-XXX briefs)
- `process` -> Protocol and workflow compliance (creates PI-XXX briefs)
- `dependencies` -> Dependency update/CVE checking (creates DU-XXX briefs)
- `performance` -> Bottleneck identification (creates PF-XXX briefs)
- `architecture` -> Redundancy and dead code detection (creates AC-XXX briefs)
- `security` -> Vulnerabilities and trust boundaries, delegated to warden (creates BR-XXX briefs)
- `full` -> Run ALL 8 audit types
- Empty -> Ask user which audit type to run

## Audit Operations

| Operation | Brief Type | Purpose |
|-----------|-----------|---------|
| CODE_QUALITY_AUDIT | TD-XXX | Technical debt, code smells, maintainability |
| BUG_HUNT | BR-XXX | Potential bugs, logic errors, edge cases |
| STANDARDS_COMPLIANCE_CHECK | TD-XXX | Verify code follows coding_guidelines.md |
| PROCESS_AUDIT | PI-XXX | Check if protocols and workflows are followed |
| DEPENDENCY_AUDIT | DU-XXX | Outdated deps, security vulnerabilities |
| PERFORMANCE_ANALYSIS | PF-XXX | Bottlenecks, inefficiencies, memory leaks |
| ARCHITECTURE_REVIEW | AC-XXX | Dead code, redundancy, layer violations |
| SECURITY_AUDIT | BR-XXX | Vulnerabilities, threat paths, trust boundaries (warden) |

## Workflow

### Step 1: Select Audit Scope
- Parse `$ARGUMENTS` for audit type
- If `full`, run all 8 types sequentially
- Identify target files/directories

### Step 2: Execute Audit
For every type except `security`:
- Scan codebase for issues matching audit type
- Check against coding_guidelines.md standards
- Identify specific file:line locations
- Categorize findings by severity

### Step 2a: Security Audit
For `security`, also as part of `full`, do not judge the code yourself. **Delegate to the warden role** using your Agent tool:

```
Agent tool call:
- subagent_type: "warden"
- description: "Security audit of {scope}"
- prompt: |
    Security audit. This is not the review of a change: there is no diff, brief,
    plan or review worktree. Keep the shell to read-only git and search commands.
    Project root: {absolute path}
    Commit: {output of git rev-parse HEAD}, plus uncommitted files if any
    Scope: {files or directories}
    Project security rules: {what its context docs say about security, or none}
    Secret scan: {output of its secret scanner, run with values redacted (gitleaks: --redact), or "not run"}
    Judge only Security, item 2 of "What to judge".
    First name the entry points, the assets and the trust boundaries in scope.
    Then follow untrusted input from each entry point.
    Under Blocking, tag each finding `mechanism` and give: severity (Critical,
    High, Medium or Low, from impact and likelihood), file:line, the exploit
    path step by step, the fix. A weakness without an exploit path goes under
    Non-blocking; say that you found none.
    R1, R4 and every checklist item but Security are N/A.
    REJECT means there is at least one finding, APPROVE means there is none.
    Describe exploits; do not run them. Never print the value of a secret: give
    its kind and file:line.
    First line of your report is the verdict.
```

The verdict only says whether there are findings. Without a listed verdict the audit did not finish: say so and report nothing as clean. Read each Critical and High finding at its file:line before you create a brief for it. Then go on with Step 3, with the exploit path in **Issue**.

### Step 3: Generate Report
- Summarize findings with severity counts
- List each finding with file:line reference
- Suggest fixes for each finding
- Recommend brief type and priority

### Step 4: Create Briefs
- For Critical/High findings, create via `igris_brief_create` MCP tool, fallback to cache write at `~/.igris/projects/{project}/briefs/`
- If a create is answered `Refused: brief id collision` (TD-395), another session took that id and nothing was written — re-mint on the id the refusal names and call again. That is not an MCP failure, so do not take the cache fallback.
- Use appropriate brief type (TD/BR/PI/DU/PF/AC)
- Set priority based on severity

## Output Format

```markdown
# Audit Report: {AUDIT_TYPE}

**Date:** {YYYY-MM-DD}
**Scope:** {files/directories audited}

## Summary

| Severity | Count |
|----------|-------|
| Critical | {n} |
| High     | {n} |
| Medium   | {n} |
| Low      | {n} |

## Findings

### Critical
#### {Finding Title}
- **File:** {path}:{line}
- **Issue:** {description}
- **Fix:** {suggested fix}
- **Brief:** {TYPE}-XXX (created)

### High
#### {Finding Title}
- **File:** {path}:{line}
- **Issue:** {description}
- **Fix:** {suggested fix}

### Medium
[...]

## Recommended Briefs

| Type | Title | Priority | Effort |
|------|-------|----------|--------|
| TD-XXX | {title} | P1 | S |
| BR-XXX | {title} | P0 | M |
```

## Constraints

1. **NEVER modify code** - Analysis and reporting only
2. **ALWAYS include file:line** - Be specific about locations
3. **ALWAYS suggest brief type** - Enable tracking of findings
4. **ALWAYS prioritize findings** - Critical first
5. **ALWAYS be actionable** - Suggest concrete fixes
6. **Build-state from the canonical source, NEVER plan docs (#811)** - Any finding about whether work is built (gaps, dead code, "is X done?") reads the canonical `brief_status.status` (via `igris_brief_dashboard`/`igris_brief_list`) and verifies against git log + on-disk artifacts. Plan docs describe pre-build INTENT and read as "unbuilt" forever — never infer build-state from them. Scope: this governs only the SOURCE OF TRUTH for build-state; it does NOT discourage reading plan docs — plans remain a valid input for design, intent, approach, and rationale, so read them freely for their content. The rule forbids only inferring *whether* a brief is built from a plan. See `docs/architecture/brief-state-source-of-truth.md`.
