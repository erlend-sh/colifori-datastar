// A signed-in member's own view of the community. Reads go through their PDS
// with the atproto-proxy header, exactly as colibri.social's client does.
import type { OAuthSession } from '@atcute/oauth-node-client';
import { COLIBRI_APPVIEW } from './env.ts';
import { cached, json, query, type Read } from './xrpc.ts';

const PROXY = `${COLIBRI_APPVIEW}#colibri_appview`;

export interface Member {
	did: string;
	read: Read;
}

export function member(session: OAuthSession): Member {
	const { did } = session;
	return {
		did,
		// Cached per member (1.5s unless the caller asks for longer), so a live page's 2-second renders stay cheap.
		read: (method, params = {}, ttl = 1500) => cached(`member:${did}:${method}${JSON.stringify(params)}`, ttl, async () =>
			json(await session.handle(`/xrpc/${method}?${query(params)}`, { headers: { 'atproto-proxy': PROXY } })))
	};
}
