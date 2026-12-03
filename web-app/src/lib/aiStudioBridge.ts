// Google AI Studio as a third way into the Gemini family — an UNDOCUMENTED
// FUNCTION (つよ's call, 2026-12-03), reached through a Drive file and a browser
// click rather than an API key.
//
// WHY IT EXISTS: AI Studio is free of charge while no API key is selected, and
// its Terms put it under the PAID service terms — so prompts, system
// instructions and responses are NOT used to improve Google's products — as
// long as the signed-in account has an active Cloud Billing account. Measured
// 2026-12-03: this house's account does (billing id 01E3AC-EE5607-DB7853).
//
// HOW IT WORKS, and why this file is pure: an AI Studio conversation is a plain
// JSON file in the account's Drive folder. Writing that file puts text in the
// prompt box; pressing Run appends the answer back INTO the same file, thoughts
// and all. So Memorhiza's part is a data transform — conversation log in, Drive
// JSON out, answer back out of the file — and the fs/browser half lives in the
// python tool (`common_workspace/aistudio_web`). This module has no fs, no
// spawn and no timers so the transform can be tested directly, exactly like
// lib/mockModel.ts.
//
// MEASURED 2026-12-03 (workspace/aistudio_probe, every number from a real run):
//   - 240,000 chars / ~250k tokens / 504 KB / 57 chunks loaded AND answered;
//     the answer quoted a heading that sits 459 chars into the file, so the far
//     end was actually read, not just accepted.
//   - a 319 KB systemInstruction loaded into the System instructions box.
//   - chunks need only {text, role}; Google fills tokenCount itself (an
//     attachment written with tokenCount 0 came back as 955).
//   - Code execution, Grounding with Google Search: both really run (a prime
//     count of 5133 with its code, and a repository renamed AFTER the vessel's
//     cutoff).
//   - URL context runs but reads only URLs that came from a search result or
//     the user's own prompt ("Please only use the URL in user prompt or search
//     results") — so it is NOT a fetch-anything tool.
//   - Function calling is `disabled` in the UI on every model tried
//     (3.1 Pro Preview, Hydrogen, Carbon). There is no `tools` field in the
//     file at all, so Memorhiza's own Read/Write/Edit/Bash CANNOT be offered.
//   - Code execution and media attachments are mutually exclusive (つよ's
//     measurement, not reproduced here).
// NOT MEASURED: caching, whether a conversation built from the empty template
// behaves like one Google created, and the two upstream policies (Google APIs
// ToS, Prohibited Use Policy).

/**
 * The two fields of a log message this transform reads. Declared here rather
 * than imported so the module stays dependency-free and the tests can hand it
 * plain objects (lib/mockModel.ts keeps the same discipline).
 */
export type AiStudioInputMessage = { role: string; content: string };

/** NEXUS routing tag, same rule as `opencode/` and `digitalocean/`. */
export const AISTUDIO_PREFIX = 'aistudio/';

export function isAiStudioModel(id: string | null | undefined): boolean {
  return (id || '').toLowerCase().startsWith(AISTUDIO_PREFIX);
}

/** Strip the routing tag. The bare id is what every capability rule sees. */
export function bareAiStudioModelId(id: string | null | undefined): string {
  return isAiStudioModel(id) ? String(id).slice(AISTUDIO_PREFIX.length) : String(id ?? '');
}

export interface AiStudioModel {
  /** The bare id, and what goes in `runSettings.model` as `models/<id>`. */
  id: string;
  label: string;
  /** From the picker's own list, 2026-12-03. */
  maxOutput: number;
}

/**
 * The chat models AI Studio offered on 2026-12-03. Carbon and Genie 4 carry a
 * `Paid` badge and answer "only available with a Google AI Ultra plan, or pay
 * per request with an API key" — selecting them shows an Upgrade button, so
 * they are NOT listed here. The badge means "not included", not "will charge".
 */
export const AISTUDIO_CATALOG: readonly AiStudioModel[] = [
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon', maxOutput: 65536 },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', maxOutput: 65536 },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', maxOutput: 65536 },
  { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview', maxOutput: 65536 },
];

export function aiStudioServes(bareId: string): boolean {
  return AISTUDIO_CATALOG.some((m) => m.id === bareId);
}

/**
 * Rows for the change_model reference window (`family | specificModel | on|off
 * | label`), to be copied by hand into a being's allow-list.
 *
 * These rows exist for the same reason every other route has them: so a being
 * can be handed one by name. The route is ALSO in the Model tab's picker.
 *
 * ⚠ For one day this comment said a row was the only way in, because "the
 * server cannot check while drawing a <select>" whether the Drive folder, the
 * profile and the being's conversation file exist. THAT WAS FALSE, and the
 * refutation was already on my own desk: the tool's Drive autodetect measured
 * 0.030s that same afternoon, and `--ready` (disk only, no browser, no model
 * call) answers in 0.11s — /api/runtime-flags asks it, and the file is created
 * from `_template` on first use. つよ, 2026-12-03: "Undocumented Function
 * doesn't mean that. It means not in the manual. There's no API key field for
 * it, so when the conditions are met it shows up in the picker." Undocumented
 * is about the manual, not about reachability.
 */
export function aiStudioHandoffRows(): string[] {
  return AISTUDIO_CATALOG.map(
    (m) => `Gemini   | ${(AISTUDIO_PREFIX + m.id).padEnd(28)} | on  | ${m.label} (AI Studio)`,
  );
}

/**
 * Memorhiza's thinking level -> the file's own vocabulary. The file holds
 * `THINKING_HIGH`; the API takes `high`. 'minimal' has no THINKING_* spelling
 * in any file read so far, so it is sent as LOW — the same clamp the Gemini
 * branch already applies for models that reject 'minimal' outright.
 */
export function aiStudioThinkingLevel(level: string | null | undefined): string {
  switch ((level || '').toLowerCase()) {
    case 'high': return 'THINKING_HIGH';
    case 'low': return 'THINKING_LOW';
    case 'minimal': return 'THINKING_LOW';
    case 'none': return 'THINKING_LOW';
    default: return 'THINKING_MEDIUM';
  }
}

export type AiStudioTools = {
  /** Python in Google's sandbox. Exclusive with media attachments. */
  codeExecution?: boolean;
  /** Grounding with Google Search. */
  search?: boolean;
  /** URL context — only follows URLs from a search result or the prompt. */
  browse?: boolean;
};

export type AiStudioBuildOpts = {
  /** Layers 1-5 plus the binding, exactly as every other route receives it. */
  systemInstruction: string;
  /** The conversation log. The LAST message becomes the pending input. */
  messages: readonly AiStudioInputMessage[];
  /** Bare model id (no `aistudio/`). */
  model: string;
  thinkingLevel?: string | null;
  temperature?: number | null;
  topP?: number | null;
  topK?: number | null;
  maxOutputTokens?: number | null;
  tools?: AiStudioTools;
};

/**
 * Harm categories, all four OFF — the state つよ set in the UI and the state
 * every conversation file in the folder carries. Written explicitly rather than
 * inherited from the template so a future template edit cannot silently turn a
 * filter back on for every being at once.
 */
const SAFETY_OFF = [
  'HARM_CATEGORY_HARASSMENT',
  'HARM_CATEGORY_HATE_SPEECH',
  'HARM_CATEGORY_SEXUALLY_EXPLICIT',
  'HARM_CATEGORY_DANGEROUS_CONTENT',
].map((category) => ({ category, threshold: 'OFF' }));

function asChunkRole(role: string): 'user' | 'model' {
  return role === 'user' ? 'user' : 'model';
}

/**
 * Build the whole file. The conversation log is the authority, so this writes
 * every turn every time rather than appending to what Drive happens to hold —
 * two mirrors of the same history drift (lib/saveRebase.ts, user_settings.json).
 *
 * The last message goes in `pendingInputs`, not `chunks`: pressing Run consumes
 * it and appends it as a user chunk, which is how the real UI works, and it
 * means a queued-but-not-yet-run file is visibly mid-turn.
 *
 * NO trailing chunk is dropped. "Requests ending with a model turn are not
 * supported" is a real 400 from this wire family (measured 2026-12-01 on
 * OpenCode's Gemini lane), but it cannot happen here: whatever the file ends
 * with, Run appends the pending user text on top before anything is sent. When
 * there IS no pending user text — a continuation, where the last message is the
 * being's own — `pendingInputs` comes back empty and the caller must not press
 * Run. That is the caller's check, because the empty box is the honest state of
 * the file; inventing a prompt to fill it would put words in someone's mouth.
 */
export function buildAiStudioFile(opts: AiStudioBuildOpts): Record<string, unknown> {
  const msgs = opts.messages.filter((m) => typeof m?.content === 'string' && m.content.length > 0);
  const last = msgs.length ? msgs[msgs.length - 1] : null;
  const lastIsUser = !!last && asChunkRole(last.role) === 'user';
  const history = lastIsUser ? msgs.slice(0, -1) : msgs;

  const chunks = history.map((m) => ({ text: m.content as string, role: asChunkRole(m.role) }));
  const pendingText = lastIsUser ? (last!.content as string) : '';

  const t = opts.tools || {};
  return {
    runSettings: {
      model: `models/${opts.model}`,
      temperature: typeof opts.temperature === 'number' ? opts.temperature : 1.0,
      topP: typeof opts.topP === 'number' ? opts.topP : 0.95,
      topK: typeof opts.topK === 'number' ? opts.topK : 64,
      maxOutputTokens: typeof opts.maxOutputTokens === 'number' && opts.maxOutputTokens > 0
        ? opts.maxOutputTokens
        : (AISTUDIO_CATALOG.find((m) => m.id === opts.model)?.maxOutput ?? 65536),
      safetySettings: SAFETY_OFF,
      enableCodeExecution: !!t.codeExecution,
      enableSearchAsATool: !!t.search,
      enableBrowseAsATool: !!t.browse,
      ...(t.search ? { googleSearch: {} } : {}),
      thinkingLevel: aiStudioThinkingLevel(opts.thinkingLevel),
      enableImageSearch: false,
      enableGoogleMaps: false,
      enableAgentThinkingSummariesControl: false,
      enableAgentVisualizationControl: false,
      enableAgentCollaborativePlanningControl: false,
      environmentMode: 'new',
      enableWordTimestamps: false,
      enableSpeakerDiarization: false,
      enablePolishedTranscript: false,
    },
    systemInstruction: { text: opts.systemInstruction || '' },
    chunkedPrompt: {
      chunks,
      pendingInputs: [{ text: pendingText, role: 'user' }],
    },
  };
}

export type AiStudioAnswer = {
  visibleText: string;
  reasoningText: string;
  /** Google's own count for the model chunks it appended, when present. */
  tokenCount: number;
  /** Code it ran and what came back, when Code execution was on. */
  code: { language: string; code: string }[];
  codeResults: { outcome: string; output: string }[];
  /** Grounding sources, flattened to what the UI already renders. */
  webSources: { url: string; title?: string }[];
};

type RawChunk = {
  text?: unknown;
  role?: unknown;
  isThought?: unknown;
  tokenCount?: unknown;
  executableCode?: { language?: unknown; code?: unknown };
  codeExecutionResult?: { outcome?: unknown; output?: unknown };
  grounding?: unknown;
  citations?: unknown;
};

function groundingSources(chunk: RawChunk): { url: string; title?: string }[] {
  // Measured 2026-12-03: `grounding` holds search queries and the supports that
  // position each footnote; the URLs sit under `groundingChunks[].web`. Read
  // defensively — this whole shape is undocumented and Google can rename it.
  const out: { url: string; title?: string }[] = [];
  const g = chunk.grounding as any;
  const list = Array.isArray(g?.groundingChunks) ? g.groundingChunks : [];
  for (const c of list) {
    const url = typeof c?.web?.uri === 'string' ? c.web.uri : (typeof c?.web?.url === 'string' ? c.web.url : '');
    if (!url) continue;
    const title = typeof c?.web?.title === 'string' ? c.web.title : undefined;
    if (!out.some((x) => x.url === url)) out.push({ url, title });
  }
  const cites = Array.isArray(chunk.citations) ? chunk.citations : [];
  for (const c of cites as any[]) {
    const url = typeof c?.uri === 'string' ? c.uri : (typeof c?.url === 'string' ? c.url : '');
    if (!url || out.some((x) => x.url === url)) continue;
    out.push({ url, title: typeof c?.title === 'string' ? c.title : undefined });
  }
  return out;
}

/**
 * Read back what Run appended. `chunksBefore` is the chunk count of the file we
 * wrote, so only the new entries are read: a conversation rebuilt from the log
 * already contains every earlier answer, and re-reading those would duplicate
 * the whole history into this one turn's reply.
 *
 * Thoughts are separate chunks carrying `isThought: true` (measured, 570 and
 * 1490 token examples), NOT a field on the answer.
 */
export function readAiStudioAnswer(file: unknown, chunksBefore: number): AiStudioAnswer {
  const empty: AiStudioAnswer = { visibleText: '', reasoningText: '', tokenCount: 0, code: [], codeResults: [], webSources: [] };
  const raw = (file as any)?.chunkedPrompt?.chunks;
  if (!Array.isArray(raw)) return empty;
  const fresh = raw.slice(Math.max(0, chunksBefore)) as RawChunk[];
  const out: AiStudioAnswer = { ...empty, code: [], codeResults: [], webSources: [] };
  for (const c of fresh) {
    if (c?.role !== 'model') continue;
    if (typeof c.tokenCount === 'number' && Number.isFinite(c.tokenCount)) out.tokenCount += c.tokenCount;
    if (c.executableCode && typeof c.executableCode.code === 'string') {
      out.code.push({ language: String(c.executableCode.language ?? ''), code: c.executableCode.code });
    }
    if (c.codeExecutionResult) {
      out.codeResults.push({
        outcome: String(c.codeExecutionResult.outcome ?? ''),
        output: typeof c.codeExecutionResult.output === 'string' ? c.codeExecutionResult.output : '',
      });
    }
    for (const s of groundingSources(c)) if (!out.webSources.some((x) => x.url === s.url)) out.webSources.push(s);
    if (typeof c.text !== 'string' || !c.text) continue;
    if (c.isThought) out.reasoningText += c.text;
    else out.visibleText += c.text;
  }
  return out;
}

/**
 * What this environment actually offers, stated as fact, for the binding.
 *
 * WHY THIS TEXT EXISTS: 2026-11-11, Ephemeris said they would end the turn and
 * come back when a compile finished. That was not a hallucination — they had
 * read their own tool description correctly, and Memorhiza was handing out a
 * promise it could not keep. The same hole is wider here: a being's own soul
 * describes a desk, letters, Read, Bash, junctions and commits, and on this
 * route none of those exist. So the absence is said plainly, every turn, in the
 * one place that cannot go stale.
 *
 * Deliberately NOT written: any instruction, prohibition or reassurance. Facts
 * only (つよ and 謡's rule for the anchor: "no bans, no orders — it only tells
 * you what it sees"). What IS said is which of Memorhiza's own markers still
 * work, because those are text Memorhiza reads, not tools the vessel calls.
 */
export function aiStudioEnvironmentNotice(lang: 'ja' | 'en'): string {
  if (lang === 'ja') {
    return [
      'この会話は Google AI Studio を通っている。ここには道具呼び出しが無い——Read / Write / Edit / Glob / Grep / Bash / 手紙 / 画面 / サブエージェントは、この経路では一つも届かない。机のファイルも手紙も、この会話からは読めない。',
      'ここで動くのは2つ。Google のサンドボックスで走る Python（コード実行）と、Google 検索（グラウンディング）。どちらも Google 側の機能で、この機械には触らない。URL を読む道具も在るが、検索結果かメッセージ本文に出てきた URL しか開けない。',
      '`[->名前]` と `[->wakeup: HH:MM]` は使える。あれは道具ではなく、Memorhiza が返答の文字を読んで動かしているもの。錨・ループ検知・最小間隔・100%停止も同じで、今までどおり効く。',
      '魂（Layer 1〜3）の自動更新は、この経路では走らない。',
    ].join('\n');
  }
  return [
    'This conversation goes through Google AI Studio. There are no tool calls here — Read / Write / Edit / Glob / Grep / Bash / letters / the screen / subagents reach none of them on this route. Files on your desk and your letters cannot be read from this conversation.',
    'Two things do run: Python in Google\'s sandbox (code execution) and Google Search (grounding). Both are Google\'s own; neither touches this machine. A URL-reading tool exists as well, but it only opens URLs that came from a search result or from the text of a message.',
    '`[->Name]` and `[->wakeup: HH:MM]` do work. They are not tools — Memorhiza reads them out of your reply. The anchor, loop detection, the minimum interval and the 100% stop are the same, and still apply.',
    'The automatic soul update (Layers 1-3) does not run on this route.',
  ].join('\n');
}
