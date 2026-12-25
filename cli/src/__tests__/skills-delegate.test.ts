/**
 * FR-212a: unit tests for the SKILLS DELEGATE module (cli/src/lib/skills-delegate.ts).
 *
 * Posture (constraint #2 + the brief's GATE): these are UNIT tests — the spawn
 * is spied (a `vi.fn()` injected via the `spawn` dep), not the real `skills`
 * CLI. The one exception is the BR-124/BR-125 block (item 8), which runs the real
 * tool in the fenced HOME: only that shows whether files are deleted. The binary resolver is likewise injected with a fake ABSOLUTE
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
 *   5. BR-125 removing one skill (in the block of item 8): it deletes that
 *      skill's copies, and no other skill and no other folder.
 *   6. projectSkillsViaTool: spy the spawn, assert the
 *      argv[0] is the LOCAL binary (no bare npx), the verdict parser keys on the
 *      exit code, and NO inline secret pattern appears in any logged argv.
 *   7. TD-511 compareSkillCopies + `loadout verify-skills`: real files in the
 *      fenced HOME, no tool.
 *   8. BR-124: a skill folder that leads to the core skills is refused before
 *      the REAL tool runs, and layouts that only look similar still work.
 *
 * BR-106 triage: FENCED (Tier H + B) — skillAgentIds -> entry ->
 *   loadHarnessDescriptor -> resolveManifestPath -> homedir(); same
 *   descriptor-resolver route as mcp-delegate, and the file had no hooks.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";
import {
  assertLocalSkillsBinary,
  buildSkillsAddArgv,
  compareSkillCopies,
  projectSkillsViaTool,
  readSkills,
  removeSkillCopies,
  resolveSkillsBinary,
  resolveSkillsEngine,
} from "../lib/skills-delegate.js";
// FR-217: the default skills target set is now descriptor-derived; assert against
// the accessor the SUT reads (skillAgentIds()), not the deleted hardcoded const.
import { skillAgentIds } from "../lib/harness-descriptor.js";
import { runLoadout } from "../verbs/loadout.js";
import { runRemove, type RemoveOptions } from "../verbs/remove.js";
import { removeCoreSkill } from "../verbs/remove-core.js";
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
    put(join(source, "not-a-skill", "a.md"), "no SKILL.md here\n");
    put(join(source, "demo", "metadata.json"), "{}\n");
    for (const dir of [".git", "__pycache__", "__pypackages__"]) {
      put(join(source, "demo", dir, "x"), "x\n");
    }
    put(join(shared, "demo", ".DS_Store"), "x");
    expect(compareSkillCopies(source, readSkills(source))).toEqual([]);
    expect(await verify()).toBe(0);
  });

  it.each([
    ["an old file", (): void => put(join(shared, "demo", "templates", "a.md"), "old\n"), "different: ", "templates/a.md"],
    ["a missing file", (): void => rmSync(join(shared, "demo", "SKILL.md")), "missing: ", "SKILL.md"],
    ["a left-over file", (): void => put(join(shared, "demo", "gone.md"), "x\n"), "unexpected: ", "gone.md"],
  ])("reports %s, in both folders, and exits 1", async (_label, change, prefix, file) => {
    change();
    expect(compareSkillCopies(source, readSkills(source))).toEqual([
      `${prefix}${join(shared, "demo", file)}`,
      `${prefix}${join(claude, "demo", file)}`,
    ]);
    expect(await verify()).toBe(1);
  });

  it("reports a missing or dangling Claude link", () => {
    unlinkSync(join(claude, "demo")); // rmSync refuses a link to a folder on Node 24
    expect(compareSkillCopies(source, readSkills(source))).toEqual([`missing: ${join(claude, "demo")}`]);
    symlinkSync("../../nowhere", join(claude, "demo"));
    expect(compareSkillCopies(source, readSkills(source))).toEqual([`missing: ${join(claude, "demo")}`]);
  });

  it("looks in CLAUDE_CONFIG_DIR when it is set, as the tool does", () => {
    process.env.CLAUDE_CONFIG_DIR = join(homedir(), "other");
    expect(compareSkillCopies(source, readSkills(source))).toEqual([
      `missing: ${join(homedir(), "other", "skills", "demo")}`,
    ]);
  });

  it("looks in the same folder when CLAUDE_CONFIG_DIR is relative, and names it in full", () => {
    process.env.CLAUDE_CONFIG_DIR = relative(process.cwd(), join(homedir(), "other"));
    expect(compareSkillCopies(source, readSkills(source))).toEqual([
      `missing: ${join(homedir(), "other", "skills", "demo")}`,
    ]);
  });

  // The copies are made after the change, so they match what the source holds then.
  it.each([
    ["lost a skill", (dir: string): void => rmSync(dir, { recursive: true }), "missing", ""],
    ["lost a file", (dir: string): void => rmSync(join(dir, "templates", "a.md")), "missing", "templates/a.md"],
    ["has another text", (dir: string): void => put(join(dir, "SKILL.md"), "new\n"), "different", "SKILL.md"],
  ])("BR-124: a source that %s since it was read is a difference, not a match", (_label, change, word, file) => {
    put(join(source, "second", "SKILL.md"), "second\n");
    put(join(source, "second", "templates", "a.md"), "a\n");
    const before = readSkills(source);
    change(join(source, "second"));
    rmSync(claude, { recursive: true });
    for (const root of [shared, claude]) {
      rmSync(root, { recursive: true, force: true });
      cpSync(source, root, { recursive: true });
    }
    expect(compareSkillCopies(source, before)).toEqual(
      [source, shared, claude].map((root) => `${word}: ${join(root, "second", file)}`),
    );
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

// The REAL `skills` tool in the fenced HOME. It deletes each target folder
// before it copies, so a target that leads to the core skills loses them.
describe("a skill folder that leads to the core skills (BR-124, real tool)", () => {
  let core: string;
  let coreSkills: string;
  let prevClaudeDir: string | undefined;
  const at = (...parts: string[]): string => join(homedir(), ...parts);

  function put(path: string, text: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }

  function putSkill(root: string, name: string, text = name): void {
    put(join(root, name, "SKILL.md"), `---\nname: ${name}\ndescription: Skill ${name}\n---\n${text}\n`);
  }

  function link(target: string, path: string): void {
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(target, path);
  }

  /** Every path under `dir`, with its text, or its target when it is a link. */
  function tree(dir: string): string[] {
    return readdirSync(dir, { recursive: true, encoding: "utf-8" })
      .sort()
      .map((rel) => {
        const path = join(dir, rel);
        const st = lstatSync(path);
        if (st.isSymbolicLink()) return `${rel} -> ${readlinkSync(path)}`;
        return st.isDirectory() ? `${rel}/` : `${rel}: ${readFileSync(path, "utf-8")}`;
      });
  }

  let errors = "";
  let output = "";
  async function run(opts: Parameters<typeof runLoadout>[0]): Promise<number> {
    br106Fence.assertArmed(); // the tool deletes folders under HOME
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      return await runLoadout(opts);
    } finally {
      errors = err.mock.calls.map((c) => String(c[0])).join("");
      output = out.mock.calls.map((c) => String(c[0])).join("");
      out.mockRestore();
      err.mockRestore();
    }
  }
  const project = (source = coreSkills): Promise<number> => run({ action: "project-skills", source });
  const loadoutSkills = (): string => join(br106Fence.brainDir, "loadout", "skills");
  const STOPPED = "stopped before any skill was copied or removed: a skill folder leads to a folder that Igris copies skills from";
  /** `path` with its links resolved, as the refusal prints it. */
  const real = (path: string): string => realpathSync.native(path);
  const rmLine = (): string | undefined => /^ *(rm .*)$/m.exec(errors)?.[1];

  beforeEach(() => {
    prevClaudeDir = process.env.CLAUDE_CONFIG_DIR;
    delete process.env.CLAUDE_CONFIG_DIR;
    core = join(br106Fence.brainDir, "core");
    coreSkills = join(core, "skills");
    for (const name of ["alpha", "beta"]) {
      putSkill(coreSkills, name);
      put(join(coreSkills, name, "templates", "a.md"), `${name} template\n`);
    }
  });

  afterEach(() => {
    if (prevClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = prevClaudeDir;
  });

  it.each([
    ["~/.claude/skills", [".claude/skills"], undefined],
    ["~/.agents/skills", [".agents/skills"], undefined],
    ["both folders", [".agents/skills", ".claude/skills"], undefined],
    ["the CLAUDE_CONFIG_DIR folder", ["it's other/skills"], (): string => at("it's other")],
    ["a CLAUDE_CONFIG_DIR with spaces around it", ["other/skills"], (): string => `  ${at("other")}  `],
    ["a relative CLAUDE_CONFIG_DIR", ["other/skills"], (): string => relative(process.cwd(), at("other"))],
  ])("refuses a link to the core at %s, and names every link to remove", async (_label, links, configDir) => {
    if (configDir) process.env.CLAUDE_CONFIG_DIR = configDir();
    for (const path of links) link(coreSkills, at(path));
    const before = tree(core);
    expect(await project()).toBe(1);
    expect(tree(core)).toEqual(before);
    const quoted = links.map((path) => `'${at(path).replaceAll("'", "'\\''")}'`);
    expect(rmLine()).toBe(`rm ${quoted.join(" ")}`);
    expect(errors).toContain([
      STOPPED,
      ...links.map((path) => `${at(path)} is ${real(coreSkills)}`),
      "Remove the link first. This deletes no skill:",
      `rm ${quoted.join(" ")}\n`,
    ].join("\n  "));
    // The printed line works as it is, and is all that has to be done.
    execFileSync("/bin/sh", ["-c", rmLine() ?? "false"]);
    expect(await project()).toBe(0);
    expect(tree(core)).toEqual(before);
    expect(compareSkillCopies(coreSkills, readSkills(coreSkills))).toEqual([]);
  });

  it.each([
    ["~/.agents is a link to core", (): void => link(core, at(".agents"))],
    ["~/.agents is a link to core/skills", (): void => link(coreSkills, at(".agents"))],
    ["CLAUDE_CONFIG_DIR is a new folder deep inside core/skills", (): void => {
      process.env.CLAUDE_CONFIG_DIR = join(coreSkills, "new", "deep");
    }],
    ["the target is the core's own link to its skills", (): void => {
      link(at("checkout", "skills"), join(core, "own", "skills"));
      putSkill(at("checkout", "skills"), "gamma");
      link(join(core, "own"), at(".agents"));
      coreSkills = join(core, "own", "skills");
    }],
  ])("refuses without an rm line when %s", async (_label, arrange) => {
    arrange();
    const before = [tree(core), tree(coreSkills)];
    expect(await project()).toBe(1);
    expect([tree(core), tree(coreSkills)]).toEqual(before);
    expect(errors).toContain("must be separate folders");
    expect(rmLine()).toBeUndefined();
  });

  it("names every folder once when two of them must be separate", async () => {
    link(core, at(".agents"));
    link(core, at(".claude"));
    expect(await project()).toBe(1);
    const [shared, claude] = [at(".agents", "skills"), at(".claude", "skills")];
    expect(errors).toContain([
      STOPPED,
      `${shared} is ${real(coreSkills)}`,
      `${claude} is ${real(coreSkills)}`,
      `${shared} and ${claude} and ${coreSkills} and ${loadoutSkills()} must be separate folders\n`,
    ].join("\n  "));
  });

  it("refuses a link to the folder that holds the core skills", async () => {
    link(core, at(".claude", "skills"));
    const before = tree(core);
    expect(await project()).toBe(1);
    expect(tree(core)).toEqual(before);
    expect(rmLine()).toBe(`rm '${at(".claude", "skills")}'`);
  });

  it("refuses for a personal source too: its skill would replace the core skill of the same name", async () => {
    putSkill(at("personal"), "alpha", "my own alpha");
    link(coreSkills, at(".claude", "skills"));
    const before = tree(core);
    expect(await project(at("personal"))).toBe(1);
    expect(tree(core)).toEqual(before);
  });

  it.each([[".agents"], [".claude"]])("refuses a link to the loadout skills at ~/%s/skills, and works after the printed rm", async (dir) => {
    const loadout = loadoutSkills();
    putSkill(loadout, "alpha", "my own alpha");
    link(loadout, at(dir, "skills"));
    const before = tree(loadout);
    expect(await project()).toBe(1);
    expect(tree(loadout)).toEqual(before);
    expect(rmLine()).toBe(`rm '${at(dir, "skills")}'`);
    execFileSync("/bin/sh", ["-c", rmLine() ?? "false"]);
    expect(await project()).toBe(0);
    expect(tree(loadout)).toEqual(before);
  });

  it("refuses a personal source that is itself a skill folder's target", async () => {
    putSkill(at("personal"), "mine");
    link(at("personal"), at(".agents", "skills"));
    const before = tree(at("personal"));
    expect(await project(at("personal"))).toBe(1);
    expect(tree(at("personal"))).toEqual(before);
  });

  it("refuses that source also when it is written as link/.., which the tool takes as text", async () => {
    putSkill(at("y", "src"), "mine");
    mkdirSync(at("x", "deep"), { recursive: true });
    link(at("x", "deep"), at("y", "l"));
    link(at("y", "src"), at(".agents", "skills"));
    const before = tree(at("y"));
    expect(await project(`${at("y")}/l/../src`)).toBe(1);
    expect(tree(at("y"))).toEqual(before);
  });

  it("refuses a link whose text has another case, on a disk that ignores case", async ({ skip }) => {
    skip(!existsSync(join(br106Fence.brainDir, "CORE")), "this disk tells upper from lower case");
    link(join(br106Fence.brainDir, "CORE", "skills"), at(".claude", "skills"));
    const before = tree(core);
    expect(await project()).toBe(1);
    expect(tree(core)).toEqual(before);
  });

  it("prints no rm for a real folder whose name has another case, on a disk that ignores case", async ({ skip }) => {
    skip(!existsSync(join(br106Fence.brainDir, "CORE")), "this disk tells upper from lower case");
    putSkill(at(".agents", "Skills"), "mine");
    const before = tree(at(".agents", "Skills"));
    expect(await project(at(".agents", "Skills"))).toBe(1);
    expect(tree(at(".agents", "Skills"))).toEqual(before);
    expect(errors).toContain("must be separate folders");
    expect(rmLine()).toBeUndefined();
  });

  it("unproject-skills refuses a link to the core: it would delete a core skill through it", async () => {
    link(coreSkills, at(".claude", "skills"));
    const before = tree(core);
    expect(await run({ action: "unproject-skills", name: "alpha" })).toBe(1);
    expect(tree(core)).toEqual(before);
    expect(rmLine()).toBe(`rm '${at(".claude", "skills")}'`);
  });

  it("CONTROL: a link to a folder beside core/skills is not refused", async () => {
    mkdirSync(join(core, "skills-mine"));
    link(join(core, "skills-mine"), at(".claude", "skills"));
    const before = tree(coreSkills);
    expect(await project()).toBe(0);
    expect(tree(coreSkills)).toEqual(before);
    expect(existsSync(at(".agents", "skills", "alpha", "SKILL.md"))).toBe(true);
  });

  // BR-125: `skills remove <name> -g --all` removed every installed skill.
  describe("removing one skill", () => {
    const HARNESS_DIRS = [".agents", ".claude", ".codex", ".gemini", ".cursor", ".config/opencode"];
    const overlay = (): string => join(br106Fence.brainDir, "loadout", "harness-manifest.personal.json");
    const vendored = loadoutSkills;
    const checkoutSkills = (): string => at("checkout", "core", "skills");

    /** Everything in the harness folders. */
    const harnessTree = (): string[] =>
      HARNESS_DIRS.filter((dir) => existsSync(at(dir))).flatMap((dir) =>
        tree(at(dir)).map((line) => `${dir}/${line}`),
      );
    /** The same without the skill `name`. */
    const without = (lines: string[], name: string): string[] =>
      lines.filter((line) => !new RegExp(`/skills/${name}(/| |$)`).test(line));

    const unproject = (name: string): Promise<number> => run({ action: "unproject-skills", name });

    let confirms = 0;
    let prompt = "";
    async function remove(name: string, opts: Partial<RemoveOptions> = {}): Promise<number> {
      br106Fence.assertArmed();
      const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
      try {
        return await runRemove({
          surface: "skill",
          name,
          noCore: true,
          projectRoot: at("checkout"),
          confirm: async (text) => { confirms += 1; prompt = text; return true; },
          captureAdapter: () => ({ code: 0, output: "No skills targets matched\n" }),
          ...opts,
        });
      } finally {
        errors = err.mock.calls.map((c) => String(c[0])).join("");
        output = out.mock.calls.map((c) => String(c[0])).join("");
        out.mockRestore();
        err.mockRestore();
      }
    }
    const removeCore = (name: string): Promise<number> => remove(name, { noCore: false, core: true });
    /** The targets that the prompt lists. */
    const listed = (): string[] => prompt.split("\n").filter((line) => line.startsWith("  - ")).map((line) => line.slice(4));

    beforeEach(async () => {
      confirms = 0;
      // alpha and beta from the core, extra from the loadout, and the user's own
      // `mine`: a real folder that Igris does not know, the only copy.
      for (const name of ["alpha", "beta"]) putSkill(at("checkout", "core", "skills"), name);
      putSkill(at("src"), "extra");
      expect(
        await run({ action: "add-skill", name: "extra", from: at("src", "extra"), targets: ["claude:symlink:~/.claude/skills"], projectRoot: at("checkout") }),
      ).toBe(0);
      expect(await project()).toBe(0);
      expect(await project(join(vendored(), "extra"))).toBe(0);
      putSkill(at(".agents", "skills"), "mine", "shared");
      putSkill(at(".claude", "skills"), "mine", "claude");
    });

    /** rmSync leaves a dangling link on Node 24. */
    const unlinkOrRm = (path: string): void =>
      lstatSync(path).isSymbolicLink() ? unlinkSync(path) : rmSync(path, { recursive: true });

    /** `<name>` in each harness folder. */
    const copiesOf = (name: string): string[] => [at(".agents", "skills", name), at(".claude", "skills", name)];
    const doneLine = (mode: string, name: string, copies = 2): string =>
      `Removed ${mode} skill '${name}': de-projected ${copies} target(s), removed from the store, drift-clean (ABSENT).\n`;

    it.each([
      ["igris loadout unproject-skills", "alpha", unproject, (): string => `unproject-skills: removed ${copiesOf("alpha").join(" and ")}\n`],
      ["igris remove skill, personal", "extra", remove, (): string => doneLine("personal", "extra")],
      ["igris remove skill, core", "alpha", removeCore, (): string => doneLine("core", "alpha")],
    ])("%s removes that skill, says so, and leaves every other one as it was", async (_label, name, command, said) => {
      const before = harnessTree();
      const others = without(before, name);
      expect(before.length).toBeGreaterThan(others.length);
      const beta = tree(join(coreSkills, "beta"));
      expect(await command(name)).toBe(0);
      expect(output).toContain(said());
      expect(harnessTree()).toEqual(others); // no copy and no dangling link either
      expect(tree(join(coreSkills, "beta"))).toEqual(beta);
    });

    it.each([[".codex"], [".gemini"], [".cursor"], [".config/opencode"]])(
      "does not touch ~/%s/skills, also when it is a link to the core",
      async (dir) => {
        link(coreSkills, at(dir, "skills"));
        const before = [tree(core), tree(at(dir))];
        expect(await unproject("not-a-skill")).toBe(0);
        expect(await unproject("alpha")).toBe(0);
        expect(await remove("extra")).toBe(0);
        expect([tree(core), tree(at(dir))]).toEqual(before);
        expect(existsSync(at(".agents", "skills", "beta", "SKILL.md"))).toBe(true);
      },
    );

    it.each([
      ["personal", ".claude", "the core", "extra", remove, (): string => coreSkills],
      ["personal", ".agents", "the core", "extra", remove, (): string => coreSkills],
      ["personal", ".claude", "the checkout", "extra", remove, checkoutSkills],
      ["personal", ".agents", "the checkout", "extra", remove, checkoutSkills],
      ["core", ".claude", "the core", "alpha", removeCore, (): string => coreSkills],
      ["core", ".agents", "the core", "alpha", removeCore, (): string => coreSkills],
      ["core", ".claude", "the checkout", "alpha", removeCore, checkoutSkills],
      ["core", ".agents", "the checkout", "alpha", removeCore, checkoutSkills],
    ])("igris remove skill, %s: refuses before the prompt when ~/%s/skills is a link to %s, and works after the printed rm", async (_label, dir, _target, name, command, target) => {
      rmSync(at(dir, "skills"), { recursive: true });
      link(target(), at(dir, "skills"));
      const state = (): unknown => [tree(br106Fence.brainDir), tree(at("checkout")), harnessTree()];
      const before = state();
      const beta = tree(join(coreSkills, "beta"));
      expect(await command(name)).toBe(1);
      expect(state()).toEqual(before);
      expect(confirms).toBe(0);
      expect(rmLine()).toBe(`rm '${at(dir, "skills")}'`);

      execFileSync("/bin/sh", ["-c", rmLine() ?? "false"]);
      const copies = copiesOf(name).filter((path) => !path.startsWith(at(dir))); // that folder is gone
      expect(await command(name)).toBe(0);
      expect(confirms).toBe(1);
      expect(listed()).toEqual(copies);
      expect(harnessTree()).toEqual(without(harnessTree(), name));
      expect(readFileSync(overlay(), "utf-8").includes("extra")).toBe(name !== "extra");
      expect(tree(join(coreSkills, "beta"))).toEqual(beta);
    });

    it.each([
      ["both copies", [".agents", ".claude"]],
      ["the one copy that is there", [".agents"]],
      ["the one copy that is there, a dangling link", [".claude"]],
      ["none", []],
    ])("the prompt of igris remove skill lists %s", async (_label, dirs) => {
      const copies = dirs.map((dir) => at(dir, "skills", "extra"));
      for (const path of copiesOf("extra")) if (!copies.includes(path)) unlinkOrRm(path);
      expect(await remove("extra")).toBe(0);
      expect(confirms).toBe(1);
      expect(listed()).toEqual(copies.length > 0 ? copies : ["none"]);
      expect(output).toContain(doneLine("personal", "extra", copies.length));
    });

    it.each([
      ["personal", "extra", {}],
      ["core", "alpha", { noCore: false, core: true }],
    ])("the prompt of igris remove skill --harness says that the copies stay, %s", async (_label, name, opts) => {
      const before = harnessTree();
      expect(await remove(name, { ...opts, target: "claude" })).toBe(0);
      expect(confirms).toBe(1);
      expect(listed()).toEqual(["none: with --harness the copies in the skill folders stay"]);
      expect(harnessTree()).toEqual(before);
    });

    it.each([[".agents"], [".claude"]])("CONTROL: igris remove skill works when it runs in ~/%s/skills itself", async (dir) => {
      putSkill(at(dir, "skills"), "core"); // a skill of that name has no core/skills
      const others = without(harnessTree(), "extra");
      expect(await remove("extra", { projectRoot: at(dir, "skills") })).toBe(0);
      expect(harnessTree()).toEqual(others);
    });

    it("CONTROL: igris remove skill works in a folder that has a file named core", async () => {
      put(at("plain", "core"), "a core dump");
      const others = without(harnessTree(), "extra");
      expect(await remove("extra", { projectRoot: at("plain") })).toBe(0);
      expect(harnessTree()).toEqual(others);
    });

    it("removes a link, dangling or not, and not what it leads to", async () => {
      for (const dir of [".agents", ".claude"]) {
        link(at("gone"), at(dir, "skills", "dangling"));
        link(join(coreSkills, "beta"), at(dir, "skills", "linked"));
      }
      link(at("src"), at(".agents", "skills", "extra", "inside"));
      const before = [tree(core), tree(at("src"))];
      const others = ["dangling", "linked", "extra"].reduce(without, harnessTree());
      for (const name of ["dangling", "linked", "extra"]) expect(await unproject(name)).toBe(0);
      expect(harnessTree()).toEqual(others);
      expect([tree(core), tree(at("src"))]).toEqual(before);
    });

    it("CONTROL: a skill that is not there exits 0 and changes nothing, also without any folder", async () => {
      const before = harnessTree();
      expect(await unproject("not-a-skill")).toBe(0);
      expect(output).toBe("unproject-skills: no copies of 'not-a-skill'\n");
      expect(harnessTree()).toEqual(before);
      expect(removeSkillCopies("not-a-skill")).toEqual([]);
      for (const dir of [".agents", ".claude"]) rmSync(at(dir), { recursive: true });
      expect(await unproject("alpha")).toBe(0);
      link(at("gone"), at(".claude", "skills"));
      expect(await unproject("alpha")).toBe(0);
    });

    it.each([
      ["igris loadout unproject-skills", ".agents", ".claude", unproject],
      ["igris loadout unproject-skills", ".claude", ".agents", unproject],
      ["igris remove skill", ".agents", ".claude", remove],
      ["igris remove skill", ".claude", ".agents", remove],
    ])("%s works when ~/%s/skills is a link to ~/%s/skills", async (_label, dir, other, command) => {
      for (const path of copiesOf("extra")) unlinkOrRm(path);
      rmSync(at(dir, "skills"), { recursive: true });
      link(at(other, "skills"), at(dir, "skills"));
      const others = harnessTree();
      putSkill(at(other, "skills"), "extra");
      expect(await command("extra")).toBe(0);
      expect(output).toContain(command === remove ? doneLine("personal", "extra", 1) : `removed ${copiesOf("extra")[0]}\n`);
      expect(harnessTree()).toEqual(others);
    });

    /** Run `action` while `dir` has `mode`: 0o555 stops a deletion in it, 0 also a look into it. */
    async function whileLocked(dir: string, action: () => Promise<void>, mode = 0o555): Promise<void> {
      chmodSync(dir, mode);
      try {
        await action();
      } finally {
        chmodSync(dir, 0o755);
      }
    }
    const store = (): unknown => [tree(br106Fence.brainDir), tree(at("checkout"))];
    const asRoot = process.getuid?.() === 0; // permissions do not stop root

    it.skipIf(asRoot).each([
      ["igris remove skill, personal", ".agents/skills", "changed", 0o555, "extra", remove],
      ["igris remove skill, personal", ".claude/skills", "changed", 0o555, "extra", remove],
      ["igris remove skill, core", ".agents/skills", "changed", 0o555, "alpha", removeCore],
      ["igris remove skill, core", ".claude/skills", "changed", 0o555, "alpha", removeCore],
      ["igris remove skill, personal", ".agents", "read", 0, "extra", remove],
      ["igris remove skill, personal", ".claude", "read", 0, "extra", remove],
      ["igris remove skill, core", ".agents", "read", 0, "alpha", removeCore],
      ["igris remove skill, core", ".claude", "read", 0, "alpha", removeCore],
      ["igris loadout unproject-skills", ".agents", "read", 0, "alpha", unproject],
      ["igris loadout unproject-skills", ".claude", "read", 0, "alpha", unproject],
    ])("%s: when ~/%s cannot be %s the store stays, and the same command works after the repair", async (_label, dir, _verb, mode, name, command) => {
      const before = store();
      const others = without(harnessTree(), name);
      await whileLocked(at(dir), async () => {
        expect(await command(name)).toBe(1);
      }, mode);
      expect(store()).toEqual(before);
      expect(errors).toMatch(/EACCES|EPERM/);
      if (command === unproject) {
        expect(await command(name)).toBe(0);
        expect(harnessTree()).toEqual(others);
        return;
      }
      expect(errors).toContain("run the same command again");
      expect(confirms).toBe(mode === 0 ? 0 : 1); // what cannot be read cannot be listed

      expect(await command(name)).toBe(0);
      expect(harnessTree()).toEqual(others);
      expect(store()).not.toEqual(before);
    });

    it.skipIf(asRoot).each([
      ["the loadout skills", "extra", remove, vendored, (): string => `Removed personal skill 'extra' from ${overlay()}\n`],
      ["the runtime core", "alpha", removeCore, (): string => coreSkills,
        (): string => `Removed core skill: ${join(coreSkills, "alpha")} and ${join(checkoutSkills(), "alpha")}\n`],
      ["the checkout", "alpha", removeCore, checkoutSkills,
        (): string => `Removed core skill: ${join(checkoutSkills(), "alpha")}\n`], // the first run deleted the other
    ])("igris remove skill: when only %s cannot be changed, the same command works after the repair and names what it deleted", async (_label, name, command, locked, said) => {
      const others = without(harnessTree(), name);
      await whileLocked(locked(), async () => {
        expect(await command(name)).toBe(1);
        expect(errors).toMatch(/EACCES|EPERM/);
        expect(errors).toContain("run the same command again");
      });
      expect(existsSync(join(locked(), name))).toBe(true);

      expect(await command(name)).toBe(0);
      expect(output).toContain(said());
      expect(existsSync(join(locked(), name))).toBe(false);
      expect(harnessTree()).toEqual(others);
    });

    it.skipIf(asRoot).each([
      ["the loadout skills", "extra", remove, vendored],
      ["the checkout", "alpha", removeCore, checkoutSkills],
    ])("igris remove skill: when %s cannot be read it exits 1 with the cause, and nothing changes", async (_label, name, command, locked) => {
      if (command === remove) rmSync(overlay()); // only the vendored folder is left
      const before = [store(), harnessTree()];
      await whileLocked(locked(), async () => {
        expect(await command(name)).toBe(1);
      }, 0);
      expect(errors).toContain("EACCES");
      expect([store(), harnessTree()]).toEqual(before);
      expect(await command(name)).toBe(0);
    });

    it.each([
      ["the overlay entry", "extra", remove, (): string => join(vendored(), "extra")],
      ["the vendored folder", "extra", remove, overlay],
      ["the checkout", "alpha", removeCore, (): string => join(coreSkills, "alpha")],
    ])("igris remove skill removes the copies when only %s is left of the store", async (_label, name, command, missing) => {
      const others = without(harnessTree(), name);
      rmSync(missing(), { recursive: true });
      expect(await command(name)).toBe(0);
      expect(harnessTree()).toEqual(others);
    });

    it.each([
      ["that does not have the skill", (): string => join(checkoutSkills(), "alpha")],
      ["that is no Igris checkout", (): string => at("checkout", "core")],
    ])("igris remove skill --core in a folder %s exits 1, and nothing changes", async (_label, missing) => {
      rmSync(missing(), { recursive: true });
      const before = [store(), harnessTree()];
      expect(await removeCore("alpha")).toBe(1);
      expect([store(), harnessTree()]).toEqual(before);
      expect(errors).toContain(`remove skill 'alpha': nothing was de-projected: ${checkoutSkills()} has no 'alpha'.\n`);
    });

    it("igris remove skill --core uses the given brain root, and skipMirror leaves the runtime core", async () => {
      putSkill(at("brain", "core", "skills"), "alpha");
      const before = tree(core);
      expect(await remove("alpha", { noCore: false, core: true, brainRoot: at("brain") })).toBe(0);
      expect(existsSync(at("brain", "core", "skills", "alpha"))).toBe(false);
      expect(tree(core)).toEqual(before);

      const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      const result = removeCoreSkill({ name: "beta", projectRoot: at("checkout"), skipMirror: true });
      const said = out.mock.calls.map((c) => String(c[0])).join("");
      out.mockRestore();
      expect(result).toMatchObject({ ok: true, removed: true });
      expect(said).toBe(`Removed core skill: ${join(checkoutSkills(), "beta")}\n`);
      expect(tree(core)).toEqual(before);
    });

    it.each([
      ["the vendored folder", "extra", remove, vendored, false],
      ["the vendored folder, with no overlay entry", "extra", remove, vendored, true],
      ["the checkout's skill", "alpha", removeCore, checkoutSkills, false],
      ["the runtime core's skill", "alpha", removeCore, (): string => coreSkills, false],
    ])("igris remove skill works when %s is a dangling link", async (_label, name, command, root, dropOverlay) => {
      const others = without(harnessTree(), name);
      if (dropOverlay) rmSync(overlay());
      rmSync(join(root(), name), { recursive: true });
      link(at("gone"), join(root(), name));
      expect(await command(name)).toBe(0);
      expect(readdirSync(root())).not.toContain(name);
      expect(harnessTree()).toEqual(others);
    });

    it.each([
      ["personal", remove],
      ["core", removeCore],
    ])("CONTROL: igris remove skill, %s: a skill that Igris did not add exits 1, and nothing changes", async (_label, command) => {
      const before = [store(), harnessTree()];
      expect(await command("mine")).toBe(1);
      expect(confirms).toBe(0); // nothing to confirm: its folders stay
      expect(errors).toContain("nothing was de-projected");
      expect([store(), harnessTree()]).toEqual(before);
    });

    it.skipIf(asRoot)("igris remove skill does not look into the skill folders for a skill that is not in the store", async () => {
      await whileLocked(at(".agents"), async () => {
        expect(await remove("ghost")).toBe(1);
      }, 0);
      expect(errors).toContain("nothing was de-projected");
    });

    it("CONTROL: igris remove skill --harness leaves the copies, as before (BR-126)", async () => {
      const before = harnessTree();
      expect(await remove("extra", { target: "claude" })).toBe(0);
      expect(harnessTree()).toEqual(before);
      expect(existsSync(join(vendored(), "extra"))).toBe(false);
    });

    // Fails without the fix only on a disk that ignores case.
    it.each([
      ["igris loadout unproject-skills", unproject],
      ["igris remove skill", remove],
    ])("%s leaves the user's own skill whose name has another case", async (_label, command) => {
      for (const path of copiesOf("extra")) unlinkOrRm(path);
      putSkill(at(".agents", "skills"), "Extra", "my own");
      link(at("src", "extra"), at(".claude", "skills", "Extra"));
      const before = harnessTree();
      expect(await command("extra")).toBe(0);
      expect(harnessTree()).toEqual(before);
    });

    const ignoresCase = existsSync(tmpdir().toUpperCase()); // the fenced HOME is there
    it.skipIf(!ignoresCase).each([
      ["the loadout skills", "extra", remove, vendored, overlay, 1],
      ["the checkout", "alpha", removeCore, checkoutSkills, undefined, 1],
      ["the loadout skills, with an overlay entry", "extra", remove, vendored, undefined, 0],
      ["the runtime core", "alpha", removeCore, (): string => coreSkills, undefined, 0],
    ])("igris remove skill leaves a skill in %s whose name has another case, on a disk that ignores case", async (_label, name, command, root, drop, code) => {
      const other = join(root(), name === "extra" ? "Extra" : "Alpha");
      if (drop) {
        rmSync(drop());
        rmSync(join(vendored(), "..", "origins.json")); // else the user's skill has a record of Igris
      }
      rmSync(join(root(), name), { recursive: true });
      put(join(other, "SKILL.md"), "another skill\n");
      const before = [store(), harnessTree()];
      expect(await command(name)).toBe(code);
      expect(readFileSync(join(other, "SKILL.md"), "utf-8")).toBe("another skill\n");
      if (code === 1) expect([store(), harnessTree()]).toEqual(before);
    });

    it.each([
      ["igris loadout unproject-skills", ".agents", unproject, true],
      ["igris loadout unproject-skills", ".claude", unproject, true],
      ["igris remove skill", ".agents", remove, false],
      ["igris remove skill", ".claude", remove, false],
    ])("%s refuses when ~/%s/skills is a link to the loadout skills, and works after the printed rm", async (_label, dir, command, stays) => {
      rmSync(at(dir, "skills"), { recursive: true });
      link(vendored(), at(dir, "skills"));
      const before = [store(), harnessTree()];
      expect(await command("extra")).toBe(1);
      expect([store(), harnessTree()]).toEqual(before);
      expect(confirms).toBe(0);
      expect(rmLine()).toBe(`rm '${at(dir, "skills")}'`);

      execFileSync("/bin/sh", ["-c", rmLine() ?? "false"]);
      expect(await command("extra")).toBe(0);
      expect(harnessTree()).toEqual(without(harnessTree(), "extra"));
      expect(existsSync(join(vendored(), "extra"))).toBe(stays);
    });

    it.each([["../x"], ["../skills/alpha"], ["alpha/templates"], [".."], ["."], [""], ["Alpha"], ["*"]])(
      "refuses the name '%s' and deletes nothing",
      async (name) => {
        for (const dir of [".agents", ".claude"]) putSkill(at(dir), "x");
        const before = harnessTree();
        expect(await unproject(name)).not.toBe(0);
        expect(() => removeSkillCopies(name)).toThrow(/must match/);
        expect(harnessTree()).toEqual(before);
      },
    );
  });
});
