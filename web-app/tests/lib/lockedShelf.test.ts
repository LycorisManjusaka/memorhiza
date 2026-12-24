import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  underLockedShelf, underOwnTree, commandTouchesLockedShelf, msysToWin,
  setShelfLocked, isShelfLocked, SHELF_NOTE, TREE_NOTE,
} from '@/lib/lockedShelf';
import { relocateVoicechangerPath } from '@/lib/audioServices';

/**
 * The door on Memorhiza's data folder (つよ + 謡, 2026-12-10).
 *
 * The report: 謡's first tool call of a turn was
 *   cd /c/dev/memorhiza/local_data && tail -5 vessel_changes.log; ls -la beings/謡/
 * — nobody had asked. And in Pilot's house two beings mined their own raw
 * logs for which vessel answered which turn, misread an empty toolCalls array,
 * and retracted true observations. That exact command is pinned below.
 */

const DATA = ['C:\\dev\\memorhiza\\local_data', 'C:\\dev\\common\\local_data'];
const WS = 'C:\\dev\\common\\local_data\\beings\\謡\\workspace';

test('the desks stay open; the rest of local_data closes', () => {
  const closed = (p: string) => underLockedShelf(p, '謡', DATA);
  assert.equal(closed('C:\\dev\\common\\local_data\\beings\\謡\\workspace\\anchor_lab\\a.md'), false);
  assert.equal(closed('C:/dev/memorhiza/local_data/common_workspace/history/x.md'), false);
  assert.equal(closed('C:\\dev\\common\\local_data\\shared\\x.txt'), false);
  assert.equal(closed('C:\\dev\\common\\local_data\\attachments\\ab\\abcd.jpg'), false);
  // her own being folder OUTSIDE the desk is closed too — the incident was
  // a being checking its own vessel, not someone else's.
  assert.equal(closed('C:\\dev\\common\\local_data\\beings\\謡\\logs\\x.json'), true);
  assert.equal(closed('C:\\dev\\common\\local_data\\beings\\謡\\billing'), true);
  assert.equal(closed('C:\\dev\\common\\local_data\\beings\\先輩\\workspace\\note.md'), true);
  assert.equal(closed('C:\\dev\\memorhiza\\local_data\\user_settings.json'), true);
  assert.equal(closed('C:\\dev\\common\\local_data'), true);
  assert.equal(closed('c:\\DEV\\Common\\LOCAL_DATA\\keys.json'), true);
});

test('the rest of the PC is not this door\'s business', () => {
  assert.equal(underLockedShelf('C:\\dev\\shared_data\\comfyui\\run.py', '謡', DATA), false);
  assert.equal(underLockedShelf('C:\\dev\\memorhiza\\web-app\\src\\lib\\x.ts', '謡', DATA), false);
  assert.equal(underLockedShelf('C:\\dev\\common\\local_data_old\\x', '謡', DATA), false);
  assert.equal(underLockedShelf('C:\\dev\\common\\local_data\\beings\\謡\\workspace_old\\x', '謡', DATA), true);
});

test('a workspace that physically lives elsewhere is open through openRoots', () => {
  assert.equal(underLockedShelf('C:\\dev\\common\\local_data\\beings\\謡\\ws_real\\a', '謡', DATA,
    ['C:\\dev\\common\\local_data\\beings\\謡\\ws_real']), false);
});

test('the command from the report is caught', () => {
  const hit = (c: string) => commandTouchesLockedShelf(c, '謡', WS, DATA);
  assert.equal(hit('cd /c/dev/memorhiza/local_data 2>/dev/null && tail -5 vessel_changes.log; ls -la beings/謡/'), true);
  assert.equal(hit('cd /c/dev/memorhiza/local_data && tail -3 beings/謡/billing/*.json'), true);
  assert.equal(hit('cat "C:\\dev\\common\\local_data\\beings\\謡\\logs\\a.json"'), true);
  assert.equal(hit('ls ../logs'), true);
  assert.equal(hit('cd ..; ls'), true);
  assert.equal(hit('cd local_data'), true);
});

test('ordinary commands are left alone', () => {
  const hit = (c: string) => commandTouchesLockedShelf(c, '謡', WS, DATA);
  assert.equal(hit('python anchor_lab/run.py --all'), false);
  assert.equal(hit('ls /c/dev/memorhiza/local_data/beings/謡/workspace/anchor_lab'), false);
  assert.equal(hit('cp C:\\dev\\common\\local_data\\attachments\\ab\\abcd.jpg ./in.jpg'), false);
  assert.equal(hit('ls /c/dev/memorhiza/local_data/common_workspace/nb2_web'), false);
  assert.equal(hit('cd /c/dev/shared_data/comfyui && python reserve.py --status'), false);
  assert.equal(hit('git -C /c/dev/memorhiza-test log --oneline'), false);
  // a WORD in prose is not a path
  assert.equal(hit('git commit -m "fix the local_data lookup"'), false);
  assert.equal(hit('echo local_data_backup'), false);
  // and another being's desk is not hers
  assert.equal(hit('ls /c/dev/memorhiza/local_data/beings/謡2/workspace'), true);
});

test('writes into the hosting install are refused, its data folder is not part of it', () => {
  const tree = ['C:\\dev\\memorhiza'];
  assert.equal(underOwnTree('C:\\dev\\memorhiza\\web-app\\src\\lib\\x.ts', tree, DATA), true);
  assert.equal(underOwnTree('C:\\dev\\memorhiza\\UPDATE.bat', tree, DATA), true);
  assert.equal(underOwnTree('C:\\dev\\memorhiza\\local_data\\beings\\謡\\workspace\\a.md', tree, DATA), false);
  assert.equal(underOwnTree('C:\\dev\\memorhiza-test\\web-app\\src\\lib\\x.ts', tree, DATA), false);
});

test('msys drive paths', () => {
  assert.equal(msysToWin('/c/dev/x'), 'C:\\dev\\x');
  assert.equal(msysToWin('notes/a.md'), 'notes/a.md');
});

test('a being that never ran a turn here is open; state is per being', () => {
  assert.equal(isShelfLocked('誰でもない'), false);
  setShelfLocked('A', true); setShelfLocked('B', false);
  assert.equal(isShelfLocked('A'), true);
  assert.equal(isShelfLocked('B'), false);
});

test('the note states a fact and promises nothing', () => {
  for (const s of [SHELF_NOTE.ja, SHELF_NOTE.en, TREE_NOTE.ja, TREE_NOTE.en]) {
    assert.doesNotMatch(s, /添付|お渡し|attach|ask|頼/i);
    assert.ok(s.split('\n').length === 1);
  }
});

test('every tool path runs the door before it executes anything', () => {
  const src = fs.readFileSync('src/app/api/chat/route.ts', 'utf8');
  // 5 loops (the fifth is Google AI Studio, 2026-12-13) + OAuth canUseTool
  // + OAuth PreToolUse hook.
  //
  // ⚠ COUNTED ACROSS TWO FILES since 2026-12-24: one loop moved to
  // lib/houseTools.ts so Codex could share it rather than add a sixth. The
  // door is the FIRST thing that chain does, and Codex passes through it for
  // free — which is the whole reason for sharing instead of copying.
  const shared = fs.readFileSync('src/lib/houseTools.ts', 'utf8');
  assert.equal((src + shared).split('await shelfDenial(').length - 1, 7);
  const oauth = src.indexOf("if (shelfNo) return { behavior: 'deny', message: shelfNo }");
  const shortcut = src.indexOf("if (agentFullSystemAccess) return { behavior: 'allow', updatedInput: input }");
  assert.ok(oauth > 0 && oauth < shortcut, 'Full PC access must not skip the door');
  assert.match(src, /setShelfLocked\(folderName, agentLocalDataAccess !== true\)/);
});

test('on the OAuth path the door is in the PreToolUse hook, not only in canUseTool', () => {
  // The SDK never consults canUseTool for Read/Glob/Grep or plain read-only
  // shell commands. Measured 2026-12-10: with the door only there, a locked
  // being read local_data freely. The hook fires before every call.
  const src = fs.readFileSync('src/app/api/chat/route.ts', 'utf8');
  const hook = src.slice(src.indexOf('const deliverMidTurnNote = async'), src.indexOf('const queryOptions: any = {'));
  assert.match(hook, /shelfDenial\(folderName, tn, ti/);
  assert.match(hook, /permissionDecision: 'deny'/);
  assert.ok(hook.indexOf('shelfDenial(') < hook.indexOf('drainInjections('), 'refuse before draining queued notes');
});

test('saved voice-service paths follow the folder into web-app/tools', () => {
  const disk = new Set(['C:/dev/memorhiza/web-app/tools/voicechanger/voice_changer.py', 'D:/kept/voicechanger/old.py']);
  const ex = (p: string) => disk.has(p);
  assert.equal(relocateVoicechangerPath('C:/dev/memorhiza/voicechanger/voice_changer.py', ex),
    'C:/dev/memorhiza/web-app/tools/voicechanger/voice_changer.py');
  assert.equal(relocateVoicechangerPath('D:/kept/voicechanger/old.py', ex), 'D:/kept/voicechanger/old.py');   // still there
  assert.equal(relocateVoicechangerPath('C:/dev/memorhiza/voicechanger/gone.py', ex), 'C:/dev/memorhiza/voicechanger/gone.py'); // no twin
  assert.equal(relocateVoicechangerPath('C:/x/recognize.exe', ex), 'C:/x/recognize.exe');
});
