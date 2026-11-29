import { NextResponse } from 'next/server';
import { spawn } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import {
  listAllLetters,
  resolveAnyLetter,
  readLetterBody,
  setLetterFlags,
  updateLetter,
  deleteLetter,
  writeLetterToMany,
  splitRecipientNames,
  MAX_RECIPIENTS,
  correspondentNames,
  knownIdentities,
  regenerateStatus,
  letterAttachmentPath,
  prepareUploadedFiles,
} from '@/lib/letters';
import { mimeForRef } from '@/lib/attachmentStore';

// Human-facing Mail Manager API. Entities never touch this route — they reach
// letters only through their four tools, which are scoped to their own two
// directions. This route is deliberately unscoped: it exists so the whole store
// can be inspected and repaired from one window, including mail addressed to a
// name that has no folder and therefore nobody to read it.
//
// Everything here mirrors what you could do by hand in Explorer (create a
// sidecar, delete one, edit a .md). The sidecars remain the single source of
// truth; this is a convenience over them, never a second authority.

export const dynamic = 'force-dynamic';

/** GET → the whole store. `?id=` adds that one letter's body. */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const id = url.searchParams.get('id');

    if (id) {
      const meta = await resolveAnyLetter(id);
      if (!meta) return NextResponse.json({ error: 'No letter with that id.' }, { status: 404 });
      // `?id=&file=<name>` → that attachment's bytes. The name must be one the
      // letter actually carries (letterAttachmentPath checks), so this cannot
      // be steered at any other file.
      const fileName = url.searchParams.get('file');
      if (fileName) {
        const abs = await letterAttachmentPath(meta, fileName);
        if (!abs) return NextResponse.json({ error: 'No such attachment.' }, { status: 404 });
        const data = await fs.readFile(abs);
        const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
        const disp = url.searchParams.get('download') ? 'attachment' : 'inline';
        return new Response(new Uint8Array(data), {
          headers: {
            'Content-Type': mimeForRef(fileName),
            'Content-Length': String(data.length),
            'Content-Disposition': `${disp}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
          },
        });
      }
      const { file, ...safe } = meta; // absolute paths stay server-side
      return NextResponse.json({ letter: { ...safe, body: await readLetterBody(meta) } });
    }

    // One walk of the store per request. correspondentNames() used to make a
    // second, identical walk of its own (2026-11-29: half of the wait).
    const letters = await listAllLetters();
    const [names, identities] = await Promise.all([
      correspondentNames(letters),
      knownIdentities(),
    ]);
    return NextResponse.json({
      letters: letters.map(({ file, ...safe }) => safe),
      names,
      identities,
      unread: letters.filter((l) => !l.read && !l.archived).length,
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'could not read the letters' }, { status: 500 });
  }
}

// Several recipients from the Mail Manager (2026-11-20, トカゲくん). `to` may be
// one string holding "A, B" or a list; each name gets its own copy that names
// the others, through the same loop the beings' write_letter uses. Unlike the
// being's tool, the sender is NOT dropped from the list: the admin writes as
// anyone, and writing to oneself is their call.
type ComposeResult =
  | { ok: true; id: string; delivered: string[]; failed: string[] }
  | { ok: false; error: string };

async function composeToMany(
  from: string, to: unknown, title: string, text: string,
  files: Parameters<typeof writeLetterToMany>[4] = [],
): Promise<ComposeResult> {
  const targets = splitRecipientNames(to);
  if (targets.length === 0) return { ok: false, error: 'A recipient is required.' };
  if (targets.length > MAX_RECIPIENTS) {
    return { ok: false, error: `Too many recipients (${targets.length}). One letter may go to at most ${MAX_RECIPIENTS}.` };
  }
  const r = await writeLetterToMany(from, targets, title, text, files);
  if (r.delivered.length === 0) return { ok: false, error: r.failed.join('; ') || 'delivery failed' };
  return { ok: true, id: r.firstId, delivered: r.delivered, failed: r.failed };
}

function composeAnswer(r: ComposeResult) {
  return r.ok
    ? NextResponse.json({ ok: true, id: r.id, delivered: r.delivered, failed: r.failed })
    : NextResponse.json({ error: r.error }, { status: 400 });
}

/** POST → one action. */
export async function POST(req: Request) {
  try {
    // Compose with files arrives as multipart (the only way a browser can send
    // picked files); every other action stays JSON.
    if ((req.headers.get('content-type') || '').startsWith('multipart/form-data')) {
      const form = await req.formData();
      if (String(form.get('action') || '') !== 'create') {
        return NextResponse.json({ error: 'Only "create" accepts files.' }, { status: 400 });
      }
      const picked = form.getAll('files').filter((v): v is File => typeof v !== 'string');
      const raw = await Promise.all(picked.map(async (f) => ({
        name: f.name, size: f.size, data: Buffer.from(await f.arrayBuffer()),
      })));
      const prep = prepareUploadedFiles(raw);
      if ('error' in prep) return NextResponse.json({ error: prep.error }, { status: 400 });
      return composeAnswer(await composeToMany(
        String(form.get('from') || '').trim(),
        form.getAll('to'),
        String(form.get('title') || '').trim(),
        String(form.get('text') || ''),
        prep.files,
      ));
    }

    const body = await req.json();
    const action = String(body?.action || '');

    if (action === 'create') {
      // Composing as any sender, to any recipient — including names that exist
      // nowhere yet. Same delivery path the entities use, so a hand-written
      // letter is indistinguishable from one an entity wrote.
      return composeAnswer(await composeToMany(
        String(body.from || '').trim(),
        body.to,
        String(body.title || '').trim(),
        String(body.text || ''),
      ));
    }

    // Regenerating the overview is about the WHOLE store, so it must be handled
    // before the per-letter id guard below. It used to sit after it (further
    // down, next to 'reveal'), which made the branch unreachable: the Mail
    // Manager's own button — MailModal.tsx, "regenerate" — has been answering
    // 400 "A letter id is required." for every press, and the error named a
    // field the caller was right not to send. Found 2026-10-26 while measuring
    // something else. letters.ts says it best, a few hundred lines away:
    // unreachable code that describes a behaviour is worse than no code,
    // because the next reader believes it.
    if (action === 'regenerate') {
      await regenerateStatus();
      return NextResponse.json({ ok: true });
    }

    const id = String(body?.id || '').trim();
    if (!id) return NextResponse.json({ error: 'A letter id is required.' }, { status: 400 });
    const meta = await resolveAnyLetter(id);
    if (!meta) return NextResponse.json({ error: 'No letter with that id.' }, { status: 404 });

    if (action === 'flags') {
      await setLetterFlags(meta, {
        read: typeof body.read === 'boolean' ? body.read : undefined,
        archived: typeof body.archived === 'boolean' ? body.archived : undefined,
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'update') {
      const r = await updateLetter(meta, {
        title: typeof body.title === 'string' ? body.title : undefined,
        text: typeof body.text === 'string' ? body.text : undefined,
      });
      return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 400 });
    }

    if (action === 'delete') {
      const r = await deleteLetter(meta);
      return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 500 });
    }

    if (action === 'reveal') {
      // Open the OS file manager with this letter's .md selected. The point is
      // the neighbours: the .read / .archived sidecars sit right beside it, and
      // they are the truth this window is only a convenience over. Sometimes
      // you want to look at — or fix — them directly.
      //
      // The path is resolved server-side from the id and never crosses the
      // wire, which keeps this route's rule that absolute paths stay here. It
      // is always inside local_data/letters/, so there is nothing to inject.
      try {
        await fs.access(meta.file);
      } catch {
        return NextResponse.json(
          { error: 'That letter is no longer on disk. Refresh the list.' },
          { status: 404 },
        );
      }

      try {
        if (process.platform === 'win32') {
          // explorer.exe parses its own command line and wants exactly
          // /select,"<path>" with no space after the comma. Without
          // windowsVerbatimArguments, Node re-quotes the whole token into a
          // form explorer misreads once the path contains a space (entity
          // names may). Its exit code is deliberately not checked: explorer
          // returns 1 even when it succeeds.
          spawn('explorer.exe', [`/select,"${meta.file}"`], {
            windowsVerbatimArguments: true, detached: true, stdio: 'ignore',
          }).unref();
        } else if (process.platform === 'darwin') {
          spawn('open', ['-R', meta.file], { detached: true, stdio: 'ignore' }).unref();
        } else {
          // Linux has no portable "select this file", so the containing folder
          // is the honest best — the sidecars are still visible next to it.
          spawn('xdg-open', [path.dirname(meta.file)], { detached: true, stdio: 'ignore' }).unref();
        }
      } catch (e: any) {
        return NextResponse.json(
          { error: `Could not open the file manager: ${e?.message || e}` },
          { status: 500 },
        );
      }
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: `Unknown action "${action}".` }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'the operation failed' }, { status: 500 });
  }
}
