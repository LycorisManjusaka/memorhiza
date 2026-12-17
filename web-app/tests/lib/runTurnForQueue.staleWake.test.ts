/**
 * A wake the stock kept too long — end to end (2026-12-16, トカゲくん).
 *
 * WHY THIS FILE AND NOT ONLY turnQueue.test.ts: the unit tests there prove the
 * ORDER changes. What a person actually reported is that the BEING was told
 * the wrong hour, and the hour lives in `nexus.full`, which travels through
 * lib/slimHistory.wireContent and only reaches the model if the batch was
 * composed the way the split intended. Three modules have to agree for the fix
 * to be real, so the assertions below read the request body — the bytes the
 * model is actually sent — rather than the return value of the split.
 *
 * MEASURED on the work PC: カルド's 02:00 timed wake never fired (the other
 * seven siblings woke; the cause is on that machine). It sat in the stock. At
 * 12:43 he wrote to him and the being「2026/12/16 2:00にいるかのように起きた」.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { runTurnForQueue, type RunTurnDeps } from '@/lib/runTurnForQueue';
import type { QueueItem } from '@/lib/turnQueue';

const frame = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;

function bodyOf(frames: string[]) {
  const enc = new TextEncoder();
  let i = 0;
  return {
    getReader() {
      return {
        read: async () =>
          i >= frames.length ? { done: true, value: undefined } : { done: false, value: enc.encode(frames[i++]) },
        cancel: async () => {},
        releaseLock: () => {},
        closed: Promise.resolve(undefined),
      };
    },
  };
}

const NOW = 1_000_000_000_000;
const HOURS_10 = NOW - 10 * 60 * 60_000 - 43 * 60_000;   // his exact gap
const COVENANT = '定刻（02:00）になったため、自律ターンが開始されました。\n\n今あなたが使える手段：…';
const ONE_LINE = '定刻（02:00）になったため、自律ターンが開始されました。';

function wakeItem(at: number): QueueItem {
  return {
    id: 'w', at, kind: 'system', from: 'MEMORHIZA',
    payload: { text: ONE_LINE, fullText: COVENANT, purpose: 'wake' },
  } as unknown as QueueItem;
}
function msgItem(id: string, at: number): QueueItem {
  return { id, at, kind: 'user_message', from: 'トカゲくん', payload: { text: `hello from ${id}` } } as unknown as QueueItem;
}

type Msg = { id: string; role: string; content: string; nexus?: { full?: string } };

function rig(over: Partial<RunTurnDeps> = {}) {
  const saves: Array<Record<string, unknown>> = [];
  const bodies: Array<Record<string, unknown>> = [];
  const log = { id: 'c1', updatedAt: 5, aiName: 'Local', messages: [] as Msg[] };
  const deps: RunTurnDeps = {
    loadLog: async () => log,
    saveLog: async (_c, logData) => { saves.push(logData); return { ok: true }; },
    chatPost: async (req) => {
      bodies.push(JSON.parse(await req.text()));
      return { ok: true, status: 200, body: bodyOf([frame({ type: 'text', content: 'ok' })]) } as unknown as Response;
    },
    globalSettings: {},
    enableReadConversation: false,
    folderDefaults: { aiName: 'Local', folderName: 'Default', systemPrompt: '', specificModel: '', modelParams: {} },
    newId: () => 'minted',
    nowMs: () => NOW,
    clientId: 'runner:test',
    origin: 'http://localhost:3000',
    injectTurnId: 'turn_test',
    ...over,
  };
  return { deps, saves, bodies };
}

/** The text the MODEL received for each user turn, in order. */
const sentUserTexts = (r: ReturnType<typeof rig>) =>
  (r.bodies[0].messages as Msg[]).filter((m) => m.role === 'user').map((m) => m.content);

test('stale wake: the hour is NOT asserted to the being, and the fact still lands in the log', async () => {
  const r = rig();
  const res = await runTurnForQueue(
    'Default', 'c1',
    [wakeItem(HOURS_10), msgItem('mine', NOW)],
    { ...r.deps, startedUnattended: false },
  );
  assert.equal(res.ok, true);

  const sent = sentUserTexts(r);
  // 動かさない: the covenant — the text that says what time it is — never
  // reaches the model.
  assert.ok(!sent.some((t) => t.includes('今あなたが使える手段')), 'the covenant must not travel');
  // 届いた: the one-line fact does, in its own message, before his words.
  assert.ok(sent[0].includes('定刻（02:00）'), 'the wake is still delivered as a plain message');
  assert.ok(sent[sent.length - 1].includes('hello from mine'), 'his message is the newest turn');

  // And it is in the transcript, so tomorrow's reader sees that it arrived.
  const stored = (r.saves[0].messages as Msg[]).filter((m) => m.role === 'user');
  assert.equal(stored.length, 2);
  assert.ok(stored[0].content.includes('定刻（02:00）'));
});

test('CONTROL: when the wake itself started the pass, the covenant travels as before', async () => {
  // The 2026-12-12 case. Same items, same clock, one flag different — if this
  // ever stops sending the covenant, a being wakes with no framing at all.
  const r = rig();
  await runTurnForQueue(
    'Default', 'c1',
    [wakeItem(HOURS_10), msgItem('mine', NOW)],
    { ...r.deps, startedUnattended: true },
  );
  const sent = sentUserTexts(r);
  assert.ok(sent[sent.length - 1].includes('今あなたが使える手段'), 'the covenant is the newest turn');
});

test('CONTROL: a caller that says nothing about who started the pass keeps the old behaviour', async () => {
  const r = rig();
  await runTurnForQueue('Default', 'c1', [wakeItem(HOURS_10), msgItem('mine', NOW)], r.deps);
  const sent = sentUserTexts(r);
  assert.ok(sent[sent.length - 1].includes('今あなたが使える手段'));
});

test("stale wake: today's administrator note is not appended to a covenant nobody is sent", async () => {
  // The note is fetched for the hour the turn RUNS in. Appending it to a
  // covenant that is not travelling would write today's note into the log as
  // if it had been delivered.
  let asked = 0;
  const r = rig();
  await runTurnForQueue(
    'Default', 'c1',
    [wakeItem(HOURS_10), msgItem('mine', NOW)],
    { ...r.deps, startedUnattended: false, wakeAdminNote: async () => { asked++; return 'NOTE-OF-THE-HOUR'; } },
  );
  assert.equal(asked, 0, 'not even asked when no covenant is being sent');
  const stored = (r.saves[0].messages as Msg[]);
  assert.ok(!JSON.stringify(stored).includes('NOTE-OF-THE-HOUR'));
});

test('CONTROL: a due wake still gets the hour note', async () => {
  const r = rig();
  await runTurnForQueue(
    'Default', 'c1',
    [wakeItem(NOW - 5 * 60_000), msgItem('mine', NOW)],
    { ...r.deps, startedUnattended: false, wakeAdminNote: async () => 'NOTE-OF-THE-HOUR' },
  );
  const sent = sentUserTexts(r);
  assert.ok(sent[sent.length - 1].includes('NOTE-OF-THE-HOUR'));
});

/**
 * The WIRING, checked here because no unit test can see it.
 *
 * `startedUnattended` is optional, and absent means "keep the old behaviour".
 * That default is deliberate (every pre-2026-12-17 caller), but it also means
 * a call site that stops passing the flag loses the rule SILENTLY — the exact
 * shape of failure this house keeps measuring. So the one real call site is
 * asserted to pass it.
 *
 * Reading the source, not a regex over the whole file: the check is "the
 * argument is present in the runTurnForQueue call", which survives
 * reformatting, renamed locals and reordered keys. Spelling out the expression
 * would be the brittle version that broke eight tests this week.
 */
test('wiring: the tick route tells runTurnForQueue who started the pass', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/app/api/runner/tick/route.ts'), 'utf8');
  const at = src.indexOf('runTurnForQueue(');
  assert.ok(at > 0, 'the call site still exists');
  // The object literal of that call: from the call to the line that closes it.
  const block = src.slice(at, src.indexOf('\n        });', at));
  assert.ok(block.includes('startedUnattended'), 'the flag is passed');
  assert.ok(/passIsUnattended\s*\(/.test(block), 'and it is the same question the hold and the interval ask');
});
