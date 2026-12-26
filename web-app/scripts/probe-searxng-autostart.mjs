// End-to-end probe: does Memorhiza start its own search instance, by itself,
// and does a search then come back through it?
//
// Run from web-app/ (process.cwd() has to be the web-app directory, which is
// what a route sees):
//   node --experimental-transform-types scripts/probe-searxng-autostart.mjs
//
// Measures the real thing on purpose: the production runner, the production
// webSearch, and whatever Python this machine actually has. No model calls.

const t0 = Date.now();
const url = new URL('../src/lib/searxngRunner.ts', import.meta.url).href;
const { ensureSearxngRunning, searxngStatus, searxngIsInstalled, stopSearxng } = await import(url);
const wt = new URL('../src/lib/webTools.ts', import.meta.url).href;
const { webSearch, readSearxngSetting } = await import(wt);

const line = (k, v) => console.log(`${String(k).padEnd(28)} ${v}`);

line('cwd', process.cwd());
line('installed?', searxngIsInstalled());
line('setting', JSON.stringify(await readSearxngSetting()));

console.log('\n-- ensureSearxngRunning() --');
const started = Date.now();
const instance = await ensureSearxngRunning();
line('returned', instance || '(empty)');
line('took', `${((Date.now() - started) / 1000).toFixed(1)}s`);
line('status', JSON.stringify(searxngStatus()));

if (!instance) {
  console.log('\nFAIL: no instance.');
  process.exit(1);
}

console.log('\n-- webSearch through it (no searxngUrl passed: the real path) --');
for (const q of ['python', 'SearXNG json api', 'ACE-Step 1.5 XL']) {
  try {
    const r = await webSearch(q, { maxResults: 5 });
    line(q, `${r.length} results  first=${r[0]?.url ?? '(none)'}`);
  } catch (e) {
    line(q, `THREW: ${e?.message ?? e}`);
  }
}

console.log('\n-- a second ensure() must NOT start a second child --');
const pidBefore = searxngStatus().pid;
const again = await ensureSearxngRunning();
line('same url', again === instance);
line('same pid', searxngStatus().pid === pidBefore);

line('\ntotal', `${((Date.now() - t0) / 1000).toFixed(1)}s`);

// ⚠ MEASURED 2026-12-27: without this, the probe NEVER EXITS. The runner reads
// the child's piped output, and a live piped child keeps Node's event loop
// alive. The dev server never exits either, so nothing in Memorhiza itself ran
// into this; the first version of this probe hung for five minutes and had to
// be killed from outside. `unref()` is not the fix — it would leave the
// instance running after the probe is gone.
console.log('\nstopping the instance (a script has to; the server does it on exit)...');
stopSearxng();
await new Promise((r) => setTimeout(r, 1500));
process.exit(0);
