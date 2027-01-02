// A sender's suffix is text, not the continuation policy of the receiving being.
// Keep the editor spelling intact on disk; decode only the suffix, never the body.
export function appendIdentityEndToken(text: string, name: string, raw?: string, audio = false): string {
  if (!raw || !name) return text;
  const suffix = raw.replace(/\\\\|\\r\\n|\\[rn]|\r\n?/g, s => s === '\\\\' ? '\\' : '\n');
  if (!suffix.trim() || text.trimEnd().endsWith(suffix.trim())) return text;
  if (audio) {
    // A merged transcript may end in somebody else's speech.
    const tags = Array.from(text.matchAll(/^[ \t]*\[(?!->)([^\]\n]+)\]/gm));
    if (tags.length && tags[tags.length - 1][1] !== name) return text;
  }
  const separate = text === '[' + name + ']' && !suffix.startsWith('\n');
  return text + (separate ? '\n' : '') + suffix;
}
