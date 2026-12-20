import path from 'path';

/**
 * The native ear as an audio-session service: the row, the microphone, the probe.
 *
 * Pure on purpose. Everything here is a decision about WHAT to launch, and the
 * one that costs the most if it is wrong cannot be seen on a working machine —
 * see the probe note below. A machine that already has a listening ear reports
 * "running" either way.
 *
 * WHY A ROW AND NOT A PROFILE
 * audioServices.ts explains why a service is just "how to start it and how to
 * tell whether it is up". The native ear fits that shape with no new machinery:
 * it is a `python` service, and the interpreter is already resolved for every
 * .py engine in this house by resolvePythonInterpreter (venv -> runtime beside
 * the engine -> shared runtime -> PATH).
 *
 * WHAT THIS REMOVES
 * The path. ふわふわ, 2026-12-19: "パスなんてユーザーがインストールする必要ない
 * じゃないですか？" The engine ships inside the repository, so its location is a
 * fact about this clone and not a question for the person installing it.
 */

/** Engine file, relative to web-app. Bundled, so nobody types this. */
export const EAR_ENGINE_REL = path.join('tools', 'ears', 'ear_engine.py');

/**
 * Where the transcripts go: the websocket the house already listens on.
 *
 * Measured 2026-12-20 — voice_service.py / voice_changer.py bind 13000 and
 * ear_service.py binds 13001, and the protocol is one line of plain text per
 * utterance. The ear is the CLIENT of that socket, which is exactly why it must
 * not be probed on it (see below).
 */
export const EAR_SINK_PORT = 13000;

/** The ear's own HTTP status port — phase, device, model, utterance count. */
export const EAR_STATUS_PORT = 13002;

export const EAR_DEFAULT_MODEL = 'kotoba-tech/kotoba-whisper-v2.0-faster';

/** True when a configured path is this engine rather than recognize.exe. */
export function isNativeEar(p: string): boolean {
  return /(^|[\\/])ear_engine\.py$/i.test(String(p || '').trim().replace(/^["']|["']$/g, ''));
}

export interface NativeEarOptions {
  language?: string;
  model?: string;
  /** Websocket the utterances are sent to. */
  sinkPort?: number;
  statusPort?: number;
  id?: string;
  label?: string;
  micName?: string;
}

/**
 * The service row for a native ear.
 *
 * ⚠ THE PROBE IS THE STATUS PORT, NEVER THE SINK PORT.
 * The obvious-looking `{ type: 'tcp', port: 13000 }` is wrong in a way that
 * cannot be noticed from a machine where things work: 13000 is held by
 * voice_service.py, the ear's own consumer. Probing it answers "is the thing
 * that RECEIVES transcripts up", which is true whenever an audio session is
 * running — so a dead ear would report itself green for as long as anything
 * else in the session was alive, and Start would answer "already running".
 * The status port is served by the ear process itself and by nothing else.
 */
export function nativeEarServiceDef(engineAbsPath: string, opts: NativeEarOptions = {}) {
  const language = (opts.language || 'ja').trim();
  const statusPort = opts.statusPort ?? EAR_STATUS_PORT;
  const sinkPort = opts.sinkPort ?? EAR_SINK_PORT;
  return {
    id: opts.id || `native-ear-${language || 'auto'}`,
    label: opts.label || `耳 (${language || 'auto'}) → ${sinkPort}`,
    kind: 'python' as const,
    path: engineAbsPath,
    args: [
      '--model', opts.model || EAR_DEFAULT_MODEL,
      '--language', language,
      '--port', String(sinkPort),
      '--status-port', String(statusPort),
    ],
    probe: { type: 'tcp' as const, port: statusPort },
    enabled: true,
    // Visible, like every other service in this panel: the engine prints its
    // model load, the device it bound to and each utterance it sends, and that
    // output is the only way to tell a listening ear from a wedged one.
    showConsole: true,
    ...(opts.micName ? { micName: opts.micName } : {}),
  };
}

/**
 * A status port no configured service is already probing.
 *
 * Two ears is the normal case here, not an edge one: ふわふわ asked for Japanese
 * and non-Japanese as separate downloads on 2026-12-20, and one engine process
 * takes one language. Two processes sharing a status port would make the second
 * one's probe answer for the first — Start would say "already running" about a
 * process that never launched, which is the same false green the sink-port
 * probe would produce, one layer down.
 */
export function nextFreeStatusPort(
  services: { probe?: { port?: number } }[],
  first: number = EAR_STATUS_PORT,
): number {
  const taken = new Set(
    (services || []).map(s => Number(s?.probe?.port)).filter(n => Number.isFinite(n)),
  );
  let port = first;
  while (taken.has(port)) port += 1;
  return port;
}

/**
 * Turn a saved microphone NAME into the flag this engine understands.
 *
 * recognize.exe takes `--mic <index>`; this engine takes `--device-name
 * <substring>` and refuses to start when the name is absent rather than falling
 * back to the default input. So the resolution that audioServices.resolveArgs
 * performs for the recognizer — look up the current index — must NOT happen
 * here: handing an index to this engine would silently select nothing, and an
 * index is the thing nexus_identity.py's header has warned about since August
 * ("Everything is a NAME. indices turned out to be actively harmful").
 */
export function earMicArgs(args: string[], micName: string): string[] {
  const name = String(micName || '').trim();
  if (!name) return [...args];
  const out = [...args];
  const i = out.indexOf('--device-name');
  if (i >= 0 && i + 1 < out.length) out[i + 1] = name;
  else out.push('--device-name', name);
  return out;
}

/**
 * Parse `ear_engine.py --list-devices` output: lines of `[3] CABLE-B Output …`.
 *
 * Indices are reported because the engine prints them, but they are NOT what
 * gets stored — see earMicArgs. Anything that is not such a line is dropped,
 * because this stream also carries pyaudio's own stderr chatter on Windows.
 */
export function parseEarDevices(stdout: string): { index: number; name: string }[] {
  const out: { index: number; name: string }[] = [];
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const m = /^\s*\[(\d+)\]\s+(.+?)\s*$/.exec(raw);
    if (m && m[2]) out.push({ index: Number(m[1]), name: m[2] });
  }
  return out;
}
