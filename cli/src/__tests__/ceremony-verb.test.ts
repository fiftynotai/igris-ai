/**
 * FR-268 — `igris ceremony start|stop`: the brain-timed ceremony stamp.
 *
 * Real seeded brain DB via IGRIS_BRAIN_DIR (the `instance-verb.test.ts` idiom
 * — never a mock); the DDL is the instances migration v4 shape VERBATIM.
 * Every assertion reads the ROW back (test_standards rule 1): `created_at`
 * is the DB clock, `duration_ms` is SQL-computed from the paired open start,
 * and the digest must echo the row, never an intermediate value.
 *
 * Red-first: this file was run before `verbs/ceremony.ts` and
 * `brain-db.ts#ceremonyEventWrite` existed (module resolution red, quoted in
 * the FR-268 report), then green.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";

let tmpRoot: string;
let savedEnv: NodeJS.ProcessEnv;

const SLUG = "demo";

/** instances migration v4 (brain-mcp-server/src/engine/components/instances/index.ts), verbatim. */
const CEREMONY_DDL = `
  CREATE TABLE IF NOT EXISTS ceremony_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project TEXT NOT NULL,
    ceremony TEXT NOT NULL,
    event_type TEXT NOT NULL CHECK (event_type IN ('start','stop')),
    machine_hostname TEXT NOT NULL,
    instance_id TEXT,
    brief_id TEXT,
    duration_ms INTEGER,
    metadata TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_ceremony_events_key
    ON ceremony_events(project, ceremony, event_type, created_at);
  CREATE VIEW IF NOT EXISTS ceremony_runs AS
    SELECT e.project, e.ceremony, e.machine_hostname, e.instance_id, e.brief_id,
           e.duration_ms, ROUND(e.duration_ms / 60000.0, 1) AS minutes,
           CASE WHEN e.duration_ms IS NULL THEN NULL
                ELSE datetime(e.created_at, '-' || (e.duration_ms / 1000) || ' seconds') END AS started_at,
           e.created_at AS ended_at, e.id AS event_id
    FROM ceremony_events e WHERE e.event_type = 'stop';
`;

interface Row {
  id: number;
  project: string;
  ceremony: string;
  event_type: string;
  machine_hostname: string;
  instance_id: string | null;
  brief_id: string | null;
  duration_ms: number | null;
  metadata: string;
  created_at: string;
}

interface Digest {
  degraded: boolean;
  ceremony?: string;
  event_type?: string;
  project?: string;
  id?: number | null;
  created_at?: string | null;
  paired?: boolean | null;
  paired_start_id?: number | null;
  duration_ms?: number | null;
  warnings?: string[];
  skipped?: string[];
}

function dbFile(): string {
  return join(tmpRoot, "memory", "knowledge.db");
}

function withDb<T>(fn: (db: Database.Database) => T): T {
  mkdirSync(join(tmpRoot, "memory"), { recursive: true });
  const db = new Database(dbFile());
  db.pragma("journal_mode = WAL");
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

function seedSchema(): void {
  withDb((db) => db.exec(CEREMONY_DDL));
}

function rows(): Row[] {
  return withDb((db) => db.prepare("SELECT * FROM ceremony_events ORDER BY id").all() as Row[]);
}

function seedStart(project: string, ceremony: string, host: string, createdAtSql: string): number {
  return withDb((db) => {
    const info = db
      .prepare(
        `INSERT INTO ceremony_events (project, ceremony, event_type, machine_hostname, created_at)
         VALUES (?, ?, 'start', ?, ${createdAtSql})`,
      )
      .run(project, ceremony, host);
    return Number(info.lastInsertRowid);
  });
}

async function run(opts: Record<string, unknown>): Promise<{ code: number; digest: Digest | null; stderr: string }> {
  const { runCeremony } = await import("../verbs/ceremony.js");
  const out: string[] = [];
  const err: string[] = [];
  const spyOut = vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
    out.push(String(chunk));
    return true;
  });
  const spyErr = vi.spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
    err.push(String(chunk));
    return true;
  });
  let code: number;
  try {
    code = runCeremony(opts as never);
  } finally {
    spyOut.mockRestore();
    spyErr.mockRestore();
  }
  const text = out.join("").trim();
  return { code, digest: text ? (JSON.parse(text) as Digest) : null, stderr: err.join("") };
}

async function closeBrainDb(): Promise<void> {
  (await import("../lib/brain-db.js")).closeDb();
}

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "igris-cli-ceremony-"));
  savedEnv = { ...process.env };
  process.env.IGRIS_BRAIN_DIR = tmpRoot;
});

afterEach(async () => {
  await closeBrainDb();
  process.env = savedEnv;
  vi.restoreAllMocks();
});

describe("igris ceremony — the brain-timed ceremony stamp (FR-268)", () => {
  it("(a) start writes a row whose created_at is the DB clock, and the digest echoes the row", async () => {
    seedSchema();
    const { code, digest } = await run({ action: "start", name: "boot", project: SLUG, instanceId: "inst-1" });
    expect(code).toBe(0);

    const all = rows();
    expect(all).toHaveLength(1);
    const row = all[0];
    expect(row).toMatchObject({
      project: SLUG,
      ceremony: "boot",
      event_type: "start",
      machine_hostname: hostname(),
      instance_id: "inst-1",
      brief_id: null,
      duration_ms: null,
      metadata: "{}",
    });
    // The DB clock, not the caller's: within ±2 s of the SAME handle's datetime('now').
    const now = withDb((db) => (db.prepare("SELECT datetime('now') AS t").get() as { t: string }).t);
    const skew = Math.abs(Date.parse(`${row.created_at}Z`) - Date.parse(`${now}Z`));
    expect(skew).toBeLessThanOrEqual(2_000);

    expect(digest).toEqual({
      degraded: false,
      ceremony: "boot",
      event_type: "start",
      project: SLUG,
      id: row.id,
      created_at: row.created_at,
      paired: null,
      paired_start_id: null,
      duration_ms: null,
      skill: null,
      warnings: [],
      skipped: [],
    });
  });

  it("(b) stop pairs with the open start; duration_ms is SQL-computed and read back from the row", async () => {
    seedSchema();
    const startId = seedStart(SLUG, "boot", hostname(), "datetime('now', '-90 seconds')");
    const { code, digest } = await run({ action: "stop", name: "boot", project: SLUG, instanceId: "inst-1" });
    expect(code).toBe(0);

    const stop = rows().find((r) => r.event_type === "stop");
    expect(stop).toBeDefined();
    expect(stop!.duration_ms).not.toBeNull();
    expect(stop!.duration_ms as number).toBeGreaterThanOrEqual(88_000);
    expect(stop!.duration_ms as number).toBeLessThanOrEqual(92_000);
    expect(stop!.instance_id).toBe("inst-1");

    expect(digest).toMatchObject({
      degraded: false,
      event_type: "stop",
      id: stop!.id,
      created_at: stop!.created_at,
      paired: true,
      paired_start_id: startId,
      duration_ms: stop!.duration_ms,
      warnings: [],
    });
    // The view derives minutes / started_at from the same row.
    const view = withDb((db) => db.prepare("SELECT minutes, started_at FROM ceremony_runs").get() as { minutes: number; started_at: string });
    expect(view.minutes).toBe(1.5);
    expect(view.started_at).not.toBeNull();
  });

  it("(c) stop with no open start writes the row with duration NULL, paired:false and a warning", async () => {
    seedSchema();
    const { code, digest } = await run({ action: "stop", name: "rest", project: SLUG });
    expect(code).toBe(0);

    const all = rows();
    expect(all).toHaveLength(1);
    expect(all[0].event_type).toBe("stop");
    expect(all[0].duration_ms).toBeNull(); // NULL, never 0
    expect(digest).toMatchObject({ degraded: false, paired: false, paired_start_id: null, duration_ms: null });
    expect(digest!.warnings).toEqual([`unpaired stop — no open start for rest in ${SLUG} on this host`]);
  });

  it("(d) a second stop after a stop pairs with nothing", async () => {
    seedSchema();
    seedStart(SLUG, "boot", hostname(), "datetime('now', '-90 seconds')");
    const first = await run({ action: "stop", name: "boot", project: SLUG });
    expect(first.digest!.paired).toBe(true);
    const second = await run({ action: "stop", name: "boot", project: SLUG });
    expect(second.code).toBe(0);
    expect(second.digest!.paired).toBe(false);

    const stops = rows().filter((r) => r.event_type === "stop");
    expect(stops).toHaveLength(2);
    expect(stops[0].duration_ms).not.toBeNull();
    expect(stops[1].duration_ms).toBeNull();
  });

  it("(e) two projects and two hosts pair independently", async () => {
    seedSchema();
    const otherHost = seedStart(SLUG, "boot", "some-other-host", "datetime('now', '-300 seconds')");
    const otherProject = seedStart("other-proj", "boot", hostname(), "datetime('now', '-200 seconds')");
    const mine = seedStart(SLUG, "boot", hostname(), "datetime('now', '-60 seconds')");

    const { digest } = await run({ action: "stop", name: "boot", project: SLUG });
    expect(digest!.paired).toBe(true);
    expect(digest!.paired_start_id).toBe(mine);
    expect(digest!.paired_start_id).not.toBe(otherHost);
    expect(digest!.paired_start_id).not.toBe(otherProject);
    expect(digest!.duration_ms as number).toBeGreaterThanOrEqual(58_000);
    expect(digest!.duration_ms as number).toBeLessThanOrEqual(62_000);

    // The other host's and the other project's starts are still open.
    const open = withDb((db) =>
      db.prepare(
        `SELECT s.id FROM ceremony_events s WHERE s.event_type = 'start' AND NOT EXISTS (
           SELECT 1 FROM ceremony_events e WHERE e.event_type = 'stop' AND e.project = s.project
             AND e.ceremony = s.ceremony AND e.machine_hostname = s.machine_hostname AND e.id > s.id)
         ORDER BY s.id`,
      ).all() as { id: number }[],
    ).map((r) => r.id);
    expect(open).toEqual([otherHost, otherProject]);
  });

  it("(f) table absent (brain older than v4) -> degraded with the FR-268 skip reason, exit 0, no row", async () => {
    // A present brain DB WITHOUT the ceremony table: create-never means no DDL.
    withDb((db) => db.exec("CREATE TABLE IF NOT EXISTS instances (id TEXT PRIMARY KEY, machine_hostname TEXT NOT NULL)"));
    const { code, digest } = await run({ action: "start", name: "boot", project: SLUG });
    expect(code).toBe(0);
    expect(digest!.degraded).toBe(true);
    expect(digest!.skipped).toEqual([
      "ceremony_events absent — brain older than FR-268 (instances v4); rebuild cli + respawn the brain",
    ]);
    expect(digest!.id).toBeNull();
    const tables = withDb((db) =>
      (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name),
    );
    expect(tables).not.toContain("ceremony_events"); // the verb never CREATEs
  });

  it("(g) no brain DB -> degraded, exit 0", async () => {
    const { code, digest } = await run({ action: "start", name: "boot", project: SLUG });
    expect(code).toBe(0);
    expect(digest).toMatchObject({ degraded: true, id: null, created_at: null });
    expect(digest!.skipped).toEqual(["brain db absent"]);
  });

  it("(h) unknown --name -> exit 2, no row; unknown action -> exit 2; missing --name -> exit 2", async () => {
    seedSchema();
    const bad = await run({ action: "start", name: "coffee", project: SLUG });
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("unknown ceremony name 'coffee'");
    expect(bad.stderr).toContain("boot, rest, register, hunt-init, brief-open, shape");
    expect(rows()).toHaveLength(0);

    const badAction = await run({ action: "pause", name: "boot", project: SLUG });
    expect(badAction.code).toBe(2);
    expect(badAction.stderr).toContain("unknown ceremony action 'pause'");

    const noName = await run({ action: "start", project: SLUG });
    expect(noName.code).toBe(2);
    expect(rows()).toHaveLength(0);
  });

  it("(i) the slug defaults to the cwd basename, the way `igris instance` derives it", async () => {
    seedSchema();
    const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue("/some/where/demo-proj");
    try {
      const { code, digest } = await run({ action: "start", name: "hunt-init", brief: "FR-268" });
      expect(code).toBe(0);
      expect(digest!.project).toBe("demo-proj");
    } finally {
      cwdSpy.mockRestore();
    }
    const row = rows()[0];
    expect(row.project).toBe("demo-proj");
    expect(row.brief_id).toBe("FR-268");
    expect(row.ceremony).toBe("hunt-init");
  });

  it("(j) --project \"\" falls to the cwd basename — an empty slug is never stored", async () => {
    seedSchema();
    const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue("/some/where/demo-proj");
    try {
      const { code, digest } = await run({ action: "start", name: "boot", project: "" });
      expect(code).toBe(0);
      expect(digest!.project).toBe("demo-proj");
    } finally {
      cwdSpy.mockRestore();
    }
    expect(rows()[0].project).toBe("demo-proj");
  });
});

// ---------------------------------------------------------------------------
// BR-100 (Phase 4b) — pairing on the machine identity
// ---------------------------------------------------------------------------

describe("BR-100 — ceremony pairing keys on the machine identity, and the stop carries machine_id", () => {
  function addMachineIdColumn(): void {
    withDb((db) => db.exec("ALTER TABLE ceremony_events ADD COLUMN machine_id TEXT"));
  }
  function writeIdentity(machine: unknown): void {
    writeFileSync(join(tmpRoot, "config.json"), JSON.stringify({ machine }) + "\n");
  }

  it("a start under a PRIOR hostname (alias, NULL id) is closed by a stop under the live hostname → paired, duration_ms set, machine_id stamped", async () => {
    seedSchema();
    addMachineIdColumn();
    writeIdentity({ id: "X", aliases: ["MacBookAir"] });
    const startId = seedStart(SLUG, "boot", "MacBookAir", "datetime('now', '-90 seconds')");
    const { code, digest } = await run({ action: "stop", name: "boot", project: SLUG });
    expect(code).toBe(0);
    expect(digest?.paired).toBe(true);
    expect(digest?.paired_start_id).toBe(startId);
    expect(digest?.duration_ms as number).toBeGreaterThanOrEqual(88_000);
    const stop = withDb((db) => db.prepare("SELECT machine_hostname, machine_id FROM ceremony_events WHERE event_type = 'stop'").get() as Record<string, unknown>);
    expect(stop).toEqual({ machine_hostname: hostname(), machine_id: "X" });
    // The writer observed the live hostname: it is now an alias beside the historical one.
    const cfg = JSON.parse(readFileSync(join(tmpRoot, "config.json"), "utf-8")) as { machine: { aliases: string[] } };
    expect(cfg.machine.aliases).toEqual(["MacBookAir", hostname()]);
  });

  it("a start carrying a FOREIGN machine_id under MY hostname is never closed by my stop → unpaired, duration NULL", async () => {
    seedSchema();
    addMachineIdColumn();
    writeIdentity({ id: "X", aliases: [] });
    withDb((db) =>
      db.prepare(
        `INSERT INTO ceremony_events (project, ceremony, event_type, machine_hostname, machine_id, created_at)
         VALUES (?, 'boot', 'start', ?, 'Y', datetime('now', '-90 seconds'))`,
      ).run(SLUG, hostname()),
    );
    const { code, digest } = await run({ action: "stop", name: "boot", project: SLUG });
    expect(code).toBe(0);
    expect(digest?.paired).toBe(false);
    expect(digest?.duration_ms).toBeNull();
    expect(digest?.warnings?.some((w) => w.includes("unpaired stop"))).toBe(true);
  });

  it("without the column (a brain older than instances v5): hostname-only pairing, widened to the alias list", async () => {
    seedSchema();
    writeIdentity({ id: "X", aliases: ["MacBookAir"] });
    seedStart(SLUG, "boot", "MacBookAir", "datetime('now', '-90 seconds')");
    const { digest } = await run({ action: "stop", name: "boot", project: SLUG });
    expect(digest?.paired).toBe(true);
    expect(digest?.duration_ms as number).toBeGreaterThanOrEqual(88_000);
  });
});

// ---------------------------------------------------------------------------
// TD-495 — `brief-open` (with the opening skill) and `shape`; brief-keyed pairing
// ---------------------------------------------------------------------------

describe("TD-495 — brief-open / shape, metadata.skill, and brief-keyed pairing", () => {
  type MetaRow = Row & { skill: string | null };
  function metaRows(): MetaRow[] {
    return withDb(
      (db) => db.prepare("SELECT *, json_extract(metadata, '$.skill') AS skill FROM ceremony_events ORDER BY id").all() as MetaRow[],
    );
  }
  function seedBriefStart(ceremony: string, brief: string | null, agoSec: number): number {
    return withDb((db) =>
      Number(
        db
          .prepare(
            `INSERT INTO ceremony_events (project, ceremony, event_type, machine_hostname, brief_id, created_at)
             VALUES (?, ?, 'start', ?, ?, datetime('now', ?))`,
          )
          .run(SLUG, ceremony, hostname(), brief, `-${agoSec} seconds`).lastInsertRowid,
      ),
    );
  }

  it("C1: each of boot, rest, register, hunt-init, brief-open and shape writes a row and exits 0", async () => {
    seedSchema();
    const names = ["boot", "rest", "register", "hunt-init", "brief-open", "shape"];
    for (const name of names) {
      const { code, digest } = await run({ action: "start", name, project: SLUG });
      expect(code, name).toBe(0);
      expect(digest!.degraded, name).toBe(false);
    }
    expect(rows().map((r) => r.ceremony)).toEqual(names);
  });

  it("C2: unknown 'coffee' exits 2 with no row and stderr lists all six names; a missing --name still exits 2", async () => {
    seedSchema();
    const bad = await run({ action: "start", name: "coffee", project: SLUG });
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("Valid: boot, rest, register, hunt-init, brief-open, shape.");
    const noName = await run({ action: "stop", project: SLUG });
    expect(noName.code).toBe(2);
    expect(rows()).toHaveLength(0);
  });

  it("C3: brief-open --skill do stores skill 'do' on the start AND the stop, and the digest reads it back; boot keeps '{}'", async () => {
    seedSchema();
    const s = await run({ action: "start", name: "brief-open", skill: "do", project: SLUG, brief: "FR-1" });
    const e = await run({ action: "stop", name: "brief-open", skill: "do", project: SLUG, brief: "FR-1" });
    await run({ action: "start", name: "boot", project: SLUG });
    const all = metaRows();
    expect(all.map((r) => [r.ceremony, r.event_type, r.skill])).toEqual([
      ["brief-open", "start", "do"],
      ["brief-open", "stop", "do"],
      ["boot", "start", null],
    ]);
    expect(all[2].metadata).toBe("{}");
    expect((s.digest as Record<string, unknown>).skill).toBe("do");
    expect((e.digest as Record<string, unknown>).skill).toBe("do");
    expect(e.digest!.paired).toBe(true);
  });

  it("C4: brief-open with no --skill is recorded as 'unknown', not refused", async () => {
    seedSchema();
    const { code, digest } = await run({ action: "start", name: "brief-open", project: SLUG, brief: "FR-1" });
    expect(code).toBe(0);
    expect(metaRows()[0].skill).toBe("unknown");
    expect((digest as Record<string, unknown>).skill).toBe("unknown");
  });

  it("C5: ' HUNT ' is stored as 'hunt'; 'a b;c' and a 40-character value as 'other'; 'fix' as given", async () => {
    seedSchema();
    for (const skill of [" HUNT ", "a b;c", "x".repeat(40), "fix"]) {
      await run({ action: "start", name: "brief-open", skill, project: SLUG });
    }
    expect(metaRows().map((r) => r.skill)).toEqual(["hunt", "other", "other", "fix"]);
  });

  it("C6: --skill on boot is ignored with a warning; metadata stays '{}' and the exit is 0", async () => {
    seedSchema();
    const { code, digest } = await run({ action: "start", name: "boot", skill: "x", project: SLUG });
    expect(code).toBe(0);
    expect(rows()[0].metadata).toBe("{}");
    expect(digest!.warnings).toEqual(["--skill applies to brief-open only; ignored for boot"]);
    expect((digest as Record<string, unknown>).skill).toBeNull();
  });

  // Run on brief-open AND on the legacy hunt-init: the pairing is brief-keyed for every
  // ceremony, and the hunt-init arm shows the pre-TD-495 mis-pair on its own.
  for (const name of ["brief-open", "hunt-init"]) {
    it(`C7 (${name}): start FR-1, start FR-2, stop FR-1 pairs with FR-1's start; stop FR-2 then pairs with FR-2's start`, async () => {
      seedSchema();
      const s1 = seedBriefStart(name, "FR-1", 120);
      const s2 = seedBriefStart(name, "FR-2", 60);
      const e1 = await run({ action: "stop", name, project: SLUG, brief: "FR-1" });
      expect(e1.digest!.paired_start_id).toBe(s1);
      expect(e1.digest!.duration_ms as number).toBeGreaterThanOrEqual(118_000);
      const e2 = await run({ action: "stop", name, project: SLUG, brief: "FR-2" });
      expect(e2.digest!.paired).toBe(true);
      expect(e2.digest!.paired_start_id).toBe(s2);
      expect(e2.digest!.duration_ms).not.toBeNull();
      expect(e2.digest!.duration_ms as number).toBeGreaterThanOrEqual(58_000);
    });
  }

  it("C7 controls: a brief-less start is closed by a stop with a brief (register); a brief-less stop closes the latest start", async () => {
    seedSchema();
    const reg = seedBriefStart("register", null, 90);
    const r = await run({ action: "stop", name: "register", project: SLUG, brief: "FR-9" });
    expect(r.digest!.paired_start_id).toBe(reg);
    seedBriefStart("brief-open", "FR-1", 120);
    const latest = seedBriefStart("brief-open", "FR-2", 60);
    const any = await run({ action: "stop", name: "brief-open", project: SLUG });
    expect(any.digest!.paired_start_id).toBe(latest);
  });

  it("C8: all three INSERT arms write metadata — a start, a paired stop and an unpaired stop each carry skill", async () => {
    seedSchema();
    await run({ action: "start", name: "brief-open", skill: "hunt", project: SLUG, brief: "FR-1" });
    await run({ action: "stop", name: "brief-open", skill: "hunt", project: SLUG, brief: "FR-1" });
    const unpaired = await run({ action: "stop", name: "brief-open", skill: "shape", project: SLUG, brief: "FR-7" });
    expect(unpaired.digest!.paired).toBe(false);
    const all = metaRows();
    expect(all.map((r) => [r.event_type, r.skill])).toEqual([
      ["start", "hunt"],
      ["stop", "hunt"],
      ["stop", "shape"],
    ]);
    expect(all[1].duration_ms).not.toBeNull();
    expect(all[2].duration_ms).toBeNull(); // NULL, never 0
  });
});
