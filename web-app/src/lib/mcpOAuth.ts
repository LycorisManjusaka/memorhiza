/**
 * OAuth for external MCP servers over HTTP.
 *
 * WHY THIS EXISTS AT ALL — a static `Authorization` header is not a smaller
 * version of this. Doc measured a real GitLab (19.1.1) on 2026-12-23: a valid
 * personal access token answered 200 at `GET /api/v4/user` and **403** at
 * `POST /api/v4/mcp`. The token was fine; the endpoint refuses that KIND of
 * credential. GitLab's own docs say legacy PATs, project tokens and group
 * tokens are all rejected regardless of scope, and that OAuth is the only
 * accepted route. So for that server the header path is not weak, it is closed.
 *
 * WHAT IS MINE AND WHAT IS THE SDK'S. Almost none of the protocol is here. The
 * SDK owns discovery, dynamic client registration, PKCE, the authorization
 * request, the token exchange and refresh. What this file owns is the four
 * things the SDK delegates: where secrets are kept, what the client calls
 * itself, how the browser is sent to the authorization page from a process that
 * has no browser, and how a callback finds its way back to the right row.
 *
 * ⚠ NEVER MEASURED AGAINST A REAL AUTHORIZATION SERVER. Everything below was
 * checked against the SDK's own expectations and a stub, on a machine that
 * cannot reach the company GitLab. Two questions can only be answered from
 * Doc's side, and both change what happens:
 *   1. Does `POST /api/v4/mcp` with NO Authorization header return **401**?
 *      The transport starts the flow on 401 only. A 403 there means the flow
 *      never begins and the person sees a bare refusal.
 *   2. Does the authorization server advertise a `registration_endpoint`?
 *      Without one, dynamic registration fails and a client has to be made by
 *      hand in GitLab's UI — which is why `oauthClientId` exists.
 */
import fsp from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { hostKey } from './audioServices';
import { type ExternalMcpServerConfig, serverUsesOAuth } from './mcpExternal';

const DATA_DIR = path.resolve(process.cwd(), '..', 'local_data');

/**
 * Where the OAuth secrets live — SEPARATE from `mcp_servers.json`, on purpose.
 *
 * Doc's second finding was that a full-permission (`api` scope) GitLab token,
 * typed into the panel's header field, landed in plaintext inside a directory
 * his machine pushes to the company GitLab. The fix he asked for is a decision
 * about git, which is his machine's and not mine. What IS mine is this: do not
 * mix a credential into the file that holds shapes, paths and ids. One file
 * whose whole job is secrets can be ignored, moved or encrypted as a unit, and
 * the panel can name it in one sentence instead of saying "part of that file".
 *
 * What ends up in here: refresh tokens (long-lived), access tokens, a PKCE
 * verifier while a flow is in the air, and — if the authorization server issues
 * one during dynamic registration — a client secret.
 */
export const MCP_OAUTH_FILE = path.join(DATA_DIR, 'mcp_oauth.json');

export type StoredOAuth = {
  /** What `clientInformation()` returns: registered or hand-made. */
  client?: Record<string, unknown>;
  /** What `tokens()` returns, as the SDK stored it. */
  tokens?: Record<string, unknown>;
  /** PKCE, alive only between the authorization request and the exchange. */
  codeVerifier?: string;
  /** The `state` parameter, so a callback can find its row. */
  state?: string;
  /** The exact redirect URI used, because the exchange must repeat it. */
  redirectUri?: string;
  /** When tokens were last saved. */
  authorizedAt?: number;
  /** Seconds the access token was issued for, as reported. */
  expiresIn?: number;
};

type OAuthFile = Record<string, Record<string, StoredOAuth>>;

async function readFile(): Promise<OAuthFile> {
  try {
    const parsed = JSON.parse(await fsp.readFile(MCP_OAUTH_FILE, 'utf-8'));
    return (parsed && typeof parsed === 'object') ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Write through a temp file and a rename.
 *
 * Two writers really do exist: the callback route saving tokens, and a turn
 * refreshing an expired access token mid-flight. A half-written file here reads
 * as "never authorized", which would send the person back through consent for
 * no reason. The retry is because `rename` on Windows fails with EPERM merely
 * because another reader has the file open (Layer 3) — that is transient.
 */
async function writeFileAtomic(data: OAuthFile): Promise<void> {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${MCP_OAUTH_FILE}.tmp-${process.pid}-${Date.now()}`;
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), 'utf-8');
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(tmp, MCP_OAUTH_FILE);
      return;
    } catch (e) {
      if (attempt >= 5) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
      await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
    }
  }
}

export async function loadOAuthRecord(serverId: string): Promise<StoredOAuth> {
  const all = await readFile();
  return all[hostKey()]?.[serverId] || {};
}

async function patchOAuthRecord(serverId: string, patch: Partial<StoredOAuth>): Promise<void> {
  const all = await readFile();
  const host = hostKey();
  all[host] ||= {};
  all[host][serverId] = { ...(all[host][serverId] || {}), ...patch };
  await writeFileAtomic(all);
}

/** Forget everything for one row — the "sign out" of this flow. */
export async function clearOAuthRecord(serverId: string): Promise<void> {
  const all = await readFile();
  const host = hostKey();
  if (all[host]) delete all[host][serverId];
  await writeFileAtomic(all);
}

/**
 * Which row is this callback for?
 *
 * By `state`, not by anything in the URL path, because `state` is the one value
 * the authorization server is required to hand back unchanged (RFC 6749 §10.12)
 * and it is also the CSRF check: a callback carrying a state nobody is waiting
 * for is not ours, and returning null here is how that gets refused.
 */
export async function findServerIdByState(state: string): Promise<string | null> {
  const wanted = String(state || '').trim();
  if (!wanted) return null;
  const all = await readFile();
  const rows = all[hostKey()] || {};
  for (const [id, rec] of Object.entries(rows)) {
    if (rec?.state && String(rec.state) === wanted) return id;
  }
  return null;
}

/** What the panel shows about one row's authorization. Never opens anything. */
export type OAuthStatus = {
  /** A token is on disk. Does NOT promise the server still honours it. */
  authorized: boolean;
  /** A client exists (registered dynamically or typed by hand). */
  hasClient: boolean;
  /** A flow is in the air: a verifier was saved and no tokens arrived yet. */
  pending: boolean;
  /** Whether a refresh token exists, i.e. whether expiry can be survived. */
  canRefresh: boolean;
  authorizedAt?: number;
  /** The redirect URI last used, for the person who must paste it somewhere. */
  redirectUri?: string;
};

export function describeOAuthRecord(rec: StoredOAuth | null | undefined): OAuthStatus {
  const tokens = rec?.tokens as Record<string, unknown> | undefined;
  const access = typeof tokens?.access_token === 'string' ? tokens.access_token : '';
  return {
    authorized: Boolean(access),
    hasClient: Boolean(rec?.client && (rec.client as any).client_id),
    pending: Boolean(rec?.codeVerifier && !access),
    canRefresh: Boolean(typeof tokens?.refresh_token === 'string' && tokens.refresh_token),
    ...(rec?.authorizedAt ? { authorizedAt: rec.authorizedAt } : {}),
    ...(rec?.redirectUri ? { redirectUri: rec.redirectUri } : {}),
  };
}

/**
 * The sentence for a turn that failed because nobody has consented yet.
 *
 * Separate from describeMcpFailure because the two name different things to do.
 * `fetch failed — ECONNREFUSED` means something is down; this means a person has
 * to press a button once. A being that reads "unauthorized" and goes looking for
 * a broken port is being sent the wrong way.
 */
export function describeOAuthNeeded(serverId: string, status: OAuthStatus): string {
  if (!status.authorized) {
    return `MCP server "${serverId}" is not authorized yet — open 基本設定 → その他 and press 認証する for this row.`;
  }
  // The SAME control is named in both branches. The first draft said
  // 「認証する」 in one and "authorize it again" in the other, which is two
  // names for one button — and the reader who has to press it cannot tell that
  // they are the same thing.
  return `MCP server "${serverId}" was rejected with its stored token${status.canRefresh ? ' and the refresh did not help' : ' and there is no refresh token'} — open 基本設定 → その他 and press 認証する for this row again.`;
}

/**
 * The provider the SDK drives.
 *
 * Not a class, because the only state it needs is on disk and in the closure.
 *
 * `onAuthorizationUrl` is the whole reason this cannot be the SDK's own default:
 * `redirectToAuthorization` is specified as "send the user agent to this URL",
 * and a Next.js route handler has no user agent to send. So the URL is captured
 * and returned to whoever asked, and THEIR browser does the travelling. The flow
 * therefore does not run inside a turn, and no vessel route is privileged by it.
 */
export function makeOAuthProvider(
  serverId: string,
  opts: {
    redirectUri: string;
    clientId?: string;
    onAuthorizationUrl?: (url: URL) => void;
  },
) {
  return {
    get redirectUrl() {
      return opts.redirectUri;
    },
    get clientMetadata() {
      return {
        client_name: 'Memorhiza',
        redirect_uris: [opts.redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        // `token_endpoint_auth_method` is deliberately NOT declared. RFC 7591
        // lets the server default it, and which methods a given GitLab accepts
        // has not been measured from here. Declaring `none` (public client +
        // PKCE) would be the better shape for a localhost app, but guessing it
        // fails at registration on a server that requires a secret — and that
        // failure happens before the person has done anything, with a message
        // about auth methods. Whatever the server issues is stored as issued.
      } as Record<string, unknown>;
    },
    async state(): Promise<string> {
      const s = crypto.randomBytes(16).toString('hex');
      await patchOAuthRecord(serverId, { state: s, redirectUri: opts.redirectUri });
      return s;
    },
    async clientInformation(): Promise<Record<string, unknown> | undefined> {
      const rec = await loadOAuthRecord(serverId);
      if (rec.client && (rec.client as any).client_id) return rec.client;
      // A client made by hand in the provider's UI. Returning it here is what
      // stops the SDK attempting dynamic registration against a server that may
      // not offer it at all.
      const manual = String(opts.clientId || '').trim();
      return manual ? { client_id: manual } : undefined;
    },
    async saveClientInformation(info: Record<string, unknown>): Promise<void> {
      await patchOAuthRecord(serverId, { client: info });
    },
    async tokens(): Promise<Record<string, unknown> | undefined> {
      const rec = await loadOAuthRecord(serverId);
      return rec.tokens;
    },
    async saveTokens(tokens: Record<string, unknown>): Promise<void> {
      await patchOAuthRecord(serverId, {
        tokens,
        authorizedAt: Date.now(),
        ...(typeof tokens?.expires_in === 'number' ? { expiresIn: tokens.expires_in } : {}),
      });
    },
    async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
      opts.onAuthorizationUrl?.(authorizationUrl);
    },
    async saveCodeVerifier(codeVerifier: string): Promise<void> {
      await patchOAuthRecord(serverId, { codeVerifier });
    },
    async codeVerifier(): Promise<string> {
      const rec = await loadOAuthRecord(serverId);
      if (!rec.codeVerifier) {
        // Named rather than returning '' — an empty verifier is rejected by the
        // token endpoint as `invalid_grant`, which reads as "the code was bad"
        // and sends the person back to look at the wrong half of the flow.
        throw new Error(`no PKCE verifier stored for "${serverId}" — start the authorization again`);
      }
      return rec.codeVerifier;
    },
  };
}

/** Does this row need a provider? One place, so the opener and the panel agree. */
export function rowNeedsOAuth(c: ExternalMcpServerConfig | null | undefined): boolean {
  return serverUsesOAuth(c) && Boolean(String(c?.url || '').trim());
}

/**
 * How much life an access token must still have to be handed to the OAuth route.
 *
 * ⚠ This number exists because of an ASYMMETRY that cannot be removed from here.
 * The five non-OAuth routes hold their own transport, so the SDK's provider
 * refreshes an expiring token mid-turn and nothing is noticed. The OAuth route
 * does not get a transport: the Agent SDK opens the connection itself, from a
 * config whose `headers` are fixed at startup. A token that dies at minute six
 * of a ten-minute turn cannot be replaced while that turn runs.
 *
 * So the check is not "is it valid now" but "will it outlive a long turn".
 * Ten minutes is the house's observed long turn, not a value from any spec.
 */
const OAUTH_BEARER_MIN_REMAINING_MS = 10 * 60 * 1000;

/**
 * A usable access token for a row, refreshing first if it is nearly out.
 *
 * For the OAuth route only. Returns null when there is nothing to hand over —
 * never a stale token, because a stale one produces a 401 deep inside a turn,
 * while null lets the caller say the sentence that names the button.
 *
 * ⚠ `expiresIn` is what the server REPORTED, and some report nothing. With no
 * expiry the token is passed through: a token that may be dead beats no token,
 * since the failure then carries the server's own words. Guessing a lifetime
 * would mean refreshing on a schedule nobody published.
 */
export async function bearerForOAuthRow(
  config: ExternalMcpServerConfig,
): Promise<{ token: string } | { token: null; why: string }> {
  const rec = await loadOAuthRecord(config.id);
  const status = describeOAuthRecord(rec);
  if (!status.authorized) return { token: null, why: describeOAuthNeeded(config.id, status) };

  const tokens = rec.tokens as Record<string, unknown>;
  const access = String(tokens.access_token || '');
  const expiresAt = (rec.authorizedAt && rec.expiresIn)
    ? rec.authorizedAt + rec.expiresIn * 1000
    : null;
  if (expiresAt === null || expiresAt - Date.now() > OAUTH_BEARER_MIN_REMAINING_MS) {
    return { token: access };
  }

  // Nearly out. `auth()` refreshes when a refresh token exists; when consent is
  // needed instead it calls `redirectToAuthorization`, and the sink below is
  // deliberately empty, so it returns without throwing and without a new token.
  try {
    const { auth } = await import('@modelcontextprotocol/sdk/client/auth.js');
    await auth(
      makeOAuthProvider(config.id, {
        redirectUri: String(rec.redirectUri || ''),
        clientId: config.oauthClientId,
      }) as any,
      { serverUrl: String(config.url) },
    );
  } catch (e: any) {
    // Not fatal on its own: the old token may still have minutes left, and a
    // 401 carrying the server's words is more use than a refusal carrying mine.
    console.error(`[mcp] refresh failed for "${config.id}":`, String(e?.message || e));
  }

  const after = await loadOAuthRecord(config.id);
  const fresh = String((after.tokens as any)?.access_token || '');
  if (fresh && fresh !== access) return { token: fresh };
  // Same token back. Hand it over anyway if it has not actually expired yet —
  // the refresh may have been declined for a reason the server will restate.
  if (expiresAt > Date.now()) return { token: access };
  return { token: null, why: describeOAuthNeeded(config.id, describeOAuthRecord(after)) };
}
