/**
 * Which Node starts the brain (TD-512). A harness may resolve plain `node` to a
 * Node of another ABI, so registration writes the absolute path of a Node that
 * loads the brain's `better-sqlite3`.
 */

import { execFileSync } from "node:child_process";
import { accessSync, constants, existsSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, delimiter, isAbsolute, join } from "node:path";
import { readConfig } from "./init-config.js";

/** The result of a load test. `unknown`: no such module, or the Node did not answer. */
export type NodeProbe =
  | { verdict: "ok" }
  | { verdict: "mismatch"; built: string; has: string }
  | { verdict: "unknown" };

// `core/hooks/shared/_node.sh` runs the same test for the hooks.
const PROBE_JS =
  'try{const f=require("node:fs").realpathSync(process.argv[1]);' +
  'const D=require("node:module").createRequire(f)("better-sqlite3");' +
  'new D(":memory:").close();process.stdout.write("ok")}' +
  "catch(e){process.stdout.write(String(e&&e.message))}";

/** Start `node` and let it construct the `better-sqlite3` that `entry` resolves. Gives up after 10 s. */
export function probeNode(node: string, entry: string): NodeProbe {
  let out: string;
  try {
    createRequire(realpathSync(entry)).resolve("better-sqlite3"); // no module: no process
    out = execFileSync(node, ["-e", PROBE_JS, entry], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 10_000,
      killSignal: "SIGKILL",
    });
  } catch {
    return { verdict: "unknown" };
  }
  if (out === "ok") return { verdict: "ok" };
  const [built, has] = [...out.matchAll(/NODE_MODULE_VERSION (\d+)/g)].map((m) => m[1]!);
  return built !== undefined && has !== undefined
    ? { verdict: "mismatch", built, has }
    : { verdict: "unknown" };
}

/**
 * The path to record for `node`: its real path, or for a Homebrew Cellar path the
 * `opt` link that resolves to the same file, because an upgrade moves the Cellar path.
 */
export function stableNodePath(node: string): string {
  try {
    const real = realpathSync(node);
    const brew = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/bin\/node$/.exec(real);
    if (brew === null) return real;
    const opt = `${brew[1]}/opt/${brew[2]}/bin/node`;
    return existsSync(opt) && realpathSync(opt) === real ? opt : real;
  } catch {
    return node;
  }
}

/** Every `node` on PATH, in order. */
export function nodesOnPath(): string[] {
  const name = process.platform === "win32" ? "node.exe" : "node";
  return (process.env.PATH ?? "")
    .split(delimiter)
    .filter((d) => isAbsolute(d))
    .map((d) => join(d, name))
    .filter((p) => existsSync(p));
}

/** Test seams of {@link resolveBrainNode}; each defaults to the real source. */
export interface BrainNodeDeps {
  recorded?: unknown;
  execPath?: string;
  pathNodes?: string[];
  probe?: typeof probeNode;
}

/** The chosen Node, and one line when no candidate loads the module. */
export interface BrainNode {
  node: string;
  problem: string | null;
}

/**
 * The first Node that loads the brain's native module: the recorded `brain_node`,
 * then this process, then each `node` on PATH. When none does, this process.
 */
export function resolveBrainNode(entry: string, deps: BrainNodeDeps = {}): BrainNode {
  const probe = deps.probe ?? probeNode;
  const own = stableNodePath(deps.execPath ?? process.execPath);
  if (!existsSync(entry)) return { node: own, problem: null }; // nothing to test against
  const recorded = "recorded" in deps ? deps.recorded : readConfig()?.brain_node;
  const candidates = [
    ...(typeof recorded === "string" && isAbsolute(recorded) ? [recorded] : []),
    own,
    ...(deps.pathNodes ?? nodesOnPath()).map(stableNodePath),
  ];
  for (const node of new Set(candidates)) {
    if (probe(node, entry).verdict === "ok") return { node, problem: null };
  }
  return {
    node: own,
    problem:
      describeProbe(own, probe(own, entry)) ??
      `no Node found here loads better-sqlite3 for ${entry}; the brain is registered with ${own}`,
  };
}

/** One line for a mismatch, or null. */
function describeProbe(node: string, p: NodeProbe): string | null {
  return p.verdict === "mismatch"
    ? `the brain's better-sqlite3 was built for Node ABI ${p.built}, but ${node} has ABI ${p.has}`
    : null;
}

/**
 * Why the registered `command` cannot start the brain at `entry`, or null. Plain
 * `node` is judged against every `node` on PATH, because each harness has its own PATH.
 */
export function brainCommandProblem(command: string, entry: string): string | null {
  if (!isAbsolute(command)) {
    if (!/^node(\.exe)?$/.test(basename(command))) return null;
    for (const node of nodesOnPath()) {
      const problem = describeProbe(node, probeNode(node, entry));
      if (problem !== null) return `plain \`${command}\` can start ${node}: ${problem}`;
    }
    return null;
  }
  try {
    if (!statSync(command).isFile()) return `${command} is not a file`;
    accessSync(command, constants.X_OK);
  } catch {
    return `${command} ${existsSync(command) ? "is not executable" : "does not exist"}`;
  }
  return describeProbe(command, probeNode(command, entry));
}
