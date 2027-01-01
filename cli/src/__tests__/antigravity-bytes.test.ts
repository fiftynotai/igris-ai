/**
 * TD-504 — the exact bytes Igris writes for Antigravity.
 *
 * Antigravity shares `~/.gemini` and the `gemini` entry shape with Gemini CLI,
 * which Igris no longer supports. The other Antigravity tests compare parsed
 * objects or a sibling harness, so they cannot see a change of key order or
 * indentation. These literals were recorded before the Gemini CLI code was
 * deleted. A red here means an Antigravity file changed on disk.
 *
 * BR-106 triage: FENCED (Tier H) — every writer here resolves its path through
 *   homedir(), so the test drives the real default paths inside the fence.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";

import { registerBrainAcrossHarnesses } from "../lib/mcp-register.js";
import { installAntigravityHooks } from "../lib/antigravity-hooks.js";
import { linkAntigravitySkills } from "../lib/antigravity-skills.js";
import { fenceHome, type HomeFence } from "./home-fence.js";

const MCP_CONFIG = `{
  "mcpServers": {
    "igris-brain": {
      "command": "node",
      "args": [
        "/fixed/brain/index.js"
      ],
      "env": {}
    }
  }
}
`;

const GRANT = `{
  "permissions": {
    "allow": [
      "mcp(igris-brain/*)"
    ]
  }
}
`;

const HOOKS = `{
  "hooks": {
    "PreToolUse": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "$HOME/.igris/core/hooks/bridges/antigravity/pre_tool_use.sh"
          }
        ],
        "matcher": "*"
      }
    ],
    "PostToolUse": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "$HOME/.igris/core/hooks/bridges/antigravity/post_tool_use.sh"
          }
        ],
        "matcher": "*"
      }
    ]
  }
}
`;

let fence: HomeFence;

beforeEach(() => {
  fence = fenceHome("igris-ag-bytes-home-");
});

afterEach(() => {
  fence.release();
});

function register(engine: "custom" | "delegate"): void {
  const [r] = registerBrainAcrossHarnesses(
    { mcpEntryPath: "/fixed/brain/index.js", harnesses: ["antigravity"] },
    {
      engine,
      node: "node", // TD-512: fixed, so the literal above holds on every machine
      registerViaToolFn: () => {
        throw new Error("Antigravity must not go through add-mcp");
      },
    },
  );
  expect(r.result.outcome).toBe("registered");
}

describe("TD-504 — Antigravity output bytes", () => {
  it.each(["custom", "delegate"] as const)(
    "writes the MCP entry byte for byte (%s engine)",
    (engine) => {
      register(engine);
      expect(
        readFileSync(join(fence.home, ".gemini/config/mcp_config.json"), "utf-8"),
      ).toBe(MCP_CONFIG);
      expect(existsSync(join(fence.home, ".gemini/settings.json"))).toBe(false);
    },
  );

  it("writes the grant byte for byte", () => {
    register("delegate");
    expect(
      readFileSync(
        join(fence.home, ".gemini/antigravity-cli/settings.json"),
        "utf-8",
      ),
    ).toBe(GRANT);
  });

  it("writes the hooks byte for byte", () => {
    expect(installAntigravityHooks().outcome).toBe("registered");
    expect(
      readFileSync(join(fence.home, ".gemini/config/hooks.json"), "utf-8"),
    ).toBe(HOOKS);
  });

  it("links the skills folder to the shared folder", () => {
    expect(linkAntigravitySkills().outcome).toBe("created");
    expect(
      readlinkSync(join(fence.home, ".gemini/antigravity-cli/skills")),
    ).toBe(join(fence.home, ".agents/skills"));
  });
});
