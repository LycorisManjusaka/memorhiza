import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getHouseTimeZone, houseHHMM, houseMDHHMM, houseOpts, houseSameDay, houseWhen,
  partsInZone, processTimeZone, resetHouseTimeZone, setHouseTimeZone,
} from '@/lib/houseClock';

// 2026-11-29 03:41:49 UTC = 12:41:49 in Tokyo (+9) = 14:41:49 in Sakhalin (+11).
const T = Date.UTC(2026, 10, 29, 3, 41, 49);

test('house clock: the same instant reads two hours apart in Tokyo and Sakhalin', () => {
  assert.deepEqual(partsInZone(T, 'Asia/Tokyo'), { year: 2026, month: 11, day: 29, hour: 12, minute: 41, second: 49 });
  assert.deepEqual(partsInZone(T, 'Asia/Sakhalin'), { year: 2026, month: 11, day: 29, hour: 14, minute: 41, second: 49 });
});

test('house clock: formatters follow the zone that was set, not the runtime zone', () => {
  resetHouseTimeZone();
  assert.equal(setHouseTimeZone('Asia/Sakhalin'), true);
  assert.equal(getHouseTimeZone(), 'Asia/Sakhalin');
  assert.equal(houseHHMM(T), '14:41');
  assert.equal(houseMDHHMM(T), '11/29 14:41');
  assert.deepEqual(houseOpts({ hour: '2-digit' }), { hour: '2-digit', timeZone: 'Asia/Sakhalin' });
  assert.equal(new Date(T).toLocaleTimeString('en-GB', houseOpts({ hour: '2-digit', minute: '2-digit' })), '14:41');
  setHouseTimeZone('Asia/Tokyo');
  assert.equal(houseHHMM(T), '12:41');
  resetHouseTimeZone();
});

test('house clock: "same day" is judged on the house clock', () => {
  resetHouseTimeZone();
  // 13:30 UTC on Nov 29 = 22:30 Tokyo (still the 29th) = 00:30 Sakhalin (already the 30th).
  const late = Date.UTC(2026, 10, 29, 13, 30, 0);
  setHouseTimeZone('Asia/Tokyo');
  assert.equal(houseSameDay(T, late), true);
  assert.equal(houseWhen(late, T), '22:30');
  setHouseTimeZone('Asia/Sakhalin');
  assert.equal(houseSameDay(T, late), false);
  assert.equal(houseWhen(late, T), '11/30 00:30');
  resetHouseTimeZone();
});

test('house clock: unknown zone = the runtime zone, and nothing is added to the options', () => {
  resetHouseTimeZone();
  assert.equal(getHouseTimeZone(), undefined);
  assert.deepEqual(houseOpts({ hour: '2-digit' }), { hour: '2-digit' });
  const d = new Date(T);
  const two = (n: number) => String(n).padStart(2, '0');
  assert.equal(houseHHMM(T), `${two(d.getHours())}:${two(d.getMinutes())}`);
});

test('house clock: a zone name the runtime cannot format with is refused and changes nothing', () => {
  resetHouseTimeZone();
  assert.equal(setHouseTimeZone('Not/AZone'), false);
  assert.equal(setHouseTimeZone(''), false);
  assert.equal(setHouseTimeZone(undefined), false);
  assert.equal(getHouseTimeZone(), undefined);
});

test('house clock: the process zone is a name Intl accepts', () => {
  const z = processTimeZone();
  assert.ok(z.length > 0);
  assert.doesNotThrow(() => new Intl.DateTimeFormat('en-GB', { timeZone: z }));
});

test('house clock: the message time on screen goes through houseOpts', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'MessageBubble.tsx'), 'utf8');
  assert.match(src, /houseOpts\(\{ dateStyle: 'short', timeStyle: 'short', hour12: false \}\)/);
  assert.doesNotMatch(src, /toLocaleTimeString\(\)/);
});
