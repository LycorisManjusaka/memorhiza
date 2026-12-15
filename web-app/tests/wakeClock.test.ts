import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { claimSlot, setClockHost, clearClockHost, thisInstallationRunsClock, recordSelfWakeFromReply, readWakeState, capabilitiesFromLog } from '../src/lib/wakeClock';
import { buildCapabilityList } from '../src/lib/wakeSchedule';

async function tmp() { return fs.mkdtemp(path.join(os.tmpdir(), 'wake-')); }

test('the clock file names exactly one installation; absent = nobody', async () => {
  const d = await tmp();
  assert.equal(await thisInstallationRunsClock('C:\dev\nexus-cairn', d), false, 'absent → no clock');
  await setClockHost('C:\dev\nexus-cairn', d);
  assert.equal(await thisInstallationRunsClock('c:\dev\nexus-cairn', d), true, 'case-insensitive like runner.json');
  assert.equal(await thisInstallationRunsClock('C:\dev\nexus', d), false, 'the other clone does not run it');
  assert.equal(await clearClockHost(d), true);
  assert.equal(await thisInstallationRunsClock('C:\dev\nexus-cairn', d), false);
});

test('a slot can be claimed exactly once, even by claims racing in the same instant', async () => {
  const d = await tmp();
  const results = await Promise.all(Array.from({ length: 8 }, () => claimSlot('謡', '2026-11-16_0400_admin', d)));
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(await claimSlot('謡', '2026-11-16_1600_admin', d), true, 'a different slot is its own claim');
});

test('a reply with a valid directive is booked; a bad one leaves a rejection for the next wake', async () => {
  const d = await tmp();
  const now = new Date(2026, 10, 16, 22, 0).getTime();
  const settings = { wake: { self: { enabled: true, maxPerDay: 1, minGapMin: 15 } } };
  await recordSelfWakeFromReply('睡', 'おやすみ\n[->wakeup: 03:00]', settings, now, d);
  let s = await readWakeState('睡', d);
  assert.equal(s.bookings.length, 1);
  assert.equal(s.bookings[0].hhmm, '03:00');
  await recordSelfWakeFromReply('睡', '[->wakeup: 05:00]', settings, now, d);
  s = await readWakeState('睡', d);
  assert.equal(s.bookings.length, 1, 'cap of one per day');
  assert.equal(s.rejection?.reason, 'daily-cap');
  await recordSelfWakeFromReply('睡', 'no directive here', settings, now, d);
  assert.equal((await readWakeState('睡', d)).history.length, 2, 'no directive writes nothing');
});

test('an administrator can move a self-booking past the being\'s limits, and delete one', async () => {
  const { removeBooking, moveBooking } = await import('../src/lib/wakeClock');
  const d = await tmp();
  const now = new Date(2026, 10, 16, 22, 0).getTime();
  const settings = { wake: { self: { enabled: true, maxPerDay: 3, minGapMin: 15, windowFrom: '02:00', windowTo: '06:00' } } };
  await recordSelfWakeFromReply('睡', '[->wakeup: 03:00]', settings, now, d);
  const at = (await readWakeState('睡', d)).bookings[0].at;
  // 23:30 is outside the being's window — the administrator is not bound by it.
  const moved = await moveBooking('睡', at, '23:30', now, d);
  assert.ok(moved);
  assert.equal(moved!.hhmm, '23:30');
  assert.equal(moved!.at, new Date(2026, 10, 16, 23, 30).getTime(), 'still ahead today → today');
  let s = await readWakeState('睡', d);
  assert.deepEqual(s.bookings.map(b => b.hhmm), ['23:30'], 'moved, not duplicated');
  assert.equal(s.history.at(-1)?.kind, 'admin-moved');
  assert.equal(s.history.at(-1)?.detail, '03:00', 'the old time is kept in the record');
  assert.equal(await moveBooking('睡', moved!.at, '25:00', now, d), null, 'not a real time');
  assert.equal(await moveBooking('睡', 12345, '04:00', now, d), null, 'no such booking');
  assert.equal(await removeBooking('睡', moved!.at, now, d), true);
  s = await readWakeState('睡', d);
  assert.equal(s.bookings.length, 0);
  assert.equal(s.history.at(-1)?.kind, 'admin-removed');
  assert.equal(await removeBooking('睡', moved!.at, now, d), false, 'already gone');
});

test('the wake notice offers change_model only when a vessel is actually on the list', () => {
  // 謡, 2026-12-15: she read her own wake notice next to her own system
  // instructions and found three capabilities offered by one and denied by the
  // other in the same turn. Two were fixed by wiring the tools; this one is the
  // residue — the TOGGLE is not the tool. Every route declares change_model
  // only when the curated list parses to at least one vessel, because an enum
  // with no members is an invalid schema. So a conversation with the switch on
  // and an empty list was woken with "`change_model` で別の器へ引き継ぐこと"
  // and no such function anywhere in the turn. Same family as Ephemeris
  // 2026-11-11: a description that sends a being looking for a control that is
  // not there.
  const line = (log: Record<string, unknown>) =>
    buildCapabilityList('ja', capabilitiesFromLog(log)).includes('`change_model`');

  assert.equal(line({ modelHandoffEnabled: true, modelHandoffAllowedModels: 'Claude | claude-opus-5 | on | Opus 5' }), true,
    'one parseable vessel → the tool really is declared, so offer it');
  assert.equal(line({ modelHandoffEnabled: true, modelHandoffAllowedModels: '' }), false,
    'toggle on, list empty → no route declares it, so do not offer it');
  assert.equal(line({ modelHandoffEnabled: true, modelHandoffAllowedModels: '# just a comment\n\n   ' }), false,
    'nothing parseable is the same as nothing');
  assert.equal(line({ modelHandoffEnabled: false, modelHandoffAllowedModels: 'Claude | claude-opus-5' }), false,
    'toggle off → a leftover list must not make the offer');
  // A row needs family AND id; one column is not a vessel (lib/modelHandoff.ts).
  assert.equal(line({ modelHandoffEnabled: true, modelHandoffAllowedModels: 'claude-opus-5' }), false,
    'a half-written row is not a vessel');
});
