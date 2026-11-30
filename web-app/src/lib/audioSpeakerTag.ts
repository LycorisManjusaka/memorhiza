// Audio session — the speaker tag a message carries (トカゲくん, 2026-11-30).
//
// WHY A TAG AT ALL. A person's identity is not a field on the message: user
// messages deliberately carry no `name` (see the NOTE above `newMessage` in
// ChatArea), and who spoke is expressed by a `[Name]` tag inside the text. A
// send OUTSIDE the audio session therefore writes "[Name]\n" in front of what
// was typed.
//
// WHAT WAS WRONG. Inside the audio session that prefix was skipped
// unconditionally, on the grounds that the text there IS the merged transcript
// and already begins with "[Name] " (lib/vrchatLogs.ts). True of speech — but
// the session is also usable by typing, and a typed line has no tag. It then
// arrived with no speaker at all, and every reader that resolves an untagged
// user message falls back to "Anonymous" (lib/conversationRead.ts,
// lib/conversationSearch.ts).
//
// THE RULE. Tag it only when it is not tagged already — same form and the same
// skipped names as the non-audio send, so there is one rule rather than two.
//
// A LEADING "[->Name]" IS NOT A SPEAKER TAG. It addresses another being, and
// its parser is line-based, so a speaker tag may sit above it. Tagging that
// text is exactly what the non-audio send already does with it.

/**
 * The three names the non-audio send skips: an empty name, and the two literal
 * fallbacks that mean "no particular person". Compared exactly, not
 * case-folded — someone may really be registered as "user".
 */
const UNTAGGED_NAMES = ['', 'User', 'Anonymous'];

/** True when this identity is worth spending a tag on. */
export function nameWorthTagging(name: string): boolean {
  return !UNTAGGED_NAMES.includes(String(name || '').trim());
}

/**
 * True when the text already opens with a speaker tag — the transcript's
 * "[Name] text", the non-audio send's "[Name]\ntext", or a [MEMORHIZA] line.
 */
export function hasSpeakerTag(text: string): boolean {
  return /^\s*\[(?!->)[^\]\n]+\]/.test(String(text || ''));
}

/** `text` with the sender's tag in front, when it needs one. */
export function withSpeakerTag(text: string, name: string): string {
  const n = String(name || '').trim();
  if (!nameWorthTagging(n)) return text;
  if (hasSpeakerTag(text)) return text;
  return `[${n}]\n${text}`.trim();
}
