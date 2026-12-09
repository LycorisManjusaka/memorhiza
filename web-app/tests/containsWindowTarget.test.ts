// A `resize` event's target is the Window. Window is not a Node, and
// Node.contains(window) THROWS ("parameter 1 is not of type 'Node'").
// IdentityDropdown's reposition handler is bound to both scroll and resize and
// asks "did this come from inside the list?" — so it must test the target with
// instanceof, never cast it. Reported from a work PC on 2026-12-09; it cannot be
// seen by a source reader because `e.target as Node` type-checks.
//
// This is a source scan (the loader cannot import .tsx).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = (f: string) => readFileSync(path.join(here, '..', 'src', 'components', f), 'utf8');

test('IdentityDropdown: isInside guards the target with instanceof Node', () => {
  const s = src('IdentityDropdown.tsx');
  const m = s.match(/const isInside = \(([^)]*)\) =>([\s\S]*?);\n/);
  assert.ok(m, 'isInside not found');
  assert.match(m![1], /EventTarget \| null/, 'isInside must accept a raw EventTarget');
  assert.match(m![2], /instanceof Node/, 'isInside must check instanceof Node before contains()');
  // No caller may launder a Window through a cast.
  assert.doesNotMatch(s, /isInside\(e\.target as Node\)/);
});

test('IdentityDropdown: the handler that reads the target is the one bound to resize', () => {
  // If this stops being true the guard is merely harmless; if it is true and the
  // guard is gone, the resize throws. Pin the pairing so the reason stays visible.
  const s = src('IdentityDropdown.tsx');
  assert.match(s, /addEventListener\('resize', reposition\)/);
  assert.match(s, /const reposition = \(e: Event\) => \{\s*if \(isInside\(e\.target\)\) return;/);
});

test('EditableCombo keeps its own instanceof guard on the resize path', () => {
  assert.match(src('EditableCombo.tsx'), /e\.target instanceof Node && listRef\.current/);
});
