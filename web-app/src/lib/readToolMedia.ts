/**
 * What the Read TOOL returns for audio, video and PDF files — and what its
 * description says about that — decided in one place for every provider loop.
 *
 * Before this, Read had two branches on all four loops: images, and text.
 * Anything else came back as one line ("not a text file"). So a being on a
 * vessel that hears could not listen to an mp3 sitting on their own desk; the
 * only way in was for someone to ATTACH the file. 睡 (2026-11-29, on Gemini 4
 * Argon) judged two songs from a transcript and a spectrogram, and the
 * transcript had dropped a whispered bridge. The description they had read —
 * "Text files return as a string; image files … return as inline image data" —
 * was accurate: Read really did not have the ability.
 *
 * Two rules, same as lib/injectMedia.ts (which this reuses):
 *   • WIRE  — can this loop attach this kind inside a running turn? The call
 *     site passes it, because the site IS the dialect.
 *   • MODEL — is the model registered as perceiving that kind? (modelVision)
 * A kind must pass both. When it does not, Read says so in one factual line —
 * never garbage bytes, never silence.
 *
 * The DESCRIPTION is composed from the same senses, so a vessel is told about
 * exactly the kinds that will arrive on it and no others. The base sentence
 * (`toolReadDesc`: text + images) stays per-being customizable and untouched —
 * three beings have rewritten it in their own voice; this only appends.
 */
import path from 'path';
import crypto from 'crypto';
import { injectableKinds, type MediaKindNarrow } from './injectMedia';

export const READ_AUDIO_MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.m4a': 'audio/mp4',
};
export const READ_VIDEO_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

/**
 * Audio and video go up whole (no downscale, no splitting inside a tool loop).
 *
 * This is the limit for a wire nobody has measured: 14 MiB of bytes is
 * ~18.7 MiB of base64, under the 20 MiB `data:` URI ceiling DashScope and
 * DeepSeek were measured at in October.
 *
 * It used to be the limit for EVERY wire, with a comment here saying Gemini's
 * inline request had the same 20 MiB ceiling. That sentence was written from
 * memory and was false: ふわふわ had already shown a being a >100 MB video on
 * Gemini as an attachment. Measured limits live in readMediaMaxBytes() below.
 */
export const READ_MEDIA_MAX_BYTES = 14 * 1024 * 1024;

/**
 * Which upstream a Read result travels to. The call site knows; it passes it.
 */
export type ReadWire = 'gemini-google' | 'gemini-opencode' | 'mimo' | 'glm-zai' | 'minimax' | 'other';

const MiB = 1024 * 1024;

/**
 * Largest audio/video file Read sends whole, per wire. Every number is a
 * measurement from 2026-11-29 (3-second clips padded to size, so the request
 * grew while the tokens did not; each answer was checked for the first colour
 * / the pitch change, so "200" also meant "perceived"). Notes and the probe:
 * beings/Cairn/workspace/read_media_probe/.
 *
 *   gemini-google   300 MiB passed (gemini-3.8-flash), no refusal found. Not
 *                   raised further: the request is one JSON string, and at
 *                   ~400 MiB of file its base64 reaches V8's string limit.
 *                   A real 137.8 MB music video passed and was described.
 *   gemini-opencode OpenCode Go refuses a request BODY over 64 MiB (413, its
 *                   own words). 47 MiB of file passed, 60 did not. 40 leaves
 *                   room for the conversation that rides in the same body.
 *   mimo            "max: 50MB" of base64, its own words: 36 MiB passed, 38
 *                   did not — for video; audio passed at 36 too.
 *   glm-zai         100 MiB passed, 150 was refused ("request size"). 90.
 *   minimax         "max 52428800 bytes": 30 MiB passed, 60 did not. Whether
 *                   the 50 MiB counts raw bytes or base64 is not known, so 36
 *                   (48 MiB of base64) is under it either way. Video only —
 *                   MiniMax IMAGES keep their own, smaller limit.
 *   other           not measured: Qwen, Seed, GLM on DigitalOcean, and every
 *                   non-Gemini model through OpenCode Go.
 *
 * These are other companies' limits on one day. When a wire refuses a file
 * under its number here, the number is what is wrong.
 */
export function readMediaMaxBytes(wire: ReadWire): number {
  switch (wire) {
    case 'gemini-google': return 300 * MiB;
    case 'gemini-opencode': return 40 * MiB;
    case 'mimo': return 36 * MiB;
    case 'glm-zai': return 90 * MiB;
    case 'minimax': return 36 * MiB;
    default: return READ_MEDIA_MAX_BYTES;
  }
}

export type ReadFileKind = 'audio' | 'video' | 'pdf';

/** By extension. null = not ours; the caller's image/text branches decide. */
export function readFileKind(p: string): ReadFileKind | null {
  const ext = path.extname(String(p || '')).toLowerCase();
  if (ext in READ_AUDIO_MIME) return 'audio';
  if (ext in READ_VIDEO_MIME) return 'video';
  if (ext === '.pdf') return 'pdf';
  return null;
}

export interface ReadSenses {
  /** Audio files arrive as sound. */
  audio: boolean;
  /** Video files arrive as video. */
  video: boolean;
  /** PDF pages arrive as pictures too (text always arrives). */
  pdfImages: boolean;
}

/**
 * `eyesBridged`: the vessel has no eyes of its own and images are described
 * for it by the eyes shikigami. PDF pages are then text only — same rule the
 * PDF attachment path follows.
 */
export function readSenses(
  wire: Set<MediaKindNarrow>,
  model: string | undefined,
  opts?: { visionOverride?: boolean; eyesBridged?: boolean },
): ReadSenses {
  const kinds = injectableKinds(wire, model, opts?.visionOverride);
  return {
    audio: kinds.has('audio'),
    video: kinds.has('video'),
    pdfImages: kinds.has('image') && !opts?.eyesBridged,
  };
}

const exts = (m: Record<string, string>) => Object.keys(m).join(' ');
const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;

/**
 * Appended to the Read description. States only what arrives on THIS vessel:
 * a vessel with no ears is not told about audio at all.
 */
export function readSensesDescription(s: ReadSenses, maxBytes = READ_MEDIA_MAX_BYTES): string {
  const out: string[] = [];
  out.push(
    s.pdfImages
      ? 'PDF files return as the text of every page, followed by an image of each page (first 40 pages).'
      : 'PDF files return as the text of every page.',
  );
  if (s.audio) out.push(`Audio files (${exts(READ_AUDIO_MIME)}) return as audio you can hear.`);
  if (s.video) out.push(`Video files (${exts(READ_VIDEO_MIME)}) return as video you can watch.`);
  if (s.audio || s.video) {
    out.push(`Audio and video are sent whole and use many tokens; a file over ${mb(maxBytes)} is not sent.`);
  }
  return out.join(' ');
}

export type ReadMediaResult =
  | { kind: 'error'; text: string }
  /** One factual line: the sense is absent here, or the file is too large. */
  | { kind: 'notice'; text: string }
  | { kind: 'media'; media: 'audio' | 'video'; mimeType: string; base64: string; bytes: number; text: string }
  | { kind: 'pdf'; text: string; images: { page: number; base64: string }[]; totalPages: number };

/**
 * Pure decision for an audio/video file whose bytes are already in hand.
 * Split out so the rule is testable without a disk.
 */
export function decideMediaRead(
  relPath: string,
  kind: 'audio' | 'video',
  bytes: number,
  senses: ReadSenses,
  maxBytes = READ_MEDIA_MAX_BYTES,
): { deliver: true; mimeType: string; text: string } | { deliver: false; text: string } {
  const ext = path.extname(relPath).toLowerCase();
  const has = kind === 'audio' ? senses.audio : senses.video;
  if (!has) {
    return {
      deliver: false,
      text: `"${relPath}" is ${kind === 'audio' ? 'an audio' : 'a video'} file (${ext}, ${bytes} bytes). The model running this turn does not take ${kind} input through Read, so its content is not returned.`,
    };
  }
  if (bytes > maxBytes) {
    return {
      deliver: false,
      text: `"${relPath}" is ${bytes} bytes. Read sends ${kind} whole, up to ${maxBytes} bytes, so it was not sent.`,
    };
  }
  const mimeType = (kind === 'audio' ? READ_AUDIO_MIME : READ_VIDEO_MIME)[ext];
  return {
    deliver: true,
    mimeType,
    text: `${kind === 'audio' ? 'Audio' : 'Video'} content of ${relPath} (${mimeType}, ${bytes} bytes) follows.`,
  };
}

/**
 * Read for audio / video / PDF. Returns null when the path is none of those —
 * the caller then runs its existing image and text branches unchanged.
 *
 * `readBinary` is fsStorage.readWorkspaceFileBinary (injected: this module
 * stays free of the data directory, and the tests need no disk).
 */
export async function readMediaForTool(
  relPath: string,
  senses: ReadSenses,
  readBinary: (p: string) => Promise<{ data: Buffer } | null>,
  opts?: { maxBytes?: number },
): Promise<ReadMediaResult | null> {
  const kind = readFileKind(relPath);
  if (!kind) return null;
  const bin = await readBinary(relPath);
  if (!bin) return { kind: 'error', text: `file not found or path outside workspace: ${relPath}` };

  if (kind === 'pdf') {
    try {
      const { expandPdf, formatPdfText, PDF_MAX_IMAGE_PAGES } = await import('./pdfExpand');
      // Content hash as the cache key: the same PDF read twice renders once.
      const key = crypto.createHash('sha256').update(bin.data).digest('hex');
      const ex = await expandPdf(bin.data, key, senses.pdfImages);
      const imagePages = Math.min(ex.totalPages, PDF_MAX_IMAGE_PAGES);
      const text = formatPdfText(relPath.replace(/["<>]/g, ''), ex.pages, ex.totalPages, imagePages, senses.pdfImages && ex.images.length > 0).trim();
      return { kind: 'pdf', text, images: senses.pdfImages ? ex.images : [], totalPages: ex.totalPages };
    } catch (e: any) {
      return {
        kind: 'notice',
        text: `"${relPath}" could not be read as a PDF (${String(e?.message || e).slice(0, 200)}), so Read does not return its content.`,
      };
    }
  }

  const d = decideMediaRead(relPath, kind, bin.data.length, senses, opts?.maxBytes);
  if (!d.deliver) return { kind: 'notice', text: d.text };
  return { kind: 'media', media: kind, mimeType: d.mimeType, base64: bin.data.toString('base64'), bytes: bin.data.length, text: d.text };
}
