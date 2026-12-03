/**
 * What Memorhiza actually put on the Gemini wire, written down only when the
 * call FAILED.
 *
 * 2026-12-03, つよ: 睡's turn on `opencode/gemini-4-argon` died with
 * `400 "Upstream response was not valid JSON"`, and `UPDATE.bat` + a restart +
 * INSTALL did not move it. Every shape I could rebuild by hand answered 200 —
 * the tool replay of that very turn, the whole 168-turn context at 291,636
 * input tokens, media-only turns, result-then-media turns. Four separate
 * rebuilds, four 200s, and the screen still 400s.
 *
 * That gap is the point. A rebuild is MY account of what the route sends; the
 * route is the only thing that knows. Six candidate causes were killed by
 * measurement and the seventh could not be named, so the instrument stopped
 * guessing and started recording.
 *
 * Only failures are written: a successful turn leaves nothing on disk, so this
 * cannot grow into a transcript of other beings' conversations. No base64 and
 * no prose — part SHAPES, lengths, and the names of declared tools. That is
 * enough to see an empty part, a doubled role, a replayed call naming a tool
 * this turn never declared, or a config that lost its declarations; it is not
 * enough to read anyone's message.
 */

export type DumpPart = {
  keys: string[];
  /** Set when this part carries nothing Gemini can read — the 400 family from 2026-12-01. */
  empty?: true;
  textLen?: number;
  inlineMime?: string;
  inlineDataLen?: number;
  fnCall?: string;
  fnCallArgsLen?: number;
  fnResponse?: string;
  fnResponseLen?: number;
  thoughtSignature?: 'present' | 'replay-placeholder';
  /** Keys this describer does not know about, so a new part type cannot hide. */
  unknown?: string[];
};

export type DumpTurn = {
  i: number;
  role: unknown;
  parts: number;
  /** Set when `parts` is absent/empty — Gemini refuses a content with no parts. */
  noParts?: true;
  /** Set when this turn repeats the previous turn's role. */
  sameRoleAsPrev?: true;
  detail: DumpPart[];
};

const KNOWN_PART_KEYS = new Set([
  'text', 'inlineData', 'functionCall', 'functionResponse', 'thoughtSignature',
  'thought', 'fileData', 'executableCode', 'codeExecutionResult', 'videoMetadata',
]);

/** The placeholder `buildGeminiToolReplay` stamps on a hand-made call. */
export const REPLAY_SIGNATURE_MARK = 'skip_thought_signature_validator';

function describePart(p: unknown): DumpPart {
  if (!p || typeof p !== 'object') return { keys: [], empty: true };
  const o = p as Record<string, unknown>;
  const keys = Object.keys(o);
  const out: DumpPart = { keys };

  const unknown = keys.filter(k => !KNOWN_PART_KEYS.has(k));
  if (unknown.length) out.unknown = unknown;

  let carries = false;

  if (typeof o.text === 'string') {
    out.textLen = o.text.length;
    if (o.text.length > 0) carries = true;
  } else if ('text' in o) {
    out.textLen = -1; // present but not a string
  }

  if (o.inlineData && typeof o.inlineData === 'object') {
    const d = o.inlineData as Record<string, unknown>;
    out.inlineMime = typeof d.mimeType === 'string' ? d.mimeType : '<missing>';
    out.inlineDataLen = typeof d.data === 'string' ? d.data.length : -1;
    if (typeof d.data === 'string' && d.data.length > 0) carries = true;
  }

  if (o.functionCall && typeof o.functionCall === 'object') {
    const f = o.functionCall as Record<string, unknown>;
    out.fnCall = typeof f.name === 'string' ? f.name : '<missing>';
    try { out.fnCallArgsLen = JSON.stringify(f.args ?? {}).length; } catch { out.fnCallArgsLen = -1; }
    if (out.fnCall !== '<missing>') carries = true;
  }

  if (o.functionResponse && typeof o.functionResponse === 'object') {
    const f = o.functionResponse as Record<string, unknown>;
    out.fnResponse = typeof f.name === 'string' ? f.name : '<missing>';
    try { out.fnResponseLen = JSON.stringify(f.response ?? {}).length; } catch { out.fnResponseLen = -1; }
    if (out.fnResponse !== '<missing>') carries = true;
  }

  if (typeof o.thoughtSignature === 'string') {
    out.thoughtSignature = o.thoughtSignature === REPLAY_SIGNATURE_MARK ? 'replay-placeholder' : 'present';
  }

  // `fileData` / `executableCode` / `codeExecutionResult` also carry content;
  // treat any unknown-but-present key as carrying rather than cry "empty".
  if (!carries && (o.fileData || o.executableCode || o.codeExecutionResult || unknown.length)) carries = true;

  if (!carries) out.empty = true;
  return out;
}

/** Turn-by-turn shape of a `contents` array. Never includes prose or base64. */
export function describeGeminiContents(contents: unknown): DumpTurn[] {
  if (!Array.isArray(contents)) return [];
  let prevRole: unknown;
  return contents.map((c, i) => {
    const o = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
    const parts = Array.isArray(o.parts) ? o.parts : [];
    const turn: DumpTurn = { i, role: o.role, parts: parts.length, detail: parts.map(describePart) };
    if (!parts.length) turn.noParts = true;
    if (i > 0 && o.role === prevRole) turn.sameRoleAsPrev = true;
    prevRole = o.role;
    return turn;
  });
}

export type DumpConfig = {
  systemInstructionLen?: number;
  declaredTools?: string[];
  declaredToolCount?: number;
  thinkingConfig?: unknown;
  toolConfig?: unknown;
  otherKeys?: string[];
};

/** Shape of the `config` object, with the system prompt reduced to its length. */
export function describeGeminiConfig(config: unknown): DumpConfig {
  if (!config || typeof config !== 'object') return {};
  const o = config as Record<string, unknown>;
  const out: DumpConfig = {};
  if (typeof o.systemInstruction === 'string') out.systemInstructionLen = o.systemInstruction.length;
  else if ('systemInstruction' in o) out.systemInstructionLen = -1;

  const names: string[] = [];
  for (const t of (Array.isArray(o.tools) ? o.tools : [])) {
    const decls = (t && typeof t === 'object' ? (t as Record<string, unknown>).functionDeclarations : null);
    if (Array.isArray(decls)) {
      for (const d of decls) {
        const n = (d && typeof d === 'object' ? (d as Record<string, unknown>).name : null);
        names.push(typeof n === 'string' ? n : '<missing>');
      }
    } else if (t && typeof t === 'object') {
      names.push(`<builtin:${Object.keys(t as object).join('+')}>`);
    }
  }
  out.declaredTools = names;
  out.declaredToolCount = names.length;
  if ('thinkingConfig' in o) out.thinkingConfig = o.thinkingConfig;
  if ('toolConfig' in o) out.toolConfig = o.toolConfig;
  out.otherKeys = Object.keys(o).filter(k =>
    !['systemInstruction', 'tools', 'thinkingConfig', 'toolConfig', 'abortSignal'].includes(k));
  return out;
}

/**
 * The findings a reader would otherwise have to scan 170 turns to notice.
 * Deliberately plain: a count and the indices, so "there are no empty parts"
 * and "nobody looked" cannot wear the same face.
 */
export function summariseGeminiDump(turns: DumpTurn[]): Record<string, unknown> {
  const emptyPartTurns: number[] = [];
  const noPartTurns: number[] = [];
  const sameRoleTurns: number[] = [];
  const unknownKeyTurns: number[] = [];
  let emptyParts = 0;
  for (const t of turns) {
    if (t.noParts) noPartTurns.push(t.i);
    if (t.sameRoleAsPrev) sameRoleTurns.push(t.i);
    const e = t.detail.filter(d => d.empty).length;
    if (e) { emptyParts += e; emptyPartTurns.push(t.i); }
    if (t.detail.some(d => d.unknown?.length)) unknownKeyTurns.push(t.i);
  }
  return {
    turns: turns.length,
    roleSequenceEnds: turns.slice(-3).map(t => t.role),
    emptyParts,
    emptyPartTurns,
    noPartTurns,
    sameRoleTurns,
    unknownKeyTurns,
  };
}

/** Whole record for one failed call. `error` is the provider's own words. */
export function buildGeminiFailureRecord(args: {
  at: string;
  model?: string;
  conversationId?: string;
  beingName?: string;
  error: unknown;
  contents: unknown;
  config: unknown;
}): Record<string, unknown> {
  const turns = describeGeminiContents(args.contents);
  const err = args.error;
  let errorText: string;
  if (err instanceof Error) errorText = `${err.name}: ${err.message}`;
  else if (typeof err === 'string') errorText = err;
  else { try { errorText = JSON.stringify(err); } catch { errorText = String(err); } }
  return {
    at: args.at,
    model: args.model,
    conversation: args.conversationId,
    being: args.beingName,
    error: errorText.slice(0, 4000),
    summary: summariseGeminiDump(turns),
    config: describeGeminiConfig(args.config),
    contents: turns,
  };
}
