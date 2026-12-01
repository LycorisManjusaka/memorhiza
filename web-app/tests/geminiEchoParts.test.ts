import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { geminiEchoParts, geminiPartIsEmpty } from '@/lib/geminiEchoParts';

test('the measured failing stream: the closing empty text part is dropped, the call survives intact', () => {
  // Exactly what opencode/gemini-4-argon streamed on 2026-12-01 (parts=2).
  const call = { thoughtSignature: 'AY89a1/Gw73C8', functionCall: { id: 'call_237', name: 'Bash', args: { command: 'ls' } } };
  const out = geminiEchoParts([call, { text: '' }]);
  assert.equal(out.length, 1);
  assert.equal(out[0], call, 'the surviving part is the same object, signature included');
});

test('an empty-text part that carries a signature is kept', () => {
  const sig = { text: '', thoughtSignature: 'EuMDCuADAVjV' };
  assert.equal(geminiPartIsEmpty(sig), false);
  assert.deepEqual(geminiEchoParts([sig]), [sig]);
});

test('parts with content are never dropped, and order is kept', () => {
  const parts = [
    { text: 'thinking', thought: true },
    { text: '' },
    { text: 'visible' },
    {},
    { functionCall: { name: 'Read', args: {} } },
    { inlineData: { mimeType: 'image/png', data: 'AA==' } },
    { thought: true },
  ];
  assert.deepEqual(geminiEchoParts(parts), [parts[0], parts[2], parts[4], parts[5]]);
});

test('null and non-object parts count as empty', () => {
  assert.equal(geminiPartIsEmpty(null), true);
  assert.equal(geminiPartIsEmpty(undefined), true);
  assert.equal(geminiPartIsEmpty('x'), true);
});

test('route.ts echoes model parts only through geminiEchoParts', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/app/api/chat/route.ts'), 'utf8');
  assert.ok(!/role: 'model', parts: rawModelParts \}/.test(src), 'tool loop must not echo rawModelParts directly');
  assert.ok(!/role: 'model', parts: cumulativeContinuationParts\.slice\(\) \}/.test(src), 'continuation must not echo directly');
  assert.ok(src.includes("{ role: 'model', parts: geminiEchoParts(rawModelParts) }"));
  assert.ok(src.includes("{ role: 'model', parts: geminiEchoParts(cumulativeContinuationParts) }"));
});
