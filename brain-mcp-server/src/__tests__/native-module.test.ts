/**
 * TD-512 — a brain that cannot load better-sqlite3 says so in one line, on stderr
 * and in its answer to the client's first request. The wrong ABI comes from a
 * preload that fails the load with the error text of a real mismatch.
 *
 * ENV. The child gets an explicit minimal env with a fresh HOME and IGRIS_BRAIN_DIR.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HEAD = 'better-sqlite3 was built for Node ABI 901, but this Node has ABI 902.';
const INITIALIZE = '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{}}\n';

describe('the message region', () => {
  it('is byte-identical in the brain and the CLI', () => {
    const region = (file: string): string => {
      const text = readFileSync(join(ROOT, '..', file), 'utf-8');
      const from = text.indexOf('// --- TD-512 PARITY REGION');
      const to = text.indexOf('// --- END TD-512 PARITY REGION');
      expect(from, file).toBeGreaterThan(-1);
      expect(to, file).toBeGreaterThan(from);
      return text.slice(from, to);
    };
    expect(region('brain-mcp-server/src/native-module.ts')).toBe(region('cli/src/lib/native-module.ts'));
  });
});

describe('startup under a wrong ABI', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'td512-brain-'));
    mkdirSync(join(home, '.igris', 'memory'), { recursive: true });
    writeFileSync(
      join(home, 'wrong-abi.cjs'),
      `const load = process.dlopen;
process.dlopen = function (m, f, ...rest) {
  if (!/better_sqlite3\\.node$/.test(f)) return load.call(process, m, f, ...rest);
  throw new Error("The module '" + f + "'\\nwas compiled against a different Node.js version using\\nNODE_MODULE_VERSION 901. This version of Node.js requires\\nNODE_MODULE_VERSION 902. Please try re-compiling.");
};
`,
    );
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  /** Start the brain. `input` null keeps stdin open and silent. */
  function start(args: string[], input: string | null, late = ''): Promise<{ code: number | null; out: string; err: string }> {
    return new Promise((done) => {
      const child = spawn(
        process.execPath,
        ['--require', join(home, 'wrong-abi.cjs'), '--import', 'tsx', 'src/index.ts', ...args],
        {
          cwd: ROOT,
          env: {
            HOME: home,
            IGRIS_BRAIN_DIR: join(home, '.igris'),
            PATH: process.env.PATH ?? '',
            TMPDIR: tmpdir(),
            BRAIN_API_KEY: 'test-key',
          },
        },
      );
      let out = '';
      let err = '';
      child.stdout.on('data', (d: Buffer) => (out += d.toString()));
      child.stderr.on('data', (d: Buffer) => {
        err += d.toString();
        if (late !== '') setTimeout(() => child.stdin.write(late), 200);
      });
      child.stdin.on('error', () => undefined);
      if (input !== null) child.stdin.write(input);
      child.on('close', (code) => done({ code, out, err }));
    });
  }

  function expectOneLine(err: string): void {
    expect(err.split('\n').filter((l) => l.includes('better-sqlite3'))).toHaveLength(1);
    expect(err).toContain(`[brain] ${HEAD}`);
    expect(err).not.toContain('NODE_MODULE_VERSION');
    expect(err).not.toMatch(/^\s+at /m); // no stack
  }

  it('stdio: one stderr line, the same line as the answer to the first request, exit 1', async () => {
    const r = await start([], `{"jsonrpc":"2.0","method":"a notification"}\n${INITIALIZE.slice(0, 20)}`, INITIALIZE.slice(20));
    expect(r.code).toBe(1);
    expectOneLine(r.err);
    const answer = JSON.parse(r.out) as { id: number; error: { code: number; message: string } };
    expect(answer.id).toBe(0);
    expect(answer.error.code).toBe(-32603);
    expect(answer.error.message).toContain(HEAD);
  }, 60_000);

  it('stdio: a silent client does not keep it alive', async () => {
    const r = await start([], null);
    expect(r.code).toBe(1);
    expect(r.out).toBe('');
    expectOneLine(r.err);
  }, 60_000);

  it('http: one stderr line, exit 1', async () => {
    const r = await start(['--http'], INITIALIZE);
    expect(r.code).toBe(1);
    expect(r.out).toBe(''); // it does not read stdin
    expectOneLine(r.err);
  }, 60_000);
});
