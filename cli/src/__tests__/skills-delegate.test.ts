/**
 * FR-212a: unit tests for the SKILLS DELEGATE module (cli/src/lib/skills-delegate.ts).
 *
 * Posture (constraint #2 + the brief's GATE): these are UNIT tests — the spawn
 * is ALWAYS spied (a `vi.fn()` injected via the `spawn` dep), NEVER the real
 * `skills` CLI. The binary resolver is likewise injected with a fake ABSOLUTE
 * path so the argv assertions don't depend on the installed package layout. The
 * ONE test that exercises the REAL `resolveSkillsBinary` only asserts the
 * resolved path is absolute + on-disk + not `npx` (the supply-chain invariant),
 * never spawns it.
 *
 * Coverage:
 *   1. resolveSkillsEngine defaults to "custom"; only "delegate" opts in.
 *   2. The REAL binary resolves to a LOCAL absolute on-disk path, never `npx`.
 *   3. assertLocalSkillsBinary rejects `npx` / bare / non-existent.
 *   4. buildSkillsAddArgv: `add <abs> -g -a <agents…> -y`, the Igris harness
 *      ids (gemini-cli not gemini), --copy mode, abs-path guard.
 *   5. buildSkillsRemoveArgv: `remove <name> -g --all -y`, empty-name guard.
 *   6. projectSkillsViaTool / unprojectSkillsViaTool: spy the spawn, assert the
 *      argv[0] is the LOCAL binary (no bare npx), the verdict parser keys on the
 *      exit code, and NO inline secret pattern appears in any logged argv.
 *   7. TD-511 compareSkillCopies + `loadout verify-skills`: real files in the
 *      fenced HOME, no tool.
 *
 * BR-106 triage: FENCED (Tier H + B) — skillAgentIds -> entry ->
 *   loadHarnessDescriptor -> resolveManifestPath -> homedir(); same
 *   descriptor-resolver route as mcp-delegate, and the file had no hooks.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";
import {
  assertLocalSkillsBinary,
  buildSkillsAddArgv,
  buildSkillsRemoveArgv,
  compareSkillCopies,
  projectSkillsViaTool,
  resolveSkillsBinary,
  resolveSkillsEngine,
  unprojectSkillsViaTool,
} from "../lib/skills-delegate.js";
// FR-217: the default skills target set is now descriptor-derived; assert against
// the accessor the SUT reads (skillAgentIds()), not the deleted hardcoded const.
import { skillAgentIds } from "../lib/harness-descriptor.js";
import { runLoadout } from "../verbs/loadout.js";
import { fenceHome, type HomeFence } from "./home-fence.js";

/** BR-106 — the tier-H HOME fence for this file. */
let br106Fence: HomeFence;

beforeEach(() => {
  br106Fence = fenceHome("igris-skills-delegate-home-"); // BR-106: HOME moves FIRST, and ARMED
});

afterEach(() => {
  br106Fence.release(); // BR-106: restores HOME / IGRIS_BRAIN_DIR by key
});


/** A fake absolute binary path for the injected resolver (never spawned). */
const FAKE_BIN = "/abs/node_modules/skills/bin/cli.mjs";

/** Build a fake spawnSync return for a given exit status + streams. */
function fakeSpawn(opts: {
  status?: number | null;
  stdout?: string;
  stderr?: string;
  error?: Error;
}) {
  // NB: use `in` (not `??`) for status so an explicit `null` (a killed/never-
  // spawned process) survives — `null ?? 0` would coerce it to 0 and mask the
  // spawn-failure verdict path under test.
  const status = "status" in opts ? opts.status : 0;
  return vi.fn(() => ({
    status,
    stdout: opts.stdout ?? "",
    stderr: opts.stderr ?? "",
    signal: null,
    output: [],
    pid: 1234,
    error: opts.error,
  })) as unknown as typeof import("node:child_process").spawnSync;
}

describe("skills-delegate — engine (FR-212d: delegate is the only engine)", () => {
  it("resolves 'delegate' unconditionally (the custom engine was retired)", () => {
    // FR-212d Phase 2 flipped the default to delegate AND deleted the custom
    // inline symlink loop + the IGRIS_SKILLS_ENGINE env read. The resolver is now
    // a constant — there is no escape hatch back to custom.
    expect(resolveSkillsEngine({})).toBe("delegate");
  });

  it("ignores any IGRIS_SKILLS_ENGINE value — always 'delegate'", () => {
    expect(resolveSkillsEngine({ IGRIS_SKILLS_ENGINE: "" })).toBe("delegate");
    expect(resolveSkillsEngine({ IGRIS_SKILLS_ENGINE: "custom" })).toBe(
      "delegate",
    );
    expect(resolveSkillsEngine({ IGRIS_SKILLS_ENGINE: "delegate" })).toBe(
      "delegate",
    );
  });
});

describe("skills-delegate — local binary resolution (supply-chain invariant)", () => {
  it("resolves the REAL skills binary to a LOCAL absolute on-disk path, never npx", () => {
    // Exercises the REAL resolver against the pinned installed package — but
    // NEVER spawns it. The invariant: the path is absolute, exists, and is not
    // the literal `npx` (a bare npx would be an unpinned network fetch).
    const bin = resolveSkillsBinary();
    expect(isAbsolute(bin)).toBe(true);
    expect(existsSync(bin)).toBe(true);
    expect(bin).not.toBe("npx");
    expect(bin.endsWith("/npx")).toBe(false);
    // Sanity: it resolves into the installed `skills` package.
    expect(bin).toContain("skills");
  });

  it("assertLocalSkillsBinary rejects the literal 'npx'", () => {
    expect(() => assertLocalSkillsBinary("npx")).toThrow(/non-local/);
    expect(() => assertLocalSkillsBinary("npx.cmd")).toThrow(/non-local/);
  });

  it("assertLocalSkillsBinary rejects a bare (non-absolute) command name", () => {
    expect(() => assertLocalSkillsBinary("skills")).toThrow(/non-local/);
  });

  it("assertLocalSkillsBinary ACCEPTS any absolute non-npx path (the cheap fs-free invariant)", () => {
    // Existence is enforced only in resolveSkillsBinary; the spawn-time guard is
    // the cheap npx/absolute check so injected test resolvers don't need a real
    // on-disk file to prove the invariant.
    expect(assertLocalSkillsBinary("/abs/does/not/exist/cli.mjs")).toBe(
      "/abs/does/not/exist/cli.mjs",
    );
  });
});

describe("skills-delegate — add argv builder", () => {
  it("builds `add <abs> -g -a <6 igris harnesses> -y` by default", () => {
    const argv = buildSkillsAddArgv({ source: "/abs/.igris/core/skills" });
    expect(argv).toEqual([
      "add",
      "/abs/.igris/core/skills",
      "-g",
      "-a",
      "claude-code",
      "codex",
      "gemini-cli",
      "opencode",
      "antigravity",
      "cursor",
      "-y",
    ]);
  });

  it("targets the 6 Igris harness ids — gemini-cli, NOT gemini; cursor included", () => {
    expect(skillAgentIds()).toContain("gemini-cli");
    expect(skillAgentIds()).not.toContain("gemini");
    expect(skillAgentIds()).toContain("cursor");
    expect([...skillAgentIds()].sort()).toEqual(
      ["antigravity", "claude-code", "codex", "cursor", "gemini-cli", "opencode"].sort(),
    );
  });

  it("honors explicit harnesses (space-separated after one -a)", () => {
    const argv = buildSkillsAddArgv({
      source: "/abs/skills",
      harnesses: ["claude-code"],
    });
    expect(argv).toEqual(["add", "/abs/skills", "-g", "-a", "claude-code", "-y"]);
  });

  it("adds --copy when mode is 'copy'", () => {
    const argv = buildSkillsAddArgv({
      source: "/abs/skills",
      harnesses: ["claude-code"],
      mode: "copy",
    });
    expect(argv).toContain("--copy");
  });

  it("drops -g when global is false (project scope)", () => {
    const argv = buildSkillsAddArgv({
      source: "/abs/skills",
      harnesses: ["claude-code"],
      global: false,
    });
    expect(argv).not.toContain("-g");
  });

  it("REFUSES a non-absolute source (the cwd-relative hazard)", () => {
    expect(() => buildSkillsAddArgv({ source: "relative/skills" })).toThrow(
      /absolute path/,
    );
    expect(() => buildSkillsAddArgv({ source: "./skills" })).toThrow(
      /absolute path/,
    );
  });
});

describe("skills-delegate — remove argv builder", () => {
  it("builds `remove <name> -g --all -y`", () => {
    expect(buildSkillsRemoveArgv({ name: "my-skill" })).toEqual([
      "remove",
      "my-skill",
      "-g",
      "--all",
      "-y",
    ]);
  });

  it("drops -g when global is false", () => {
    expect(
      buildSkillsRemoveArgv({ name: "my-skill", global: false }),
    ).toEqual(["remove", "my-skill", "--all", "-y"]);
  });

  it("REFUSES an empty skill name", () => {
    expect(() => buildSkillsRemoveArgv({ name: "" })).toThrow(/non-empty/);
    expect(() => buildSkillsRemoveArgv({ name: "   " })).toThrow(/non-empty/);
  });
});

describe("skills-delegate — projectSkillsViaTool (spawn spied, never real)", () => {
  it("invokes the LOCAL binary (argv[0]) — NEVER a bare 'npx'", () => {
    const spawn = fakeSpawn({ status: 0, stdout: "Installed 1 skill" });
    const result = projectSkillsViaTool(
      { source: "/abs/.igris/core/skills" },
      { resolveBinary: () => FAKE_BIN, spawn },
    );
    // The spy was called with the resolved LOCAL binary + the verified argv.
    expect(spawn).toHaveBeenCalledTimes(1);
    const callArgs = (spawn as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(callArgs[0]).toBe(FAKE_BIN);
    expect(callArgs[0]).not.toBe("npx");
    expect(callArgs[1][0]).toBe("add");
    // The verdict echoes the FULL argv (binary + args) for diagnostics.
    expect(result.argv[0]).toBe(FAKE_BIN);
    expect(result.argv).not.toContain("npx");
  });

  it("parses a clean exit (status 0) as ok:true", () => {
    const spawn = fakeSpawn({ status: 0, stdout: "ok" });
    const result = projectSkillsViaTool(
      { source: "/abs/skills", harnesses: ["claude-code"] },
      { resolveBinary: () => FAKE_BIN, spawn },
    );
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("ok");
  });

  it("parses a non-zero exit as ok:false with the exit code", () => {
    const spawn = fakeSpawn({ status: 3, stderr: "boom" });
    const result = projectSkillsViaTool(
      { source: "/abs/skills", harnesses: ["claude-code"] },
      { resolveBinary: () => FAKE_BIN, spawn },
    );
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(3);
    expect(result.stderr).toBe("boom");
  });

  it("maps a spawn failure (status null + error) to a non-zero verdict, never throws", () => {
    const spawn = fakeSpawn({
      status: null,
      error: new Error("ENOENT"),
    });
    const result = projectSkillsViaTool(
      { source: "/abs/skills", harnesses: ["claude-code"] },
      { resolveBinary: () => FAKE_BIN, spawn },
    );
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(127);
  });

  it("NO inline secret pattern appears in the logged argv (skills carry no secrets)", () => {
    const spawn = fakeSpawn({ status: 0 });
    const result = projectSkillsViaTool(
      { source: "/abs/.igris/core/skills" },
      { resolveBinary: () => FAKE_BIN, spawn },
    );
    const joined = result.argv.join(" ");
    // The argv must NOT carry any KEY=secret-literal, token-ish blob, or env
    // assignment — the skills delegate only ever passes a public path + flags.
    expect(joined).not.toMatch(/--env/);
    expect(joined).not.toMatch(/[A-Za-z0-9]{32,}/); // no long token-like blob
    expect(joined).not.toMatch(/=.*(?:secret|token|key|password)/i);
  });
});

describe("skills-delegate — unprojectSkillsViaTool (spawn spied, never real)", () => {
  it("invokes the LOCAL binary with `remove <name> -g --all -y`", () => {
    const spawn = fakeSpawn({ status: 0, stdout: "Successfully removed 1" });
    const result = unprojectSkillsViaTool("my-skill", {
      resolveBinary: () => FAKE_BIN,
      spawn,
    });
    const callArgs = (spawn as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(callArgs[0]).toBe(FAKE_BIN);
    expect(callArgs[0]).not.toBe("npx");
    expect(callArgs[1]).toEqual(["remove", "my-skill", "-g", "--all", "-y"]);
    expect(result.ok).toBe(true);
  });

  it("returns ok:false on a non-zero remove exit (never throws)", () => {
    const spawn = fakeSpawn({ status: 1, stderr: "not found" });
    const result = unprojectSkillsViaTool("ghost", {
      resolveBinary: () => FAKE_BIN,
      spawn,
    });
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
  });
});

describe("compareSkillCopies + loadout verify-skills (TD-511)", () => {
  let source: string;
  let shared: string;
  let claude: string;
  let prevClaudeDir: string | undefined;

  function put(path: string, text: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }

  beforeEach(() => {
    prevClaudeDir = process.env.CLAUDE_CONFIG_DIR;
    delete process.env.CLAUDE_CONFIG_DIR;
    source = join(homedir(), "core", "skills");
    shared = join(homedir(), ".agents", "skills");
    claude = join(homedir(), ".claude", "skills");
    // The layout the tool leaves: files in the shared folder, a link for Claude.
    for (const root of [source, shared]) {
      put(join(root, "demo", "SKILL.md"), "demo\n");
      put(join(root, "demo", "templates", "a.md"), "a\n");
    }
    mkdirSync(claude, { recursive: true });
    symlinkSync("../../.agents/skills/demo", join(claude, "demo"));
  });

  afterEach(() => {
    if (prevClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = prevClaudeDir;
  });

  /** Exit code of the check; what it wrote to stderr is kept in `errors`. */
  let errors = "";
  async function verify(from = source): Promise<number> {
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      return await runLoadout({ action: "verify-skills", source: from });
    } finally {
      errors = err.mock.calls.map((c) => String(c[0])).join("");
      out.mockRestore();
      err.mockRestore();
    }
  }

  it("CONTROL: matching copies give no line and exit 0; the user's own skill and what the tool leaves out do not count", async () => {
    put(join(shared, "mine", "SKILL.md"), "mine\n");
    put(join(source, "demo", "metadata.json"), "{}\n");
    for (const dir of [".git", "__pycache__", "__pypackages__"]) {
      put(join(source, "demo", dir, "x"), "x\n");
    }
    put(join(shared, "demo", ".DS_Store"), "x");
    expect(compareSkillCopies(source)).toEqual([]);
    expect(await verify()).toBe(0);
  });

  it.each([
    ["an old file", (): void => put(join(shared, "demo", "templates", "a.md"), "old\n"), "different: ", "templates/a.md"],
    ["a missing file", (): void => rmSync(join(shared, "demo", "SKILL.md")), "missing: ", "SKILL.md"],
    ["a left-over file", (): void => put(join(shared, "demo", "gone.md"), "x\n"), "not in the core: ", "gone.md"],
  ])("reports %s, in both folders, and exits 1", async (_label, change, prefix, file) => {
    change();
    expect(compareSkillCopies(source)).toEqual([
      `${prefix}${join(shared, "demo", file)}`,
      `${prefix}${join(claude, "demo", file)}`,
    ]);
    expect(await verify()).toBe(1);
  });

  it("reports a missing or dangling Claude link", () => {
    unlinkSync(join(claude, "demo")); // rmSync refuses a link to a folder on Node 24
    expect(compareSkillCopies(source)).toEqual([`missing: ${join(claude, "demo")}`]);
    symlinkSync("../../nowhere", join(claude, "demo"));
    expect(compareSkillCopies(source)).toEqual([`missing: ${join(claude, "demo")}`]);
  });

  it("looks in CLAUDE_CONFIG_DIR when it is set, as the tool does", () => {
    process.env.CLAUDE_CONFIG_DIR = join(homedir(), "other");
    expect(compareSkillCopies(source)).toEqual([
      `missing: ${join(homedir(), "other", "skills", "demo")}`,
    ]);
  });

  it("exits 2, not 0, when there is nothing to compare or the source cannot be read", async () => {
    symlinkSync("nowhere", join(source, "demo", "broken.md"));
    expect(await verify()).toBe(2);
    expect(errors).toContain("could not compare");
    rmSync(source, { recursive: true });
    expect(await verify()).toBe(2);
    expect(errors).toContain("nothing was compared");
  });

  it("prints a repair command that works also for a relative --source", async () => {
    rmSync(join(shared, "demo", "SKILL.md"));
    expect(await verify(relative(process.cwd(), source))).toBe(1);
    expect(errors).toContain(`igris loadout project-skills --source ${source}\n`);
  });
});
