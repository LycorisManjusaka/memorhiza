/**
 * mediaWireLimits — how large an audio/video file each upstream accepts.
 *
 * ONE table, three readers:
 *   • Read (lib/readToolMedia.ts) — a file a being opens inside a turn;
 *   • the attachment preflight in api/chat/route.ts — a file a person attached;
 *   • the browser's "auto-split oversize videos" trigger (InputArea).
 * Until 2026-11-29 the last two each carried their own "20 MiB", written for
 * DashScope and DeepSeek in October and then read as "every OpenAI-shaped
 * provider". Measured, GLM (Z.AI), MiMo and MiniMax all take more.
 *
 * Pure: no node imports, so the browser can import it.
 */
import { isOpenCodeModel } from './opencodeGo';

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

/**
 * Which wire a conversation's vessel is on, from the two saved fields. Mirrors
 * the branches in api/chat/route.ts (family by name, OpenCode Go and
 * DigitalOcean by model-id prefix). Anything not measured is 'other'.
 */
export function wireForVessel(family: string | undefined | null, model: string | undefined | null): ReadWire {
  const fam = String(family || '').toLowerCase();
  const id = String(model || '');
  const oc = isOpenCodeModel(id);
  if (fam.includes('gemini')) return oc ? 'gemini-opencode' : 'gemini-google';
  if (oc) return 'other';
  if (fam.includes('mimo')) return 'mimo';
  if (fam.includes('glm')) return id.startsWith('digitalocean/') ? 'other' : 'glm-zai';
  if (fam.includes('minimax')) return 'minimax';
  return 'other';
}

/** The 20 MiB `data:` URI ceiling measured on DashScope / DeepSeek (October). */
export const DATA_URI_FLOOR = 20 * MiB;

function base64Len(rawBytes: number): number {
  return Math.ceil(rawBytes / 3) * 4;
}

/**
 * Longest `data:<mime>;base64,…` string the preflight lets through for one
 * attached file. Audio and video follow the measured table; never BELOW the
 * old 20 MiB, so this only loosens. Images and everything else stay at 20 MiB:
 * the measurements were made with audio and video, and MiniMax images have
 * their own smaller limit handled elsewhere.
 */
export function attachmentMaxDataUriLen(wire: ReadWire, mimeType: string | undefined | null): number {
  const m = String(mimeType || '').toLowerCase();
  if (!(m.startsWith('audio/') || m.startsWith('video/'))) return DATA_URI_FLOOR;
  return Math.max(DATA_URI_FLOOR, base64Len(readMediaMaxBytes(wire)));
}

/**
 * Raw size above which the browser re-encodes/splits a video when the
 * auto-split setting is on. 15 MiB is the old trigger (15 MiB raw is just over
 * 20 MiB of base64); a wire measured to take more is not split below its limit.
 */
export function videoSplitThresholdBytes(wire: ReadWire): number {
  return Math.max(15 * MiB, readMediaMaxBytes(wire));
}
