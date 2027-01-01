/**
 * TD-512 — the one-line message, and what the real CLI does with it.
 * The built CLI (`npm run build`) runs in a child process inside a HOME fence.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describeNativeLoadError, nativeModuleProblem } from "../lib/native-module.js";
import { fenceHome, type HomeFence } from "./home-fence.js";
import { BUILT_ABI, HAS_ABI, writeWrongAbiPreload } from "./wrong-abi-node.js";

const INDEX = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "dist", "index.js");
const HEAD = `better-sqlite3 was built for Node ABI ${BUILT_ABI}, but this Node has ABI ${HAS_ABI}.`;

describe("describeNativeLoadError", () => {
  const text = (dir: string): string =>
    `The module '${dir}/node_modules/better-sqlite3/build/Release/better_sqlite3.node'\n` +
    "was compiled against a different Node.js version using\nNODE_MODULE_VERSION 127. This version of Node.js requires\n" +
    "NODE_MODULE_VERSION 137. Please try re-compiling or re-installing\nthe module.";

  it("is one line that names both ABIs, the Node, the folder and the fix", () => {
    const line = describeNativeLoadError(new Error(text("/opt/my brain")), "/usr/bin/node");
    expect(line).toBe(
      "better-sqlite3 was built for Node ABI 127, but this Node has ABI 137. This Node is /usr/bin/node. " +
        "To fix it, run `npm rebuild better-sqlite3` with this Node in /opt/my brain, " +
        "or run `igris init --upgrade` with the Node that built it.",
    );
  });

  it("covers a load failure without ABIs, and no other error", () => {
    const arch = "dlopen(/x/node_modules/better-sqlite3/build/Release/better_sqlite3.node, 0x0001): incompatible architecture";
    expect(describeNativeLoadError(new Error(arch), "/n")).toMatch(/^better-sqlite3 does not load in this Node\. .* in \/x, /);
    expect(describeNativeLoadError(new Error("no such table: projects"), "/n")).toBeNull();
  });

  it("control: this process loads the module", () => {
    expect(nativeModuleProblem()).toBeNull();
  });
});

describe("the CLI under a wrong ABI", () => {
  let fence: HomeFence;
  beforeEach(() => {
    expect(existsSync(INDEX), "cli/dist/index.js is absent — run `npm run build` in cli/").toBe(true);
    fence = fenceHome("igris-native-module-home-");
  });
  afterEach(() => {
    fence.release();
  });

  function cli(args: string[], preload = true): { status: number | null; stdout: string; stderr: string } {
    return spawnSync(
      process.execPath,
      [...(preload ? ["--require", writeWrongAbiPreload(fence.home)] : []), INDEX, ...args],
      { encoding: "utf-8", env: { ...process.env, NODE_OPTIONS: "" }, timeout: 60_000 },
    );
  }

  it.each(["health", "yield"])("cognition %s says it in one stderr line, also under --quiet, and then degrades", (action) => {
    const r = cli(["--quiet", "cognition", action, "--json"]);
    expect(r.stderr.trim().split("\n")).toHaveLength(1);
    expect(r.stderr).toContain(HEAD);
    const digest = JSON.parse(r.stdout) as { degraded: boolean; degraded_reason: string };
    expect(digest.degraded).toBe(true);
    expect(digest.degraded_reason).toContain(HEAD);
  }, 60_000);

  it("doctor prints the same line once and exits 1", () => {
    const r = cli(["doctor"]);
    expect(r.status).toBe(1);
    expect(r.stderr.split(HEAD)).toHaveLength(2);
    expect(r.stderr.trim().split("\n")).toHaveLength(1);
    expect(r.stderr).toContain("npm rebuild better-sqlite3");
  }, 60_000);

  it("a verb that throws does not print the raw error after the line", () => {
    const r = cli(["update", "--all"]);
    expect(r.stderr.split("NODE_MODULE_VERSION")).toHaveLength(1);
    expect(r.stderr.split(HEAD)).toHaveLength(2);
  }, 60_000);

  it("control: without the wrong ABI there is no such line", () => {
    const r = cli(["cognition", "health", "--json"], false);
    expect(r.stderr).not.toContain("better-sqlite3");
  }, 60_000);
});
