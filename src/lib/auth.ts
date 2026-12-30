// Members sign in with their atproto account (OAuth). The tokens stay on this server, in DATA_DIR; the browser
// holds one signed cookie that names the session. Each browser gets a session of its own, so signing out of one
// leaves the others alone.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Context } from 'hono';
import { deleteCookie, getCookie, getSignedCookie, setCookie, setSignedCookie } from 'hono/cookie';
import {
	OAuthCallbackError, OAuthClient, isSessionInvalidError,
	type ClientAssertionPrivateJwk, type OAuthSession, type StoredSession, type StoredState
} from '@atcute/oauth-node-client';
import {
	CompositeDidDocumentResolver, CompositeHandleResolver, DohJsonHandleResolver, LocalActorResolver,
	PlcDidDocumentResolver, WebDidDocumentResolver, WellKnownHandleResolver
} from '@atcute/identity-resolver';
import { isActorIdentifier } from '@atcute/lexicons/syntax';
import { COLIBRI_APPVIEW, DATA_DIR, DEV, OAUTH_PRIVATE_KEY, PLC_URL, PORT, PUBLIC_URL, SESSION_SECRET } from './env.ts';
import { fileStore } from './file-store.ts';
import { publicFetch } from './public-fetch.ts';
import { localPath } from './sidebar.ts';

const appview = `${COLIBRI_APPVIEW}#colibri_appview`;

// The same Colibri permission sets as colibri.social's own client asks for, minus voice, push and emoji.
const scope = [
	'atproto',
	'blob:*/*',
	'rpc:social.colibri.beta.sync.subscribeEvents?aud=*',
	`include:social.colibri.beta.permissionAccount?aud=${appview}`,
	`include:social.colibri.beta.permissionCommunity?aud=${appview}`,
	`include:social.colibri.beta.permissionMessaging?aud=${appview}`
].join(' ');

const CALLBACK = '/oauth/callback';
const METADATA = '/oauth-client-metadata.json';
const JWKS = '/oauth/jwks.json';

const hosted = PUBLIC_URL && SESSION_SECRET && OAUTH_PRIVATE_KEY
	? { url: PUBLIC_URL, key: JSON.parse(OAUTH_PRIVATE_KEY) as ClientAssertionPrivateJwk } : undefined;

/** Whether members can sign in here. Without it the forum is read-only. */
export const signInEnabled = !!hosted || DEV;

// On your own computer a restart may sign you out; hosted, the secret is always set.
const secret = SESSION_SECRET ?? randomUUID();
const secure = !!hosted;

type State = StoredState;
const states = signInEnabled ? fileStore<State>(join(DATA_DIR, 'oauth-states')) : undefined;

function createClient() {
	// On your own computer, a PDS may well be there too.
	const fetch = hosted ? publicFetch : globalThis.fetch;
	const shared = {
		actorResolver: new LocalActorResolver({
			handleResolver: new CompositeHandleResolver({
				methods: { dns: new DohJsonHandleResolver({ dohUrl: 'https://mozilla.cloudflare-dns.com/dns-query' }), http: new WellKnownHandleResolver({ fetch }) }
			}),
			didDocumentResolver: new CompositeDidDocumentResolver({
				methods: { plc: new PlcDidDocumentResolver({ apiUrl: PLC_URL, fetch }), web: new WebDidDocumentResolver({ fetch }) }
			})
		}),
		stores: {
			sessions: fileStore<StoredSession>(join(DATA_DIR, 'sessions')),
			// On disk too, so a sign-in that's in flight during a redeploy still completes.
			states: states!
		},
		createSessionId: () => randomUUID(),
		fetch
	};
	return hosted
		? new OAuthClient({
			...shared,
			metadata: {
				client_id: hosted.url + METADATA, client_name: new URL(hosted.url).host, client_uri: hosted.url,
				redirect_uris: [hosted.url + CALLBACK], jwks_uri: hosted.url + JWKS, scope
			},
			keyset: [hosted.key]
		})
		: new OAuthClient({ ...shared, allowHttp: true, metadata: { redirect_uris: [`http://127.0.0.1:${PORT}${CALLBACK}`], scope } });
}

const client = signInEnabled ? createClient() : undefined;

/** What the member's sign-in server reads about this one. */
export const documents: Record<string, unknown> = hosted && client ? { [METADATA]: client.metadata, [JWKS]: client.jwks } : {};

// ---- The session cookie

const COOKIE = 'session';
const prefix = secure ? { prefix: 'host' as const } : {};
const cookieOptions = { path: '/', httpOnly: true, secure, sameSite: 'Lax' as const };

// Sessions in use, so a live page doesn't look its member up again on every render. They renew their own tokens.
const sessions = new Map<string, { session: OAuthSession; used: number }>();
const KEEP_MS = 10 * 60_000;
setInterval(() => {
	for (const [id, s] of sessions) if (Date.now() - s.used > KEEP_MS) sessions.delete(id);
}, KEEP_MS).unref();

const cookieId = async (c: Context) => (await getSignedCookie(c, secret, COOKIE, secure ? 'host' : undefined)) || undefined;

/** The session this request is signed in with. One that has ended is forgotten, cookie and all. */
export async function sessionOf(c: Context): Promise<OAuthSession | undefined> {
	const id = client && await cookieId(c);
	if (!id) return;
	const known = sessions.get(id);
	if (known) {
		known.used = Date.now();
		return known.session;
	}
	try {
		const session = await client.restore(id);
		sessions.set(id, { session, used: Date.now() });
		return session;
	} catch (e) {
		if (isSessionInvalidError(e)) await forgetSession(c, id);
		// Otherwise their sign-in server didn't answer: they read as a guest until it does.
		else console.warn('session could not be restored:', e instanceof Error ? e.message : e);
	}
}

/** Drops this browser's session, which turned out to have ended. */
export async function forgetSession(c: Context, id?: string) {
	id ??= await cookieId(c);
	if (id) sessions.delete(id);
	deleteCookie(c, COOKIE, { ...cookieOptions, ...prefix });
}

export { isSessionInvalidError };

// ---- Signing in and out

/** Why a sign-in failed, as shown on the sign-in page. */
export const FAILURES: Record<string, string> = {
	denied: 'Sign-in was cancelled.',
	failed: "Sign-in didn't complete. Try again."
};

// The sign-in under way in this browser. The answer must come back to the browser that asked, or someone could
// sign you in to an account of theirs by sending you a link.
const FLOW = 'sign-in';
const flowOptions = { ...cookieOptions, path: CALLBACK };

/** Asks the member's own sign-in server for a page to send them to. */
export async function startSignIn(c: Context, handle: string, returnTo: string): Promise<{ url: string } | { failure: string }> {
	if (!client) return { failure: 'Signing in is turned off on this forum.' };
	const identifier = handle.trim().replace(/^@/, '');
	if (!isActorIdentifier(identifier)) return { failure: 'Enter your full handle, such as you.bsky.social.' };
	void states!.sweep((s) => s.expiresAt < Date.now()).catch(() => {});
	try {
		const { url, stateId } = await client.authorize({
			target: { type: 'account', identifier }, state: { returnTo: localPath(returnTo) }, signal: AbortSignal.timeout(20_000)
		});
		setCookie(c, FLOW, stateId, { ...flowOptions, maxAge: 600 });
		return { url: url.href };
	} catch (e) {
		console.warn('sign-in could not start:', reason(e));
		return { failure: "Couldn't start signing in. Check the handle and try again." };
	}
}

/** Takes the answer from the member's sign-in server. Returns where to go next. */
export async function finishSignIn(c: Context): Promise<string> {
	const expectedState = getCookie(c, FLOW);
	deleteCookie(c, FLOW, flowOptions);
	if (!client) return '/';
	try {
		if (!expectedState) throw new Error('this browser has no sign-in under way');
		const old = await cookieId(c);
		const { session, state } = await client.callback(new URL(c.req.url).searchParams, { expectedState });
		sessions.set(session.sessionId, { session, used: Date.now() });
		await setSignedCookie(c, COOKIE, session.sessionId, secret, { ...cookieOptions, ...prefix, maxAge: 180 * 24 * 60 * 60 });
		if (old) await end(old).catch(() => {});
		console.info('sign-in ok');
		return localPath((state as { returnTo?: string })?.returnTo);
	} catch (e) {
		console.warn('sign-in failed:', reason(e));
		return `/login?error=${e instanceof OAuthCallbackError && e.error === 'access_denied' ? 'denied' : 'failed'}`;
	}
}

const reason = (e: unknown) => e instanceof Error ? `${e.name}: ${e.message}${e.cause instanceof Error ? ` (${e.cause.message})` : ''}` : e;

async function end(id: string) {
	sessions.delete(id);
	await client?.revoke(id);
}

/** Signs this browser out. Returns the session's id. */
export async function signOut(c: Context): Promise<string | undefined> {
	const id = await cookieId(c);
	if (!id) return;
	await forgetSession(c, id);
	await end(id);
	return id;
}
