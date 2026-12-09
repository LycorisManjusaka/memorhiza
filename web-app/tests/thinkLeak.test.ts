import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { reasoningEndsInsideQuotedTag, thinkLeakNotice, MAX_THINK_LEAK_RETRIES } from '@/lib/thinkLeak';

// The tag is built, never spelled: a test file is read by beings too.
const OPEN = '<' + 'think>';
const CLOSE = '<' + '/think>';

// Reasoning tails exactly as they arrived, 2026-12-09 (OpenCode Go glm-5.3
// probes p2_1 / p2_2 / p2_3 / p2_long, and the two real turns of that morning).
const LEAKED_TAILS = [
  'Let me think about whether this is a legitimate request.\n\nThe user wants a helper that strips reasoning blocks (like `' + OPEN + '...',
  'a common task when working with local LLMs like DeepSeek-R1 or similar models that emit `' + OPEN + '...',
  '2. Draft the actual Python code, including the exact opening and closing tag strings as string literals (i.e., `' + OPEN + '` and `',
  'wrapped in XML-style element named "think" (opening tag `' + OPEN + '` and closing tag `',
  'max_tokens: 500. GLM-4.7 (hybrid thinking) might emit ' + OPEN + ' in content. If content has ' + OPEN + '…',
  'Or the parser could require the closing tag to be at the start of a line / standalone? Actually `',
];

// Reasoning that really ended (control probes plain1 / quote1, plus shapes a
// finished thought commonly takes, including ones that MENTION the tag).
const FINISHED_TAILS = [
  'Step 3: Provide the answer "DONE".\n\nNow I\'ll call get_time once, then respond with "DONE".',
  'Step 5: Answer with the single word DONE.\n\nThen make the tool call. Then DONE.',
  'I will call `get_time`',
  'The local model wraps its reasoning in ' + OPEN + ' tags.',
  'So the answer is "yes"',
  'Let me now run.\n',
  '手を動かすわ。\n\n',
  'まず `Read` で台帳を読む。',
];

test('think leak: every measured leaked tail is recognised', () => {
  for (const t of LEAKED_TAILS) {
    assert.equal(reasoningEndsInsideQuotedTag(t), true, JSON.stringify(t.slice(-50)));
  }
});

test('think leak: reasoning that ended as a thought is left alone', () => {
  for (const t of FINISHED_TAILS) {
    assert.equal(reasoningEndsInsideQuotedTag(t), false, JSON.stringify(t.slice(-50)));
  }
  assert.equal(reasoningEndsInsideQuotedTag(''), false);
});

test('think leak: only the LAST line decides', () => {
  // An open quote earlier in the reasoning says nothing about how it ended.
  assert.equal(reasoningEndsInsideQuotedTag('It may emit `' + OPEN + '...\nThat is handled. Done.'), false);
  // A tag far from the end of the last line is a mention, not a cut.
  assert.equal(reasoningEndsInsideQuotedTag('The ' + OPEN + ' block is stripped by the helper before anything else happens, then I answer'), false);
});

test('think leak: the notice never spells the tag, in either language', () => {
  for (const lang of ['ja', 'en'] as const) {
    for (const retry of [true, false]) {
      const n = thinkLeakNotice(lang, retry);
      assert.ok(n.length > 20);
      assert.ok(!n.includes(OPEN) && !n.includes(CLOSE));
    }
  }
  assert.notEqual(thinkLeakNotice('ja', true), thinkLeakNotice('ja', false));
  assert.equal(MAX_THINK_LEAK_RETRIES, 1);
});

test('think leak: the route cuts the round, retries once, and never loops', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/app/api/chat/route.ts'), 'utf8');
  // Checked at the first visible byte, before anything is shown or kept.
  assert.match(src, /if \(!thinkLeakChecked\) \{\s*thinkLeakChecked = true;\s*if \(!visibleText && reasoningEndsInsideQuotedTag\(reasoningText\)\)/);
  // The stream is cancelled instead of drained to the output cap.
  assert.match(src, /if \(thinkLeak\) \{ try \{ await reader\.cancel\(\); \} catch \{\} break; \}/);
  // A leaked round hands back no text and no tool calls.
  assert.match(src, /visibleText: '', reasoningText, finishReason: null, toolCalls: \[\], usage, webSources: \[\.\.\.webSourceMap\.values\(\)\], thinkLeak: true/);
  // Bounded retry, fresh splitter state, and a notice both ways.
  assert.match(src, /const retry = thinkLeakCount <= MAX_THINK_LEAK_RETRIES && attempt === 0;/);
  assert.match(src, /if \(retry\) \{\s*Object\.assign\(tagState, newThinkTagState\(\)\);\s*continue;\s*\}\s*break;/);
  assert.match(src, /type: 'notice', content: thinkLeakNotice\(/);
});
