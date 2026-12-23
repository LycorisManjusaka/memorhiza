import { NextResponse } from 'next/server';
import { hostKey } from '@/lib/audioServices';
import { validateServerConfig, type ExternalMcpServerConfig } from '@/lib/mcpExternal';
import {
  loadMcpServers, saveMcpServers, externalMcpStatus,
  ensureExternalMcpTools, closeAllExternalMcp, MCP_SERVERS_FILE,
} from '@/lib/mcpExternalClients';

/**
 * The external MCP servers panel.
 *
 * GET returns the configured rows AND what is open right now, in one answer:
 * the panel must never have to infer "running" from "configured". `probe`
 * actually opens them, which is the only way to learn a row's tool list — so it
 * is a separate action, not something a page load does.
 */
export async function GET() {
  const servers = await loadMcpServers();
  return NextResponse.json({
    host: hostKey(),
    servers,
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

    return NextResponse.json({ error: `unknown action ${action}` }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message || e) }, { status: 500 });
  }
}
