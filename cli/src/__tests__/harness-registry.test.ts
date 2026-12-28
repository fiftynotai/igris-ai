/**
 * FR-141/FR-142 loadout-verb tests — `igris loadout add|list|remove|update`.
 *
 * NOTE on the filename: this is `harness-registry.test.ts`, NOT
 * `registry.test.ts`. The latter is taken by the UNRELATED project-registry
 * SQLite module (`lib/loadout.ts`). This file tests the harness-overlay verb
 * at `verbs/loadout.ts`.
 *
 * FR-142 COPY-VENDOR MODE: `add` no longer references a live external path; it
 * COPIES the canonical files into a vendored dir and points `canonical.dir` at
 * that copy, recording a typed origin in `origins.json`. `update` re-vendors.
 * The tests therefore stage a REAL source file on disk for every add, assert the
 * vendored copy + the origins entry, and exercise the new `update` action.
 *
 * Boundary-mocking discipline (L-159 / L-173): we NEVER `vi.mock` the module
 * under test. Unit tests use the explicit `opts.overlayPath` / `opts.originsPath`
 * / `opts.vendorDir` seams over a real tmp dir; the integration test uses the
 * `IGRIS_BRAIN_DIR` env sandbox (the seam the REAL bash adapter reads) and runs
 * the actual `compile_harnesses.sh` / `validate_manifest` — no mocked merge.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * TD-344 — the SPAWN half of every subprocess bound in this file (TD-336's two
 * halves). These bodies are synchronous, so vitest cannot pre-empt them: only
 * `options.timeout` SIGTERMs a hung child; the per-test timeout is post-hoc.
 * Before TD-344 none of the 11 `execFileSync` / `spawnSync` sites carried one.
 *
 * MEASURED 2026-10-01 (darwin arm64, 8 cores), every site timed by a
 * throwaway `--require` wrapper during full-suite runs. At a 1-min load peak
 * of 36 (K=2 burners): worst single call 2304 ms (the add-skill overlay's
 * `compile --surface skills`), then 1587 ms (the FR-218 compile). At a peak
 * of 277 (K=6 burners): worst 5661 ms (the FR-218 compile), 3199 ms (the
 * add-skill compile), 2004 ms (the FR-218 drift check), 1334 / 1247 / 1151 ms
 * (the other compiles), 315 ms or less for every `validate_manifest` and the
 * `command -v python3` probe. Three more runs at peaks 151 / 223 / 191 put the
 * worst single call at 6336 ms (the FR-218 drift check, peak 223) and every
 * other call at or under 4794 ms. A 7_000 bound sat at 91% of that, so the
 * spawn half comes from the worst call measured at any load: 2x 6336, rounded
 * up to the next second = 13_000.
 */
const HR_SPAWN_TIMEOUT_MS = 13_000;

/**
 * TD-344 — the FR-218 test's own budget. It runs two of the heaviest spawns
 * (compile + drift check), so its worst observed duration was 12_651 ms in
 * sentinel's run at a 1-min peak of 127 — 84% of the suite's 15 s default
 * (3.5 s at peaks 30-48). 2x that, rounded up to the next 5 s = 30_000, which
 * also covers both spawn halves (2 x 13_000). Every other test here measured
 * at most 7_222 ms (48%) at any load, so none carries its own budget.
 */
const HR_FR218_TEST_TIMEOUT_MS = 30_000;
import {
  runLoadout,
  scopesOverlap,
  skillBlocksCollide,
  validateAgentEntry,
  validateMcpServersSurface,
  validateMcpServersSurfaceArray,
  validateHookSurface,
  validateHookSurfaceArray,
  validateOverlayShape,
  validateSkillsSurface,
  validateSkillsSurfaceArray,
} from "../verbs/loadout.js";
import {
  __resetHarnessDescriptorCacheForTests,
  loadHarnessDescriptor,
} from "../lib/harness-descriptor.js";
import type {
  GithubSpec,
  FetchedRepo,
  FetchRepoFn,
  ListReleasesFn,
} from "../lib/github-source.js";

const HERE = dirname(fileURLToPath(import.meta.url));
// cli/src/__tests__ -> repo root -> core/scripts/cli-adapters
const REPO_ROOT = resolve(HERE, "..", "..", "..");
const ADAPTER_DIR = join(REPO_ROOT, "core", "scripts", "cli-adapters");
const COMPILE_SH = join(ADAPTER_DIR, "compile_harnesses.sh");
const COMMON_SH = join(ADAPTER_DIR, "_common.sh");
const SCHEMA = join(ADAPTER_DIR, "manifest.schema.json");

let tmpRoot: string;
let overlayPath: string;
let originsPath: string;
let projectRoot: string;
let vendorBase: string;

/** Test-seam agent vendor-dir resolver: `<vendorBase>/<name>`. */
function vendorDir(name: string): string {
  return join(vendorBase, name);
}

/**
 * TD-191 test-seam skill vendor-dir resolver: `<vendorBase>/skills/<name>`.
 * Mirrors the L-517 layout (typed subfolder) so tests assert paths under
 * `<base>/skills/<name>/` without touching `~/.igris/loadout/`.
 */
function skillVendorDir(name: string): string {
  return join(vendorBase, "skills", name);
}

let prevClaudeDir: string | undefined;

beforeEach(() => {
  // It moves Claude's skill folder out of a fenced HOME (BR-124).
  prevClaudeDir = process.env.CLAUDE_CONFIG_DIR;
  delete process.env.CLAUDE_CONFIG_DIR;
  tmpRoot = mkdtempSync(join(tmpdir(), "igris-cli-harness-registry-"));
  overlayPath = join(tmpRoot, "overlay.json");
  originsPath = join(tmpRoot, "origins.json");
  vendorBase = join(tmpRoot, "loadout");
  projectRoot = join(tmpRoot, "proj");
  mkdirSync(projectRoot, { recursive: true });
  // Most add tests need a real unversioned source file at canon/x.md.
  mkdirSync(join(projectRoot, "canon"), { recursive: true });
  writeFileSync(join(projectRoot, "canon", "x.md"), "# x\nbody\n");
});

afterEach(() => {
  if (prevClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = prevClaudeDir;
  rmSync(tmpRoot, { recursive: true, force: true });
});

function readOverlayFile(): Record<string, unknown> {
  return JSON.parse(readFileSync(overlayPath, "utf-8")) as Record<
    string,
    unknown
  >;
}

function readOriginsFile(): Record<string, { type: string; dir: string; hash: string }> {
  return JSON.parse(readFileSync(originsPath, "utf-8")) as Record<
    string,
    { type: string; dir: string; hash: string }
  >;
}

/** A complete copy-mode add with the common test seams wired. */
function addOpts(extra: Record<string, unknown>): Parameters<typeof runLoadout>[0] {
  return {
    action: "add",
    projectRoot,
    overlayPath,
    originsPath,
    vendorDir,
    ...extra,
  } as Parameters<typeof runLoadout>[0];
}

// ---------------------------------------------------------------------------
// add (copy-vendor)
// ---------------------------------------------------------------------------

describe("loadout add", () => {
  it("copies the canonical into the vendored dir + records origin (layer=personal)", async () => {
    const code = await runLoadout(
      addOpts({
        name: "mycustom",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/mycustom.md"],
      }),
    );
    expect(code).toBe(0);
    expect(existsSync(overlayPath)).toBe(true);
    const overlay = readOverlayFile() as {
      version: number;
      agents: { name: string; layer: string; canonical: Record<string, unknown> }[];
    };
    expect(overlay.version).toBe(1);
    expect(overlay.agents).toHaveLength(1);
    expect(overlay.agents[0].name).toBe("mycustom");
    expect(overlay.agents[0].layer).toBe("personal");
    // canonical.dir points at the VENDORED copy (absolute), file preserved.
    expect(overlay.agents[0].canonical.dir).toBe(vendorDir("mycustom"));
    expect(overlay.agents[0].canonical.versioned).toBe(false);
    expect(overlay.agents[0].canonical.file).toBe("x.md");
    expect(validateOverlayShape(overlay)).toBeNull();

    // The vendored copy exists + is byte-equal to the source.
    const vendored = join(vendorDir("mycustom"), "x.md");
    expect(existsSync(vendored)).toBe(true);
    expect(readFileSync(vendored, "utf-8")).toBe(
      readFileSync(join(projectRoot, "canon", "x.md"), "utf-8"),
    );

    // origins.json records a typed path origin pointing at the SOURCE dir.
    // TD-191: keyspace is namespaced — agent entries land under `agent:<name>`.
    const origins = readOriginsFile();
    expect(origins["agent:mycustom"].type).toBe("path");
    expect(origins["agent:mycustom"].dir).toBe(join(projectRoot, "canon"));
    expect(origins["agent:mycustom"].hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("--versioned --glob persists the overlay shape; FR-156 vendors the WHOLE source tree (closes L-516)", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "v1.md"), "one\n");
    writeFileSync(join(projectRoot, "vcanon", "v2.md"), "two\n");
    writeFileSync(join(projectRoot, "vcanon", "skip.txt"), "nope\n");
    const code = await runLoadout(
      addOpts({
        name: "vagent",
        from: "vcanon",
        versioned: true,
        glob: "v*.md",
        targets: ["codex:.codex/agents/vagent.toml"],
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      agents: { canonical: Record<string, unknown> }[];
    };
    expect(overlay.agents[0].canonical.dir).toBe(vendorDir("vagent"));
    expect(overlay.agents[0].canonical.versioned).toBe(true);
    expect(overlay.agents[0].canonical.glob).toBe("v*.md");
    expect("file" in overlay.agents[0].canonical).toBe(false);
    // FR-156: tree vendor brings the WHOLE source dir minus the skip-list.
    // The overlay still records `glob: 'v*.md'` (consumed by
    // `assembleClaudeHarness`'s body-picker), but unrelated sibling files
    // are no longer dropped — that was the L-516 violation (loadout copy
    // was not self-sufficient when authors shipped sibling supporting
    // files like routing/ or archetypes/).
    expect(existsSync(join(vendorDir("vagent"), "v1.md"))).toBe(true);
    expect(existsSync(join(vendorDir("vagent"), "v2.md"))).toBe(true);
    expect(existsSync(join(vendorDir("vagent"), "skip.txt"))).toBe(true);
  });

  it("--versioned without --glob is a usage error (exit 2), no vendor dir", async () => {
    const code = await runLoadout(
      addOpts({
        name: "vagent",
        from: "vcanon",
        versioned: true,
        targets: ["codex:.codex/agents/vagent.toml"],
      }),
    );
    expect(code).toBe(2);
    expect(existsSync(overlayPath)).toBe(false);
    expect(existsSync(vendorDir("vagent"))).toBe(false);
  });

  it("--glob without --versioned is a usage error (exit 2), no vendor dir", async () => {
    const code = await runLoadout(
      addOpts({
        name: "agent",
        from: "canon/x.md",
        glob: "v*.md",
        targets: ["claude:.claude/agents/agent.md"],
      }),
    );
    expect(code).toBe(2);
    expect(existsSync(vendorDir("agent"))).toBe(false);
  });

  it("rejects a second add with an existing overlay name (intra-overlay dedupe)", async () => {
    await runLoadout(
      addOpts({
        name: "dup",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/dup.md"],
      }),
    );
    const before = readFileSync(overlayPath, "utf-8");
    const originsBefore = readFileSync(originsPath, "utf-8");
    writeFileSync(join(projectRoot, "canon", "y.md"), "# y\nother\n");
    const code = await runLoadout(
      addOpts({
        name: "dup",
        from: "canon/y.md",
        targets: ["claude:.claude/agents/dup2.md"],
      }),
    );
    expect(code).toBe(1);
    // Overlay + origins byte-unchanged; the first vendor not corrupted.
    expect(readFileSync(overlayPath, "utf-8")).toBe(before);
    expect(readFileSync(originsPath, "utf-8")).toBe(originsBefore);
    // The first vendored copy is intact (still x.md, not overwritten by y.md).
    expect(existsSync(join(vendorDir("dup"), "x.md"))).toBe(true);
    expect(existsSync(join(vendorDir("dup"), "y.md"))).toBe(false);
  });

  it("rejects a name colliding with a base (core) agent, no vendor/origin", async () => {
    writeFileSync(
      join(projectRoot, "harness-manifest.json"),
      JSON.stringify({
        version: 1,
        agents: [
          {
            name: "forger",
            canonical: { dir: "core/agents", versioned: false, file: "forger.md" },
            targets: [{ type: "claude", path: ".claude/agents/forger.md" }],
          },
        ],
      }),
    );
    const code = await runLoadout(
      addOpts({
        name: "forger",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/forger.md"],
      }),
    );
    expect(code).toBe(1);
    expect(existsSync(overlayPath)).toBe(false);
    // Collision is rejected BEFORE vendoring → no orphan copy, no origins entry.
    expect(existsSync(vendorDir("forger"))).toBe(false);
    expect(existsSync(originsPath)).toBe(false);
  });

  it("treats an absent base manifest as no base agents (no hard-fail)", async () => {
    const code = await runLoadout(
      addOpts({
        name: "nobase",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/nobase.md"],
        // no harness-manifest.json written
      }),
    );
    expect(code).toBe(0);
  });

  it("fails (exit 1) when the source file does not exist (nothing to copy)", async () => {
    const code = await runLoadout(
      addOpts({
        name: "ghostsrc",
        from: "canon/missing.md",
        targets: ["claude:.claude/agents/ghostsrc.md"],
      }),
    );
    expect(code).toBe(1);
    expect(existsSync(overlayPath)).toBe(false);
    expect(existsSync(vendorDir("ghostsrc"))).toBe(false);
  });

  it("requires <name>, --from, and --target (usage errors)", async () => {
    expect(
      await runLoadout(
        addOpts({ from: "canon/x.md", targets: ["claude:p"] }),
      ),
    ).toBe(2);
    expect(
      await runLoadout(addOpts({ name: "x", targets: ["claude:p"] })),
    ).toBe(2);
    expect(
      await runLoadout(addOpts({ name: "x", from: "canon/x.md" })),
    ).toBe(2);
  });

  // -------------------------------------------------------------------------
  // FR-151: harness-agnostic frontmatter.md sidecar vendor pickup
  // The vendor primitive picks up a co-located `frontmatter.md` next to the
  // canonical(s) and folds it into the content hash. See L-519, FR-151.
  // -------------------------------------------------------------------------

  it("FR-151/FR-158: --versioned with a frontmatter.claude.md sibling vendors BOTH", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(
      join(projectRoot, "vcanon", "system-prompt-v1.md"),
      "v1 body\n",
    );
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: vfront\n---\n",
    );
    const code = await runLoadout(
      addOpts({
        name: "vfront",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["claude:.claude/agents/vfront.md"],
      }),
    );
    expect(code).toBe(0);
    // BOTH files vendored.
    expect(existsSync(join(vendorDir("vfront"), "system-prompt-v1.md"))).toBe(
      true,
    );
    expect(existsSync(join(vendorDir("vfront"), "frontmatter.claude.md"))).toBe(true);
    // Glob is unchanged (frontmatter.md does NOT mutate the glob).
    const overlay = readOverlayFile() as {
      agents: { canonical: Record<string, unknown> }[];
    };
    expect(overlay.agents[0].canonical.glob).toBe("system-prompt-v*.md");
    // Hash includes the sidecar.
    const origins = readOriginsFile();
    expect(origins["agent:vfront"].hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("FR-151/FR-158: --versioned WITHOUT frontmatter.claude.md still works (backward-compat)", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(
      join(projectRoot, "vcanon", "system-prompt-v1.md"),
      "v1 body\n",
    );
    const code = await runLoadout(
      addOpts({
        name: "vplain",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["claude:.claude/agents/vplain.md"],
      }),
    );
    expect(code).toBe(0);
    // Only the canonical was vendored; no spurious frontmatter.md.
    expect(existsSync(join(vendorDir("vplain"), "system-prompt-v1.md"))).toBe(
      true,
    );
    expect(existsSync(join(vendorDir("vplain"), "frontmatter.claude.md"))).toBe(false);
  });

  it("FR-151/FR-158: unversioned with a frontmatter.claude.md sibling vendors BOTH", async () => {
    // Reuse the default canon/ dir (carries x.md from beforeEach).
    writeFileSync(
      join(projectRoot, "canon", "frontmatter.claude.md"),
      "---\nname: ufront\n---\n",
    );
    const code = await runLoadout(
      addOpts({
        name: "ufront",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/ufront.md"],
      }),
    );
    expect(code).toBe(0);
    expect(existsSync(join(vendorDir("ufront"), "x.md"))).toBe(true);
    expect(existsSync(join(vendorDir("ufront"), "frontmatter.claude.md"))).toBe(true);
  });

  it("FR-151/FR-158: --versioned glob double-match for frontmatter.claude.md vendors exactly once", async () => {
    // Glob `*.md` matches BOTH system-prompt-v1.md AND frontmatter.md; the
    // sidecar-pickup must not double-push. Final files[] has each name once.
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(
      join(projectRoot, "vcanon", "system-prompt-v1.md"),
      "v1\n",
    );
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "fm body\n",
    );
    const code = await runLoadout(
      addOpts({
        name: "vdouble",
        from: "vcanon",
        versioned: true,
        glob: "*.md",
        targets: ["claude:.claude/agents/vdouble.md"],
      }),
    );
    expect(code).toBe(0);
    // BOTH present; frontmatter.md appears exactly once (vendor-dir read).
    const vendored = readdirSync(vendorDir("vdouble"));
    const fmCount = vendored.filter((n) => n === "frontmatter.claude.md").length;
    expect(fmCount).toBe(1);
    expect(vendored).toContain("system-prompt-v1.md");
  });

  // -------------------------------------------------------------------------
  // FR-152: vendor-side α-assembly — produce `<vendoredDir>/harness.md` from
  // the FR-151 frontmatter.md sidecar + the canonical body. Claude + gemini
  // compile-time symlinks resolve to this ONE file. See L-519, FR-152.
  // -------------------------------------------------------------------------

  it("FR-152/FR-158: runAdd assembles harness.claude.md from frontmatter.claude.md + body", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(
      join(projectRoot, "vcanon", "system-prompt-v1.md"),
      "# DEMO\n\nbody line one\nbody line two\n",
    );
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: demo\ndescription: FR-152 α-assembly\n---\n",
    );
    const code = await runLoadout(
      addOpts({
        name: "demo",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["claude:.claude/agents/demo.md"],
      }),
    );
    expect(code).toBe(0);
    // harness.md exists in the vendored dir and starts with `---\n<fm>\n---\n`
    // followed by the body.
    const harnessPath = join(vendorDir("demo"), "harness.claude.md");
    expect(existsSync(harnessPath)).toBe(true);
    const harness = readFileSync(harnessPath, "utf-8");
    expect(harness.startsWith("---\nname: demo\ndescription: FR-152 α-assembly\n---\n")).toBe(
      true,
    );
    expect(harness).toContain("body line one");
    expect(harness).toContain("body line two");
  });

  it("FR-152/FR-158: assembly idempotency — re-add reproduces identical harness.claude.md bytes", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(
      join(projectRoot, "vcanon", "system-prompt-v1.md"),
      "body\n",
    );
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: idem\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "idem",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["claude:.claude/agents/idem.md"],
      }),
    );
    const harnessPath = join(vendorDir("idem"), "harness.claude.md");
    const first = readFileSync(harnessPath, "utf-8");
    // Remove the existing entry and re-add → same bytes.
    await runLoadout({
      action: "remove",
      name: "idem",
      overlayPath,
      originsPath,
      vendorDir,
    });
    await runLoadout(
      addOpts({
        name: "idem",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["claude:.claude/agents/idem.md"],
      }),
    );
    const second = readFileSync(harnessPath, "utf-8");
    expect(first).toBe(second);
  });

  it("FR-152: versioned assembly picks LATEST system-prompt-vN (sort -V semantics)", async () => {
    // v1.0 vs v1.10 vs v1.2 — `sort -V` orders v1.10 last. Assembly must pick
    // v1.10's content.
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.0.md"), "v1.0\n");
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.2.md"), "v1.2\n");
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.10.md"), "v1.10 latest body\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: ver\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "ver",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["claude:.claude/agents/ver.md"],
      }),
    );
    const harness = readFileSync(join(vendorDir("ver"), "harness.claude.md"), "utf-8");
    expect(harness).toContain("v1.10 latest body");
    expect(harness).not.toContain("v1.0\n");
    expect(harness).not.toContain("v1.2\n");
  });

  it("FR-152/FR-158: assembly is a no-op when frontmatter.claude.md is absent (back-compat)", async () => {
    // Personal agents added pre-FR-151 don't have a sidecar; the vendor must
    // not emit a half-assembled harness.md. The compile-side fallback in
    // compile_harnesses.sh handles those cases at compile time.
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(
      join(projectRoot, "vcanon", "system-prompt-v1.md"),
      "body without sidecar\n",
    );
    await runLoadout(
      addOpts({
        name: "nofm",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["claude:.claude/agents/nofm.md"],
      }),
    );
    expect(existsSync(join(vendorDir("nofm"), "harness.claude.md"))).toBe(false);
  });

  it("FR-152/FR-158: harness.claude.md is NOT folded into the origin hash (excluded from freshness)", async () => {
    // The hash is computed BEFORE assembly so re-running `update` with no
    // source change produces an unchanged hash. If harness.md were in the
    // hash, re-derivation would tickle a phantom freshness delta.
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), "body\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: hashed\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "hashed",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["claude:.claude/agents/hashed.md"],
      }),
    );
    const beforeHash = readOriginsFile()["agent:hashed"].hash;
    // `update` re-vendors + re-assembles; the hash MUST stay constant when
    // source bytes are unchanged.
    const upd = await runLoadout({
      action: "update",
      name: "hashed",
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
    });
    expect(upd).toBe(0);
    const afterHash = readOriginsFile()["agent:hashed"].hash;
    expect(afterHash).toBe(beforeHash);
  });

  // ---------------------------------------------------------------------------
  // FR-158: per-harness α-assembly — `assembleGeminiHarness` (auto-translate
  // OR honor operator-authored `frontmatter.gemini.md`).
  //
  // Tests exercise the FOUR primary contract guarantees:
  //   1. operator sidecar honored verbatim (no translation)
  //   2. auto-translate Claude → Gemini (kind: local + tool-name map; string,
  //      array, CSV `tools:` shapes)
  //   3. body-exception applied IDENTICALLY to both outputs (FR-144 parity)
  //   4. idempotency — re-add reproduces byte-identical `harness.gemini.md`
  // ---------------------------------------------------------------------------
  it("FR-158: runAdd assembles harness.gemini.md by auto-translating frontmatter.claude.md (string tools)", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), "body line 1\nbody line 2\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: gemstr\ndescription: gemini string-tools test\ntools: Read\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "gemstr",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["gemini:.gemini/agents/gemstr.md"],
      }),
    );
    const harnessPath = join(vendorDir("gemstr"), "harness.gemini.md");
    expect(existsSync(harnessPath)).toBe(true);
    const content = readFileSync(harnessPath, "utf-8");
    // Auto-translated: name+description verbatim, Read → read_file (list), kind: local injected
    expect(content).toContain("name: gemstr");
    expect(content).toContain("description: gemini string-tools test");
    expect(content).toContain("tools: [read_file]");
    expect(content).toContain("kind: local");
    expect(content).toContain("body line 1");
  });

  it("TD-229: auto-translate DROPS the Claude-only `memory` key (Gemini schema rejects it)", async () => {
    // Loadout agents may carry `memory: project` in their canonical
    // frontmatter (the core agents dropped it in TD-496 part 2). Gemini's
    // strict subagent schema rejects unknown keys with
    // "Unrecognized key(s) in object: 'memory'" → the agent fails to load
    // entirely. The translator must drop `memory` alongside model/temperature/
    // max_turns. Kept byte-for-byte in parity with the bash DROPS set.
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), "body\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: gemmem\ndescription: gemini memory-drop test\ntools: Read\nmemory: project\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "gemmem",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["gemini:.gemini/agents/gemmem.md"],
      }),
    );
    const content = readFileSync(join(vendorDir("gemmem"), "harness.gemini.md"), "utf-8");
    // `memory:` MUST NOT survive translation.
    expect(content).not.toMatch(/^memory:/m);
    // The rest of the frontmatter still translates correctly.
    expect(content).toContain("name: gemmem");
    expect(content).toContain("description: gemini memory-drop test");
    expect(content).toContain("tools: [read_file]");
    expect(content).toContain("kind: local");
  });

  it("TD-229: auto-translate maps Edit→replace and DROPS mcp__ tool tokens", async () => {
    // Gemini's edit tool is `replace` (not `edit_file`), and Claude's
    // `mcp__<server>__<tool>` token shape is rejected by Gemini's agent schema.
    // Both blocked core agents (forger/sage via Edit, mender via the mcp token).
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), "body\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: gemedit\ntools: Read, Edit, Bash, mcp__igris-brain__igris_error_lookup\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "gemedit",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["gemini:.gemini/agents/gemedit.md"],
      }),
    );
    const content = readFileSync(join(vendorDir("gemedit"), "harness.gemini.md"), "utf-8");
    expect(content).toContain("tools: [read_file, replace, run_shell_command]");
    expect(content).not.toContain("edit_file");
    expect(content).not.toContain("mcp__");
  });

  it("FR-158: auto-translate handles CSV tools (Read, Grep, Bash) and unknown passthrough", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), "body\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: gemcsv\ntools: Read, Grep, Bash, FakeFutureTool\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "gemcsv",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["gemini:.gemini/agents/gemcsv.md"],
      }),
    );
    const content = readFileSync(join(vendorDir("gemcsv"), "harness.gemini.md"), "utf-8");
    expect(content).toContain("tools: [read_file, grep_search, run_shell_command, FakeFutureTool]");
    expect(content).toContain("kind: local");
  });

  it("FR-158: auto-translate handles YAML flow-list tools ([Read, Grep])", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), "body\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: gemarr\ntools: [Read, Grep]\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "gemarr",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["gemini:.gemini/agents/gemarr.md"],
      }),
    );
    const content = readFileSync(join(vendorDir("gemarr"), "harness.gemini.md"), "utf-8");
    expect(content).toContain("tools: [read_file, grep_search]");
    expect(content).toContain("kind: local");
  });

  it("FR-158: operator-authored frontmatter.gemini.md sidecar is honored verbatim (no translation)", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), "body\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: gemov\ntools: Read\n---\n",
    );
    // Operator override — completely different shape, MUST be honored verbatim.
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.gemini.md"),
      "---\nname: gemov-overridden\nkind: local\ntools: [read_file, web_search]\ncustom_field: special\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "gemov",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["gemini:.gemini/agents/gemov.md"],
      }),
    );
    const content = readFileSync(join(vendorDir("gemov"), "harness.gemini.md"), "utf-8");
    // Operator-authored bytes preserved
    expect(content).toContain("name: gemov-overridden");
    expect(content).toContain("tools: [read_file, web_search]");
    expect(content).toContain("custom_field: special");
    // Crucially: the original Claude-shape (name: gemov + tools: Read) does NOT leak in
    expect(content).not.toContain("name: gemov\n");
    expect(content).not.toContain("tools: Read");
  });

  it("FR-158: assembleGeminiHarness no-ops when neither frontmatter sidecar is present (back-compat)", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "x.md"), "body without any sidecar\n");
    await runLoadout(
      addOpts({
        name: "gemnone",
        from: "vcanon/x.md",
        targets: ["claude:.claude/agents/gemnone.md"],
      }),
    );
    // Neither claude nor gemini sidecar → neither output exists
    expect(existsSync(join(vendorDir("gemnone"), "harness.claude.md"))).toBe(false);
    expect(existsSync(join(vendorDir("gemnone"), "harness.gemini.md"))).toBe(false);
  });

  it("FR-158: idempotency — re-update produces byte-identical harness.gemini.md", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), "body\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: gemidem\ntools: Read\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "gemidem",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["gemini:.gemini/agents/gemidem.md"],
      }),
    );
    const harnessPath = join(vendorDir("gemidem"), "harness.gemini.md");
    const first = readFileSync(harnessPath, "utf-8");
    await runLoadout({
      action: "update",
      name: "gemidem",
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
    });
    const second = readFileSync(harnessPath, "utf-8");
    expect(second).toBe(first);
  });

  it("FR-158: both harness.claude.md and harness.gemini.md materialize in the same vendor", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), "body\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: gemboth\ntools: Read\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "gemboth",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: [
          "claude:.claude/agents/gemboth.md",
          "gemini:.gemini/agents/gemboth.md",
        ],
      }),
    );
    expect(existsSync(join(vendorDir("gemboth"), "harness.claude.md"))).toBe(true);
    expect(existsSync(join(vendorDir("gemboth"), "harness.gemini.md"))).toBe(true);
    const claude = readFileSync(join(vendorDir("gemboth"), "harness.claude.md"), "utf-8");
    const gemini = readFileSync(join(vendorDir("gemboth"), "harness.gemini.md"), "utf-8");
    // Same body, different frontmatter
    expect(claude).toContain("tools: Read");
    expect(claude).not.toContain("kind: local");
    expect(gemini).toContain("tools: [read_file]");
    expect(gemini).toContain("kind: local");
  });

  it("FR-152: gemini agent target is accepted via parseTarget (no schema regression)", async () => {
    // A direct add with a gemini target succeeds and produces a valid overlay
    // entry. FR-151 already extended the type enum to include gemini for agent
    // targets; this exercises the path end-to-end.
    const code = await runLoadout(
      addOpts({
        name: "gem",
        from: "canon/x.md",
        targets: ["gemini:.gemini/agents/gem.md"],
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      agents: { name: string; targets: { type: string; path: string }[] }[];
    };
    expect(overlay.agents[0].targets[0]).toEqual({
      type: "gemini",
      path: ".gemini/agents/gem.md",
    });
  });

  // ---------------------------------------------------------------------------
  // FR-159: per-harness α-assembly — `assembleCodexHarness` (TS port of the
  // retired `sync_codex_agents.sh`). Emits `harness.codex.toml` (TOML, NOT MD)
  // with 3 keys: description, developer_instructions, name. Body-exception is
  // DELIBERATELY NOT applied (parity with retired bash script).
  // ---------------------------------------------------------------------------

  it("FR-159: runAdd assembles harness.codex.toml from frontmatter.claude.md + body", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(
      join(projectRoot, "vcanon", "system-prompt-v1.md"),
      "# DEMO\n\ncodex body line one\ncodex body line two\n",
    );
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: cdx\ndescription: FR-159 codex assembler\n---\n",
    );
    const code = await runLoadout(
      addOpts({
        name: "cdx",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["codex:.codex/agents/cdx.toml"],
      }),
    );
    expect(code).toBe(0);
    const tomlPath = join(vendorDir("cdx"), "harness.codex.toml");
    expect(existsSync(tomlPath)).toBe(true);
    const toml = readFileSync(tomlPath, "utf-8");
    // FR-159 marker (different from the retired bash script's marker).
    expect(toml.startsWith("# Generated by igris assembleCodexHarness (FR-159)\n")).toBe(true);
    // 3-key TOML shape (key order is load-bearing per TD-021 finding #2).
    expect(toml).toContain('description = "FR-159 codex assembler"');
    expect(toml).toContain('developer_instructions = """\n');
    expect(toml).toContain("codex body line one");
    expect(toml).toContain("codex body line two");
    expect(toml).toMatch(/"""\nname = "cdx"\n$/);
  });

  it("FR-159: assembly idempotency — re-add reproduces identical harness.codex.toml bytes", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), "body\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: cdxidem\ndescription: idempotency check\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "cdxidem",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["codex:.codex/agents/cdxidem.toml"],
      }),
    );
    const tomlPath = join(vendorDir("cdxidem"), "harness.codex.toml");
    const first = readFileSync(tomlPath, "utf-8");
    await runLoadout({
      action: "remove",
      name: "cdxidem",
      overlayPath,
      originsPath,
      vendorDir,
    });
    await runLoadout(
      addOpts({
        name: "cdxidem",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["codex:.codex/agents/cdxidem.toml"],
      }),
    );
    const second = readFileSync(tomlPath, "utf-8");
    expect(first).toBe(second);
  });

  it("FR-159: versioned assembly picks LATEST system-prompt-vN", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.0.md"), "v1.0\n");
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.2.md"), "v1.2\n");
    writeFileSync(
      join(projectRoot, "vcanon", "system-prompt-v1.10.md"),
      "v1.10 latest body\n",
    );
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: cdxver\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "cdxver",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["codex:.codex/agents/cdxver.toml"],
      }),
    );
    const toml = readFileSync(join(vendorDir("cdxver"), "harness.codex.toml"), "utf-8");
    expect(toml).toContain("v1.10 latest body");
    expect(toml).not.toContain("v1.0\n");
    expect(toml).not.toContain("v1.2\n");
  });

  it("FR-159: no-op when frontmatter.claude.md absent (back-compat)", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(
      join(projectRoot, "vcanon", "system-prompt-v1.md"),
      "body without sidecar\n",
    );
    await runLoadout(
      addOpts({
        name: "cdxnofm",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["codex:.codex/agents/cdxnofm.toml"],
      }),
    );
    // No sidecar → no codex .toml emitted (compile-side fallback handles
    // core agents at compile time, not at vendor time).
    expect(existsSync(join(vendorDir("cdxnofm"), "harness.codex.toml"))).toBe(false);
  });

  it("FR-159: harness.codex.toml is NOT folded into the origin hash", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), "body\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: cdxhash\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "cdxhash",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["codex:.codex/agents/cdxhash.toml"],
      }),
    );
    const beforeHash = readOriginsFile()["agent:cdxhash"].hash;
    const upd = await runLoadout({
      action: "update",
      name: "cdxhash",
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
    });
    expect(upd).toBe(0);
    const afterHash = readOriginsFile()["agent:cdxhash"].hash;
    expect(afterHash).toBe(beforeHash);
  });

  it("FR-159: all three harness.{claude,gemini,codex} materialize in the same vendor", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), "body\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: triple\ndescription: triple-harness fixture\ntools: Read\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "triple",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: [
          "claude:.claude/agents/triple.md",
          "gemini:.gemini/agents/triple.md",
          "codex:.codex/agents/triple.toml",
        ],
      }),
    );
    expect(existsSync(join(vendorDir("triple"), "harness.claude.md"))).toBe(true);
    expect(existsSync(join(vendorDir("triple"), "harness.gemini.md"))).toBe(true);
    expect(existsSync(join(vendorDir("triple"), "harness.codex.toml"))).toBe(true);
    const codex = readFileSync(join(vendorDir("triple"), "harness.codex.toml"), "utf-8");
    expect(codex).toContain('description = "triple-harness fixture"');
    expect(codex).toContain('name = "triple"');
  });

  it("FR-159 Decision 3: body-exception NOT applied to codex output (parity with retired bash)", async () => {
    // The body-exception sidecar IS applied to harness.claude.md. The bash
    // `sync_codex_agents.sh` (retired) deliberately did NOT apply it for
    // codex output — the drift verdict + L-519 §18.1 pairing depend on this.
    // `assembleCodexHarness` accepts the path for signature symmetry but
    // discards it.
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(
      join(projectRoot, "vcanon", "system-prompt-v1.md"),
      "intro\n\n## ANCHOR\n\nafter\n",
    );
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: cdxbx\n---\n",
    );
    const bxDir = join(tmpRoot, "brain", "loadout", "body-exceptions");
    mkdirSync(bxDir, { recursive: true });
    writeFileSync(
      join(bxDir, "cdxbx.json"),
      JSON.stringify({ anchor: "## ANCHOR", insert: ["EXCEPTION LINE INSERTED"] }) + "\n",
    );
    // The personal body-exception resolution path keys on the `bodyException`
    // option + IGRIS_BRAIN_DIR. We surface the bx via IGRIS_BRAIN_DIR so the
    // sidecar landed at brain/loadout/body-exceptions/cdxbx.json is found.
    const savedBrain = process.env.IGRIS_BRAIN_DIR;
    process.env.IGRIS_BRAIN_DIR = join(tmpRoot, "brain");
    try {
      await runLoadout(
        addOpts({
          name: "cdxbx",
          from: "vcanon",
          versioned: true,
          glob: "system-prompt-v*.md",
          bodyException: "cdxbx",
          targets: [
            "claude:.claude/agents/cdxbx.md",
            "codex:.codex/agents/cdxbx.toml",
          ],
        }),
      );
    } finally {
      if (savedBrain === undefined) {
        delete process.env.IGRIS_BRAIN_DIR;
      } else {
        process.env.IGRIS_BRAIN_DIR = savedBrain;
      }
    }
    const claude = readFileSync(join(vendorDir("cdxbx"), "harness.claude.md"), "utf-8");
    const codex = readFileSync(join(vendorDir("cdxbx"), "harness.codex.toml"), "utf-8");
    // Claude DOES carry the exception.
    expect(claude).toContain("EXCEPTION LINE INSERTED");
    // Codex does NOT — body is the plain canonical.
    expect(codex).not.toContain("EXCEPTION LINE INSERTED");
  });

  it("FR-159 TOML escape: triple-quote in body is broken correctly", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    // A literal `"""` sequence in the body must not close the multiline
    // basic string prematurely. The escape replaces 3 quotes with `""\"`.
    writeFileSync(
      join(projectRoot, "vcanon", "system-prompt-v1.md"),
      'body with """ triple-quote run\n',
    );
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: cdxtq\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "cdxtq",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["codex:.codex/agents/cdxtq.toml"],
      }),
    );
    const toml = readFileSync(join(vendorDir("cdxtq"), "harness.codex.toml"), "utf-8");
    // Body region between the opening and closing `"""` must contain no
    // unescaped `"""` runs. Locate the body region.
    const opener = 'developer_instructions = """\n';
    const startIdx = toml.indexOf(opener);
    expect(startIdx).toBeGreaterThan(-1);
    const bodyStart = startIdx + opener.length;
    // The closing `"""` should be the LAST one — bracketed by `\n` on both sides.
    const closer = '\n"""\n';
    const closeIdx = toml.lastIndexOf(closer);
    expect(closeIdx).toBeGreaterThan(bodyStart);
    const bodyRegion = toml.slice(bodyStart, closeIdx);
    expect(bodyRegion).not.toMatch(/"""/);
    // The escape replaces 3 quotes with `""\"`.
    expect(bodyRegion).toContain('""\\"');
  });

  it("FR-159 TOML escape: backslash + double-quote in description (basic string)", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), "body\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: cdxesc\ndescription: has a \\backslash and \"quote\" in it\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "cdxesc",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["codex:.codex/agents/cdxesc.toml"],
      }),
    );
    const toml = readFileSync(join(vendorDir("cdxesc"), "harness.codex.toml"), "utf-8");
    // Backslash doubled, quote escaped with backslash. Order matters: \ first.
    expect(toml).toContain('description = "has a \\\\backslash and \\"quote\\" in it"');
  });

  it("FR-159 GOLDEN PARITY: TS output byte-equal to retired bash output (minus marker line)", async () => {
    // The primary regression guard. Fixture files capture the bash
    // sync_codex_agents.sh output for a deliberately tricky input
    // (backslashes, double-quotes in description; triple-quote run, embedded
    // single quotes, backslashes in body). The TS port must produce byte-
    // identical output below the marker line (which intentionally differs).
    const fixturesDir = join(HERE, "fixtures");
    const golden = readFileSync(join(fixturesDir, "fr159-codex-golden.toml"), "utf-8");
    const goldenFm = readFileSync(
      join(fixturesDir, "fr159-codex-golden-frontmatter.md"),
      "utf-8",
    );
    const goldenBody = readFileSync(
      join(fixturesDir, "fr159-codex-golden-body.md"),
      "utf-8",
    );

    // Recreate the vendor inputs from the golden fixtures. The bash script
    // had a separate frontmatter sidecar (`frontmatter.md` style with `---`
    // delimiters) and a body file. The TS path expects `frontmatter.claude.md`
    // + a body file via the assembly seam.
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "frontmatter.claude.md"), goldenFm);
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), goldenBody);

    await runLoadout(
      addOpts({
        name: "fixture-agent",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["codex:.codex/agents/fixture-agent.toml"],
      }),
    );
    const tsOutput = readFileSync(
      join(vendorDir("fixture-agent"), "harness.codex.toml"),
      "utf-8",
    );

    // Strip the leading marker line from BOTH sides — the bash marker says
    // "sync_codex_agents.sh", the TS marker says "assembleCodexHarness
    // (FR-159)". Everything else must match byte-for-byte.
    const stripMarker = (s: string): string => {
      const nl = s.indexOf("\n");
      return s.slice(nl + 1);
    };
    const goldenStripped = stripMarker(golden);
    const tsStripped = stripMarker(tsOutput);
    expect(tsStripped).toBe(goldenStripped);
  });
});

// ---------------------------------------------------------------------------
// FR-171: per-harness α-assembly — `assembleOpencodeHarness`. Emits
// `harness.opencode.md` (OpenCode-shaped: `mode: subagent`, boolean `tools:`
// map via CLAUDE_TO_OPENCODE_TOOLS, `permission:` MCP grant). The
// dual-implemented translator (TS + bash inline python3) MUST be byte-identical
// (§18.1 / L-554) — the golden-parity test is the regression guard.
// ---------------------------------------------------------------------------

describe("loadout add — FR-171 assembleOpencodeHarness", () => {
  it("runAdd assembles harness.opencode.md by auto-translating frontmatter.claude.md (boolean tools map)", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(
      join(projectRoot, "vcanon", "system-prompt-v1.md"),
      "# OC\n\nopencode body line one\n",
    );
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: ocagent\ndescription: opencode assembler\ntools: Read, Grep, Bash\n---\n",
    );
    const code = await runLoadout(
      addOpts({
        name: "ocagent",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["opencode:~/.config/opencode/agent/ocagent.md"],
      }),
    );
    expect(code).toBe(0);
    const harnessPath = join(vendorDir("ocagent"), "harness.opencode.md");
    expect(existsSync(harnessPath)).toBe(true);
    const content = readFileSync(harnessPath, "utf-8");
    expect(content).toContain("mode: subagent");
    expect(content).toContain("name: ocagent");
    expect(content).toContain("description: opencode assembler");
    // Boolean tools map (NOT a flow-list).
    expect(content).toContain("tools:\n  read: true\n  grep: true\n  bash: true");
    // permission MCP grant.
    expect(content).toContain('permission:\n  "mcp__igris-brain__*": allow');
    expect(content).toContain("opencode body line one");
  });

  it("WebSearch is OMITTED from the tools map (no native OpenCode equivalent)", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), "body\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: ocws\ntools: [Read, WebSearch, Glob]\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "ocws",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["opencode:~/.config/opencode/agent/ocws.md"],
      }),
    );
    const content = readFileSync(join(vendorDir("ocws"), "harness.opencode.md"), "utf-8");
    expect(content).toContain("read: true");
    expect(content).toContain("glob: true");
    expect(content).not.toContain("websearch");
    expect(content).not.toContain("web_search");
  });

  it("operator-authored frontmatter.opencode.md sidecar is honored verbatim (no translation)", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "system-prompt-v1.md"), "body\n");
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.claude.md"),
      "---\nname: ocov\ntools: Read\n---\n",
    );
    writeFileSync(
      join(projectRoot, "vcanon", "frontmatter.opencode.md"),
      "---\nmode: primary\nname: ocov-overridden\ntools:\n  bash: true\ncustom_field: special\n---\n",
    );
    await runLoadout(
      addOpts({
        name: "ocov",
        from: "vcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["opencode:~/.config/opencode/agent/ocov.md"],
      }),
    );
    const content = readFileSync(join(vendorDir("ocov"), "harness.opencode.md"), "utf-8");
    expect(content).toContain("name: ocov-overridden");
    expect(content).toContain("mode: primary");
    expect(content).toContain("custom_field: special");
    // The Claude-shape (name: ocov + tools: Read) must NOT leak in.
    expect(content).not.toContain("name: ocov\n");
    expect(content).not.toContain("tools: Read");
  });

  it("assembleOpencodeHarness no-ops when neither frontmatter sidecar is present (back-compat)", async () => {
    mkdirSync(join(projectRoot, "vcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "vcanon", "x.md"), "body without any sidecar\n");
    await runLoadout(
      addOpts({
        name: "ocnone",
        from: "vcanon/x.md",
        targets: ["claude:.claude/agents/ocnone.md"],
      }),
    );
    expect(existsSync(join(vendorDir("ocnone"), "harness.opencode.md"))).toBe(false);
  });

  it("FR-171 GOLDEN PARITY (§18.1 / L-554): TS assembleOpencodeHarness byte-equals the bash inline-python3 translator", () => {
    // The primary regression guard for the dual-implemented translator. The TS
    // `assembleOpencodeHarness` and the bash `assemble_agent_harness_into_loadout
    // opencode` inline python3 block MUST produce byte-identical
    // `harness.opencode.md` for the same canonical input. We synthesize ONE
    // vendored agent dir, run the bash compiler against it (which writes the
    // bash-side harness.opencode.md INTO the loadout dir), capture those bytes,
    // delete the harness, then re-run the TS assembler via runLoadout against
    // the same inputs and compare.
    if (!toolingAvailable()) {
      return;
    }
    const fm = "---\nname: parity\ndescription: parity input\ntools: Read, Grep, Bash, WebSearch\n---\n";
    const body = "# parity\n\nparity body line one\nparity body line two\n";

    // --- bash side ---------------------------------------------------------
    // Synthesize a vendored loadout agent dir + a manifest, run COMPILE_SH.
    const brainDir = join(tmpRoot, "brain-bash");
    const bashRegAgent = join(brainDir, "loadout", "agents", "parity");
    mkdirSync(bashRegAgent, { recursive: true });
    writeFileSync(join(bashRegAgent, "frontmatter.claude.md"), fm);
    writeFileSync(join(bashRegAgent, "system-prompt-v1.md"), body);
    const bashProj = join(tmpRoot, "proj-bash");
    mkdirSync(bashProj, { recursive: true });
    writeFileSync(
      join(bashProj, "harness-manifest.json"),
      JSON.stringify({
        version: 1,
        agents: [
          {
            name: "parity",
            layer: "personal",
            canonical: { dir: bashRegAgent, versioned: true, glob: "system-prompt-v*.md" },
            targets: [{ type: "opencode", path: join(bashProj, ".opencode/agent/parity.md") }],
          },
        ],
      }),
    );
    execFileSync(
      "bash",
      [COMPILE_SH, "--project-root", bashProj, "--manifest", join(bashProj, "harness-manifest.json"), "--target", "opencode"],
      { timeout: HR_SPAWN_TIMEOUT_MS, encoding: "utf-8", env: { ...process.env, IGRIS_BRAIN_DIR: brainDir } },
    );
    const bashHarness = readFileSync(join(bashRegAgent, "harness.opencode.md"), "utf-8");

    // --- TS side -----------------------------------------------------------
    mkdirSync(join(projectRoot, "pcanon"), { recursive: true });
    writeFileSync(join(projectRoot, "pcanon", "frontmatter.claude.md"), fm);
    writeFileSync(join(projectRoot, "pcanon", "system-prompt-v1.md"), body);
    // Disable IGRIS_BRAIN_DIR for the TS path so it uses the injected vendorDir.
    const savedBrain = process.env.IGRIS_BRAIN_DIR;
    delete process.env.IGRIS_BRAIN_DIR;
    return runLoadout(
      addOpts({
        name: "parity",
        from: "pcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["opencode:~/.config/opencode/agent/parity.md"],
      }),
    ).then((code) => {
      if (savedBrain !== undefined) process.env.IGRIS_BRAIN_DIR = savedBrain;
      expect(code).toBe(0);
      const tsHarness = readFileSync(join(vendorDir("parity"), "harness.opencode.md"), "utf-8");
      // BYTE-IDENTICAL — the dual-impl translator parity guarantee (L-554).
      expect(tsHarness).toBe(bashHarness);
    });
  });
});

// ---------------------------------------------------------------------------
// --target parsing (still pure parse — must fail fast BEFORE copy on bad input)
// ---------------------------------------------------------------------------

describe("loadout add — --target parsing", () => {
  it("parses type:path and supports multiple --target", async () => {
    await runLoadout(
      addOpts({
        name: "multi",
        from: "canon/x.md",
        targets: [
          "codex:.codex/agents/multi.toml",
          "gemini:.gemini/agents/multi.toml",
        ],
      }),
    );
    const overlay = readOverlayFile() as {
      agents: { targets: { type: string; path: string }[] }[];
    };
    expect(overlay.agents[0].targets).toEqual([
      { type: "codex", path: ".codex/agents/multi.toml" },
      { type: "gemini", path: ".gemini/agents/multi.toml" },
    ]);
  });

  it("preserves a path containing ':' (splits on first colon only)", async () => {
    await runLoadout(
      addOpts({
        name: "colon",
        from: "canon/x.md",
        targets: ["claude:dir/with:colon/agent.md"],
      }),
    );
    const overlay = readOverlayFile() as {
      agents: { targets: { type: string; path: string }[] }[];
    };
    expect(overlay.agents[0].targets[0]).toEqual({
      type: "claude",
      path: "dir/with:colon/agent.md",
    });
  });

  it("rejects an unknown target type (exit 2), no vendor dir", async () => {
    const code = await runLoadout(
      addOpts({
        name: "bad",
        from: "canon/x.md",
        targets: ["bogus:.bogus/bad.md"],
      }),
    );
    expect(code).toBe(2);
    expect(existsSync(overlayPath)).toBe(false);
    expect(existsSync(vendorDir("bad"))).toBe(false);
  });

  it("FR-171: accepts an opencode agent target (now first-class)", async () => {
    const code = await runLoadout(
      addOpts({
        name: "oc-agent",
        from: "canon/x.md",
        targets: ["opencode:~/.config/opencode/agent/oc-agent.md"],
      }),
    );
    expect(code).toBe(0);
    expect(existsSync(join(vendorDir("oc-agent"), "x.md"))).toBe(true);
    const overlay = readOverlayFile() as {
      agents: { name: string; targets: { type: string; path: string }[] }[];
    };
    const entry = overlay.agents.find((a) => a.name === "oc-agent");
    expect(entry?.targets[0].type).toBe("opencode");
  });

  it("rejects a target with no colon (exit 2), no vendor dir", async () => {
    const code = await runLoadout(
      addOpts({
        name: "bad",
        from: "canon/x.md",
        targets: ["claude-no-colon"],
      }),
    );
    expect(code).toBe(2);
    expect(existsSync(vendorDir("bad"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// --canonical deprecated alias
// ---------------------------------------------------------------------------

describe("loadout add — --canonical deprecated alias", () => {
  it("the verb still accepts the value via the from field (alias coalesced at CLI)", async () => {
    // The CLI boundary coalesces --canonical into opts.from; the verb itself
    // takes a single `from` field. Assert from works (the alias path is wired
    // in index.ts; this asserts the field the alias maps to).
    const code = await runLoadout(
      addOpts({
        name: "aliased",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/aliased.md"],
      }),
    );
    expect(code).toBe(0);
    expect(existsSync(join(vendorDir("aliased"), "x.md"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// validators (direct) — UNCHANGED under option (b): origin is NOT on the entry
// ---------------------------------------------------------------------------

describe("validateAgentEntry / validateOverlayShape", () => {
  const valid = {
    name: "ok",
    layer: "personal",
    canonical: { dir: "canon", versioned: false, file: "x.md" },
    targets: [{ type: "claude", path: ".claude/agents/ok.md" }],
  };

  it("accepts a well-formed entry", () => {
    expect(validateAgentEntry(valid)).toBeNull();
  });

  it("rejects a bad name pattern", () => {
    expect(validateAgentEntry({ ...valid, name: "Bad_Name" })).toMatch(/name/);
  });

  it("rejects a bad target type", () => {
    expect(
      validateAgentEntry({
        ...valid,
        targets: [{ type: "bogus", path: "x" }],
      }),
    ).toMatch(/not one of/);
  });

  it("FR-171: accepts an opencode agent target type", () => {
    expect(
      validateAgentEntry({
        ...valid,
        targets: [{ type: "opencode", path: "~/.config/opencode/agent/ok.md" }],
      }),
    ).toBeNull();
  });

  it("rejects versioned-without-glob", () => {
    expect(
      validateAgentEntry({
        ...valid,
        canonical: { dir: "canon", versioned: true },
      }),
    ).toMatch(/requires 'glob'/);
  });

  it("rejects unversioned-without-file", () => {
    expect(
      validateAgentEntry({
        ...valid,
        canonical: { dir: "canon", versioned: false },
      }),
    ).toMatch(/requires 'file'/);
  });

  it("rejects versioned AND file (oneOf)", () => {
    expect(
      validateAgentEntry({
        ...valid,
        canonical: { dir: "canon", versioned: true, glob: "v*.md", file: "x.md" },
      }),
    ).toMatch(/must not set 'file'/);
  });

  it("rejects a stray agent key (origin must NOT live on the entry)", () => {
    expect(validateAgentEntry({ ...valid, extra: 1 })).toMatch(
      /additionalProperties/,
    );
    // option (b): a stray `origin` key on the entry is also rejected.
    expect(
      validateAgentEntry({ ...valid, origin: { type: "path" } }),
    ).toMatch(/additionalProperties/);
  });

  it("rejects empty targets", () => {
    expect(validateAgentEntry({ ...valid, targets: [] })).toMatch(
      /non-empty array/,
    );
  });

  it("overlay: rejects version != 1 and stray top key", () => {
    expect(validateOverlayShape({ version: 2, agents: [] })).toMatch(
      /version/,
    );
    expect(
      validateOverlayShape({ version: 1, agents: [], bogus: 1 }),
    ).toMatch(/additionalProperties/);
  });

  it("overlay: accepts a VALID surfaces.skills array (TD-191)", () => {
    // TD-191: `surfaces.skills` is an ARRAY of blocks (multi-source). Each
    // block must satisfy $defs.skills_surface (targets required). Validate
    // the array path explicitly.
    expect(
      validateOverlayShape({
        version: 1,
        agents: [],
        surfaces: {
          skills: [
            {
              source: "/abs/skills",
              layer: "personal",
              targets: [{ type: "agents", method: "symlink", path: ".agents/skills" }],
            },
          ],
        },
      }),
    ).toBeNull();
    // Empty array is rejected (minItems:1).
    expect(
      validateOverlayShape({ version: 1, agents: [], surfaces: { skills: [] } }),
    ).toMatch(/non-empty array/);
    // Non-array is rejected (TD-191's explicit array gate; validateOverlayShape
    // calls validateSkillsSurfaceArray which requires an array).
    expect(
      validateOverlayShape({ version: 1, agents: [], surfaces: { skills: {} } }),
    ).toMatch(/non-empty array/);
  });
});

// ---------------------------------------------------------------------------
// FR-161 (FR-160 epic): `surfaces.mcp_servers` projection-surface validation.
// Foundation ONLY — nothing consumes the surface yet (the add-mcp verb is
// FR-162, the compile/drift projection is FR-164). These tests pin the
// schema/TS-validator contract: a well-formed `mcp_servers[]` block is
// accepted, malformed blocks are rejected, the MCP target enum is SEPARATE
// from agents/skills, and the surface is additive (no version bump).
// ---------------------------------------------------------------------------
describe("validateMcpServersSurface — FR-161", () => {
  const validBlock = {
    name: "igris-brain",
    canonical: {
      command: "node",
      args: ["/p/index.js"],
      env: { KEY: "${VAR}" },
    },
    targets: [
      { type: "claude", method: "merge" },
      { type: "opencode", method: "merge", enabled: true },
    ],
  };

  const overlayWith = (block: unknown) => ({
    version: 1,
    agents: [],
    surfaces: { mcp_servers: [block] },
  });

  // 1. Accepts a well-formed mcp_servers array.
  it("accepts a well-formed mcp_servers array", () => {
    expect(validateOverlayShape(overlayWith(validBlock))).toBeNull();
    // The block-level validator agrees with the array/overlay path.
    expect(validateMcpServersSurface(validBlock)).toBeNull();
    expect(validateMcpServersSurfaceArray([validBlock])).toBeNull();
  });

  // 2. Rejects an unknown block key (additionalProperties:false).
  it("rejects an unknown block key", () => {
    expect(
      validateOverlayShape(overlayWith({ ...validBlock, extra: 1 })),
    ).toMatch(/unknown key 'extra'/);
  });

  // 3. Rejects an unknown canonical key.
  it("rejects an unknown canonical key", () => {
    expect(
      validateOverlayShape(
        overlayWith({
          ...validBlock,
          canonical: { command: "node", bogus: 1 },
        }),
      ),
    ).toMatch(/canonical: unknown key 'bogus'/);
  });

  // 4. Requires canonical.command.
  it("requires canonical.command", () => {
    expect(
      validateOverlayShape(
        overlayWith({ ...validBlock, canonical: {} }),
      ),
    ).toMatch(/command/);
  });

  // 5. Rejects a non-MCP target type (proves the enum is SEPARATE — `agents`
  //    is valid for skills but NOT for MCP).
  it("rejects a non-MCP target type (agents)", () => {
    expect(
      validateOverlayShape(
        overlayWith({
          ...validBlock,
          targets: [{ type: "agents", method: "merge" }],
        }),
      ),
    ).toMatch(/not one of/);
  });

  // 6. Rejects a non-merge method.
  it("rejects a non-merge method", () => {
    expect(
      validateOverlayShape(
        overlayWith({
          ...validBlock,
          targets: [{ type: "claude", method: "symlink" }],
        }),
      ),
    ).toMatch(/must be 'merge'|not one of/);
  });

  // 7. Empty array rejected (minItems:1).
  it("rejects an empty mcp_servers array", () => {
    expect(
      validateOverlayShape({
        version: 1,
        agents: [],
        surfaces: { mcp_servers: [] },
      }),
    ).toMatch(/non-empty array/);
  });

  // 8. Non-array rejected.
  it("rejects a non-array mcp_servers", () => {
    expect(
      validateOverlayShape({
        version: 1,
        agents: [],
        surfaces: { mcp_servers: {} },
      }),
    ).toMatch(/non-empty array/);
  });

  // 9. Unknown surfaces key still rejected (the allowedSurfaceKeys extension
  //    did NOT open the surfaces object).
  it("still rejects an unknown surfaces key", () => {
    expect(
      validateOverlayShape({
        version: 1,
        agents: [],
        surfaces: { bogus: [] },
      }),
    ).toMatch(/surfaces: unknown key 'bogus'/);
  });

  // 10. Scope forward-compat accepted (v1 treats all as global).
  it("accepts forward-compat scope:{type:'global'}", () => {
    expect(
      validateOverlayShape(
        overlayWith({ ...validBlock, scope: { type: "global" } }),
      ),
    ).toBeNull();
  });

  // 11. (regression) skills + mcp_servers coexist; agent/skill validation
  //     unaffected.
  it("accepts an overlay carrying BOTH skills AND mcp_servers", () => {
    expect(
      validateOverlayShape({
        version: 1,
        agents: [
          {
            name: "ok",
            canonical: { dir: "canon", versioned: false, file: "x.md" },
            targets: [{ type: "claude", path: ".claude/agents/ok.md" }],
          },
        ],
        surfaces: {
          skills: [
            {
              source: "/abs/skills",
              targets: [
                { type: "agents", method: "symlink", path: ".agents/skills" },
              ],
            },
          ],
          mcp_servers: [validBlock],
        },
      }),
    ).toBeNull();
  });

  // 15. No version bump: v1 with an mcp_servers block validates; v2 does not.
  it("pins the no-version-bump contract (v1 ok, v2 rejected)", () => {
    expect(validateOverlayShape(overlayWith(validBlock))).toBeNull();
    expect(
      validateOverlayShape({
        version: 2,
        agents: [],
        surfaces: { mcp_servers: [validBlock] },
      }),
    ).toMatch(/version/);
  });
});

describe("validateHookSurface — FR-180 (D7)", () => {
  const validBlock = {
    name: "my-guard",
    event: "PreToolUse",
    layer: "personal",
    canonical: {
      command: "$HOME/.igris/loadout/hooks/my-guard/PreToolUse.sh",
      matcher: "Write|Edit",
      timeout: 10,
    },
    targets: [{ type: "claude", method: "merge" }],
  };

  const overlayWith = (block: unknown) => ({
    version: 1,
    agents: [],
    surfaces: { hooks: [block] },
  });

  it("accepts a well-formed hooks array", () => {
    expect(validateOverlayShape(overlayWith(validBlock))).toBeNull();
    expect(validateHookSurface(validBlock)).toBeNull();
    expect(validateHookSurfaceArray([validBlock])).toBeNull();
  });

  it("accepts a minimal block (no matcher/timeout/layer)", () => {
    expect(
      validateHookSurface({
        name: "g",
        event: "SessionStart",
        canonical: { command: "$HOME/x.sh" },
        targets: [{ type: "claude", method: "merge" }],
      }),
    ).toBeNull();
  });

  it("rejects a bad name pattern", () => {
    expect(
      validateHookSurface({ ...validBlock, name: "Bad_Name" }),
    ).toMatch(/must match/);
  });

  it("rejects an event not in the portable six", () => {
    expect(
      validateHookSurface({ ...validBlock, event: "OnError" }),
    ).toMatch(/is not one of/);
  });

  it("requires a non-empty canonical.command", () => {
    expect(
      validateHookSurface({ ...validBlock, canonical: { command: "" } }),
    ).toMatch(/command must be a non-empty string/);
  });

  it("rejects an unknown block key (additionalProperties:false)", () => {
    expect(
      validateOverlayShape(overlayWith({ ...validBlock, extra: 1 })),
    ).toMatch(/unknown key 'extra'/);
  });

  it("rejects a non-hook target type (codex/gemini are not hook targets)", () => {
    expect(
      validateHookSurface({
        ...validBlock,
        targets: [{ type: "codex", method: "merge" }],
      }),
    ).toMatch(/is not one of/);
  });

  it("FR-181: accepts an antigravity hook target", () => {
    expect(
      validateHookSurface({
        ...validBlock,
        targets: [{ type: "antigravity", method: "merge" }],
      }),
    ).toBeNull();
  });

  it("rejects a non-'merge' method", () => {
    expect(
      validateHookSurface({
        ...validBlock,
        targets: [{ type: "claude", method: "symlink" }],
      }),
    ).toMatch(/must be 'merge'/);
  });

  it("rejects a non-array hooks at the array gate", () => {
    expect(
      validateOverlayShape({ version: 1, agents: [], surfaces: { hooks: {} } }),
    ).toMatch(/non-empty array/);
  });
});

// ---------------------------------------------------------------------------
// FR-180 (D7): runAddHook (loadout add-hook) — the personal hook overlay
// writer + loadout-script materializer. Pins the write-path guards (name/
// event/target, core+intra-overlay collision, the loadout-prefix command, the
// script scaffold). Sandboxed via explicit overlayPath + hookScriptRoot.
// ---------------------------------------------------------------------------
describe("runAddHook — FR-180 (D7) personal write path", () => {
  let tmp: string;
  let overlayPath: string;
  let projectRoot: string;
  let scriptRoot: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "igris-add-hook-"));
    overlayPath = join(tmp, "overlay.json");
    projectRoot = join(tmp, "proj");
    scriptRoot = join(tmp, "loadout-hooks");
    mkdirSync(projectRoot, { recursive: true });
    writeFileSync(
      join(projectRoot, "harness-manifest.json"),
      JSON.stringify({ version: 1, agents: [] }),
    );
  });
  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it("writes a hooks block (loadout-prefix command) + the script scaffold (exit 0)", async () => {
    const code = await runLoadout({
      action: "add-hook",
      name: "my-guard",
      event: "PreToolUse",
      matcher: "Write|Edit",
      projectRoot,
      overlayPath,
      hookScriptRoot: scriptRoot,
    });
    expect(code).toBe(0);
    const overlay = JSON.parse(readFileSync(overlayPath, "utf-8"));
    const blocks = overlay.surfaces.hooks;
    expect(blocks).toHaveLength(1);
    expect(blocks[0].name).toBe("my-guard");
    expect(blocks[0].event).toBe("PreToolUse");
    // R2: the command MUST use the loadout prefix so the canonical re-merge
    // preserves it.
    expect(blocks[0].canonical.command).toBe(
      "$HOME/.igris/loadout/hooks/my-guard/PreToolUse.sh",
    );
    expect(blocks[0].canonical.matcher).toBe("Write|Edit");
    // default target is claude:merge.
    expect(blocks[0].targets).toEqual([{ type: "claude", method: "merge" }]);
    // the script scaffold was written + is executable.
    const scriptPath = join(scriptRoot, "my-guard", "PreToolUse.sh");
    expect(existsSync(scriptPath)).toBe(true);
    expect(readFileSync(scriptPath, "utf-8")).toContain("#!/usr/bin/env bash");
  });

  it("requires --event", async () => {
    const code = await runLoadout({
      action: "add-hook",
      name: "g",
      projectRoot,
      overlayPath,
      hookScriptRoot: scriptRoot,
    });
    expect(code).toBe(2);
  });

  it("rejects an event not in the portable six", async () => {
    const code = await runLoadout({
      action: "add-hook",
      name: "g",
      event: "OnError",
      projectRoot,
      overlayPath,
      hookScriptRoot: scriptRoot,
    });
    expect(code).toBe(2);
  });

  it("rejects an intra-overlay (event, target) cell collision", async () => {
    const first = await runLoadout({
      action: "add-hook",
      name: "g1",
      event: "PreToolUse",
      projectRoot,
      overlayPath,
      hookScriptRoot: scriptRoot,
    });
    expect(first).toBe(0);
    // A second hook claiming the SAME (PreToolUse, claude) cell is rejected.
    const second = await runLoadout({
      action: "add-hook",
      name: "g2",
      event: "PreToolUse",
      projectRoot,
      overlayPath,
      hookScriptRoot: scriptRoot,
    });
    expect(second).toBe(1);
  });

  it("rejects a duplicate hook name in the overlay", async () => {
    await runLoadout({
      action: "add-hook",
      name: "dup",
      event: "PreToolUse",
      projectRoot,
      overlayPath,
      hookScriptRoot: scriptRoot,
    });
    const again = await runLoadout({
      action: "add-hook",
      name: "dup",
      event: "PostToolUse",
      projectRoot,
      overlayPath,
      hookScriptRoot: scriptRoot,
    });
    expect(again).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// FR-155: scope-aware overlay (default global + optional --project + --scope)
// ---------------------------------------------------------------------------

/**
 * FR-155 scope vitest matrix — pins the runAdd + runAddSkill scope handling
 * documented in `cli/src/verbs/loadout.ts`.
 *
 *   - default add (no --scope / no --project) → on-disk overlay OMITS the
 *     `scope` field (schema treats absent as global) so the diff for an
 *     unrelated overlay is minimal.
 *   - `--project P` → entry.scope === {type:"project", paths:[realpath(P)]}.
 *     CLI realpath's at WRITE time so the matrix below uses /tmp paths and
 *     asserts /private/tmp realpath'd shape (macOS).
 *   - re-add `--project Q` against an existing project entry → APPEND Q's
 *     realpath to scope.paths (idempotent on duplicate).
 *   - re-add `--project Q` against an existing GLOBAL entry → exit 1 with
 *     the `--scope project` hint.
 *   - `--scope project --project Q` against an existing GLOBAL entry →
 *     CONVERT to scope.type=project with paths=[realpath(Q)].
 *   - `--scope global` against an existing project entry → CONVERT to
 *     global (the `scope` field is DROPPED from the overlay).
 *   - same matrix for `runAddSkill`.
 *
 * macOS-only realpath case (/tmp ↔ /private/tmp): we don't skip; instead we
 * derive `EXPECTED_TMP_REAL` once from `realpathSync(tmpdir())` so the test
 * works on Linux too (where the realpath is just the literal path).
 */
describe("loadout add — FR-155 scope", () => {
  // Derive the canonical realpath of the OS tmp dir so the test works on
  // BOTH macOS (where /tmp -> /private/tmp) and Linux (where they coincide).
  // The matrix below stages `--project <path>` values under tmpdir() and
  // asserts that `entry.scope.paths` contains the realpath'd shape.
  const realpathOf = (p: string): string => {
    const fs = require("node:fs") as typeof import("node:fs");
    try {
      return fs.realpathSync(p);
    } catch {
      return p;
    }
  };

  it("default add (no --scope, no --project) → overlay entry has no `scope` field", async () => {
    const code = await runLoadout(
      addOpts({
        name: "globdefault",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/globdefault.md"],
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      agents: { name: string; scope?: unknown }[];
    };
    const entry = overlay.agents.find((a) => a.name === "globdefault");
    expect(entry).toBeDefined();
    expect("scope" in (entry as Record<string, unknown>)).toBe(false);
  });

  it("--project P → entry.scope === {type:'project', paths:[realpath(P)]}", async () => {
    const projP = join(projectRoot, "consumerA");
    mkdirSync(projP, { recursive: true });
    const code = await runLoadout(
      addOpts({
        name: "scoped",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/scoped.md"],
        project: projP,
      } as Parameters<typeof runLoadout>[0]),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      agents: { name: string; scope?: { type: string; paths: string[] } }[];
    };
    const entry = overlay.agents.find((a) => a.name === "scoped");
    expect(entry).toBeDefined();
    expect(entry!.scope).toEqual({
      type: "project",
      paths: [realpathOf(projP)],
    });
  });

  it("re-add --project Q against an existing project entry → paths grows additively", async () => {
    const projP = join(projectRoot, "consumerA");
    const projQ = join(projectRoot, "consumerB");
    mkdirSync(projP, { recursive: true });
    mkdirSync(projQ, { recursive: true });
    let code = await runLoadout(
      addOpts({
        name: "multi",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/multi.md"],
        project: projP,
      } as Parameters<typeof runLoadout>[0]),
    );
    expect(code).toBe(0);
    code = await runLoadout(
      addOpts({
        name: "multi",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/multi.md"],
        project: projQ,
      } as Parameters<typeof runLoadout>[0]),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      agents: { name: string; scope?: { type: string; paths: string[] } }[];
    };
    const entry = overlay.agents.find((a) => a.name === "multi");
    expect(entry!.scope).toEqual({
      type: "project",
      paths: [realpathOf(projP), realpathOf(projQ)],
    });
  });

  it("re-add --project P (same) on existing project entry is IDEMPOTENT (no duplicate, exit 0)", async () => {
    const projP = join(projectRoot, "consumerA");
    mkdirSync(projP, { recursive: true });
    let code = await runLoadout(
      addOpts({
        name: "idem",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/idem.md"],
        project: projP,
      } as Parameters<typeof runLoadout>[0]),
    );
    expect(code).toBe(0);
    code = await runLoadout(
      addOpts({
        name: "idem",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/idem.md"],
        project: projP,
      } as Parameters<typeof runLoadout>[0]),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      agents: { name: string; scope?: { type: string; paths: string[] } }[];
    };
    const entry = overlay.agents.find((a) => a.name === "idem");
    expect(entry!.scope).toEqual({
      type: "project",
      paths: [realpathOf(projP)],
    });
  });

  it("re-add --project Q against an existing GLOBAL entry → exit 1 with --scope project hint", async () => {
    let code = await runLoadout(
      addOpts({
        name: "globthenproj",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/globthenproj.md"],
      }),
    );
    expect(code).toBe(0);
    const projQ = join(projectRoot, "consumerB");
    mkdirSync(projQ, { recursive: true });
    const overlayBefore = readFileSync(overlayPath, "utf-8");
    code = await runLoadout(
      addOpts({
        name: "globthenproj",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/globthenproj.md"],
        project: projQ,
      } as Parameters<typeof runLoadout>[0]),
    );
    expect(code).toBe(1);
    // Overlay byte-unchanged — reject is non-destructive.
    expect(readFileSync(overlayPath, "utf-8")).toBe(overlayBefore);
  });

  it("--scope project --project Q on existing GLOBAL entry → CONVERT to project (paths=[realpath(Q)])", async () => {
    let code = await runLoadout(
      addOpts({
        name: "convert",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/convert.md"],
      }),
    );
    expect(code).toBe(0);
    const projQ = join(projectRoot, "consumerC");
    mkdirSync(projQ, { recursive: true });
    code = await runLoadout(
      addOpts({
        name: "convert",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/convert.md"],
        scope: "project",
        project: projQ,
      } as Parameters<typeof runLoadout>[0]),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      agents: { name: string; scope?: { type: string; paths: string[] } }[];
    };
    const entry = overlay.agents.find((a) => a.name === "convert");
    expect(entry!.scope).toEqual({
      type: "project",
      paths: [realpathOf(projQ)],
    });
  });

  it("--scope global on existing project entry → CONVERT to global (scope field DROPPED)", async () => {
    const projP = join(projectRoot, "consumerD");
    mkdirSync(projP, { recursive: true });
    let code = await runLoadout(
      addOpts({
        name: "globback",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/globback.md"],
        project: projP,
      } as Parameters<typeof runLoadout>[0]),
    );
    expect(code).toBe(0);
    code = await runLoadout(
      addOpts({
        name: "globback",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/globback.md"],
        scope: "global",
      } as Parameters<typeof runLoadout>[0]),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      agents: { name: string; scope?: unknown }[];
    };
    const entry = overlay.agents.find((a) => a.name === "globback");
    expect(entry).toBeDefined();
    expect("scope" in (entry as Record<string, unknown>)).toBe(false);
  });

  it("--scope global + --project is a USAGE error (exit 2)", async () => {
    const code = await runLoadout(
      addOpts({
        name: "badcombo",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/badcombo.md"],
        scope: "global",
        project: "/tmp/foo",
      } as Parameters<typeof runLoadout>[0]),
    );
    expect(code).toBe(2);
  });

  it("--scope project without --project is a USAGE error (exit 2)", async () => {
    const code = await runLoadout(
      addOpts({
        name: "badscope",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/badscope.md"],
        scope: "project",
      } as Parameters<typeof runLoadout>[0]),
    );
    expect(code).toBe(2);
  });
});

describe("loadout add-skill — FR-155 scope", () => {
  const realpathOf = (p: string): string => {
    const fs = require("node:fs") as typeof import("node:fs");
    try {
      return fs.realpathSync(p);
    } catch {
      return p;
    }
  };

  /** Stage a real skills source tree under <projectRoot>/skills-mine/<name>/SKILL.md. */
  function stageSkillsSource(): string {
    const src = join(projectRoot, "skills-mine");
    mkdirSync(join(src, "widget"), { recursive: true });
    writeFileSync(
      join(src, "widget", "SKILL.md"),
      "---\nname: widget\ndescription: a widget\n---\n# widget\n\nbody\n",
    );
    return src;
  }

  function skillOpts(extra: Record<string, unknown>): Parameters<typeof runLoadout>[0] {
    return {
      action: "add-skill",
      projectRoot,
      overlayPath,
      originsPath,
      skillVendorDir,
      ...extra,
    } as Parameters<typeof runLoadout>[0];
  }

  it("default add-skill (no --scope, no --project) → block has no `scope` field", async () => {
    const src = stageSkillsSource();
    const code = await runLoadout(
      skillOpts({
        name: "myskills",
        from: src,
        targets: ["claude:symlink:.claude/skills"],
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: { scope?: unknown }[] };
    };
    const block = overlay.surfaces?.skills?.[0];
    expect(block).toBeDefined();
    expect("scope" in (block as Record<string, unknown>)).toBe(false);
  });

  it("--project P → block.scope === {type:'project', paths:[realpath(P)]}", async () => {
    const src = stageSkillsSource();
    const projP = join(projectRoot, "consumerSkillA");
    mkdirSync(projP, { recursive: true });
    const code = await runLoadout(
      skillOpts({
        name: "myskills",
        from: src,
        targets: ["claude:symlink:.claude/skills"],
        project: projP,
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: { scope?: { type: string; paths: string[] } }[] };
    };
    const block = overlay.surfaces?.skills?.[0];
    expect(block!.scope).toEqual({
      type: "project",
      paths: [realpathOf(projP)],
    });
  });

  it("re-add --project Q against existing project block → paths grows additively", async () => {
    const src = stageSkillsSource();
    const projP = join(projectRoot, "consumerSkillA");
    const projQ = join(projectRoot, "consumerSkillB");
    mkdirSync(projP, { recursive: true });
    mkdirSync(projQ, { recursive: true });
    let code = await runLoadout(
      skillOpts({
        name: "myskills",
        from: src,
        targets: ["claude:symlink:.claude/skills"],
        project: projP,
      }),
    );
    expect(code).toBe(0);
    code = await runLoadout(
      skillOpts({
        name: "myskills",
        from: src,
        targets: ["claude:symlink:.claude/skills"],
        project: projQ,
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: { scope?: { type: string; paths: string[] } }[] };
    };
    const block = overlay.surfaces?.skills?.[0];
    expect(block!.scope).toEqual({
      type: "project",
      paths: [realpathOf(projP), realpathOf(projQ)],
    });
  });

  it("TD-268: re-add SAME global skill does NOT self-trigger the leaf-collision guard (exit 0)", async () => {
    // The TD-268 overlay-vs-overlay guard must EXCLUDE the block being replaced
    // in place. A global re-add is the max-overlap self case (same leaf, both
    // global) — if the self-index were not excluded the guard would falsely
    // reject this legitimate re-vendor. Proves the exclusion is correct.
    const src = stageSkillsSource();
    let code = await runLoadout(
      skillOpts({
        name: "myskills",
        from: src,
        targets: ["claude:symlink:.claude/skills"],
      }),
    );
    expect(code).toBe(0);
    code = await runLoadout(
      skillOpts({
        name: "myskills",
        from: src,
        targets: ["claude:symlink:.claude/skills"],
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: unknown[] };
    };
    // Still exactly ONE block for `myskills` (re-add replaced in place).
    expect(overlay.surfaces?.skills).toHaveLength(1);
  });

  it("re-add --project Q against existing GLOBAL block → exit 1 with --scope project hint", async () => {
    const src = stageSkillsSource();
    let code = await runLoadout(
      skillOpts({
        name: "myskills",
        from: src,
        targets: ["claude:symlink:.claude/skills"],
      }),
    );
    expect(code).toBe(0);
    const projQ = join(projectRoot, "consumerSkillC");
    mkdirSync(projQ, { recursive: true });
    const overlayBefore = readFileSync(overlayPath, "utf-8");
    code = await runLoadout(
      skillOpts({
        name: "myskills",
        from: src,
        targets: ["claude:symlink:.claude/skills"],
        project: projQ,
      }),
    );
    expect(code).toBe(1);
    expect(readFileSync(overlayPath, "utf-8")).toBe(overlayBefore);
  });

  it("--scope project --project Q on existing GLOBAL block → CONVERT to project", async () => {
    const src = stageSkillsSource();
    let code = await runLoadout(
      skillOpts({
        name: "myskills",
        from: src,
        targets: ["claude:symlink:.claude/skills"],
      }),
    );
    expect(code).toBe(0);
    const projQ = join(projectRoot, "consumerSkillD");
    mkdirSync(projQ, { recursive: true });
    code = await runLoadout(
      skillOpts({
        name: "myskills",
        from: src,
        targets: ["claude:symlink:.claude/skills"],
        scope: "project",
        project: projQ,
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: { scope?: { type: string; paths: string[] } }[] };
    };
    const block = overlay.surfaces?.skills?.[0];
    expect(block!.scope).toEqual({
      type: "project",
      paths: [realpathOf(projQ)],
    });
  });

  it("--scope global on existing project block → CONVERT to global (scope field DROPPED)", async () => {
    const src = stageSkillsSource();
    const projP = join(projectRoot, "consumerSkillE");
    mkdirSync(projP, { recursive: true });
    let code = await runLoadout(
      skillOpts({
        name: "myskills",
        from: src,
        targets: ["claude:symlink:.claude/skills"],
        project: projP,
      }),
    );
    expect(code).toBe(0);
    code = await runLoadout(
      skillOpts({
        name: "myskills",
        from: src,
        targets: ["claude:symlink:.claude/skills"],
        scope: "global",
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: { scope?: unknown }[] };
    };
    const block = overlay.surfaces?.skills?.[0];
    expect("scope" in (block as Record<string, unknown>)).toBe(false);
  });

  it("--scope global + --project is a USAGE error (exit 2)", async () => {
    const src = stageSkillsSource();
    const code = await runLoadout(
      skillOpts({
        name: "myskills",
        from: src,
        targets: ["claude:symlink:.claude/skills"],
        scope: "global",
        project: "/tmp/foo",
      }),
    );
    expect(code).toBe(2);
  });

  it("--scope project without --project is a USAGE error (exit 2)", async () => {
    const src = stageSkillsSource();
    const code = await runLoadout(
      skillOpts({
        name: "myskills",
        from: src,
        targets: ["claude:symlink:.claude/skills"],
        scope: "project",
      }),
    );
    expect(code).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// TD-268: scope-aware leaf-collision predicate (§18.1 twin of _common.sh's
// _scopes_overlap / _block_leaves merge-time pairwise loop). These pin the pure
// predicate directly — the reachable, twinned half of the guard (the runAddSkill
// call site is defensive parity, exercised by the re-add self-exclusion test).
// ---------------------------------------------------------------------------

describe("TD-268 scopesOverlap", () => {
  it("global ↔ anything overlaps (absent scope is global)", () => {
    expect(scopesOverlap(undefined, undefined)).toBe(true);
    expect(scopesOverlap({ type: "global" }, undefined)).toBe(true);
    expect(
      scopesOverlap({ type: "global" }, { type: "project", paths: ["/a"] }),
    ).toBe(true);
    expect(
      scopesOverlap({ type: "project", paths: ["/a"] }, undefined),
    ).toBe(true);
  });

  it("project ↔ project overlaps iff their resolved paths intersect", () => {
    expect(
      scopesOverlap(
        { type: "project", paths: ["/repo/a"] },
        { type: "project", paths: ["/repo/b"] },
      ),
    ).toBe(false);
    expect(
      scopesOverlap(
        { type: "project", paths: ["/repo/a", "/repo/b"] },
        { type: "project", paths: ["/repo/b", "/repo/c"] },
      ),
    ).toBe(true);
  });

  it("realpath-resolves BOTH sides (a symlinked path overlaps its real target)", () => {
    const realDir = join(tmpRoot, "realproj");
    const linkDir = join(tmpRoot, "linkproj");
    mkdirSync(realDir, { recursive: true });
    symlinkSync(realDir, linkDir);
    // Two project scopes naming the SAME dir via different paths (one through a
    // symlink) MUST overlap — mirrors the macOS /tmp ↔ /private/tmp case.
    expect(
      scopesOverlap(
        { type: "project", paths: [realDir] },
        { type: "project", paths: [linkDir] },
      ),
    ).toBe(true);
  });
});

describe("TD-268 skillBlocksCollide", () => {
  const block = (
    source: string,
    root: string,
    scope?: { type: "global" } | { type: "project"; paths: string[] },
  ): Parameters<typeof skillBlocksCollide>[0] =>
    ({
      source,
      layer: "personal",
      targets: [{ type: "agents", method: "symlink", path: root }],
      ...(scope ? { scope } : {}),
    }) as Parameters<typeof skillBlocksCollide>[0];

  it("same leaf (same name + same root) + both GLOBAL → collide", () => {
    expect(
      skillBlocksCollide(
        block("/x/fifty-kit", "~/.agents/skills"),
        block("/y/fifty-kit", "~/.agents/skills"),
      ),
    ).toBe(true);
  });

  it("same leaf + DISJOINT project scopes → no collide (the FR-205 fifty-kit enabler)", () => {
    expect(
      skillBlocksCollide(
        block("/x/fifty-kit", "~/.agents/skills", {
          type: "project",
          paths: ["/repo/a"],
        }),
        block("/y/fifty-kit", "~/.agents/skills", {
          type: "project",
          paths: ["/repo/b"],
        }),
      ),
    ).toBe(false);
  });

  it("same leaf + INTERSECTING project scopes → collide", () => {
    expect(
      skillBlocksCollide(
        block("/x/fifty-kit", "~/.agents/skills", {
          type: "project",
          paths: ["/repo/a"],
        }),
        block("/y/fifty-kit", "~/.agents/skills", {
          type: "project",
          paths: ["/repo/a", "/repo/b"],
        }),
      ),
    ).toBe(true);
  });

  it("DIFFERENT names sharing a root → no collide (content-pipeline + doc-pipeline)", () => {
    expect(
      skillBlocksCollide(
        block("/x/content-pipeline", "~/.agents/skills"),
        block("/y/doc-pipeline", "~/.agents/skills"),
      ),
    ).toBe(false);
  });

  it("a block with no derivable source → no collide", () => {
    expect(
      skillBlocksCollide(
        { targets: [{ type: "agents", method: "symlink", path: "~/.agents/skills" }] } as Parameters<typeof skillBlocksCollide>[0],
        block("/y/fifty-kit", "~/.agents/skills"),
      ),
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// remove + list
// ---------------------------------------------------------------------------

describe("loadout remove", () => {
  it("removes entry + vendored copy + origin; last leaves a valid empty overlay", async () => {
    await runLoadout(
      addOpts({
        name: "only",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/only.md"],
      }),
    );
    expect(existsSync(vendorDir("only"))).toBe(true);
    // TD-191: agent origin keyed `agent:<name>`.
    expect("agent:only" in readOriginsFile()).toBe(true);

    const code = await runLoadout({
      action: "remove",
      name: "only",
      overlayPath,
      originsPath,
      vendorDir,
    });
    expect(code).toBe(0);
    expect(existsSync(overlayPath)).toBe(true);
    const overlay = readOverlayFile() as { version: number; agents: unknown[] };
    expect(overlay.version).toBe(1);
    expect(overlay.agents).toEqual([]);
    // Cleanup: vendored copy gone, origins entry gone.
    expect(existsSync(vendorDir("only"))).toBe(false);
    expect("agent:only" in readOriginsFile()).toBe(false);
  });

  it("rejects removing a nonexistent name (exit 1), overlay unchanged", async () => {
    await runLoadout(
      addOpts({
        name: "keep",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/keep.md"],
      }),
    );
    const before = readFileSync(overlayPath, "utf-8");
    const code = await runLoadout({
      action: "remove",
      name: "ghost",
      overlayPath,
      originsPath,
      vendorDir,
    });
    expect(code).toBe(1);
    expect(readFileSync(overlayPath, "utf-8")).toBe(before);
  });

  it("preserves a surfaces.skills array across add+remove", async () => {
    // TD-191: `surfaces.skills` is an array of blocks. Each block must satisfy
    // $defs.skills_surface. The agent add/remove round-trip must leave the
    // skills array untouched.
    const skillsBlock = {
      source: "/abs/skills",
      layer: "personal",
      targets: [{ type: "agents", method: "symlink", path: ".agents/skills" }],
    };
    writeFileSync(
      overlayPath,
      JSON.stringify({
        version: 1,
        agents: [],
        surfaces: { skills: [skillsBlock] },
      }),
    );
    await runLoadout(
      addOpts({
        name: "tmp",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/tmp.md"],
      }),
    );
    await runLoadout({
      action: "remove",
      name: "tmp",
      overlayPath,
      originsPath,
      vendorDir,
    });
    const overlay = readOverlayFile() as { surfaces?: unknown };
    expect(overlay.surfaces).toEqual({ skills: [skillsBlock] });
  });
});

describe("loadout list", () => {
  it("reports empty then populated", async () => {
    expect(await runLoadout({ action: "list", overlayPath })).toBe(0);
    await runLoadout(
      addOpts({
        name: "shown",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/shown.md"],
      }),
    );
    expect(await runLoadout({ action: "list", overlayPath })).toBe(0);
  });
});

describe("loadout unknown action", () => {
  it("returns 2 and writes nothing", async () => {
    const code = await runLoadout({
      action: "bogus" as never,
      overlayPath,
    });
    expect(code).toBe(2);
    expect(existsSync(overlayPath)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// FR-143 / TD-191: add-skill (surfaces.skills array — copy-vendor + origin per L-516/L-519)
// ---------------------------------------------------------------------------

/**
 * Build add-skill opts; `name` + `from` default to a real single-skill dir
 * under projectRoot. TD-191: `add-skill` is now copy-vendor (L-516) so the
 * source must contain a SKILL.md (single-skill source: `from = <skill>/`).
 */
function skillOpts(
  extra: Record<string, unknown>,
): Parameters<typeof runLoadout>[0] {
  return {
    action: "add-skill",
    projectRoot,
    overlayPath,
    originsPath,
    vendorDir,
    skillVendorDir,
    name: "demo",
    from: "skills/demo",
    ...extra,
  } as Parameters<typeof runLoadout>[0];
}

describe("loadout add-skill", () => {
  beforeEach(() => {
    // A live skills source: `skills/demo/SKILL.md` (TD-191 single-skill shape;
    // the vendor primitive copies it as `<vendoredDir>/demo/SKILL.md`).
    mkdirSync(join(projectRoot, "skills", "demo"), { recursive: true });
    writeFileSync(
      join(projectRoot, "skills", "demo", "SKILL.md"),
      "---\nname: demo\ndescription: d\n---\nbody\n",
    );
  });

  it("vendors the skill tree, writes a schema-valid block array, records skill origin", async () => {
    const code = await runLoadout(
      skillOpts({
        targets: [
          "agents:symlink:.agents/skills",
          "claude:symlink:.claude/skills",
        ],
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: unknown[] };
    };
    const skillsArr = overlay.surfaces?.skills;
    // TD-191: `surfaces.skills` is an ARRAY of blocks.
    expect(Array.isArray(skillsArr)).toBe(true);
    expect(skillsArr).toHaveLength(1);
    const block = (skillsArr as Record<string, unknown>[])[0];
    expect(block.layer).toBe("personal");
    // L-516: source is the VENDORED tree path (NOT the consumer's external dir).
    expect(block.source).toBe(join(vendorBase, "skills", "demo"));
    expect(block.targets).toEqual([
      { type: "agents", method: "symlink", path: ".agents/skills" },
      { type: "claude", method: "symlink", path: ".claude/skills" },
    ]);
    // The written block validates against the schema port.
    expect(validateSkillsSurface(block)).toBeNull();
    // L-517: vendored tree exists at loadoutSkillDirPath("demo")/demo/SKILL.md
    // (the test-seam vendorDir resolves to vendorBase/skills/<name>).
    const vendored = join(vendorBase, "skills", "demo", "demo", "SKILL.md");
    expect(existsSync(vendored)).toBe(true);
    expect(readFileSync(vendored, "utf-8")).toBe(
      readFileSync(join(projectRoot, "skills", "demo", "SKILL.md"), "utf-8"),
    );
    // Origin recorded under namespaced key `skill:demo`.
    const origins = readOriginsFile() as Record<string, Record<string, unknown>>;
    expect(origins["skill:demo"].type).toBe("path");
    expect(origins["skill:demo"].dir).toBe(join(projectRoot, "skills", "demo"));
    expect(origins["skill:demo"].hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("multi-source: a second add-skill with a NEW name appends another block", async () => {
    // Set up a second skill source.
    mkdirSync(join(projectRoot, "skills", "other"), { recursive: true });
    writeFileSync(
      join(projectRoot, "skills", "other", "SKILL.md"),
      "---\nname: other\ndescription: o\n---\nother body\n",
    );
    await runLoadout(skillOpts({ targets: ["agents:symlink:.agents/skills-demo"] }));
    const code = await runLoadout(
      skillOpts({
        name: "other",
        from: "skills/other",
        targets: ["agents:symlink:.agents/skills-other"],
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: Record<string, unknown>[] };
    };
    expect(overlay.surfaces?.skills).toHaveLength(2);
    expect(overlay.surfaces?.skills?.[0].source).toBe(
      join(vendorBase, "skills", "demo"),
    );
    expect(overlay.surfaces?.skills?.[1].source).toBe(
      join(vendorBase, "skills", "other"),
    );
    // Both origins are recorded under namespaced keys.
    const origins = readOriginsFile();
    expect("skill:demo" in origins).toBe(true);
    expect("skill:other" in origins).toBe(true);
  });

  it("same-name re-add updates the existing block IN PLACE (re-vendor, hash advance)", async () => {
    await runLoadout(skillOpts({ targets: ["agents:symlink:.agents/skills"] }));
    const hashBefore = (
      readOriginsFile() as Record<string, Record<string, unknown>>
    )["skill:demo"].hash as string;

    // Mutate the source.
    writeFileSync(
      join(projectRoot, "skills", "demo", "SKILL.md"),
      "---\nname: demo\ndescription: d\n---\nMUTATED body\n",
    );
    const code = await runLoadout(
      skillOpts({ targets: ["agents:symlink:.agents/skills"] }),
    );
    expect(code).toBe(0);
    // Overlay still has ONE block (in-place update, not append).
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: unknown[] };
    };
    expect(overlay.surfaces?.skills).toHaveLength(1);
    // Vendored tree reflects new bytes.
    expect(
      readFileSync(
        join(vendorBase, "skills", "demo", "demo", "SKILL.md"),
        "utf-8",
      ),
    ).toBe(
      "---\nname: demo\ndescription: d\n---\nMUTATED body\n",
    );
    // Hash advanced.
    const hashAfter = (
      readOriginsFile() as Record<string, Record<string, unknown>>
    )["skill:demo"].hash as string;
    expect(hashAfter).not.toBe(hashBefore);
  });

  it("same-name re-add unions targets (idempotent for an exact dup)", async () => {
    await runLoadout(skillOpts({ targets: ["agents:symlink:.agents/skills-demo"] }));
    // Adding a NEW target path for the SAME skill — appended to the same block.
    const code = await runLoadout(
      skillOpts({
        targets: ["claude:symlink:.claude/skills"],
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: { targets: unknown[] }[] };
    };
    expect(overlay.surfaces?.skills).toHaveLength(1);
    expect(overlay.surfaces?.skills?.[0].targets).toEqual([
      { type: "agents", method: "symlink", path: ".agents/skills-demo" },
      { type: "claude", method: "symlink", path: ".claude/skills" },
    ]);
    // An exact re-run is idempotent (same paths union to same set).
    const before = readFileSync(overlayPath, "utf-8");
    const code2 = await runLoadout(
      skillOpts({ targets: ["agents:symlink:.agents/skills-demo"] }),
    );
    expect(code2).toBe(0);
    const overlay2 = readOverlayFile() as {
      surfaces?: { skills?: { targets: unknown[] }[] };
    };
    expect(overlay2.surfaces?.skills?.[0].targets).toEqual([
      { type: "agents", method: "symlink", path: ".agents/skills-demo" },
      { type: "claude", method: "symlink", path: ".claude/skills" },
    ]);
    // (overlay can re-write but the bytes after JSON normalization match)
    void before;
  });

  it("same-name re-add WITHOUT --from re-vendors from the recorded origin dir", async () => {
    await runLoadout(skillOpts({ targets: ["agents:symlink:.agents/skills"] }));
    // Mutate the source (consumer side).
    writeFileSync(
      join(projectRoot, "skills", "demo", "SKILL.md"),
      "---\nname: demo\ndescription: d\n---\nSECOND PASS\n",
    );
    // No --from: writer should fall back to the recorded origin's dir.
    const code = await runLoadout({
      action: "add-skill",
      name: "demo",
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      skillVendorDir,
      targets: ["agents:symlink:.agents/skills"],
    });
    expect(code).toBe(0);
    // Vendored tree picks up the mutation.
    expect(
      readFileSync(
        join(vendorBase, "skills", "demo", "demo", "SKILL.md"),
        "utf-8",
      ),
    ).toBe("---\nname: demo\ndescription: d\n---\nSECOND PASS\n");
  });

  it("first-time --from is REQUIRED (exit 2 with no recorded origin)", async () => {
    const code = await runLoadout({
      action: "add-skill",
      name: "newname",
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      targets: ["agents:symlink:.agents/skills"],
    });
    expect(code).toBe(2);
  });

  it("rejects a malformed overlay with duplicate same-skill blocks", async () => {
    const malformed = {
      version: 1,
      agents: [],
      surfaces: {
        skills: [
          {
            source: join(vendorBase, "skills", "demo"),
            layer: "personal",
            targets: [
              { type: "agents", method: "symlink", path: ".agents/skills" },
            ],
          },
          {
            source: join(vendorBase, "other-root", "demo"),
            layer: "personal",
            targets: [
              { type: "claude", method: "symlink", path: ".claude/skills" },
            ],
          },
        ],
      },
    };
    writeFileSync(overlayPath, JSON.stringify(malformed, null, 2) + "\n");
    const before = readFileSync(overlayPath, "utf-8");

    const code = await runLoadout(
      skillOpts({ targets: ["agents:symlink:.agents/skills"] }),
    );

    expect(code).toBe(1);
    expect(readFileSync(overlayPath, "utf-8")).toBe(before);
    expect(existsSync(join(vendorBase, "skills", "demo"))).toBe(false);
  });

  it("allows sibling personal skill blocks to share a target root", async () => {
    // First block projects one skill into the shared agents root.
    await runLoadout(skillOpts({ targets: ["agents:symlink:.agents/skills"] }));
    // Second skill, different name, SAME consumer root. This is valid because
    // the compiler appends each skill name below the root.
    mkdirSync(join(projectRoot, "skills", "other"), { recursive: true });
    writeFileSync(
      join(projectRoot, "skills", "other", "SKILL.md"),
      "---\nname: other\ndescription: o\n---\nbody\n",
    );
    const code = await runLoadout(
      skillOpts({
        name: "other",
        from: "skills/other",
        targets: ["agents:symlink:.agents/skills"],
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: { source?: string; targets?: unknown[] }[] };
    };
    expect(overlay.surfaces?.skills).toHaveLength(2);
    expect(overlay.surfaces?.skills?.map((b) => b.source)).toEqual([
      join(vendorBase, "skills", "demo"),
      join(vendorBase, "skills", "other"),
    ]);
    expect(overlay.surfaces?.skills?.map((b) => b.targets)).toEqual([
      [{ type: "agents", method: "symlink", path: ".agents/skills" }],
      [{ type: "agents", method: "symlink", path: ".agents/skills" }],
    ]);
    expect(
      existsSync(join(vendorBase, "skills", "demo", "demo", "SKILL.md")),
    ).toBe(true);
    expect(
      existsSync(join(vendorBase, "skills", "other", "other", "SKILL.md")),
    ).toBe(true);
    const origins = readOriginsFile();
    expect("skill:demo" in origins).toBe(true);
    expect("skill:other" in origins).toBe(true);
  });

  it("BR-074 allows oss-readme to share all personal target roots with content-pipeline", async () => {
    const targets = [
      "claude:symlink:~/.claude/skills",
      "agents:symlink:~/.agents/skills",
      "opencode:command:~/.config/opencode/command",
    ];
    mkdirSync(join(projectRoot, "skills", "content-pipeline"), {
      recursive: true,
    });
    writeFileSync(
      join(projectRoot, "skills", "content-pipeline", "SKILL.md"),
      "---\nname: content-pipeline\ndescription: c\n---\nbody\n",
    );
    mkdirSync(join(projectRoot, "skills", "oss-readme"), { recursive: true });
    writeFileSync(
      join(projectRoot, "skills", "oss-readme", "SKILL.md"),
      "---\nname: oss-readme\ndescription: o\n---\nbody\n",
    );

    expect(
      await runLoadout(
        skillOpts({
          name: "content-pipeline",
          from: "skills/content-pipeline",
          targets,
        }),
      ),
    ).toBe(0);
    expect(
      await runLoadout(
        skillOpts({
          name: "oss-readme",
          from: "skills/oss-readme",
          targets,
        }),
      ),
    ).toBe(0);

    const overlay = readOverlayFile() as {
      surfaces?: { skills?: { source?: string; targets?: unknown[] }[] };
    };
    expect(overlay.surfaces?.skills).toHaveLength(2);
    expect(overlay.surfaces?.skills?.map((b) => b.source)).toEqual([
      join(vendorBase, "skills", "content-pipeline"),
      join(vendorBase, "skills", "oss-readme"),
    ]);
    expect(overlay.surfaces?.skills?.map((b) => b.targets)).toEqual([
      [
        { type: "claude", method: "symlink", path: "~/.claude/skills" },
        { type: "agents", method: "symlink", path: "~/.agents/skills" },
        {
          type: "opencode",
          method: "command",
          path: "~/.config/opencode/command",
        },
      ],
      [
        { type: "claude", method: "symlink", path: "~/.claude/skills" },
        { type: "agents", method: "symlink", path: "~/.agents/skills" },
        {
          type: "opencode",
          method: "command",
          path: "~/.config/opencode/command",
        },
      ],
    ]);
    const origins = readOriginsFile();
    expect("skill:content-pipeline" in origins).toBe(true);
    expect("skill:oss-readme" in origins).toBe(true);
  });

  it("rejects a path colliding with a CORE skill-target at write-time (exit 1, unchanged)", async () => {
    // Seed a base manifest carrying a core skill-target path. TD-191: schema
    // requires `surfaces.skills` to be an ARRAY of blocks; loaders normalize
    // legacy single-object too, but here we use the modern array shape so
    // the readBaseSkillTargetPaths multi-block iteration is exercised.
    writeFileSync(
      join(projectRoot, "harness-manifest.json"),
      JSON.stringify({
        version: 1,
        agents: [],
        surfaces: {
          skills: [
            {
              source: "core/skills",
              targets: [
                { type: "agents", method: "symlink", path: ".agents/skills" },
              ],
            },
          ],
        },
      }),
    );
    const code = await runLoadout(
      skillOpts({ targets: ["agents:symlink:.agents/skills"] }),
    );
    expect(code).toBe(1);
    // Overlay never written (collision rejected before persist).
    expect(existsSync(overlayPath)).toBe(false);
    // Vendor never touched (collision rejected BEFORE the vendor step).
    expect(existsSync(join(vendorBase, "skills", "demo"))).toBe(false);
  });

  it("requires name + at least one target (usage error exit 2)", async () => {
    expect(
      await runLoadout({
        action: "add-skill",
        overlayPath,
        from: "skills/demo",
        targets: ["agents:symlink:.agents/skills"],
      }),
    ).toBe(2);
    expect(
      await runLoadout({
        action: "add-skill",
        overlayPath,
        projectRoot,
        name: "demo",
        from: "skills/demo",
        targets: [],
      }),
    ).toBe(2);
  });

  it("rejects a nonexistent source dir (exit 1)", async () => {
    const code = await runLoadout(
      skillOpts({ from: "does-not-exist", targets: ["agents:symlink:.agents/skills"] }),
    );
    expect(code).toBe(1);
  });

  it("L-517: vendored tree lands under loadout/skills/<name>/<name>/SKILL.md (nesting preserved)", async () => {
    // The L-519 standard format requires `<name>/SKILL.md` nesting (the
    // per-harness `find -mindepth 2 -maxdepth 2` walks in compile_harnesses.sh
    // would break on a flattened layout). Asserts the vendor primitive
    // preserves the tree shape.
    await runLoadout(skillOpts({ targets: ["agents:symlink:.agents/skills"] }));
    // Nested: <vendoredDir>/<name>/SKILL.md, NOT <vendoredDir>/SKILL.md.
    expect(
      existsSync(join(vendorBase, "skills", "demo", "demo", "SKILL.md")),
    ).toBe(true);
    expect(existsSync(join(vendorBase, "skills", "demo", "SKILL.md"))).toBe(
      false,
    );
  });

  it("origin namespace: agent:<name> and skill:<name> coexist for the same name (no collision)", async () => {
    // Add an agent named 'demo' AND a skill named 'demo'.
    await runLoadout(
      addOpts({
        name: "demo",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/demo.md"],
      }),
    );
    await runLoadout(skillOpts({ targets: ["agents:symlink:.agents/skills"] }));
    const origins = readOriginsFile();
    expect("agent:demo" in origins).toBe(true);
    expect("skill:demo" in origins).toBe(true);
    // The unprefixed key MUST NOT exist (the brief calls this collision out).
    expect("demo" in origins).toBe(false);
  });
});

describe("loadout add-skill — type:method:path parsing", () => {
  beforeEach(() => {
    mkdirSync(join(projectRoot, "skills", "demo"), { recursive: true });
    writeFileSync(
      join(projectRoot, "skills", "demo", "SKILL.md"),
      "---\nname: demo\ndescription: d\n---\nbody\n",
    );
  });

  it("parses a valid triple", async () => {
    const code = await runLoadout(
      skillOpts({ targets: ["claude:symlink:.claude/skills"] }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: { targets: unknown[] }[] };
    };
    expect(overlay.surfaces?.skills?.[0].targets).toEqual([
      { type: "claude", method: "symlink", path: ".claude/skills" },
    ]);
  });

  it("preserves a path containing a colon", async () => {
    const code = await runLoadout(
      skillOpts({ targets: ["agents:symlink:dir:with:colons/.agents/skills"] }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: { targets: { path: string }[] }[] };
    };
    expect(overlay.surfaces?.skills?.[0].targets[0].path).toBe(
      "dir:with:colons/.agents/skills",
    );
  });

  it("FR-157: accepts agents:symlink:<path> (the live cross-CLI skill target)", async () => {
    // FR-157: `agents/symlink` projects into `~/.agents/skills/`, the cross-CLI
    // shared standard codex+gemini both read natively — the surviving guarded
    // symlink target after FR-202 M1 retired the standalone codex/gemini ones.
    const code = await runLoadout(
      skillOpts({ targets: ["agents:symlink:.agents/skills"] }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: { targets: unknown[] }[] };
    };
    expect(overlay.surfaces?.skills?.[0].targets).toEqual([
      { type: "agents", method: "symlink", path: ".agents/skills" },
    ]);
  });

  it("FR-149: accepts claude:symlink:<path> (the no-guard live skill target)", async () => {
    // FR-149: `claude/symlink` projects into `~/.claude/skills` (Claude's native
    // loader follows the symlink; no absolute-target guard).
    const code = await runLoadout(
      skillOpts({ targets: ["claude:symlink:.claude/skills"] }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: { targets: unknown[] }[] };
    };
    expect(overlay.surfaces?.skills?.[0].targets).toEqual([
      { type: "claude", method: "symlink", path: ".claude/skills" },
    ]);
  });

  it("FR-202 M1: REJECTS codex:symlink + gemini:symlink skill targets (dead branches removed)", async () => {
    // FR-202 (M1) deleted the dead standalone codex/symlink + gemini/symlink
    // skill targets — codex+gemini read the agents/symlink projection natively
    // (FR-157). The add-skill verb must reject them (exit 2), matching the
    // narrowed VALID_SKILL_TYPE_METHOD_PAIRS + manifest schema.
    const codexCode = await runLoadout(
      skillOpts({ targets: ["codex:symlink:.codex/skills"] }),
    );
    expect(codexCode).toBe(2);
    const geminiCode = await runLoadout(
      skillOpts({ targets: ["gemini:symlink:.gemini/skills"] }),
    );
    expect(geminiCode).toBe(2);
  });

  it("rejects a bad method (exit 2)", async () => {
    const code = await runLoadout(
      skillOpts({ targets: ["codex:bogus:AGENTS.md"] }),
    );
    expect(code).toBe(2);
  });

  it("rejects a missing third part (exit 2)", async () => {
    const code = await runLoadout(
      skillOpts({ targets: ["codex:compiler"] }),
    );
    expect(code).toBe(2);
  });

  // FR-149: claude is now a first-class skills target via the symlink method.
  // The parser accepts claude/symlink, rejects claude/compiler and gemini/compiler,
  // and runAddSkill refuses a claude:symlink:<path> that lands inside the loadout.

  it("FR-149: accepts claude:symlink:<path>", async () => {
    const code = await runLoadout(
      skillOpts({ targets: ["claude:symlink:.claude/skills"] }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: { targets: unknown[] }[] };
    };
    expect(overlay.surfaces?.skills?.[0].targets).toEqual([
      { type: "claude", method: "symlink", path: ".claude/skills" },
    ]);
  });

  it("FR-149: rejects claude:compiler:<path> with pair allowlist message", async () => {
    const code = await runLoadout(
      skillOpts({ targets: ["claude:compiler:AGENTS.md"] }),
    );
    expect(code).toBe(2);
  });

  it("FR-149: rejects gemini:compiler:<path> with pair allowlist message", async () => {
    const code = await runLoadout(
      skillOpts({ targets: ["gemini:compiler:AGENTS.md"] }),
    );
    expect(code).toBe(2);
  });

  it("FR-149: runAddSkill rejects claude:symlink:<path> pointing inside the loadout (cycle)", async () => {
    // The target path resolves to ~/.igris/loadout/skills (or similar) — pointing
    // a symlink target INSIDE the loadout would create a self-loop. The writer
    // must reject pre-vendor so neither the overlay nor the vendor tree change.
    const overlayBefore = existsSync(overlayPath)
      ? readFileSync(overlayPath, "utf-8")
      : null;
    // Sandbox the loadout under tmpRoot via IGRIS_BRAIN_DIR for this test only.
    const prevBrainDir = process.env.IGRIS_BRAIN_DIR;
    process.env.IGRIS_BRAIN_DIR = join(tmpRoot, ".igris");
    try {
      const code = await runLoadout(
        skillOpts({
          // resolves under the sandboxed loadout root via IGRIS_BRAIN_DIR.
          targets: [`claude:symlink:${join(tmpRoot, ".igris", "loadout", "skills")}`],
        }),
      );
      expect(code).toBe(1);
    } finally {
      if (prevBrainDir === undefined) {
        delete process.env.IGRIS_BRAIN_DIR;
      } else {
        process.env.IGRIS_BRAIN_DIR = prevBrainDir;
      }
    }
    // Overlay file is UNCHANGED on this reject.
    if (overlayBefore === null) {
      expect(existsSync(overlayPath)).toBe(false);
    } else {
      expect(readFileSync(overlayPath, "utf-8")).toBe(overlayBefore);
    }
    // The vendored copy was NOT written (containment guard fires pre-vendor).
    expect(existsSync(join(vendorBase, "skills", "demo"))).toBe(false);
  });

  // FR-157: `agents` as a fourth skills target type (agents/symlink) — the
  // cross-CLI shared `~/.agents/skills/` standard. The parser accepts
  // agents/symlink, rejects agents/compiler + agents/converter, and the
  // widened containment guard rejects agents:symlink pointing inside the
  // loadout (same cycle hazard as the FR-149 claude case).

  it("FR-157: accepts agents:symlink:<path>", async () => {
    const code = await runLoadout(
      skillOpts({ targets: ["agents:symlink:.agents/skills"] }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: { targets: unknown[] }[] };
    };
    expect(overlay.surfaces?.skills?.[0].targets).toEqual([
      { type: "agents", method: "symlink", path: ".agents/skills" },
    ]);
  });

  it("FR-157: rejects agents:compiler:<path> with pair allowlist message", async () => {
    const code = await runLoadout(
      skillOpts({ targets: ["agents:compiler:AGENTS.md"] }),
    );
    expect(code).toBe(2);
  });

  it("FR-157: rejects agents:converter:<path> with pair allowlist message", async () => {
    const code = await runLoadout(
      skillOpts({ targets: ["agents:converter:out"] }),
    );
    expect(code).toBe(2);
  });

  it("FR-157: runAddSkill rejects agents:symlink:<path> pointing inside the loadout (cycle — widened containment guard)", async () => {
    // FR-157 widens the FR-149 claude-only containment guard to `method ===
    // "symlink"` so codex/gemini/agents all share the cycle protection.
    const overlayBefore = existsSync(overlayPath)
      ? readFileSync(overlayPath, "utf-8")
      : null;
    const prevBrainDir = process.env.IGRIS_BRAIN_DIR;
    process.env.IGRIS_BRAIN_DIR = join(tmpRoot, ".igris");
    try {
      const code = await runLoadout(
        skillOpts({
          targets: [`agents:symlink:${join(tmpRoot, ".igris", "loadout", "skills")}`],
        }),
      );
      expect(code).toBe(1);
    } finally {
      if (prevBrainDir === undefined) {
        delete process.env.IGRIS_BRAIN_DIR;
      } else {
        process.env.IGRIS_BRAIN_DIR = prevBrainDir;
      }
    }
    if (overlayBefore === null) {
      expect(existsSync(overlayPath)).toBe(false);
    } else {
      expect(readFileSync(overlayPath, "utf-8")).toBe(overlayBefore);
    }
    expect(existsSync(join(vendorBase, "skills", "demo"))).toBe(false);
  });

  // TD-218 (Option A): the writer rejects a per-skill symlink target whose
  // basename equals the skill name. The compile loop appends `/<name>`, so a
  // target.path that ALREADY ends in `/<name>` double-nests to
  // `<path>/<name>/SKILL.md` (depth-2) — undiscoverable by native loaders.
  // Reject pre-vendor so the malformed path never enters the overlay.

  it("TD-218: rejects a per-skill agents:symlink path ending in the skill name (depth-1 guard)", async () => {
    const overlayBefore = existsSync(overlayPath)
      ? readFileSync(overlayPath, "utf-8")
      : null;
    const code = await runLoadout(
      // skillOpts default name is `demo`; the path ends in `/demo`.
      skillOpts({ targets: ["agents:symlink:.agents/skills/demo"] }),
    );
    expect(code).toBe(1);
    // Overlay UNCHANGED (reject fires before any disk side effect).
    if (overlayBefore === null) {
      expect(existsSync(overlayPath)).toBe(false);
    } else {
      expect(readFileSync(overlayPath, "utf-8")).toBe(overlayBefore);
    }
    // No vendor tree written.
    expect(existsSync(join(vendorBase, "skills", "demo"))).toBe(false);
  });

  it("TD-218: rejects a per-skill claude:symlink path ending in the skill name (generalizes across types)", async () => {
    const code = await runLoadout(
      skillOpts({ targets: ["claude:symlink:~/.claude/skills/demo"] }),
    );
    expect(code).toBe(1);
  });

  it("TD-218: ACCEPTS the PARENT skills dir (basename != skill name) — the correct shape", async () => {
    // The guard must NOT fire for the canonical parent-dir path. This is the
    // shape `add-skill` is supposed to produce; it stays code 0.
    const code = await runLoadout(
      skillOpts({ targets: ["agents:symlink:.agents/skills"] }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile() as {
      surfaces?: { skills?: { targets: unknown[] }[] };
    };
    expect(overlay.surfaces?.skills?.[0].targets).toEqual([
      { type: "agents", method: "symlink", path: ".agents/skills" },
    ]);
  });
});

describe("validateSkillsSurface (schema port)", () => {
  const valid = {
    source: "/abs/skills",
    layer: "personal",
    targets: [{ type: "agents", method: "symlink", path: ".agents/skills" }],
  };

  it("accepts a valid block", () => {
    expect(validateSkillsSurface(valid)).toBeNull();
  });

  it("rejects a stray key (additionalProperties:false)", () => {
    expect(validateSkillsSurface({ ...valid, bogus: 1 })).toMatch(
      /additionalProperties/,
    );
  });

  it("rejects missing targets", () => {
    expect(validateSkillsSurface({ source: "/abs/skills" })).toMatch(/targets/);
  });

  it("rejects empty targets", () => {
    expect(validateSkillsSurface({ ...valid, targets: [] })).toMatch(
      /non-empty array/,
    );
  });

  it("rejects a bad target type", () => {
    expect(
      validateSkillsSurface({
        ...valid,
        targets: [{ type: "frobtype", method: "symlink", path: "p" }],
      }),
    ).toMatch(/type/);
  });

  it("rejects a bad target method", () => {
    expect(
      validateSkillsSurface({
        ...valid,
        targets: [{ type: "claude", method: "bogus", path: "p" }],
      }),
    ).toMatch(/method/);
  });

  it("rejects a stray target key", () => {
    expect(
      validateSkillsSurface({
        ...valid,
        targets: [
          { type: "agents", method: "symlink", path: "p", extra: 1 },
        ],
      }),
    ).toMatch(/additionalProperties/);
  });

  it("FR-157: accepts agents/symlink target", () => {
    expect(
      validateSkillsSurface({
        ...valid,
        targets: [{ type: "agents", method: "symlink", path: "~/.agents/skills" }],
      }),
    ).toBeNull();
  });

  it("FR-202 M1: rejects agents/compiler target (compiler method retired)", () => {
    // FR-202 (M1) dropped the long-retired `compiler` (+ `converter`) methods
    // from the skills allowlist, so the failure is now the narrowed method
    // enum, not a pair-allowlist message.
    expect(
      validateSkillsSurface({
        ...valid,
        targets: [{ type: "agents", method: "compiler", path: "AGENTS.md" }],
      }),
    ).toMatch(/method/);
  });

  it("FR-202 M1: rejects codex/symlink + gemini/symlink (dead standalone targets removed)", () => {
    expect(
      validateSkillsSurface({
        ...valid,
        targets: [{ type: "codex", method: "symlink", path: ".codex/skills" }],
      }),
    ).toMatch(/type/);
    expect(
      validateSkillsSurface({
        ...valid,
        targets: [{ type: "gemini", method: "symlink", path: ".gemini/skills" }],
      }),
    ).toMatch(/type/);
  });
});

describe("validateSkillsSurfaceArray (TD-191 array gate)", () => {
  const validBlock = {
    source: "/abs/skills",
    layer: "personal",
    targets: [{ type: "agents", method: "symlink", path: ".agents/skills" }],
  };

  it("accepts a 1-block valid array", () => {
    expect(validateSkillsSurfaceArray([validBlock])).toBeNull();
  });

  it("accepts a 2-block valid array (multi-source)", () => {
    expect(
      validateSkillsSurfaceArray([
        validBlock,
        {
          source: "/abs/skills-other",
          layer: "personal",
          targets: [
            { type: "claude", method: "symlink", path: ".claude/skills" },
          ],
        },
      ]),
    ).toBeNull();
  });

  it("rejects non-array input", () => {
    expect(validateSkillsSurfaceArray({})).toMatch(/non-empty array/);
    expect(validateSkillsSurfaceArray("not-an-array")).toMatch(
      /non-empty array/,
    );
    expect(validateSkillsSurfaceArray(null)).toMatch(/non-empty array/);
  });

  it("rejects empty array", () => {
    expect(validateSkillsSurfaceArray([])).toMatch(/non-empty array/);
  });

  it("rejects a one-bad-block array, prefixed with surfaces.skills[i]:", () => {
    expect(
      validateSkillsSurfaceArray([
        validBlock,
        { source: "/abs", layer: "personal", targets: [] }, // empty targets
      ]),
    ).toMatch(/^surfaces\.skills\[1\]:/);
    expect(
      validateSkillsSurfaceArray([
        { source: "/abs", layer: "personal", targets: [] },
      ]),
    ).toMatch(/^surfaces\.skills\[0\]:.*non-empty array/);
  });

  it("rejects a bad target enum inside an otherwise-valid block", () => {
    // FR-202 M1: `compiler` is no longer a valid skills method, so a bad
    // (type, method) surfaces as the narrowed method-enum error — still
    // prefixed with the block index `surfaces.skills[0]:`.
    expect(
      validateSkillsSurfaceArray([
        {
          source: "/abs",
          layer: "personal",
          targets: [{ type: "claude", method: "compiler", path: "AGENTS.md" }],
        },
      ]),
    ).toMatch(/surfaces\.skills\[0\].*method/);
  });
});

describe("TD-191 back-compat: legacy single-object surfaces.skills", () => {
  it("readBaseSkillTargetPaths normalizes a legacy single-object base manifest", async () => {
    // The writer's core-collision guard MUST see the path from a legacy
    // single-object base manifest (back-compat read normalize). Verified
    // indirectly: an add-skill that collides with a legacy base path is
    // rejected.
    mkdirSync(join(projectRoot, "skills", "demo"), { recursive: true });
    writeFileSync(
      join(projectRoot, "skills", "demo", "SKILL.md"),
      "---\nname: demo\ndescription: d\n---\nbody\n",
    );
    // LEGACY base manifest shape: surfaces.skills is a SINGLE object (pre-TD-191).
    writeFileSync(
      join(projectRoot, "harness-manifest.json"),
      JSON.stringify({
        version: 1,
        agents: [],
        surfaces: {
          skills: {
            source: "core/skills",
            targets: [
              { type: "agents", method: "symlink", path: ".agents/skills" },
            ],
          },
        },
      }),
    );
    const code = await runLoadout({
      action: "add-skill",
      name: "demo",
      from: "skills/demo",
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      skillVendorDir,
      targets: ["agents:symlink:.agents/skills"],
    });
    // Legacy single-object's path was seen by the guard → collision → exit 1.
    expect(code).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// update (re-vendor from recorded origin)
// ---------------------------------------------------------------------------

describe("loadout update", () => {
  async function seedAdd(name: string, file = "canon/x.md"): Promise<void> {
    const code = await runLoadout(
      addOpts({
        name,
        from: file,
        targets: [`claude:.claude/agents/${name}.md`],
      }),
    );
    expect(code).toBe(0);
  }

  it("reports unchanged when the source is identical (hash stable)", async () => {
    await seedAdd("u1");
    // TD-191: agent origins keyed `agent:<name>`.
    const hashBefore = readOriginsFile()["agent:u1"].hash;
    const code = await runLoadout({
      action: "update",
      name: "u1",
      overlayPath,
      originsPath,
      vendorDir,
    });
    expect(code).toBe(0);
    expect(readOriginsFile()["agent:u1"].hash).toBe(hashBefore);
  });

  it("reports changed after the source mutates; re-vendors + updates hash, overlay unchanged", async () => {
    await seedAdd("u2");
    const overlayBefore = readFileSync(overlayPath, "utf-8");
    const hashBefore = readOriginsFile()["agent:u2"].hash;
    // Mutate the SOURCE file.
    writeFileSync(join(projectRoot, "canon", "x.md"), "# x\nMUTATED\n");
    const code = await runLoadout({
      action: "update",
      name: "u2",
      overlayPath,
      originsPath,
      vendorDir,
    });
    expect(code).toBe(0);
    // Vendored copy reflects the new bytes.
    expect(readFileSync(join(vendorDir("u2"), "x.md"), "utf-8")).toBe(
      "# x\nMUTATED\n",
    );
    // Hash updated, overlay canonical.dir unchanged.
    expect(readOriginsFile()["agent:u2"].hash).not.toBe(hashBefore);
    expect(readFileSync(overlayPath, "utf-8")).toBe(overlayBefore);
  });

  it("--all updates every path-origin entry (mixed changed/unchanged)", async () => {
    // FR-156: tree-vendor takes the WHOLE source dir, so two agents that
    // share one canon/ dir would drift in lockstep — give each its own
    // source subdir to keep the mixed-state test meaningful.
    mkdirSync(join(projectRoot, "canon_a"), { recursive: true });
    mkdirSync(join(projectRoot, "canon_b"), { recursive: true });
    writeFileSync(join(projectRoot, "canon_a", "a.md"), "alpha\n");
    writeFileSync(join(projectRoot, "canon_b", "b.md"), "beta\n");
    await seedAdd("ua", "canon_a/a.md");
    await seedAdd("ub", "canon_b/b.md");
    const hashA = readOriginsFile()["agent:ua"].hash;
    const hashB = readOriginsFile()["agent:ub"].hash;
    // Mutate only canon_a/a.md.
    writeFileSync(join(projectRoot, "canon_a", "a.md"), "alpha-CHANGED\n");
    const code = await runLoadout({
      action: "update",
      all: true,
      overlayPath,
      originsPath,
      vendorDir,
    });
    expect(code).toBe(0);
    expect(readOriginsFile()["agent:ua"].hash).not.toBe(hashA);
    expect(readOriginsFile()["agent:ub"].hash).toBe(hashB);
  });

  it("exit 1 for an absent agent", async () => {
    const code = await runLoadout({
      action: "update",
      name: "nope",
      overlayPath,
      originsPath,
      vendorDir,
    });
    expect(code).toBe(1);
  });

  it("exit 1 for an agent with no recorded origin", async () => {
    // Seed an overlay entry directly with no origins entry.
    writeFileSync(
      overlayPath,
      JSON.stringify({
        version: 1,
        agents: [
          {
            name: "noorigin",
            layer: "personal",
            canonical: { dir: vendorDir("noorigin"), versioned: false, file: "x.md" },
            targets: [{ type: "claude", path: ".claude/agents/noorigin.md" }],
          },
        ],
      }),
    );
    writeFileSync(originsPath, JSON.stringify({}));
    const code = await runLoadout({
      action: "update",
      name: "noorigin",
      overlayPath,
      originsPath,
      vendorDir,
    });
    expect(code).toBe(1);
  });

  it("exactly one of <name> or --all is required (exit 2)", async () => {
    expect(
      await runLoadout({ action: "update", overlayPath, originsPath, vendorDir }),
    ).toBe(2);
    expect(
      await runLoadout({
        action: "update",
        name: "x",
        all: true,
        overlayPath,
        originsPath,
        vendorDir,
      }),
    ).toBe(2);
  });

  it("--all skips a non-path origin gracefully (forward-compat for FR-148)", async () => {
    await seedAdd("pathone");
    // Seed a fake github-origin entry whose agent also exists in the overlay.
    // TD-191: namespaced under `agent:<name>`.
    const overlay = readOverlayFile() as {
      version: number;
      agents: Record<string, unknown>[];
    };
    overlay.agents.push({
      name: "ghorigin",
      layer: "personal",
      canonical: { dir: vendorDir("ghorigin"), versioned: false, file: "x.md" },
      targets: [{ type: "claude", path: ".claude/agents/ghorigin.md" }],
    });
    writeFileSync(overlayPath, JSON.stringify(overlay));
    const origins = readOriginsFile();
    origins["agent:ghorigin"] = {
      type: "github",
      dir: "owner/repo@main",
      hash: "deadbeef",
    };
    writeFileSync(originsPath, JSON.stringify(origins));

    const code = await runLoadout({
      action: "update",
      all: true,
      overlayPath,
      originsPath,
      vendorDir,
    });
    // Non-path origin is skipped (reported), not errored.
    expect(code).toBe(0);
    // The github origin is untouched.
    expect(readOriginsFile()["agent:ghorigin"].hash).toBe("deadbeef");
  });

  it("re-vendors a versioned surface whose glob now matches a DIFFERENT file set", async () => {
    mkdirSync(join(projectRoot, "vsrc"), { recursive: true });
    writeFileSync(join(projectRoot, "vsrc", "v1.md"), "one\n");
    await runLoadout(
      addOpts({
        name: "vupd",
        from: "vsrc",
        versioned: true,
        glob: "v*.md",
        targets: ["codex:.codex/agents/vupd.toml"],
      }),
    );
    const hashBefore = readOriginsFile()["agent:vupd"].hash;
    expect(existsSync(join(vendorDir("vupd"), "v1.md"))).toBe(true);
    expect(existsSync(join(vendorDir("vupd"), "v2.md"))).toBe(false);

    // Add a second matching file at the source.
    writeFileSync(join(projectRoot, "vsrc", "v2.md"), "two\n");
    const code = await runLoadout({
      action: "update",
      name: "vupd",
      overlayPath,
      originsPath,
      vendorDir,
    });
    expect(code).toBe(0);
    // The vendored dir is fully replaced — now carries both files.
    expect(existsSync(join(vendorDir("vupd"), "v1.md"))).toBe(true);
    expect(existsSync(join(vendorDir("vupd"), "v2.md"))).toBe(true);
    expect(readOriginsFile()["agent:vupd"].hash).not.toBe(hashBefore);
  });

  it("FR-151/FR-158: hash advances when frontmatter.claude.md mutates", async () => {
    // Seed an agent with a frontmatter.md sidecar. The hash is folded over
    // BOTH files (canonical + sidecar). Mutating only the sidecar must still
    // cause `update` to re-vendor and report a hash advance — proving the
    // sidecar bytes participate in the content hash.
    writeFileSync(
      join(projectRoot, "canon", "frontmatter.claude.md"),
      "---\nname: fmhash\nv: 1\n---\n",
    );
    await seedAdd("fmhash");
    expect(existsSync(join(vendorDir("fmhash"), "frontmatter.claude.md"))).toBe(true);
    const hashBefore = readOriginsFile()["agent:fmhash"].hash;

    // Mutate ONLY the sidecar — the canonical x.md is untouched.
    writeFileSync(
      join(projectRoot, "canon", "frontmatter.claude.md"),
      "---\nname: fmhash\nv: 2\n---\n",
    );
    const code = await runLoadout({
      action: "update",
      name: "fmhash",
      overlayPath,
      originsPath,
      vendorDir,
    });
    expect(code).toBe(0);
    // Re-vendored sidecar reflects the new bytes.
    expect(
      readFileSync(join(vendorDir("fmhash"), "frontmatter.claude.md"), "utf-8"),
    ).toBe("---\nname: fmhash\nv: 2\n---\n");
    // Hash advanced (sidecar participates in the content hash).
    expect(readOriginsFile()["agent:fmhash"].hash).not.toBe(hashBefore);
  });
});

// ---------------------------------------------------------------------------
// FR-148: github origin (add + update) — fetch boundary STUBBED via the
// injectable fetchRepo / listReleases seams (L-159/L-173: never vi.mock the
// SUT; stub the network boundary instead).
// ---------------------------------------------------------------------------

/**
 * Stage a fixture repo on disk and return a FetchRepoFn that resolves to it.
 * The returned repo dir carries an `igris.json` + the canonical files. Each
 * call records the spec it was invoked with (so `update` re-fetch can be
 * asserted). `cleanup` is a no-op here — the staged dir is owned by the test.
 */
function makeStubFetch(opts: {
  repoDir: string;
  sha?: string;
  calls?: GithubSpec[];
}): FetchRepoFn {
  return async (spec: GithubSpec): Promise<FetchedRepo> => {
    opts.calls?.push(spec);
    return {
      dir: opts.repoDir,
      sha: opts.sha ?? "0123456789abcdef0123456789abcdef01234567",
      cleanup: () => {
        /* test owns the dir */
      },
    };
  };
}

function makeStubReleases(tags: string[]): ListReleasesFn {
  return async () => tags;
}

describe("loadout add — github origin (stubbed fetch)", () => {
  let repoDir: string;

  beforeEach(() => {
    repoDir = join(tmpRoot, "ghrepo");
    mkdirSync(join(repoDir, "agents"), { recursive: true });
    writeFileSync(join(repoDir, "agents", "mypack.md"), "# mypack\nbody\n");
    writeFileSync(
      join(repoDir, "igris.json"),
      JSON.stringify({
        version: 1,
        agents: [
          {
            name: "mypack",
            canonical: { dir: "agents", versioned: false, file: "mypack.md" },
            targets: [{ type: "claude", path: ".claude/agents/mypack.md" }],
          },
        ],
      }),
    );
  });

  it("parses + vendors + records a github origin (single-entry manifest)", async () => {
    const code = await runLoadout({
      action: "add",
      name: "mypack",
      from: "github:owner/repo@v1.0.0",
      targets: ["claude:.claude/agents/mypack.md"],
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      fetchRepo: makeStubFetch({ repoDir }),
    });
    expect(code).toBe(0);

    // Vendored copy is byte-equal to the fixture.
    const vendored = join(vendorDir("mypack"), "mypack.md");
    expect(existsSync(vendored)).toBe(true);
    expect(readFileSync(vendored, "utf-8")).toBe(
      readFileSync(join(repoDir, "agents", "mypack.md"), "utf-8"),
    );

    // Overlay entry points canonical.dir at the vendored copy.
    const overlay = readOverlayFile() as {
      agents: { name: string; layer: string; canonical: Record<string, unknown> }[];
    };
    expect(overlay.agents[0].name).toBe("mypack");
    expect(overlay.agents[0].canonical.dir).toBe(vendorDir("mypack"));

    // origins.json carries a github origin.
    const origins = readOriginsFile() as Record<string, Record<string, unknown>>;
    expect(origins["agent:mypack"].type).toBe("github");
    expect(origins["agent:mypack"].repo).toBe("owner/repo");
    expect(origins["agent:mypack"].ref).toBe("v1.0.0");
    expect(origins["agent:mypack"].sha).toBe(
      "0123456789abcdef0123456789abcdef01234567",
    );
    expect(origins["agent:mypack"].hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("selects the named surface from a multi-entry repo manifest", async () => {
    mkdirSync(join(repoDir, "b"), { recursive: true });
    writeFileSync(join(repoDir, "b", "beta.md"), "# beta\n");
    writeFileSync(
      join(repoDir, "igris.json"),
      JSON.stringify({
        version: 1,
        agents: [
          {
            name: "mypack",
            canonical: { dir: "agents", versioned: false, file: "mypack.md" },
            targets: [{ type: "claude", path: ".claude/agents/mypack.md" }],
          },
          {
            name: "beta",
            canonical: { dir: "b", versioned: false, file: "beta.md" },
            targets: [{ type: "claude", path: ".claude/agents/beta.md" }],
          },
        ],
      }),
    );
    const code = await runLoadout({
      action: "add",
      name: "beta",
      from: "github:owner/repo@v1.0.0",
      targets: ["claude:.claude/agents/beta.md"],
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      fetchRepo: makeStubFetch({ repoDir }),
    });
    expect(code).toBe(0);
    expect(existsSync(join(vendorDir("beta"), "beta.md"))).toBe(true);
  });

  it("errors (exit 1) when <name> matches no surface in a multi-entry manifest", async () => {
    writeFileSync(
      join(repoDir, "igris.json"),
      JSON.stringify({
        version: 1,
        agents: [
          {
            name: "alpha",
            canonical: { dir: "agents", versioned: false, file: "mypack.md" },
            targets: [{ type: "claude", path: ".claude/agents/alpha.md" }],
          },
          {
            name: "beta",
            canonical: { dir: "agents", versioned: false, file: "mypack.md" },
            targets: [{ type: "claude", path: ".claude/agents/beta.md" }],
          },
        ],
      }),
    );
    const code = await runLoadout({
      action: "add",
      name: "gamma",
      from: "github:owner/repo@v1.0.0",
      targets: ["claude:.claude/agents/gamma.md"],
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      fetchRepo: makeStubFetch({ repoDir }),
    });
    expect(code).toBe(1);
    expect(existsSync(vendorDir("gamma"))).toBe(false);
    expect(existsSync(originsPath)).toBe(false);
  });

  it("scopes the canonical dir under a #subdir", async () => {
    // Move the fixture under packs/.
    mkdirSync(join(repoDir, "packs", "agents"), { recursive: true });
    writeFileSync(join(repoDir, "packs", "agents", "mypack.md"), "# scoped\n");
    const code = await runLoadout({
      action: "add",
      name: "mypack",
      from: "github:owner/repo@v1.0.0#packs",
      targets: ["claude:.claude/agents/mypack.md"],
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      fetchRepo: makeStubFetch({ repoDir }),
    });
    expect(code).toBe(0);
    expect(readFileSync(join(vendorDir("mypack"), "mypack.md"), "utf-8")).toBe(
      "# scoped\n",
    );
    const origins = readOriginsFile() as Record<string, Record<string, unknown>>;
    expect(origins["agent:mypack"].subdir).toBe("packs");
  });

  it("rejects a bad repo manifest (exit 1, no vendor)", async () => {
    writeFileSync(join(repoDir, "igris.json"), JSON.stringify({ version: 2 }));
    const code = await runLoadout({
      action: "add",
      name: "mypack",
      from: "github:owner/repo@v1.0.0",
      targets: ["claude:.claude/agents/mypack.md"],
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      fetchRepo: makeStubFetch({ repoDir }),
    });
    expect(code).toBe(1);
    expect(existsSync(vendorDir("mypack"))).toBe(false);
  });

  it("rejects a bad spec (exit 2) WITHOUT attempting a fetch", async () => {
    const calls: GithubSpec[] = [];
    const code = await runLoadout({
      action: "add",
      name: "mypack",
      from: "github:owner/repo", // no @ref
      targets: ["claude:.claude/agents/mypack.md"],
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      fetchRepo: makeStubFetch({ repoDir, calls }),
    });
    expect(code).toBe(2);
    expect(calls).toHaveLength(0); // parse precedes fetch
  });

  it("surfaces a fetch failure as exit 1 (actionable error)", async () => {
    const code = await runLoadout({
      action: "add",
      name: "mypack",
      from: "github:owner/private@v1.0.0",
      targets: ["claude:.claude/agents/mypack.md"],
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      fetchRepo: async () => {
        throw new Error(
          "cannot fetch owner/private@v1.0.0: 404. If this is a private repo, run 'gh auth login'.",
        );
      },
    });
    expect(code).toBe(1);
    expect(existsSync(vendorDir("mypack"))).toBe(false);
  });

  it("rejects a path-traversal manifest (canonical.dir escapes repo) — no vendor", async () => {
    // A malicious repo manifest whose canonical.dir tries to escape the fetched
    // repo root. The fetch SEAM is stubbed (no network); the staged repo dir
    // carries the hostile manifest. selectSurface's containment guard must
    // reject BEFORE vendoring anything.
    writeFileSync(
      join(repoDir, "igris.json"),
      JSON.stringify({
        version: 1,
        agents: [
          {
            name: "mypack",
            canonical: {
              dir: "../../../../../../etc",
              versioned: false,
              file: "passwd",
            },
            targets: [{ type: "claude", path: ".claude/agents/mypack.md" }],
          },
        ],
      }),
    );
    const code = await runLoadout({
      action: "add",
      name: "mypack",
      from: "github:owner/repo@v1.0.0",
      targets: ["claude:.claude/agents/mypack.md"],
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      fetchRepo: makeStubFetch({ repoDir }),
    });
    expect(code).toBe(1);
    // Nothing vendored, no origin recorded, no overlay written.
    expect(existsSync(vendorDir("mypack"))).toBe(false);
    expect(existsSync(originsPath)).toBe(false);
    expect(existsSync(overlayPath)).toBe(false);
  });

  it("rejects a symlinked canonical.dir escaping the repo (clone-tier vuln) — no vendor", async () => {
    // Simulate what the gh/git clone tiers materialize for a repo that checks
    // in `canonical.dir` as a symlink pointing OUTSIDE the fetched repo root.
    // Lexical `..` containment passes (the link's own path is under repo); the
    // realpath guard must reject the dereferenced out-of-repo target before any
    // copyFileSync vendors host files into ~/.igris/loadout/.
    const outside = mkdtempSync(join(tmpdir(), "igris-host-secret-"));
    writeFileSync(join(outside, "passwd"), "root:x:0:0\n");
    // Replace the fixture's real `agents/` dir with a symlink to `outside`.
    rmSync(join(repoDir, "agents"), { recursive: true, force: true });
    try {
      symlinkSync(outside, join(repoDir, "agents"));
    } catch {
      // Sandbox without symlink perms — skip.
      rmSync(outside, { recursive: true, force: true });
      return;
    }
    writeFileSync(
      join(repoDir, "igris.json"),
      JSON.stringify({
        version: 1,
        agents: [
          {
            name: "mypack",
            canonical: { dir: "agents", versioned: false, file: "passwd" },
            targets: [{ type: "claude", path: ".claude/agents/mypack.md" }],
          },
        ],
      }),
    );
    const code = await runLoadout({
      action: "add",
      name: "mypack",
      from: "github:owner/repo@v1.0.0",
      targets: ["claude:.claude/agents/mypack.md"],
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      fetchRepo: makeStubFetch({ repoDir }),
    });
    rmSync(outside, { recursive: true, force: true });
    expect(code).toBe(1);
    // The host file was NOT vendored; no origin, no overlay.
    expect(existsSync(vendorDir("mypack"))).toBe(false);
    expect(existsSync(originsPath)).toBe(false);
    expect(existsSync(overlayPath)).toBe(false);
  });
});

describe("loadout update — github origin (stubbed fetch + releases)", () => {
  let repoDir: string;

  beforeEach(async () => {
    repoDir = join(tmpRoot, "ghrepo-upd");
    mkdirSync(join(repoDir, "agents"), { recursive: true });
    writeFileSync(join(repoDir, "agents", "mypack.md"), "# v1\n");
    writeFileSync(
      join(repoDir, "igris.json"),
      JSON.stringify({
        version: 1,
        agents: [
          {
            name: "mypack",
            canonical: { dir: "agents", versioned: false, file: "mypack.md" },
            targets: [{ type: "claude", path: ".claude/agents/mypack.md" }],
          },
        ],
      }),
    );
    // Seed an add at v1.0.0.
    await runLoadout({
      action: "add",
      name: "mypack",
      from: "github:owner/repo@v1.0.0",
      targets: ["claude:.claude/agents/mypack.md"],
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      fetchRepo: makeStubFetch({ repoDir, sha: "aaaaaaaaaaaaaaaa" }),
    });
  });

  it("reports unchanged when the pinned tag is the latest", async () => {
    const code = await runLoadout({
      action: "update",
      name: "mypack",
      overlayPath,
      originsPath,
      vendorDir,
      listReleases: makeStubReleases(["v1.0.0", "v0.9.0"]),
      fetchRepo: makeStubFetch({ repoDir }),
    });
    expect(code).toBe(0);
    const origins = readOriginsFile() as Record<string, Record<string, unknown>>;
    expect(origins["agent:mypack"].ref).toBe("v1.0.0");
    expect(origins["agent:mypack"].sha).toBe("aaaaaaaaaaaaaaaa");
  });

  it("reports no releases found (unchanged) when releases is empty", async () => {
    const code = await runLoadout({
      action: "update",
      name: "mypack",
      overlayPath,
      originsPath,
      vendorDir,
      listReleases: makeStubReleases([]),
      fetchRepo: makeStubFetch({ repoDir }),
    });
    expect(code).toBe(0);
    expect(
      (readOriginsFile() as Record<string, Record<string, unknown>>)[
        "agent:mypack"
      ].ref,
    ).toBe("v1.0.0");
  });

  it("detects a newer release, re-vendors, and advances ref/sha", async () => {
    // Mutate the fixture so the re-vendored bytes differ.
    writeFileSync(join(repoDir, "agents", "mypack.md"), "# v2 fresh\n");
    const calls: GithubSpec[] = [];
    const code = await runLoadout({
      action: "update",
      name: "mypack",
      overlayPath,
      originsPath,
      vendorDir,
      listReleases: makeStubReleases(["v1.0.0", "v1.1.0"]),
      fetchRepo: makeStubFetch({
        repoDir,
        sha: "bbbbbbbbbbbbbbbb",
        calls,
      }),
    });
    expect(code).toBe(0);
    // fetchRepo was re-invoked at the NEW tag.
    expect(calls).toHaveLength(1);
    expect(calls[0].ref).toBe("v1.1.0");
    // origin advanced.
    const origins = readOriginsFile() as Record<string, Record<string, unknown>>;
    expect(origins["agent:mypack"].ref).toBe("v1.1.0");
    expect(origins["agent:mypack"].sha).toBe("bbbbbbbbbbbbbbbb");
    // re-vendored bytes reflect the mutation.
    expect(readFileSync(join(vendorDir("mypack"), "mypack.md"), "utf-8")).toBe(
      "# v2 fresh\n",
    );
  });

  it("--all processes a github origin alongside a path origin", async () => {
    // Add a sibling path origin.
    await runLoadout(
      addOpts({
        name: "localpack",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/localpack.md"],
      }),
    );
    const code = await runLoadout({
      action: "update",
      all: true,
      overlayPath,
      originsPath,
      vendorDir,
      listReleases: makeStubReleases(["v1.0.0"]),
      fetchRepo: makeStubFetch({ repoDir }),
    });
    expect(code).toBe(0);
    // Both origins are intact; github stayed at v1.0.0.
    const origins = readOriginsFile() as Record<string, Record<string, unknown>>;
    expect(origins["agent:mypack"].type).toBe("github");
    expect(origins["agent:localpack"].type).toBe("path");
  });
});

// ---------------------------------------------------------------------------
// Integration (real adapter + real validator) — the parity closer.
// ---------------------------------------------------------------------------

function toolingAvailable(): boolean {
  try {
    execFileSync("bash", ["-c", "command -v python3"], { timeout: HR_SPAWN_TIMEOUT_MS, stdio: "ignore" });
    return existsSync(COMPILE_SH) && existsSync(COMMON_SH) && existsSync(SCHEMA);
  } catch {
    return false;
  }
}

describe("loadout integration (real compile_harnesses.sh + validate_manifest)", () => {
  let brainDir: string;
  let fixtureRoot: string;
  const prevBrainEnv = process.env.IGRIS_BRAIN_DIR;

  beforeEach(() => {
    brainDir = join(tmpRoot, "brain");
    mkdirSync(join(brainDir, "loadout"), { recursive: true });
    fixtureRoot = join(tmpRoot, "fixture");
    // Canonical prompt (unversioned) at canon/mycustom.md. FR-152: includes
    // inline frontmatter so the TD-195 fallback in resolve_or_extract_frontmatter
    // (compile_harnesses.sh) can produce a TOML for the codex target.
    mkdirSync(join(fixtureRoot, "canon"), { recursive: true });
    writeFileSync(
      join(fixtureRoot, "canon", "mycustom.md"),
      "---\nname: mycustom\ndescription: personal agent\n---\n\n# mycustom\n\nPersonal agent body.\n",
    );
    // Target dir for the produced codex harness. (We use a codex target, not
    // claude: under FR-152/FR-159 claude is a loadout-anchored symlink to an
    // assembled harness.md, while the codex target is a loadout-anchored
    // symlink to a TS-assembled `harness.codex.toml` — proving auto-discovery
    // produced output without a pre-seeded target. The legacy
    // `sync_codex_agents.sh` was retired by FR-159; the test still asserts
    // a real .toml exists at the target path because the symlink resolves to
    // the loadout-resident assembled file.)
    mkdirSync(join(fixtureRoot, ".codex", "agents"), { recursive: true });
    // Base manifest with ONE base agent of a DIFFERENT name (so no collision).
    writeFileSync(
      join(fixtureRoot, "harness-manifest.json"),
      JSON.stringify({
        version: 1,
        agents: [
          {
            name: "baseonly",
            canonical: { dir: "canon", versioned: false, file: "mycustom.md" },
            targets: [{ type: "claude", path: ".claude/agents/baseonly.md" }],
          },
        ],
      }),
    );
  });

  afterEach(() => {
    if (prevBrainEnv === undefined) {
      delete process.env.IGRIS_BRAIN_DIR;
    } else {
      process.env.IGRIS_BRAIN_DIR = prevBrainEnv;
    }
  });

  it("copy-mode overlay is auto-discovered + the REAL compiler resolves the vendored canonical, and validate_manifest passes", async () => {
    if (!toolingAvailable()) {
      // Graceful skip on a minimal box (no bash/python3 or no adapters).
      return;
    }

    // Write the overlay via the REAL verb into the sandboxed brain loadout,
    // using the same paths the adapter auto-discovers (no test seams here:
    // exercise loadoutOverlayPath()/loadoutAgentDirPath()/loadoutOriginsPath()
    // via IGRIS_BRAIN_DIR so the verb + adapter agree automatically).
    process.env.IGRIS_BRAIN_DIR = brainDir;
    const writtenOverlay = join(
      brainDir,
      "loadout",
      "harness-manifest.personal.json",
    );
    const addCode = await runLoadout({
      action: "add",
      name: "mycustom",
      from: "canon/mycustom.md",
      targets: ["codex:.codex/agents/mycustom.toml"],
      projectRoot: fixtureRoot,
    });
    expect(addCode).toBe(0);
    expect(existsSync(writtenOverlay)).toBe(true);
    // TD-191 L-517: the vendored agent copy lives at loadout/agents/<name>/.
    const vendored = join(brainDir, "loadout", "agents", "mycustom", "mycustom.md");
    expect(existsSync(vendored)).toBe(true);
    // The L-517 invariant: nothing loose at the loadout root (only catalog
    // files + typed subfolders).
    const loadoutRoot = join(brainDir, "loadout");
    const rootEntries = readdirSync(loadoutRoot).sort();
    // Allow: harness-manifest.personal.json, origins.json, agents/, plus any
    // future typed subfolder if the test happened to seed one (here: agents/).
    for (const entry of rootEntries) {
      expect(
        entry === "harness-manifest.personal.json" ||
          entry === "origins.json" ||
          entry === "agents" ||
          entry === "skills" ||
          entry === "body-exceptions",
      ).toBe(true);
    }

    // (AC4) The overlay passes the REAL validate_manifest — closes the
    // TS-validator-vs-schema parity loop end-to-end (schema-clean under option b).
    const validate = execFileSync(
      "bash",
      [
        "-c",
        `source "${COMMON_SH}" && validate_manifest "${writtenOverlay}" "${SCHEMA}"`,
      ],
      { timeout: HR_SPAWN_TIMEOUT_MS, encoding: "utf-8", env: { ...process.env, IGRIS_BRAIN_DIR: brainDir } },
    );
    expect(typeof validate).toBe("string");

    // (AC5) Run the REAL compiler with NO --overlay flag → it must
    // auto-discover the personal overlay AND resolve the ABSOLUTE vendored
    // canonical.dir verbatim (the patched 3-case resolution) → produce the
    // declared target. This proves the core/ compiler edit works end-to-end.
    execFileSync(
      "bash",
      [COMPILE_SH, "--project-root", fixtureRoot, "--filter", "mycustom"],
      { timeout: HR_SPAWN_TIMEOUT_MS, encoding: "utf-8", env: { ...process.env, IGRIS_BRAIN_DIR: brainDir } },
    );
    expect(
      existsSync(join(fixtureRoot, ".codex", "agents", "mycustom.toml")),
    ).toBe(true);
  });

  it("after update re-vendors mutated source, the REAL compiler reflects the UPDATED bytes", async () => {
    if (!toolingAvailable()) {
      return;
    }
    process.env.IGRIS_BRAIN_DIR = brainDir;
    const addCode = await runLoadout({
      action: "add",
      name: "mycustom",
      from: "canon/mycustom.md",
      targets: ["codex:.codex/agents/mycustom.toml"],
      projectRoot: fixtureRoot,
    });
    expect(addCode).toBe(0);

    // Mutate the SOURCE, then update (re-vendor).
    writeFileSync(
      join(fixtureRoot, "canon", "mycustom.md"),
      "---\nname: mycustom\ndescription: personal agent\n---\n\n# mycustom\n\nUPDATED personal agent body marker XYZZY.\n",
    );
    const updCode = await runLoadout({
      action: "update",
      name: "mycustom",
      projectRoot: fixtureRoot,
    });
    expect(updCode).toBe(0);

    // Compile reads the VENDORED copy (now updated), not the origin.
    execFileSync(
      "bash",
      [COMPILE_SH, "--project-root", fixtureRoot, "--filter", "mycustom"],
      { timeout: HR_SPAWN_TIMEOUT_MS, encoding: "utf-8", env: { ...process.env, IGRIS_BRAIN_DIR: brainDir } },
    );
    const produced = readFileSync(
      join(fixtureRoot, ".codex", "agents", "mycustom.toml"),
      "utf-8",
    );
    expect(produced).toContain("XYZZY");
  });

  it("add-skill overlay: REAL compiler --surface skills DELEGATES both blocks' sources to the `skills` CLI (multi-source, FR-212d)", async () => {
    if (!toolingAvailable()) {
      return;
    }
    process.env.IGRIS_BRAIN_DIR = brainDir;

    // FR-212d Phase 2: `compile --surface skills` no longer projects per-skill
    // symlinks at the manifest `targets[].path`. The custom engine was retired;
    // `project_skills` now shells to `igris loadout project-skills --source
    // <root>` → `skills add <root> -g -a <all harnesses>`, which places EVERY skill
    // under each distinct source root into the universal store
    // (`~/.agents/skills/<name>` + `~/.claude/skills/<name>`). The per-block
    // `targets[].path` + cross-source-isolation concepts are MOOT (the `skills`
    // CLI keys placement by skill NAME in a shared store). This test sandboxes
    // HOME so the real `skills` CLI writes into tmp (NEVER the dev's real home)
    // and asserts BOTH blocks' sources (core `alpha` + personal vendored `mine`)
    // were projected — proving the multi-source delegate dispatch ran for each
    // distinct source root. (Per-harness placement detail is the smoke gate's job.)
    const homeBackup = process.env.HOME;
    const homeSandbox = join(tmpRoot, "delegate-home");
    mkdirSync(homeSandbox, { recursive: true });
    process.env.HOME = homeSandbox;
    // FR-218 (mechanism B): this fixture declares applicable (global-scope)
    // skills blocks, so the consumer compile now ALSO (re)projects the repo
    // surfaces-manifest.json core source (`~/.igris/core/skills` →
    // <homeSandbox>/.igris/core/skills). Seed it so the `skills` CLI delegate
    // projects it cleanly (a real install always has this dir; never the dev's
    // real ~/.igris — HOME is sandboxed above).
    mkdirSync(join(homeSandbox, ".igris", "core", "skills", "zcore"), {
      recursive: true,
    });
    writeFileSync(
      join(homeSandbox, ".igris", "core", "skills", "zcore", "SKILL.md"),
      "---\nname: zcore\ndescription: repo core skill\n---\nZCORE BODY\n",
    );
    try {
      // TD-191 semantics: `surfaces.skills` is an ARRAY of sibling blocks, each
      // with its OWN source. The core block uses its own skills source; the
      // personal block carries a DIFFERENT source (vendored under
      // ~/.igris/loadout/skills/<name>/).
      const coreSkillsRoot = join(fixtureRoot, "skills-core");
      mkdirSync(join(coreSkillsRoot, "alpha"), { recursive: true });
      writeFileSync(
        join(coreSkillsRoot, "alpha", "SKILL.md"),
        "---\nname: alpha\ndescription: core alpha\n---\nALPHA CORE BODY\n",
      );

      const personalSkillsRoot = join(fixtureRoot, "skills-mine");
      mkdirSync(join(personalSkillsRoot, "mine"), { recursive: true });
      writeFileSync(
        join(personalSkillsRoot, "mine", "SKILL.md"),
        "---\nname: mine\ndescription: personal mine\n---\nMINE PERSONAL BODY\n",
      );

      const coreOut = join(fixtureRoot, "gemini-core");
      const personalOut = join(fixtureRoot, "gemini-personal");
      writeFileSync(
        join(fixtureRoot, "harness-manifest.json"),
        JSON.stringify({
          version: 1,
          agents: [],
          surfaces: {
            skills: [
              {
                source: coreSkillsRoot,
                layer: "core",
                targets: [{ type: "claude", method: "symlink", path: coreOut }],
              },
            ],
          },
        }),
      );

      // Write the personal overlay via the REAL verb (TD-191 copy-vendor mode,
      // namespaced origin, loadout/skills/<name>/ vendored tree) — UNCHANGED by
      // FR-212d (the add-skill store path is independent of the projection engine).
      const writtenOverlay = join(
        brainDir,
        "loadout",
        "harness-manifest.personal.json",
      );
      const addCode = await runLoadout({
        action: "add-skill",
        name: "mine",
        from: join(personalSkillsRoot, "mine"),
        targets: [`claude:symlink:${personalOut}`],
        projectRoot: fixtureRoot,
      });
      expect(addCode).toBe(0);
      expect(existsSync(writtenOverlay)).toBe(true);
      // Vendored tree lives under loadout/skills/<name>/ per L-517.
      const vendoredSkill = join(
        brainDir,
        "loadout",
        "skills",
        "mine",
        "mine",
        "SKILL.md",
      );
      expect(existsSync(vendoredSkill)).toBe(true);

      // The overlay passes the REAL validate_manifest (surfaces sub-shape).
      const validate = execFileSync(
        "bash",
        [
          "-c",
          `source "${COMMON_SH}" && validate_manifest "${writtenOverlay}" "${SCHEMA}"`,
        ],
        { timeout: HR_SPAWN_TIMEOUT_MS, encoding: "utf-8", env: { ...process.env, IGRIS_BRAIN_DIR: brainDir } },
      );
      expect(typeof validate).toBe("string");

      // Run the REAL compiler restricted to the skills surface. It auto-discovers
      // the personal overlay, concatenates blocks (core + personal), and DELEGATES
      // each distinct source root to `skills add` (HOME is sandboxed).
      //
      // TD-434 (2026-08-31): IGRIS_CLI is pinned to THIS repo's built dist,
      // exactly as the FR-218 tests below do. Without it the compiler falls
      // back to a bare `igris` on PATH — which resolved to whatever global
      // install the dev machine had (testing the wrong artifact) and was
      // `igris: command not found` ×3 on the CI runner (rehearsal run
      // 33398567719, the first time this test ever executed in CI).
      execFileSync(
        "bash",
        [COMPILE_SH, "--project-root", fixtureRoot, "--surface", "skills"],
        {
          timeout: HR_SPAWN_TIMEOUT_MS, encoding: "utf-8",
          env: {
            ...process.env,
            IGRIS_BRAIN_DIR: brainDir,
            HOME: homeSandbox,
            IGRIS_CLI: `node ${join(REPO_ROOT, "cli", "dist", "index.js")}`,
          },
        },
      );

      // FR-212d delegate placement: claude-code → ~/.claude/skills; EVERY OTHER
      // harness in `skillAgentIds()` → the shared universal store
      // ~/.agents/skills. Stated as the property, not a count: this read "the
      // other 4 / harnesses" until TD-367 round 7 and was one short (every
      // declared harness carries an `agent_id`, so the universal store serves
      // five). It survived every round because it is doubly invisible — the noun
      // WRAPPED to the next line (limit #2) inside a directory the source walk
      // PRUNES (limit #6). BOTH blocks'
      // sources were projected (core `alpha` from skills-core, personal `mine`
      // from the vendored loadout tree) — proving the multi-source dispatch ran.
      const claudeAlpha = join(homeSandbox, ".claude", "skills", "alpha", "SKILL.md");
      const claudeMine = join(homeSandbox, ".claude", "skills", "mine", "SKILL.md");
      expect(existsSync(claudeAlpha)).toBe(true);
      expect(existsSync(claudeMine)).toBe(true);
      // The bodies prove each block's OWN source was read (core vs personal).
      expect(readFileSync(claudeAlpha, "utf-8")).toContain("ALPHA CORE BODY");
      expect(readFileSync(claudeMine, "utf-8")).toContain("MINE PERSONAL BODY");
      // The manifest `targets[].path` (custom-engine concept) is NOT honored by
      // the delegate — no per-skill symlink lands there anymore.
      expect(existsSync(join(coreOut, "alpha"))).toBe(false);
      expect(existsSync(join(personalOut, "mine"))).toBe(false);
    } finally {
      process.env.HOME = homeBackup;
    }
  });

  it("FR-218: NON-OWNER consumer compile --surface skills (re)projects GLOBAL core skills (core declared ONLY in surfaces-manifest.json) — the 2026-06-30 prune regression", { timeout: HR_FR218_TEST_TIMEOUT_MS }, async () => {
    if (!toolingAvailable()) {
      return;
    }
    process.env.IGRIS_BRAIN_DIR = brainDir;

    // The literal incident: core skills are declared ONLY in the global,
    // core-owned surfaces-manifest.json (`source: ~/.igris/core/skills`), NOT in
    // the consumer project's own manifest, and the consumer does NOT own that
    // file. Pre-FR-218 the ownership gate dropped the core source for any
    // non-owner compile, so a consumer `compile --surface skills` rebuilt the
    // ONE global `skills` store from personal-only and PRUNED the core skills.
    // Under mechanism (B), the personal skill added below (fr218mine) IS the
    // (B) trigger — a consumer compile carrying a personal/project skill block
    // re-affirms core alongside it (an agent-only / no-personal compile stays a
    // no-op; covered by the bats SAFETY test). This sandboxes HOME so the real
    // `skills` CLI writes into tmp (NEVER the dev's real ~/.claude|~/.agents) and
    // proves BOTH the core skill AND the personal skill coexist post-compile. The
    // existing ":4549" delegate test injects the core block into the PROJECT'S
    // OWN manifest — sidestepping the gate; this test does NOT (the blind-spot
    // FR-218 closes).
    const homeBackup = process.env.HOME;
    const homeSandbox = join(tmpRoot, "fr218-home");
    mkdirSync(homeSandbox, { recursive: true });
    process.env.HOME = homeSandbox;
    const repoCli = `node ${join(REPO_ROOT, "cli", "dist", "index.js")}`;
    try {
      // CORE skill at the surfaces-manifest.json source: ~/.igris/core/skills →
      // <homeSandbox>/.igris/core/skills. Declared ONLY here; owned by NO project.
      const coreSkillDir = join(
        homeSandbox,
        ".igris",
        "core",
        "skills",
        "fr218core",
      );
      mkdirSync(coreSkillDir, { recursive: true });
      writeFileSync(
        join(coreSkillDir, "SKILL.md"),
        "---\nname: fr218core\ndescription: core skill\n---\nFR218 CORE BODY\n",
      );

      // The consumer project's OWN manifest carries NO skills block — the ONLY
      // path for core to reach the store is the surfaces-manifest.json + the
      // FR-218 always-union flatten.
      writeFileSync(
        join(fixtureRoot, "harness-manifest.json"),
        JSON.stringify({ version: 1, agents: [] }),
      );

      // A PERSONAL skill via the REAL add-skill verb (writes the overlay the
      // compiler auto-discovers). Distinct source root from core.
      const personalSkillsRoot = join(fixtureRoot, "skills-mine");
      mkdirSync(join(personalSkillsRoot, "fr218mine"), { recursive: true });
      writeFileSync(
        join(personalSkillsRoot, "fr218mine", "SKILL.md"),
        "---\nname: fr218mine\ndescription: personal mine\n---\nFR218 MINE BODY\n",
      );
      const addCode = await runLoadout({
        action: "add-skill",
        name: "fr218mine",
        from: join(personalSkillsRoot, "fr218mine"),
        targets: [`claude:symlink:${join(fixtureRoot, "out-mine")}`],
        projectRoot: fixtureRoot,
      });
      expect(addCode).toBe(0);

      // Run the REAL compiler from the CONSUMER project (NON-owner of the
      // surfaces-manifest.json). HOME + IGRIS_BRAIN_DIR sandboxed; IGRIS_CLI
      // points at the repo dist so the delegate runs repo code.
      const compileRes = spawnSync(
        "bash",
        [COMPILE_SH, "--project-root", fixtureRoot, "--surface", "skills"],
        {
          timeout: HR_SPAWN_TIMEOUT_MS, encoding: "utf-8",
          env: {
            ...process.env,
            IGRIS_BRAIN_DIR: brainDir,
            HOME: homeSandbox,
            IGRIS_CLI: repoCli,
          },
        },
      );
      // The WARN is a stderr diagnostic (like the real adapter); merge the
      // streams the way parseHarnessOutput's defaultAdapterCapture does.
      const out = `${compileRes.stdout ?? ""}${compileRes.stderr ?? ""}`;
      expect(compileRes.status).toBe(0);
      // FR-218: the loud non-pruning WARN fired (a non-owner touched the global
      // store) — and the retired SKIPPED literal is gone.
      expect(out).toContain("WARN  core skills are");
      expect(out).not.toContain("SKIPPED core surfaces");

      // The CORE skill is STILL projected (NOT pruned) — both stores, reachable.
      const claudeCore = join(
        homeSandbox,
        ".claude",
        "skills",
        "fr218core",
        "SKILL.md",
      );
      const agentsCore = join(
        homeSandbox,
        ".agents",
        "skills",
        "fr218core",
        "SKILL.md",
      );
      expect(existsSync(claudeCore)).toBe(true);
      expect(existsSync(agentsCore)).toBe(true);
      expect(readFileSync(claudeCore, "utf-8")).toContain("FR218 CORE BODY");

      // The PERSONAL skill COEXISTS in the SAME global store (multi-source union).
      const claudeMine = join(
        homeSandbox,
        ".claude",
        "skills",
        "fr218mine",
        "SKILL.md",
      );
      const agentsMine = join(
        homeSandbox,
        ".agents",
        "skills",
        "fr218mine",
        "SKILL.md",
      );
      expect(existsSync(claudeMine)).toBe(true);
      expect(existsSync(agentsMine)).toBe(true);
      expect(readFileSync(claudeMine, "utf-8")).toContain("FR218 MINE BODY");

      // §18.1 drift twin (SAME fixture): a non-owner check --surface skills
      // re-derives the IDENTICAL source set (core always unioned) — a clean
      // idempotent re-projection (exit 0 → execFileSync does NOT throw) + the
      // same loud WARN, never a false prune/drift flag.
      const CHECK_SH = join(ADAPTER_DIR, "check_harness_drift.sh");
      const driftRes = spawnSync(
        "bash",
        [CHECK_SH, "--project-root", fixtureRoot, "--surface", "skills"],
        {
          timeout: HR_SPAWN_TIMEOUT_MS, encoding: "utf-8",
          env: {
            ...process.env,
            IGRIS_BRAIN_DIR: brainDir,
            HOME: homeSandbox,
            IGRIS_CLI: repoCli,
          },
        },
      );
      const driftOut = `${driftRes.stdout ?? ""}${driftRes.stderr ?? ""}`;
      expect(driftRes.status).toBe(0);
      expect(driftOut).toContain("WARN  core skills are");
      expect(driftOut).toContain("in sync");
      expect(driftOut).not.toContain("SKIPPED core surfaces");
    } finally {
      process.env.HOME = homeBackup;
    }
  });

  it("INTEGRATION #11: REAL validate_manifest accepts the writer's array-shape overlay (jsonschema + structural-fallback agree)", async () => {
    if (!toolingAvailable()) {
      return;
    }
    // L-159/L-173: subprocess validate_manifest, no vi.mock of the bash.
    // This closes the schema/structural-fallback parity loop end-to-end.
    process.env.IGRIS_BRAIN_DIR = brainDir;

    // Stage TWO sibling personal skills so the writer produces a 2-block
    // overlay array — the post-TD-191 shape. Empty base manifest (no core
    // skills) keeps the merge guard from rejecting; we're just exercising
    // the validator against a multi-block array overlay.
    const skillsRoot = join(fixtureRoot, "skills");
    mkdirSync(join(skillsRoot, "alpha"), { recursive: true });
    writeFileSync(
      join(skillsRoot, "alpha", "SKILL.md"),
      "---\nname: alpha\ndescription: a\n---\nalpha body\n",
    );
    mkdirSync(join(skillsRoot, "beta"), { recursive: true });
    writeFileSync(
      join(skillsRoot, "beta", "SKILL.md"),
      "---\nname: beta\ndescription: b\n---\nbeta body\n",
    );
    // Base manifest carries NO skills block (empty agents + no surfaces).
    writeFileSync(
      join(fixtureRoot, "harness-manifest.json"),
      JSON.stringify({ version: 1, agents: [] }),
    );

    const writtenOverlay = join(
      brainDir,
      "loadout",
      "harness-manifest.personal.json",
    );
    // First add-skill: appends block 1.
    expect(
      await runLoadout({
        action: "add-skill",
        name: "alpha",
        from: join(skillsRoot, "alpha"),
        targets: ["agents:symlink:.agents/skills-alpha"],
        projectRoot: fixtureRoot,
      }),
    ).toBe(0);
    // Second add-skill (NEW name): appends block 2 (multi-source).
    expect(
      await runLoadout({
        action: "add-skill",
        name: "beta",
        from: join(skillsRoot, "beta"),
        targets: ["agents:symlink:.agents/skills-beta"],
        projectRoot: fixtureRoot,
      }),
    ).toBe(0);

    // The overlay is now a 2-block array — confirm shape before validating.
    const overlayJson = JSON.parse(readFileSync(writtenOverlay, "utf-8")) as {
      surfaces?: { skills?: unknown[] };
    };
    expect(Array.isArray(overlayJson.surfaces?.skills)).toBe(true);
    expect(overlayJson.surfaces?.skills).toHaveLength(2);

    // REAL validate_manifest — jsonschema path (when installed) AND the
    // structural fallback both run against the same overlay. The test is
    // green only if BOTH agree on the array contract (the source of truth
    // for the TS-validator-vs-schema parity loop).
    const validate = execFileSync(
      "bash",
      [
        "-c",
        `source "${COMMON_SH}" && validate_manifest "${writtenOverlay}" "${SCHEMA}"`,
      ],
      { timeout: HR_SPAWN_TIMEOUT_MS, encoding: "utf-8", env: { ...process.env, IGRIS_BRAIN_DIR: brainDir } },
    );
    expect(typeof validate).toBe("string");
  });
});

// ---------------------------------------------------------------------------
// FR-161 (FR-160 epic): REAL validate_manifest accepts/rejects a manifest
// carrying `surfaces.mcp_servers`. There is no `add-mcp` verb yet (FR-162), so
// these tests write the manifest file DIRECTLY and exercise the real bash
// `validate_manifest` subprocess (L-159/L-173: no vi.mock of the bash). This
// closes the schema/structural-fallback parity loop for the new surface — the
// jsonschema path (when `import jsonschema` succeeds) AND the structural
// fallback must BOTH agree.
// ---------------------------------------------------------------------------
describe("loadout integration — FR-161 mcp_servers (real validate_manifest)", () => {
  let mcpTmp: string;

  const wellFormedMcpManifest = {
    version: 1,
    agents: [],
    surfaces: {
      mcp_servers: [
        {
          name: "igris-brain",
          canonical: {
            command: "node",
            args: ["/p/index.js"],
            env: { KEY: "${VAR}" },
          },
          targets: [
            { type: "claude", method: "merge" },
            { type: "opencode", method: "merge", enabled: true },
          ],
        },
      ],
    },
  };

  beforeEach(() => {
    mcpTmp = mkdtempSync(join(tmpdir(), "igris-fr161-"));
  });

  afterEach(() => {
    rmSync(mcpTmp, { recursive: true, force: true });
  });

  const runValidate = (manifest: unknown): string =>
    execFileSync(
      "bash",
      ["-c", (() => {
        const p = join(mcpTmp, "manifest.json");
        writeFileSync(p, JSON.stringify(manifest));
        return `source "${COMMON_SH}" && validate_manifest "${p}" "${SCHEMA}"`;
      })()],
      { timeout: HR_SPAWN_TIMEOUT_MS, encoding: "utf-8", env: { ...process.env } },
    );

  // 12. Accepts the well-formed mcp_servers manifest (jsonschema + fallback).
  it("INTEGRATION #12: accepts a well-formed mcp_servers manifest", () => {
    if (!toolingAvailable()) {
      return;
    }
    expect(typeof runValidate(wellFormedMcpManifest)).toBe("string");
  });

  // 13. Rejects an unknown block key (additionalProperties:false).
  it("INTEGRATION #13: rejects an unknown mcp_servers block key", () => {
    if (!toolingAvailable()) {
      return;
    }
    const bad = JSON.parse(
      JSON.stringify(wellFormedMcpManifest),
    ) as typeof wellFormedMcpManifest & {
      surfaces: { mcp_servers: Array<Record<string, unknown>> };
    };
    bad.surfaces.mcp_servers[0].bogus = 1;
    expect(() => runValidate(bad)).toThrow();
  });

  // 14. Rejects a non-MCP target type (agents) the same way (proves the
  //     SEPARATE enum holds in the bash structural fallback too).
  it("INTEGRATION #14: rejects a non-MCP target type (agents)", () => {
    if (!toolingAvailable()) {
      return;
    }
    const bad = JSON.parse(
      JSON.stringify(wellFormedMcpManifest),
    ) as typeof wellFormedMcpManifest;
    bad.surfaces.mcp_servers[0].targets = [
      { type: "agents", method: "merge" },
    ] as never;
    expect(() => runValidate(bad)).toThrow();
  });
});

// ---------------------------------------------------------------------------
// FR-156 — agent TREE vendor + hash + drift-aware update.
//
// Promotes agent vendor from "file-set" (frontmatter.md + system-prompt-vN.md
// only) to "tree vendor" (whole source directory minus skip-list). Closes
// the L-516 violation where supporting files (DECK's routing/+loadout/,
// DESIGNER's archetypes/) lived in the operator's source dir only — making
// the loadout copy non-self-sufficient. Symmetric topology with the TD-191
// skill tree primitives (L-519 §18.1).
//
// Primitives are not exported; tested end-to-end through `runLoadout` —
// the only orthodox surface. Covered axes (architect's L-29 enumeration):
//   - tree vendoring (nested dirs preserved; skip-list excludes correctly)
//   - hash determinism (deterministic + order-independent + harness.md
//     excluded from basis + skip-list excluded)
//   - update axis: content change, file addition, file removal → all flip
//     hash → status=changed; null mutation → status=unchanged
//   - L-515 containment: symlink escapes are dropped from the vendored tree
//   - atomicity: failure rollback leaves no orphan `.tmp-PID` dir
// ---------------------------------------------------------------------------

describe("FR-156: agent tree vendor + hash", () => {
  it("vendors a nested source tree — sibling dirs preserved under the loadout copy", async () => {
    // Source shape mirrors DECK / DESIGNER's actual layout: frontmatter +
    // body + routing/ + loadout/.
    const src = join(projectRoot, "tree_src");
    mkdirSync(src, { recursive: true });
    mkdirSync(join(src, "routing"), { recursive: true });
    mkdirSync(join(src, "loadout"), { recursive: true });
    writeFileSync(
      join(src, "frontmatter.claude.md"),
      "---\nname: t1\ndescription: tree-shaped\n---\n",
    );
    writeFileSync(join(src, "system-prompt-v1.md"), "# body v1\n");
    writeFileSync(join(src, "routing", "_routing.md"), "routing-rules\n");
    writeFileSync(join(src, "loadout", "types.md"), "types-doc\n");
    const code = await runLoadout(
      addOpts({
        name: "t1",
        from: "tree_src/system-prompt-v1.md",
        targets: ["claude:.claude/agents/t1.md"],
      }),
    );
    expect(code).toBe(0);
    // All four source files vendored, nesting preserved (L-516 closed).
    const v = vendorDir("t1");
    expect(existsSync(join(v, "frontmatter.claude.md"))).toBe(true);
    expect(existsSync(join(v, "system-prompt-v1.md"))).toBe(true);
    expect(existsSync(join(v, "routing", "_routing.md"))).toBe(true);
    expect(existsSync(join(v, "loadout", "types.md"))).toBe(true);
    // FR-152 α-assembly still works against the tree-vendored sources.
    expect(existsSync(join(v, "harness.claude.md"))).toBe(true);
    // Recorded origin hash is the tree hash (matches what the bash drift
    // pre-check will compute against the same dir).
    const recordedHash = readOriginsFile()["agent:t1"].hash;
    expect(recordedHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("skip-list excludes operator-author noise — MAINTAINING.md, .DS_Store, .git*, __pycache__, node_modules, *.pyc", async () => {
    const src = join(projectRoot, "noise_src");
    mkdirSync(src, { recursive: true });
    mkdirSync(join(src, "node_modules", "foo"), { recursive: true });
    mkdirSync(join(src, ".git"), { recursive: true });
    mkdirSync(join(src, "__pycache__"), { recursive: true });
    writeFileSync(
      join(src, "frontmatter.claude.md"),
      "---\nname: t2\ndescription: skip\n---\n",
    );
    writeFileSync(join(src, "system-prompt-v1.md"), "# body\n");
    writeFileSync(join(src, "MAINTAINING.md"), "internal-author-only\n");
    writeFileSync(join(src, ".DS_Store"), "macos-cruft\n");
    writeFileSync(join(src, ".gitignore"), "*.log\n");
    writeFileSync(join(src, "node_modules", "foo", "x.js"), "module\n");
    writeFileSync(join(src, ".git", "HEAD"), "ref\n");
    writeFileSync(join(src, "__pycache__", "x.pyc"), "bytecode\n");
    writeFileSync(join(src, "stale.pyc"), "bytecode-top-level\n");
    const code = await runLoadout(
      addOpts({
        name: "t2",
        from: "noise_src/system-prompt-v1.md",
        targets: ["claude:.claude/agents/t2.md"],
      }),
    );
    expect(code).toBe(0);
    const v = vendorDir("t2");
    // KEPT.
    expect(existsSync(join(v, "frontmatter.claude.md"))).toBe(true);
    expect(existsSync(join(v, "system-prompt-v1.md"))).toBe(true);
    // SKIPPED.
    expect(existsSync(join(v, "MAINTAINING.md"))).toBe(false);
    expect(existsSync(join(v, ".DS_Store"))).toBe(false);
    expect(existsSync(join(v, ".gitignore"))).toBe(false);
    expect(existsSync(join(v, ".git"))).toBe(false);
    expect(existsSync(join(v, "node_modules"))).toBe(false);
    expect(existsSync(join(v, "__pycache__"))).toBe(false);
    expect(existsSync(join(v, "stale.pyc"))).toBe(false);
  });

  it("L-515 containment: symlinks in the source are dropped from the vendored tree (not followed out)", async () => {
    const src = join(projectRoot, "esc_src");
    const outside = join(tmpRoot, "outside_secrets");
    mkdirSync(src, { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(
      join(src, "frontmatter.claude.md"),
      "---\nname: t3\ndescription: esc\n---\n",
    );
    writeFileSync(join(src, "system-prompt-v1.md"), "# body\n");
    writeFileSync(join(outside, "SECRET.md"), "should-not-leak\n");
    // Symlink inside the source that points OUTSIDE the source tree.
    symlinkSync(join(outside, "SECRET.md"), join(src, "escape.md"));
    const code = await runLoadout(
      addOpts({
        name: "t3",
        from: "esc_src/system-prompt-v1.md",
        targets: ["claude:.claude/agents/t3.md"],
      }),
    );
    expect(code).toBe(0);
    const v = vendorDir("t3");
    // Expected entries vendored.
    expect(existsSync(join(v, "frontmatter.claude.md"))).toBe(true);
    expect(existsSync(join(v, "system-prompt-v1.md"))).toBe(true);
    // The symlink and its (escaped) target MUST NOT appear in the vendored
    // tree — vendor is bytes, not refs, and symlink escapes are the L-515
    // attack surface this primitive must close.
    expect(existsSync(join(v, "escape.md"))).toBe(false);
    // The contents of the secret must not have leaked under any name.
    for (const f of readdirSync(v)) {
      const p = join(v, f);
      if (existsSync(p) && f.endsWith(".md")) {
        const text = readFileSync(p, "utf-8");
        expect(text.includes("should-not-leak")).toBe(false);
      }
    }
  });

  it("hash is deterministic + order-independent + harness.{claude,gemini}.md is excluded from basis", async () => {
    // Build a tree, hash twice through add+update — the update with no
    // mutation must report `unchanged` (proves the hash basis equals what
    // assembleClaudeHarness/assembleGeminiHarness produced; both renamed
    // harness outputs must be excluded from the
    // basis or the assembly would advance the hash).
    const src = join(projectRoot, "stable_src");
    mkdirSync(src, { recursive: true });
    writeFileSync(
      join(src, "frontmatter.claude.md"),
      "---\nname: t4\ndescription: stable\n---\n",
    );
    writeFileSync(join(src, "system-prompt-v1.md"), "# body\n");
    expect(
      await runLoadout(
        addOpts({
          name: "t4",
          from: "stable_src/system-prompt-v1.md",
          targets: ["claude:.claude/agents/t4.md"],
        }),
      ),
    ).toBe(0);
    const hashBefore = readOriginsFile()["agent:t4"].hash;
    // Re-vendor without touching the source.
    const code = await runLoadout({
      action: "update",
      name: "t4",
      overlayPath,
      originsPath,
      vendorDir,
    });
    expect(code).toBe(0);
    expect(readOriginsFile()["agent:t4"].hash).toBe(hashBefore);
    // Dropping a `.DS_Store` into the source after the first add → still
    // `unchanged` (skip-list excludes it from the basis on both sides).
    writeFileSync(join(src, ".DS_Store"), "x\n");
    const code2 = await runLoadout({
      action: "update",
      name: "t4",
      overlayPath,
      originsPath,
      vendorDir,
    });
    expect(code2).toBe(0);
    expect(readOriginsFile()["agent:t4"].hash).toBe(hashBefore);
  });

  it("update axis — content change in a nested file flips the hash → status=changed", async () => {
    const src = join(projectRoot, "mut_src");
    mkdirSync(join(src, "routing"), { recursive: true });
    writeFileSync(
      join(src, "frontmatter.claude.md"),
      "---\nname: t5\ndescription: mut\n---\n",
    );
    writeFileSync(join(src, "system-prompt-v1.md"), "# body\n");
    writeFileSync(join(src, "routing", "_routing.md"), "v1\n");
    expect(
      await runLoadout(
        addOpts({
          name: "t5",
          from: "mut_src/system-prompt-v1.md",
          targets: ["claude:.claude/agents/t5.md"],
        }),
      ),
    ).toBe(0);
    const hashBefore = readOriginsFile()["agent:t5"].hash;
    // Mutate the NESTED file.
    writeFileSync(join(src, "routing", "_routing.md"), "v2-CHANGED\n");
    expect(
      await runLoadout({
        action: "update",
        name: "t5",
        overlayPath,
        originsPath,
        vendorDir,
      }),
    ).toBe(0);
    expect(readOriginsFile()["agent:t5"].hash).not.toBe(hashBefore);
    // Re-vendored content reflects the new bytes.
    expect(
      readFileSync(join(vendorDir("t5"), "routing", "_routing.md"), "utf-8"),
    ).toBe("v2-CHANGED\n");
  });

  it("update axis — adding a sibling file flips the hash → status=changed (the L-430 walk-set axis)", async () => {
    const src = join(projectRoot, "add_src");
    mkdirSync(src, { recursive: true });
    writeFileSync(
      join(src, "frontmatter.claude.md"),
      "---\nname: t6\ndescription: add\n---\n",
    );
    writeFileSync(join(src, "system-prompt-v1.md"), "# body\n");
    expect(
      await runLoadout(
        addOpts({
          name: "t6",
          from: "add_src/system-prompt-v1.md",
          targets: ["claude:.claude/agents/t6.md"],
        }),
      ),
    ).toBe(0);
    const hashBefore = readOriginsFile()["agent:t6"].hash;
    // Drop a NEW sibling file into the source.
    writeFileSync(join(src, "new_sibling.md"), "added-content\n");
    expect(
      await runLoadout({
        action: "update",
        name: "t6",
        overlayPath,
        originsPath,
        vendorDir,
      }),
    ).toBe(0);
    expect(readOriginsFile()["agent:t6"].hash).not.toBe(hashBefore);
    expect(existsSync(join(vendorDir("t6"), "new_sibling.md"))).toBe(true);
  });

  it("update axis — removing a sibling file flips the hash → status=changed (the L-430 walk-set axis, removal)", async () => {
    const src = join(projectRoot, "rm_src");
    mkdirSync(src, { recursive: true });
    writeFileSync(
      join(src, "frontmatter.claude.md"),
      "---\nname: t7\ndescription: rm\n---\n",
    );
    writeFileSync(join(src, "system-prompt-v1.md"), "# body\n");
    writeFileSync(join(src, "extra.md"), "extra\n");
    expect(
      await runLoadout(
        addOpts({
          name: "t7",
          from: "rm_src/system-prompt-v1.md",
          targets: ["claude:.claude/agents/t7.md"],
        }),
      ),
    ).toBe(0);
    const hashBefore = readOriginsFile()["agent:t7"].hash;
    // Remove a sibling file from the source.
    rmSync(join(src, "extra.md"));
    expect(
      await runLoadout({
        action: "update",
        name: "t7",
        overlayPath,
        originsPath,
        vendorDir,
      }),
    ).toBe(0);
    expect(readOriginsFile()["agent:t7"].hash).not.toBe(hashBefore);
    // Loadout copy no longer has the removed file (re-vendor replaces the
    // whole dir atomically).
    expect(existsSync(join(vendorDir("t7"), "extra.md"))).toBe(false);
  });

  it("atomicity: empty-after-skip source throws and leaves no orphan loadout dir", async () => {
    // A source dir whose ENTIRE contents are in the skip-list — vendor must
    // throw the "no files after skip-list" error and not leave any partial
    // copy behind.
    const src = join(projectRoot, "empty_src");
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, ".DS_Store"), "cruft\n");
    writeFileSync(join(src, "MAINTAINING.md"), "author-only\n");
    const code = await runLoadout(
      addOpts({
        name: "tnone",
        from: "empty_src/MAINTAINING.md",
        targets: ["claude:.claude/agents/tnone.md"],
      }),
    );
    // Add fails (vendor error → exit 1).
    expect(code).toBe(1);
    // No orphan vendored copy.
    expect(existsSync(vendorDir("tnone"))).toBe(false);
    // No orphan .tmp-PID sibling either.
    const parentEntries = existsSync(vendorBase)
      ? readdirSync(vendorBase)
      : [];
    for (const e of parentEntries) {
      expect(e.startsWith("tnone.tmp-")).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// TD-202: in-band REGISTRY-NOTICE.md sidecar + skip-list parity + update hint
// ---------------------------------------------------------------------------

describe("loadout — TD-202 REGISTRY-NOTICE.md sidecar", () => {
  /**
   * Capture process.stdout.write so we can assert against the post-update
   * reminder. `info()` from `lib/log.ts` writes to process.stdout — no spy
   * library needed; we wrap the method on the global stream.
   */
  function captureStdout(): { lines: string[]; restore: () => void } {
    const lines: string[] = [];
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((
      chunk: string | Uint8Array,
      ...rest: unknown[]
    ): boolean => {
      const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf-8");
      lines.push(text);
      // Forward the original call so the test runner's reporter still works.
      // Cast back through the original signature.
      return (orig as (c: string | Uint8Array, ...r: unknown[]) => boolean)(
        chunk,
        ...rest,
      );
    }) as typeof process.stdout.write;
    return {
      lines,
      restore: () => {
        process.stdout.write = orig as typeof process.stdout.write;
      },
    };
  }

  it("agent add emits REGISTRY-NOTICE.md next to harness.claude.md naming the source", async () => {
    const code = await runLoadout(
      addOpts({
        name: "td202agent",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/td202agent.md"],
      }),
    );
    expect(code).toBe(0);
    const sidecar = join(vendorDir("td202agent"), "REGISTRY-NOTICE.md");
    expect(existsSync(sidecar)).toBe(true);
    const text = readFileSync(sidecar, "utf-8");
    // Sidecar names the SOURCE dir (path origin → filesystem path).
    expect(text).toContain(join(projectRoot, "canon"));
    // Sidecar names the agent so the editor can copy the update command.
    expect(text).toContain("igris loadout update td202agent");
    // Anti-edit guidance is the headline.
    expect(text).toMatch(/DO NOT edit/);
    expect(text).toMatch(/§18\.5/);
  });

  it("skill add emits REGISTRY-NOTICE.md NEXT TO SKILL.md (L-517 nested layout)", async () => {
    mkdirSync(join(projectRoot, "skills", "td202skill"), { recursive: true });
    writeFileSync(
      join(projectRoot, "skills", "td202skill", "SKILL.md"),
      "---\nname: td202skill\ndescription: d\n---\nbody\n",
    );
    const code = await runLoadout({
      action: "add-skill",
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      skillVendorDir,
      name: "td202skill",
      from: "skills/td202skill",
      targets: ["agents:symlink:.agents/skills"],
    });
    expect(code).toBe(0);
    // L-517 nested: <vendorBase>/skills/td202skill/td202skill/SKILL.md.
    const skillDir = join(vendorBase, "skills", "td202skill", "td202skill");
    expect(existsSync(join(skillDir, "SKILL.md"))).toBe(true);
    const sidecar = join(skillDir, "REGISTRY-NOTICE.md");
    expect(existsSync(sidecar)).toBe(true);
    const text = readFileSync(sidecar, "utf-8");
    expect(text).toContain(join(projectRoot, "skills", "td202skill"));
    expect(text).toContain("igris loadout update td202skill");
  });

  it("sidecar bytes are NOT in the hash basis (skip-list parity — agents)", async () => {
    // Add an agent → record hash → manually drop a second REGISTRY-NOTICE.md
    // (or mutate the existing one) → re-hash and assert no change.
    // We use the public `update` path so the hash is recomputed by the same
    // helper the production code uses.
    const seedCode = await runLoadout(
      addOpts({
        name: "td202hash",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/td202hash.md"],
      }),
    );
    expect(seedCode).toBe(0);
    const hashBefore = readOriginsFile()["agent:td202hash"].hash;
    // Hand-edit the sidecar contents (NOT the agent's bytes). If
    // REGISTRY-NOTICE.md is correctly skip-listed, `update` re-hashes the
    // tree and the hash MUST be unchanged.
    const sidecar = join(vendorDir("td202hash"), "REGISTRY-NOTICE.md");
    writeFileSync(sidecar, "garbled content — must not affect hash\n");
    const upd = await runLoadout({
      action: "update",
      name: "td202hash",
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
    });
    expect(upd).toBe(0);
    // The hash recorded post-update equals the pre-edit hash → sidecar is
    // excluded from the basis (three-site skip-list parity proved).
    expect(readOriginsFile()["agent:td202hash"].hash).toBe(hashBefore);
  });

  it("sidecar bytes are NOT in the hash basis (skip-list parity — skills)", async () => {
    mkdirSync(join(projectRoot, "skills", "td202skillhash"), { recursive: true });
    writeFileSync(
      join(projectRoot, "skills", "td202skillhash", "SKILL.md"),
      "---\nname: td202skillhash\ndescription: d\n---\nbody\n",
    );
    const seedCode = await runLoadout({
      action: "add-skill",
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      skillVendorDir,
      name: "td202skillhash",
      from: "skills/td202skillhash",
      targets: ["agents:symlink:.agents/skills"],
    });
    expect(seedCode).toBe(0);
    const hashBefore = readOriginsFile()["skill:td202skillhash"].hash;
    const skillDir = join(
      vendorBase,
      "skills",
      "td202skillhash",
      "td202skillhash",
    );
    const sidecar = join(skillDir, "REGISTRY-NOTICE.md");
    writeFileSync(sidecar, "tampered sidecar — must not affect hash\n");
    const upd = await runLoadout({
      action: "update",
      name: "td202skillhash",
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      skillVendorDir,
    });
    expect(upd).toBe(0);
    expect(readOriginsFile()["skill:td202skillhash"].hash).toBe(hashBefore);
  });

  it("update re-emits REGISTRY-NOTICE.md (sidecar restored after deletion)", async () => {
    await runLoadout(
      addOpts({
        name: "td202update",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/td202update.md"],
      }),
    );
    const sidecar = join(vendorDir("td202update"), "REGISTRY-NOTICE.md");
    expect(existsSync(sidecar)).toBe(true);
    // Operator manually deletes the sidecar — update must put it back.
    rmSync(sidecar);
    expect(existsSync(sidecar)).toBe(false);
    const upd = await runLoadout({
      action: "update",
      name: "td202update",
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
    });
    expect(upd).toBe(0);
    expect(existsSync(sidecar)).toBe(true);
  });

  it("post-update reminder line names TD-202 + §18.5", async () => {
    await runLoadout(
      addOpts({
        name: "td202hint",
        from: "canon/x.md",
        targets: ["claude:.claude/agents/td202hint.md"],
      }),
    );
    const cap = captureStdout();
    try {
      const upd = await runLoadout({
        action: "update",
        name: "td202hint",
        projectRoot,
        overlayPath,
        originsPath,
        vendorDir,
      });
      expect(upd).toBe(0);
    } finally {
      cap.restore();
    }
    const out = cap.lines.join("");
    expect(out).toMatch(/Reminder: edits to vendored surfaces/);
    expect(out).toMatch(/TD-202/);
    expect(out).toMatch(/§18\.5/);
  });

  it("github-origin sidecar shows `github:owner/repo@ref` URI, not the temp dir", async () => {
    // Stage a minimal repo manifest + canonical body in a temp dir; stub
    // fetchRepo to point at it and listReleases to return no newer tags.
    // Manifest filename is `igris.json` (per readRepoManifest's lookup order).
    const fakeRepoDir = mkdtempSync(join(tmpdir(), "td202-gh-"));
    mkdirSync(join(fakeRepoDir, "agents"), { recursive: true });
    writeFileSync(join(fakeRepoDir, "agents", "td202gh.md"), "# td202gh\nbody\n");
    writeFileSync(
      join(fakeRepoDir, "igris.json"),
      JSON.stringify({
        version: 1,
        agents: [
          {
            name: "td202gh",
            canonical: {
              dir: "agents",
              versioned: false,
              file: "td202gh.md",
            },
            targets: [{ type: "claude", path: ".claude/agents/td202gh.md" }],
          },
        ],
      }),
    );
    const fetchRepo: FetchRepoFn = async (_spec: GithubSpec): Promise<FetchedRepo> => {
      return {
        dir: fakeRepoDir,
        sha: "0123456789abcdef0123456789abcdef01234567",
        cleanup: () => {
          /* test owns the dir */
        },
      };
    };
    const listReleases: ListReleasesFn = async () => [];
    const code = await runLoadout({
      action: "add",
      projectRoot,
      overlayPath,
      originsPath,
      vendorDir,
      name: "td202gh",
      from: "github:acme/sample@v1.0.0",
      targets: ["claude:.claude/agents/td202gh.md"],
      fetchRepo,
      listReleases,
    });
    expect(code).toBe(0);
    const sidecar = join(vendorDir("td202gh"), "REGISTRY-NOTICE.md");
    expect(existsSync(sidecar)).toBe(true);
    const text = readFileSync(sidecar, "utf-8");
    // The sidecar's Source: line must be the github URI, NOT the temp dir.
    expect(text).toContain("github:acme/sample@v1.0.0");
    expect(text).not.toContain(fakeRepoDir);
    // Cleanup the fake repo dir we held alive.
    rmSync(fakeRepoDir, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// FR-162 (FR-160 epic): add-mcp verb.
//
// Unit tests use the explicit overlayPath / originsPath / projectRoot seams
// against tmp files (no harness launch, no live config touched — projection
// is FR-164). Each REJECT asserts the overlay file is UNCHANGED.
// ---------------------------------------------------------------------------

/** A complete add-mcp run with the common test seams wired. */
function addMcpOpts(
  extra: Record<string, unknown>,
): Parameters<typeof runLoadout>[0] {
  return {
    action: "add-mcp",
    projectRoot,
    overlayPath,
    originsPath,
    ...extra,
  } as Parameters<typeof runLoadout>[0];
}

describe("loadout add-mcp — guard-chain rejects (overlay unchanged)", () => {
  it("rejects a bad name (exit 2); overlay absent stays absent", async () => {
    const code = await runLoadout(
      addMcpOpts({
        name: "Bad Name",
        command: "node",
        targets: ["claude:merge"],
      }),
    );
    expect(code).toBe(2);
    expect(existsSync(overlayPath)).toBe(false);
  });

  it("rejects a missing name (exit 2)", async () => {
    const code = await runLoadout(
      addMcpOpts({ command: "node", targets: ["claude:merge"] }),
    );
    expect(code).toBe(2);
    expect(existsSync(overlayPath)).toBe(false);
  });

  it("rejects when no --target is given (exit 2)", async () => {
    const code = await runLoadout(
      addMcpOpts({ name: "brain-x", command: "node" }),
    );
    expect(code).toBe(2);
    expect(existsSync(overlayPath)).toBe(false);
  });

  it("rejects a new block with no --command (exit 2)", async () => {
    const code = await runLoadout(
      addMcpOpts({ name: "brain-x", targets: ["claude:merge"] }),
    );
    expect(code).toBe(2);
    expect(existsSync(overlayPath)).toBe(false);
  });

  it("rejects --scope project (exit 2, 'global-only in v1')", async () => {
    const spy = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const code = await runLoadout(
      addMcpOpts({
        name: "brain-x",
        command: "node",
        targets: ["claude:merge"],
        scope: "project",
      }),
    );
    expect(code).toBe(2);
    expect(existsSync(overlayPath)).toBe(false);
    const out = spy.mock.calls.map((c) => String(c[0])).join("");
    expect(out).toContain("global-only in v1");
    spy.mockRestore();
  });

  it("rejects --project (exit 2, 'global-only in v1')", async () => {
    const spy = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const code = await runLoadout(
      addMcpOpts({
        name: "brain-x",
        command: "node",
        targets: ["claude:merge"],
        project: "/some/proj",
      }),
    );
    expect(code).toBe(2);
    expect(existsSync(overlayPath)).toBe(false);
    const out = spy.mock.calls.map((c) => String(c[0])).join("");
    expect(out).toContain("global-only in v1");
    spy.mockRestore();
  });

  it("rejects an inline-secret --env (exit 2, must be a ${VAR} ref)", async () => {
    const spy = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const code = await runLoadout(
      addMcpOpts({
        name: "brain-x",
        command: "node",
        targets: ["claude:merge"],
        env: ["TOKEN=sk-realsecret123"],
      }),
    );
    expect(code).toBe(2);
    expect(existsSync(overlayPath)).toBe(false);
    const out = spy.mock.calls.map((c) => String(c[0])).join("");
    expect(out).toContain("must be a single ${VAR} reference");
    spy.mockRestore();
  });

  it("rejects a malformed --env (no '=') (exit 2)", async () => {
    const code = await runLoadout(
      addMcpOpts({
        name: "brain-x",
        command: "node",
        targets: ["claude:merge"],
        env: ["NOEQUALS"],
      }),
    );
    expect(code).toBe(2);
    expect(existsSync(overlayPath)).toBe(false);
  });

  it("rejects target grammar errors (exit 2)", async () => {
    // Too few parts.
    expect(
      await runLoadout(
        addMcpOpts({ name: "brain-x", command: "node", targets: ["claude"] }),
      ),
    ).toBe(2);
    // Bad method.
    expect(
      await runLoadout(
        addMcpOpts({
          name: "brain-x",
          command: "node",
          targets: ["claude:symlink"],
        }),
      ),
    ).toBe(2);
    // Bad type.
    expect(
      await runLoadout(
        addMcpOpts({
          name: "brain-x",
          command: "node",
          targets: ["foo:merge"],
        }),
      ),
    ).toBe(2);
    // Bad enabled flag.
    expect(
      await runLoadout(
        addMcpOpts({
          name: "brain-x",
          command: "node",
          targets: ["claude:merge:maybe"],
        }),
      ),
    ).toBe(2);
    expect(existsSync(overlayPath)).toBe(false);
  });

  it("rejects a core-name collision (exit 1, 'collides with a base')", async () => {
    writeFileSync(
      join(projectRoot, "harness-manifest.json"),
      JSON.stringify({
        version: 1,
        agents: [],
        surfaces: {
          mcp_servers: [
            {
              name: "igris-brain",
              canonical: { command: "node" },
              targets: [{ type: "claude", method: "merge" }],
            },
          ],
        },
      }),
    );
    const spy = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const code = await runLoadout(
      addMcpOpts({
        name: "igris-brain",
        command: "node",
        targets: ["claude:merge"],
      }),
    );
    expect(code).toBe(1);
    expect(existsSync(overlayPath)).toBe(false);
    const out = spy.mock.calls.map((c) => String(c[0])).join("");
    expect(out).toContain("collides with a base");
    spy.mockRestore();
  });
});

describe("loadout add-mcp — happy path + origin record", () => {
  it("writes a well-formed block + an inline origin (exit 0)", async () => {
    const code = await runLoadout(
      addMcpOpts({
        name: "brain-test",
        command: "node",
        args: ["/x/index.js"],
        targets: ["claude:merge", "gemini:merge"],
      }),
    );
    expect(code).toBe(0);

    const overlay = readOverlayFile();
    const surfaces = overlay.surfaces as Record<string, unknown>;
    const blocks = surfaces.mcp_servers as Record<string, unknown>[];
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toEqual({
      name: "brain-test",
      layer: "personal",
      canonical: { command: "node", args: ["/x/index.js"] },
      targets: [
        { type: "claude", method: "merge" },
        { type: "gemini", method: "merge" },
      ],
    });

    const origins = JSON.parse(readFileSync(originsPath, "utf-8")) as Record<
      string,
      { type: string; command: string; args: string[]; hash: string }
    >;
    const origin = origins["mcp:brain-test"];
    expect(origin.type).toBe("inline");
    expect(origin.command).toBe("node");
    expect(origin.args).toEqual(["/x/index.js"]);
    expect(origin.hash).toMatch(/^[0-9a-f]{64}$/);
    // No `scope` field on the on-disk block (v1 global-only).
    expect("scope" in blocks[0]).toBe(false);
  });

  it("accepts a valid ${VAR} env ref (regression guard against false-reject)", async () => {
    const code = await runLoadout(
      addMcpOpts({
        name: "brain-env",
        command: "node",
        args: ["/x/index.js"],
        targets: ["claude:merge"],
        env: ["TOKEN=${MY_TOKEN}"],
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile();
    const surfaces = overlay.surfaces as Record<string, unknown>;
    const blocks = surfaces.mcp_servers as Record<string, unknown>[];
    const canonical = blocks[0].canonical as Record<string, unknown>;
    expect(canonical.env).toEqual({ TOKEN: "${MY_TOKEN}" });
  });

  it("parses an enabled target flag (opencode:merge:true)", async () => {
    const code = await runLoadout(
      addMcpOpts({
        name: "brain-en",
        command: "node",
        targets: ["opencode:merge:true"],
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile();
    const surfaces = overlay.surfaces as Record<string, unknown>;
    const blocks = surfaces.mcp_servers as Record<string, unknown>[];
    const targets = blocks[0].targets as Record<string, unknown>[];
    expect(targets[0]).toEqual({
      type: "opencode",
      method: "merge",
      enabled: true,
    });
  });

  it("threads a startup-timeout-sec into canonical", async () => {
    const code = await runLoadout(
      addMcpOpts({
        name: "brain-to",
        command: "node",
        targets: ["codex:merge"],
        startupTimeoutSec: 30,
      }),
    );
    expect(code).toBe(0);
    const overlay = readOverlayFile();
    const surfaces = overlay.surfaces as Record<string, unknown>;
    const blocks = surfaces.mcp_servers as Record<string, unknown>[];
    const canonical = blocks[0].canonical as Record<string, unknown>;
    expect(canonical.startup_timeout_sec).toBe(30);
  });
});

describe("loadout add-mcp — same-name re-add union", () => {
  it("unions a new target type + inherits command/args (in-place, exit 0)", async () => {
    // First registration: claude + gemini.
    expect(
      await runLoadout(
        addMcpOpts({
          name: "brain-test",
          command: "node",
          args: ["/x/index.js"],
          targets: ["claude:merge", "gemini:merge"],
        }),
      ),
    ).toBe(0);

    // Re-add with a NEW codex target + enabled:false, NO --command (inherited).
    const code = await runLoadout(
      addMcpOpts({
        name: "brain-test",
        targets: ["codex:merge:false"],
      }),
    );
    expect(code).toBe(0);

    const overlay = readOverlayFile();
    const surfaces = overlay.surfaces as Record<string, unknown>;
    const blocks = surfaces.mcp_servers as Record<string, unknown>[];
    // Still a SINGLE block (in-place update, not duplicated).
    expect(blocks).toHaveLength(1);
    const canonical = blocks[0].canonical as Record<string, unknown>;
    // command/args inherited.
    expect(canonical.command).toBe("node");
    expect(canonical.args).toEqual(["/x/index.js"]);
    // 3 targets now (claude + gemini + codex).
    const targets = blocks[0].targets as Record<string, unknown>[];
    expect(targets).toHaveLength(3);
    expect(targets[2]).toEqual({
      type: "codex",
      method: "merge",
      enabled: false,
    });
  });

  it("overwrites an existing target's enabled flag on re-add (same type)", async () => {
    expect(
      await runLoadout(
        addMcpOpts({
          name: "brain-test",
          command: "node",
          targets: ["claude:merge:true"],
        }),
      ),
    ).toBe(0);
    // Re-add the SAME type with enabled:false → overwrite in place.
    expect(
      await runLoadout(
        addMcpOpts({ name: "brain-test", targets: ["claude:merge:false"] }),
      ),
    ).toBe(0);

    const overlay = readOverlayFile();
    const surfaces = overlay.surfaces as Record<string, unknown>;
    const blocks = surfaces.mcp_servers as Record<string, unknown>[];
    const targets = blocks[0].targets as Record<string, unknown>[];
    expect(targets).toHaveLength(1);
    expect(targets[0]).toEqual({
      type: "claude",
      method: "merge",
      enabled: false,
    });
  });
});

// ---------------------------------------------------------------------------
// FR-277: model tiers. The TS translators drop `effort` with `model` (Gemini,
// OpenCode) in lockstep with compile_harnesses.sh (TD1, TD2 + its mutation);
// no TS path reads `model_tiers`, so a map change moves no TS-produced target
// (TD4, a pin), and the TS descriptor reader ignores the new top-level key
// (TD5, a pin). The tier emitter itself is bash-only (D7).
// ---------------------------------------------------------------------------

describe("FR-277 — model tiers on the TS side", () => {
  const TIERED_FM =
    "---\nname: tiered\ndescription: tier input\ntools: Read, Grep\nmodel: sonnet\neffort: high\n---\n";
  const TIERED_BODY = "# tiered\n\ntier body line\n";

  function stageSource(dir: string): void {
    mkdirSync(join(projectRoot, dir), { recursive: true });
    writeFileSync(join(projectRoot, dir, "frontmatter.claude.md"), TIERED_FM);
    writeFileSync(join(projectRoot, dir, "system-prompt-v1.md"), TIERED_BODY);
  }

  function fullMap(seed: string): Record<string, unknown> {
    const col = (provider: string, model: string, effort: string) => ({ provider, model, effort });
    return {
      tiers: {
        deep: { claude: col("anthropic", `${seed}-d`, "high"), codex: col("openai", `gpt-${seed}-d`, "high") },
        strong: { claude: col("anthropic", `${seed}-s`, "medium"), codex: col("openai", `gpt-${seed}-s`, "medium") },
        fast: { claude: col("anthropic", `${seed}-f`, "medium"), codex: col("openai", `gpt-${seed}-f`, "low") },
        light: { claude: col("anthropic", `${seed}-l`, "low"), codex: col("openai", `gpt-${seed}-l`, "low") },
      },
      roles: { tiered: { tier: "fast" } },
    };
  }

  it("TD1: the TS Gemini and OpenCode translators drop effort (and model)", async () => {
    stageSource("tcanon");
    const code = await runLoadout(
      addOpts({
        name: "tiered",
        from: "tcanon",
        versioned: true,
        glob: "system-prompt-v*.md",
        targets: ["gemini:.gemini/agents/tiered.md", "opencode:~/.config/opencode/agent/tiered.md"],
      }),
    );
    expect(code).toBe(0);
    for (const f of ["harness.gemini.md", "harness.opencode.md"]) {
      const text = readFileSync(join(vendorDir("tiered"), f), "utf-8");
      expect(text).not.toMatch(/^effort\s*:/m);
      expect(text).not.toMatch(/^model\s*:/m);
      expect(text).toContain("name: tiered");
    }
  });

  /** Run the bash compiler (optionally a mutated copy) over the same source. */
  function bashHarnesses(compileSh: string, brainDir: string): Record<string, string> {
    const agentDir = join(brainDir, "loadout", "agents", "tiered");
    mkdirSync(agentDir, { recursive: true });
    writeFileSync(join(agentDir, "frontmatter.claude.md"), TIERED_FM);
    writeFileSync(join(agentDir, "system-prompt-v1.md"), TIERED_BODY);
    const proj = join(tmpRoot, `proj-${brainDir.split("/").pop()}`);
    mkdirSync(proj, { recursive: true });
    writeFileSync(
      join(proj, "harness-manifest.json"),
      JSON.stringify({
        version: 1,
        agents: [
          {
            name: "tiered",
            layer: "personal",
            canonical: { dir: agentDir, versioned: true, glob: "system-prompt-v*.md" },
            targets: [
              { type: "gemini", path: join(proj, ".gemini/agents/tiered.md") },
              { type: "opencode", path: join(proj, ".opencode/agent/tiered.md") },
            ],
          },
        ],
      }),
    );
    execFileSync(
      "bash",
      [compileSh, "--project-root", proj, "--manifest", join(proj, "harness-manifest.json"), "--surface", "agents"],
      { timeout: HR_SPAWN_TIMEOUT_MS, encoding: "utf-8", env: { ...process.env, IGRIS_BRAIN_DIR: brainDir, HOME: join(tmpRoot, "home") } },
    );
    return {
      gemini: readFileSync(join(agentDir, "harness.gemini.md"), "utf-8"),
      opencode: readFileSync(join(agentDir, "harness.opencode.md"), "utf-8"),
    };
  }

  async function tsHarnesses(): Promise<Record<string, string>> {
    stageSource("pcanon");
    const savedBrain = process.env.IGRIS_BRAIN_DIR;
    delete process.env.IGRIS_BRAIN_DIR;
    try {
      const code = await runLoadout(
        addOpts({
          name: "tiered",
          from: "pcanon",
          versioned: true,
          glob: "system-prompt-v*.md",
          targets: ["gemini:.gemini/agents/tiered.md", "opencode:~/.config/opencode/agent/tiered.md"],
        }),
      );
      expect(code).toBe(0);
    } finally {
      if (savedBrain !== undefined) process.env.IGRIS_BRAIN_DIR = savedBrain;
    }
    return {
      gemini: readFileSync(join(vendorDir("tiered"), "harness.gemini.md"), "utf-8"),
      opencode: readFileSync(join(vendorDir("tiered"), "harness.opencode.md"), "utf-8"),
    };
  }

  it("TD2 (§18.1 / L-554): a real bash compile of a frontmatter carrying effort byte-equals the TS output", async () => {
    if (!toolingAvailable()) return;
    const bash = bashHarnesses(COMPILE_SH, join(tmpRoot, "brain-bash"));
    const ts = await tsHarnesses();
    expect(ts.gemini).toBe(bash.gemini);
    expect(ts.opencode).toBe(bash.opencode);
  });

  it("TD2 mutation: a bash compiler that stops dropping effort breaks the parity", async () => {
    if (!toolingAvailable()) return;
    // A copy of the adapter dir (repo layout, so the descriptor resolves) whose
    // Gemini and OpenCode DROPS no longer name `effort`.
    const mutRoot = join(tmpRoot, "mut");
    const mutAdapters = join(mutRoot, "core", "scripts", "cli-adapters");
    mkdirSync(mutAdapters, { recursive: true });
    execFileSync("cp", ["-R", `${ADAPTER_DIR}/.`, mutAdapters], { timeout: HR_SPAWN_TIMEOUT_MS });
    execFileSync("cp", [join(REPO_ROOT, "harness-manifest.json"), join(mutRoot, "harness-manifest.json")], {
      timeout: HR_SPAWN_TIMEOUT_MS,
    });
    const mutSh = join(mutAdapters, "compile_harnesses.sh");
    const before = readFileSync(mutSh, "utf-8");
    const after = before.replace(/DROPS = \{([^}]*), "effort"\}/g, "DROPS = {$1}");
    expect(after).not.toBe(before);
    expect(after).not.toMatch(/DROPS = \{[^}]*"effort"\}/);
    writeFileSync(mutSh, after);
    const bash = bashHarnesses(mutSh, join(tmpRoot, "brain-mut"));
    const ts = await tsHarnesses();
    expect(bash.gemini).toMatch(/^effort: high$/m);
    expect(ts.gemini).not.toBe(bash.gemini);
    expect(ts.opencode).not.toBe(bash.opencode);
  });

  it("TD4 (AC4, TS leg — pin): changing every tier in the base map moves none of the 4 TS-assembled files", async () => {
    stageSource("vcanon");
    const manifestPath = join(projectRoot, "harness-manifest.json");
    const targets = [
      "claude:.claude/agents/tiered.md",
      "codex:.codex/agents/tiered.toml",
      "gemini:.gemini/agents/tiered.md",
      "opencode:~/.config/opencode/agent/tiered.md",
    ];
    const files = ["harness.claude.md", "harness.codex.toml", "harness.gemini.md", "harness.opencode.md"];
    const vendor = async (seed: string): Promise<string[]> => {
      writeFileSync(manifestPath, JSON.stringify({ version: 1, model_tiers: fullMap(seed), agents: [] }));
      const code = await runLoadout(
        addOpts({ name: "tiered", from: "vcanon", versioned: true, glob: "system-prompt-v*.md", targets }),
      );
      expect(code).toBe(0);
      return files.map((f) => readFileSync(join(vendorDir("tiered"), f), "utf-8"));
    };
    const first = await vendor("one");
    expect(
      await runLoadout({ action: "remove", name: "tiered", overlayPath, originsPath, vendorDir }),
    ).toBe(0);
    expect(existsSync(vendorDir("tiered"))).toBe(false);
    const second = await vendor("two");
    expect(second).toEqual(first);
  });

  it("TD5 (pin): loadHarnessDescriptor reads the same harness ids with and without model_tiers", () => {
    __resetHarnessDescriptorCacheForTests();
    const real = join(REPO_ROOT, "harness-manifest.json");
    const ids = [...loadHarnessDescriptor({ manifestPath: real }).order];
    expect(ids).toEqual(["claude", "codex", "gemini", "opencode", "antigravity", "cursor"]);
    const raw = JSON.parse(readFileSync(real, "utf-8")) as Record<string, unknown>;
    const withMap = join(tmpRoot, "with-map.json");
    const withoutMap = join(tmpRoot, "without-map.json");
    writeFileSync(withMap, JSON.stringify({ ...raw, model_tiers: fullMap("x") }));
    const { model_tiers: _drop, ...rest } = raw;
    void _drop;
    writeFileSync(withoutMap, JSON.stringify(rest));
    expect([...loadHarnessDescriptor({ manifestPath: withMap }).order]).toEqual(ids);
    expect([...loadHarnessDescriptor({ manifestPath: withoutMap }).order]).toEqual(ids);
    __resetHarnessDescriptorCacheForTests();
  });
});
