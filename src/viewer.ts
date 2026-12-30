// Who is asking, and the forum as they see it.
import type { Context } from 'hono';
import type { OAuthSession } from '@atcute/oauth-node-client';
import { error } from './lib/http.ts';
import { sessionOf } from './lib/auth.ts';
import { cached } from './lib/xrpc.ts';
import { createForum, notAMember, publicForum, type Forum } from './lib/forum.ts';
import { member } from './lib/member.ts';
import type { ProfileView } from './lib/types.ts';

export interface Viewer {
	forum: Forum;
	/** Signed-in members only. */
	member?: {
		sessionId: string;
		did: string;
		/** Whether they have joined the community. Until they do, they read what guests read. */
		joined: boolean;
	};
}

export const guest = (): Viewer => ({ forum: publicForum ?? error(503, 'This forum has no reader account configured yet.') });

export async function viewerOf(c: Context): Promise<Viewer> {
	const session = await sessionOf(c);
	return session ? viewerFor(session) : guest();
}

export async function viewerFor(session: OAuthSession): Promise<Viewer> {
	const { did, sessionId } = session;
	const own = createForum(member(session).read, false);
	const joined = await cached(`joined:${did}`, 60_000, () => own.getSections().then(() => true, (e) => {
		if (notAMember(e)) return false;
		throw e;
	}));
	return { forum: joined ? own : guest().forum, member: { sessionId, did, joined } };
}

/** The guests' forum, for when a member's own view can't be read. They are still signed in. */
export async function guestView(c: Context): Promise<Viewer> {
	const session = await sessionOf(c);
	return { ...guest(), member: session && { sessionId: session.sessionId, did: session.did, joined: true } };
}

/** The signed-in member's profile. If it can't be read they are still signed in: try the reader's view, then the bare DID. */
export async function profileOf(v: Viewer): Promise<ProfileView | undefined> {
	if (!v.member) return;
	const { did } = v.member;
	return await v.forum.getProfile(did).catch(() => publicForum?.getProfile(did)).catch(() => undefined)
		?? { did, handle: did, displayName: '', isBot: false };
}
