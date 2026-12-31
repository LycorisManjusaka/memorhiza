import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { attachmentSrc } from '../src/lib/attachmentUrl';

test('same bytes, separate original names for playback and range downloads', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'attachment-name-'));
  const cwd = process.cwd();
  const ref = 'a'.repeat(64) + '.mp3';
  try {
    await mkdir(path.join(root, 'web-app'));
    const dir = path.join(root, 'local_data', 'attachments', 'aa');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, ref), 'abc');
    process.chdir(path.join(root, 'web-app'));
    const { GET } = await import('../src/app/api/attachments/[ref]/route');
    process.chdir(cwd);
    for (const name of ['The+Draft+Burns.mp3', "謡 #1 (1) & 50%'.mp3", '../bad.mp3', 'bad.exe', '']) {
      const url = 'http://localhost' + attachmentSrc({ name, ref, isAudio: true });
      for (const range of [false, true]) {
        const response = await GET(new Request(url, { headers: range ? { Range: 'bytes=1-2' } : {} }),
          { params: Promise.resolve({ ref }) });
        assert.equal(response.status, range ? 206 : 200);
        assert.equal(await response.text(), range ? 'bc' : 'abc');
        const h = response.headers.get('content-disposition');
        if (!name || name.includes('/') || name.endsWith('.exe')) assert.equal(h, null);
        else assert.equal(decodeURIComponent(h!), "inline; filename*=UTF-8''" + name);
      }
    }
  } finally {
    process.chdir(cwd);
    await rm(root, { recursive: true, force: true });
  }
});
