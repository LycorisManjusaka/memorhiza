import fs from 'fs';
import fsp from 'fs/promises';
import { NextResponse } from 'next/server';
import { deviceSettingsPath } from '@/lib/voicechangerPaths';
import { EAR_LANGUAGES, isNativeEar, nativeEarServiceDef, nextFreeStatusPort } from '@/lib/nativeEar';
import { loadUserSettings } from '@/lib/fsStorage';

/**
 * The language this install speaks, as a two-letter code the model knows.
 *
 * Falls back to 'ja' when the setting is absent or is a code the engine has no
 * entry for — autodetect would be the other option and is worse here, because
 * an ear that guesses is an ear whose mistakes look like bad recognition.
 */
async function installLanguage(): Promise<string> {
  try {
    const s: any = await loadUserSettings();
    const code = String(s?.language || '').trim().slice(0, 3).toLowerCase();
    return EAR_LANGUAGES.includes(code) ? code : 'ja';
  } catch {
    return 'ja';
  }
}
import {
  bundledEarEngine,
  listEarDevices,
  getServiceStatuses,
  loadServices,
  saveServices,
  startService,
  stopService,
  startSession,
  stopSession,
  hostKey,
  listMics,
  findRecognizerPath,
  looksLikeRecognizer,
  listMonitors,
  arrangeWindows,
  consoleTitleFor,
  loadMonitorIndex,
  saveMonitorIndex,
  listOutputDevices,
  setDefaultOutputDevice,
  loadOutputDeviceId,
  saveOutputDeviceId,
  getFeatureStatus,
  startFeature,
  stopFeature,
  saveFeature,
  probeService,
} from '@/lib/audioServices';
import { FEATURES, featureSpec, isLegacyRow, normalizeFeature } from '@/lib/audioFeatures';
import { startEnginesForIdentities } from '@/lib/ttsEngines';

// Control panel for the audio-session helper processes.
//
// GET  → this machine's service list with live running/stopped status.
// POST → { action: 'save' | 'start' | 'stop' | 'startAll' | 'stopAll', ... }
//
// Everything is scoped to the current hostname (see audioServices.ts), so the
// personal PC and the work PC keep separate setups inside one synced file.

export const runtime = 'nodejs';
// Starting a cold recognizer can take a while; don't let the platform cut it off.
export const maxDuration = 300;

export async function GET() {
  const [services, monitors, monitorIndex, outputDevices, outputDeviceId, feature] =
    await Promise.all([
      getServiceStatuses(),
      listMonitors(),
      loadMonitorIndex(),
      listOutputDevices(),
      loadOutputDeviceId(),
      getFeatureStatus(),
    ]);
  return NextResponse.json({
    host: hostKey(), services, monitors, monitorIndex, outputDevices, outputDeviceId,
    // The chosen feature, the processes it expands into right now, and whether
    // they are up. `catalog` is sent rather than hard-coded in the panel so a
    // feature cannot be offered by the UI that the server cannot start.
    feature: feature.feature, featureRows: feature.rows, featureRunning: feature.running,
    catalog: FEATURES,
    // The engine's own 100 codes, served for the same reason as `catalog`: a
    // language the UI offers that the model cannot be asked for falls back to
    // autodetect, which looks like a working ear transcribing the wrong tongue.
    languages: EAR_LANGUAGES,
    // ⚠ The install's OWN language, as the default for a feature nobody has
    // configured yet. ふわふわ, 2026-12-21: "言語が決まっていないなら、初期値と
    // して Memorhiza の言語を読めばいいの". Read from user_settings.json — the
    // one the BEINGS actually receive — and not from the browser's copy, which
    // is this screen's language and may legitimately differ.
    defaultLanguage: await installLanguage(),
    // Counted HERE, not in the panel. The panel is a client component and
    // audioFeatures.ts reaches `path` through nativeEar — the import that broke
    // the 3000 build on 2026-12-18. A second copy of the rule in the UI would
    // also be a rule that can drift from the one the delete actually uses.
    legacyCount: services.filter(isLegacyRow).length,
  });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const action = String(body?.action || '');

    if (action === 'mics') {
      // Enumerate microphones via the recognizer itself, so the list is exactly
      // what it will see at launch — indices included.
      //
      // The caller may pass a hint path, but the device list belongs to the
      // MACHINE, not to one service row: asking from the voice-changer row must
      // not fail just because that row points at a .py file. So fall back to
      // whichever configured service actually is a recognizer.
      const hint = String(body.path || '');
      let mics = looksLikeRecognizer(hint) ? await listMics(hint) : [];
      let usedPath = hint;
      if (!mics.length) {
        const found = await findRecognizerPath();
        if (found) {
          mics = await listMics(found);
          usedPath = found;
        }
      }
      // Second source for the same list: the native ear, which ships inside
      // this clone. Until 2026-12-20 there was only recognize.exe, so a machine
      // that had never built it was told "No recognizer found" — Memorhiza's own
      // missing dependency, phrased as a fact about the machine's hardware.
      let via: 'recognizer' | 'native-ear' | '' = mics.length ? 'recognizer' : '';
      if (!mics.length) {
        const engine = bundledEarEngine();
        const earMics = await listEarDevices(engine);
        if (earMics.length) {
          mics = earMics;
          usedPath = engine;
          via = 'native-ear';
        }
      }
      return NextResponse.json({
        mics,
        usedPath,
        via,
        ...(mics.length ? {} : {
          error: 'Could not read the microphone list from recognize.exe or from the bundled ear engine.',
        }),
      });
    }

    if (action === 'loopbacks') {
      // The OUTPUT endpoints the second ear can capture, plus every output
      // Memorhiza itself plays to — so the panel can say "that one carries your
      // own voice" instead of leaving the person to notice it afterwards.
      // See collidesWithOutput in lib/audioFeatures.ts for why this is checked
      // rather than merely documented.
      const engine = bundledEarEngine();
      const devices = await listEarDevices(engine, 30000, true);
      let outputs: string[] = [];
      try {
        const raw = await fsp.readFile(deviceSettingsPath(), 'utf-8');
        const d = JSON.parse(raw);
        outputs = [d?.voice_speaker_keyword, d?.notification_speaker_keyword]
          .map((s: any) => String(s || '').trim())
          .filter(Boolean);
      } catch {
        // No settings file yet is not an error: a fresh install has no voice
        // changer configured, and an empty list means "nothing known to
        // collide with", which is the truth here.
      }
      return NextResponse.json({ devices, outputs });
    }

    if (action === 'setOutputDevice') {
      // Persist the choice; only apply it immediately when explicitly asked, so
      // merely picking from the dropdown doesn't reroute your sound mid-call.
      await saveOutputDeviceId(String(body.deviceId || ''));
      if (body.applyNow && body.deviceId) {
        const r = await setDefaultOutputDevice(String(body.deviceId));
        return NextResponse.json({
          ok: r.ok,
          results: [{ id: '_output', label: 'Default output device', ok: r.ok, message: r.ok ? 'switched' : (r.error || 'failed') }],
        });
      }
      return NextResponse.json({ ok: true });
    }

    if (action === 'arrange') {
      // Stack the console windows of services that are actually up. Only
      // running ones are included, so the layout doesn't leave gaps for
      // services that failed or aren't enabled.
      const monitorIndex = typeof body.monitorIndex === 'number'
        ? body.monitorIndex
        : await loadMonitorIndex();
      await saveMonitorIndex(monitorIndex);

      const statuses = await getServiceStatuses();
      const titles = statuses
        .filter(s => s.running && s.showConsole !== false)
        .map(s => consoleTitleFor(s));
      const results = await arrangeWindows(monitorIndex, titles);
      return NextResponse.json({
        ok: results.every(r => r.ok),
        results: results.map(r => ({
          id: r.title, label: r.title.replace(/^Nexus \S+ - ?/, '') || r.title,
          ok: r.ok, message: r.ok ? 'positioned' : 'window not found',
        })),
        services: statuses,
      });
    }

    if (action === 'save') {
      await saveServices(body.services || []);
      return NextResponse.json({ ok: true, services: await getServiceStatuses() });
    }

    if (action === 'addEar') {
      // One click instead of a path. The engine is inside the repository, so
      // where it lives is a fact about this clone — ふわふわ, 2026-12-19:
      // "パスなんてユーザーがインストールする必要ないじゃないですか？"
      //
      // Appends rather than replaces, and refuses when a row for this engine is
      // already there: this writes into a file that holds somebody's working
      // setup, and the panel's own Save sends the whole list back.
      const engine = bundledEarEngine();
      if (!fs.existsSync(engine)) {
        return NextResponse.json({ error: `the bundled ear engine is missing: ${engine}` }, { status: 500 });
      }
      const current = await loadServices();
      if (current.some(s => isNativeEar(s.path))) {
        return NextResponse.json({ ok: true, already: true, services: await getServiceStatuses() });
      }
      const language = String(body.language || 'ja');
      const def = nativeEarServiceDef(engine, {
        language,
        // Each ear needs its own status port, or the second one's probe answers
        // for the first. Step past every port already spoken for in this list.
        statusPort: nextFreeStatusPort(current),
        ...(body.model ? { model: String(body.model) } : {}),
      });
      await saveServices([...current, def]);
      return NextResponse.json({ ok: true, added: def.id, services: await getServiceStatuses() });
    }

    if (action === 'clearLegacy') {
      // Remove the rows the feature layer now composes, keeping everything a
      // person registered by hand (the work PC's teams_bridge.py). Stops them
      // first: deleting a row leaves its process running with nothing left in
      // the panel that can stop it.
      const current = await loadServices();
      const legacy = current.filter(isLegacyRow);
      const results = [];
      for (const d of legacy.slice().reverse()) {
        const { running } = await probeService(d);
        if (running) results.push(await stopService(d));
      }
      await saveServices(current.filter(s => !isLegacyRow(s)));
      results.push({
        id: '_legacy', label: 'Old rows', ok: true,
        message: `removed ${legacy.length}`,
      });
      const left = await getServiceStatuses();
      return NextResponse.json({
        ok: true, results, services: left,
        legacyCount: left.filter(isLegacyRow).length,
      });
    }

    if (action === 'setFeature') {
      // Save the choice without starting anything. Picking a language from a
      // dropdown must not launch a model load.
      await saveFeature(body.feature ? normalizeFeature(body.feature, await installLanguage()) : null);
      const st = await getFeatureStatus();
      return NextResponse.json({ ok: true, feature: st.feature, featureRows: st.rows, featureRunning: st.running });
    }

    if (action === 'startFeature' || action === 'stopFeature') {
      let results;
      if (action === 'stopFeature') {
        results = await stopFeature();
      } else {
        const cfg = normalizeFeature(body.feature, await installLanguage());
        if (!cfg) return NextResponse.json({ error: 'no feature given' }, { status: 400 });
        // Engines FIRST, and only for a feature that reads out — the voice
        // changer expects its engine to already be listening, and startEngine
        // returns before the model is loaded. Not mirrored on stop: an engine
        // may be serving another being, or a TTS call outside this session.
        const engineRows = featureSpec(cfg.kind)?.usesVoice ? await startEnginesForIdentities() : [];
        results = [...engineRows, ...(await startFeature(cfg))];
      }
      const st = await getFeatureStatus();
      return NextResponse.json({
        ok: results.every(r => r.ok), results,
        feature: st.feature, featureRows: st.rows, featureRunning: st.running,
      });
    }

    if (action === 'startAll' || action === 'stopAll') {
      // Engines FIRST, and only on start: voice_changer.py expects its engine to
      // already be listening, and startEngine() returns immediately rather than
      // blocking on the model load, so this costs the session nothing but gives
      // the engines a head start on the helpers.
      //
      // Deliberately NOT mirrored on stopAll: an engine may be serving another
      // being, or a TTS call outside the session entirely. Stopping one stays an
      // explicit, per-engine action in Preferences.
      const engineRows = action === 'startAll' ? await startEnginesForIdentities() : [];
      const results = [...engineRows, ...(action === 'startAll' ? await startSession() : await stopSession())];
      return NextResponse.json({ ok: results.every(r => r.ok), results, services: await getServiceStatuses() });
    }

    if (action === 'start' || action === 'stop') {
      const def = (await loadServices()).find(s => s.id === body.id);
      if (!def) return NextResponse.json({ error: `No service "${body.id}"` }, { status: 404 });
      const result = action === 'start' ? await startService(def) : await stopService(def);
      return NextResponse.json({ ok: result.ok, results: [result], services: await getServiceStatuses() });
    }

    return NextResponse.json({ error: `Unknown action "${action}"` }, { status: 400 });
  } catch (e: any) {
    console.error('[audio-session] request failed:', e);
    return NextResponse.json({ error: e?.message || 'Request failed' }, { status: 500 });
  }
}
