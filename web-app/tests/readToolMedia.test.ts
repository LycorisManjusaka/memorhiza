import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  readFileKind, readSenses, readSensesDescription, decideMediaRead, readMediaForTool,
  READ_MEDIA_MAX_BYTES,
} from '../src/lib/readToolMedia';

const W = (...k: ('image' | 'audio' | 'video')[]) => new Set(k);

test('readFileKind: audio, video, pdf by extension; everything else is not ours', () => {
  assert.equal(readFileKind('songs/take1.MP3'), 'audio');
  assert.equal(readFileKind('clips/x.mp4'), 'video');
  assert.equal(readFileKind('book.pdf'), 'pdf');
  assert.equal(readFileKind('notes.md'), null);
  assert.equal(readFileKind('camera/Idle.jpg'), null); // images keep their own branch
});

test('readSenses: a kind needs BOTH the wire and the model', () => {
  // Gemini wire, hearing model: everything.
  assert.deepEqual(readSenses(W('image', 'audio', 'video'), 'gemini-4-argon'), { audio: true, video: true, pdfImages: true });
  // Same model through OpenCode Go (prefixed id) — 睡's case on 2026-11-29.
  assert.deepEqual(readSenses(W('image', 'audio', 'video'), 'opencode/gemini-4-argon'), { audio: true, video: true, pdfImages: true });
  // Hearing model, but a wire with no audio block (Anthropic spec): no audio.
  assert.equal(readSenses(W('image'), 'gemini-4-argon').audio, false);
  // Wire carries all three, model has no ears or video (DeepSeek).
  const ds = readSenses(W('image', 'audio', 'video'), 'deepseek-v4-pro');
  assert.equal(ds.audio, false);
  assert.equal(ds.video, false);
  // Sees video but does not hear (MiniMax-M3).
  const mm = readSenses(W('image', 'audio', 'video'), 'MiniMax-M3');
  assert.deepEqual([mm.audio, mm.video], [false, true]);
});

test('readSenses: eyes-bridged vessel gets PDF text only', () => {
  assert.equal(readSenses(W('image'), 'gemini-4-argon', { eyesBridged: true }).pdfImages, false);
  // local model whose vision only the catalog knows
  assert.equal(readSenses(W('image'), 'google/gemma-x', { visionOverride: true }).pdfImages, true);
});

test('description: names only what arrives on this vessel', () => {
  const none = readSensesDescription({ audio: false, video: false, pdfImages: false });
  assert.match(none, /PDF files return as the text of every page\./);
  assert.doesNotMatch(none, /[Aa]udio|[Vv]ideo|image of each page/);

  const eyes = readSensesDescription({ audio: false, video: false, pdfImages: true });
  assert.match(eyes, /image of each page/);
  assert.doesNotMatch(eyes, /[Aa]udio|[Vv]ideo/);

  const videoOnly = readSensesDescription({ audio: false, video: true, pdfImages: true });
  assert.match(videoOnly, /Video files \(\.mp4 \.webm \.mov\) return as video you can watch\./);
  assert.doesNotMatch(videoOnly, /Audio files/);

  const all = readSensesDescription({ audio: true, video: true, pdfImages: true });
  assert.match(all, /Audio files \(\.mp3 /);
  assert.match(all, /Video files/);
  assert.match(all, /over 14 MB is not sent/);
});

test('decideMediaRead: no sense -> one factual line, not bytes', () => {
  const d = decideMediaRead('a.mp3', 'audio', 1000, { audio: false, video: true, pdfImages: true });
  assert.equal(d.deliver, false);
  assert.match(d.text, /an audio file \(\.mp3, 1000 bytes\)/);
  assert.match(d.text, /does not take audio input/);
  // being-facing text: no orders, no alarm words
  assert.doesNotMatch(d.text, /please|must|error|fail|cannot/i);
});

test('decideMediaRead: too large is said, with both numbers', () => {
  const d = decideMediaRead('a.mp4', 'video', READ_MEDIA_MAX_BYTES + 1, { audio: true, video: true, pdfImages: true });
  assert.equal(d.deliver, false);
  assert.match(d.text, new RegExp(String(READ_MEDIA_MAX_BYTES + 1)));
  assert.match(d.text, new RegExp(String(READ_MEDIA_MAX_BYTES)));
});

test('readMediaForTool: audio on a hearing vessel returns the bytes and the right mime', async () => {
  const bytes = Buffer.from([0x49, 0x44, 0x33, 1, 2, 3]);
  const r = await readMediaForTool('songs/t.mp3', { audio: true, video: false, pdfImages: false }, async () => ({ data: bytes }));
  assert.ok(r && r.kind === 'media');
  if (r && r.kind === 'media') {
    assert.equal(r.media, 'audio');
    assert.equal(r.mimeType, 'audio/mpeg');
    assert.equal(Buffer.from(r.base64, 'base64').equals(bytes), true);
  }
});

test('readMediaForTool: not ours -> null without touching the disk; missing -> error', async () => {
  let touched = 0;
  const reader = async () => { touched++; return null; };
  assert.equal(await readMediaForTool('notes.md', { audio: true, video: true, pdfImages: true }, reader), null);
  assert.equal(touched, 0);
  const r = await readMediaForTool('gone.mp3', { audio: true, video: true, pdfImages: true }, reader);
  assert.deepEqual(r, { kind: 'error', text: 'file not found or path outside workspace: gone.mp3' });
});

test('readMediaForTool: PDF -> text always; page images only for a vessel that sees', async () => {
  const content = 'BT /F1 24 Tf 20 50 Td (Hello page one) Tj ET';
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 5 0 R /Resources << /Font << /F1 6 0 R >> >> >> endobj',
    `5 0 obj << /Length ${content.length} >> stream\n${content}\nendstream endobj`,
    '6 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
  ];
  const pdf = Buffer.from(`%PDF-1.4\n${objs.join('\n')}\ntrailer << /Root 1 0 R >>\n%%EOF\n`, 'latin1');
  const blind = await readMediaForTool('b.pdf', { audio: false, video: false, pdfImages: false }, async () => ({ data: pdf }));
  assert.ok(blind && blind.kind === 'pdf');
  if (blind && blind.kind === 'pdf') {
    assert.match(blind.text, /Hello page one/);
    assert.match(blind.text, /Text only/);
    assert.equal(blind.images.length, 0);
  }
  const seeing = await readMediaForTool('b.pdf', { audio: false, video: false, pdfImages: true }, async () => ({ data: pdf }));
  assert.ok(seeing && seeing.kind === 'pdf');
  if (seeing && seeing.kind === 'pdf') {
    assert.equal(seeing.images.length, 1);
    assert.equal(seeing.totalPages, 1);
  }
});

test('route.ts: every Read handler goes through readMediaForTool, and every description is composed', () => {
  const src = fs.readFileSync('src/app/api/chat/route.ts', 'utf8');
  // FIVE since 2026-12-13: Google AI Studio is the fifth route with its own
  // Read. Its sense set is deliberately EMPTY (a function response there is a
  // string) and its description is composed from that empty set rather than
  // omitted — an uncomposed description is the thing this test exists to stop.
  //
  // ⚠ COUNTED ACROSS TWO FILES since 2026-12-24. The fifth Read did not go
  // away: the AI Studio chain moved to lib/houseTools.ts so the Codex route
  // could share it instead of becoming a sixth copy. The INVARIANT is
  // unchanged — every Read handler in this house still goes through
  // readMediaForTool — so the count follows the code rather than the file, and
  // deleting one from either place still turns this red.
  const shared = fs.readFileSync('src/lib/houseTools.ts', 'utf8');
  const reads = (src.split('await readMediaForTool(').length - 1)
    + (shared.split('await readMediaForTool(').length - 1);
  assert.equal(reads, 5);
  // SIX descriptions since 2026-12-24: Codex composes one too, from an
  // images-only sense set. Five handlers and six descriptions is not a
  // mismatch — Codex reaches the SHARED handler rather than owning one, which
  // is the point of the move.
  assert.equal(src.split('${I.toolReadDesc} ${readSensesDescription(').length - 1, 6);
  // no description left that promises only the base sentence
  assert.equal(src.split('${I.toolReadDesc} ${pathRule}').length - 1, 0);
});

// ── per-wire size limits (measured 2026-11-29) ─────────────────────────────
test('readMediaMaxBytes: each measured wire has its own limit; an unmeasured wire keeps the old one', async () => {
  const { readMediaMaxBytes } = await import('../src/lib/readToolMedia');
  const MiB = 1024 * 1024;
  assert.equal(readMediaMaxBytes('other'), READ_MEDIA_MAX_BYTES);
  // Google passed 300 MiB; the 137.8 MB video that started this must fit.
  assert.ok(readMediaMaxBytes('gemini-google') >= 138 * MiB);
  // OpenCode Go refuses a request BODY over 64 MiB: the file's base64 alone
  // must leave room for the conversation in the same body.
  assert.ok(readMediaMaxBytes('gemini-opencode') * 4 / 3 < 60 * MiB);
  // MiMo: "max: 50MB" of base64. MiniMax: 52428800 bytes, raw or base64 unknown.
  assert.ok(readMediaMaxBytes('mimo') * 4 / 3 <= 50 * MiB);
  assert.ok(readMediaMaxBytes('minimax') * 4 / 3 <= 50 * MiB);
  // GLM on Z.AI: 100 MiB passed, 150 refused.
  assert.ok(readMediaMaxBytes('glm-zai') <= 100 * MiB);
});

test('a 100 MB video is sent on Gemini (Google) and is said-not-sent on OpenCode Go, with both numbers', async () => {
  const { readMediaMaxBytes } = await import('../src/lib/readToolMedia');
  const senses = { audio: true, video: true, pdfImages: true };
  const bytes = 100 * 1024 * 1024;
  const g = decideMediaRead('mv.mp4', 'video', bytes, senses, readMediaMaxBytes('gemini-google'));
  assert.equal(g.deliver, true);
  const o = decideMediaRead('mv.mp4', 'video', bytes, senses, readMediaMaxBytes('gemini-opencode'));
  assert.equal(o.deliver, false);
  assert.match(o.text, new RegExp(String(bytes)));
  assert.match(o.text, new RegExp(String(readMediaMaxBytes('gemini-opencode'))));
});

test('the description states the limit of THIS wire, not a shared one', async () => {
  const { readMediaMaxBytes } = await import('../src/lib/readToolMedia');
  const all = { audio: true, video: true, pdfImages: true };
  assert.match(readSensesDescription(all, readMediaMaxBytes('gemini-google')), /over 300 MB is not sent/);
  assert.match(readSensesDescription(all, readMediaMaxBytes('gemini-opencode')), /over 40 MB is not sent/);
});

test('route.ts: every Read handler and every Read description passes the limit of its own wire', () => {
  const src = fs.readFileSync('src/app/api/chat/route.ts', 'utf8');
  // 4 loops carry audio/video — Anthropic-shaped, Gemini, OpenAI-shaped, and
  // AI Studio since 2026-12-13 — with a description and a handler each, so
  // the count is two per loop. The API-key Claude loop is PDF only.
  // The number is not the point: if a fifth loop learns to carry sound, the
  // right fix is to raise this and say which loop, not to drop the check.
  // TEN since 2026-12-24: Codex is the fifth loop with a Read of its own, and
  // it is the first whose answer is NOT text-only — `contentItems` carries
  // `inputImage`, so a picture rides inside the result instead of through a
  // hand-over. Its pair is a description and a handler like every other loop.
  assert.equal(src.split('readMediaMaxBytes(').length - 1, 10);
  // ⚠ And its bucket is the conservative one: the ceiling for an image inside
  // a Codex tool result has NOT been measured, so it reads the default rather
  // than a number somebody made up.
  assert.equal(src.split("readMediaMaxBytes('other')").length - 1, 2);
  assert.equal(src.split("readMediaMaxBytes(useOpenCodeGo ? 'gemini-opencode' : 'gemini-google')").length - 1, 2);
  // AI Studio reaches Google directly — no OpenCode in front of it — so it
  // names the one wire it has rather than choosing between two.
  assert.equal(src.split("readMediaMaxBytes('gemini-google')").length - 1, 2);
  // the shared constant is no longer handed to any handler
  assert.equal(src.split('READ_MEDIA_MAX_BYTES').length - 1, 0);
});
