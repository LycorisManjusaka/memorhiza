import { loadMcpServers, closeExternalMcpServer } from '@/lib/mcpExternalClients';
import {
  findServerIdByState,
  makeOAuthProvider,
  loadOAuthRecord,
} from '@/lib/mcpOAuth';

/**
 * Where the authorization server sends the browser back to.
 *
 * This is the only route in the house whose caller is a REDIRECT rather than
 * our own page, which decides three things about it:
 *
 *  - It answers HTML, not JSON. A person is looking at this tab.
 *  - It must not require anything in the URL except what the spec puts there.
 *    The row is found by `state`, which is also the CSRF check: a callback
 *    carrying a state nobody is waiting for is refused rather than guessed at.
 *  - The exchange has to repeat the SAME `redirect_uri` (RFC 6749 §4.1.3), so
 *    it is read back from where the flow stored it instead of being rebuilt
 *    from this request — this install is reached both as `localhost` and as
 *    `192.168.10.2`, and rebuilding would quietly produce the other one.
 *
 * ⚠ Untested against a real authorization server, and one thing in particular:
 * if the admin login is on, this route is behind it. The redirect arrives in
 * the person's own browser and should carry their cookie, but that has not been
 * measured.
 */
export const dynamic = 'force-dynamic';

function page(title: string, body: string, detail?: string): Response {
  const esc = (s: string) => String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return new Response(
    `<!doctype html><html lang="ja"><meta charset="utf-8">
<title>${esc(title)}</title>
<body style="font:15px/1.7 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem">
<h1 style="font-size:1.2rem">${esc(title)}</h1>
<p>${esc(body)}</p>
${detail ? `<pre style="white-space:pre-wrap;background:#f4f4f5;padding:.75rem;border-radius:.4rem;font-size:13px">${esc(detail)}</pre>` : ''}
</body></html>`,
    { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
  );
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code') || '';
  const state = url.searchParams.get('state') || '';
  const err = url.searchParams.get('error') || '';
  // The provider's own words, kept. `error_description` is where a real reason
  // lives (`redirect_uri` mismatch, scope refused); `error` alone is a code.
  const errDesc = url.searchParams.get('error_description') || '';

  if (err) {
    return page(
      '認証されませんでした',
      '認可サーバーが拒否しました。下はサーバー自身の文です。',
      [err, errDesc].filter(Boolean).join(' — '),
    );
  }
  if (!code || !state) {
    return page('この画面は直接開くものではありません', 'code と state のどちらかがありません。基本設定 → その他 の「認証する」から始めてください。');
  }

  const id = await findServerIdByState(state);
  if (!id) {
    return page(
      '受け取れませんでした',
      'この state を待っている行がありません。認証をやり直すと、古いリンクはこうなります。',
      `state=${state}`,
    );
  }

  const row = (await loadMcpServers()).find((s) => s.id === id);
  if (!row || !String(row.url || '').trim()) {
    return page('受け取れませんでした', `行 "${id}" に URL がありません。`);
  }

  const rec = await loadOAuthRecord(id);
  try {
    const authMod: any = await import('@modelcontextprotocol/sdk/client/auth.js');
    const provider = makeOAuthProvider(id, {
      redirectUri: String(rec.redirectUri || ''),
      clientId: row.oauthClientId,
    });
    const result = await authMod.auth(provider, {
      serverUrl: String(row.url),
      authorizationCode: code,
    });
    if (result !== 'AUTHORIZED') {
      return page('終わりませんでした', `認可の結果が "${result}" でした。`, '');
    }
    // The held client — if one was opened before consent — still carries the
    // old refusal, and the config did not change, so the fingerprint cannot
    // tell. Drop it here so the next turn opens a fresh one.
    await closeExternalMcpServer(id);
    return page('認証しました', `行 "${id}" の認証が済みました。このタブは閉じてかまいません。`);
  } catch (e: any) {
    // Verbatim, including the cause — the sentence that says what actually
    // happened at a token endpoint is usually one level down.
    const parts = [String(e?.message || e)];
    let cause: any = e?.cause;
    for (let d = 0; cause && d < 3; d++) {
      const m = String(cause?.message || '').trim();
      if (m && !parts.some((p) => p.includes(m))) parts.push(m);
      cause = cause?.cause;
    }
    return page('交換に失敗しました', '認可コードをトークンに交換するところで止まりました。', parts.join(' — '));
  }
}
