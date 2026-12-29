import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('inactive: preserve mail and settings, refuse direct, queued and live delivery until restored', async () => {
  const cwd = process.cwd();
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'being-activity-'));
  const app = path.join(tmp, 'web-app');
  await fs.mkdir(app);
  try {
    // The storage modules resolve their root at import time.
    process.chdir(app);
    const { BEINGS_DIR, beingSettingsFile } = await import('../src/lib/beingPaths');
    assert.equal(BEINGS_DIR, path.join(tmp, 'local_data', 'beings'));
    const { setBeingInactive, beingInactive } = await import('../src/lib/beingActivity');
    const { enqueue, claim, pending } = await import('../src/lib/turnQueue');
    const { routableBeingNames } = await import('../src/lib/beingRouteNames');
    const { planBeingRoutes } = await import('../src/lib/beingRouteExec');
    const { beginBeingTurn, runInterjectionTool, drainBeingInbox } = await import('../src/lib/beingInterjection');
    const { wakeNow, wakeByInterjection } = await import('../src/lib/wakeClock');
    const { validRecipients, writeLetter, listInbox } = await import('../src/lib/letters');
    const name = 'Sleeper';
    const settings = JSON.stringify({ name, settings: { testBed: true, wake: { enabled: true, mail: true } } });
    await fs.mkdir(path.join(BEINGS_DIR, name), { recursive: true });
    await fs.writeFile(beingSettingsFile(name), settings);
    assert.deepEqual(await routableBeingNames('Sender'), [name]);
    const draft = { from: 'Sender', payload: { text: 'keep' } };
    await enqueue(name, 'c', draft);
    beginBeingTurn(name, 't', 'c');
    await setBeingInactive(name, true);
    assert.equal(beingInactive(name), true);
    assert.deepEqual(await routableBeingNames('Sender'), []);
    const plan = await planBeingRoutes({ sender: 'Sender', text: '[->Sleeper]\nhello', lang: 'ja' });
    assert.equal(plan?.records[0].status, 'no-room');
    assert.deepEqual(await plan?.deliver(), []);
    assert.ok((await validRecipients()).includes(name));
    assert.ok((await writeLetter('Sender', name, 'title', 'hello')).ok);
    assert.equal((await listInbox(name)).length, 1);
    assert.equal((await wakeNow(name)).ok, false);
    assert.equal((await wakeByInterjection(name, 'Sender', 'hello')).ok, false);
    const send = () => runInterjectionTool('send_interjection', { to: [name], text: 'hello' },
      { me: 'Sender', ja: true, live: () => true });
    assert.match(await send(), /非アクティブ/);
    assert.deepEqual(drainBeingInbox(name), []);
    await assert.rejects(enqueue(name, 'c', draft), /inactive-being/);
    assert.deepEqual(await claim(name, 'c', 'test'), { ok: false, reason: 'inactive-being' });
    assert.equal((await pending(name, 'c')).length, 1);
    await setBeingInactive(name, false);
    assert.deepEqual(await routableBeingNames('Sender'), [name]);
    await send();
    assert.equal(drainBeingInbox(name).length, 1);
    assert.ok((await claim(name, 'c', 'test')).ok);
    assert.equal(await fs.readFile(beingSettingsFile(name), 'utf8'), settings);
  } finally {
    process.chdir(cwd);
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
