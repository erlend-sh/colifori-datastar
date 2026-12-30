// The forum's pages: an address in, a title and a <main> out. Both the page itself and its live stream
// (live.ts) are made here, so what a stream sends is always what a reload would show.
import { html, type Html } from './lib/html.ts';
import { Redirect, error } from './lib/http.ts';
import type { Forum } from './lib/forum.ts';
import { WEEK, plural, tally, within } from './lib/context.ts';
import { displayName } from './lib/names.ts';
import { channelHref, spaceKey, threadHref } from './lib/space.ts';
import { fullDate } from './lib/time.ts';
import { isMessage, type MessageView, type ProfileView, type ThreadView } from './lib/types.ts';
import { icon } from './views/icon.ts';
import { ago, anchorPost, avatar, channelIcon, faces, people, posts, rail, railPosts, side, threadList, topBar } from './views/parts.ts';
import { linked } from './lib/html.ts';
import { composer } from './views/composer.ts';
import { signInEnabled } from './lib/auth.ts';
import { card } from './views/shell.ts';
import type { Viewer } from './viewer.ts';

export interface Page {
	title: string;
	description?: string;
	/** Its lasting address. */
	canonical?: string;
	main: Html;
	/** The key of the channel it belongs to. */
	channel?: string;
	/** Whether an open copy of it updates by itself. */
	live?: boolean;
}

const HOUR = 3_600_000;

/** The page at an address, as a viewer sees it. An outdated slug redirects, except in a stream (`strict` false), which keeps going. */
export async function pageAt(url: URL, viewer: Viewer, strict = true): Promise<Page> {
	const [, kind, id, ...rest] = url.pathname.split('/').map(decode);
	const cursor = url.searchParams.get('cursor') ?? undefined;
	const settle = (canonical: string) => {
		if (strict && url.pathname !== canonical) throw new Redirect(canonical + url.search);
	};
	const f = viewer.forum;
	const joined = !!viewer.member?.joined;
	if (!kind) return index(f, joined, { categories: url.searchParams.get('view') === 'categories', unread: joined && url.searchParams.get('sort') === 'unread', cursor });
	if (kind === 'c' && id) return rest[1] === 'chat' ? chat(f, joined, id, cursor, settle, viewer) : channel(f, joined, id, cursor, settle, viewer);
	if (kind === 't' && id) return thread(f, joined, id, rest[1] || undefined, cursor, settle, viewer);
	if (kind === 'u' && id && !rest.length) return profile(f, id);
	if (kind === 'privacy' && !id) return privacy();
	error(404, 'Not found');
}

const decode = (s: string) => {
	try { return decodeURIComponent(s); } catch { error(404, 'Not found'); }
};

const more = (cursor: string | undefined, label: string, cls = 'more', path = '') =>
	cursor && html`<a class="${cls}" href="${path}?cursor=${encodeURIComponent(cursor)}">${label}</a>`;

/** The profiles for a list of threads' avatar stacks. */
async function facesFor(f: Forum, threads: ThreadView[]) {
	const found = await f.getProfiles(threads.flatMap(f.facesOf));
	return (t: ThreadView) => f.facesOf(t).map((d) => found[d]).filter((p) => !!p);
}

async function index(f: Forum, joined: boolean, { categories, unread, cursor }: { categories: boolean; unread: boolean; cursor?: string }): Promise<Page> {
	const [community, sections, page] = await Promise.all([f.getCommunity(), f.getSections(), f.listThreads({ cursor })]);
	const channels = new Map(sections.flatMap((s) => s.channels.map((c) => [c.space, c] as const)));
	const shown = unread ? page.threads.filter((t) => t.viewer?.hasUnread) : page.threads;
	const tab = (href: string, label: string, on: boolean) => html`<a class="vt${on && html` on`}" href="${href}"${on && html` aria-current="page"`}>${label}</a>`;
	// Latest opens a small menu for members: every thread, or only the unread ones.
	const sort = (href: string, label: string, on: boolean) => html`<a${on && html` class="on"`} href="${href}">${label}</a>`;
	const sorts = html`<span class="vt-dd">
		<a class="vt${!categories && html` on`}" href="${unread ? '/?sort=unread' : '/'}"${!categories && html` aria-current="page"`}>${unread ? 'Unread' : 'Latest'}<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></a>
		<span class="vt-menu">${sort('/', 'Latest', !categories && !unread)}${sort('/?sort=unread', 'Unread', !categories && unread)}</span>
	</span>`;
	return {
		title: community.name,
		description: community.description || `Threads and chat from the ${community.name} community.`,
		live: true,
		main: card(html`${topBar({ icon: 'home', title: 'index', pills: html`<nav class="view-tabs" aria-label="Index view">${joined ? sorts : tab('/', 'Latest', !categories)}${tab('/?view=categories', 'Categories', categories)}</nav>` })}
<div class="board">
	${categories ? sections.map((s) => html`<section class="cat">
		${s.name && html`<h2>${s.name}</h2>`}
		<ul>${s.channels.map((c) => html`<li><a href="${channelHref(c)}"><span class="cat-ico">${icon(channelIcon(c))}</span><span class="cat-text"><b>${c.name}</b>${c.description && html`<span>${c.description}</span>`}</span></a></li>`)}</ul>
	</section>`) : html`${threadList(shown, { faces: await facesFor(f, shown), channels, unread: joined, empty: unread ? "You're all caught up." : undefined })}
	${!unread && more(page.cursor, 'Older threads', 'older')}`}
</div>
${side(html`<div class="ctx"><section><h2>About</h2>
	${community.description && html`<p>${community.description}</p>`}
	<p>${[community.memberCount ? plural(community.memberCount, 'member') : '', plural(channels.size, 'channel')].filter(Boolean).join(' · ')}</p>
</section></div>`)}`)
	};
}

// /t/{key}/{slug}            a thread, from its first post
// /t/{key}/{slug}/{message}  the same thread, opened around one message
async function thread(f: Forum, joined: boolean, id: string, target: string | undefined, cursor: string | undefined, settle: (canonical: string) => void, viewer: Viewer): Promise<Page> {
	const t = await f.getThread(id);
	settle(threadHref(t, target));
	const [page, ch] = await Promise.all([
		target && !cursor
			? f.listMessages(t.space, { around: target }).then((p) => ({ ...p, messages: p.messages.toReversed() }))
			: f.listMessages(t.space, { cursor, oldestFirst: true }),
		f.getChannel(spaceKey(t.channel)).catch(() => undefined)
	]);
	const { messages } = page;
	const canPost = joined && !t.locked && ch?.viewer?.canPost !== false;
	const started = isMessage(t.anchorMessage) ? t.anchorMessage : undefined;
	const anchor = !cursor && !target ? started : undefined;
	const onRail = [...(anchor ? railPosts([anchor]) : []), ...railPosts(messages)];
	const shown = [...(anchor ? [anchor] : []), ...messages.filter(isMessage)];
	const chatAt = ch && anchor && `${channelHref(ch, true)}#${anchor.rkey}`;
	return {
		title: t.name,
		description: (started ?? messages.find(isMessage))?.text.slice(0, 200),
		canonical: threadHref(t),
		channel: spaceKey(t.channel),
		live: true,
		main: card(html`${topBar({ title: t.name, flush: true, copy: { icon: 'thread', what: 'thread' }, under: ch && { icon: ch.private ? 'lock' : undefined, label: ch.name, href: channelHref(ch) } })}
<div class="page wide thread-page"><div class="grid">
	<div class="content">
		${(t.locked || t.closedAt) && html`<p class="flags">${t.locked && html`<span class="pill">${icon('lock', 12)} locked</span>`}${t.closedAt && html`<span class="pill">✓ closed</span>`}</p>`}
		${target && html`<a class="more" href="${threadHref(t)}">From the start</a>`}
		<section class="posts" aria-label="Posts">
			${anchor && anchorPost(anchor, chatAt ?? '#', chatAt ? html`<a href="${chatAt}">${ch.name}/chat</a>` : 'the channel')}
			${posts(messages, { href: (m) => threadHref(t, m.rkey), target, canReply: canPost && !page.cursor })}
			${!messages.length && !anchor && html`<p class="empty">No posts yet.</p>`}
		</section>
		${more(page.cursor, 'Later posts', 'more', threadHref(t))}
		${canPost ? !page.cursor && html`<div class="dock" id="dock" data-ignore-morph data-class:open="$_atEnd || $_active || $_writing" data-init="watchEnd(el)" data-on:atend="$_atEnd = evt.detail"
			data-on:focusin="$_writing = true" data-on:focusout="$_writing = false">${composer({ action: `/t/${id}/posts`, kind: 'reply', placeholder: 'Reply to this thread' })}</div>`
			: t.locked ? html`<p class="closed">${icon('lock')} This thread is locked.</p>`
			: canSignIn(viewer) && html`<p class="closed">${signInLink(threadHref(t))} with your atproto account to reply.</p>`}
	</div>
	${side(
		rail({
			posts: onRail,
			total: Math.max(t.messageCount, onRail.length),
			from: { label: ago(t.createdAt), href: threadHref(t), title: fullDate(t.createdAt) },
			to: { label: ago(t.lastActivityAt), title: fullDate(t.lastActivityAt) }
		}),
		html`<div class="ctx">${people('In this thread', tally(shown))}</div>`
	)}
</div></div>`)
	};
}

const canSignIn = (v: Viewer) => signInEnabled && !v.member;
const signInLink = (returnTo: string, label = 'Sign in', cls?: string) => html`<a${cls && html` class="${cls}"`} href="/login?returnTo=${encodeURIComponent(returnTo)}">${label}</a>`;

const channelDescription = async (f: Forum, ch: { name: string; description?: string }) =>
	ch.description || `#${ch.name}: threads and chat in the ${(await f.getCommunity()).name} community.`;

// /c/{key}/{slug}  a channel's threads
async function channel(f: Forum, joined: boolean, id: string, cursor: string | undefined, settle: (canonical: string) => void, viewer: Viewer): Promise<Page> {
	const ch = await f.getChannel(id);
	settle(channelHref(ch));
	const [{ threads, cursor: next }, recent, description] = await Promise.all([
		f.listThreads({ channel: id, cursor }), f.listMessages(ch.space, { limit: 30 }), channelDescription(f, ch)
	]);
	const canPost = joined && ch.viewer?.canPost !== false;
	const chatHref = channelHref(ch, true);
	// Who has spoken in the chat lately, newest first.
	const latest = recent.messages.filter(isMessage);
	const speakers = (list: MessageView[]): ProfileView[] => [...new Map(list.map((m) => [m.author.did, m.author])).values()];
	const lately = (ms: number) => speakers(latest.filter((m) => within(m.createdAt, ms)));
	const hour = lately(HOUR);
	const last = latest[0]?.createdAt;
	// A young channel (five threads or fewer) puts its chat on top of the list, to help seed threads.
	const young = !cursor && threads.length <= 5;
	const count = (at: 'createdAt' | 'lastActivityAt') => threads.filter((t) => within(t[at], WEEK)).length;
	return {
		title: `#${ch.name}`,
		description,
		canonical: channelHref(ch),
		channel: id,
		live: true,
		main: card(html`${topBar({ icon: channelIcon(ch), title: ch.name, actions: canPost
			? html`<button class="btn primary small" type="button" data-on:click="$_writing = !$_writing" data-text="$_writing ? 'Cancel' : 'New thread'">New thread</button>`
			: canSignIn(viewer) && signInLink(channelHref(ch), 'Sign in to post', 'btn small') })}
<div class="board channel">
	${canPost && html`<div class="new-thread" id="new-thread" data-ignore-morph data-show="$_writing" style="display: none">${composer({ action: `/c/${id}/threads`, kind: 'thread', placeholder: "What's this thread about?" })}</div>`}
	${threadList(threads, {
		faces: await facesFor(f, threads),
		unread: joined,
		chat: young ? { href: chatHref, participants: speakers(latest).slice(0, 5), active: lately(WEEK).length, lastActivityAt: last } : undefined
	})}
	${more(next, 'Older threads')}
</div>
${side(html`<div class="ctx">
	${ch.description && html`<section><h2>About</h2><p>${ch.description}</p></section>`}
	<section><h2><span class="ctx-btn idle" title="More on this channel's activity is coming">This week ${icon('info', 12)}</span></h2><p>${plural(count('createdAt'), 'new thread')} · ${plural(count('lastActivityAt'), 'active thread')}</p></section>
	${last && html`<section><h2><a class="ctx-btn" href="${chatHref}">Chat ${icon('chat', 12)}</a></h2>
		${hour.length ? html`<p class="now"><a class="now-faces" href="${chatHref}" aria-label="Open the chat">${faces(hour.slice(0, 5), 18)}</a>${plural(hour.length, 'person', 'people')} in the last hour</p>`
			: html`<p><a href="${chatHref}">Last message ${ago(last)}</a></p>`}
	</section>`}
</div>`)}`)
	};
}

// /c/{key}/{slug}/chat  a channel's own message stream
async function chat(f: Forum, joined: boolean, id: string, cursor: string | undefined, settle: (canonical: string) => void, viewer: Viewer): Promise<Page> {
	const ch = await f.getChannel(id);
	const here = channelHref(ch, true);
	settle(here);
	const [page, description] = await Promise.all([f.listMessages(ch.space, { cursor }), channelDescription(f, ch)]);
	const messages = page.messages.toReversed().filter(isMessage);
	// The rail maps the last week of messages on this page, counted back from the newest.
	const canPost = joined && ch.viewer?.canPost !== false;
	const newest = Date.parse(messages.at(-1)?.createdAt ?? '');
	const week = messages.filter((m) => newest - Date.parse(m.createdAt) <= WEEK);
	const [first, last] = [week[0], week.at(-1)];
	return {
		title: `#${ch.name}/chat`,
		description,
		canonical: here,
		channel: id,
		live: true,
		main: card(html`${topBar({ title: 'chat', italic: true, flush: true, copy: { icon: 'chat', what: 'chat' }, under: { icon: ch.private ? 'lock' : undefined, label: ch.name, href: channelHref(ch) } })}
<div class="page wide chat-page"><div class="grid">
	<div class="content">
		${more(page.cursor, 'Earlier messages')}
		<section class="chat" aria-label="Messages"${!cursor && html` data-init="followChat(el)"`}>
			${posts(messages, { href: (m) => `${here}#${m.rkey}`, canReply: canPost, onRail: (m) => week.includes(m as MessageView) })}
			${!messages.length && html`<p class="empty">No messages yet.${canPost && ' Say hello.'}</p>`}
		</section>
		${canPost ? html`<div class="dock" id="dock" data-ignore-morph>${composer({ action: `/c/${id}/messages`, kind: 'chat', placeholder: `Message ${ch.name}/chat` })}</div>`
			: canSignIn(viewer) && html`<p class="hint">${signInLink(here)} with your atproto account to join the conversation.</p>`}
	</div>
	${side(
		rail({
			posts: railPosts(week),
			total: week.length,
			from: first && { label: messages.length > week.length || page.cursor ? '1 week ago' : ago(first.createdAt), title: fullDate(first.createdAt) },
			to: last && { label: ago(last.createdAt), title: fullDate(last.createdAt) }
		}),
		html`<div class="ctx">${people('In chat this week', tally(week))}</div>`
	)}
</div></div>`)
	};
}

async function profile(f: Forum, actor: string): Promise<Page> {
	const p = await f.getProfile(actor);
	return {
		title: displayName(p),
		description: p.description?.slice(0, 200),
		main: card(html`${topBar({ title: displayName(p) })}
<div class="page profile">
	${p.banner && html`<img class="banner" src="${p.banner}" alt="">`}
	<div class="head${p.banner && html` over`}"><span class="ring">${avatar(p, 84)}</span></div>
	<div class="id">
		<h1>${displayName(p)}</h1>
		<p class="handle">@${p.handle}${p.pronouns && html`&ensp;·&ensp;${p.pronouns}`}${p.isBot && html`&ensp;·&ensp;bot`}</p>
	</div>
	${p.description && html`<p class="bio">${linked(p.description)}</p>`}
	<dl class="facts"><dt>Account</dt><dd><code>${p.did}</code></dd></dl>
	<p class="links"><a href="https://bsky.app/profile/${p.did}" rel="noopener">Bluesky profile ↗</a></p>
</div>`)
	};
}

const privacy = (): Page => ({
	title: 'Privacy',
	description: "What this forum stores about you, and what it doesn't.",
	main: card(html`<article class="privacy">
	<h1>Privacy</h1>
	<p>Reading needs no account, and nothing tracks you: no analytics, ads or third-party trackers.</p>
	<p>Two cookies remember how you left the sidebar. If you sign in, a third keeps you signed in, and the server keeps your sign-in session until you sign out.</p>
	<p>What's shown here lives in its authors' own atproto accounts and their Colibri community, not on this site.</p>
	<p>The host keeps short-lived server logs, which include IP addresses, to keep the site running.</p>
</article>`)
});

/** Signing in is a plain form, so it works without JavaScript. With it, the button shows progress. */
export const signInPage = (o: { handle?: string; returnTo: string; failure?: string }): Page => ({
	title: 'Sign in',
	main: card(html`${topBar({ title: 'Sign in' })}
<div class="page sign-in">
	<h1>Sign in with your atproto account</h1>
	<p class="lead">The one you use for Bluesky or colibri.social. Your posts are written to your own account, in this community's Colibri channels.</p>
	<form method="POST" action="/login" data-signals:_busy="false" data-on:submit="$_busy = true; el.submit()" data-on:pageshow__window="$_busy = false">
		<input type="hidden" name="returnTo" value="${o.returnTo}">
		<label>
			<span>Handle</span>
			<input name="handle" value="${o.handle}" required autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="you.bsky.social">
		</label>
		<button class="btn primary" data-attr:disabled="$_busy" data-text="$_busy ? 'Redirecting…' : 'Continue'">Continue</button>
		${o.failure && html`<p class="error" role="alert">${o.failure}</p>`}
	</form>
</div>`)
});

export const errorPage = (status: number, message: string): Page => ({
	title: String(status),
	main: card(html`${topBar({ title: status === 404 ? 'Not found' : 'Something went wrong' })}
<div class="page center">
	<p class="code">${status}</p>
	<p>${status === 404 ? "This page doesn't exist, or it isn't public." : message}</p>
	<a class="btn" href="/">Back to the forum</a>
</div>`)
});
