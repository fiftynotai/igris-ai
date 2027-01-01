/**
 * Register the brain with one pinned Node (TD-512), for `igris init` and for the MCP
 * backfill of `igris doctor --fix`.
 */

import { existsSync } from "node:fs";
import { setPersonalMcpCommand } from "../verbs/loadout.js";
import { resolveBrainNode } from "./brain-node.js";
import { harnessIds } from "./harness-descriptor.js";
import { setBrainNode } from "./init-config.js";
import { warn } from "./log.js";
import {
  isNodeCommand,
  readBrainLaunch,
  registerBrainAcrossHarnesses,
  type BrainHarnessResult,
  type McpHarness,
} from "./mcp-register.js";
import { bundledMcpEntryPath } from "./paths.js";

/**
 * Register the brain at `mcpEntryPath` in `harnesses` (default: all), record the chosen
 * Node as `brain_node`, and give the personal manifest's `igris-brain` block the same
 * command, so that `igris harness compile` does not undo it.
 */
export function registerAndPinBrain(
  mcpEntryPath = bundledMcpEntryPath(),
  harnesses: McpHarness[] = harnessIds(),
): BrainHarnessResult[] {
  const { node, problem } = resolveBrainNode(mcpEntryPath);
  if (problem !== null) warn(`igris-brain MCP: ${problem}`);
  const results = registerBrainAcrossHarnesses({ mcpEntryPath, harnesses }, { engine: "custom", node });
  try {
    setPersonalMcpCommand("igris-brain", mcpEntryPath, node);
    if (setBrainNode(node) === "config_malformed") throw new Error("config.json is malformed");
  } catch (err) {
    warn(`igris-brain MCP: could not record ${node}: ${err instanceof Error ? err.message : String(err)}`);
  }
  return results;
}

/**
 * The repair of `igris doctor --fix`. An entry whose bundle exists keeps that bundle,
 * also when it is not this CLI's (an `init --dev` clone). An entry that starts a Node
 * with a bundle that is gone gets this CLI's bundle. Any other harness, such as one
 * without the entry or with a remote brain, is registered only with `all`.
 */
export function repinBrain(all: boolean): BrainHarnessResult[] {
  const byBundle = new Map<string, McpHarness[]>();
  for (const harness of harnessIds()) {
    const launch = readBrainLaunch(harness);
    const kept = launch !== null && existsSync(launch.entryPath);
    if (!kept && !all && !(launch !== null && isNodeCommand(launch.command))) continue;
    const bundle = kept ? launch.entryPath : bundledMcpEntryPath();
    byBundle.set(bundle, [...(byBundle.get(bundle) ?? []), harness]);
  }
  return [...byBundle].flatMap(([bundle, harnesses]) => registerAndPinBrain(bundle, harnesses));
}
