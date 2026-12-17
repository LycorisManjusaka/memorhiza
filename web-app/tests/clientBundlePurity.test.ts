import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';

/**
 * A `'use client'` component and everything it statically imports is compiled
 * into the BROWSER bundle. Node builtins do not exist there, so one such import
 * anywhere in that graph makes the dev server refuse to build the whole app —
 * not the page, the app.
 *
 * On 2026-12-18 this happened: lib/voiceQuirks.ts (pure rules, imported by a
 * client panel) gained a one-line `quirksJsonPath()` helper, which imported
 * lib/voicechangerPaths.ts, which imports `fs`. Typecheck passed. All 2540
 * tests passed. The build died, and it died on 3000 — the tree the whole house
 * updates FROM — so the failure was discovered by a person looking at a red
 * screen, hours later, in another timezone of the work.
 *
 * ⚠ What this checks and does not check:
 *   - It follows STATIC imports only (`import x from '...'`). A deferred
 *     `await import('fs')` inside a function is invisible here and is also a
 *     real way to break a client bundle. Not covered.
 *   - It follows `@/lib/...` and relative paths that land inside src/. It does
 *     not resolve node_modules.
 *   - A component without the `'use client'` marker that is rendered by one
 *     that has it is also client code. Those are found through the import walk
 *     below, which crosses src/components as well as src/lib.
 */

const SRC = path.resolve(process.cwd(), 'src');
const NODE_BUILTINS = new Set([
  'fs', 'fs/promises', 'path', 'child_process', 'os', 'crypto', 'net', 'http',
  'https', 'stream', 'zlib', 'worker_threads', 'readline', 'tty', 'dns',
]);

function sourceOf(file: string): string {
  return fs.readFileSync(file, 'utf-8');
}

/**
 * Every module specifier in a static `import ... from '<spec>'` or
 * `export ... from`, EXCLUDING `import type` / `export type`.
 *
 * ⚠ The type-only exclusion is not pedantry — it is the difference between a
 * real edge and a false one. `import type { SoulBackupInfo } from
 * '@/lib/systemPromptStorage'` is erased before the bundler sees it, so that
 * module's `fs` never reaches the browser. The first version of this walker
 * did not exclude it and reported a second, imaginary fault next to the real
 * one; a reader would have spent the evening on a file that was never broken.
 */
function staticImports(src: string): string[] {
  const out: string[] = [];
  const re = /(?:^|\n)\s*(?:import|export)(?!\s+type\s)[\s\S]{0,400}?\sfrom\s+['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) out.push(m[1]);
  // bare side-effect imports: import 'x';
  const re2 = /(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g;
  while ((m = re2.exec(src))) out.push(m[1]);
  return out;
}

/** Resolve a specifier to a file inside src/, or null if it is not ours. */
function resolveLocal(spec: string, fromFile: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith('./') || spec.startsWith('../')) base = path.resolve(path.dirname(fromFile), spec);
  else return null;
  for (const ext of ['.ts', '.tsx', '/index.ts', '/index.tsx', '']) {
    const cand = base + ext;
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
  }
  return null;
}

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, out);
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Entry points: every file that declares itself client code. */
export function clientEntryPoints(): string[] {
  return walkFiles(SRC).filter(f => /^\s*['"]use client['"]/.test(sourceOf(f)));
}

/**
 * Walk the static import graph from `entries` and return every (module, builtin)
 * pair reachable, with the chain that reaches it. The chain is the useful part:
 * "fs is in the bundle" is not actionable, "this panel → these rules → these
 * paths → fs" names the single edge to cut.
 */
export function builtinsReachableFrom(entries: string[]): { builtin: string; chain: string[] }[] {
  const found: { builtin: string; chain: string[] }[] = [];
  const seen = new Set<string>();
  const stack: { file: string; chain: string[] }[] = entries.map(f => ({ file: f, chain: [f] }));
  while (stack.length) {
    const { file, chain } = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const src = sourceOf(file);
    for (const spec of staticImports(src)) {
      if (NODE_BUILTINS.has(spec) || spec.startsWith('node:')) {
        found.push({ builtin: spec, chain });
        continue;
      }
      const local = resolveLocal(spec, file);
      if (local) stack.push({ file: local, chain: [...chain, local] });
    }
  }
  return found;
}

const rel = (f: string) => path.relative(SRC, f).replace(/\\/g, '/');

test('no node builtin is reachable from a client component', () => {
  const entries = clientEntryPoints();
  assert.ok(entries.length > 5, `expected many client entry points, found ${entries.length}`);

  const hits = builtinsReachableFrom(entries);
  const msg = hits
    .map(h => `  ${h.builtin}  via  ${h.chain.map(rel).join(' -> ')}`)
    .join('\n');
  assert.deepStrictEqual(
    hits.map(h => h.builtin),
    [],
    `node builtins reachable from client code — the dev server will not build:\n${msg}`,
  );
});

test('the rules module for quirks stays free of node builtins', () => {
  // The specific edge that broke 2026-12-18, named so a future reader sees why
  // quirksJsonPath lives in voicechangerPaths.ts and not next to its rules.
  const file = path.join(SRC, 'lib', 'voiceQuirks.ts');
  const hits = builtinsReachableFrom([file]);
  assert.deepStrictEqual(hits.map(h => h.builtin), []);
});

test('the walker actually sees a builtin when one is present', () => {
  // Without this, the two tests above would also pass if the import regex
  // silently matched nothing — a green that means "I read no imports".
  const serverOnly = path.join(SRC, 'lib', 'voicechangerPaths.ts');
  const hits = builtinsReachableFrom([serverOnly]);
  assert.ok(hits.some(h => h.builtin === 'fs'), 'walker failed to see fs in a module that imports it');
});
