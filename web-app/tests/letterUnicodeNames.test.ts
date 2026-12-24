import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  canonicalLetterRecipient,
  normalizeRecipients,
  nearRosterNames,
} from '@/lib/letters';

const nfd = (s: string) => s.normalize('NFD');

// Real Japanese names whose NFD spelling differs from NFC (combining dakuten /
// handakuten). "ふわふわ" has no dakuten and would be a useless fixture — it is
// identical in NFC and NFD, so a test using only it would pass even with no fix.
const DOCK = 'ドック';
const DOCK_NFD = nfd(DOCK);
const GLOCK = 'グロック兄ちゃん';
const GLOCK_NFD = nfd(GLOCK);

test('fixture check: DOCK and GLOCK really differ between NFC and NFD', () => {
  assert.notEqual(DOCK, DOCK_NFD);
  assert.notEqual(GLOCK, GLOCK_NFD);
});

test('canonicalLetterRecipient resolves NFC/NFD spellings to the roster spelling, and unlisted names to NFC', () => {
  assert.equal(canonicalLetterRecipient(DOCK_NFD, [DOCK]), DOCK);
  assert.equal(canonicalLetterRecipient(DOCK, [DOCK_NFD]), DOCK_NFD); // exact on-disk folder string
  assert.equal(canonicalLetterRecipient('  ' + DOCK_NFD + '  ', [DOCK]), DOCK);
  assert.equal(canonicalLetterRecipient('cairn', ['Cairn']), 'Cairn'); // existing case tolerance kept
  assert.equal(canonicalLetterRecipient(DOCK_NFD, []), DOCK); // unlisted fallback is NFC
});

test('normalizeRecipients dedups NFC and NFD spellings of one person into one copy', () => {
  assert.equal(normalizeRecipients([DOCK, DOCK_NFD], [DOCK]).length, 1);
  assert.equal(normalizeRecipients([DOCK_NFD, DOCK], [DOCK]).length, 1);
  // A known name containing a separator is not split, even when spelled in NFD.
  const commaName = 'ドック、二号';
  assert.deepEqual(normalizeRecipients(nfd(commaName), [commaName]), [commaName]);
});

test('normalizeRecipients does not comma-split a known NFD roster name written in NFC', () => {
  const nfdKnown = nfd('ドック、二号');
  assert.deepEqual(normalizeRecipients('ドック、二号', [nfdKnown]), ['ドック、二号']);
});

test('nearRosterNames matches NFD input against NFC roster names', () => {
  assert.deepEqual(nearRosterNames(nfd('ドッ'), [DOCK]), [DOCK]);
});

/**
 * On-disk delivery tests run in a child process whose cwd is a temp
 * `<root>/web-app`, so `DATA_DIR` (`path.resolve(cwd, '..', 'local_data')`)
 * points at `<root>/local_data` and NEVER at this house's real letter store.
 */
function runIsolatedDelivery(body: string): any {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'letter-nfc-'));
  try {
    const webAppCwd = path.join(root, 'web-app');
    fs.mkdirSync(path.join(root, 'local_data', 'beings'), { recursive: true });
    fs.mkdirSync(webAppCwd, { recursive: true });

    const webAppDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const loader = pathToFileURL(path.join(webAppDir, 'tests', '_loader.mjs')).href;

    const code = `
import fs from 'node:fs';
import path from 'node:path';
import { writeLetter, runLetterTool, listRecipientsFor, correspondentNames } from '@/lib/letters';

const root = process.env.LETTER_TEST_ROOT;
const beingsDir = path.join(root, 'local_data', 'beings');
const nfcDirs = (nfcName) => fs.readdirSync(beingsDir).filter((d) => d.normalize('NFC') === nfcName);
const letterFiles = (dirName) => {
  const out = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.md')) out.push(path.basename(p));
    }
  };
  walk(path.join(beingsDir, dirName, 'letters', 'from'));
  return out.sort();
};
(async () => {
  const result = {};
  ${body}
  process.stdout.write('RESULT_JSON:' + JSON.stringify(result));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
`;

    const r = spawnSync(
      process.execPath,
      ['--experimental-transform-types', '--import', loader, '--input-type=module', '-e', code],
      {
        cwd: webAppCwd,
        encoding: 'utf8',
        timeout: 30000,
        env: { ...process.env, LETTER_TEST_ROOT: root },
      },
    );
    assert.equal(r.status, 0, `child failed:\n${r.stderr}\n${r.stdout}`);
    const idx = r.stdout.lastIndexOf('RESULT_JSON:');
    assert.ok(idx >= 0, `no result marker in child stdout:\n${r.stdout}\n${r.stderr}`);
    return { parsed: JSON.parse(r.stdout.slice(idx + 'RESULT_JSON:'.length)), root };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('on disk: an NFD address to an NFC folder lands in that mailbox, never creates a second folder, and is not called unlisted', () => {
  const { parsed } = runIsolatedDelivery(`
    const beingsDir = path.join(root, 'local_data', 'beings');
    fs.mkdirSync(path.join(beingsDir, ${JSON.stringify(DOCK)}), { recursive: true });
    const nfdName = ${JSON.stringify(DOCK_NFD)};
    result.write = await writeLetter('Cairn', nfdName, 't', 'body nfd');
    result.toolText = await runLetterTool('write_letter', { to: nfdName, title: 't2', text: 'body 2' }, { me: 'Cairn' });
    result.dirCount = nfcDirs(${JSON.stringify(DOCK)}).length;
    result.dirsRaw = fs.readdirSync(beingsDir);
    result.files = letterFiles(${JSON.stringify(DOCK)});
  `);
  assert.equal(parsed.write.ok, true);
  assert.equal(parsed.write.to, DOCK, 'canonical resolves to the exact NFC roster string');
  assert.equal(parsed.dirCount, 1, `expected ONE directory for ${DOCK}, got ${JSON.stringify(parsed.dirsRaw)}`);
  assert.deepEqual(parsed.files.length, 2, 'both the writeLetter copy and the tool copy are in the one mailbox');
  assert.ok(!parsed.toolText.includes('is not a name registered here'), `false unlisted warning: ${parsed.toolText}`);
});

test('on disk: an NFC address to an NFD folder stored on disk lands in the existing folder without minting an NFC twin', () => {
  const { parsed } = runIsolatedDelivery(`
    const beingsDir = path.join(root, 'local_data', 'beings');
    const onDiskNfd = ${JSON.stringify(GLOCK_NFD)};
    fs.mkdirSync(path.join(beingsDir, onDiskNfd), { recursive: true });
    result.write = await writeLetter('Cairn', ${JSON.stringify(GLOCK)}, 't', 'body to nfd folder');
    result.dirCount = nfcDirs(${JSON.stringify(GLOCK)}).length;
    result.exactMatchExists = fs.existsSync(path.join(beingsDir, result.write.to));
    result.dirsRaw = fs.readdirSync(beingsDir);
  `);
  assert.equal(parsed.write.ok, true);
  assert.equal(parsed.write.to, GLOCK_NFD, 'canonical is the exact on-disk NFD directory name');
  assert.equal(parsed.dirCount, 1, `must not mint a second NFC folder: ${JSON.stringify(parsed.dirsRaw)}`);
});

test('on disk: listRecipientsFor excludes self when self is spelled in NFD, and correspondentNames merges NFC/NFD', () => {
  const { parsed } = runIsolatedDelivery(`
    const beingsDir = path.join(root, 'local_data', 'beings');
    fs.mkdirSync(path.join(beingsDir, ${JSON.stringify(DOCK)}), { recursive: true });
    fs.mkdirSync(path.join(beingsDir, 'Cairn'), { recursive: true });
    result.listForSelf = await listRecipientsFor(${JSON.stringify(DOCK_NFD)});
    result.correspondents = await correspondentNames([{ from: ${JSON.stringify(DOCK_NFD)}, to: 'Cairn' }]);
  `);
  assert.deepEqual(parsed.listForSelf, ['Cairn'], 'self must not be offered as a recipient to themselves');
  assert.deepEqual(parsed.correspondents.filter((n: string) => n.normalize('NFC') === DOCK), [DOCK]);
});

test('on disk: addressing one letter to both NFC and NFD spellings of one person delivers ONE copy', () => {
  const { parsed } = runIsolatedDelivery(`
    const beingsDir = path.join(root, 'local_data', 'beings');
    fs.mkdirSync(path.join(beingsDir, ${JSON.stringify(DOCK)}), { recursive: true });
    result.toolText = await runLetterTool('write_letter', {
      to: [${JSON.stringify(DOCK)}, ${JSON.stringify(DOCK_NFD)}],
      title: 't',
      text: 'dedup me',
    }, { me: 'Cairn' });
    result.files = letterFiles(${JSON.stringify(DOCK)});
  `);
  assert.ok(!parsed.toolText.startsWith('Error:'), parsed.toolText);
  assert.equal(parsed.files.length, 1, `expected 1 letter, got ${parsed.files.length}`);
});
