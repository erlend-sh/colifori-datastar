// The document around a page: the sidebar, the content card and the right strip.
import { cls, html, type Html } from '../lib/html.ts';
import { icon } from './icon.ts';
import { COMPOSER } from './composer.ts';
import { avatar, channelIcon, search } from './parts.ts';
import { displayName } from '../lib/names.ts';
import { channelHref, spaceKey } from '../lib/space.ts';
import { MY_CHANNELS } from '../lib/env.ts';
import type { Section } from '../lib/forum.ts';
import type { ChannelView, CommunityView, ProfileView } from '../lib/types.ts';

export interface SidebarState {
	community: CommunityView;
	sections: Section[];
	/** Every channel, not only mine. */
	all: boolean;
	fold: Record<string, boolean>;
	host: string;
	/** The page it stands beside: its address, and the channel it belongs to. */
	path: string;
	channel?: string;
	signInEnabled: boolean;
	/** The signed-in member. */
	viewer?: ProfileView;
	/** Whether they have joined the community on Colibri. */
	joined?: boolean;
}

/** The box at the sidebar's foot: who you are here. */
function me({ viewer, signInEnabled, path }: SidebarState) {
	if (viewer) return html`<a class="me-link" href="/u/${viewer.handle}">${avatar(viewer, 32)}<span class="who"><b>${displayName(viewer)}</b><span>@${viewer.handle}</span></span></a>
		<form method="POST" action="/logout"><button class="btn ghost small">Sign out</button></form>`;
	if (signInEnabled) return html`<a class="btn primary signin" href="/login?returnTo=${encodeURIComponent(path.startsWith("/login") ? "/" : path)}">Sign in</a>`;
	return html`<span class="who"><span>Reading as a guest</span></span>`;
}

/** The sidebar: My channels by default, the rest behind "show all" or the switch beside My channels. */
export function sidebar(s: SidebarState) {
	const every = s.sections.flatMap((x) => x.channels);
	const mine = MY_CHANNELS.map((k) => every.find((c) => spaceKey(c.space) === k)).filter((c) => !!c);
	const showAll = s.all || !mine.length;
	// Every category folds; My channels starts folded while every channel shows.
	const isOpen = (k: string) => s.fold[k] ?? !(k === 'my' && showAll);
	const sections = !showAll ? [] : s.sections
		.map((x) => ({ ...x, channels: isOpen('my') ? x.channels.filter((c) => !mine.includes(c)) : x.channels }))
		.filter((x) => x.channels.length);
	// The channel you're in stays visible even when it isn't one of yours.
	const stray = showAll ? undefined : every.find((c) => spaceKey(c.space) === s.channel && !mine.includes(c));

	const item = (c: ChannelView) => html`<a class="${cls('nav-item', spaceKey(c.space) === s.channel && 'on')}" href="${channelHref(c)}"><span class="ico">${icon(channelIcon(c))}</span><span class="lbl">${c.name}</span></a>`;
	// Folding My channels while every channel shows moves its channels in or out of their categories: draw it again.
	const redraw = `/sidebar?${new URLSearchParams({ returnTo: s.path, channel: s.channel ?? '' })}`;
	const folding = (k: string, name: string, channels: ChannelView[]) => html`<details${isOpen(k) && html` open`} data-key="${k}" data-was="${isOpen(k) ? 1 : 0}" data-redraw="${redraw}"
		data-on:toggle="saveFold(el)${k === 'my' && showAll && ' && @get(el.dataset.redraw)'}">
		<summary class="sec">${name} <span class="arr"></span></summary>
		${channels.map(item)}
	</details>`;
	// A plain form, so it works without JavaScript; with it, only the sidebar is swapped.
	const allForm = (button: Html) => html`<form method="POST" action="/sidebar" data-on:submit="@post('/sidebar', { contentType: 'form' })">
		<input type="hidden" name="all" value="${showAll ? 0 : 1}"><input type="hidden" name="returnTo" value="${s.path}"><input type="hidden" name="channel" value="${s.channel}">
		${button}
	</form>`;
	const switchLabel = showAll ? 'Show only my channels' : 'Show all channels';

	return html`<aside id="sidebar" data-class:open="$_drawer">
	<a class="side-head" href="/">
		${s.community.picture ? html`<img class="logo" src="${s.community.picture}" alt="">` : html`<span class="logo" aria-hidden="true">${s.community.name.slice(0, 1)}</span>`}
		<span class="forum"><b>${s.community.name}</b><small>${s.host}</small></span>
	</a>
	<nav aria-label="Channels" id="channels">
		<a class="${cls('nav-item', s.path.split('?')[0] === '/' && 'on')}" href="/"><span class="ico">${icon('home')}</span><span class="lbl">Index</span></a>
		${!!mine.length && html`<div class="cat">
			${folding('my', 'My channels', mine)}
			${every.length > mine.length && html`<span class="sw-at">${allForm(html`<button class="${cls('sw', showAll && 'on')}" role="switch" aria-checked="${String(showAll)}" aria-label="${switchLabel}" title="${switchLabel}"></button>`)}</span>`}
		</div>`}
		${stray && item(stray)}
		${sections.map((x) => x.name ? folding(x.key, x.name, x.channels) : html`<div class="gap"></div>${x.channels.map(item)}`)}
		${!!mine.length && every.length > mine.length && allForm(html`<button class="side-all">${showAll ? 'show fewer' : `show all ${every.length} channels`}</button>`)}
	</nav>
	<div class="me">${me(s)}</div>
	${s.viewer && !s.joined && html`<p class="side-note">You haven't joined this community on Colibri yet, so you see what guests see. <a href="https://colibri.social/app/c/${s.community.did}/">Join it there</a>.</p>`}
	<a class="privacy-link narrow" href="/privacy">Privacy</a>
</aside>`;
}

export interface DocumentOptions {
	title: string;
	description?: string;
	canonical?: string;
	main: Html;
	/** The address of the page's live stream, and the version of `main` it starts from. */
	live?: { href: string; version: string };
	/** Who it is drawn for: a mark of the session, or empty for a guest. */
	me?: string;
	/** Left out when the community can't be read. */
	side?: SidebarState;
	index: boolean;
	assets: (file: string) => string;
}

export const document = (o: DocumentOptions) => html`<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<title>${o.title}</title>
	<meta name="robots" content="${o.index ? 'index, follow' : 'noindex, follow'}">
	${o.description && html`<meta name="description" content="${o.description}">`}
	<meta property="og:title" content="${o.title}">
	${o.canonical && html`<link rel="canonical" href="${o.canonical}">`}
	${o.side?.community.picture && html`<link rel="icon" href="${o.side.community.picture}">`}
	<link rel="stylesheet" href="${o.assets('app.css')}">
	<script src="${o.assets('page.js')}"></script>
	<script type="module" src="${o.assets('rail.js')}"></script>
	<script type="module" src="${o.assets('datastar.js')}"></script>
	<script type="speculationrules">{"prefetch":[{"where":{"href_matches":"/*"},"eagerness":"moderate"}]}</script>
</head>
<body data-signals="${JSON.stringify({ v: o.live?.version ?? '', me: o.me ?? '', _drawer: false, _copied: false, _focused: '', _picked: '', _writing: false, ...COMPOSER })}">
	<a class="skip" href="#main">Skip to content</a>
	<div class="shell">
		${o.side ? sidebar(o.side) : html`<aside></aside>`}
		<button class="scrim" aria-label="Close channels" data-show="$_drawer" style="display: none" data-on:click="$_drawer = false"></button>
		${o.main}
		<div class="strip">${search('Search')}</div>
		<a class="privacy-link wide" href="/privacy">Privacy</a>
	</div>
	${o.live && html`<div hidden data-href="${o.live.href}" data-init="@get(el.dataset.href, { retryMaxCount: Infinity })"></div>`}
</body>
</html>`;

/** The content card. A live page sends this element again when it changes. */
export const card = (content: unknown) => html`<main id="main" tabindex="-1">${content}</main>`;
