/**
 * FR-212a: unit tests for the SKILLS DELEGATE module (cli/src/lib/skills-delegate.ts).
 *
 * Posture (constraint #2 + the brief's GATE): these are UNIT tests — the spawn
 * is spied (a `vi.fn()` injected via the `spawn` dep), not the real `skills`
 * CLI. The one exception is the BR-124/BR-125/BR-127 block (items 5, 8 and 9), which
 * runs the real tool in the fenced HOME: only that shows whether files are deleted. The binary resolver is likewise injected with a fake ABSOLUTE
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
 *   9. BR-127: a skill that Igris did not put there is moved aside before the
 *      tool runs, and an old copy of Igris is replaced without a word.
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
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { stripVTControlCharacters } from "node:util";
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
import { setVerbosity } from "../lib/log.js";
import { runLoadout } from "../verbs/loadout.js";
import { runRemove, type RemoveOptions } from "../verbs/remove.js";
import { removeCoreSkill } from "../verbs/remove-core.js";
import { fenceHome, type HomeFence } from "./home-fence.js";

/** BR-106 — the tier-H HOME fence for this file. */
let br106Fence: HomeFence;
let prevClaudeDir: string | undefined;

beforeEach(() => {
  br106Fence = fenceHome("igris-skills-delegate-home-"); // BR-106: HOME moves FIRST, and ARMED
  // It moves Claude's skill folder out of the fence (BR-124).
  prevClaudeDir = process.env.CLAUDE_CONFIG_DIR;
  delete process.env.CLAUDE_CONFIG_DIR;
});

afterEach(() => {
  if (prevClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = prevClaudeDir;
  br106Fence.release(); // BR-106: restores HOME / IGRIS_BRAIN_DIR by key
});

/** Write `path`, and the folders above it. */
function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function putSkill(root: string, name: string, text = name): void {
  put(join(root, name, "SKILL.md"), `---\nname: ${name}\ndescription: Skill ${name}\n---\n${text}\n`);
}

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

/** What the tool prints when it copied all it found. */
const COPIED = "◇  Found 2 skills\n◇  Installed 2 skills ───╮\n│  ✓ a (copied)";

describe("skills-delegate — projectSkillsViaTool (spawn spied, never real)", () => {
  it("invokes the LOCAL binary (argv[0]) — NEVER a bare 'npx'", () => {
    const spawn = fakeSpawn({ status: 0, stdout: COPIED });
    const result = projectSkillsViaTool(
      { source: "/abs/.igris/core/skills" },
      { resolveBinary: () => FAKE_BIN, spawn },
    );
    // The spy was called with the resolved LOCAL binary + the verified argv.
    expect(spawn).toHaveBeenCalledTimes(2); // the trial and the copy (BR-127)
    const callArgs = (spawn as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(callArgs[0]).toBe(FAKE_BIN);
    expect(callArgs[0]).not.toBe("npx");
    expect(callArgs[1][0]).toBe("add");
    // The trial is for one agent, the copy for all.
    const [trialArgv, argv] = (spawn as unknown as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[1] as string[]);
    const agents = skillAgentIds();
    expect(argv).toEqual(["add", "/abs/.igris/core/skills", "-g", "-a", ...agents, "-y"]);
    expect(trialArgv).toEqual(["add", "/abs/.igris/core/skills", "-g", "-a", agents[0], "-y"]);
    // The verdict echoes the FULL argv (binary + args) for diagnostics.
    expect(result.argv[0]).toBe(FAKE_BIN);
    expect(result.argv).not.toContain("npx");
  });

  it("parses a clean exit (status 0) as ok:true", () => {
    const spawn = fakeSpawn({ status: 0, stdout: COPIED });
    const result = projectSkillsViaTool(
      { source: "/abs/skills", harnesses: ["claude-code"] },
      { resolveBinary: () => FAKE_BIN, spawn },
    );
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(COPIED);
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
    expect(spawn).toHaveBeenCalledTimes(1); // no copy after a trial that failed (BR-127)
  });

  const PART = "◇  Found 3 skills\n◇  Installed 2 skills ───╮\n│  ✓ a (copied)";
  const FAILED = "■  Failed to install 1\n│    ✗ a → Codex: ENOSPC: no space left on device";
  it.each([
    ["none was copied", `◇  Found 1 skill\n${FAILED}`, "✗ a → Codex: ENOSPC: no space left on device\n"],
    ["one was not copied", `${PART}\n${FAILED}`, "✗ a → Codex: ENOSPC: no space left on device\n"],
    ["one was not copied, on a Linux console", PART.replaceAll("◇", "o"), "o  Found 3 skills\n"],
    ["one was not copied, and the end of the output with the failures is lost", PART, "◇  Found 3 skills\n"],
    ["one was not copied, of a number that starts with the same digit", PART.replace("3", "20"), "◇  Found 20 skills\n"],
    ["text that is not known", "2 skills copied", "2 skills copied\n"],
    ["the number found is only in a path and a description", COPIED.replace("◇  Found 2 skills", "◇  Source: /x/Found 2 skills\n│  Found 2 skills"), "◇  Source: /x/Found 2 skills\n"],
  ])("a trial that did not copy all stops before the copy: %s (BR-127)", (_label, stdout, shown) => {
    const spawn = fakeSpawn({ status: 0, stdout });
    expect(() => projectSkillsViaTool({ source: "/abs/skills" }, { resolveBinary: () => FAKE_BIN, spawn })).toThrow(
      `stopped before any skill of /abs/skills was copied: the \`skills\` tool could not copy every skill to a temporary folder in ${tmpdir()}:\n  ${shown}`,
    );
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("CONTROL: the spinner in the line of the number, as on a busy machine, does not stop the copy (BR-127)", () => {
    const spawn = fakeSpawn({ status: 0, stdout: `◒  Discovering skills\x1b[999D\x1b[J${COPIED}` });
    expect(projectSkillsViaTool({ source: "/abs/skills" }, { resolveBinary: () => FAKE_BIN, spawn }).ok).toBe(true);
    expect(spawn).toHaveBeenCalledTimes(2);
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
    const spawn = fakeSpawn({ status: 0, stdout: COPIED });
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

  beforeEach(() => {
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
describe("the skill folders (BR-124, BR-125, BR-127; real tool)", () => {
  let core: string;
  let coreSkills: string;
  const at = (...parts: string[]): string => join(homedir(), ...parts);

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
        if (st.isDirectory()) return `${rel}/`;
        return st.isFile() ? `${rel}: ${readFileSync(path, "utf-8")}` : `${rel} is no file`;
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
  const STOPPED = "stopped before this step copied or removed a skill: a skill folder leads to a folder that Igris copies skills from";
  /** `path` with its links resolved, as the refusal prints it. */
  const real = (path: string): string => realpathSync.native(path);
  /** Run `action` while `dir` has `mode`: 0o555 stops a change in it, 0 also a look into it. */
  async function whileLocked(dir: string, action: () => Promise<void>, mode = 0o555): Promise<void> {
    chmodSync(dir, mode);
    try {
      await action();
    } finally {
      chmodSync(dir, 0o755);
    }
  }
  const asRoot = process.getuid?.() === 0; // permissions do not stop root
  const ignoresCase = existsSync(tmpdir().toUpperCase()); // the fenced HOME is there
  const rmLine = (): string | undefined => /^ *(rm .*)$/m.exec(errors)?.[1];

  beforeEach(() => {
    core = join(br106Fence.brainDir, "core");
    coreSkills = join(core, "skills");
    for (const name of ["alpha", "beta"]) {
      putSkill(coreSkills, name);
      put(join(coreSkills, name, "templates", "a.md"), `${name} template\n`);
    }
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

    const store = (): unknown => [tree(br106Fence.brainDir), tree(at("checkout"))];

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

  // BR-127: the tool deletes `<root>/<name>` before it copies. What Igris did
  // not put there is moved aside first; what it did put there is not.
  describe("a skill that Igris did not put there", () => {
    const recordFile = (): string => join(br106Fence.brainDir, ".skill-files");
    const DIRS = [".agents", ".claude", "other", "elsewhere"];
    /** Everything in the harness folders. */
    const harnessTree = (): string[] =>
      DIRS.filter((dir) => existsSync(at(dir))).flatMap((dir) => tree(at(dir)).map((line) => `${dir}/${line}`));
    /** The same without the skill `name` and without what was moved aside. */
    const others = (name: string): string[] =>
      harnessTree().filter((line) => !new RegExp(`skills\\.before-igris|/skills/${name}(/|:| |$)`, "i").test(line));

    /** What `path` itself is: a link, a file, or a folder with all it holds. */
    function entry(path: string): unknown {
      const st = lstatSync(path);
      if (st.isSymbolicLink()) return `-> ${readlinkSync(path)}`;
      if (st.isDirectory()) return tree(path);
      return st.isFile() ? readFileSync(path, "utf-8") : "no file";
    }

    /** What was moved aside from the skill folder `root`. */
    function kept(root: string): string[] {
      const dir = `${existsSync(root) ? real(root) : root}.before-igris`;
      return existsSync(dir) ? readdirSync(dir).map((name) => join(dir, name)) : [];
    }

    const quote = (path: string): string => `'${path.replaceAll("'", "'\\''")}'`;
    /** The notice, with its text written out here a second time. */
    function notice(place: Place, keptPath: string): string {
      const name = basename(place.path);
      const root = dirname(place.path);
      const newName = place.newName ?? `my-${name}`;
      const relink = place.linkedFrom
        ? ` && ln -s ${quote(join(root, newName))} ${quote(join(place.linkedFrom, newName))}`
        : "";
      return [
        `Your skill in ${place.path} was moved, not deleted, to make room for Igris's own '${name}': ${place.reason}.`,
        `  It is now: ${keptPath}`,
        `  To use it again, give it another name. Run this, then set \`name: ${newName}\` in its SKILL.md:`,
        `    mv ${quote(keptPath)} ${quote(join(root, newName))}${relink}`,
        "",
      ].join("\n");
    }

    interface Place {
      path: string;
      reason: string;
      /** The other root, when it held a link to `path`. */
      linkedFrom?: string;
      /** The name in the command, when `my-<name>` is taken. */
      newName?: string;
    }

    /**
     * Run the copy. Every place must be moved aside as it was, named in one
     * notice, and replaced; everything else must stay. A second run is silent.
     */
    async function expectMoved(places: Place[], source = coreSkills): Promise<void> {
      const name = basename(places[0].path);
      const before = places.map((place) => entry(place.path));
      const rest = others(name);
      const sourceTree = tree(source);
      const alreadyKept = new Set(places.flatMap(({ path }) => kept(dirname(path))));

      expect(await project(source)).toBe(0);
      const keptPaths = places.map(({ path }) => {
        const found = kept(dirname(path)).filter((p) => !alreadyKept.has(p));
        expect(found).toHaveLength(1);
        expect(basename(found[0]).slice(name.length)).toMatch(/^\.\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/);
        return found[0];
      });
      expect(keptPaths.map(entry)).toEqual(before);
      // The notices are the last output: check_harness_drift.sh reads them there.
      expect(output.slice(output.indexOf("Your skill in "))).toBe(
        places.map((place, i) => notice(place, keptPaths[i])).join(""),
      );
      expect(compareSkillCopies(source, readSkills(source))).toEqual([]);
      expect(tree(source)).toEqual(sourceTree);
      const added = (line: string): boolean => readSkillNames(source).some((n) => new RegExp(`/skills/${n}(/| |$)`).test(line));
      expect(others(name).filter((line) => !added(line))).toEqual(rest.filter((line) => !added(line)));

      const after = harnessTree();
      expect(await project(source)).toBe(0);
      expect(output).not.toContain("Your skill in");
      expect(harnessTree()).toEqual(after);
    }
    const readSkillNames = (source: string): string[] => [...readSkills(source).keys()];

    /** Run the copy: nothing is moved, no notice, and every copy is the source's, unless `compare` is false. */
    async function expectSilent(source = coreSkills, compare = true): Promise<void> {
      const sourceTree = tree(source);
      expect(await project(source)).toBe(0);
      expect(output).not.toContain("Your skill in");
      for (const dir of DIRS) expect(kept(at(dir, "skills"))).toEqual([]);
      if (compare) expect(compareSkillCopies(source, readSkills(source))).toEqual([]);
      expect(tree(source)).toEqual(sourceTree);
      expect(entry(at(".agents", "skills", "mine"))).toEqual(mine);
    }

    const shared = (...parts: string[]): string => at(".agents", "skills", ...parts);
    const claude = (...parts: string[]): string => at(".claude", "skills", ...parts);
    const mineReason = (name = "alpha"): string => `${name}/SKILL.md is not from Igris or was changed`;

    let mine: unknown;
    let prevTmp: string | undefined;
    beforeEach(() => {
      prevTmp = process.env.TMPDIR;
      process.env.TMPDIR = at("tmp"); // where the trial copy goes
      mkdirSync(at("tmp"));
      for (const root of [shared(), claude()]) putSkill(root, "mine", "my own");
      mine = entry(shared("mine"));
      // For the entries of the user that are links.
      putSkill(at("elsewhere"), "alpha", "my own, elsewhere");
    });

    afterEach(() => {
      const left = readdirSync(at("tmp")).filter((name) => name !== "node-compile-cache");
      if (prevTmp === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = prevTmp;
      expect(left).toEqual([]); // after a copy, a failed trial, a stop and a throw
    });

    it.each<[string, () => void, () => Place[]]>([
      ["a folder in ~/.agents/skills", () => putSkill(shared(), "alpha", "my own"),
        () => [{ path: shared("alpha"), reason: mineReason() }]],
      ["a folder in ~/.claude/skills", () => putSkill(claude(), "alpha", "my own"),
        () => [{ path: claude("alpha"), reason: mineReason() }]],
      ["a folder in both", () => { putSkill(shared(), "alpha", "my own"); putSkill(claude(), "alpha", "my other"); },
        () => [{ path: shared("alpha"), reason: mineReason() }, { path: claude("alpha"), reason: mineReason() }]],
      ["a folder in ~/.agents/skills with a Claude link to it",
        () => { putSkill(shared(), "alpha", "my own"); link("../../.agents/skills/alpha", claude("alpha")); },
        () => [{ path: shared("alpha"), reason: mineReason(), linkedFrom: claude() }]],
      ["a folder in ~/.claude/skills with a link to it",
        () => { putSkill(claude(), "alpha", "my own"); link(claude("alpha"), shared("alpha")); },
        () => [{ path: claude("alpha"), reason: mineReason(), linkedFrom: shared() }]],
      ["a link to a folder elsewhere", () => link("../../elsewhere/alpha", shared("alpha")),
        () => [{ path: shared("alpha"), reason: "it is a link to ../../elsewhere/alpha, which Igris did not make" }]],
      ["a dangling link", () => link(at("gone"), claude("alpha")),
        () => [{ path: claude("alpha"), reason: `it is a link to ${at("gone")}, which Igris did not make` }]],
      ["a link to another skill in the same folder", () => link("mine", shared("alpha")),
        () => [{ path: shared("alpha"), reason: "it is a link to mine, which Igris did not make" }]],
      ["a link to a loadout skill with another name", () => {
        putSkill(join(loadoutSkills(), "finder"), "finder");
        link(join(loadoutSkills(), "finder", "finder"), claude("alpha"));
      }, () => [{ path: claude("alpha"), reason: `it is a link to ${join(loadoutSkills(), "finder", "finder")}, which Igris did not make` }]],
      ["a link to a core skill with another name", () => link(join(coreSkills, "beta"), claude("alpha")),
        () => [{ path: claude("alpha"), reason: `it is a link to ${join(coreSkills, "beta")}, which Igris did not make` }]],
      ["a folder in ~/.agents/skills, with a Claude link of that name to somewhere else",
        () => { putSkill(shared(), "alpha", "my own"); link("../../elsewhere/alpha", claude("alpha")); },
        () => [{ path: shared("alpha"), reason: mineReason() },
          { path: claude("alpha"), reason: "it is a link to ../../elsewhere/alpha, which Igris did not make" }]],
      ["a plain file", () => put(shared("alpha"), "my notes\n"),
        () => [{ path: shared("alpha"), reason: "alpha is not from Igris or was changed" }]],
    ])("%s is moved aside, and named with a command that brings it back", async (_label, arrange, places) => {
      arrange();
      await expectMoved(places());
    });

    it.each<[string, () => void, string]>([
      ["a changed file", () => put(shared("alpha", "templates", "a.md"), "my text\n"), "templates/a.md"],
      ["an added file", () => put(shared("alpha", "notes.md"), "my notes\n"), "notes.md"],
      ["a renamed file", () => renameSync(shared("alpha", "templates", "a.md"), shared("alpha", "templates", "b.md")), "templates/b.md"],
      ["an empty file", () => put(shared("alpha", "todo"), ""), "todo"],
      ["a metadata.json, which the tool never copies", () => put(shared("alpha", "metadata.json"), "{}\n"), "metadata.json"],
      ["a .git", () => put(shared("alpha", ".git", "HEAD"), "ref: refs/heads/main\n"), ".git/HEAD"],
      ["notes in __pycache__", () => put(shared("alpha", "__pycache__", "notes.md"), "my notes\n"), "__pycache__/notes.md"],
      ["a .pyc outside __pycache__", () => put(shared("alpha", "tool.pyc"), "x"), "tool.pyc"],
      ["a file whose name ends in .DS_Store", () => put(shared("alpha", "x.DS_Store"), "x"), "x.DS_Store"],
      ["a .pyc in a folder whose name ends in __pycache__", () => put(shared("alpha", "x__pycache__", "y.pyc"), "x"), "x__pycache__/y.pyc"],
      ["a link in the place of a file, to the same text", () => {
        rmSync(shared("alpha", "templates", "a.md"));
        link(join(coreSkills, "alpha", "templates", "a.md"), shared("alpha", "templates", "a.md"));
      }, "templates/a.md"],
    ])("a copy of Igris with %s is moved aside as a whole", async (_label, change, file) => {
      expect(await project()).toBe(0);
      change();
      await expectMoved([{ path: shared("alpha"), reason: `alpha/${file} is not from Igris or was changed`, linkedFrom: claude() }]);
    });

    it("a FIFO is moved aside and not opened", { timeout: 60_000 }, async () => {
      mkdirSync(shared("alpha"));
      execFileSync("mkfifo", [shared("alpha", "pipe")]);
      // Opening it would wait for a writer. This one ends such a wait, so the test can fail.
      const writer = spawn("sh", ["-c", `sleep 25; : > '${shared("alpha", "pipe")}'`], { stdio: "ignore" });
      const start = Date.now();
      try {
        await expectMoved([{ path: shared("alpha"), reason: "alpha/pipe is not from Igris or was changed" }]);
        expect(Date.now() - start).toBeLessThan(20_000);
      } finally {
        writer.kill();
      }
    });

    it.skipIf(asRoot).each([
      ["a file cannot be read", ["alpha", "SKILL.md"], 0, "alpha/SKILL.md cannot be read (EACCES)"],
      ["the folder cannot be listed", ["alpha"], 0o300, "alpha cannot be read (EACCES)"],
    ])("when %s the skill is moved aside", async (_label, path, mode, reason) => {
      putSkill(shared(), "alpha", "my own");
      const before = entry(shared("alpha"));
      try {
        chmodSync(shared(...path), mode);
        expect(await project()).toBe(0);
        expect(output).toContain(notice({ path: shared("alpha"), reason }, kept(shared())[0]));
      } finally {
        execFileSync("chmod", ["-R", "u+rwX", homedir()]);
      }
      expect(kept(shared()).map(entry)).toEqual([before]);
      expect(compareSkillCopies(coreSkills, readSkills(coreSkills))).toEqual([]);
    });

    it.each<[string, () => string]>([
      ["CLAUDE_CONFIG_DIR is set", () => {
        process.env.CLAUDE_CONFIG_DIR = at("other");
        return at("other", "skills");
      }],
      ["~/.claude/skills is a link to another folder", () => {
        rmSync(claude(), { recursive: true });
        mkdirSync(at("other", "skills"), { recursive: true });
        link(at("other", "skills"), claude());
        return claude();
      }],
    ])("a folder in Claude's root is moved beside the real folder when %s", async (_label, arrange) => {
      const root = arrange();
      putSkill(root, "alpha", "my own");
      await expectMoved([{ path: join(root, "alpha"), reason: mineReason() }]);
      expect(dirname(kept(root)[0])).toBe(`${real(at("other", "skills"))}.before-igris`);
    });

    it("both roots are one folder: the skill is moved once", async () => {
      rmSync(claude(), { recursive: true });
      link(shared(), claude());
      putSkill(shared(), "alpha", "my own");
      expect(await project()).toBe(0);
      expect(output.match(/Your skill in/g)).toHaveLength(1);
      expect(kept(shared())).toHaveLength(1);
    });

    it("a loadout skill with the name of the user's own folder", async () => {
      putSkill(join(loadoutSkills(), "extra"), "extra");
      putSkill(shared(), "extra", "my own");
      await expectMoved([{ path: shared("extra"), reason: mineReason("extra") }], join(loadoutSkills(), "extra"));
    });

    it("the tool writes to the name in SKILL.md, so the folder of that name is moved aside", async () => {
      putSkill(at("src"), "search");
      renameSync(at("src", "search"), at("src", "foo"));
      putSkill(shared(), "search", "my own");
      const before = entry(shared("search"));
      expect(await project(at("src"))).toBe(0);
      expect(output).toContain(notice({ path: shared("search"), reason: mineReason("search") }, kept(shared())[0]));
      expect(kept(shared()).map(entry)).toEqual([before]);
      expect(entry(shared("search"))).toEqual(tree(at("src", "foo")));
    });

    it.each<[string, () => void]>([
      ["deeper in the source", () => { putSkill(at("src"), "gamma"); putSkill(at("src", "skills"), "other"); }],
      ["in the source itself", () => { putSkill(at("tmp-src"), "other"); renameSync(at("tmp-src", "other"), at("src")); }],
    ])("a skill %s is copied too, and the user's skill of that name is moved aside", async (_label, arrange) => {
      arrange();
      putSkill(shared(), "other", "my own");
      const before = entry(shared("other"));
      expect(await project(at("src"))).toBe(0);
      expect(output).toContain(notice({ path: shared("other"), reason: mineReason("other") }, kept(shared())[0]));
      expect(kept(shared()).map(entry)).toEqual([before]);
      expect(readFileSync(shared("other", "SKILL.md"), "utf-8")).toContain("description: Skill other\n---\nother\n");
    });

    it.each([
      ["no description", "name: skipped"],
      ["invalid YAML", "name: skipped\ndescription: Use when: x"],
      ["a name that is a number", "name: 123\ndescription: d"],
    ])("a skill that the tool skips, with %s: the user's folder of that name stays", async (_label, frontmatter) => {
      put(join(coreSkills, "skipped", "SKILL.md"), `---\n${frontmatter}\n---\nx\n`);
      for (const name of ["skipped", "123"]) putSkill(shared(), name, "my own");
      const before = [entry(shared("skipped")), entry(shared("123"))];
      expect(await project()).toBe(0);
      expect(output).not.toContain("Your skill in");
      expect([entry(shared("skipped")), entry(shared("123"))]).toEqual(before);
      expect(entry(shared("alpha"))).toEqual(tree(join(coreSkills, "alpha")));
    });

    it("a broken link in one source skill: all are copied, and the user's folder of either name is moved aside", async () => {
      for (const name of ["alpha", "beta"]) putSkill(shared(), name, "my own");
      link("nowhere", join(coreSkills, "beta", "x"));
      expect(await project()).toBe(0);
      expect(output.match(/Your skill in/g)).toHaveLength(2);
      expect(kept(shared())).toHaveLength(2);
      expect(entry(shared("alpha"))).toEqual(tree(join(coreSkills, "alpha")));
    });

    it.each<[string, () => void, string]>([
      ["in the same folder", () => putSkill(shared(), "my-alpha", "another of mine"), "my-alpha-2"],
      ["in the other folder", () => putSkill(claude(), "my-alpha", "another of mine"), "my-alpha-2"],
      ["by a dangling link", () => link(at("gone"), shared("my-alpha")), "my-alpha-2"],
      ["twice", () => { putSkill(shared(), "my-alpha", "mine"); putSkill(claude(), "my-alpha-2", "mine"); }, "my-alpha-3"],
      ["by a skill that Igris copies now", () => putSkill(coreSkills, "my-alpha"), "my-alpha-2"],
    ])("`my-<name>` is taken %s: the printed command uses the next name", async (_label, arrange, newName) => {
      arrange();
      putSkill(shared(), "alpha", "my own");
      link("../../.agents/skills/alpha", claude("alpha"));
      const before = entry(shared("alpha"));
      const rest = others("alpha");
      await expectMoved([{ path: shared("alpha"), reason: mineReason(), linkedFrom: claude(), newName }]);
      // `output` is that of the second run: take the command from the text above.
      const command = notice({ path: shared("alpha"), reason: "", linkedFrom: claude(), newName }, kept(shared())[0]);
      execFileSync("/bin/sh", ["-c", /^ {4}(mv .*)$/m.exec(command)?.[1] ?? "false"]);
      expect(entry(shared(newName))).toEqual(before);
      expect(entry(claude(newName))).toBe(`-> ${shared(newName)}`);
      expect(harnessTree()).toEqual(expect.arrayContaining(rest));
    });

    it.skipIf(!ignoresCase)("`Alpha` is moved aside for `alpha`, on a disk that ignores case", async () => {
      putSkill(shared(), "Alpha", "my own");
      await expectMoved([{ path: shared("alpha"), reason: mineReason() }]);
      expect(readdirSync(shared())).toContain("alpha");
    });

    it.skipIf(!ignoresCase)("`Alpha` with a Claude link to it is moved once, and the command makes a link to it", async () => {
      putSkill(shared(), "Alpha", "my own");
      link("../../.agents/skills/Alpha", claude("Alpha"));
      const before = entry(shared("Alpha"));
      await expectMoved([{ path: shared("alpha"), reason: mineReason(), linkedFrom: claude() }]);
      const command = notice({ path: shared("alpha"), reason: "", linkedFrom: claude() }, kept(shared())[0]);
      execFileSync("/bin/sh", ["-c", /^ {4}(mv .*)$/m.exec(command)?.[1] ?? "false"]);
      expect(tree(real(claude("my-alpha")))).toEqual(before);
    });

    it.skipIf(ignoresCase)("`Alpha` stays beside `alpha`, on a disk that tells them apart", async () => {
      putSkill(shared(), "Alpha", "my own");
      const before = entry(shared("Alpha"));
      await expectSilent();
      expect(entry(shared("Alpha"))).toEqual(before);
    });

    it("an old copy of a personal skill without a record is moved aside once when its source changed", async () => {
      await project();
      unlinkSync(recordFile());
      putSkill(coreSkills, "alpha", "a new text");
      await expectMoved([{ path: shared("alpha"), reason: mineReason(), linkedFrom: claude() }]);
    });

    it.each<[string, () => string]>([
      ["a folder", () => shared()],
      ["a folder with a Claude link to it", () => { link(shared("alpha"), claude("alpha")); return shared(); }],
      ["a folder below a path with a quote", () => (process.env.CLAUDE_CONFIG_DIR = at("it's other")) + "/skills"],
    ])("the printed command brings back %s, and later runs leave it alone", async (_label, arrange) => {
      const root = arrange();
      putSkill(root, "alpha", "my own");
      const before = entry(join(root, "alpha"));
      expect(await project()).toBe(0);
      const command = /^ {4}(mv .*)$/m.exec(output)?.[1];
      execFileSync("/bin/sh", ["-c", command ?? "false"]);
      expect(entry(join(root, "my-alpha"))).toEqual(before);
      if (command?.includes("ln -s")) expect(entry(claude("my-alpha"))).toBe(`-> ${shared("my-alpha")}`);
      expect(await project()).toBe(0);
      expect(output).not.toContain("Your skill in");
      expect(entry(join(root, "my-alpha"))).toEqual(before);
    });

    it("--quiet prints the notice too", async () => {
      putSkill(shared(), "alpha", "my own");
      setVerbosity("quiet");
      try {
        expect(await project()).toBe(0);
      } finally {
        setVerbosity("default");
      }
      expect(output).toBe(notice({ path: shared("alpha"), reason: mineReason() }, kept(shared())[0]));
    });

    describe("CONTROL: what Igris did put there is replaced without a word", () => {
      it("no entry, then its own copy; the record does not grow", async () => {
        await expectSilent();
        const record = readFileSync(recordFile(), "utf-8");
        const lines = record.trim().split("\n");
        expect(lines).toHaveLength(4); // two files of two skills
        expect(new Set(lines).size).toBe(4);
        await expectSilent();
        expect(readFileSync(recordFile(), "utf-8")).toBe(record);
      });

      it("an old copy with a file that was removed, one that was renamed and one that changed since", async () => {
        put(join(coreSkills, "alpha", "gone.md"), "gone\n");
        put(join(coreSkills, "alpha", "old-name.md"), "text\n");
        await expectSilent();
        rmSync(join(coreSkills, "alpha", "gone.md"));
        renameSync(join(coreSkills, "alpha", "old-name.md"), join(coreSkills, "alpha", "new-name.md"));
        putSkill(coreSkills, "alpha", "a new text");
        await expectSilent();
      });

      it("a copy of a core skill that 7.0.0 made, with no record", async () => {
        putSkill(coreSkills, "ground", "the text of today");
        for (const root of [shared(), claude()]) {
          cpSync(join(__dirname, "../../../test/fixtures/br127/ground-v7.0.0"), join(root, "ground"), { recursive: true });
        }
        expect(existsSync(recordFile())).toBe(false);
        await expectSilent();
      });

      it("a copy of a personal skill with no record, when its source is the same", async () => {
        putSkill(join(loadoutSkills(), "extra"), "extra");
        for (const root of [shared(), claude()]) cpSync(join(loadoutSkills(), "extra"), root, { recursive: true });
        await expectSilent(join(loadoutSkills(), "extra"));
      });

      it.each<[string, () => string]>([
        ["the core", () => join(coreSkills, "alpha")],
        ["the core, dangling", () => {
          rmSync(join(coreSkills, "alpha"), { recursive: true });
          return join(coreSkills, "alpha");
        }],
        ["the loadout", () => join(loadoutSkills(), "alpha", "alpha")],
        ["the loadout, dangling", () => join(loadoutSkills(), "gone", "alpha")],
      ])("a link to the skill of the same name in %s", async (_label, target) => {
        putSkill(join(loadoutSkills(), "alpha"), "alpha", "my loadout skill");
        putSkill(at("src"), "alpha", "from another source");
        const path = target();
        for (const root of [shared(), claude()]) link(path, join(root, "alpha"));
        const before = [tree(loadoutSkills()), tree(coreSkills)];
        await expectSilent(at("src"));
        expect([tree(loadoutSkills()), tree(coreSkills)]).toEqual(before);
      });

      it("a source skill with a `.git` file, and with a linked folder that holds names the tool leaves out elsewhere", async () => {
        put(join(coreSkills, "alpha", ".git"), "gitdir: ../../.git/modules/alpha\n");
        put(at("elsewhere", "ref", "metadata.json"), "{}\n");
        put(at("elsewhere", "ref", "__pycache__", "x.txt"), "x\n");
        link(at("elsewhere", "ref"), join(coreSkills, "alpha", "ref"));
        await expectSilent();
        expect(readFileSync(shared("alpha", ".git"), "utf-8")).toContain("gitdir");
        expect(readFileSync(shared("alpha", "ref", "metadata.json"), "utf-8")).toBe("{}\n");
        await expectSilent();
        await expectSilent();
      });

      it.skipIf(asRoot)("a source skill with a link to a read-only folder", async () => {
        put(at("elsewhere", "ref", "a.md"), "a\n");
        link(at("elsewhere", "ref"), join(coreSkills, "alpha", "ref"));
        await whileLocked(at("elsewhere", "ref"), async () => {
          // The tool copies a skill again for each agent. Over a read-only folder that fails,
          // and it can lose a file beside the folder (BR-132): the copies are not compared.
          await expectSilent(coreSkills, false);
        });
        execFileSync("chmod", ["-R", "u+w", shared()]);
      });

      it("an old copy when the last line of the record was cut off", async () => {
        await expectSilent();
        writeFileSync(recordFile(), readFileSync(recordFile(), "utf-8").slice(0, -5));
        await expectSilent();
        for (const name of ["alpha", "beta"]) {
          putSkill(coreSkills, name, "a new text");
          put(join(coreSkills, name, "templates", "a.md"), "a new text\n");
        }
        await expectSilent();
      });

      it("a copy with files that the system adds, and an empty folder", async () => {
        await expectSilent();
        put(shared("alpha", ".DS_Store"), "x");
        put(shared("alpha", "templates", ".DS_Store"), "y");
        put(shared("alpha", "__pycache__", "tool.cpython-312.pyc"), "z");
        rmSync(shared("beta"), { recursive: true });
        mkdirSync(shared("beta"));
        await expectSilent();
      });
    });

    describe("when it stops", () => {
      const stopped = (path: string, cause: string): string =>
        `error: loadout project-skills: stopped before any skill of ${coreSkills} was copied: ${path} may be your own skill, and it could not be moved out of the way: ${cause}\n` +
        "  For this source, no skill was deleted. Repair the cause, or move it yourself, then copy the skills again.\n";

      it.skipIf(asRoot)("a skill that cannot be moved: exits 1, copies nothing, and names what it did move", async () => {
        putSkill(shared(), "alpha", "my own");
        putSkill(claude(), "alpha", "my other");
        const before = [entry(shared("alpha")), entry(claude("alpha"))];
        const rest = others("alpha");
        await whileLocked(at(".claude"), async () => {
          for (const moved of [1, 0]) { // the second run stops in the same way
            expect(await project()).toBe(1);
            const cause = `EACCES: permission denied, mkdir '${real(claude())}.before-igris'`;
            const place = { path: shared("alpha"), reason: mineReason() };
            expect(errors).toBe(stopped(claude("alpha"), cause) + (moved ? notice(place, kept(shared())[0]) : ""));
            expect(entry(claude("alpha"))).toEqual(before[1]);
            expect(kept(shared()).map(entry)).toEqual([before[0]]);
            expect(others("alpha")).toEqual(rest); // beta was not copied
            expect(readdirSync(shared())).not.toContain("alpha");
          }
        });
        await expectMoved([{ path: claude("alpha"), reason: mineReason() }]);
      });

      it.skipIf(asRoot)("a skill folder that cannot be searched: exits 1 and changes nothing", async () => {
        putSkill(shared(), "alpha", "my own");
        const before = harnessTree();
        await whileLocked(at(".claude"), async () => {
          expect(await project()).toBe(1);
        }, 0);
        expect(errors).toContain("may be your own skill, and it could not be moved out of the way: EACCES");
        expect(harnessTree()).toEqual(before);
      });

      it("the tool cannot run at all: exits 1 with its error, and moves and records nothing", async () => {
        putSkill(shared(), "alpha", "my own");
        const before = harnessTree();
        const path = process.env.PATH;
        process.env.PATH = at("empty"); // the tool's `env node` fails
        try {
          expect(await project()).toBe(1);
        } finally {
          process.env.PATH = path;
        }
        expect(errors).toContain("'skills add' exited 127");
        expect(output).toBe("");
        expect(harnessTree()).toEqual(before);
        expect(existsSync(recordFile())).toBe(false);
      });

      /** The tool exits 0 when a copy fails, so the exit code of the trial does not show it. */
      async function expectStoppedByTrial(cause: RegExp, spawnFn: typeof spawnSync = spawnSync): Promise<void> {
        for (const root of [shared(), claude()]) for (const name of ["alpha", "beta"]) putSkill(root, name, "my own");
        const before = harnessTree();
        expect(await run({
          action: "project-skills",
          source: coreSkills,
          projectSkillsFn: (args) => projectSkillsViaTool(args, { spawn: spawnFn }),
        })).toBe(1);
        const [first, failure, ...rest] = errors.split("\n");
        expect(first).toBe(
          `error: loadout project-skills: stopped before any skill of ${coreSkills} was copied: the \`skills\` tool could not copy every skill ` +
            `to a temporary folder in ${at("tmp")}:`,
        );
        expect(failure).toMatch(cause);
        expect(rest).toEqual(["  For this source, no skill was moved, copied or deleted. Repair the cause, then copy the skills again.", ""]);
        expect(output).toBe("");
        expect(harnessTree()).toEqual(before);
        expect(existsSync(recordFile())).toBe(false);
      }

      it.skipIf(asRoot)("the trial cannot make the folder of one skill: exits 1, and moves, deletes and records nothing", async () => {
        // Only the trial fails: beta has its folder there, and no other can be made.
        const failFirst = vi.fn(spawnSync as never).mockImplementationOnce(((bin: string, argv: string[], options: { env: NodeJS.ProcessEnv }) => {
          const root = join(options.env.CLAUDE_CONFIG_DIR!, "skills");
          mkdirSync(join(root, "beta"), { recursive: true });
          chmodSync(root, 0o555);
          return spawnSync(bin, argv, options);
        }) as never);
        await expectStoppedByTrial(/^ {2}✗ alpha → .*: EACCES: permission denied, mkdir '/, failFirst as unknown as typeof spawnSync);
      });

      it.skipIf(asRoot)("a file that cannot be read in one source skill: the same, and the same command works after the repair", async () => {
        put(join(coreSkills, "beta", "x"), "x");
        chmodSync(join(coreSkills, "beta", "x"), 0);
        await expectStoppedByTrial(/^ {2}✗ beta → .*: EACCES: permission denied, copyfile '.*\/core\/skills\/beta\/x' -> '/);
        chmodSync(join(coreSkills, "beta", "x"), 0o644);
        expect(await project()).toBe(0);
        expect(output.match(/Your skill in/g)).toHaveLength(4);
      });

      it.each([
        ["a Linux console, where the tool prints ASCII", { TERM: "linux" }],
        ["CI, where the tool prints colors", { CI: "true", FORCE_COLOR: "1", TERM: "xterm-256color" }],
      ])("CONTROL: a trial that copied all goes on in %s", async (_label, env) => {
        for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
        try {
          await expectSilent();
        } finally {
          vi.unstubAllEnvs();
        }
      });

      it.each<[string, () => [tmp: string, source: string]]>([
        ["the temporary folder is a link", () => {
          symlinkSync(join(coreSkills, "alpha", "tmp"), at("a-link"));
          return [at("a-link"), coreSkills];
        }],
        ["the source is a link", () => {
          symlinkSync(coreSkills, at("a-link"));
          return [join(coreSkills, "alpha", "tmp"), at("a-link")];
        }],
        ["a folder in the source is a link", () => {
          mkdirSync(at("src"));
          symlinkSync(coreSkills, at("src", "skills"));
          return [at("src", "skills", "alpha", "tmp"), at("src")];
        }],
        ["its name starts with two dots", () => {
          mkdirSync(join(coreSkills, "alpha", "..t"));
          return [join(coreSkills, "alpha", "..t"), join(coreSkills, "alpha")];
        }],
      ])("the temporary folder is in a source skill, %s: exits 1 and changes nothing", async (_label, make) => {
        putSkill(shared(), "alpha", "my own");
        const before = harnessTree();
        mkdirSync(join(coreSkills, "alpha", "tmp"));
        const [tmp, source] = make();
        process.env.TMPDIR = tmp;
        try {
          expect(await project(source)).toBe(1);
          expect(readdirSync(tmp)).toEqual([]);
        } finally {
          process.env.TMPDIR = at("tmp");
        }
        expect(errors).toBe(
          `error: loadout project-skills: stopped before any skill of ${source} was copied: the temporary folder ${tmp} is in it.\n` +
            "  Set TMPDIR to a folder outside it, then copy the skills again.\n",
        );
        expect(harnessTree()).toEqual(before);
        expect(existsSync(recordFile())).toBe(false);
      });

      it("CONTROL: a trial that copied all goes on when the description reads like the tool's text", async () => {
        put(at("src", "one", "SKILL.md"), "---\nname: one\ndescription: Installed 3 skills\n---\n");
        expect(await project(at("src"))).toBe(0);
        expect(stripVTControlCharacters(output)).toMatch(/^│ +Installed 3 skills$/m); // the tool prints it, in color when CI is set
        expect(entry(shared("one"))).toEqual(tree(at("src", "one")));
      });

      it("CONTROL: two skills whose names give one folder are copied, the later one over the other, as before", async () => {
        for (const name of ["A b", "a-b"]) putSkill(at("src"), name);
        expect(await project(at("src"))).toBe(0);
        expect(readdirSync(shared())).toEqual(expect.arrayContaining(["a-b"]));
      });

      it("the tool fails after the move: the error, then the notice; the same command works after the repair", async () => {
        putSkill(shared(), "alpha", "my own");
        const before = entry(shared("alpha"));
        // The trial is the real one; the copy after it fails.
        const failSecond = vi.fn(fakeSpawn({ status: 3, stderr: "boom" })).mockImplementationOnce(spawnSync as never);
        expect(await run({
          action: "project-skills",
          source: coreSkills,
          projectSkillsFn: (args) => projectSkillsViaTool(args, { spawn: failSecond as unknown as typeof spawnSync }),
        })).toBe(1);
        expect(failSecond).toHaveBeenCalledTimes(2);
        expect(errors).toContain("'skills add' exited 3\nboom");
        expect(output).toBe(notice({ path: shared("alpha"), reason: mineReason() }, kept(shared())[0]));
        expect(kept(shared()).map(entry)).toEqual([before]);

        expect(await project()).toBe(0);
        expect(output).not.toContain("Your skill in");
        expect(kept(shared())).toHaveLength(1);
      });

      it("the record cannot be written: exits 1 and moves nothing", async () => {
        putSkill(shared(), "alpha", "my own");
        mkdirSync(recordFile());
        const before = harnessTree();
        expect(await project()).toBe(1);
        expect(errors).toMatch(new RegExp(
          `^error: loadout project-skills: stopped before any skill of ${coreSkills} was copied: cannot read or write ${recordFile()}: EISDIR`,
        ));
        expect(harnessTree()).toEqual(before);
      });

      it.each<[string, () => void]>([
        ["is empty", () => mkdirSync(at("src"))],
        ["is missing", () => {}],
      ])("a source that %s: exits 1 with the tool's message, and changes nothing", async (_label, arrange) => {
        arrange();
        const before = harnessTree();
        expect(await project(at("src"))).toBe(1);
        expect(errors).toContain("'skills add' exited 1");
        expect(harnessTree()).toEqual(before);
      });
    });

    it("the frozen list of what earlier versions shipped keeps its form and length", async () => {
      const { SHIPPED_SKILL_FILES } = await import("../lib/shipped-skill-files.js");
      expect(SHIPPED_SKILL_FILES).toHaveLength(272);
      expect(new Set(SHIPPED_SKILL_FILES).size).toBe(272);
      for (const line of SHIPPED_SKILL_FILES) expect(line).toMatch(/^[0-9a-f]{40} [^ /]+\/[^ ]+$/);
    });
  });
});
