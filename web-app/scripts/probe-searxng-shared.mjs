// End-to-end: does an ADOPTED instance keep being usable, search after search?
//
// The unit test proves it against a stand-in HTTP server. This proves it
// against the production runner, the production webSearch, and whatever is
// really listening on this machine — which is the only place the measured
// defect ever appeared (pilot's house, 2026-12-27: adopted at 01:12:00, then
// '' for every search until the server was restarted).
//
// Run from web-app/:
//   node --experimental-transform-types scripts/probe-searxng-shared.mjs
//
// No model calls. It never kills an instance it did not spawn.

const runner = new URL('../src/lib/searxngRunner.ts', import.meta.url).href;
const { ensureSearxngRunning, searxngStatus, searxngIsInstalled, stopSearxng } = await import(runner);
const wt = new URL('../src/lib/webTools.ts', import.meta.url).href;
const { webSearch } = await import(wt);

const line = (k, v) => console.log(`${String(k).padEnd(26)} ${v}`);
line('cwd', process.cwd());
line('installed?', searxngIsInstalled());

const urls = [];
for (let i = 1; i <= 4; i++) {
  const t = Date.now();
  const u = await ensureSearxngRunning();
  const st = searxngStatus();
  urls.push(u);
  line(`call ${i}`, `${u || "'' (NO INSTANCE)"}  state=${st.state} owned=${String(st.owned)} ${Date.now() - t}ms`);
}

const allSame = urls.every((u) => u && u === urls[0]);
line('every call usable?', allSame ? 'YES' : 'NO — this is the defect');

// And a real search through it, so "usable" is not only a string.
try {
  const res = await webSearch('searxng windows', { maxResults: 3 });
  line('webSearch results', res.length);
  for (const r of res.slice(0, 3)) console.log(`   - ${r.title?.slice(0, 70)}`);
} catch (e) {
  line('webSearch', `threw: ${String(e?.message ?? e).slice(0, 140)}`);
}

// ⚠ Only clears OUR belief. With an adopted instance there is no child here, so
// nothing is killed and the other installations on this machine keep theirs.
const before = searxngStatus();
stopSearxng();
line('stopSearxng', `owned was ${String(before.owned)} → nothing of ours to kill`);
process.exit(0);
