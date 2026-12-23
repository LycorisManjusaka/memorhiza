import { NextResponse } from 'next/server';
import { hostKey } from '@/lib/audioServices';
import {
  validateServerConfig, serverUsesOAuth, mcpOAuthRedirectUri,
  type ExternalMcpServerConfig,
} from '@/lib/mcpExternal';
import {
  loadMcpServers, saveMcpServers, externalMcpStatus,
  ensureExternalMcpTools, closeAllExternalMcp, closeExternalMcpServer, MCP_SERVERS_FILE,
} from '@/lib/mcpExternalClients';
import {
  loadOAuthRecord, describeOAuthRecord, makeOAuthProvider, clearOAuthRecord, MCP_OAUTH_FILE,
} from '@/lib/mcpOAuth';

/**
 * The external MCP servers panel.
 *
 * GET returns the configured rows AND what is open right now, in one answer:
 * the panel must never have to infer "running" from "configured". `probe`
 * actually opens them, which is the only way to learn a row's tool list — so it
 * is a separate action, not something a page load does.
 */
export async function GET(req: Request) {
  const servers = await loadMcpServers();
  // The origin the BROWSER used, not a configured one: this install answers on
  // four ports and is reached both as `localhost` and as `192.168.10.2`, and the
  // redirect URI has to match the one the authorization server will send that
  // same browser back to. A guessed origin works on one of those and fails on
  // the rest, after consent.
  const origin = new URL(req.url).origin;
  const oauth: Record<string, unknown> = {};
  for (const s of servers) {
    if (serverUsesOAuth(s)) oauth[s.id] = describeOAuthRecord(await loadOAuthRecord(s.id));
  }
  return NextResponse.json({
    host: hostKey(),
    servers,
    oauth,
    redirectUri: mcpOAuthRedirectUri(origin),
    // Named for the same reason as `file` below: this is where refresh tokens
    // and any issued client secret land, and it is a DIFFERENT file, so the
    // person protecting one is not accidentally protecting neither.
    oauthFile: MCP_OAUTH_FILE,
    // Named so the panel can tell a person which file holds their token. The
    // path is known in here and was nowhere on screen — the house's own "the
    // answer exists and is delivered to the wrong reader".
    file: MCP_SERVERS_FILE,
    status: externalMcpStatus(servers),
  });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const action = String(body?.action || '');

    if (action === 'save') {
      const rows: ExternalMcpServerConfig[] = Array.isArray(body?.servers) ? body.servers : [];
      const res = await saveMcpServers(rows);
      if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
      // The held children are reconciled against the new config on the next
      // turn (ensureExternalMcpTools closes anything whose launch changed), so
      // saving does not have to kill anything here. Reported so the panel can
      // say what will happen rather than implying it already did.
      return NextResponse.json({ ok: true, servers: await loadMcpServers() });
    }

    if (action === 'probe') {
      // Open every enabled row and ask it for its tools. This is the ONLY way
      // to find out whether a command line works: a path that exists is not a
      // server that speaks MCP, and the difference only shows on connect.
      const servers = await loadMcpServers();
      const { errors } = await ensureExternalMcpTools(servers);
      return NextResponse.json({ ok: true, status: externalMcpStatus(servers), errors });
    }

    if (action === 'close') {
      await closeAllExternalMcp();
      return NextResponse.json({ ok: true, status: externalMcpStatus(await loadMcpServers()) });
    }

    if (action === 'validate') {
      return NextResponse.json({ error: validateServerConfig(body?.server || {}) });
    }

    if (action === 'oauth-start') {
      const id = String(body?.id || '');
      const row = (await loadMcpServers()).find((s) => s.id === id);
      if (!row) return NextResponse.json({ error: `no row "${id}"` }, { status: 400 });
      if (!String(row.url || '').trim()) return NextResponse.json({ error: `row "${id}" has no URL` }, { status: 400 });

      const redirectUri = mcpOAuthRedirectUri(new URL(req.url).origin);
      // The flow is started here and FINISHED in the browser. `auth()` wants to
      // send a user agent to the consent page; a route handler has none, so the
      // URL is captured and handed back for the panel to open. This is also why
      // authorizing is not something a turn can do — and therefore why it gives
      // no route an advantage over another.
      let authorizationUrl = '';
      const authMod: any = await import('@modelcontextprotocol/sdk/client/auth.js');
      const provider = makeOAuthProvider(id, {
        redirectUri,
        clientId: row.oauthClientId,
        onAuthorizationUrl: (u: URL) => { authorizationUrl = u.toString(); },
      });
      try {
        const result = await authMod.auth(provider, { serverUrl: String(row.url) });
        if (result === 'AUTHORIZED') {
          // Already had a usable (or refreshable) token. Drop the held client so
          // the next turn reconnects with it.
          await closeExternalMcpServer(id);
          return NextResponse.json({ ok: true, authorized: true, redirectUri });
        }
        if (!authorizationUrl) {
          return NextResponse.json({ error: 'the SDK asked for a redirect but produced no URL' }, { status: 500 });
        }
        return NextResponse.json({ ok: true, authorizationUrl, redirectUri });
      } catch (e: any) {
        // Verbatim with its cause: at this step the real sentence is usually a
        // level down (no registration_endpoint, DCR refused, host unreachable).
        const parts = [String(e?.message || e)];
        let cause: any = e?.cause;
        for (let d = 0; cause && d < 3; d++) {
          const m = String(cause?.message || '').trim();
          if (m && !parts.some((p) => p.includes(m))) parts.push(m);
          cause = cause?.cause;
        }
        return NextResponse.json({ error: parts.join(' — ') }, { status: 400 });
      }
    }

    if (action === 'oauth-forget') {
      const id = String(body?.id || '');
      await clearOAuthRecord(id);
      // Without this the next turn would reuse a client held from BEFORE the
      // tokens were dropped, and the panel would say "not authorized" while the
      // being kept working — two instruments disagreeing about one row.
      await closeExternalMcpServer(id);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: `unknown action ${action}` }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message || e) }, { status: 500 });
  }
}
