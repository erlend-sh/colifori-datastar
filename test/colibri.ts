// A small stand-in for a PDS and Colibri's AppView: one community, with two public channels, a
// private one (secret) and one the forum doesn't list (staff), and a thread in three of them.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const C = 'did:plc:test';
const space = (type: string, key: string) => `at:space/${C}/social.colibri.beta.channel.${type}/${key}`;
const ana = { did: 'did:plc:ana', handle: 'ana.test', displayName: 'Ana', isBot: false };

export const message = (rkey: string, text: string, createdAt = new Date().toISOString()) =>
	({ uri: `at://x/${rkey}`, rkey, channel: space('thread', 'thr'), author: ana, text, createdAt, attachments: [], reactions: [], labels: [] });

export const messages = [message('m1', 'First post')];

const channel = (key: string, isPrivate: boolean) =>
	({ space: space('text', key), type: 'social.colibri.beta.channel.text', name: key, private: isPrivate, viewer: { canRead: true, canPost: false } });
const channels = [channel('open', false), channel('other', false), channel('secret', true), channel('staff', false)];
const thread = (key: string, of: string) => ({
	private: of === 'secret',
	space: space('thread', key), channel: space('text', of), community: C, name: `Thread ${key}`, createdBy: ana.did,
	createdAt: '2026-01-01T00:00:00Z', lastActivityAt: '2026-01-01T00:00:00Z', messageCount: messages.length, participants: [ana.did]
});

const threads = [thread('thr', 'open'), thread('hid', 'secret'), thread('stf', 'staff')];
const last = (v: string | null) => v?.split('/').at(-1);
const methods: Record<string, ((q: URLSearchParams) => unknown) | undefined> = {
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

/** Starts it, and points the app's settings at it. Import the app only after this. */
export async function startColibri() {
	const server = createServer((req, res) => {
		const url = new URL(req.url!, 'http://x');
		const answer = methods[url.pathname.replace('/xrpc/', '')];
		res.writeHead(answer ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(answer?.(url.searchParams) ?? { error: 'NotFound' }));
	});
	await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
	Object.assign(process.env, {
		COLIBRI_COMMUNITY: C, READER_IDENTIFIER: 'did:plc:reader', READER_APP_PASSWORD: 'x', READ_CACHE_MS: '50',
		READER_PDS: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, PUBLIC_CHANNELS: 'open,other,secret', MY_CHANNELS: 'open'
	});
	return server;
}
