import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  EAR_DEFAULT_MODEL,
  EAR_SINK_PORT,
  EAR_STATUS_PORT,
  earMicArgs,
  isNativeEar,
  nativeEarServiceDef,
  nextFreeStatusPort,
  parseEarDevices,
} from '@/lib/nativeEar';
import { bundledEarEngine, cmdLineFor, resolveArgs, saveServices } from '@/lib/audioServices';

// ── The reason this file exists ───────────────────────────────────────────────
//
// The native ear becomes a row in audio_services.json, and the two decisions
// that cost the most if they are wrong are both INVISIBLE on a machine where
// things work:
//
//   • Probing the sink port (13000) instead of the status port. 13000 belongs
//     to voice_service.py, the ear's consumer. A dead ear would report itself
//     running for as long as anything else in the session was alive.
//   • Resolving the microphone to an INDEX. The engine takes a name substring
//     and matches it itself; an index selects nothing, silently.
//
// Both report "running" / "started" on this machine either way, which is why
// they are pinned here and not described in a comment.

test('the probe watches the ear itself, never the socket it writes to', () => {
  const def = nativeEarServiceDef('C:/x/ear_engine.py');
  assert.equal(def.probe.type, 'tcp');
  assert.equal(def.probe.port, EAR_STATUS_PORT, 'the ear serves this port and nothing else does');
  assert.notEqual(
    def.probe.port, EAR_SINK_PORT,
    'probing the sink port answers for voice_service.py: a dead ear would read as running',
  );
  // And the sink must still be where the transcripts go.
  const i = def.args.indexOf('--port');
  assert.ok(i >= 0 && def.args[i + 1] === String(EAR_SINK_PORT), 'utterances go to the house socket');
});

test('a second ear gets its own status port', () => {
  const first = nativeEarServiceDef('C:/x/ear_engine.py', { language: 'ja' });
  const second = nativeEarServiceDef('C:/x/ear_engine.py', {
    language: 'ru',
    statusPort: nextFreeStatusPort([first]),
  });
  assert.notEqual(
    second.probe.port, first.probe.port,
    'two ears sharing a status port makes the second probe answer for the first',
  );
  assert.notEqual(second.id, first.id, 'start/stop address a row by id');
  // And it steps past ports held by services that are not ears at all.
  assert.equal(nextFreeStatusPort([{ probe: { port: EAR_STATUS_PORT } }]), EAR_STATUS_PORT + 1);
  assert.equal(nextFreeStatusPort([]), EAR_STATUS_PORT);
});

test('the ear is given the microphone NAME, not an index', async () => {
  const def = nativeEarServiceDef(bundledEarEngine(), { micName: 'CABLE-B Output' });
  const { args, warning } = await resolveArgs(def as any);
  assert.equal(warning, undefined, 'a name is not a problem to be warned about');
  const i = args.indexOf('--device-name');
  assert.ok(i >= 0, 'the engine takes --device-name');
  assert.equal(args[i + 1], 'CABLE-B Output');
  assert.ok(!args.includes('--mic'), 'the index flag belongs to recognize.exe only');
  // Replacing, not appending twice.
  const twice = earMicArgs(args, 'Headset Microphone');
  assert.equal(twice.filter(a => a === '--device-name').length, 1);
  assert.equal(twice[twice.indexOf('--device-name') + 1], 'Headset Microphone');
});

test('the microphone name survives a save of the service list', () => {
  // saveServices rebuilds every row field by field and drops what it does not
  // name — so a field that is not in that list is written once and gone the
  // next time anybody presses Save. micName must be in it.
  const src = fs.readFileSync(path.join(process.cwd(), 'src', 'lib', 'audioServices.ts'), 'utf-8');
  const clean = src.slice(src.indexOf('export async function saveServices'));
  assert.match(clean.slice(0, 1500), /micName/, 'saveServices must carry micName through');
  assert.equal(typeof saveServices, 'function');
});

test('device listing survives both Japanese names and truncated ones', () => {
  // Verbatim from `ear_engine.py --list-devices` on this machine, 2026-12-20.
  // The MME section truncates names at 31 characters — the same truncation
  // recognize.exe shows — and the driver line is Japanese, which is what the
  // `-X utf8` (rather than `-I`) in listEarDevices is there to keep readable.
  const out = [
    '[4] CABLE-B Output (VB-Audio Virtua',
    '[18] プライマリ サウンド キャプチャ ドライバー',
    '[22] CABLE-B Output (VB-Audio Virtual Cable B)',
    'pyaudio: some unrelated chatter on stderr',
    '',
  ].join('\r\n');
  const devs = parseEarDevices(out);
  assert.equal(devs.length, 3, 'only bracketed lines are devices');
  assert.equal(devs[1].name, 'プライマリ サウンド キャプチャ ドライバー');
  assert.equal(devs[0].index, 4);
});

test('an argument that is not a path keeps its forward slashes', () => {
  // Measured failure, 2026-12-20 23:11, this machine. cmdQuoteArg converted
  // `/` to `\` in every argument, so the engine was launched with
  // `--model kotoba-tech\kotoba-whisper-v2.0-faster` and faster-whisper
  // answered "Invalid model size '…', expected one of: tiny.en, tiny …".
  // Seven months without being noticed: until this engine, every service's
  // arguments were paths, ports or flags.
  const line = cmdLineFor('C:/py/python.exe', [
    'C:/x/ear_engine.py',
    '--model', EAR_DEFAULT_MODEL,
    '--device-name', 'CABLE-B Output',
  ]);
  assert.match(line, /--model kotoba-tech\/kotoba-whisper-v2\.0-faster/, 'a repo id is not a path');
  assert.ok(!line.includes('kotoba-tech\\'), 'a backslash here makes faster-whisper reject the model');
  // Paths must still be converted — cmd reads a leading `/` as a switch.
  assert.match(line, /C:\\x\\ear_engine\.py/, 'paths still become backslashed');
  assert.match(line, /"C:\\py\\python\.exe"/);
  assert.match(line, /"CABLE-B Output"/, 'an argument with a space is still quoted');
});

test('the bundled engine path points at a file that is really there', () => {
  const engine = bundledEarEngine();
  assert.ok(path.isAbsolute(engine), 'the row stores an absolute path');
  assert.ok(
    fs.existsSync(engine),
    `the one-click row would otherwise ship a path to nothing: ${engine}`,
  );
  assert.ok(isNativeEar(engine));
  assert.ok(!isNativeEar('C:/dev/recognize-main/recognize.exe'), 'recognize.exe is not this');
  assert.ok(isNativeEar('"C:/x/ear_engine.py"'), 'Explorer quotes a pasted path');
});

test('the native ear row offers a microphone picker', () => {
  // The gate was path-only, and knew recognize.exe. The native ear shipped on
  // 2026-12-20 taking `--device-name`, so its row fell through to the line
  // "no microphone settings here — the device comes from device_settings.json".
  // Every word of that is true of the voice changer and none of it of the ear,
  // which with no name given takes the system default. ふわふわ read it on
  // 2026-12-21 and concluded the feature was unfinished; the plumbing had been
  // there since the row existed (audioServices passes micName through
  // earMicArgs), with only the control missing.
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'AudioSessionModal.tsx'), 'utf8');
  const gate = src.match(/function takesMic[\s\S]*?\n}/);
  assert.ok(gate, 'takesMic is gone — this test is blind');
  assert.match(gate[0], /ear_engine\\?\.py/, 'the native ear must reach the picker');
  // The clause that outlives the list: anything taking a device name takes a
  // mic, whatever it is called.
  assert.match(gate[0], /--device-name/, 'a flag match covers engines nobody has written yet');
});
