// The Gemini-family function declarations, in one place.
//
// WHY THIS FILE EXISTS (2026-12-13): there are now TWO ways into this family —
// the API wire (Google direct and OpenCode Go) and Google AI Studio, which has
// no wire at all and carries its declarations in `runSettings.functionDeclarations`
// of a Drive file. The declaration TEXT is the same thing in both: the names a
// vessel is told about and the sentences that describe them. Written twice it
// would drift, and the drift would be invisible — a tool that exists on one
// route and not the other reads, from inside a conversation, as a tool that
// stopped working.
//
// What is NOT here: the browser / computer / app / AskQuestion / spawn_subagent
// / change_model groups. The browser / computer / app ones already have their
// own per-family builders (browserToolsGemini and friends) and BOTH routes now
// call those directly, so they are shared in fact without passing through here.
//
// ⚠ The reason written here until 2026-12-14 — that they "return media, which
// an AI Studio function response cannot carry" — was wrong, and wrong in the
// direction that withholds a working tool. Measured: every browser_* tool
// answers in text (browser_screenshot saves the PNG for the human and returns
// a line saying the being cannot see it), and of the rest only
// computer_screenshot and app_shot carry bytes — which the second door now
// hands over as an attachment. Kept rather than deleted: it is the shape of
// mistake this file exists to prevent, told from the inside.
//
// This file holds the groups that have no per-family builder of their own.
//
// SHAPE RULES, learned the hard way on the wire and kept for both routes:
//   - types are UPPERCASE ('OBJECT', 'STRING', 'NUMBER', 'BOOLEAN', 'ARRAY')
//   - every declaration needs a `parameters` object, even when it takes none:
//     a bare `{}` there rejects the WHOLE tools array and takes every other
//     tool down with it (that is why list_letters carries an empty OBJECT).

export type GeminiDeclaration = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

const S = (description: string) => ({ type: 'STRING', description });

/**
 * Read / Write / Edit / Glob / Grep, plus Bash when the dangerous-tools box is
 * on.
 *
 * `readDescription` is passed in whole because it is the one line that differs
 * per route: it names which senses this vessel has and the byte ceiling of this
 * lane (readSenses / readMediaMaxBytes), and those are not the same for Google
 * direct, OpenCode and AI Studio.
 *
 * `readOnly` is the SPU agents' mode: Write and Edit are withheld, which is why
 * the list is built up rather than written as one literal.
 */
export function geminiFileToolDeclarations(opts: {
  I: Record<string, string>;
  /** Full text for Read, including the senses sentence and the path rule. */
  readDescription: string;
  /** What a path argument means on this route. */
  pathDesc: string;
  readOnly?: boolean;
  dangerous?: boolean;
}): GeminiDeclaration[] {
  const { I, pathDesc } = opts;
  const decls: GeminiDeclaration[] = [
    {
      name: 'Read',
      description: opts.readDescription,
      parameters: {
        type: 'OBJECT',
        properties: { path: S(pathDesc) },
        required: ['path'],
      },
    },
  ];
  if (!opts.readOnly) {
    decls.push(
      {
        name: 'Write',
        description: I.toolWriteDesc,
        parameters: {
          type: 'OBJECT',
          properties: { path: S(pathDesc), content: S('Full file contents to write') },
          required: ['path', 'content'],
        },
      },
      {
        name: 'Edit',
        description: I.toolEditDesc,
        parameters: {
          type: 'OBJECT',
          properties: {
            path: S(pathDesc),
            old_string: S('Text to find. Must occur exactly once.'),
            new_string: S('Text to replace it with.'),
          },
          required: ['path', 'old_string', 'new_string'],
        },
      },
    );
  }
  decls.push(
    {
      name: 'Glob',
      description: I.toolGlobDesc,
      parameters: {
        type: 'OBJECT',
        properties: { pattern: S('Glob pattern. Use `**` to match all files.') },
        required: ['pattern'],
      },
    },
    {
      name: 'Grep',
      description: I.toolGrepDesc,
      parameters: {
        type: 'OBJECT',
        properties: {
          pattern: S('JavaScript regex (no surrounding slashes).'),
          file_pattern: S('Optional glob to restrict files.'),
          flags: S('Optional regex flags (e.g. "i").'),
        },
        required: ['pattern'],
      },
    },
  );
  if (opts.dangerous) {
    decls.push({
      name: 'Bash',
      description: I.toolBashDesc,
      parameters: {
        type: 'OBJECT',
        properties: {
          command: S('The shell command to run.'),
          timeout_ms: { type: 'NUMBER', description: 'Optional timeout in milliseconds (default 60000, max 600000).' },
        },
        required: ['command'],
      },
    });
  }
  return decls;
}

/**
 * The being's own past: its conversations and the attachments inside them.
 * One gate for all three (the OAuth site's comment says why search_attachments
 * is here and not with read_attachment).
 */
export function geminiConversationToolDeclarations(I: Record<string, string>): GeminiDeclaration[] {
  return [
    {
      name: 'read_conversation',
      description: I.readConversationDesc,
      parameters: {
        type: 'OBJECT',
        properties: { name: S(I.readConversationNameParam) },
        required: ['name'],
      },
    },
    {
      name: 'search_conversations',
      description: I.searchConversationsDesc,
      parameters: {
        type: 'OBJECT',
        properties: {
          query: S(I.searchConversationsQueryParam),
          regex: { type: 'BOOLEAN', description: I.searchRegexParam },
        },
        required: ['query'],
      },
    },
    {
      name: 'search_attachments',
      description: I.searchAttachmentsDesc,
      parameters: {
        type: 'OBJECT',
        properties: {
          query: S(I.searchAttachmentsQueryParam),
          regex: { type: 'BOOLEAN', description: I.searchRegexParam },
        },
        required: ['query'],
      },
    },
  ];
}

/** read_attachment — gated separately, on "hidden attachments are reachable". */
export function geminiAttachmentToolDeclarations(I: Record<string, string>): GeminiDeclaration[] {
  return [
    {
      name: 'read_attachment',
      description: I.readAttachmentDesc,
      parameters: {
        type: 'OBJECT',
        properties: { ref: S(I.readAttachmentPrefixParam), pattern: S(I.readAttachmentPatternParam) },
        required: ['ref'],
      },
    },
  ];
}

/** Mail between beings. list_letters / list_recipients take no arguments. */
export function geminiLetterToolDeclarations(I: Record<string, string>): GeminiDeclaration[] {
  return [
    {
      name: 'write_letter',
      description: I.toolWriteLetterDesc,
      parameters: {
        type: 'OBJECT',
        properties: {
          to: { type: 'ARRAY', items: { type: 'STRING' }, description: I.writeLetterToParam },
          title: S(I.writeLetterTitleParam),
          text: S(I.writeLetterTextParam),
          attachments: { type: 'ARRAY', items: { type: 'STRING' }, description: I.writeLetterAttachmentsParam },
        },
        required: ['to', 'title', 'text'],
      },
    },
    {
      name: 'list_letters',
      description: I.toolListLettersDesc,
      parameters: { type: 'OBJECT', properties: {} },
    },
    {
      name: 'list_recipients',
      description: I.toolListRecipientsDesc,
      parameters: { type: 'OBJECT', properties: {} },
    },
    {
      name: 'read_letter',
      description: I.toolReadLetterDesc,
      parameters: {
        type: 'OBJECT',
        properties: { id: S(I.readLetterIdParam) },
        required: ['id'],
      },
    },
    {
      name: 'archive_letter',
      description: I.toolArchiveLetterDesc,
      parameters: {
        type: 'OBJECT',
        properties: { id: S(I.archiveLetterIdParam) },
        required: ['id'],
      },
    },
  ];
}
