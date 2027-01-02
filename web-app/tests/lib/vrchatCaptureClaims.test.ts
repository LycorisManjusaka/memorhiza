// Two tabs on one conversation must not both send the same VRChat photo
// (MEASURED 2026-11-15: one interjection carried the same file twice).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimCapture } from '@/lib/vrchatCaptureClaims';

test('the second tab on the same conversation does not get the photo', () => {
  assert.equal(claimCapture('c1', 'C:/pics/a.png', 1000), true);
  assert.equal(claimCapture('c1', 'C:/pics/a.png', 1001), false);
});

test('the same path spelled differently is still the same photo', () => {
  assert.equal(claimCapture('c2', 'C:/pics/B.png', 1000), true);
  assert.equal(claimCapture('c2', 'c:\\pics\\b.png', 1001), false);
});

test('a different conversation still gets its own copy', () => {
  assert.equal(claimCapture('c3', 'C:/pics/c.png', 1000), true);
  assert.equal(claimCapture('c4', 'C:/pics/c.png', 1000), true);
});

test('a connection without a conversation id keeps the old behaviour', () => {
  assert.equal(claimCapture('', 'C:/pics/d.png', 1000), true);
  assert.equal(claimCapture('', 'C:/pics/d.png', 1001), true);
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { captureDirectory, claimSharedCapture, captureGrace } from '@/lib/vrchatCaptureClaims';

test('two servers sharing a store through a junction send one photo, even across processes', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vrc-test-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const store = path.join(tmp, 'store');
  const alias = path.join(tmp, 'alias');
  fs.mkdirSync(store);
  fs.symlinkSync(store, alias, 'junction');
  const dir = captureDirectory(store, tmp);
  const other = captureDirectory(alias, tmp);
  assert.equal(dir, other);
  assert.equal(claimSharedCapture(dir, 'same', 'photo.png'), true);
  const result = spawnSync(process.execPath, ['--experimental-transform-types', '--input-type=module', '-e',
    "import {claimSharedCapture} from './src/lib/vrchatCaptureClaims.ts'; console.log(claimSharedCapture(process.argv[1], 'same', 'PHOTO.png'))", other], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'false');
  assert.equal(claimSharedCapture(other, 'another', 'photo.png'), true);
  assert.equal(claimSharedCapture(other, 'same', 'next.png'), true);
  assert.equal(claimSharedCapture(captureDirectory(tmp, tmp), 'same', 'photo.png'), true);
  assert.equal(captureGrace(false, 2000), 0);
  assert.ok(captureGrace(true, 2000) > 2000);
});
