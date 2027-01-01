/**
 * TD-512 — which Node starts the brain, and what a pin writes.
 *
 * The wrong-ABI Node is a stub (`wrong-abi-node.ts`), so no second Node is needed.
 * BR-106 triage: FENCED (Tier H + B) — the pin writes every harness config.
 */

import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brainCommandProblem, probeNode, resolveBrainNode, stableNodePath } from "../lib/brain-node.js";
import { registerAndPinBrain, repinBrain } from "../lib/brain-pin.js";
import { harnessIds, mcpFacts } from "../lib/harness-descriptor.js";
import { inspectMcpRegistration, readBrainLaunch, registerBrainAcrossHarnesses } from "../lib/mcp-register.js";
import { bundledMcpEntryPath, claudeJsonPath, codexConfigTomlPath, configJsonPath, loadoutOriginsPath, loadoutOverlayPath } from "../lib/paths.js";
import { classifyDriftAll, runDoctor } from "../verbs/doctor.js";
import { setPersonalMcpCommand } from "../verbs/loadout.js";
import { fenceHome, type HomeFence } from "./home-fence.js";
import { BUILT_ABI, HAS_ABI, writeWrongAbiNode } from "./wrong-abi-node.js";

/** A real file that resolves this repo's better-sqlite3. */
const ENTRY = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "package.json");
const OWN = stableNodePath(process.execPath);

let fence: HomeFence;
let savedPath: string | undefined;
let bad: string;

beforeEach(() => {
  fence = fenceHome("igris-brain-node-home-");
  savedPath = process.env.PATH;
  const dir = join(fence.home, "wrong");
  mkdirSync(dir);
  bad = writeWrongAbiNode(dir);
  mkdirSync(dirname(configJsonPath()), { recursive: true });
});

afterEach(() => {
  process.env.PATH = savedPath;
  fence.release();
});

describe("probeNode — runs the constructor of the real module", () => {
  it("this process's Node loads it", () => {
    expect(probeNode(process.execPath, ENTRY)).toEqual({ verdict: "ok" });
  });

  it("a Node of another ABI gives both ABIs", () => {
    expect(probeNode(bad, ENTRY)).toEqual({ verdict: "mismatch", built: BUILT_ABI, has: HAS_ABI });
  });

  it("no module, or no such Node, is unknown and not a mismatch", () => {
    const lonely = join(fence.home, "index.js");
    writeFileSync(lonely, "");
    expect(probeNode(bad, lonely)).toEqual({ verdict: "unknown" });
    expect(probeNode("/no/such/node", ENTRY)).toEqual({ verdict: "unknown" });
  });

  it("gives up on a Node that does not answer", () => {
    const slow = join(fence.home, "slow");
    // It ignores SIGTERM, and its child keeps the output open.
    writeFileSync(slow, "#!/bin/sh\ntrap '' TERM\nsleep 40\ntrue\n");
    chmodSync(slow, 0o755);
    const started = Date.now();
    expect(probeNode(slow, ENTRY)).toEqual({ verdict: "unknown" });
    expect(Date.now() - started).toBeLessThan(30_000);
  }, 60_000);
});

describe("resolveBrainNode — the Node that registration writes", () => {
  it("a recorded Node that loads the module wins, then this process", () => {
    const other = join(fence.home, "node-22");
    symlinkSync(process.execPath, other);
    expect(resolveBrainNode(ENTRY, { recorded: other })).toEqual({ node: other, problem: null });
    expect(resolveBrainNode(ENTRY, { recorded: bad })).toEqual({ node: OWN, problem: null });
    expect(resolveBrainNode(ENTRY, { recorded: "node" })).toEqual({ node: OWN, problem: null });
  });

  it("under a wrong own Node it takes the first `node` on PATH that loads the module", () => {
    expect(resolveBrainNode(ENTRY, { recorded: undefined, execPath: bad, pathNodes: [bad, process.execPath] })).toEqual({
      node: OWN,
      problem: null,
    });
  });

  it("when none loads it, it keeps this process's Node and says why", () => {
    const r = resolveBrainNode(ENTRY, { recorded: undefined, execPath: bad, pathNodes: [bad] });
    expect(r.node).toBe(realpathSync(bad));
    expect(r.problem).toContain(`built for Node ABI ${BUILT_ABI}`);
    expect(r.problem).toContain(`has ABI ${HAS_ABI}`);
  });
});

describe("stableNodePath", () => {
  it("turns a Homebrew Cellar path into the opt link only when both are the same file", () => {
    const root = realpathSync(fence.home);
    const cellar = join(root, "Cellar", "node@22", "22.1.0", "bin");
    mkdirSync(cellar, { recursive: true });
    writeFileSync(join(cellar, "node"), "");
    expect(stableNodePath(join(cellar, "node"))).toBe(join(cellar, "node")); // no opt link
    mkdirSync(join(root, "opt"));
    symlinkSync(join(root, "Cellar", "node@22", "22.1.0"), join(root, "opt", "node@22"));
    expect(stableNodePath(join(cellar, "node"))).toBe(join(root, "opt", "node@22", "bin", "node"));
    const older = join(root, "Cellar", "node@22", "22.0.0", "bin");
    mkdirSync(older, { recursive: true });
    writeFileSync(join(older, "node"), "");
    expect(stableNodePath(join(older, "node"))).toBe(join(older, "node")); // opt is another version
  });
});

describe("brainCommandProblem", () => {
  it("judges an absolute command by existence and by load test", () => {
    expect(brainCommandProblem(process.execPath, ENTRY)).toBeNull();
    expect(brainCommandProblem("/no/such/node", ENTRY)).toBe("/no/such/node does not exist");
    expect(brainCommandProblem(bad, ENTRY)).toContain(`has ABI ${HAS_ABI}`);
    expect(brainCommandProblem(fence.home, ENTRY)).toContain("is not a file");
    writeFileSync(join(fence.home, "plain"), "", { mode: 0o644 });
    expect(brainCommandProblem(join(fence.home, "plain"), ENTRY)).toContain("is not executable");
  });

  it("judges plain `node` by every `node` on PATH, and leaves other commands alone", () => {
    process.env.PATH = dirname(process.execPath);
    expect(brainCommandProblem("node", ENTRY)).toBeNull();
    process.env.PATH = `${dirname(process.execPath)}:${dirname(bad)}`;
    expect(brainCommandProblem("node", ENTRY)).toContain(`plain \`node\` can start ${bad}`);
    process.env.PATH = relative(process.cwd(), dirname(bad)); // a relative entry is skipped
    expect(brainCommandProblem("node", ENTRY)).toBeNull();
    expect(brainCommandProblem("bun", ENTRY)).toBeNull();
  });
});

describe("registerAndPinBrain — one Node in every place", () => {
  function seedPersonalBlock(entry: string): void {
    mkdirSync(dirname(loadoutOverlayPath()), { recursive: true });
    writeFileSync(
      loadoutOverlayPath(),
      JSON.stringify({
        version: 1,
        agents: [],
        surfaces: {
          mcp_servers: [
            { name: "igris-brain", canonical: { command: "node", args: [entry] }, targets: [] },
            { name: "other", canonical: { command: "node", args: ["/o.js"] }, targets: [] },
          ],
        },
      }),
    );
  }
  function blocks(): Array<{ name: string; canonical: { command: string } }> {
    return JSON.parse(readFileSync(loadoutOverlayPath(), "utf-8")).surfaces.mcp_servers;
  }

  it("writes the same absolute Node to every harness, config.json and the personal block", () => {
    writeFileSync(configJsonPath(), '{"version":"7"}\n');
    seedPersonalBlock(ENTRY);
    const origin = (command: string) => ({
      type: "inline", command, args: [ENTRY],
      hash: createHash("sha256").update(JSON.stringify({ command, args: [ENTRY] })).digest("hex"),
    });
    writeFileSync(loadoutOriginsPath(), JSON.stringify({ "mcp:igris-brain": origin("node") }));
    registerAndPinBrain(ENTRY);
    expect(JSON.parse(readFileSync(loadoutOriginsPath(), "utf-8"))["mcp:igris-brain"]).toEqual(origin(OWN));
    for (const harness of harnessIds()) {
      expect(readBrainLaunch(harness), harness).toEqual({ command: OWN, entryPath: ENTRY });
    }
    expect(JSON.parse(readFileSync(configJsonPath(), "utf-8"))).toEqual({ version: "7", brain_node: OWN });
    expect(blocks().map((b) => b.canonical.command)).toEqual([OWN, "node"]); // the other server is untouched
  });

  /** Every harness config with an entry that holds the user's own settings. Returns the texts. */
  function seedOwnSettings(entryPath: string, eol = "\n", flags: string[] = []): Map<string, string> {
    const texts = new Map<string, string>();
    for (const harness of harnessIds()) {
      const { configPath, format, mapKey } = mcpFacts(harness);
      const own = { env: { FOO: "1" }, timeout: 9 };
      const entry =
        harness === "opencode"
          ? { type: "local", command: ["node", ...flags, entryPath, "--x"], enabled: false, environment: { FOO: "1" }, timeout: 9 }
          : { ...(harness === "antigravity" ? {} : { type: "stdio" }), command: "node", args: [...flags, entryPath, "--x"], ...own };
      const toml = `# top
[a]
x = 1

[mcp_servers.igris-brain] # mine
command = "node" # pinned by me
args = [${flags.map((f) => ` ${JSON.stringify(f)},`).join("")}
  "${entryPath}", # bundle
  "--x",
]
startup_timeout_sec = 30

[mcp_servers.igris-brain.env]
command = "node"
FOO = "1"

# tail
[z]
y = 2
`;
      const text =
        format === "toml"
          ? toml.replaceAll("\n", eol)
          : `${JSON.stringify({ k: 1, [mapKey]: { "igris-brain": entry } }, null, 2)}\n`;
      mkdirSync(dirname(configPath), { recursive: true });
      writeFileSync(configPath, text);
      texts.set(harness, text);
    }
    return texts;
  }

  it.each(["\n", "\r\n"])("changes only the command of an entry that already starts this bundle (TOML line end %j)", (eol) => {
    writeFileSync(configJsonPath(), `{"brain_node": "${OWN}"}`); // not the writer's layout
    const before = seedOwnSettings(ENTRY, eol);
    expect(registerAndPinBrain(ENTRY).map((r) => r.result.outcome)).toEqual(harnessIds().map(() => "updated"));
    for (const harness of harnessIds()) {
      const now = readFileSync(mcpFacts(harness).configPath, "utf-8");
      expect(now, harness).toBe(before.get(harness)!.replace('"node"', JSON.stringify(OWN)));
    }
    expect(registerAndPinBrain(ENTRY).map((r) => r.result.outcome)).toEqual(harnessIds().map(() => "unchanged"));
    expect(readFileSync(configJsonPath(), "utf-8")).toBe(`{"brain_node": "${OWN}"}`); // same Node: no write
  });

  it("finds the bundle behind Node flags and through a link, in every harness", () => {
    writeFileSync(configJsonPath(), "{}\n");
    const link = join(fence.home, "linked.json");
    symlinkSync(ENTRY, link);
    const before = seedOwnSettings(link, "\n", ["--no-warnings"]);
    registerAndPinBrain(ENTRY);
    for (const harness of harnessIds()) {
      const now = readFileSync(mcpFacts(harness).configPath, "utf-8");
      expect(now, harness).toBe(before.get(harness)!.replace('"node"', JSON.stringify(OWN)));
      expect(readBrainLaunch(harness), harness).toEqual({ command: OWN, entryPath: link });
    }
    expect(inspectMcpRegistration()).toEqual({ registered: true, pathExists: true, entryPath: link });
  });

  it("reads the running bundle, not the file of an option before it", () => {
    const args = ["-r", "/gone/hook.js", bundledMcpEntryPath()];
    writeFileSync(claudeJsonPath(), JSON.stringify({ mcpServers: { "igris-brain": { command: "node", args } } }));
    expect(inspectMcpRegistration().entryPath).toBe(bundledMcpEntryPath());
    expect(readBrainLaunch("claude")?.entryPath).toBe(bundledMcpEntryPath());
  });

  /** Write the Codex config, register, and return the outcome, the error and the new text. */
  function registerCodex(text: string) {
    mkdirSync(dirname(codexConfigTomlPath()), { recursive: true });
    writeFileSync(codexConfigTomlPath(), text);
    const [r] = registerBrainAcrossHarnesses({ mcpEntryPath: ENTRY, harnesses: ["codex"] }, { engine: "custom", node: OWN });
    return { ...r!.result, text: readFileSync(codexConfigTomlPath(), "utf-8") };
  }

  // The value between the marks is the command; every other byte must stay.
  const HEAD = '[mcp_servers.other]\ncommand = "node"\n\n[mcp_servers.igris-brain]\n';
  const REST = `args = ["${ENTRY}"] # mine\nenv = { command = "node" }\n`;
  it.each([
    ["a literal string", `${HEAD}command = <<'node'>>\n${REST}`],
    ["a multi-line literal string", `${HEAD}command = <<'''node'''>>\n${REST}`],
    ["a multi-line string", `${HEAD}command = ""<<"node">>""\n${REST}`],
    ["a quoted key", `${HEAD}"command" = <<"node">>\n${REST}`],
    ["a decoy in a multi-line string", `${HEAD}note = """\ncommand = "node"\n"""\ncommand = <<"node">>\n${REST}`],
    ["a decoy with CRLF", `${HEAD}note = """\ncommand = "node"\n"""\ncommand = <<"node">>\n${REST}`.replaceAll("\n", "\r\n")],
    ["a quoted header", `[mcp_servers."igris-brain"]\ncommand = <<"node">>\n${REST}`],
    ["an inline table", `mcp_servers = { igris-brain = { command = <<"node">>, args = ["${ENTRY}"], x = 1 } }\n`],
  ])("changes only the command in Codex TOML: %s", (_name, marked) => {
    const r = registerCodex(marked.replace(/<<|>>/g, ""));
    expect(r.text).toBe(marked.replace(/<<[^]*>>/, JSON.stringify(OWN)));
    expect(r.outcome).toBe("updated");
  });

  it("leaves the file as it is when the command cannot be changed in place, and says so", () => {
    const toml = `${HEAD}command = "\\u006eode"\n${REST}`;
    const r = registerCodex(toml);
    expect(r).toMatchObject({ outcome: "failed", text: toml });
    expect(r.error).toContain(`by hand to start ${ENTRY} with ${OWN}`);
    // Right already, in a spelling that no edit would find.
    const right = `[mcp_servers.igris-brain]\ncommand = "${OWN.replace("/", "\\u002f")}"\nargs = ["${ENTRY}"]\n`;
    expect(registerCodex(right)).toMatchObject({ outcome: "unchanged", text: right });

    const wrapped = JSON.stringify({ mcpServers: { "igris-brain": { command: "bun", args: ["run", ENTRY], env: { A: "1" } } } });
    writeFileSync(claudeJsonPath(), wrapped);
    const [c] = registerBrainAcrossHarnesses({ mcpEntryPath: ENTRY, harnesses: ["claude"] }, { engine: "custom", node: OWN });
    expect(c!.result.outcome).toBe("failed");
    expect(readFileSync(claudeJsonPath(), "utf-8")).toBe(wrapped);
  });

  it("control: an entry that starts another bundle is replaced as a whole", () => {
    writeFileSync(configJsonPath(), "{}\n");
    seedOwnSettings("/another/bundle/index.js");
    registerAndPinBrain(ENTRY);
    for (const harness of harnessIds()) {
      expect(readBrainLaunch(harness), harness).toEqual({ command: OWN, entryPath: ENTRY });
      expect(readFileSync(mcpFacts(harness).configPath, "utf-8"), harness).not.toContain("FOO");
    }
  });

  /** A brain bundle outside this CLI, as `igris init --dev` registers one. */
  function cloneBundle(): string {
    const clone = join(fence.home, "clone");
    mkdirSync(clone);
    symlinkSync(dirname(dirname(createRequire(ENTRY).resolve("better-sqlite3/package.json"))), join(clone, "node_modules"));
    writeFileSync(join(clone, "index.js"), "");
    return join(clone, "index.js");
  }

  it("doctor --fix keeps another bundle that exists, with the user's own settings", async () => {
    writeFileSync(configJsonPath(), "{}\n");
    const clone = cloneBundle();
    const before = seedOwnSettings(clone);
    process.env.PATH = `${dirname(bad)}${delimiter}${process.env.PATH}`; // plain `node` is of the wrong ABI
    expect((await classifyDriftAll([])).some((r) => r.driftClass === "brain-node-mismatch")).toBe(true);
    const spy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      await runDoctor({ fix: true, removeOrphans: false, yes: false });
    } finally {
      spy.mockRestore();
    }
    for (const harness of harnessIds()) {
      const now = readFileSync(mcpFacts(harness).configPath, "utf-8");
      expect(now, harness).toBe(before.get(harness)!.replace('"node"', JSON.stringify(OWN)));
    }
    expect((await classifyDriftAll([])).some((r) => r.driftClass === "brain-node-mismatch")).toBe(false);
  });

  it("repinBrain: each harness keeps its own bundle; one that is gone gets this CLI's", () => {
    writeFileSync(configJsonPath(), "{}\n");
    const clone = cloneBundle();
    seedOwnSettings("/gone/index.js");
    registerBrainAcrossHarnesses({ mcpEntryPath: clone, harnesses: ["codex"] }, { engine: "custom", node: bad });
    expect(repinBrain(false).map((r) => r.harness).sort()).toEqual([...harnessIds()].sort());
    for (const harness of harnessIds()) {
      const entryPath = harness === "codex" ? clone : bundledMcpEntryPath();
      expect(readBrainLaunch(harness), harness).toEqual({ command: OWN, entryPath });
    }
  });

  it("repinBrain registers a harness without a local entry only with `all`", () => {
    writeFileSync(configJsonPath(), "{}\n");
    const remote = JSON.stringify({ mcpServers: { "igris-brain": { type: "http", url: "https://brain.test/mcp" } } });
    writeFileSync(claudeJsonPath(), remote);
    registerBrainAcrossHarnesses({ mcpEntryPath: cloneBundle(), harnesses: ["codex"] }, { engine: "custom", node: bad });
    expect(repinBrain(false).map((r) => r.harness)).toEqual(["codex"]);
    expect(readFileSync(claudeJsonPath(), "utf-8")).toBe(remote);
    expect(existsSync(mcpFacts("cursor").configPath)).toBe(false);
    expect(repinBrain(true)).toHaveLength(harnessIds().length);
    expect(readBrainLaunch("cursor")?.command).toBe(OWN);
  });

  it("says when config.json is malformed and the Node is not recorded", () => {
    writeFileSync(configJsonPath(), "{oops");
    const out: string[] = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((c) => (out.push(String(c)), true));
    try {
      registerAndPinBrain(ENTRY);
    } finally {
      spy.mockRestore();
    }
    expect(out.join("")).toMatch(/could not record .*: config\.json is malformed/);
    expect(readBrainLaunch("claude")?.command).toBe(OWN);
  });

  it("leaves a personal block of another bundle alone, and creates no manifest", () => {
    writeFileSync(configJsonPath(), "{}\n");
    registerAndPinBrain(ENTRY);
    expect(existsSync(loadoutOverlayPath())).toBe(false);
    seedPersonalBlock("/another/bundle/index.js");
    setPersonalMcpCommand("igris-brain", ENTRY, OWN);
    expect(blocks()[0]!.canonical.command).toBe("node");
  });

  it("pins a personal block with Node flags, and leaves one behind another program alone", () => {
    for (const [command, args, now] of [["node", ["--no-warnings", ENTRY], OWN], ["bun", ["run", ENTRY], "bun"]]) {
      seedPersonalBlock(ENTRY);
      const overlay = JSON.parse(readFileSync(loadoutOverlayPath(), "utf-8"));
      overlay.surfaces.mcp_servers[0].canonical = { command, args };
      writeFileSync(loadoutOverlayPath(), JSON.stringify(overlay));
      setPersonalMcpCommand("igris-brain", ENTRY, OWN);
      expect(blocks()[0]!.canonical).toEqual({ command: now, args });
    }
  });
});

describe("doctor — brain-node-mismatch", () => {
  async function row() {
    return (await classifyDriftAll([])).find((r) => r.driftClass === "brain-node-mismatch");
  }

  it("names the harness, both ABIs and the fix, in one row for all harnesses", async () => {
    registerBrainAcrossHarnesses({ mcpEntryPath: ENTRY }, { engine: "custom", node: bad });
    const r = await row();
    expect(r?.slug).toBe("(brain)");
    for (const part of [...harnessIds(), `ABI ${BUILT_ABI}`, `ABI ${HAS_ABI}`, "igris doctor --fix"]) {
      expect(r?.recommendedFix).toContain(part);
    }
  });

  it("finds one wrong harness beside right ones", async () => {
    registerBrainAcrossHarnesses({ mcpEntryPath: ENTRY }, { engine: "custom", node: OWN });
    registerBrainAcrossHarnesses({ mcpEntryPath: ENTRY, harnesses: ["codex"] }, { engine: "custom", node: bad });
    expect((await row())?.recommendedFix).toMatch(/^codex: /);
  });

  it("--fix repairs what it can write, and the summary shows what it cannot", async () => {
    writeFileSync(configJsonPath(), "{}\n");
    registerBrainAcrossHarnesses({ mcpEntryPath: ENTRY }, { engine: "custom", node: bad });
    // A spelling that the TOML edit cannot change.
    const odd = bad.replace("/", "\\u002f");
    writeFileSync(codexConfigTomlPath(), `[mcp_servers.igris-brain]\ncommand = "${odd}"\nargs = ["${ENTRY}"]\n`);
    const out: string[] = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((c) => (out.push(String(c)), true));
    try {
      await runDoctor({ fix: true, removeOrphans: false, yes: false });
    } finally {
      spy.mockRestore();
    }
    expect(readBrainLaunch("claude")?.command).toBe(OWN);
    expect(readBrainLaunch("codex")?.command).toBe(bad);
    expect(out.join("")).toMatch(/^.*\| brain-node-mismatch \|.*\| failed \| brain-node-mismatch \|/m);
  });

  it("--fix for a wrong Node does not register the brain in a harness without the entry", async () => {
    writeFileSync(configJsonPath(), '{"cli_targets": {}}\n'); // no bridge-missing row, whatever is on PATH
    registerBrainAcrossHarnesses({ mcpEntryPath: ENTRY, harnesses: ["claude"] }, { engine: "custom", node: OWN });
    registerBrainAcrossHarnesses({ mcpEntryPath: ENTRY, harnesses: ["codex"] }, { engine: "custom", node: bad });
    const spy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      await runDoctor({ fix: true, removeOrphans: false, yes: false });
    } finally {
      spy.mockRestore();
    }
    expect(readBrainLaunch("codex")?.command).toBe(OWN);
    expect(existsSync(mcpFacts("cursor").configPath)).toBe(false);
  });

  it("control: no row for a Node that loads the module", async () => {
    registerBrainAcrossHarnesses({ mcpEntryPath: ENTRY }, { engine: "custom", node: OWN });
    expect(await row()).toBeUndefined();
  });
});
