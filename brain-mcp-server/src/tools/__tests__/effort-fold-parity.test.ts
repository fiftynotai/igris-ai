/**
 * TD-495 P1 (AC7) — the cli's `EFFORT_FOLD_SQL` and the brain's `normalizeEffort`
 * agree on every oracle row, driven by ONE comparator.
 *
 * The SQL is the REAL constant: `cli/src/lib/kpi-read.ts` has only `import type`
 * imports, and vitest transpiles without type-checking, so importing the file
 * evaluates the string with no text parsing. Both readers are mapped to the
 * oracle's `reader_class` (a token, `(none)` or `(other)`) and compared on every
 * snapshot, live and planted row. The `#divergent` rows are asserted to DIFFER
 * from `parse_size`, so that documented divergence stays visible.
 *
 * Mutation controls M1–M4: each is a string replacement that must change the SQL
 * (`mutated !== original`) and must produce at least one mismatch through the
 * same comparator — so "they agree" is a measurement, not a stuck instrument.
 */

import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import * as norm from '../brief-normalize.js';

const ORACLE = fileURLToPath(new URL('../../../../test/fixtures/effort-spellings.tsv', import.meta.url));

interface OracleRow {
  section: string;
  spelling: string | null;
  reader_class: string;
  parse_size: string;
}

function loadOracle(): OracleRow[] {
  const cell = (c: string): string | null => (c === '<NULL>' ? null : (JSON.parse(`"${c}"`) as string));
  const out: OracleRow[] = [];
  let section = '';
  for (const line of readFileSync(ORACLE, 'utf-8').split('\n')) {
    if (line.startsWith('#section ')) section = line.slice(9).trim();
    if (line === '' || line.startsWith('#') || line.startsWith('spelling\t')) continue;
    const f = line.split('\t');
    out.push({ section, spelling: cell(f[0]), reader_class: f[2], parse_size: f[3] });
  }
  return out;
}

const rows = loadOracle();
const compared = rows.filter((r) => r.section !== 'divergent');

async function realSql(): Promise<string> {
  const mod = (await import('../../../../cli/src/lib/kpi-read.ts')) as { EFFORT_FOLD_SQL?: unknown };
  const sql = mod.EFFORT_FOLD_SQL;
  expect(typeof sql).toBe('string');
  expect(sql as string).toMatch(/^CASE[\s\S]*END$/);
  return sql as string;
}

function sqlClasses(sql: string): (string | null)[] {
  const db = new Database(':memory:');
  try {
    const stmt = db.prepare(`SELECT ${sql} AS c FROM (SELECT ? AS effort)`);
    return compared.map((r) => (stmt.get(r.spelling) as { c: string }).c);
  } finally {
    db.close();
  }
}

function normalizerClass(v: string | null): string {
  const fn = (norm as unknown as Record<string, (x: string | null) => string | null>).normalizeEffort;
  expect(typeof fn).toBe('function');
  const t = fn(v);
  if (t === null) return '(none)';
  return ['XS', 'S', 'M', 'L', 'XL'].includes(t) ? t : '(other)';
}

/** The one comparator: rows where a reader's class differs from the oracle. */
function mismatches(classes: (string | null)[]): string[] {
  return compared.flatMap((r, i) => (classes[i] === r.reader_class ? [] : [`${JSON.stringify(r.spelling)}: ${classes[i]} != ${r.reader_class}`]));
}

describe('TD-495 P1 (AC7) — EFFORT_FOLD_SQL and normalizeEffort agree on every oracle row', () => {
  it('the extraction guard: the constant is a CASE…END string and NULL reads (none)', async () => {
    const sql = await realSql();
    const db = new Database(':memory:');
    expect((db.prepare(`SELECT ${sql} AS c FROM (SELECT NULL AS effort)`).get() as { c: string }).c).toBe('(none)');
    db.close();
  });

  it('the SQL equals the oracle on every snapshot, live and planted row', async () => {
    expect(mismatches(sqlClasses(await realSql()))).toEqual([]);
  });

  it('normalizeEffort equals the oracle on the same rows', () => {
    expect(mismatches(compared.map((r) => normalizerClass(r.spelling)))).toEqual([]);
  });

  it('the oracle reader_class agrees with parse_size outside #divergent, and DIFFERS inside it', () => {
    const asParse = (c: string) => (c === '(none)' || c === '(other)' ? '-' : c);
    for (const r of compared) expect(asParse(r.reader_class), JSON.stringify(r.spelling)).toBe(r.parse_size);
    const div = rows.filter((r) => r.section === 'divergent');
    expect(div.length).toBeGreaterThan(0);
    for (const r of div) {
      expect(asParse(r.reader_class), JSON.stringify(r.spelling)).not.toBe(r.parse_size);
      expect(normalizerClass(r.spelling)).toBe(r.reader_class);
    }
  });

  describe('mutation controls — each must change the SQL and produce a mismatch', () => {
    const TRIM = 'upper(trim(effort, char(32,9,10,11,12,13,160)))';
    const SIZES = ['XS', 'XL', 'S', 'M', 'L'];
    const arm = (k: string) => `(${TRIM} || ' ') GLOB '${k}[^A-Z0-9_]*'`;
    const mutations: [string, (s: string) => string][] = [
      ['M1 revert to LIKE arms', (s) => SIZES.reduce((acc, k) => acc.split(arm(k)).join(`effort LIKE '${k}%'`), s)],
      ['M2 drop upper(trim(...))', (s) => s.split(TRIM).join('effort')],
      ['M3 drop the XL arm', (s) => s.split(` WHEN ${arm('XL')} THEN 'XL'`).join('')],
      ['M4 unanchor the S arm', (s) => s.replace("GLOB 'S[^A-Z0-9_]*'", "GLOB '*S*'")],
    ];
    for (const [name, mutate] of mutations) {
      it(name, async () => {
        const original = await realSql();
        const mutated = mutate(original);
        expect(mutated).not.toBe(original);
        expect(mismatches(sqlClasses(mutated)).length).toBeGreaterThan(0);
      });
    }
  });
});
