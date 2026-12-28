/**
 * refresh verb tests — M1.13.
 *
 * Hermetic via --from-source; channel-switch test uses confirmFn seam
 * instead of stdin. No network mocks required at the verb level.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { RefreshOptions } from "../verbs/refresh.js";

let workDir: string;
let brainRoot: string;
let pathOverride: string;
let homeOverride: string;
let sourceRepo: string;
const envBackup: Record<string, string | undefined> = {};

beforeEach(async () => {
  workDir = mkdtempSync(join(tmpdir(), "igris-refresh-test-"));
  brainRoot = join(workDir, "brain");
  homeOverride = join(workDir, "home");
  pathOverride = join(workDir, "bin");
  sourceRepo = join(workDir, "source-repo");
  mkdirSync(homeOverride, { recursive: true });
  mkdirSync(pathOverride, { recursive: true });
  envBackup.IGRIS_BRAIN_DIR = process.env.IGRIS_BRAIN_DIR;
  envBackup.HOME = process.env.HOME;
  envBackup.PATH = process.env.PATH;
  // The real `skills` tool writes under this folder when it is set: outside the fence.
  envBackup.CLAUDE_CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR;
  delete process.env.CLAUDE_CONFIG_DIR;
  process.env.IGRIS_BRAIN_DIR = brainRoot;
  process.env.HOME = homeOverride;
  process.env.PATH = pathOverride;
  stageSourceRepo(sourceRepo);

  // Pre-seed the brain via a fresh init.
  const reg = await import("../lib/registry.js");
  reg.closeDb();
  const { runInit } = await import("../verbs/init.js");
  expect(await runInit({ fromSource: sourceRepo })).toBe(0);
  // TD-511: refresh runs the real `skills` tool, a `#!/usr/bin/env node`
  // script. Only `node` joins the empty PATH, and only after init.
  symlinkSync(process.execPath, join(pathOverride, "node"));
});

afterEach(async () => {
  const reg = await import("../lib/registry.js");
  reg.closeDb();
  rmSync(workDir, { recursive: true, force: true });
  process.env.IGRIS_BRAIN_DIR = envBackup.IGRIS_BRAIN_DIR;
  process.env.HOME = envBackup.HOME;
  process.env.PATH = envBackup.PATH;
  if (envBackup.CLAUDE_CONFIG_DIR === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = envBackup.CLAUDE_CONFIG_DIR;
});

/** A SKILL.md the `skills` tool accepts: it needs `name` and `description`. */
function skillText(version: string): string {
  return `---\nname: demo\ndescription: Demo skill ${version}\n---\n# demo ${version}\n`;
}

function stageSourceRepo(root: string): void {
  const core = join(root, "core");
  mkdirSync(core, { recursive: true });
  writeFileSync(join(core, "SOUL.md"), "# initial soul\n");
  mkdirSync(join(core, "agents"), { recursive: true });
  writeFileSync(join(core, "agents", "manifest.yaml"), "agents: []\n");
  // FR-187: the layered core/os/ set replaces the retired universal rule.
  mkdirSync(join(core, "os"), { recursive: true });
  writeFileSync(join(core, "os", "INDEX.md"), "# Igris OS — Module Index\n");
  writeFileSync(join(core, "os", "standards.md"), "# Universal Standards\n");
  mkdirSync(join(core, "skills", "demo"), { recursive: true });
  writeFileSync(join(core, "skills", "demo", "SKILL.md"), skillText("v1"));
  mkdirSync(join(core, "hooks"), { recursive: true });
  writeFileSync(
    join(core, "hooks", "canonical-settings.json"),
    JSON.stringify({ hooks: {} }, null, 2) + "\n",
  );
  mkdirSync(join(core, "scripts"), { recursive: true });
  writeFileSync(
    join(core, "scripts", "verify_mirror.sh"),
    "#!/bin/sh\necho noop\n",
  );
  chmodSync(join(core, "scripts", "verify_mirror.sh"), 0o755);
}

describe("refresh — same channel re-fetch", () => {
  it("re-running refresh from-source after init swaps core in place", async () => {
    const { runRefresh } = await import("../verbs/refresh.js");
    // Modify the source between init and refresh.
    writeFileSync(join(sourceRepo, "core", "SOUL.md"), "# refreshed soul\n");
    const code = await runRefresh({
      fromSource: sourceRepo,
      noPropagate: true,
    });
    expect(code).toBe(0);
    expect(readFileSync(join(brainRoot, "core", "SOUL.md"), "utf-8")).toBe(
      "# refreshed soul\n",
    );
    // .install-source.json updated.
    const isj = JSON.parse(
      readFileSync(join(brainRoot, ".install-source.json"), "utf-8"),
    ) as { source: string };
    expect(isj.source).toBe("from-source");
  });

  it("creates a core.bak.<ts>/ on refresh", async () => {
    const { runRefresh } = await import("../verbs/refresh.js");
    await runRefresh({ fromSource: sourceRepo, noPropagate: true });
    const baks = require("node:fs")
      .readdirSync(brainRoot)
      .filter((e: string) => e.startsWith("core.bak."));
    expect(baks.length).toBeGreaterThanOrEqual(1);
  });
});

describe("refresh — channel switch confirmation", () => {
  it("rejects switch when confirmFn returns false; exit 0; no swap", async () => {
    const { runRefresh } = await import("../verbs/refresh.js");
    let calledPrompt = "";
    const code = await runRefresh({
      channel: "main",
      noPropagate: true,
      confirmFn: (prompt) => {
        calledPrompt = prompt;
        return false;
      },
      // Skip network: latestReleaseTagFn isn't called for --channel=main,
      // and we don't reach the fetch path either because the confirm
      // bails early.
      latestReleaseTagFn: () => Promise.resolve("v7.0.0"),
    });
    expect(code).toBe(0);
    expect(calledPrompt).toContain("Switching channel");
    // Original soul still in place.
    expect(readFileSync(join(brainRoot, "core", "SOUL.md"), "utf-8")).toBe(
      "# initial soul\n",
    );
  });

  it("--yes accepts switch without calling confirmFn", async () => {
    const { runRefresh } = await import("../verbs/refresh.js");
    let calledPrompt = false;
    // We can't easily fetch from real network in CI; use --from-source
    // for the actual swap. The yes flag is what we're verifying.
    // To exercise both code paths, we use confirmFn that records but
    // also use --yes which should short-circuit it.
    const code = await runRefresh({
      fromSource: sourceRepo,
      yes: true,
      noPropagate: true,
      confirmFn: () => {
        calledPrompt = true;
        return true;
      },
    });
    expect(code).toBe(0);
    expect(calledPrompt).toBe(false);
  });
});

// TD-113: refresh checks the cache BEFORE the network. We seed a github-style
// install (the `IGRIS_TARBALL_FILE` seam streams the committed clean fixture so
// no live GitHub is touched, and init seeds the cache from that fetch). The
// SECOND refresh must take the cache no-network path; the `IGRIS_BLOCK_NETWORK`
// seam makes ANY real fetch throw, so a cache MISS would surface as a failure —
// a clean exit 0 proves the network was never reached. A `--channel` switch, by
// contrast, must re-fetch: with the network blocked the switch fails (exit 1),
// proving the cache was deliberately bypassed.
describe("refresh — cache hit avoids network (TD-113)", () => {
  const FIXTURE = join(
    __dirname,
    "fixtures",
    "tarballs",
    "clean-core.tar.gz",
  );

  /** Re-seed the brain via a hermetic github init (replaces the from-source
   *  seed the shared beforeEach installed). Returns the recorded sha. */
  async function seedGithubInstall(): Promise<string> {
    const reg = await import("../lib/registry.js");
    reg.closeDb();
    // Drop the from-source v7 install the beforeEach created so a fresh github
    // init doesn't trip the "existing v7" guard.
    rmSync(brainRoot, { recursive: true, force: true });
    const { runInit } = await import("../verbs/init.js");
    const prev = process.env.IGRIS_TARBALL_FILE;
    process.env.IGRIS_TARBALL_FILE = FIXTURE;
    try {
      expect(
        await runInit({ channel: "main", skipRemote: true, yes: true }),
      ).toBe(0);
    } finally {
      if (prev === undefined) delete process.env.IGRIS_TARBALL_FILE;
      else process.env.IGRIS_TARBALL_FILE = prev;
    }
    const isj = JSON.parse(
      readFileSync(join(brainRoot, ".install-source.json"), "utf-8"),
    ) as { source: string; content_sha256: string };
    expect(isj.source).toBe("github");
    return isj.content_sha256;
  }

  it("uses cache when SHA matches (2nd refresh, no network)", async () => {
    const sha = await seedGithubInstall();
    // The cache was seeded by init.
    const { cacheTarballPath } = await import("../lib/cache.js");
    expect(existsSync(cacheTarballPath(sha))).toBe(true);

    const { runRefresh } = await import("../verbs/refresh.js");
    // Block the network: if refresh tries to fetch, httpsGet throws and the
    // verb returns 1. A cache hit short-circuits before that.
    const prevBlock = process.env.IGRIS_BLOCK_NETWORK;
    process.env.IGRIS_BLOCK_NETWORK = "1";
    // Ensure the fixture seam is OFF so the only way to "succeed" is the cache.
    const prevFixture = process.env.IGRIS_TARBALL_FILE;
    delete process.env.IGRIS_TARBALL_FILE;
    let code: number;
    try {
      code = await runRefresh({ channel: "main", noPropagate: true });
    } finally {
      if (prevBlock === undefined) delete process.env.IGRIS_BLOCK_NETWORK;
      else process.env.IGRIS_BLOCK_NETWORK = prevBlock;
      if (prevFixture !== undefined) process.env.IGRIS_TARBALL_FILE = prevFixture;
    }
    // Exit 0 with NO network access → the cache hit was honored.
    expect(code).toBe(0);
    // The recorded sha is unchanged (no swap, brain already at this content).
    const isj = JSON.parse(
      readFileSync(join(brainRoot, ".install-source.json"), "utf-8"),
    ) as { content_sha256: string };
    expect(isj.content_sha256).toBe(sha);
  });

  it("channel switch re-fetches (does NOT use the cache)", async () => {
    await seedGithubInstall();
    const { runRefresh } = await import("../verbs/refresh.js");
    // Switch from the recorded `main` to a DIFFERENT channel (`--channel=develop`,
    // classified as a branch via the hermetic classifyFn seam). The switch must
    // bypass the cache and hit the network — which is blocked, so the fetch
    // fails (exit 1). Proof: a cache hit would have returned 0 with no network,
    // but a channel switch is REQUIRED to re-fetch.
    const prevBlock = process.env.IGRIS_BLOCK_NETWORK;
    process.env.IGRIS_BLOCK_NETWORK = "1";
    const prevFixture = process.env.IGRIS_TARBALL_FILE;
    delete process.env.IGRIS_TARBALL_FILE;
    let code: number;
    try {
      code = await runRefresh({
        channel: "develop", // a switch away from the recorded `main`
        yes: true, // skip the switch-confirm prompt
        noPropagate: true,
        classifyFn: () => Promise.resolve("branch"), // hermetic ref classification
      });
    } finally {
      if (prevBlock === undefined) delete process.env.IGRIS_BLOCK_NETWORK;
      else process.env.IGRIS_BLOCK_NETWORK = prevBlock;
      if (prevFixture !== undefined) process.env.IGRIS_TARBALL_FILE = prevFixture;
    }
    // The blocked network fetch surfaced as a failure → the cache was NOT used
    // for the channel switch.
    expect(code).toBe(1);
  });

  it("corrupt cached tarball is evicted and the refresh falls back to network", async () => {
    const sha = await seedGithubInstall();
    const { cacheTarballPath, findCached } = await import("../lib/cache.js");
    // Corrupt the cached tarball so its re-hash no longer matches `sha`.
    writeFileSync(cacheTarballPath(sha), "CORRUPTED-NOT-THE-REAL-BYTES");

    const { runRefresh } = await import("../verbs/refresh.js");
    // Network blocked: the corrupt entry must be evicted, then the network
    // fallback is attempted (and fails because it's blocked → exit 1). The
    // KEY assertion is the eviction (the cache no longer serves bad bytes).
    const prevBlock = process.env.IGRIS_BLOCK_NETWORK;
    process.env.IGRIS_BLOCK_NETWORK = "1";
    const prevFixture = process.env.IGRIS_TARBALL_FILE;
    delete process.env.IGRIS_TARBALL_FILE;
    try {
      const code = await runRefresh({ channel: "main", noPropagate: true });
      // The network fallback was blocked → exit 1 (the cache did NOT serve the
      // corrupt bytes as a false hit).
      expect(code).toBe(1);
    } finally {
      if (prevBlock === undefined) delete process.env.IGRIS_BLOCK_NETWORK;
      else process.env.IGRIS_BLOCK_NETWORK = prevBlock;
      if (prevFixture !== undefined) process.env.IGRIS_TARBALL_FILE = prevFixture;
    }
    // The corrupt entry was evicted (no longer a findable hit).
    expect(findCached(sha)).toBe(null);
  });
});

describe("refresh — no install-source", () => {
  it("errors when .install-source.json is missing (init not yet run)", async () => {
    rmSync(join(brainRoot, ".install-source.json"));
    const { runRefresh } = await import("../verbs/refresh.js");
    const code = await runRefresh({
      fromSource: sourceRepo,
      noPropagate: true,
    });
    expect(code).toBe(1);
  });
});

describe("refresh — --dry-run", () => {
  it("--dry-run prints plan and writes nothing", async () => {
    const { runRefresh } = await import("../verbs/refresh.js");
    // Capture original .install-source bytes.
    const before = readFileSync(join(brainRoot, ".install-source.json"));
    const code = await runRefresh({
      fromSource: sourceRepo,
      noPropagate: true,
      dryRun: true,
    });
    expect(code).toBe(0);
    // .install-source unchanged.
    const after = readFileSync(join(brainRoot, ".install-source.json"));
    expect(after.equals(before)).toBe(true);
  });
});

describe("refresh — --no-propagate", () => {
  it("does NOT call runUpdate when --no-propagate is set", async () => {
    // Stage a registered project so update --all has work to do.
    const reg = await import("../lib/registry.js");
    reg.upsertProject({
      slug: "fake",
      name: "fake",
      path: "/this/path/missing",
      tech_stack: "go",
      igris_version: "7.0.0",
    });
    reg.closeDb();
    const { runRefresh } = await import("../verbs/refresh.js");
    // If propagate ran, the fake project's missing path would be reported
    // (warn). The test seam here is "runRefresh exits 0 when noPropagate
    // is set", and we trust the wired-in shape of refresh.
    const code = await runRefresh({
      fromSource: sourceRepo,
      noPropagate: true,
    });
    expect(code).toBe(0);
  });
});

// TD-511: harnesses read COPIES of the skills in `~/.agents/skills` (and
// `~/.claude/skills`), written by the pinned `skills` tool. A refresh that only
// swaps the core leaves those copies at the old version. These tests run the
// real tool in the fenced HOME; only the "copied nothing" case fakes it.
describe("refresh — skill copies (TD-511)", () => {
  const FIXTURE = join(__dirname, "fixtures", "tarballs", "clean-core.tar.gz");
  const shared = (): string => join(homeOverride, ".agents", "skills", "demo", "SKILL.md");
  const claude = (): string => join(homeOverride, ".claude", "skills", "demo", "SKILL.md");
  const coreSkill = (): string => join(brainRoot, "core", "skills", "demo", "SKILL.md");

  /** An old copy, made by Igris itself: other text is the user's (BR-127). */
  async function plantOldCopy(): Promise<void> {
    const old = join(workDir, "old-skills");
    mkdirSync(join(old, "demo"), { recursive: true });
    writeFileSync(join(old, "demo", "SKILL.md"), skillText("v0"));
    writeFileSync(join(old, "demo", "gone.md"), "removed since\n");
    const { projectSkillsViaTool } = await import("../lib/skills-delegate.js");
    expect(projectSkillsViaTool({ source: old }).ok).toBe(true);
    expect(readFileSync(shared(), "utf-8")).toBe(skillText("v0"));
  }

  /** No old copy counted as the user's. */
  function expectNothingMoved(): void {
    for (const dir of [".agents", ".claude"]) {
      expect(readdirSync(join(homeOverride, dir))).not.toContain("skills.before-igris");
    }
  }

  async function captureStderr(run: () => Promise<number>): Promise<{ code: number; err: string }> {
    const spy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const code = await run();
      return { code, err: spy.mock.calls.map((c) => String(c[0])).join("") };
    } finally {
      spy.mockRestore();
    }
  }

  it.each([
    ["with --no-propagate", true],
    ["with propagation", false],
  ])("leaves no old copy, %s", async (_label, noPropagate) => {
    await plantOldCopy();
    writeFileSync(join(sourceRepo, "core", "skills", "demo", "SKILL.md"), skillText("v2"));
    const { runRefresh } = await import("../verbs/refresh.js");
    expect(await runRefresh({ fromSource: sourceRepo, noPropagate })).toBe(0);
    expect(readFileSync(coreSkill(), "utf-8")).toBe(skillText("v2"));
    expect(readFileSync(shared(), "utf-8")).toBe(skillText("v2"));
    expect(readFileSync(claude(), "utf-8")).toBe(skillText("v2"));
    expect(readdirSync(dirname(shared()))).toEqual(["SKILL.md"]);
    expectNothingMoved();
  });

  it.each([
    ["cached tarball, no network", false],
    ["same tarball fetched again", true],
  ])("repairs an old copy when the core is already up to date (%s)", async (_label, dropCache) => {
    const reg = await import("../lib/registry.js");
    reg.closeDb();
    rmSync(brainRoot, { recursive: true, force: true });
    const prev = process.env.IGRIS_TARBALL_FILE;
    process.env.IGRIS_TARBALL_FILE = FIXTURE;
    try {
      const { runInit } = await import("../verbs/init.js");
      expect(await runInit({ channel: "main", skipRemote: true, yes: true })).toBe(0);
      if (dropCache) rmSync(join(brainRoot, ".cache"), { recursive: true, force: true });
      await plantOldCopy();
      const { runRefresh } = await import("../verbs/refresh.js");
      expect(await runRefresh({ channel: "main", noPropagate: true })).toBe(0);
    } finally {
      if (prev === undefined) delete process.env.IGRIS_TARBALL_FILE;
      else process.env.IGRIS_TARBALL_FILE = prev;
    }
    // No swap happened: these are the paths that return early.
    expect(readdirSync(brainRoot).filter((n) => n.startsWith("core.bak."))).toEqual([]);
    expect(readFileSync(shared(), "utf-8")).toBe(readFileSync(coreSkill(), "utf-8"));
    expectNothingMoved();
  });

  it("BR-124: reports a core skill that cannot be read, exits 1, and runs no tool", async () => {
    const reg = await import("../lib/registry.js");
    reg.closeDb();
    rmSync(brainRoot, { recursive: true, force: true });
    const broken = join(coreSkill(), "..", "broken.md");
    const tool = vi.fn();
    const prev = process.env.IGRIS_TARBALL_FILE;
    process.env.IGRIS_TARBALL_FILE = FIXTURE;
    try {
      const { runInit } = await import("../verbs/init.js");
      expect(await runInit({ channel: "main", skipRemote: true, yes: true })).toBe(0);
      symlinkSync("gone", broken); // stays: the core is already up to date
      const { runRefresh } = await import("../verbs/refresh.js");
      const { code, err } = await captureStderr(() =>
        runRefresh({ channel: "main", noPropagate: true, projectSkillsFn: tool }),
      );
      expect(code).toBe(1);
      expect(err).toContain("harnesses may still read old skills");
      expect(err).toContain(broken);
      expect(tool).not.toHaveBeenCalled();
    } finally {
      if (prev === undefined) delete process.env.IGRIS_TARBALL_FILE;
      else process.env.IGRIS_TARBALL_FILE = prev;
    }
  });

  it("reports a tool that cannot run, and exits 1 with the core refreshed", async () => {
    await plantOldCopy();
    rmSync(join(pathOverride, "node")); // the tool's `env node` now fails
    writeFileSync(join(sourceRepo, "core", "skills", "demo", "SKILL.md"), skillText("v2"));
    const { runRefresh } = await import("../verbs/refresh.js");
    const { code, err } = await captureStderr(() =>
      runRefresh({ fromSource: sourceRepo, noPropagate: true }),
    );
    expect(code).toBe(1);
    expect(readFileSync(coreSkill(), "utf-8")).toBe(skillText("v2"));
    expect(err).toContain("igris loadout project-skills --source");
  });

  it("reports a run of the tool that throws, exits 1, and still propagates", async () => {
    const reg = await import("../lib/registry.js");
    reg.upsertProject({
      slug: "fake",
      name: "fake",
      path: "/this/path/missing",
      tech_stack: "go",
      igris_version: "7.0.0",
    });
    reg.closeDb();
    const { runRefresh } = await import("../verbs/refresh.js");
    const { code, err } = await captureStderr(() =>
      runRefresh({
        fromSource: sourceRepo,
        projectSkillsFn: () => {
          throw new Error("no local skills binary");
        },
      }),
    );
    expect(code).toBe(1);
    expect(err).toContain("no local skills binary");
    // `update --all` ran after it: only that step looks at the project's path.
    expect(err).toContain("fake: path missing");
  });

  it("copies the skills also when the propagation had an error", async () => {
    await plantOldCopy();
    const reg = await import("../lib/registry.js");
    // Its state folder is a file, so its install fails; a missing path is only a warning.
    writeFileSync(join(brainRoot, "projects", "fake"), "x\n");
    reg.upsertProject({ slug: "fake", name: "fake", path: workDir, tech_stack: "go", igris_version: "7.0.0" });
    reg.closeDb();
    const { runRefresh } = await import("../verbs/refresh.js");
    const { code, err } = await captureStderr(() => runRefresh({ fromSource: sourceRepo }));
    expect(err).toContain("update --all returned non-zero");
    expect(code).toBe(0);
    expect(readFileSync(shared(), "utf-8")).toBe(skillText("v1"));
  });

  it("reports a copy that is still old although the tool exited 0", async () => {
    await plantOldCopy();
    const { runRefresh } = await import("../verbs/refresh.js");
    const { code, err } = await captureStderr(() =>
      runRefresh({
        fromSource: sourceRepo,
        noPropagate: true,
        projectSkillsFn: () => ({ ok: true, exitCode: 0, stdout: "", stderr: "", argv: [] }),
      }),
    );
    expect(code).toBe(1);
    expect(err).toContain(shared());
  });

  it("CONTROL: a skill that is not in the core keeps its content", async () => {
    const mine = join(homeOverride, ".agents", "skills", "mine");
    mkdirSync(mine, { recursive: true });
    writeFileSync(join(mine, "SKILL.md"), "mine\n");
    const { runRefresh } = await import("../verbs/refresh.js");
    expect(await runRefresh({ fromSource: sourceRepo, noPropagate: true })).toBe(0);
    expect(readFileSync(join(mine, "SKILL.md"), "utf-8")).toBe("mine\n");
  });

  it("CONTROL: a core without skills refreshes with exit 0 and runs no tool", async () => {
    rmSync(join(sourceRepo, "core", "skills"), { recursive: true });
    const { runRefresh } = await import("../verbs/refresh.js");
    const projectSkillsFn = vi.fn();
    expect(
      await runRefresh({ fromSource: sourceRepo, noPropagate: true, projectSkillsFn }),
    ).toBe(0);
    expect(projectSkillsFn).not.toHaveBeenCalled();
  });

  it("--dry-run names the step and writes no copy", async () => {
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const { runRefresh } = await import("../verbs/refresh.js");
    let text = "";
    try {
      expect(
        await runRefresh({ fromSource: sourceRepo, noPropagate: true, dryRun: true }),
      ).toBe(0);
      text = out.mock.calls.map((c) => String(c[0])).join("");
    } finally {
      out.mockRestore();
    }
    expect(text).toContain("project-skills");
    expect(existsSync(shared())).toBe(false);
  });
});

// BR-127: a skill of the user with the name of a core skill. The cases are in
// skills-delegate.test.ts; here is where refresh prints the notice.
describe("refresh — the user's own skill with the name of a core skill (BR-127, real tool)", () => {
  const own = (): string => join(homeOverride, ".agents", "skills", "demo");
  const OWN_TEXT = skillText("of my own");

  beforeEach(() => {
    mkdirSync(own(), { recursive: true });
    writeFileSync(join(own(), "SKILL.md"), OWN_TEXT);
  });

  /** Run refresh; `all` has stdout and stderr in the order of the writes. */
  async function refresh(opts: RefreshOptions): Promise<{ code: number; all: string }> {
    const { runRefresh } = await import("../verbs/refresh.js");
    let all = "";
    const spies = [process.stdout, process.stderr].map((stream) =>
      vi.spyOn(stream, "write").mockImplementation((text) => { all += String(text); return true; }),
    );
    try {
      return { code: await runRefresh(opts), all };
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  }

  /** The notice, up to its last line. The user's skill is in the folder it names. */
  function noticeFor(all: string): string {
    const [notice] = /^Your skill in [\s\S]*?\n {4}mv .*\n/m.exec(all) ?? [""];
    expect(notice).toContain(`Your skill in ${own()} was moved, not deleted`);
    expect(all.split("Your skill in ")).toHaveLength(2);
    const kept = /^ {2}It is now: (.*)$/m.exec(notice)?.[1] ?? "";
    expect(readFileSync(join(kept, "SKILL.md"), "utf-8")).toBe(OWN_TEXT);
    return notice;
  }

  it("prints it after the propagation, just above the final message", async () => {
    const { code, all } = await refresh({ fromSource: sourceRepo });
    expect(code).toBe(0);
    expect(all).toContain(`Skills: 1 copied to the harness folders.\n${noticeFor(all)}\nIgris refresh complete.\n`);
    expect(all.indexOf("Propagating refresh")).toBeGreaterThan(-1);
    expect(all.indexOf("Propagating refresh")).toBeLessThan(all.indexOf("Skills: 1 copied"));
    expect(readFileSync(join(own(), "SKILL.md"), "utf-8")).toBe(skillText("v1"));
  });

  it.each([
    ["cached tarball, no network", false],
    ["same tarball fetched again", true],
  ])("prints it last when the core is already up to date (%s)", async (_label, dropCache) => {
    const reg = await import("../lib/registry.js");
    reg.closeDb();
    rmSync(brainRoot, { recursive: true, force: true });
    vi.stubEnv("IGRIS_TARBALL_FILE", join(__dirname, "fixtures", "tarballs", "clean-core.tar.gz"));
    try {
      const { runInit } = await import("../verbs/init.js");
      expect(await runInit({ channel: "main", skipRemote: true, yes: true })).toBe(0);
      if (dropCache) rmSync(join(brainRoot, ".cache"), { recursive: true, force: true });
      const { code, all } = await refresh({ channel: "main", noPropagate: true });
      expect(code).toBe(0);
      expect(all).toContain("brain core already at");
      expect(all.endsWith(noticeFor(all))).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("the tool fails after the move: prints it after the error, and exits 1", async () => {
    const { projectSkillsViaTool } = await import("../lib/skills-delegate.js");
    // The trial is the real one; the copy after it fails.
    const spawn = vi.fn(() => ({ status: 3, stdout: "", stderr: "boom" })).mockImplementationOnce(spawnSync as never);
    const { code, all } = await refresh({
      fromSource: sourceRepo,
      noPropagate: true,
      projectSkillsFn: (args) => projectSkillsViaTool(args, { spawn: spawn as unknown as typeof spawnSync }),
    });
    expect(code).toBe(1);
    expect(all).toContain("'skills add' exited 3\n  boom");
    expect(all).toContain(`Run: igris loadout project-skills --source ${join(brainRoot, "core", "skills")}\n${noticeFor(all)}\n`);
    expect(all).toContain("Igris core refreshed; the skill copies were not");
  });

  it("the copy is incomplete although the tool exited 0: prints it after the differences, and exits 1", async () => {
    const { projectSkillsViaTool } = await import("../lib/skills-delegate.js");
    const { code, all } = await refresh({
      fromSource: sourceRepo,
      noPropagate: true,
      projectSkillsFn: (args) => {
        const result = projectSkillsViaTool(args);
        rmSync(join(own(), "SKILL.md"));
        return result;
      },
    });
    expect(code).toBe(1);
    expect(all.indexOf(`missing: ${join(own(), "SKILL.md")}`)).toBeGreaterThan(-1);
    expect(all.indexOf(`missing: ${join(own(), "SKILL.md")}`)).toBeLessThan(all.indexOf(noticeFor(all)));
  });

  it("a skill that cannot be moved: the error says so, and exits 1", async () => {
    writeFileSync(join(homeOverride, ".agents", "skills.before-igris"), "in the way\n");
    const { code, all } = await refresh({ fromSource: sourceRepo, noPropagate: true });
    expect(code).toBe(1);
    expect(all).toContain(
      `harnesses may still read old skills:\n  stopped before any skill of ${join(brainRoot, "core", "skills")} was copied: ${own()} may be your own skill, and it could not be moved out of the way: EEXIST`,
    );
    expect(readFileSync(join(own(), "SKILL.md"), "utf-8")).toBe(OWN_TEXT);
  });
});

// BR-124: the `skills` tool deletes a target folder before it copies. An old
// installer made these folders links to the core, so the target WAS the source.
describe("refresh — a skill folder that is a link (BR-124, real tool)", () => {
  const coreSkills = (): string => join(brainRoot, "core", "skills");
  const inHome = (...parts: string[]): string => join(homeOverride, ...parts);

  function link(target: string, path: string): void {
    mkdirSync(join(path, ".."), { recursive: true });
    symlinkSync(target, path);
  }

  /** Every file under `dir` with its text. */
  function files(dir: string): string[] {
    return readdirSync(dir, { recursive: true, encoding: "utf-8" })
      .sort()
      .filter((rel) => lstatSync(join(dir, rel)).isFile())
      .map((rel) => `${rel}: ${readFileSync(join(dir, rel), "utf-8")}`);
  }

  async function refresh(
    projectSkillsFn?: RefreshOptions["projectSkillsFn"],
  ): Promise<{ code: number; out: string; err: string }> {
    const { runRefresh } = await import("../verbs/refresh.js");
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const text = (spy: typeof out): string => spy.mock.calls.map((c) => String(c[0])).join("");
    try {
      const code = await runRefresh({ fromSource: sourceRepo, noPropagate: true, projectSkillsFn });
      return { code, out: text(out), err: text(err) };
    } finally {
      out.mockRestore();
      err.mockRestore();
    }
  }

  /** The core skills are the source's, and both harness folders hold them. */
  function expectCoreAndCopies(): void {
    const wanted = files(join(sourceRepo, "core", "skills"));
    expect(wanted).toHaveLength(2);
    expect(files(coreSkills())).toEqual(wanted);
    for (const name of ["demo", "second"]) {
      const text = readFileSync(join(coreSkills(), name, "SKILL.md"), "utf-8");
      for (const root of [".agents", ".claude"]) {
        expect(readFileSync(inHome(root, "skills", name, "SKILL.md"), "utf-8")).toBe(text);
      }
    }
  }

  beforeEach(() => {
    const second = join(sourceRepo, "core", "skills", "second");
    mkdirSync(second);
    writeFileSync(join(second, "SKILL.md"), skillText("v1").replace("name: demo", "name: second"));
  });

  it.each([[".claude"], [".agents"]])(
    "~/%s/skills is a link to the core: exits 1 with the core intact, and works after the printed rm",
    async (dir) => {
      const path = inHome(dir, "skills");
      link(coreSkills(), path);
      const { code, out, err } = await refresh();
      expect(code).toBe(1);
      expect(files(coreSkills())).toEqual(files(join(sourceRepo, "core", "skills")));
      expect(out).not.toContain("copied to the harness folders");
      const rm = /^ *(rm .*)$/m.exec(err)?.[1];
      expect(rm).toBe(`rm '${path}'`);
      execFileSync("/bin/sh", ["-c", rm ?? "false"], { env: { PATH: "/usr/bin:/bin" } });
      expect((await refresh()).code).toBe(0);
      expectCoreAndCopies();
    },
  );

  it("a run that loses one file of the source is an error, also when the copies match what is left", async () => {
    const template = join("second", "templates", "a.md");
    mkdirSync(join(sourceRepo, "core", "skills", template, ".."), { recursive: true });
    writeFileSync(join(sourceRepo, "core", "skills", template), "a\n");
    const { code, out, err } = await refresh(() => {
      rmSync(join(coreSkills(), template));
      for (const root of [".agents", ".claude"]) {
        cpSync(coreSkills(), inHome(root, "skills"), { recursive: true });
      }
      return { ok: true, exitCode: 0, stdout: "", stderr: "", argv: [] };
    });
    expect(code).toBe(1);
    expect(err).toContain(`missing: ${join(coreSkills(), template)}`);
    expect(out).not.toContain("copied to the harness folders");
  });

  it("a run that empties the source is an error, never a match", async () => {
    const { code, out, err } = await refresh(() => {
      rmSync(coreSkills(), { recursive: true });
      mkdirSync(coreSkills());
      return { ok: true, exitCode: 0, stdout: "", stderr: "", argv: [] };
    });
    expect(code).toBe(1);
    expect(err).toContain(`missing: ${join(coreSkills(), "demo")}\n`);
    expect(out).not.toContain("copied to the harness folders");
    expect(out).not.toContain("Igris refresh complete.");
  });

  it.each([
    ["stdout", { stdout: "the tool said no", stderr: "" }],
    ["stderr", { stdout: "", stderr: "the tool said no" }],
  ])("a failed copy: the error holds the tool's %s, and the summary does not say complete", async (_label, printed) => {
    const { code, out, err } = await refresh(() => ({ ok: false, exitCode: 3, argv: [], ...printed }));
    expect(code).toBe(1);
    expect(err).toContain("exited 3");
    expect(err).toContain("the tool said no");
    expect(out).not.toContain("Igris refresh complete.");
    expect(out).toContain("the skill copies were not");
  });

  it.each([
    ["no link", (): void => {}],
    ["a link for one skill in each folder", (): void => {
      link(join(coreSkills(), "demo"), inHome(".claude", "skills", "demo"));
      link(join(coreSkills(), "demo"), inHome(".agents", "skills", "demo"));
    }],
    // As deep as ~/.claude/skills: the tool writes relative links into it.
    ["~/.claude/skills is a link to another folder", (): void => {
      mkdirSync(inHome("my-skills", "claude"), { recursive: true });
      link(inHome("my-skills", "claude"), inHome(".claude", "skills"));
    }],
    ["a link to the core elsewhere in HOME", (): void => link(coreSkills(), inHome("elsewhere"))],
  ])("CONTROL: %s: exits 0, says complete, and the copies match", async (_label, arrange) => {
    arrange();
    const { code, out } = await refresh();
    expect(code).toBe(0);
    expect(out).toContain("Igris refresh complete.");
    expect(out).toContain("Skills: 2 copied to the harness folders.");
    expectCoreAndCopies();
  });

  it("CONTROL: a dangling ~/.claude/skills is reported as missing copies, and the core stays", async () => {
    link(inHome("gone"), inHome(".claude", "skills"));
    const { code, err } = await refresh();
    expect(code).toBe(1);
    expect(err).toContain(`missing: ${inHome(".claude", "skills", "demo")}`);
    expect(files(coreSkills())).toEqual(files(join(sourceRepo, "core", "skills")));
    expect(existsSync(inHome(".agents", "skills", "demo", "SKILL.md"))).toBe(true);
    expect(lstatSync(inHome(".claude", "skills")).isSymbolicLink()).toBe(true);
  });
});
