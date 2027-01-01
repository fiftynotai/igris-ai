/**
 * Test helper (TD-512): a second Node ABI without a second Node. Each stub runs
 * this process's Node with a preload that makes loading `better_sqlite3.node` fail
 * with the error text of a real ABI mismatch.
 */

import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const BUILT_ABI = "901";
export const HAS_ABI = "902";

/** Write the preload to `dir` and return its path. Use it through `--require`. */
export function writeWrongAbiPreload(dir: string): string {
  const file = join(dir, "wrong-abi.cjs");
  writeFileSync(
    file,
    `const load = process.dlopen;
process.dlopen = function (m, f, ...rest) {
  if (!/better_sqlite3\\.node$/.test(f)) return load.call(process, m, f, ...rest);
  const e = new Error("The module '" + f + "'\\nwas compiled against a different Node.js version using\\n" +
    "NODE_MODULE_VERSION ${BUILT_ABI}. This version of Node.js requires\\nNODE_MODULE_VERSION ${HAS_ABI}. " +
    "Please try re-compiling or re-installing\\nthe module (for instance, using \`npm rebuild\` or \`npm install\`).");
  e.code = "ERR_DLOPEN_FAILED";
  throw e;
};
`,
  );
  return file;
}

/** Write an executable `node` of the wrong ABI to `dir` and return its path. */
export function writeWrongAbiNode(dir: string): string {
  const node = join(dir, "node");
  writeFileSync(node, `#!/bin/sh\nexec "${process.execPath}" --require "${writeWrongAbiPreload(dir)}" "$@"\n`);
  chmodSync(node, 0o755);
  return node;
}
