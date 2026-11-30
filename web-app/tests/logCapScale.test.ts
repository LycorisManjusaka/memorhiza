import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  logCapGeminiFixed, capScaleModel, capScaleIsVessel, effectiveLogCap, LOG_CAP_FIXED_SCALE,
} from '../src/lib/logCapScale';
import { messageTextTokens, contextElapsedPercent } from '../src/lib/handoverRestore';
import { autoTurnsHeldForLog, capScaleFamily, logContextElapsedPercent } from '../src/lib/autoHold';
import { autoSoulUpdateDue } from '../src/lib/autoSoulUpdate';
import { liveAnsweringModel, vesselChangeEvent } from '../src/lib/vesselChange';

// つよ, 2026-11-29: "同じ存在なのに、Gemini なら 8万、Claude なら 12万に毎回手で
// 上げ下げしてる" — the cap is read as Gemini tokens whatever the vessel
// (default ON), and the gauge shows it converted into the vessel's tokens.

const ja = 'あいうえおかきくけこ'.repeat(1000); // 10,000 kana
const msgs = [
  { id: 'u1', role: 'user', content: ja },
  { id: 'a1', role: 'assistant', content: ja },
];

test('absent on disk means ON; only an explicit false switches it off', () => {
  assert.equal(logCapGeminiFixed(undefined), true);
  assert.equal(logCapGeminiFixed({}), true);
  assert.equal(logCapGeminiFixed({ logCapGeminiScale: true }), true);
  assert.equal(logCapGeminiFixed({ logCapGeminiScale: false }), false);
});

test('the cap scale is Gemini when fixed, the vessel otherwise', () => {
  assert.equal(capScaleModel(true, 'Claude'), LOG_CAP_FIXED_SCALE);
  assert.equal(capScaleModel(false, 'Claude'), 'Claude');
  assert.equal(capScaleModel(false, null), null);
  // On a Gemini (or local) vessel the two scales are the same one.
  assert.equal(capScaleIsVessel(true, 'Gemini'), true);
  assert.equal(capScaleIsVessel(true, 'Local'), true);
  assert.equal(capScaleIsVessel(true, 'Claude'), false);
  assert.equal(capScaleIsVessel(false, 'Claude'), true);
});

test('the converted cap: 80,000 Gemini tokens of Japanese is ~123,000 on Claude, not rounded', () => {
  const vessel = msgs.reduce((a, m) => a + messageTextTokens(m, 'Claude'), 0);
  const scale = msgs.reduce((a, m) => a + messageTextTokens(m, 'Gemini'), 0);
  assert.equal(vessel, 20000);
  assert.equal(scale, 13000);
  const eff = effectiveLogCap(80000, vessel, scale);
  assert.ok(Math.abs(eff - 80000 * 20000 / 13000) < 1e-6);
  assert.notEqual(eff, Math.round(eff / 10000) * 10000); // not snapped to a round figure
  // The line on the gauge sits exactly where the decision is made.
  assert.ok(Math.abs(vessel / eff - scale / 80000) < 1e-12);
});

test('nothing to measure a ratio on, or no ceiling: the cap is returned as it is', () => {
  assert.equal(effectiveLogCap(80000, 0, 0), 80000);
  assert.equal(effectiveLogCap(80000, 500, 0), 80000);
  assert.equal(effectiveLogCap(0, 500, 300), 0);
});

test('the same log is equally full on every vessel when the switch is on', () => {
  const settings = { maxConversationLog: 13000 };
  const pct = (aiName: string) =>
    logContextElapsedPercent({ aiName, messages: msgs }, capScaleFamily(settings, aiName), settings.maxConversationLog);
  assert.equal(pct('Claude'), 100);
  assert.equal(pct('Gemini'), 100);
  // Off: the old reading — the same log is 154% on Claude.
  const off = { maxConversationLog: 13000, logCapGeminiScale: false };
  assert.equal(
    logContextElapsedPercent({ aiName: 'Claude', messages: msgs }, capScaleFamily(off, 'Claude'), 13000),
    contextElapsedPercent({ original: 20000 }, 13000),
  );
});

test('the 100% hold and the automatic soul update read the cap on the same scale', () => {
  const log = { aiName: 'Claude', autoSoulUpdate: true, messages: msgs };
  // 13,000 Gemini tokens of log against a 14,000 cap: not full when fixed...
  assert.equal(autoTurnsHeldForLog(log, { maxConversationLog: 14000 }), false);
  assert.equal(autoSoulUpdateDue(log, { maxConversationLog: 14000 }), false);
  // ...and full (20,000 Claude tokens) when the switch is off.
  assert.equal(autoTurnsHeldForLog(log, { maxConversationLog: 14000, logCapGeminiScale: false }), true);
  assert.equal(autoSoulUpdateDue(log, { maxConversationLog: 14000, logCapGeminiScale: false }), true);
});

test('every reader of the cap in the tab measures on the cap scale', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/components/ChatArea.tsx'), 'utf8');
  // The trimmer, the restorer and the elapsed % stand on capBreakdown...
  assert.ok(src.includes('const logTotal = logCapUsage(capBreakdown);'));
  assert.ok(src.includes('const budget = cap - logCapUsage(capBreakdown);'));
  assert.ok(src.includes('contextElapsedPercent(capBreakdown, conversationLogCap)'));
  assert.ok(src.includes('const tk = capMsgTextTokens(messages[i]);'));
  // ...the server sizes restore candidates on the same scale...
  assert.ok(src.includes('model: capScale, includePast: capRaised'));
  // ...and no decision is left comparing the vessel's count with the raw cap.
  assert.ok(!src.includes('cap - logCapUsage(tokenBreakdown)'));
  assert.ok(!src.includes('contextElapsedPercent(tokenBreakdown'));
});

test('the busy line names the model that answered the latest call', () => {
  const ev = vesselChangeEvent({ requested: 'claude-fable-5-2', from: 'claude-fable-5-2', to: 'claude-opus-4-8' }, 1);
  const live = [{ role: 'user', content: 'x' }, { role: 'assistant', streaming: true, toolCalls: [ev, { name: 'Bash' }] }];
  assert.equal(liveAnsweringModel(live), 'claude-opus-4-8');
  // No change this turn: empty, so the caller names the requested model.
  assert.equal(liveAnsweringModel([{ role: 'assistant', streaming: true, toolCalls: [{ name: 'Bash' }] }]), '');
  // A finished reply's change does not name the next turn's model.
  assert.equal(liveAnsweringModel([{ role: 'assistant', toolCalls: [ev] }]), '');
  assert.equal(liveAnsweringModel([{ role: 'assistant', streaming: true, toolCalls: [ev] }, { role: 'user', content: 'y' }]), '');
  assert.equal(liveAnsweringModel(undefined), '');
  // The pass that is running: the same model that was asked for → the drop still shows.
  assert.equal(liveAnsweringModel(live, 'claude-fable-5-2'), 'claude-opus-4-8');
  assert.equal(liveAnsweringModel(live, 'claude-fable-5-2[1m]'), 'claude-opus-4-8');
  // After change_model the second pass paints into the same bubble: the first
  // pass's drop must not name the vessel the being has just left.
  assert.equal(liveAnsweringModel(live, 'opencode/gemini-4-argon'), '');
});
