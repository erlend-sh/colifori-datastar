// A signed-in member's own view of the community. Reads go through their PDS
// with the atproto-proxy header, exactly as colibri.social's client does; what they
// post is written to their PDS, or through Colibri's polyfill while their PDS
// doesn't host spaces yet.
import * as TID from '@atcute/tid';
import type { OAuthSession } from '@atcute/oauth-node-client';
import { COLIBRI_APPVIEW } from './env.ts';
import { cached, forget, json, query, type Read } from './xrpc.ts';
import type { ThreadView } from './types.ts';

const NS = 'social.colibri.beta';
const PROXY = `${COLIBRI_APPVIEW}#colibri_appview`;

export interface Member {
	did: string;
	read: Read;
	/** A write: to the AppView, or with `appview: false` to the member's own PDS. */
	procedure<T>(method: string, body: unknown, opts?: { appview?: boolean }): Promise<T>;
}

export function member(session: OAuthSession): Member {
	const { did } = session;
	return {
		did,
		// Cached per member (1.5s unless the caller asks for longer), so a live page's 2-second renders stay cheap.
		read: (method, params = {}, ttl = 1500) => cached(`member:${did}:${method}${JSON.stringify(params)}`, ttl, async () =>
			json(await session.handle(`/xrpc/${method}?${query(params)}`, { headers: { 'atproto-proxy': PROXY } }))),
		procedure: async (method, body, { appview = true } = {}) =>
			json(await session.handle(`/xrpc/${method}`, {
				method: 'POST', body: JSON.stringify(body),
				headers: { 'content-type': 'application/json', ...(appview && { 'atproto-proxy': PROXY }) }
			}))
	};
}

/** Whether the member's space records live with the AppView (its polyfill) rather than on their PDS. */
const polyfilled = (m: Member) => m.read<{ mode: string }>(`${NS}.polyfill.getStatus`, {}, 60_000)
	.then(({ mode }) => mode === 'polyfill' || mode === 'migrating', () => false);

/** Posts a message to a channel's chat or a thread, optionally as a reply. */
export async function postMessage(m: Member, space: string, text: string, parentUri?: string) {
	const collection = `${NS}.message`, rkey = TID.now();
	const record = { $type: collection, text, createdAt: new Date().toISOString(), ...(parentUri && { parentUri }) };
	if (await polyfilled(m)) {
		await m.procedure(`${NS}.polyfill.applyWrites`, {
			space, writes: [{ $type: `${NS}.polyfill.applyWrites#create`, collection, rkey, value: record }]
		});
	} else await m.procedure('com.atproto.space.createRecord', { space, repo: m.did, collection, rkey, record }, { appview: false });
	forget(m.did, space);
}

/** Creates a thread in a channel, with its first post. If only the post fails, the thread is still there to post in. */
export async function createThread(m: Member, community: string, channel: string, name: string, text: string) {
	const { thread } = await m.procedure<{ thread: ThreadView }>(`${NS}.thread.create`, { community, channel, name });
	forget(m.did, channel);
	await postMessage(m, thread.space, text);
	return thread;
}
