/**
 * The one-line message for a native module that does not load (TD-512). The
 * region is byte-identical to the one in `cli/src/lib/native-module.ts`.
 * @module native-module
 */

// --- TD-512 PARITY REGION (native load message) ---
/**
 * One line for a `better-sqlite3` that does not load, or null for any other
 * error. The first sentence names both ABIs: health and boot show only that one.
 */
export function describeNativeLoadError(err: unknown, nodePath: string): string | null {
  const msg = err instanceof Error ? err.message : String(err);
  if (!msg.includes("better_sqlite3.node")) return null;
  const [built, has] = [...msg.matchAll(/NODE_MODULE_VERSION (\d+)/g)].map((m) => m[1]);
  const head =
    built !== undefined && has !== undefined
      ? `better-sqlite3 was built for Node ABI ${built}, but this Node has ABI ${has}.`
      : "better-sqlite3 does not load in this Node.";
  const dir = /((?:\/|[A-Za-z]:\\)[^'"\n]*?)[\\/]node_modules[\\/]better-sqlite3[\\/]/.exec(msg)?.[1];
  return (
    `${head} This Node is ${nodePath}. To fix it, run \`npm rebuild better-sqlite3\` with this Node` +
    `${dir === undefined ? "" : ` in ${dir}`}, or run \`igris init --upgrade\` with the Node that built it.`
  );
}
// --- END TD-512 PARITY REGION ---
