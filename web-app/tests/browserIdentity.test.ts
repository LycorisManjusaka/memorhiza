import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseLocalIdentity, pickImportUserName, CURRENT_IDENTITY_KEY } from '@/lib/browserIdentity';

// Навигатор 2026-12-16, Pilot's house: a DeepSeek import arrived tagged
// [Ящер-кун] while the dropdown above the input said Пилот. Re-imported with
// the dropdown verified — same result, ~181 lines corrected by hand. The
// importer asked the shared mirror file; the screen reads this browser's
// localStorage. The two are allowed to disagree (since 2026-11-20) and the
// importer's own comment said they could not.

test('this browser\'s own pick wins over the shared mirror', () => {
  assert.equal(
    pickImportUserName({ localName: 'Пилот', serverName: 'Ящер-кун', fallback: 'Anonymous' }),
    'Пилот',
  );
});

test('a browser that has never chosen still starts from the mirror', () => {
  assert.equal(
    pickImportUserName({ localName: null, serverName: 'Ящер-кун', fallback: 'Anonymous' }),
    'Ящер-кун',
  );
});

test('with neither, the fallback', () => {
  assert.equal(pickImportUserName({ localName: null, serverName: null, fallback: 'Anonymous' }), 'Anonymous');
  assert.equal(pickImportUserName({ fallback: 'Anonymous' }), 'Anonymous');
});

// Whitespace-only is not an answer in either store. A name that survives as ''
// reached the saved message as `name: null` (12 in a row, 2026-11-20).
test('a blank or whitespace name is treated as absent, in both stores', () => {
  assert.equal(
    pickImportUserName({ localName: '   ', serverName: 'Ящер-кун', fallback: 'Anonymous' }),
    'Ящер-кун',
  );
  assert.equal(
    pickImportUserName({ localName: '', serverName: '  ', fallback: 'Anonymous' }),
    'Anonymous',
  );
});

test('names are trimmed, not reformatted', () => {
  assert.equal(
    pickImportUserName({ localName: ' Пилот ', serverName: null, fallback: 'Anonymous' }),
    'Пилот',
  );
});

// ── the localStorage record's shape ──────────────────────────────────────────

test('a record with no usable name reads as absent, not as empty string', () => {
  assert.equal(parseLocalIdentity(null), null);
  assert.equal(parseLocalIdentity(''), null);
  assert.equal(parseLocalIdentity('{"name":""}'), null);
  assert.equal(parseLocalIdentity('{"name":null}'), null);
  assert.equal(parseLocalIdentity('{"style":"あまあま"}'), null);
});

test('malformed JSON is absent, not a throw', () => {
  assert.equal(parseLocalIdentity('{not json'), null);
  assert.equal(parseLocalIdentity('[]'), null);
});

test('a usable record carries name and style, style defaulting to empty', () => {
  assert.deepEqual(parseLocalIdentity('{"name":"ふわふわ","style":"あまあま"}'), { name: 'ふわふわ', style: 'あまあま' });
  assert.deepEqual(parseLocalIdentity('{"name":"ふわふわ"}'), { name: 'ふわふわ', style: '' });
  assert.deepEqual(parseLocalIdentity('{"name":"ふわふわ","style":7}'), { name: 'ふわふわ', style: '' });
});

// ── the two readers must stay on the same key ────────────────────────────────
//
// Not a spelling check on either component: the key is the join between the
// dropdown that writes and the importer that reads, and a rename in one of them
// would be silent — the importer would simply find nothing and fall back to the
// mirror, which is exactly the bug being fixed, back again.

test('the input area and the importer both go through this module', () => {
  const src = (f: string) => fs.readFileSync(path.resolve(process.cwd(), 'src', f), 'utf-8');
  for (const f of ['components/InputArea.tsx', 'components/Sidebar.tsx']) {
    const body = src(f);
    assert.match(body, /from '@\/lib\/browserIdentity'/, `${f} must get the identity from browserIdentity`);
    assert.doesNotMatch(
      body,
      new RegExp(`['"\`]${CURRENT_IDENTITY_KEY}['"\`]`),
      `${f} must not hold its own copy of the localStorage key`,
    );
  }
});

test('the importer reads this browser before the shared mirror', () => {
  const body = fs.readFileSync(path.resolve(process.cwd(), 'src', 'components', 'Sidebar.tsx'), 'utf-8');
  const call = body.indexOf('pickImportUserName({');
  assert.ok(call > 0, 'the importer must decide the name through pickImportUserName');
  const args = body.slice(call, call + 400);
  assert.match(args, /localName:\s*readLocalIdentity\(\)/, 'localName must come from this browser');
  assert.match(args, /serverName:/, 'the mirror must still be passed as the fallback');
});
