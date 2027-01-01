/**
 * TD-327 — `igris cognition health` classifier + no-write tests.
 *
 * Real seeded brain DB under `mkdtemp` + `IGRIS_BRAIN_DIR` (never a mock,
 * #159). Every case below names the failure it pins; several reproduce, on a
 * fixture, the exact mistakes the brief was filed about:
 *
 *   - deriving perception's namespace as `cognition.perception` instead of
 *     reading the declared LITERAL, which reports the single HEALTHIEST
 *     instance as never having run (MAINTAINING's L-857 rule);
 *   - reporting a co-driven instance as `no_signal` when its DRIVER is wedged,
 *     which points the operator at the wrong subsystem;
 *   - letting a foreign host's `run_succeeded` render a locally-wedged instance
 *     green (`event_log` is a SYNC table with a `machine_hostname` column);
 *   - collapsing `no_signal` into `ok`/`disabled`, which erases the 30-day
 *     `event_log` purge and turns "silent" into "never existed".
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CognitionHealthDigest, CognitionInstanceHealth } from "../types.js";

let tmpRoot: string;
let savedEnv: NodeJS.ProcessEnv;

const HOST = "test-host";
const FOREIGN = "vps-host";

/**
 * Mirrors `brain-mcp-server/.../cognition/schema.ts` v1 + v2.
 *
 * `produced` is v2 (TD-423). Carried here even though NOTHING in this file
 * reads it: `readCognitionRoster` reports a roster missing the column as a
 * fidelity WARNING, so a fixture stuck at v1 would add a warning to every
 * health digest below and make this suite assert a shape no real brain has.
 */
const COGNITION_INSTANCES_DDL = `
  CREATE TABLE IF NOT EXISTS cognition_instances (
    id TEXT PRIMARY KEY, component TEXT NOT NULL, event_prefix TEXT NOT NULL,
    gate_keys TEXT NOT NULL, gate_default INTEGER NOT NULL DEFAULT 0,
    driver TEXT NOT NULL, driver_ref TEXT,
    output TEXT NOT NULL, produced TEXT NOT NULL DEFAULT '',
    registered_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`;

/** Mirrors the brain's `event_log` (monitoring/db.ts). */
const EVENT_LOG_DDL = `
  CREATE TABLE IF NOT EXISTS event_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, event_name TEXT NOT NULL,
    component TEXT NOT NULL, payload TEXT NOT NULL DEFAULT '{}',
    machine_hostname TEXT, project_slug TEXT, instance_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`;

/** Mirrors the brain's `schedules` + `schedule_runs`. */
const SCHEDULES_DDL = `
  CREATE TABLE IF NOT EXISTS schedules (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT,
    cron_expr TEXT NOT NULL, handler_type TEXT NOT NULL DEFAULT 'noop',
    handler_config TEXT NOT NULL DEFAULT '{}', enabled INTEGER NOT NULL DEFAULT 1,
    project_slug TEXT, tags TEXT DEFAULT '[]', max_retries INTEGER NOT NULL DEFAULT 0,
    timeout_ms INTEGER NOT NULL DEFAULT 30000, next_run_at TEXT, last_run_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS schedule_runs (
    id TEXT PRIMARY KEY, schedule_id TEXT NOT NULL, status TEXT NOT NULL,
    started_at TEXT NOT NULL DEFAULT (datetime('now')), finished_at TEXT,
    duration_ms INTEGER, result TEXT, error TEXT, attempt INTEGER NOT NULL DEFAULT 1
  );
`;

const OUTPUT_DDL = `
  CREATE TABLE IF NOT EXISTS suggestions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, source_module TEXT NOT NULL,
    project_slug TEXT, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending'
  );
  CREATE TABLE IF NOT EXISTS learnings (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
    review_status TEXT NOT NULL DEFAULT 'approved'
  );
`;

function dbFile(): string {
  return join(tmpRoot, "memory", "knowledge.db");
}

function seedSchema(): void {
  mkdirSync(join(tmpRoot, "memory"), { recursive: true });
  const db = new Database(dbFile());
  db.exec(COGNITION_INSTANCES_DDL);
  db.exec(EVENT_LOG_DDL);
  db.exec(SCHEDULES_DDL);
  db.exec(OUTPUT_DDL);
  db.close();
}

function withDb(fn: (db: Database.Database) => void): void {
  const db = new Database(dbFile());
  fn(db);
  db.close();
}

interface RosterSeed {
  id: string;
  component?: string;
  event_prefix?: string;
  gate_keys?: string[];
  gate_default?: boolean;
  driver?: string;
  driver_ref?: string | null;
  output?: string;
  /** TD-423 — the IDENTITY predicate. Defaults to the `output` shape. */
  produced?: string;
}

/** Insert one roster row, defaulting to the `cognition.<id>` convention. */
function seedInstance(s: RosterSeed): void {
  withDb((db) => {
    db.prepare(
      `INSERT INTO cognition_instances
         (id, component, event_prefix, gate_keys, gate_default, driver, driver_ref, output, produced)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      s.id,
      s.component ?? `cognition.${s.id}`,
      s.event_prefix ?? `cognition.${s.id}`,
      JSON.stringify(s.gate_keys ?? [`cognition.${s.id}.enabled`]),
      s.gate_default === true ? 1 : 0,
      s.driver ?? "manual",
      s.driver_ref ?? null,
      s.output ?? `suggestions[source_module='${s.id}']`,
      s.produced ?? `suggestions[source_module='${s.id}']`,
    );
  });
}

/**
 * Insert one lifecycle row. `payload` (TD-447) is optional: an object is stored
 * as its JSON, a STRING is stored verbatim (so a case can plant a malformed
 * column), and absence leaves the column at its `'{}'` DEFAULT — which is what
 * every pre-TD-447 case in this file seeds, so those rows carry no `reason`.
 */
function seedEvent(
  component: string,
  eventName: string,
  createdAt: string,
  host: string = HOST,
  payload?: Record<string, unknown> | string,
): void {
  withDb((db) => {
    if (payload === undefined) {
      db.prepare(
        `INSERT INTO event_log (event_name, component, machine_hostname, created_at)
         VALUES (?, ?, ?, ?)`,
      ).run(eventName, component, host, createdAt);
      return;
    }
    db.prepare(
      `INSERT INTO event_log (event_name, component, machine_hostname, created_at, payload)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(eventName, component, host, createdAt, typeof payload === "string" ? payload : JSON.stringify(payload));
  });
}

function seedSchedule(
  id: string,
  name: string,
  opts: { enabled?: number; next_run_at?: string | null } = {},
): void {
  withDb((db) => {
    db.prepare(
      `INSERT INTO schedules (id, name, cron_expr, enabled, next_run_at)
       VALUES (?, ?, '0 4 * * *', ?, ?)`,
    ).run(id, name, opts.enabled ?? 1, opts.next_run_at ?? null);
  });
}

function seedRun(id: string, scheduleId: string, status: string, startedAt: string): void {
  withDb((db) => {
    db.prepare(
      `INSERT INTO schedule_runs (id, schedule_id, status, started_at) VALUES (?, ?, ?, ?)`,
    ).run(id, scheduleId, status, startedAt);
  });
}

function writeConfig(cognition: Record<string, unknown>): void {
  writeFileSync(
    join(tmpRoot, "config.json"),
    JSON.stringify({ version: "7.0.0", cognition }),
    "utf-8",
  );
}

/** The whole reason of an instance whose only row is the skip `what` at `at` (TD-479). */
function skipOnly(what: string, at: string): string {
  const floor = at.slice(0, 19).replace("T", " ");
  return (
    `no attempt ran on this host since ${floor} (the oldest retained row); ` +
    `latest event is ${what} at ${at}, a skip, which is no evidence that the extractor works`
  );
}

/** ISO timestamp N days before now. */
function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString();
}

async function digest(): Promise<CognitionHealthDigest> {
  const { buildCognitionHealthDigest } = await import("../verbs/cognition.js");
  // BR-100: the seam is an IDENTITY; a NULL id + [HOST] is exactly the pre-BR-100 posture.
  return buildCognitionHealthDigest({ identity: { machine_id: null, hostname: HOST, aliases: [HOST] } });
}

function pick(d: CognitionHealthDigest, id: string): CognitionInstanceHealth {
  const row = d.instances.find((i) => i.id === id);
  if (row === undefined) throw new Error(`instance ${id} absent from digest`);
  return row;
}

async function closeBrainDb(): Promise<void> {
  (await import("../lib/brain-db.js")).closeDb();
}

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "igris-cli-cognition-"));
  savedEnv = { ...process.env };
  process.env.IGRIS_BRAIN_DIR = tmpRoot;
});

afterEach(async () => {
  await closeBrainDb();
  process.env = savedEnv;
});

// ---------------------------------------------------------------------------
// Degradation + derivation
// ---------------------------------------------------------------------------

describe("degradation — a health question never blocks (T13)", () => {
  it("absent brain DB → degraded, empty roster, no throw", async () => {
    const d = await digest();
    expect(d.degraded).toBe(true);
    expect(d.degraded_reason).toMatch(/not readable/);
    expect(d.instances).toEqual([]);
  });

  it("a brain with no cognition_instances table → degraded with a NAMED reason", async () => {
    mkdirSync(join(tmpRoot, "memory"), { recursive: true });
    const db = new Database(dbFile());
    db.exec(EVENT_LOG_DDL);
    db.close();

    const d = await digest();
    expect(d.degraded).toBe(true);
    // Distinguishable from "no DB at all": one means an old brain build, the
    // other means no brain. Collapsing them hides which remedy applies.
    expect(d.degraded_reason).toMatch(/cognition_instances not present/);
  });

  it("the verb exits 0 on an absent DB", async () => {
    const { runCognition } = await import("../verbs/cognition.js");
    expect(runCognition({ action: "health", json: false })).toBe(0);
  });

  it("an unknown action exits 2", async () => {
    const { runCognition } = await import("../verbs/cognition.js");
    expect(runCognition({ action: "bogus", json: false })).toBe(2);
  });
});

describe("the roster is DERIVED from the projection, never hand-listed (AC #4)", () => {
  it("an instance the CLI has never heard of appears in the digest", async () => {
    seedSchema();
    writeConfig({ roadmap_drift: { enabled: true } });
    // A brand-new extractor id. Nothing in cli/ mentions it.
    seedInstance({ id: "roadmap_drift" });

    const d = await digest();
    expect(d.instances.map((i) => i.id)).toEqual(["roadmap_drift"]);
    const row = pick(d, "roadmap_drift");
    expect(row.component).toBe("cognition.roadmap_drift");
    expect(row.enabled).toBe(true);
    expect(row.output).toBe("suggestions[source_module='roadmap_drift']");
  });

  it("preserves the projection's order (the extractors-barrel order)", async () => {
    seedSchema();
    writeConfig({});
    for (const id of ["zulu", "alpha", "mike"]) seedInstance({ id });
    const d = await digest();
    expect(d.instances.map((i) => i.id)).toEqual(["zulu", "alpha", "mike"]);
  });
});

// ---------------------------------------------------------------------------
// T4 — the legacy namespace literal
// ---------------------------------------------------------------------------

describe("perception's LEGACY namespace is read as a LITERAL (T4, L-857)", () => {
  it("rows under the bare `perception` component are FOUND", async () => {
    seedSchema();
    writeConfig({ perception: { enabled: true } });
    seedInstance({
      id: "perception",
      component: "perception",
      event_prefix: "perception",
      gate_keys: ["cognition.perception.enabled"],
      driver: "session_hook",
      driver_ref: "session_end",
      output: "learnings[review_status='pending_review']",
    });
    seedEvent("perception", "perception.run_started", daysAgo(1));
    seedEvent("perception", "perception.run_succeeded", daysAgo(1));

    const row = pick(await digest(), "perception");
    // A reader deriving `cognition.${id}` finds ZERO rows here and reports
    // `no_signal` for the single healthiest instance — the brief's exact
    // silent-omission failure, in a new form.
    expect(row.last_run_at).not.toBeNull();
    expect(row.last_outcome).toBe("perception.run_succeeded");
    expect(row.status).toBe("ok");
  });

  it("NEGATIVE control: rows under `cognition.perception` are NOT what it reads", async () => {
    seedSchema();
    writeConfig({ perception: { enabled: true } });
    seedInstance({
      id: "perception",
      component: "perception",
      event_prefix: "perception",
      gate_keys: ["cognition.perception.enabled"],
    });
    // Seed ONLY the derived namespace. The declared literal has no rows.
    seedEvent("cognition.perception", "cognition.perception.run_succeeded", daysAgo(1));

    const row = pick(await digest(), "perception");
    expect(row.last_run_at).toBeNull();
    expect(row.status).toBe("no_signal");
  });
});

// ---------------------------------------------------------------------------
// T5/T6 — wedge and upstream blockage
// ---------------------------------------------------------------------------

describe("wedge detection (T5)", () => {
  function seedWedgedJanitor(): void {
    seedSchema();
    writeConfig({ janitor: { enabled: true } });
    seedInstance({
      id: "janitor",
      gate_keys: ["cognition.janitor.enabled"],
      driver: "schedule",
      driver_ref: "janitor_engine",
      output: "suggestions[source_module='janitor']",
    });
    seedSchedule("sch-1", "janitor_engine", { next_run_at: daysAgo(14) });
    seedRun("run-stuck", "sch-1", "running", daysAgo(14.5));
  }

  it("an enabled schedule with an OPEN running run classifies `wedged` with its age", async () => {
    seedWedgedJanitor();
    const row = pick(await digest(), "janitor");
    expect(row.status).toBe("wedged");
    expect(row.schedule?.open_run_id).toBe("run-stuck");
    expect(row.schedule?.open_run_age_days).toBeGreaterThan(14);
    expect(row.schedule?.overdue).toBe(true);
    expect(row.reason).toMatch(/overlap guard/);
  });

  it("clearing the open run drops it out of `wedged` (the positive control)", async () => {
    seedWedgedJanitor();
    withDb((db) => {
      db.prepare(`UPDATE schedule_runs SET status='failed' WHERE id='run-stuck'`).run();
    });
    const row = pick(await digest(), "janitor");
    expect(row.status).not.toBe("wedged");
    expect(row.schedule?.open_run_id).toBeNull();
  });

  it("an absent schedules row is `no_signal` with the bootstrap named, not `wedged`", async () => {
    seedSchema();
    writeConfig({ synapse: { enabled: true } });
    seedInstance({
      id: "synapse",
      gate_keys: ["cognition.synapse.enabled"],
      driver: "schedule",
      driver_ref: "synapse_engine",
    });
    const row = pick(await digest(), "synapse");
    expect(row.status).toBe("no_signal");
    expect(row.reason).toMatch(/no schedules row named synapse_engine/);
  });
});

describe("upstream blockage — the co-driven diagnosis (T6)", () => {
  function seedFamily(janitorRunStatus: string): void {
    seedSchema();
    writeConfig({ janitor: { enabled: true, cluster: { enabled: true } } });
    seedInstance({
      id: "janitor",
      gate_keys: ["cognition.janitor.enabled"],
      driver: "schedule",
      driver_ref: "janitor_engine",
    });
    seedInstance({
      id: "arbiter",
      gate_keys: ["cognition.janitor.enabled"],
      driver: "co_driven",
      driver_ref: "janitor",
    });
    seedSchedule("sch-1", "janitor_engine", { next_run_at: daysAgo(14) });
    seedRun("run-stuck", "sch-1", janitorRunStatus, daysAgo(14.5));
  }

  it("a co_driven instance whose driver is wedged is `blocked_upstream`, NOT `no_signal`", async () => {
    seedFamily("running");
    const d = await digest();
    expect(pick(d, "janitor").status).toBe("wedged");

    const arbiter = pick(d, "arbiter");
    // `no_signal` here would be the brief's own original mistake — it sends the
    // operator to investigate the arbiter when the arbiter is fine and the
    // janitor's schedule is the only thing broken.
    expect(arbiter.status).toBe("blocked_upstream");
    expect(arbiter.reason).toMatch(/runs only inside a janitor run/);
    expect(arbiter.reason).toMatch(/no switch or schedule of its own/);
  });

  it("un-wedging the driver releases the co-driven instance to `no_signal`", async () => {
    seedFamily("failed");
    const d = await digest();
    expect(pick(d, "janitor").status).not.toBe("wedged");
    // Still silent, but now for its OWN reason rather than the driver's — which
    // is a different remedy and must read differently.
    expect(pick(d, "arbiter").status).toBe("no_signal");
  });

  it("a co_driven instance whose driver is HEALTHY is judged on its own signal", async () => {
    seedFamily("success");
    seedEvent("cognition.janitor", "cognition.janitor.run_succeeded", daysAgo(1));
    seedEvent("cognition.arbiter", "cognition.arbiter.run_succeeded", daysAgo(1));
    const d = await digest();
    expect(pick(d, "janitor").status).toBe("ok");
    expect(pick(d, "arbiter").status).toBe("ok");
  });
});

// ---------------------------------------------------------------------------
// T7 — host scoping
// ---------------------------------------------------------------------------

describe("host scoping — a foreign success does not render a local wedge green (T7)", () => {
  it("a FOREIGN-host run_succeeded surfaces only as last_run_any_host", async () => {
    seedSchema();
    writeConfig({ janitor: { enabled: true } });
    seedInstance({
      id: "janitor",
      gate_keys: ["cognition.janitor.enabled"],
      driver: "schedule",
      driver_ref: "janitor_engine",
    });
    seedSchedule("sch-1", "janitor_engine", { next_run_at: daysAgo(3) });
    seedRun("run-stuck", "sch-1", "running", daysAgo(3.2));
    // `event_log` is a SYNC table — a VPS run replicates into this DB.
    seedEvent("cognition.janitor", "cognition.janitor.run_succeeded", daysAgo(1), FOREIGN);

    const row = pick(await digest(), "janitor");
    expect(row.status).toBe("wedged");
    expect(row.last_run_at).toBeNull();
    expect(row.last_run_any_host).not.toBeNull();
  });

  it("today's run count is scoped to this host too", async () => {
    seedSchema();
    writeConfig({ synapse: { enabled: true } });
    seedInstance({ id: "synapse", gate_keys: ["cognition.synapse.enabled"] });
    const now = new Date().toISOString();
    seedEvent("cognition.synapse", "cognition.synapse.run_started", now, HOST);
    seedEvent("cognition.synapse", "cognition.synapse.run_started", now, FOREIGN);
    seedEvent("cognition.synapse", "cognition.synapse.run_started", now, FOREIGN);

    expect(pick(await digest(), "synapse").runs_today).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// T8 — no_signal is first-class
// ---------------------------------------------------------------------------

describe("`no_signal` is distinct from `disabled` and from `ok` (T8)", () => {
  beforeEach(() => {
    seedSchema();
  });

  it("enabled with zero events → no_signal, naming the retention window", async () => {
    writeConfig({ curator: { enabled: true } });
    seedInstance({ id: "curator", gate_keys: ["cognition.curator.enabled"] });
    const row = pick(await digest(), "curator");
    expect(row.status).toBe("no_signal");
    expect(row.enabled).toBe(true);
    // The reason must say WHY absence is not proof — the 30-day purge means
    // "stopped" and "never existed" are indistinguishable from event_log alone.
    expect(row.reason).toMatch(/NOT 'never ran'/);
    expect(row.reason).toMatch(/30 days/);
  });

  it("gate absent → disabled, with the offending key named", async () => {
    writeConfig({});
    seedInstance({ id: "curator", gate_keys: ["cognition.curator.enabled"] });
    const row = pick(await digest(), "curator");
    expect(row.status).toBe("disabled");
    expect(row.enabled).toBe(false);
    expect(row.disabled_by).toBe("cognition.curator.enabled");
  });

  it("a terminal success → ok", async () => {
    writeConfig({ curator: { enabled: true } });
    seedInstance({ id: "curator", gate_keys: ["cognition.curator.enabled"] });
    seedEvent("cognition.curator", "cognition.curator.run_succeeded", daysAgo(1));
    expect(pick(await digest(), "curator").status).toBe("ok");
  });

  it("a terminal SKIP is `ok` — skipping is a normal outcome, not a fault", async () => {
    writeConfig({ curator: { enabled: true } });
    seedInstance({ id: "curator", gate_keys: ["cognition.curator.enabled"] });
    seedEvent("cognition.curator", "cognition.curator.run_skipped", daysAgo(1));
    expect(pick(await digest(), "curator").status).toBe("ok");
  });

  it("a terminal failure with no later success → failing", async () => {
    writeConfig({ synapse: { enabled: true } });
    seedInstance({ id: "synapse", gate_keys: ["cognition.synapse.enabled"] });
    seedEvent("cognition.synapse", "cognition.synapse.run_failed", daysAgo(2));
    const row = pick(await digest(), "synapse");
    expect(row.status).toBe("failing");
    expect(row.last_outcome).toBe("cognition.synapse.run_failed");
  });

  it("a LATER success clears `failing` — the latest terminal wins", async () => {
    writeConfig({ synapse: { enabled: true } });
    seedInstance({ id: "synapse", gate_keys: ["cognition.synapse.enabled"] });
    seedEvent("cognition.synapse", "cognition.synapse.run_failed", daysAgo(2));
    seedEvent("cognition.synapse", "cognition.synapse.run_succeeded", daysAgo(1));
    expect(pick(await digest(), "synapse").status).toBe("ok");
  });

  it("TD-512: the row that the learning hook writes ends an older `ok`, with both ABIs in the reason", async () => {
    writeConfig({ perception: { enabled: true } });
    seedInstance({
      id: "perception",
      component: "perception",
      event_prefix: "perception",
      gate_keys: ["cognition.perception.enabled"],
    });
    seedEvent("perception", "perception.run_succeeded", daysAgo(2));
    expect(pick(await digest(), "perception").status).toBe("ok");
    seedEvent("perception", "perception.run_failed", daysAgo(1), HOST, {
      project: "p",
      reason: "native_module_load",
      detail: "better-sqlite3 was built for Node ABI 127, not for ABI 137 of /opt/node/bin/node. To fix it, run `npm rebuild better-sqlite3` in /r.",
      trigger: "session_end",
    });
    const row = pick(await digest(), "perception");
    expect(row.status).toBe("failing");
    expect(row.reason).toMatch(/^native_module_load: better-sqlite3 was built for Node ABI 127, not for ABI 137 of /);
  });

  it("orders MIXED timestamp formats correctly (space-form vs ISO-form)", async () => {
    // Measured on a live brain: `event_log.created_at` carries BOTH
    // 'YYYY-MM-DD HH:MM:SS' and ISO '…THH:MM:SS.sssZ'. Plain string ordering
    // sorts every space-form row before every ISO-form row within a shared
    // date (' ' < 'T'), which would report the OLDER failure as the latest.
    writeConfig({ synapse: { enabled: true } });
    seedInstance({ id: "synapse", gate_keys: ["cognition.synapse.enabled"] });
    seedEvent("cognition.synapse", "cognition.synapse.run_failed", "2026-08-07T01:00:00.000Z");
    seedEvent("cognition.synapse", "cognition.synapse.run_succeeded", "2026-08-07 05:00:00");
    expect(pick(await digest(), "synapse").last_outcome).toBe(
      "cognition.synapse.run_succeeded",
    );
  });
});

// ---------------------------------------------------------------------------
// Gates: the cartographer's declared conjunction
// ---------------------------------------------------------------------------

describe("the gate CONJUNCTION is declared, not branched on", () => {
  beforeEach(() => {
    seedSchema();
    seedInstance({
      id: "cartographer",
      gate_keys: ["cognition.janitor.enabled", "cognition.janitor.cluster.enabled"],
      driver: "co_driven",
      driver_ref: "janitor",
      output: "suggestions[source_module='cartographer']",
    });
  });

  it("janitor ON + cluster OFF → disabled, naming the CLUSTER key", async () => {
    writeConfig({ janitor: { enabled: true, cluster: { enabled: false } } });
    const row = pick(await digest(), "cartographer");
    expect(row.status).toBe("disabled");
    // Naming WHICH gate is what makes the verdict actionable: the two gates
    // have completely different remedies.
    expect(row.disabled_by).toBe("cognition.janitor.cluster.enabled");
  });

  it("janitor OFF → disabled, naming the JANITOR key (first failing gate wins)", async () => {
    writeConfig({ janitor: { enabled: false, cluster: { enabled: true } } });
    expect(pick(await digest(), "cartographer").disabled_by).toBe(
      "cognition.janitor.enabled",
    );
  });

  it("both ON → enabled", async () => {
    writeConfig({ janitor: { enabled: true, cluster: { enabled: true } } });
    const row = pick(await digest(), "cartographer");
    expect(row.enabled).toBe(true);
    expect(row.disabled_by).toBeNull();
  });

  it("a non-boolean truthy value does NOT satisfy a gate", async () => {
    writeConfig({ janitor: { enabled: "yes", cluster: { enabled: true } } });
    expect(pick(await digest(), "cartographer").enabled).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// T9 — duplicate schedules
// ---------------------------------------------------------------------------

describe("duplicate schedule rows are surfaced (T9)", () => {
  beforeEach(() => {
    seedSchema();
    writeConfig({ subconscious: { enabled: true } });
    seedInstance({
      id: "subconscious",
      gate_keys: ["cognition.subconscious.enabled"],
      driver: "schedule",
      driver_ref: "subconscious_engine",
    });
  });

  it("ONE row raises no warning (the negative control)", async () => {
    seedSchedule("sch-a", "subconscious_engine");
    const d = await digest();
    expect(d.warnings).toEqual([]);
    expect(pick(d, "subconscious").schedule?.rows).toBe(1);
  });

  it("TWO rows sharing a name raise a warning naming the count", async () => {
    seedSchedule("sch-a", "subconscious_engine");
    seedSchedule("sch-b", "subconscious_engine", { enabled: 0 });
    const d = await digest();
    expect(d.warnings).toHaveLength(1);
    expect(d.warnings[0]).toMatch(/duplicate schedule rows named subconscious_engine \(2\)/);
    expect(pick(d, "subconscious").schedule?.rows).toBe(2);
    // ANY enabled row means the schedule is live, so a disabled duplicate must
    // not mask an enabled one.
    expect(pick(d, "subconscious").schedule?.enabled).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Output counts
// ---------------------------------------------------------------------------

describe("output destination counts", () => {
  beforeEach(() => {
    seedSchema();
    writeConfig({ janitor: { enabled: true }, perception: { enabled: true } });
  });

  it("counts rows matching a declared `table[column='value']` predicate", async () => {
    seedInstance({
      id: "arbiter",
      gate_keys: ["cognition.janitor.enabled"],
      output: "suggestions[source_module='arbiter']",
    });
    withDb((db) => {
      const ins = db.prepare(
        `INSERT INTO suggestions (source_module, title) VALUES (?, ?)`,
      );
      ins.run("arbiter", "a");
      ins.run("arbiter", "b");
      ins.run("curator", "c"); // must NOT be counted
    });
    expect(pick(await digest(), "arbiter").output_rows).toBe(2);
  });

  it("counts perception's learnings predicate", async () => {
    seedInstance({
      id: "perception",
      component: "perception",
      event_prefix: "perception",
      gate_keys: ["cognition.perception.enabled"],
      output: "learnings[review_status='pending_review']",
    });
    withDb((db) => {
      const ins = db.prepare(`INSERT INTO learnings (title, review_status) VALUES (?, ?)`);
      ins.run("a", "pending_review");
      ins.run("b", "approved");
    });
    expect(pick(await digest(), "perception").output_rows).toBe(1);
  });

  it("an UNCOUNTABLE declaration reports null rather than a misleading number", async () => {
    seedInstance({
      id: "subconscious",
      gate_keys: ["cognition.subconscious.enabled"],
      output: "suggestions[source_module=LLM-named, type_inferred=1]",
    });
    const row = pick(await digest(), "subconscious");
    expect(row.output_rows).toBeNull();
    // The declaration itself is still surfaced verbatim — the operator can act
    // on prose even where the count cannot be derived.
    expect(row.output).toMatch(/LLM-named/);
  });

  it("refuses a table outside the allowlist", async () => {
    seedInstance({ id: "sneaky", output: "sqlite_master[name='learnings']" });
    expect(pick(await digest(), "sneaky").output_rows).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// T11 — the verb performs ZERO writes
// ---------------------------------------------------------------------------

describe("the digest performs ZERO writes (T11)", () => {
  it("leaves the DB file byte-identical, and the read is non-vacuous", async () => {
    seedSchema();
    writeConfig({ janitor: { enabled: true }, perception: { enabled: true } });
    seedInstance({
      id: "janitor",
      gate_keys: ["cognition.janitor.enabled"],
      driver: "schedule",
      driver_ref: "janitor_engine",
    });
    seedInstance({
      id: "perception",
      component: "perception",
      event_prefix: "perception",
      gate_keys: ["cognition.perception.enabled"],
      output: "learnings[review_status='pending_review']",
    });
    seedSchedule("sch-1", "janitor_engine", { next_run_at: daysAgo(1) });
    seedEvent("perception", "perception.run_succeeded", daysAgo(1));
    withDb((db) => {
      db.prepare(`INSERT INTO learnings (title, review_status) VALUES ('x','pending_review')`).run();
    });

    const before = {
      sha: createHash("sha256").update(readFileSync(dbFile())).digest("hex"),
      mtimeMs: statSync(dbFile()).mtimeMs,
      size: statSync(dbFile()).size,
    };

    const d = await digest();

    const after = {
      sha: createHash("sha256").update(readFileSync(dbFile())).digest("hex"),
      mtimeMs: statSync(dbFile()).mtimeMs,
      size: statSync(dbFile()).size,
    };

    expect(after.sha).toBe(before.sha);
    expect(after.mtimeMs).toBe(before.mtimeMs);
    expect(after.size).toBe(before.size);

    // POSITIVE CONTROL (the FR-245 lesson). "No writes" is trivially true of a
    // run that read nothing. The same run must have produced real signal, or
    // the assertions above are vacuous.
    expect(d.degraded).toBe(false);
    expect(d.instances.length).toBeGreaterThan(0);
    expect(d.instances.some((i) => i.last_run_at !== null)).toBe(true);
    expect(d.instances.some((i) => i.output_rows !== null && i.output_rows > 0)).toBe(true);
    expect(d.instances.some((i) => i.schedule !== null)).toBe(true);
    expect(d.event_log_oldest_at).not.toBeNull();
  });

  it("does not create a -wal sidecar on a delete-mode brain", async () => {
    seedSchema();
    writeConfig({ janitor: { enabled: true } });
    seedInstance({ id: "janitor", gate_keys: ["cognition.janitor.enabled"] });

    await digest();

    // `journal_mode` stays whatever the operator had. A read-only door that
    // flipped it to WAL would leave sidecar files behind — TD-319's finding.
    const db = new Database(dbFile(), { readonly: true });
    expect(String(db.pragma("journal_mode", { simple: true }))).toBe("delete");
    db.close();
  });
});

// ---------------------------------------------------------------------------
// gate_default — the ONE exception to "an absent key means off"
// ---------------------------------------------------------------------------

describe("an absent gate key resolves to the instance's DECLARED default", () => {
  beforeEach(() => {
    seedSchema();
    // A config with a `cognition` block that says nothing about either instance.
    // NOTE this is NOT the fresh-install shape — `igris install` WRITES
    // `perception.enabled: false` (FR-191). This is the pre-FR-191 /
    // hand-edited / no-config.json shape, which is precisely the population
    // `gate_default` exists for.
    writeConfig({});
  });

  it("gate_default=true → an absent key means ENABLED (perception's shape)", async () => {
    seedInstance({
      id: "perception",
      component: "perception",
      event_prefix: "perception",
      gate_keys: ["cognition.perception.enabled"],
      gate_default: true,
    });
    seedEvent("perception", "perception.run_succeeded", daysAgo(1));

    const row = pick(await digest(), "perception");
    // A reader that hard-codes the documented "absent means false" convention
    // reports a config the installer never touched as `disabled` while it is
    // extracting — a second instance of the same silent-omission class as
    // deriving its namespace. (Not the shipped posture: install writes it off.)
    expect(row.enabled).toBe(true);
    expect(row.disabled_by).toBeNull();
    expect(row.status).toBe("ok");
  });

  it("gate_default=false → an absent key means DISABLED (everyone else's shape)", async () => {
    seedInstance({
      id: "janitor",
      gate_keys: ["cognition.janitor.enabled"],
      gate_default: false,
    });
    const row = pick(await digest(), "janitor");
    expect(row.enabled).toBe(false);
    expect(row.disabled_by).toBe("cognition.janitor.enabled");
  });

  it("an EXPLICIT false overrides a true default — the operator's word wins", async () => {
    seedInstance({
      id: "perception",
      component: "perception",
      event_prefix: "perception",
      gate_keys: ["cognition.perception.enabled"],
      gate_default: true,
    });
    writeConfig({ perception: { enabled: false } });
    const row = pick(await digest(), "perception");
    expect(row.enabled).toBe(false);
    expect(row.status).toBe("disabled");
  });

  it("the default is SURFACED in the digest, not just applied", async () => {
    seedInstance({ id: "perception", gate_default: true });
    seedInstance({ id: "janitor", gate_default: false });
    const d = await digest();
    expect(pick(d, "perception").gate_default).toBe(true);
    expect(pick(d, "janitor").gate_default).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Older roster shapes degrade, they do not throw
// ---------------------------------------------------------------------------

describe("a roster projected by an OLDER brain build degrades, it never throws", () => {
  it("a cognition_instances table with no gate_default column still renders", async () => {
    // A brain that projected its roster before `gate_default` existed is a real
    // state, not a hypothetical: the CLI and the brain ship as one package but
    // are not upgraded atomically on a running machine. SELECTing the absent
    // column would throw and take the whole digest with it.
    mkdirSync(join(tmpRoot, "memory"), { recursive: true });
    const db = new Database(dbFile());
    db.exec(`
      CREATE TABLE cognition_instances (
        id TEXT PRIMARY KEY, component TEXT NOT NULL, event_prefix TEXT NOT NULL,
        gate_keys TEXT NOT NULL, driver TEXT NOT NULL, driver_ref TEXT,
        output TEXT NOT NULL, registered_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO cognition_instances (id, component, event_prefix, gate_keys, driver, driver_ref, output)
      VALUES ('janitor', 'cognition.janitor', 'cognition.janitor',
              '["cognition.janitor.enabled"]', 'manual', NULL, 'nothing');
    `);
    db.close();
    writeConfig({ janitor: { enabled: true } });

    const d = await digest();
    expect(d.instances.map((i) => i.id)).toEqual(["janitor"]);
    expect(pick(d, "janitor").enabled).toBe(true);
    // Degraded is FALSE — the roster is readable and every verdict below is
    // sound. What is reported instead is the specific loss, so a perception row
    // read from such a table is not silently mis-gated.
    expect(d.degraded).toBe(false);
    // The loss is a WARNING, not a degradation: every verdict is still computed
    // and the operator is told which input was reduced. Folding it into
    // `degraded` would blank the whole surface over a partial loss.
    expect(d.degraded_reason).toBeNull();
    expect(d.warnings.some((w) => /predates the gate_default column/.test(w))).toBe(true);
    expect(pick(d, "janitor").gate_default).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// TD-447 — a failure's own reason + detail lead the `failing` sentence
// ---------------------------------------------------------------------------

describe("a failure's own reason and detail lead the `failing` sentence (TD-447)", () => {
  /** The live 529 detail as the backend now writes it (message first, status appended). */
  const DETAIL_529 =
    "API Error: 529 Overloaded. This is a server-side issue, usually temporary — try again in a moment. If it persists, check https://status.claude.com. (http 529)";
  const DETAIL_AUTH = "Failed to authenticate: OAuth session expired and could not be refreshed";

  beforeEach(() => {
    seedSchema();
    writeConfig({ synapse: { enabled: true } });
    seedInstance({ id: "synapse", gate_keys: ["cognition.synapse.enabled"] });
  });

  it("C1 — run_failed {reason:'api_error', detail:<529>} → failing; the sentence opens `api_error: API Error: 529 Overloaded. ` and keeps the legacy clause", async () => {
    const at = daysAgo(2);
    seedEvent("cognition.synapse", "cognition.synapse.run_failed", at, HOST, { reason: "api_error", detail: DETAIL_529 });
    const row = pick(await digest(), "synapse");
    expect(row.status).toBe("failing");
    // `status.claude.com` inside the message must NOT split the first sentence;
    // the trailing period of the sentence is stripped so `/boot`'s render rule
    // prints `synapse: FAILING — api_error: API Error: 529 Overloaded`.
    expect(row.reason.startsWith("api_error: API Error: 529 Overloaded. ")).toBe(true);
    expect(row.reason).toContain("latest terminal event on this host is cognition.synapse.run_failed");
    expect(row.reason).toBe(
      `api_error: API Error: 529 Overloaded. latest terminal event on this host is cognition.synapse.run_failed at ${at}, with no later success`,
    );
  });

  it("C2 — {reason:'auth_error', detail:<72-char message, no punctuation>} → the whole message is the first sentence", async () => {
    seedEvent("cognition.synapse", "cognition.synapse.run_failed", daysAgo(2), HOST, { reason: "auth_error", detail: DETAIL_AUTH });
    const row = pick(await digest(), "synapse");
    expect(row.status).toBe("failing");
    expect(row.reason.startsWith(`auth_error: ${DETAIL_AUTH}. `)).toBe(true);
  });

  it("C3 — the OLD misfiled row {reason:'parse_error', response_bytes:147} → `parse_error. ` with no colon (no detail)", async () => {
    seedEvent("cognition.synapse", "cognition.synapse.run_failed", daysAgo(2), HOST, { reason: "parse_error", response_bytes: 147 });
    const row = pick(await digest(), "synapse");
    expect(row.reason.startsWith("parse_error. latest terminal event")).toBe(true);
    expect(row.reason).not.toContain("parse_error:");
  });

  it("C4 (byte-identical control) — a run_failed row with NO payload renders the legacy sentence EXACTLY", async () => {
    const at = daysAgo(2);
    seedEvent("cognition.synapse", "cognition.synapse.run_failed", at);
    const row = pick(await digest(), "synapse");
    expect(row.status).toBe("failing");
    expect(row.reason).toBe(
      `latest terminal event on this host is cognition.synapse.run_failed at ${at}, with no later success`,
    );
  });

  it("C5 — a payload column holding the literal `not json` → legacy sentence, and the digest is NOT degraded", async () => {
    const at = daysAgo(2);
    seedEvent("cognition.synapse", "cognition.synapse.run_failed", at, HOST, "not json");
    const d = await digest();
    expect(d.degraded).toBe(false);
    const row = pick(d, "synapse");
    expect(row.status).toBe("failing");
    expect(row.reason).toBe(
      `latest terminal event on this host is cognition.synapse.run_failed at ${at}, with no later success`,
    );
  });

  it("C6 — a run_succeeded whose payload carries {reason:'api_error'} → ok, legacy ok sentence (the prefix is for failures only)", async () => {
    const at = daysAgo(1);
    seedEvent("cognition.synapse", "cognition.synapse.run_failed", daysAgo(2), HOST, { reason: "api_error", detail: DETAIL_529 });
    seedEvent("cognition.synapse", "cognition.synapse.run_succeeded", at, HOST, { reason: "api_error" });
    const row = pick(await digest(), "synapse");
    expect(row.status).toBe("ok");
    expect(row.reason).toBe(`latest terminal event on this host is cognition.synapse.run_succeeded at ${at}`);
  });

  it("C7 — perception writes `error_message` rather than `detail`; the reader accepts it as the detail fallback", async () => {
    writeConfig({ synapse: { enabled: true }, perception: { enabled: true } });
    seedInstance({
      id: "perception",
      component: "perception",
      event_prefix: "perception",
      gate_keys: ["cognition.perception.enabled"],
      output: "learnings[review_status='pending_review']",
    });
    seedEvent("perception", "perception.run_failed", daysAgo(1), HOST, {
      reason: "auth_error",
      error_message: DETAIL_AUTH,
      harness: "claude",
    });
    const row = pick(await digest(), "perception");
    expect(row.status).toBe("failing");
    expect(row.reason.startsWith(`auth_error: ${DETAIL_AUTH}. `)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// BR-100 — "this host" is the machine IDENTITY (AC-3, AC-5)
// RED at HEAD (pre-change probe, 2026-09-06): the two-name roster read
// 5 × no_signal (perception, subconscious, synapse, janitor, arbiter) under
// the `.local` name; runs_today under two names read 1.
// ---------------------------------------------------------------------------

const SEVEN = ["perception", "subconscious", "synapse", "janitor", "arbiter", "curator", "cartographer"];
/** The operator's Mac: three names, one identity. */
const ME_MAC = {
  machine_id: "X",
  hostname: "Mohameds-MacBook-Air-2",
  aliases: ["MacBookAir", "Mohameds-MacBook-Air-2.local", "Mohameds-MacBook-Air-2"],
};

function addMachineIdColumn(): void {
  withDb((db) => db.exec("ALTER TABLE event_log ADD COLUMN machine_id TEXT"));
}

function seedEventWithId(component: string, eventName: string, createdAt: string, host: string, machineId: string | null): void {
  withDb((db) => {
    db.prepare(
      `INSERT INTO event_log (event_name, component, machine_hostname, created_at, machine_id) VALUES (?, ?, ?, ?, ?)`,
    ).run(eventName, component, host, createdAt, machineId);
  });
}

async function digestAs(identity: { machine_id: string | null; hostname: string; aliases: string[] }): Promise<CognitionHealthDigest> {
  const { buildCognitionHealthDigest } = await import("../verbs/cognition.js");
  return buildCognitionHealthDigest({ identity });
}

/** Five instances under `MacBookAir`, two under `…-2.local`, every row NULL-id (legacy). */
function seedTwoNameRoster(): void {
  writeConfig(Object.fromEntries(SEVEN.map((id) => [id, { enabled: true }])));
  SEVEN.forEach((id, i) => {
    seedInstance({ id });
    seedEvent(
      `cognition.${id}`,
      `cognition.${id}.run_succeeded`,
      daysAgo(0.05 * (i + 1)),
      i < 5 ? "MacBookAir" : "Mohameds-MacBook-Air-2.local",
    );
  });
}

describe("BR-100 — the health digest scopes 'this host' by machine identity", () => {
  for (const arm of ["WITHOUT", "WITH"] as const) {
    it(`AC-3 (${arm} the machine_id column): terminal events under two historical names → 7 × ok with last_run_at`, async () => {
      seedSchema();
      if (arm === "WITH") addMachineIdColumn();
      seedTwoNameRoster();
      const d = await digestAs(ME_MAC);
      expect(d.degraded).toBe(false);
      expect(Object.fromEntries(d.instances.map((r) => [r.id, r.status]))).toEqual(
        Object.fromEntries(SEVEN.map((id) => [id, "ok"])),
      );
      expect(d.instances.every((r) => r.last_run_at !== null)).toBe(true);
      expect(d.hostname).toBe("Mohameds-MacBook-Air-2");
    });
  }

  it("AC-3 negative control: the same rows under the `.local` identity WITHOUT the aliases reproduce the pre-BR-100 verdict (5 × no_signal)", async () => {
    seedSchema();
    seedTwoNameRoster();
    const d = await digestAs({ machine_id: null, hostname: "Mohameds-MacBook-Air-2.local", aliases: ["Mohameds-MacBook-Air-2.local"] });
    const statuses = Object.fromEntries(d.instances.map((r) => [r.id, r.status]));
    expect(statuses).toEqual({
      perception: "no_signal", subconscious: "no_signal", synapse: "no_signal", janitor: "no_signal", arbiter: "no_signal",
      curator: "ok", cartographer: "ok",
    });
  });

  it("AC-5: a row carrying a FOREIGN machine_id under MY hostname is excluded from this_host (surfaces only as any_host)", async () => {
    seedSchema();
    addMachineIdColumn();
    writeConfig({ janitor: { enabled: true } });
    seedInstance({ id: "janitor" });
    seedEventWithId("cognition.janitor", "cognition.janitor.run_succeeded", daysAgo(1), "Mohameds-MacBook-Air-2", "vps-id");
    const row = pick(await digestAs(ME_MAC), "janitor");
    expect(row.status).toBe("no_signal");
    expect(row.last_run_at).toBeNull();
    expect(row.last_run_any_host).not.toBeNull();
  });

  it("AC-5 (the retained T7 guard): a NULL-id row under a foreign hostname stays foreign under an identity too", async () => {
    seedSchema();
    addMachineIdColumn();
    writeConfig({ janitor: { enabled: true } });
    seedInstance({ id: "janitor" });
    seedEventWithId("cognition.janitor", "cognition.janitor.run_succeeded", daysAgo(1), FOREIGN, null);
    const row = pick(await digestAs(ME_MAC), "janitor");
    expect(row.last_run_at).toBeNull();
    expect(row.last_run_any_host).not.toBeNull();
  });

  it("id wins: MY machine_id under a hostname outside every alias is still mine", async () => {
    seedSchema();
    addMachineIdColumn();
    writeConfig({ janitor: { enabled: true } });
    seedInstance({ id: "janitor" });
    seedEventWithId("cognition.janitor", "cognition.janitor.run_succeeded", daysAgo(1), "renamed-again", "X");
    expect(pick(await digestAs(ME_MAC), "janitor").status).toBe("ok");
  });

  it("runs_today counts run_started under EVERY alias and under my id, never under a foreign id", async () => {
    seedSchema();
    addMachineIdColumn();
    writeConfig({ synapse: { enabled: true } });
    seedInstance({ id: "synapse" });
    const now = new Date().toISOString();
    seedEventWithId("cognition.synapse", "cognition.synapse.run_started", now, "MacBookAir", null);
    seedEventWithId("cognition.synapse", "cognition.synapse.run_started", now, "Mohameds-MacBook-Air-2.local", null);
    seedEventWithId("cognition.synapse", "cognition.synapse.run_started", now, "elsewhere", "X");
    seedEventWithId("cognition.synapse", "cognition.synapse.run_started", now, "Mohameds-MacBook-Air-2", "vps-id");
    seedEventWithId("cognition.synapse", "cognition.synapse.run_started", now, FOREIGN, null);
    expect(pick(await digestAs(ME_MAC), "synapse").runs_today).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// TD-475 — blocked_harness status + the run_succeeded fallback hint
// ---------------------------------------------------------------------------

describe("a harness-refused run_skipped reads blocked_harness, and a fallback-succeeded run stays ok with a hint (TD-475)", () => {
  /** No `.!?` inside on purpose — `firstSentence` then returns it byte-for-byte, so the
   * assertions below can compare against the constant directly rather than re-deriving
   * `firstSentence`'s own trimming rule. */
  const GEMINI_RETIRED_DETAIL = "gemini is retired from the extractor role, use antigravity instead";

  beforeEach(() => {
    seedSchema();
    writeConfig({ synapse: { enabled: true } });
    seedInstance({ id: "synapse", gate_keys: ["cognition.synapse.enabled"] });
  });

  it("D1 — run_skipped{reason:'harness_refused', refused:[gemini/harness_retired]} → blocked_harness, naming the harness + reason + a detail-derived remedy", async () => {
    const at = daysAgo(1);
    seedEvent("cognition.synapse", "cognition.synapse.run_skipped", at, HOST, {
      reason: "harness_refused",
      refused: [{ harness: "gemini", reason: "harness_retired", detail: GEMINI_RETIRED_DETAIL }],
      fallback_order: ["gemini", "antigravity"],
    });
    const row = pick(await digest(), "synapse");
    expect(row.status).toBe("blocked_harness");
    expect(row.reason).toBe(
      `harness refused (harness_refused): gemini harness_retired — ${GEMINI_RETIRED_DETAIL}. ` +
        `latest terminal event on this host is cognition.synapse.run_skipped at ${at}`,
    );
  });

  it("D2 — run_skipped{reason:'cli_missing', fallback_order:[codex,opencode]} (no refused[]) → blocked_harness, naming both harnesses from fallback_order", async () => {
    const at = daysAgo(1);
    seedEvent("cognition.synapse", "cognition.synapse.run_skipped", at, HOST, {
      reason: "cli_missing",
      fallback_order: ["codex", "opencode"],
    });
    const row = pick(await digest(), "synapse");
    expect(row.status).toBe("blocked_harness");
    expect(row.reason).toBe(
      `harness refused (cli_missing): codex, opencode. ` +
        `latest terminal event on this host is cognition.synapse.run_skipped at ${at}`,
    );
  });

  it("D3 (benign-skip control) — run_skipped{reason:'cold_start'} stays ok, and the reason says that no attempt ran", async () => {
    const at = daysAgo(1);
    seedEvent("cognition.synapse", "cognition.synapse.run_skipped", at, HOST, { reason: "cold_start" });
    const row = pick(await digest(), "synapse");
    expect(row.status).toBe("ok");
    expect(row.reason).toBe(skipOnly("cognition.synapse.run_skipped (cold_start)", at));
  });

  it("D4 (existing-behavior control) — a run_skipped row with NO payload (pre-TD-447 shape) stays ok, and the reason names no skip reason", async () => {
    const at = daysAgo(1);
    seedEvent("cognition.synapse", "cognition.synapse.run_skipped", at);
    const row = pick(await digest(), "synapse");
    expect(row.status).toBe("ok");
    expect(row.reason).toBe(skipOnly("cognition.synapse.run_skipped", at));
  });

  it("D5 (AC-2, fallback-succeeded) — a run_started carrying refused[] followed by run_succeeded → ok, with a (fallback: …) hint", async () => {
    const t0 = daysAgo(2);
    const t1 = daysAgo(1);
    seedEvent("cognition.synapse", "cognition.synapse.run_started", t0, HOST, {
      harness: "antigravity",
      refused: [{ harness: "gemini", reason: "harness_retired", detail: GEMINI_RETIRED_DETAIL }],
    });
    seedEvent("cognition.synapse", "cognition.synapse.run_succeeded", t1, HOST);
    const row = pick(await digest(), "synapse");
    expect(row.status).toBe("ok");
    expect(row.reason).toBe(
      `latest terminal event on this host is cognition.synapse.run_succeeded at ${t1} ` +
        `(fallback: gemini harness_retired — ${GEMINI_RETIRED_DETAIL})`,
    );
  });

  it("D6 (adjacency-safety control) — the fallback hint reflects the CURRENT run_started/run_succeeded pair, not a stale older run_started", async () => {
    const stale = daysAgo(10);
    const benignSkip = daysAgo(8);
    const t0 = daysAgo(2);
    const t1 = daysAgo(1);
    // An OLDER, unrelated run_started with NO refusal — must not be the pair picked.
    seedEvent("cognition.synapse", "cognition.synapse.run_started", stale, HOST);
    // An unrelated benign skip in between: reads its own payload directly, never paired.
    seedEvent("cognition.synapse", "cognition.synapse.run_skipped", benignSkip, HOST, { reason: "cold_start" });
    // The CURRENT pair.
    seedEvent("cognition.synapse", "cognition.synapse.run_started", t0, HOST, {
      refused: [{ harness: "gemini", reason: "harness_retired", detail: GEMINI_RETIRED_DETAIL }],
    });
    seedEvent("cognition.synapse", "cognition.synapse.run_succeeded", t1, HOST);
    const row = pick(await digest(), "synapse");
    expect(row.status).toBe("ok");
    expect(row.reason).toBe(
      `latest terminal event on this host is cognition.synapse.run_succeeded at ${t1} ` +
        `(fallback: gemini harness_retired — ${GEMINI_RETIRED_DETAIL})`,
    );
  });

  it("D8 (adjacency bound) — a run_started LATER than the terminal (the next run, still in flight) is never paired with it", async () => {
    const t0 = daysAgo(3);
    const t1 = daysAgo(2);
    const t2 = daysAgo(1);
    // The pair this terminal belongs to.
    seedEvent("cognition.synapse", "cognition.synapse.run_started", t0, HOST, {
      refused: [{ harness: "gemini", reason: "harness_retired", detail: GEMINI_RETIRED_DETAIL }],
    });
    seedEvent("cognition.synapse", "cognition.synapse.run_succeeded", t1, HOST);
    // The NEXT run: started after the terminal, no terminal of its own yet, a different refusal.
    seedEvent("cognition.synapse", "cognition.synapse.run_started", t2, HOST, {
      refused: [{ harness: "codex", reason: "cli_missing", detail: "codex not on PATH" }],
    });
    const row = pick(await digest(), "synapse");
    expect(row.status).toBe("ok");
    expect(row.reason).toContain("(fallback: gemini harness_retired");
    expect(row.reason).not.toContain("codex");
  });

  it("D7 — the paired lookup also fires for a run_failed terminal, but the fallback suffix never renders on failing (TD-447 shape preserved)", async () => {
    const t0 = daysAgo(2);
    const t1 = daysAgo(1);
    seedEvent("cognition.synapse", "cognition.synapse.run_started", t0, HOST, {
      refused: [{ harness: "gemini", reason: "harness_retired", detail: GEMINI_RETIRED_DETAIL }],
    });
    seedEvent("cognition.synapse", "cognition.synapse.run_failed", t1, HOST, {
      reason: "timeout",
      detail: "timeout after 300000ms",
    });
    const row = pick(await digest(), "synapse");
    expect(row.status).toBe("failing");
    expect(row.reason).toBe(
      `timeout: timeout after 300000ms. latest terminal event on this host is cognition.synapse.run_failed at ${t1}, with no later success`,
    );
    expect(row.reason).not.toContain("fallback:");
  });
});

// ---------------------------------------------------------------------------
// TD-479 — a run that never called a model does not hide a failure
// TD-471 — a run that moved to another harness names the one it left
// ---------------------------------------------------------------------------

describe("the newest real outcome decides the status, not the newest event (TD-479)", () => {
  const AUTH = "Failed to authenticate: OAuth session expired and could not be refreshed";
  const FAILED_AT = "2026-09-27 17:01:01";
  const LATER = "2026-09-27 17:01:17";
  const FAILING =
    `auth_error: ${AUTH}. latest terminal event on this host is perception.run_failed at ${FAILED_AT}, with no later success`;

  /** Seed one perception row; rows with the same time keep the order of the calls. */
  const seed = (stage: string, at: string, payload?: Record<string, unknown> | string, host = HOST): void =>
    seedEvent("perception", `perception.${stage}`, at, host, payload);
  const seedFailure = (project: string, at = FAILED_AT): void =>
    seed("run_failed", at, { project, reason: "auth_error", error_message: AUTH, harness: "claude" });
  const perception = async (): Promise<CognitionInstanceHealth> => pick(await digest(), "perception");

  beforeEach(() => {
    seedSchema();
    writeConfig({ perception: { enabled: true } });
    seedInstance({
      id: "perception",
      component: "perception",
      event_prefix: "perception",
      gate_keys: ["cognition.perception.enabled"],
    });
  });

  it("E1 — the 2026-09-27 sequence: three auth_error failures, then a min_window_guard skip → failing, with the failure's reason", async () => {
    for (const project of ["moca-ai-agent", "fifty-agent-sdk", "igris-ai"]) seedFailure(project);
    seed("run_skipped", LATER, { project: "moca-ai-agent", reason: "min_window_guard" });
    const row = await perception();
    expect(row.status).toBe("failing");
    expect(row.reason).toBe(FAILING);
    expect(row.last_run_at).toBe(FAILED_AT);
    expect(row.last_outcome).toBe("perception.run_failed");
    expect(row.last_run_any_host).toBe(LATER);
  });

  it("E2 — a success, then benign skips → ok, and the reason names the success", async () => {
    seed("run_succeeded", FAILED_AT, { llm_status: "ran" });
    seed("run_skipped", LATER, { reason: "min_window_guard" });
    seed("run_skipped", "2026-09-27 18:00:00", { reason: "gate_bytes" });
    const row = await perception();
    expect(row.status).toBe("ok");
    expect(row.reason).toBe(`latest terminal event on this host is perception.run_succeeded at ${FAILED_AT}`);
  });

  it.each(["harness_refused", "cli_missing"])("E3 — a failure, then a %s skip → blocked_harness", async (reason) => {
    seedFailure("p");
    seed("run_skipped", LATER, { reason, fallback_order: ["codex"] });
    expect((await perception()).status).toBe("blocked_harness");
  });

  it("E3 — a failure, then a run whose harness is missing, with the two rows that the MCP path adds → blocked_harness, and the reason names the harness", async () => {
    seedFailure("p");
    const skip = {
      reason: "cli_missing",
      refused: [{ harness: "codex", reason: "cli_missing", detail: "the codex CLI is not on PATH" }],
    };
    seed("run_skipped", LATER, skip);
    seed("run_skipped", LATER, { ...skip, llm_status: "skipped:cli_missing" });
    seed("run_succeeded", LATER, { llm_status: "skipped:cli_missing" });
    const row = await perception();
    expect(row.status).toBe("blocked_harness");
    expect(row.reason).toContain("harness refused (cli_missing): codex cli_missing — the codex CLI is not on PATH");
    expect(row.last_outcome).toBe("perception.run_skipped");
  });

  it("two starts in one second → a success names the refusal of the later one", async () => {
    const refused = (harness: string) => ({ refused: [{ harness, reason: "cli_missing", detail: "fx" }] });
    seed("run_started", FAILED_AT, refused("codex"));
    seed("run_started", FAILED_AT, refused("opencode"));
    seed("run_succeeded", FAILED_AT, { llm_status: "ran" });
    const { reason } = await perception();
    expect(reason).toContain("(fallback: opencode cli_missing");
    expect(reason).not.toContain("codex");
  });

  it("E4 — a refusal, then a benign skip → still blocked_harness", async () => {
    seed("run_skipped", FAILED_AT, { reason: "cli_missing", fallback_order: ["codex"] });
    seed("run_skipped", LATER, { reason: "min_window_guard" });
    expect((await perception()).status).toBe("blocked_harness");
  });

  it("E5 — a refusal, then a success → ok", async () => {
    seed("run_skipped", FAILED_AT, { reason: "cli_missing", fallback_order: ["codex"] });
    seed("run_succeeded", LATER, { llm_status: "ran" });
    expect((await perception()).status).toBe("ok");
  });

  it("E6 — benign skips only → ok, and the reason says that no attempt ran", async () => {
    seed("run_skipped", LATER, { reason: "min_window_guard" });
    const row = await perception();
    expect(row.status).toBe("ok");
    expect(row.reason).toBe(skipOnly("perception.run_skipped (min_window_guard)", LATER));
  });

  it("E6 — perception's own skip is a run_succeeded with llm_status skipped:* → the same reading", async () => {
    seed("run_succeeded", LATER, { llm_status: "skipped:bytes" });
    const row = await perception();
    expect(row.status).toBe("ok");
    expect(row.reason).toBe(skipOnly("perception.run_succeeded (skipped:bytes)", LATER));
  });

  it("E8 — a failure, then a skip with a malformed payload → failing", async () => {
    seedFailure("p");
    seed("run_skipped", LATER, "not json");
    expect((await perception()).status).toBe("failing");
  });

  it("E9 — a failure here, then a success on another host → failing", async () => {
    seedFailure("p");
    seed("run_succeeded", LATER, { llm_status: "ran" }, FOREIGN);
    expect((await perception()).status).toBe("failing");
  });

  it("E10 — a failure in one project, then a success in another → ok, because they share one login", async () => {
    seedFailure("a");
    seed("run_succeeded", LATER, { project: "b", llm_status: "ran" });
    expect((await perception()).status).toBe("ok");
  });

  it("E11 — a failure, then a run_succeeded that called no model (skipped:bytes) → failing", async () => {
    seedFailure("a");
    seed("run_succeeded", LATER, { project: "b", llm_status: "skipped:bytes" });
    const row = await perception();
    expect(row.status).toBe("failing");
    expect(row.reason).toBe(FAILING);
  });

  it.each([
    ["the same second", "2026-09-27T17:01:01.400Z"],
    ["the next second", "2026-09-27T17:01:02.010Z"],
  ])("E12 — a failure, then the run_succeeded (failed:auth_error) that the MCP path adds in %s → failing", async (_when, at) => {
    seedFailure("p");
    seed("run_succeeded", at, { project: "p", llm_status: "failed:auth_error" });
    const row = await perception();
    expect(row.status).toBe("failing");
    expect(row.reason).toBe(FAILING);
  });

  it("two real outcomes in one second → the one written last decides", async () => {
    seedFailure("p");
    seed("run_succeeded", FAILED_AT, { llm_status: "ran" });
    expect((await perception()).status).toBe("ok");
  });

  describe("E7 — a run that moved on after an auth failure names the harness that it left (TD-471)", () => {
    const FELL = [{ harness: "codex", reason: "auth_error", detail: "Your session has expired. (http 401)" }];
    const SUFFIX = " (fell through: codex auth_error — Your session has expired; ran on claude)";

    it("on a success the status stays ok", async () => {
      seed("run_succeeded", FAILED_AT, { llm_status: "ran", harness: "claude", fell_through: FELL });
      const row = await perception();
      expect(row.status).toBe("ok");
      expect(row.reason).toBe(`latest terminal event on this host is perception.run_succeeded at ${FAILED_AT}${SUFFIX}`);
    });

    it("on a failure it follows the failure's own reason", async () => {
      seed("run_failed", FAILED_AT, { reason: "auth_error", error_message: AUTH, harness: "claude", fell_through: FELL });
      const row = await perception();
      expect(row.status).toBe("failing");
      expect(row.reason).toBe(`${FAILING}${SUFFIX}`);
    });
  });
});
