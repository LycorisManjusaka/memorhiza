import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  newVesselTracker, noteAnsweringModel, vesselChangeEvent, vesselChangesOf, sameVessel, VESSEL_CHANGE_EVENT,
} from '../src/lib/vesselChange';
import {
  wireForVessel, attachmentMaxDataUriLen, videoSplitThresholdBytes, readMediaMaxBytes, DATA_URI_FLOOR,
} from '../src/lib/mediaWireLimits';
import { replayableCalls } from '../src/lib/toolHistory';

const MiB = 1024 * 1024;

// ── vessel change ───────────────────────────────────────────────────────────

test('a turn answered by the requested model records nothing', () => {
  const t = newVesselTracker('claude-fable-5-2');
  for (let i = 0; i < 5; i++) assert.equal(noteAnsweringModel(t, 'claude-fable-5-2'), null);
});

test('fallback before the first answer: one change, from the REQUESTED model', () => {
  // The shape of all 8 recorded drops: the first completed call already names
  // the fallback, and every later call repeats it.
  const t = newVesselTracker('claude-fable-5-2');
  assert.deepEqual(noteAnsweringModel(t, 'claude-opus-4-8'),
    { requested: 'claude-fable-5-2', from: 'claude-fable-5-2', to: 'claude-opus-4-8' });
  assert.equal(noteAnsweringModel(t, 'claude-opus-4-8'), null);
  assert.equal(noteAnsweringModel(t, 'claude-opus-4-8'), null);
});

test('a change in the middle of a turn is reported at the call where it happened', () => {
  const t = newVesselTracker('claude-fable-5-2');
  assert.equal(noteAnsweringModel(t, 'claude-fable-5-2'), null);
  assert.equal(noteAnsweringModel(t, 'claude-fable-5-2'), null);
  const c = noteAnsweringModel(t, 'claude-opus-4-8');
  assert.equal(c?.from, 'claude-fable-5-2');
  assert.equal(c?.to, 'claude-opus-4-8');
  // …and coming back is a change too.
  assert.equal(noteAnsweringModel(t, 'claude-fable-5-2')?.to, 'claude-fable-5-2');
});

test('a dated id, a [1m] suffix, synthetic and missing ids are not a change', () => {
  assert.ok(sameVessel('claude-haiku-4-5', 'claude-haiku-4-5-20251001'));
  assert.ok(sameVessel('claude-opus-5[1m]', 'claude-opus-5'));
  assert.ok(!sameVessel('claude-opus-5', 'claude-opus-5-5'));
  const t = newVesselTracker('claude-haiku-4-5');
  assert.equal(noteAnsweringModel(t, 'claude-haiku-4-5-20251001'), null);
  assert.equal(noteAnsweringModel(t, '<synthetic>'), null);
  assert.equal(noteAnsweringModel(t, undefined), null);
  assert.equal(noteAnsweringModel(t, ''), null);
});

test('the entry is an event: the tag reads it back, tool replay never sees it', () => {
  const ev = vesselChangeEvent({ requested: 'claude-fable-5-2', from: 'claude-fable-5-2', to: 'claude-opus-4-8' }, 123);
  assert.equal(ev.kind, 'event');
  assert.equal(ev.name, VESSEL_CHANGE_EVENT);
  const calls = [{ name: 'Read', input: { file_path: 'a' }, at: 1 }, ev, { name: 'Grep', input: {}, at: 200 }];
  assert.deepEqual(vesselChangesOf(calls), ['claude-opus-4-8']);
  assert.deepEqual(vesselChangesOf(undefined), []);
  assert.deepEqual(vesselChangesOf([{ name: 'partner interjection', kind: 'event', input: { to: 'x' } }]), []);
  // Display-only: the replay builder is given the same list and must not carry
  // a model name to any model.
  const replay = replayableCalls({ toolCalls: calls });
  assert.deepEqual(replay.map(c => c.name), ['Read', 'Grep']);
});

test('route.ts records the change before the tool calls of the same message, main chain only', () => {
  const src = fs.readFileSync('src/app/api/chat/route.ts', 'utf8');
  const i = src.indexOf('noteAnsweringModel(vesselTracker');
  assert.ok(i > 0);
  assert.ok(src.lastIndexOf('!(msg as any).parent_tool_use_id', i) > i - 200, 'subagent messages are skipped');
  // The needle moved 2026-12-09: the mcp-prefix strip became `oauthCallName`
  // (lib/oauthToolResults), shared with the id map that lets a result find its
  // own call. The invariant asserted here is unchanged — the vessel-change
  // entry is enqueued AHEAD of that message's tool calls.
  const j = src.indexOf('name: oauthCallName(b.name)', i);
  assert.ok(j > i, 'the change entry is enqueued ahead of that message\'s tool calls');
});

// ── per-wire attachment limits ──────────────────────────────────────────────

test('wireForVessel mirrors the route branches', () => {
  assert.equal(wireForVessel('Gemini', 'gemini-4-argon'), 'gemini-google');
  assert.equal(wireForVessel('Gemini', 'opencode/gemini-4-argon'), 'gemini-opencode');
  assert.equal(wireForVessel('GLM', 'glm-5.3'), 'glm-zai');
  assert.equal(wireForVessel('GLM', 'digitalocean/glm-5.3'), 'other');
  assert.equal(wireForVessel('GLM', 'opencode/glm-5.3'), 'other');
  assert.equal(wireForVessel('MiniMax', 'MiniMax-M3'), 'minimax');
  assert.equal(wireForVessel('MiMo', 'mimo-v2.6-pro'), 'mimo');
  assert.equal(wireForVessel('MiMo', 'opencode/mimo-v2.6-pro'), 'other');
  assert.equal(wireForVessel('Qwen', 'qwen4-max'), 'other');
  assert.equal(wireForVessel(undefined, undefined), 'other');
});

test('the attachment limit only ever loosens, and only for audio/video on measured wires', () => {
  // Unmeasured wires and non-media files: exactly the old 20 MiB.
  assert.equal(attachmentMaxDataUriLen('other', 'video/mp4'), DATA_URI_FLOOR);
  assert.equal(attachmentMaxDataUriLen('glm-zai', 'image/png'), DATA_URI_FLOOR);
  assert.equal(attachmentMaxDataUriLen('glm-zai', 'application/pdf'), DATA_URI_FLOOR);
  for (const w of ['gemini-google', 'gemini-opencode', 'mimo', 'glm-zai', 'minimax', 'other'] as const) {
    for (const m of ['video/mp4', 'audio/mpeg', 'image/png', undefined]) {
      assert.ok(attachmentMaxDataUriLen(w, m) >= DATA_URI_FLOOR, `${w} ${m} never stricter than before`);
    }
  }
  // Measured wires: the base64 length of the SAME number Read uses.
  const b64 = (n: number) => Math.ceil(n / 3) * 4;
  assert.equal(attachmentMaxDataUriLen('glm-zai', 'video/mp4'), b64(readMediaMaxBytes('glm-zai')));
  assert.equal(attachmentMaxDataUriLen('minimax', 'video/mp4'), b64(readMediaMaxBytes('minimax')));
  // A 60 MiB video on Z.AI's GLM used to be refused here; it passes now.
  assert.ok(b64(60 * MiB) > DATA_URI_FLOOR);
  assert.ok(b64(60 * MiB) < attachmentMaxDataUriLen('glm-zai', 'video/mp4'));
});

test('the video splitter triggers at the old 15 MiB unless the wire takes more', () => {
  assert.equal(videoSplitThresholdBytes('other'), 15 * MiB);
  assert.equal(videoSplitThresholdBytes('glm-zai'), readMediaMaxBytes('glm-zai'));
  assert.equal(videoSplitThresholdBytes('gemini-google'), readMediaMaxBytes('gemini-google'));
});

test('one table: Read, the preflight and the splitter all read mediaWireLimits', () => {
  const route = fs.readFileSync('src/app/api/chat/route.ts', 'utf8');
  assert.ok(!/DATA_URI_MAX\s*=\s*20/.test(route), 'no private 20 MiB left in the preflight');
  assert.match(route, /attachmentMaxDataUriLen\(attachWire, media\.mimeType\)/);
  const input = fs.readFileSync('src/components/InputArea.tsx', 'utf8');
  assert.match(input, /videoSplitThresholdBytes\(wireForVessel\(aiName, specificModel\)\)/);
  const read = fs.readFileSync('src/lib/readToolMedia.ts', 'utf8');
  assert.ok(!read.includes('export function readMediaMaxBytes'), 'the table is not duplicated');
});
