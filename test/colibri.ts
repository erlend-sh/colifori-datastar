// A small stand-in for a PDS with its sign-in server, and Colibri's AppView: one community, with two public channels, a
// private one (secret) and one the forum doesn't list (staff), and a thread in three of them.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const C = 'did:plc:test';
const space = (type: string, key: string) => `at:space/${C}/social.colibri.beta.channel.${type}/${key}`;
const ana = { did: 'did:plc:anaanaanaanaanaanaanaana', handle: 'ana.test', displayName: 'Ana', isBot: false };

export const message = (rkey: string, text: string, createdAt = new Date().toISOString()) =>
	({ uri: `at://x/${rkey}`, rkey, channel: space('thread', 'thr'), author: ana, text, createdAt, attachments: [], reactions: [], labels: [] });

export const messages = [message('m1', 'First post')];

const channel = (key: string, isPrivate: boolean) =>
	({ space: space('text', key), type: 'social.colibri.beta.channel.text', name: key, private: isPrivate, viewer: { canRead: true, canPost: key !== 'other' } });
const channels = [channel('open', false), channel('other', false), channel('secret', true), channel('staff', false)];
const thread = (key: string, of: string) => ({
	private: of === 'secret', viewer: { hasUnread: key === 'hid' },
	space: space('thread', key), channel: space('text', of), community: C, name: `Thread ${key}`, createdBy: ana.did,
	createdAt: '2026-01-01T00:00:00Z', lastActivityAt: '2026-01-01T00:00:00Z', messageCount: messages.length, participants: [ana.did]
});

const threads = [thread('thr', 'open'), thread('hid', 'secret'), thread('stf', 'staff'), { ...thread('lck', 'open'), locked: true }];
const last = (v: string | null) => v?.split('/').at(-1);

/** What members have written, and how Colibri treats it. */
export const writes = {
	log: [] as { method: string; proxied: boolean; body: any }[],
	/** Whether Colibri holds the records, for a PDS without spaces. */
	polyfill: true,
	/** Refuses writes with this status. */
	refuse: 0
};
const wrote = (record: any) => { messages.push(message(`w${messages.length}`, record.text, record.createdAt)); return {}; };

const methods: Record<string, ((q: URLSearchParams, body?: any) => unknown) | undefined> = {
	'social.colibri.beta.polyfill.getStatus': () => ({ mode: writes.polyfill ? 'polyfill' : 'native' }),
	'social.colibri.beta.polyfill.applyWrites': (_, b) => wrote(b.writes[0].value),
	'com.atproto.space.createRecord': (_, b) => wrote(b.record),
	'social.colibri.beta.thread.create': (_, b) => {
		const t = { ...thread(`new${threads.length}`, last(b.channel)!), name: b.name };
		threads.push(t);
		return { thread: t };
	},
	'com.atproto.server.createSession': () => ({ accessJwt: 'a', refreshJwt: 'r' }),
	'social.colibri.beta.community.getCommunity': () => ({ community: { did: C, handle: 'test', name: 'Test Space' } }),
	'social.colibri.beta.community.listCategories': () => ({ categories: [] }),
	'social.colibri.beta.community.listChannels': () => ({ channels }),
	'social.colibri.beta.channel.getChannel': (q) => ({ channel: channels.find((c) => last(c.space) === last(q.get('channel'))) }),
	'social.colibri.beta.channel.listMessages': () => ({ messages }),
	'social.colibri.beta.thread.listThreads': () => ({ threads }),
	'social.colibri.beta.thread.getThread': (q) => ({ thread: threads.find((t) => last(t.space) === last(q.get('thread'))) }),
	'social.colibri.beta.actor.getProfile': () => ({ profile: ana })
};

/** The sign-in server's side of things, for tests to look at and change. */
export const signIns = {
	/** Who the next sign-in is as. */
	did: ana.did,
	/** Access tokens in use. */
	tokens: new Set<string>(),
	revoked: [] as string[],
	/** Whether the server refuses to renew tokens. */
	ended: false,
	/** Whether signed-in members have joined the community. */
	joined: true
};

/** What the last sign-in asked for. */
let asked = new URLSearchParams();

const oauth = (path: string, base: string, body: URLSearchParams): unknown => {
	switch (path) {
		case '/.well-known/oauth-protected-resource': return { resource: base, authorization_servers: [base] };
		case '/.well-known/oauth-authorization-server': return {
			issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, revocation_endpoint: `${base}/revoke`,
			pushed_authorization_request_endpoint: `${base}/par`, require_pushed_authorization_requests: true,
			response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
			token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'], token_endpoint_auth_signing_alg_values_supported: ['ES256'],
			scopes_supported: ['atproto'], dpop_signing_alg_values_supported: ['ES256'],
			authorization_response_iss_parameter_supported: true, client_id_metadata_document_supported: true
		};
		case '/par':
			asked = body;
			return { request_uri: 'urn:test', expires_in: 60 };
		case '/token': {
			const token = `token-${signIns.tokens.size + 1}`;
			signIns.tokens.add(token);
			return { access_token: token, refresh_token: `refresh-${token}`, token_type: 'DPoP', expires_in: 3600, sub: signIns.did, scope: 'atproto' };
		}
		case '/revoke':
			signIns.revoked.push(body.get('token')!);
			return {};
	}
	if (path.startsWith('/did')) {
		const id = decodeURIComponent(path.slice(1));
		return { '@context': ['https://www.w3.org/ns/did/v1'], id, alsoKnownAs: ['at://ana.test'], service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: base }] };
	}
};

/** Starts it, and points the app's settings at it. Import the app only after this. */
export async function startColibri() {
	const server = createServer(async (req, res) => {
		const base = `http://${req.headers.host}`;
		const url = new URL(req.url!, base);
		const chunks: Buffer[] = [];
		for await (const c of req) chunks.push(c as Buffer);
		const send = (status: number, body: unknown, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));

		const body = new URLSearchParams(Buffer.concat(chunks).toString());
		if (signIns.ended && body.get('grant_type') === 'refresh_token') return send(400, { error: 'invalid_grant' });
		// A person would sign in here; this one says yes at once.
		if (url.pathname === '/authorize') return send(302, {}, { location: `${asked.get('redirect_uri')}?${new URLSearchParams({ state: asked.get('state')!, code: 'ok', iss: base })}` });
		const auth = oauth(url.pathname, base, body);
		if (auth) return send(url.pathname === '/par' ? 201 : 200, auth);
		// A member's own request is signed with DPoP; the reader's has a plain token.
		const token = req.headers.authorization?.match(/^DPoP (.+)/)?.[1];
		const invalid = { error: 'invalid_token' };
		if (token && !signIns.tokens.has(token)) return send(401, invalid, { 'www-authenticate': 'DPoP error="invalid_token"' });
		const method = url.pathname.replace('/xrpc/', '');
		if (token && !signIns.joined && method.includes('.community.')) return send(403, { error: 'Forbidden', message: 'You are not a member of this community' });
		const answer = methods[method];
		const json = req.headers['content-type'] === 'application/json' ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
		if (token && json) {
			if (writes.refuse) return send(writes.refuse, { error: 'Refused', message: 'No' });
			writes.log.push({ method, proxied: 'atproto-proxy' in req.headers, body: json });
		}
		const found = answer?.(url.searchParams, json) as object | undefined;
		return found && !Object.values(found).includes(undefined) ? send(200, found) : send(404, { error: 'NotFound' });
	});
	await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	Object.assign(process.env, {
		COLIBRI_COMMUNITY: C, READER_IDENTIFIER: 'did:plc:reader', READER_APP_PASSWORD: 'x', READ_CACHE_MS: '50',
		READER_PDS: url, PLC_URL: url, DATA_DIR: mkdtempSync(join(tmpdir(), 'forum-')), PUBLIC_CHANNELS: 'open,other,secret', MY_CHANNELS: 'open'
	});
	return server;
}
