import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isQuestionText,
  stripTrailingQuestionMarks,
  shapeLastVowelF0,
  applyInterrogativePitchLift,
  DEFAULT_QUESTION_RISE_SEMITONES,
} from '@/lib/coeiroinkInterrogative';

const STOCK = new Uint8Array([82, 73, 70, 70, 100, 0, 0, 0, 87, 65, 86, 69, 1, 2, 3, 4]).buffer as ArrayBuffer;

function ab(bytes: number[]): ArrayBuffer {
  return new Uint8Array(bytes).buffer as ArrayBuffer;
}

function fakeWd() {
  return {
    wavBase64: 'QUJD',
    moraDurations: [
      { mora: 'so', wavRange: { start: 0, end: 100 }, phonemePitches: [{ phoneme: 'o', wavRange: { start: 20, end: 100 } }] },
      { mora: 'na', wavRange: { start: 100, end: 200 }, phonemePitches: [{ phoneme: 'a', wavRange: { start: 110, end: 200 } }] },
      { mora: 'no', wavRange: { start: 200, end: 300 }, phonemePitches: [{ phoneme: 'o', wavRange: { start: 210, end: 300 } }] },
    ],
  };
}

function fakeEf0() {
  const f0 = new Array(300).fill(0);
  for (let i = 210; i < 300; i++) f0[i] = i < 233 ? 260 : 230;
  return { f0, moraDurations: fakeWd().moraDurations };
}

function mockFetch(handler: (url: string) => any) {
  const calls: string[] = [];
  const fn = async (url: string) => {
    calls.push(url);
    const body = handler(url);
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { fn: fn as any, calls };
}

function baseOpts(fetchImpl: any, text = 'そうなの？') {
  return {
    baseUrl: 'http://test-coeiroink',
    stockWav: STOCK,
    speakerUuid: 'u1',
    styleId: 90,
    text,
    fetchImpl,
  };
}

test('isQuestionText accepts ？ and ? and closing brackets, rejects flat/exclamation', () => {
  for (const t of ['そうなの？', 'そうなの?', 'そうなの？！', '（えっ、そうなの？）', '「ほんと？」']) {
    assert.ok(isQuestionText(t), t);
  }
  for (const t of ['そうなの', 'そうなの。', 'すごい！', 'はてな', '']) {
    assert.ok(!isQuestionText(t), t);
  }
  assert.equal(stripTrailingQuestionMarks('そうなの？ '), 'そうなの');
});

test('shapeLastVowelF0 raises the last vowel tail by the target semitones, pure', () => {
  const { f0, moraDurations } = fakeEf0();
  const copy = [...f0];
  const adj = shapeLastVowelF0(f0, moraDurations, 4.0);
  assert.deepEqual(f0, copy);
  assert.equal(adj[210], f0[210]);
  assert.ok(Math.max(...adj) > 320 && Math.max(...adj) < 336, `peak=${Math.max(...adj)}`);
  assert.ok(Math.max(...adj.slice(290)) > 300);
  assert.ok(Math.abs(DEFAULT_QUESTION_RISE_SEMITONES - 4.0) < 1e-9);
});

test('non-question text makes ZERO extra HTTP requests', async () => {
  const { fn, calls } = mockFetch(() => ({}));
  const out = await applyInterrogativePitchLift(baseOpts(fn, 'そうなの。'));
  assert.equal(out, STOCK);
  assert.deepEqual(calls, []);
});

test('question text runs predict -> estimate_f0 -> process and returns processed audio', async () => {
  const { fn, calls } = mockFetch((url) => {
    if (url.endsWith('predict_with_duration')) return fakeWd();
    if (url.endsWith('estimate_f0')) return fakeEf0();
    if (url.endsWith('process')) return new Response(STOCK.slice(0), { status: 200 });
    throw new Error('unexpected ' + url);
  });
  // Replace process response with distinct buffer
  const lifted = ab([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45]);
  const fn2 = async (url: string) => {
    if (url.endsWith('predict_with_duration')) return new Response(JSON.stringify(fakeWd()));
    if (url.endsWith('estimate_f0')) return new Response(JSON.stringify(fakeEf0()));
    if (url.endsWith('process')) return new Response(lifted.slice(0));
    throw new Error(url);
  };
  void fn;
  void calls;
  const out = await applyInterrogativePitchLift(baseOpts(fn2));
  assert.equal(out.byteLength, 45);
  assert.notEqual(out, STOCK);
});

test('FALLBACK: non-2xx or network error at any stage returns stockWav (never silence)', async () => {
  for (const failOn of ['predict_with_duration', 'estimate_f0', 'process']) {
    const { fn } = mockFetch((url) => {
      if (url.endsWith(failOn)) throw new Error('network down');
      if (url.endsWith('predict_with_duration')) return fakeWd();
      if (url.endsWith('estimate_f0')) return fakeEf0();
      return new Response(STOCK.slice(0));
    });
    const out = await applyInterrogativePitchLift(baseOpts(fn));
    assert.equal(out, STOCK, `failed to fall back when ${failOn} threw`);
  }

  // Non-2xx HTTP status on process
  const { fn } = mockFetch((url) => {
    if (url.endsWith('predict_with_duration')) return fakeWd();
    if (url.endsWith('estimate_f0')) return fakeEf0();
    return new Response('server error', { status: 500 });
  });
  assert.equal(await applyInterrogativePitchLift(baseOpts(fn)), STOCK);
});

test('FALLBACK: empty/short process output or malformed payload returns stockWav', async () => {
  const { fn: fnEmpty } = mockFetch((url) => {
    if (url.endsWith('predict_with_duration')) return fakeWd();
    if (url.endsWith('estimate_f0')) return fakeEf0();
    return new Response(new Uint8Array(10), { status: 200 });
  });
  assert.equal(await applyInterrogativePitchLift(baseOpts(fnEmpty)), STOCK);

  const { fn: fnBadWd } = mockFetch(() => ({ nope: true }));
  assert.equal(await applyInterrogativePitchLift(baseOpts(fnBadWd)), STOCK);
});

test('STRUCTURE: ttsSynth, route and MessageBubble are wired to the lift', () => {
  const root = path.resolve(process.cwd());
  const stripComments = (src: string) => src.split('\n').filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');

  const ttsSynth = stripComments(fs.readFileSync(path.join(root, 'src', 'lib', 'ttsSynth.ts'), 'utf8'));
  assert.ok(ttsSynth.includes('applyInterrogativePitchLift({'), 'ttsSynth no longer calls applyInterrogativePitchLift');
  assert.ok(ttsSynth.includes("opts?.coeiroinkInterrogative !== false"), 'opt-out flag missing in ttsSynth');

  const route = stripComments(fs.readFileSync(path.join(root, 'src', 'app', 'api', 'tts', 'synthesize', 'route.ts'), 'utf8'));
  assert.ok(route.includes('coeiroinkInterrogative'), 'synthesize route drops coeiroinkInterrogative');

  const bubble = stripComments(fs.readFileSync(path.join(root, 'src', 'components', 'MessageBubble.tsx'), 'utf8'));
  const occurrences = bubble.split('coeiroinkInterrogative').length - 1;
  assert.ok(occurrences >= 2, `MessageBubble should forward coeiroinkInterrogative at both TTS sites, got ${occurrences}`);

  const helperSrc = fs.readFileSync(path.join(root, 'src', 'lib', 'coeiroinkInterrogative.ts'), 'utf8');
  assert.ok(!helperSrc.includes('/v1/speakers'), 'helper must not fetch the 15 MB speaker catalog');
});
