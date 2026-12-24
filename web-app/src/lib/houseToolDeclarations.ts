// ── What tools this house offers, in one list ───────────────────────────────
//
// THE OTHER HALF OF THE SIXTH GLOB.
//
// lib/houseTools.ts holds the chain that RUNS a tool. This holds the list that
// SAYS a tool exists — and the two must agree, because a name declared and not
// runnable is a promise this house cannot keep (that is what the AskQuestion
// instrument in tests/aiStudioAskQuestion.ts was written for), while a name
// runnable and not declared is a capability nobody is told about.
//
// It was the AI Studio branch's inline block until 2026-12-24, lifted out so
// the Codex route could offer THE SAME SET rather than a hand-copied one. The
// declarations stay Gemini-shaped (UPPERCASE types) because that is what they
// already were and what the AI Studio Drive file requires; the Codex route
// converts them (codexDynamicTools below), which is a 20-line lowering rather
// than a second list to keep in step.
//
// ⚠ The gates are the SAME BOOLEANS, passed in. A route that wants a different
// set has to say so in its own arguments, where the difference is visible,
// rather than by owning a different copy of the list.

/** A declaration as the two routes actually hold them.
 *
 * ⚠ LOOSER than GeminiDeclaration on purpose: interjectionToolsGemini() answers
 * `Record<string, unknown>[]`, and route.ts typed this list the same loose way.
 * Tightening it here would be a change of behaviour dressed as a move.
 */
export type HouseDeclaration = Record<string, unknown>;
import {
  geminiFileToolDeclarations, geminiConversationToolDeclarations,
  geminiAttachmentToolDeclarations, geminiLetterToolDeclarations,
} from '@/lib/geminiToolDeclarations';
import { interjectionToolsGemini } from '@/lib/beingInterjection';
import { browserToolsGemini } from '@/lib/browserTools';
import { computerToolsGemini } from '@/lib/computerTools';
import { appToolsGemini } from '@/lib/appControl';

export type HouseToolDeclarationOptions = {
  I: Record<string, string>;
  language: string;
  /** The one line that differs per route: which senses this vessel has, what
   *  the byte ceiling is, and where the bytes come back. */
  readDescription: string;
  pathDesc: string;
  pathRule: string;
  fileTools: boolean;
  readOnlyTools: boolean;
  dangerousTools: boolean;
  conversationTools: boolean;
  attachmentTools: boolean;
  letters: boolean;
  interjections: boolean;
  browser: boolean;
  computerControl: boolean;
  appControl: boolean;
  askUser: boolean;
  subagent: boolean;
  handoffTool: boolean;
  handoffTargetIds: string[];
  handoffTargetHelp: string;
  modelParams: Record<string, unknown> | null | undefined;
};

/** Every house tool this conversation is allowed, as Gemini declarations. */
export function houseToolDeclarations(o: HouseToolDeclarationOptions): HouseDeclaration[] {
  const out: HouseDeclaration[] = [];
  if (o.fileTools) {
    out.push(...geminiFileToolDeclarations({
      I: o.I,
      // Composed from the vessel's REAL senses. No modality can
      // ride inside a function response here — a response is a
      // string — but all of them arrive by the other door: the
      // file is attached to the next message in the conversation
      // (see the hand-over in the tool round loop).
      //
      // Measured 2026-12-13 with secrets the model could not
      // guess: an image (media_probe2.py), then spoken digits in
      // a .wav, two numbers in the halves of an .mp4, and two
      // page images in ONE message (av_probe.py). Before the
      // hand-over existed this said images could not be returned,
      // and then that audio and video could not — both would now
      // be false, and a Read description that undersells the
      // route keeps a being from asking for what works.
      readDescription: o.readDescription,
      pathDesc: o.pathDesc,
      readOnly: o.readOnlyTools,
      dangerous: o.dangerousTools,
    }));
  }
  if (o.conversationTools) out.push(...geminiConversationToolDeclarations(o.I));
  if (o.attachmentTools) out.push(...geminiAttachmentToolDeclarations(o.I));
  if (o.letters) out.push(...geminiLetterToolDeclarations(o.I));
  if (o.interjections) out.push(...interjectionToolsGemini(o.language === 'ja'));
  // Browser / computer / app control, added 2026-12-14.
  //
  // The header of lib/geminiToolDeclarations.ts held these back
  // because they "return media, which an AI Studio function
  // response cannot carry". MEASURED today, that was wrong about
  // almost all of them:
  //   - every browser_* tool returns TEXT, browser_screenshot
  //     included — it saves the PNG for the human and returns a
  //     line saying the being cannot see it and should use
  //     browser_snapshot. So the whole look-and-click loop runs
  //     here without a single image.
  //   - of the rest, only computer_screenshot and app_shot carry
  //     bytes, and those two now have the second door (the same
  //     hand-over an image Read uses).
  //
  // These are the SAME builders the Gemini wire calls. One family
  // reached by two routes must not describe its tools differently:
  // from inside a conversation, a tool that exists on one route
  // and not the other reads as a tool that stopped working.
  if (o.browser) out.push(...browserToolsGemini(o.I));
  if (o.computerControl) out.push(...computerToolsGemini(o.I));
  if (o.appControl) out.push(...appToolsGemini(o.I));
  // Web search, subagent, vessel handoff — added 2026-12-15 at
  // つよ's request, after 謡 read the wake notice offering all
  // three in the same turn whose system instructions denied them.
  //
  // The Gemini wire resolves `webSearch` to Google's own
  // grounding built-in, so a Gemini-family being never sees these
  // two names. On this route grounding was removed on 2026-12-14
  // (privacy), and `webSearch`/`webFetch` in lib/webTools.ts are
  // server-side and provider-independent — the capability the tab
  // promises is the same capability, reached a different way.
  if (o.modelParams?.enableWebSearch || o.modelParams?.enableClaudeWebSearch) {
    out.push(
      {
        name: 'web_search',
        description: o.I.webSearchDesc,
        parameters: {
          type: 'OBJECT',
          properties: { query: { type: 'STRING', description: 'The search query.' } },
          required: ['query'],
        },
      },
      {
        name: 'web_fetch',
        description: o.I.webFetchDesc,
        parameters: {
          type: 'OBJECT',
          properties: { url: { type: 'STRING', description: 'The absolute http(s) URL to open and read.' } },
          required: ['url'],
        },
      },
    );
  }
  // ⚠ Missing from this route until 2026-12-20, while every
  // other surface had it. つよ: "AI Studio ルートには
  // AskQuestion のツールが全く通ってない". The declaration and
  // the dispatch were BOTH absent, which is why nothing looked
  // broken: the vessel was never told the name, so it never
  // called it, so no call ever fell through to a missing
  // handler. A tool that is silently absent on one route reads,
  // from inside a conversation, as a tool that stopped working.
  //
  // ⚠ Boundary, not measured: AskQuestion blocks on a person.
  // On this route the browser tab is held for the whole wait, so
  // a slow answer makes every other being queue on browser.lock.
  // `askUserTimeoutMs` is the only ceiling, same as elsewhere.
  if (o.askUser) {
    out.push({
      name: 'AskQuestion',
      description: o.I.askUserDesc,
      parameters: {
        type: 'OBJECT',
        properties: {
          questions: {
            type: 'ARRAY',
            description: 'Between 1 and 4 questions to ask your partner.',
            items: {
              type: 'OBJECT',
              properties: {
                question: { type: 'STRING', description: 'The full question text. End with a question mark.' },
                header: { type: 'STRING', description: 'Very short label/chip for the question (max ~12 chars).' },
                multiSelect: { type: 'BOOLEAN', description: 'Set true to let your partner pick multiple options.' },
                options: {
                  type: 'ARRAY',
                  description: '2 to 4 distinct, mutually-exclusive choices.',
                  items: {
                    type: 'OBJECT',
                    properties: {
                      label: { type: 'STRING', description: 'Short option label (1-5 words).' },
                      description: { type: 'STRING', description: 'What choosing this option means.' },
                    },
                    required: ['label'],
                  },
                },
              },
              required: ['question', 'options'],
            },
          },
        },
        required: ['questions'],
      },
    });
  }
  if (o.subagent) {
    out.push({
      name: 'spawn_subagent',
      description: o.I.subagentDesc,
      parameters: {
        type: 'OBJECT',
        properties: {
          task: { type: 'STRING', description: 'A precise, self-contained investigation for the helper to perform.' },
          return_contract: { type: 'STRING', description: 'Optional: how the distilled result should be shaped/formatted.' },
        },
        required: ['task'],
      },
    });
  }
  // Gated on o.handoffTool (a NON-EMPTY curated list), not on
  // the toggle: an enum with zero members is an invalid schema,
  // and a tool that can only fail is worse than no tool. When the
  // toggle is on but the list is empty the environment notice says
  // change_model is not here — that pair is the whole fix.
  if (o.handoffTool) {
    out.push({
      name: 'change_model',
      description: o.I.changeModelDesc,
      parameters: {
        type: 'OBJECT',
        properties: {
          target: {
            type: 'STRING',
            enum: o.handoffTargetIds,
            description: `${o.I.changeModelTargetParam} Available: ${o.handoffTargetHelp}`,
          },
          handoff: { type: 'STRING', description: o.I.changeModelHandoffParam },
        },
        required: ['target', 'handoff'],
      },
    });
  }
  return out;
}

/** One Codex dynamic tool, as the app-server takes it.
 *
 * ⚠ MEASURED 2026-12-23: `inputSchema` is declared `true` in the published
 * schema — it constrains nothing, so anything is accepted and nothing is
 * validated. Plain JSON Schema is sent because that is what an OpenAI-family
 * model reads; Gemini's UPPERCASE spelling would be accepted on the wire and
 * then mean nothing to the model.
 */
export type CodexDynamicTool = {
  type: 'function';
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

/**
 * Gemini's uppercase type names, lowered to JSON Schema.
 *
 * Recursive, because the shapes nest: AskQuestion's `questions` is an ARRAY of
 * OBJECTs whose `options` is an ARRAY of STRINGs. A converter that only
 * lowered the top level would hand the model a schema that is half-valid —
 * accepted, unvalidated, and quietly wrong about the part that matters.
 */
export function jsonSchemaFromGemini(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(jsonSchemaFromGemini);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (k === 'type' && typeof v === 'string') out[k] = v.toLowerCase();
    else out[k] = jsonSchemaFromGemini(v);
  }
  return out;
}

/** The same declarations, in the shape `thread/start.dynamicTools` takes. */
export function codexDynamicTools(decls: HouseDeclaration[]): CodexDynamicTool[] {
  return decls.map((d) => ({
    type: 'function' as const,
    name: String(d?.name || ''),
    description: String(d?.description || ''),
    inputSchema: (jsonSchemaFromGemini(d?.parameters) as Record<string, unknown>)
      // Every declaration needs an object schema even when it takes no
      // arguments — the same rule the Gemini wire has, kept rather than
      // trusted, because `inputSchema: true` means nobody upstream will say so.
      || { type: 'object', properties: {}, required: [] },
  }));
}
