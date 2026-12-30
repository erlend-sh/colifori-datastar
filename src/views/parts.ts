// The pieces pages are made of: avatars, the top bar, a post, a thread list, and the right strip's contents.
import { cls, html, linked, type Html } from '../lib/html.ts';
import { icon, type IconName } from './icon.ts';
import { displayName, hue, initials } from '../lib/names.ts';
import { age, fullDate } from '../lib/time.ts';
import { replyButton } from './composer.ts';
import { shortDesc } from '../lib/describe.ts';
import { joins } from '../lib/grouping.ts';
import { channelHref, spaceKey, threadHref } from '../lib/space.ts';
import { isMessage, type ChannelView, type DeletedMessageView, type MessageView, type ProfileView, type ThreadView } from '../lib/types.ts';

export const ago = (iso?: string) => {
	if (!iso) return '';
	const a = age(iso);
	return /^\d/.test(a) ? `${a} ago` : a;
};

export const avatar = (p: ProfileView, size: number) => p.avatar
	? html`<img class="avatar" src="${p.avatar}" alt="" width="${size}" height="${size}" loading="lazy" style="width:${size}px;height:${size}px">`
	: html`<span class="avatar" aria-hidden="true" title="${displayName(p)}" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.45)}px;background:oklch(52% .13 ${hue(p.did)})">${initials(p)}</span>`;

const face = (p: ProfileView, size: number) => html`<span title="${displayName(p)}">${avatar(p, size)}</span>`;
export const faces = (people: ProfileView[], size: number) => people.map((p) => face(p, size));

export const channelIcon = (c: ChannelView): IconName => (c.private ? 'lock' : 'hash');

/** The page's heading, in the bar at its top. `under` puts a smaller link below the title (a thread's channel).
 *  `copy` adds an icon that copies the page's link. */
export function topBar(o: {
	title: string; icon?: IconName; description?: string; pills?: Html; flush?: boolean; italic?: boolean;
	actions?: unknown; under?: { icon?: IconName; label: string; href: string }; copy?: { icon: IconName; what: string };
}) {
	const title = o.italic ? html`<em>${o.title}</em>` : o.title;
	return html`<header class="top">
	<button class="menu-btn" aria-label="Open channels" data-on:click="$_drawer = !$_drawer">${icon('menu')}</button>
	<div class="${cls('top-title', !!o.under && 'stacked')}">
		${o.under ? html`<div class="${cls('stack', o.flush && 'flush')}">
			<div class="line">
				<h1><span class="tt" title="${o.title}">${title}</span></h1>
				${o.copy && html`<button class="copy" type="button" aria-label="Copy link to this ${o.copy.what}" title="Copy link to this ${o.copy.what}"
					data-class:copied="$_copied" data-on:click="navigator.clipboard?.writeText(location.origin + location.pathname).then(() => { $_copied = true; setTimeout(() => { $_copied = false }, 1500) })">${icon(o.copy.icon)}<span data-show="$_copied" style="display: none">copied</span></button>`}
			</div>
			<a class="under" href="${o.under.href}">${o.under.icon && icon(o.under.icon, 12)}${o.under.label}</a>
		</div>` : html`<h1>${o.icon && html`<span class="top-ico">${icon(o.icon)}</span>`}<span class="tt">${title}</span></h1>`}
		${o.pills}
		${o.description && html`<p class="top-desc"><span class="txt">${shortDesc(o.description)}</span></p>`}
	</div>
	${o.actions && html`<div class="top-right">${o.actions}</div>`}
	${search('Search posts')}
</header>`;
}

/** Search: a placeholder for now, as in colifori. In the top bar, or in the right strip on a wide screen. */
export const search = (placeholder: string) => html`<form class="search" role="search" onsubmit="return false">
	${icon('search', 14)}
	<input type="search" placeholder="${placeholder}" aria-label="Search posts (coming soon)" title="Search is coming soon" autocomplete="off">
</form>`;

function post(m: MessageView, href: string, compact: boolean, target: boolean, canReply = false) {
	const { author } = m;
	const parent = isMessage(m.parent) ? m.parent : undefined;
	const hidden = m.labels?.some((l) => l.val === 'hidden');
	return html`<article class="${cls('post', compact && 'compact', target && 'target')}" id="${m.rkey}"${target && html` data-init="el.scrollIntoView({ block: 'center' })"`}>
	${compact ? html`<span class="gutter"></span>` : html`<a href="/u/${author.handle}" tabindex="-1" aria-label="${displayName(author)}">${avatar(author, 40)}</a>`}
	<div class="main">
		${!compact && html`<header>
			<a class="name" href="/u/${author.handle}">${displayName(author)}</a>
			<span class="handle">@${author.handle}</span>
			${parent && html`<a class="reply-to" href="#${parent.rkey}" title="In reply to ${displayName(parent.author)}">${icon('replyArrow', 13)}${displayName(parent.author)}</a>`}
			<a class="when" href="${href}" title="${fullDate(m.createdAt)}">${age(m.createdAt)}</a>
		</header>`}
		${parent && html`<a class="quote" href="#${parent.rkey}"><span class="qtext">${parent.text}</span></a>`}
		${hidden ? html`<p class="gone">Hidden by the community's moderators.</p>` : html`<div class="body prose"><p>${linked(m.text)}</p></div>
		${m.attachments?.map((a) => a.mimeType.startsWith('image/')
			? html`<img class="att" src="${a.previewUrl ?? a.url}" alt="${a.alt}" loading="lazy"${a.width && html` width="${a.width}"`}${a.height && html` height="${a.height}"`}>`
			: html`<a class="file" href="${a.url}">${a.name ?? 'Attachment'}</a>`)}`}
		${!!m.reactions?.length && html`<div class="reactions">${m.reactions.map((r) => html`<span class="${cls('reaction', r.viewerReacted && 'mine')}">${r.emoji} ${r.count}</span>`)}</div>`}
	</div>
	${canReply && replyButton(m.uri, displayName(author))}
</article>`;
}

type Msg = MessageView | DeletedMessageView;

/** A run of messages. Successive ones by one person read as one post: no divider, avatar or name inside the run.
 *  The one last hovered or clicked is marked here and on the rail (rail.js); `onRail` says which are on it. */
export function posts(messages: Msg[], o: { href: (m: MessageView) => string; target?: string; canReply?: boolean; onRail?: (m: Msg) => boolean }) {
	return messages.map((m, i) => {
		const joined = joins(m, messages[i - 1]);
		return html`<div class="${cls('item', joined && 'joined', joins(messages[i + 1], m) && 'run')}" id="i-${m.rkey}"${(o.onRail?.(m) ?? true) && marks(m)}>
	${isMessage(m) ? post(m, o.href(m), joined, m.rkey === o.target, o.canReply) : html`<p class="gone">Deleted message</p>`}
</div>`;
	});
}

/** A thread's first post, when it was started from a message in the channel's chat. */
export const anchorPost = (m: MessageView, href: string, from: Html | string) =>
	html`<div class="item anchor" id="i-${m.rkey}"${marks(m)}>
	<p class="origin">Started from a message in ${from}</p>
	${post(m, href, false, false)}
</div>`;

const marks = (m: Msg) => {
	const focus = `$_focused = '${key(m.rkey)}'`;
	return html` data-class:focus="$_picked === '${key(m.rkey)}'" data-on:mouseenter="${focus}" data-on:click="${focus}"`;
};

/** A record key as it may appear inside a Datastar expression. */
const key = (rkey: string) => rkey.replace(/[^\w.~:-]/g, '');

/** What the rail draws: every post on the page, and the dates at its ends. */
export const railPosts = (messages: Msg[]) =>
	messages.map((m, i) => ({ id: m.rkey, len: isMessage(m) ? m.text.length : 0, joined: joins(m, messages[i - 1]) }));

interface RailEnd { label: string; href?: string; title?: string }

/** The rail, a map of the posts in view, drawn in the browser by static/rail.js. */
export const rail = (data: { posts: ReturnType<typeof railPosts>; total: number; from?: RailEnd; to?: RailEnd }) =>
	html`<post-rail data="${JSON.stringify(data)}" data-on:pick="$_picked = evt.detail" data-on:focus-post="$_focused = evt.detail" data-attr:focused="$_focused"></post-rail>`;

/** The right strip below its search: a page's rail, then a little context. Hidden below 1100px. */
export const side = (...children: unknown[]) => html`<aside class="side" aria-label="About this page">${children}</aside>`;

/** The five people who posted most recently, with their post counts, then how many more. */
export const people = (title: string, list: { author: ProfileView; n: number }[]) => !!list.length && html`<section><h2>${title}</h2>
	<ul class="people">${list.slice(0, 5).map((p) => html`<li>${avatar(p.author, 20)}<a class="grow" href="/u/${p.author.handle}">${displayName(p.author)}</a><span class="n">${p.n}</span></li>`)}</ul>
	${list.length > 5 && html`<p>${list.length - 5} more</p>`}
</section>`;

export interface ChatRow { href: string; participants: ProfileView[]; active: number; lastActivityAt?: string }

/** One line per thread. With `channels`, each names its channel; `chat` puts a channel's own chat on top;
 *  `unread` marks what the member hasn't read. */
export function threadList(threads: ThreadView[], o: { faces: (t: ThreadView) => ProfileView[]; channels?: Map<string, ChannelView>; chat?: ChatRow; unread?: boolean; empty?: string }) {
	if (!threads.length && !o.chat) return html`<p class="empty">${o.empty ?? 'No threads yet.'}</p>`;
	const { chat } = o;
	return html`<ol class="${cls('list', !o.channels && 'no-chan')}">
	${chat && html`<li class="chat-row" id="chat-row">
		<span class="chat-ico">${icon('chat', 14)}</span>
		<a class="t" href="${chat.href}">${chat.active ? `${chat.active} ${chat.active === 1 ? 'person' : 'people'} recently active in chat` : 'No one recently active in chat'}</a>
		${!!chat.participants.length && html`<span class="faces">${faces(chat.participants, 18)}</span>`}
		${chat.lastActivityAt && html`<span class="sep" aria-hidden="true">·</span><a class="age" href="${chat.href}" title="${fullDate(chat.lastActivityAt)}">${age(chat.lastActivityAt)}</a>`}
	</li>`}
	${threads.map((t) => {
		const ch = o.channels?.get(t.channel);
		const isNew = !!o.unread && !!t.viewer?.hasUnread;
		return html`<li id="t-${spaceKey(t.space)}">
		<span class="marks">${isNew && html`<span class="dot" title="Unread"></span>`}${t.locked ? html`<span class="flag" title="Locked">${icon('lock', 13)}</span>` : t.closedAt && html`<span class="flag" title="Closed">✓</span>`}</span>
		<a class="${cls('t', o.unread && !isNew && 'read')}" href="${threadHref(t)}"><span class="tt">${t.name}</span></a>
		<span class="faces" title="${t.messageCount} posts">${faces(o.faces(t), 22)}</span>
		${o.channels && (ch ? html`<a class="chan" href="${channelHref(ch)}">${icon(channelIcon(ch), 13)}<span class="cn">${ch.name}</span></a>` : html`<span></span>`)}
		<a class="age" href="${threadHref(t)}" title="${fullDate(t.lastActivityAt)}">${age(t.lastActivityAt)}</a>
	</li>`;
	})}
</ol>`;
}
