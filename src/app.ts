// The web server's routes: pages, their live streams, and the sidebar's switch.
import { readFileSync, readdirSync } from 'node:fs';
import { Hono, type Context } from 'hono';
import { compress } from 'hono/compress';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import { etag } from 'hono/etag';
import { HTTPException } from 'hono/http-exception';
import { Redirect, isHttpError } from './lib/http.ts';
import { publicForum } from './lib/forum.ts';
import { FOLD, SIDE_ALL, localPath, parseFold } from './lib/sidebar.ts';
import { endFeeds, reload, stream, versionOf } from './lib/live.ts';
import { document, sidebar, type SidebarState } from './views/shell.ts';
import { someoneReads } from './warm.ts';
import { errorPage, pageAt, signInPage, type Page } from './pages.ts';
import { guest, guestView, profileOf, viewerFor, viewerOf, type Viewer } from './viewer.ts';
import { FAILURES, documents, finishSignIn, forgetSession, isSessionInvalidError, sessionOf, signInEnabled, signOut, startSignIn } from './lib/auth.ts';

// The static files, held in memory and served at an address that changes with their content.
const TYPES: Record<string, string> = { css: 'text/css', js: 'text/javascript', txt: 'text/plain' };
const dir = new URL('../static/', import.meta.url);
const files = new Map(readdirSync(dir).map((name) => {
	const body = readFileSync(new URL(name, dir), 'utf8');
	return [name, { body, type: `${TYPES[name.split('.').at(-1)!]}; charset=utf-8`, version: versionOf(body) }];
}));
const assets = (name: string) => `/${name}?v=${files.get(name)!.version}`;

export const app = new Hono();

app.use(async (c, next) => {
	await next();
	const h = c.res.headers;
	h.set('x-content-type-options', 'nosniff');
	h.set('x-frame-options', 'DENY');
	h.set('content-security-policy', "frame-ancestors 'none'");
	h.set('referrer-policy', 'strict-origin-when-cross-origin');
	if (c.req.header('x-forwarded-proto') === 'https') h.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
	// The sidebar differs per visitor: never in a shared cache, always revalidated (the ETag keeps that cheap).
	if (!h.has('cache-control')) h.set('cache-control', 'private, no-cache');
});

app.get('/live/*', async (c) => {
	const url = new URL(c.req.url);
	const path = url.pathname.slice('/live'.length);
	// Only what a page reads makes a new feed.
	const query = new URLSearchParams(['cursor', 'view', 'sort'].flatMap((k) => url.searchParams.has(k) ? [[k, url.searchParams.get(k)!]] : []));
	const page = new URL(`${path}?${query}`, url.origin);
	// Guests on a page share its feed. A member sees their own version of it, so each session has its own.
	const session = await sessionOf(c);
	const signals = signalsOf(url);
	// The page was drawn for someone else: since then this browser signed in or out.
	if (signals.me !== undefined && signals.me !== meOf(session?.sessionId)) return reload();
	const render = async () => (await pageAt(page, session ? await viewerFor(session) : guest(), false)).main.text;
	return stream(`${session?.sessionId ?? 'guest'} ${page.pathname}${page.search}`, String(signals.v ?? ''), c.req.header('accept-encoding') ?? '', render);
});

/** What the browser has, from the signals Datastar sends along: the page's version, and who it was drawn for. */
function signalsOf(url: URL): { v?: unknown; me?: unknown } {
	try { return JSON.parse(url.searchParams.get('datastar') ?? '{}') ?? {}; } catch { return {}; }
}

/** Tells sessions apart without giving one away. */
const meOf = (sessionId?: string) => (sessionId ? versionOf(sessionId) : '');

app.use(compress(), etag());

// Forms only from this site. The host is compared and not the scheme, which a proxy in front may have changed.
const sameSite = csrf({ origin: (origin, c) => URL.parse(origin)?.host === new URL(c.req.url).host });

for (const [name, file] of files) app.get(`/${name}`, (c) => c.body(file.body, 200, {
	'content-type': file.type,
	'cache-control': c.req.query('v') === file.version ? 'public, max-age=31536000, immutable' : 'no-cache'
}));

async function sideState(c: Context, viewer: Viewer, path: string, channel?: string): Promise<SidebarState> {
	const { forum, member } = viewer;
	const [community, sections, profile] = await Promise.all([forum.getCommunity(), forum.getSections(), profileOf(viewer)]);
	return { community, sections, viewer: profile, joined: member?.joined, signInEnabled, all: getCookie(c, SIDE_ALL) === '1', fold: parseFold(getCookie(c, FOLD)), host: new URL(c.req.url).host, path, channel };
}

app.get('/sidebar', async (c) => {
	if (!c.req.header('datastar-request')) return c.redirect('/', 303);
	const side = await sideState(c, await viewerOf(c), localPath(c.req.query('returnTo')), c.req.query('channel'));
	return c.html(sidebar(side).text);
});

// The "show all channels" switch flips a cookie. Without JavaScript the browser goes back to the page it came
// from; Datastar gets just the sidebar.
app.post('/sidebar', sameSite, async (c) => {
	const form = await c.req.parseBody();
	const all = form.all === '1';
	const keep = { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'Lax' } as const;
	if (all) setCookie(c, SIDE_ALL, '1', keep);
	else deleteCookie(c, SIDE_ALL, { path: '/' });
	// My channels folds by itself while every channel shows, and opens again when they don't: forget any manual fold.
	const fold = (getCookie(c, FOLD) ?? '').split(',').filter((k) => k && k.slice(1) !== 'my').join(',');
	if (fold) setCookie(c, FOLD, fold, keep);
	else deleteCookie(c, FOLD, { path: '/' });

	const back = localPath(String(form.returnTo ?? ''));
	const side = c.req.header('datastar-request') && await sideState(c, await viewerOf(c), back, String(form.channel ?? ''));
	return side ? c.html(sidebar({ ...side, all, fold: parseFold(fold) }).text) : c.redirect(back, 303);
});

for (const [path, body] of Object.entries(documents)) app.get(path, (c) => c.json(body as object));

app.get('/login', async (c) => show(c, signInPage({
	returnTo: localPath(c.req.query('returnTo')), failure: FAILURES[c.req.query('error') ?? '']
}), await viewerOf(c)));

app.post('/login', sameSite, async (c) => {
	const form = await c.req.parseBody();
	const handle = String(form.handle ?? ''), returnTo = localPath(String(form.returnTo ?? ''));
	const started = await startSignIn(c, handle, returnTo);
	// Off-site on purpose: the member's own sign-in server, which the sign-in library found.
	if ('url' in started) return c.redirect(started.url, 303);
	return show(c, signInPage({ handle, returnTo, failure: started.failure }), await viewerOf(c), 400);
});

// Pages the browser fetched ahead were drawn for whoever was signed in then.
const forgetPrefetched = (c: Context) => c.header('clear-site-data', '"prefetchCache"');

app.get('/oauth/callback', async (c) => {
	forgetPrefetched(c);
	return c.redirect(await finishSignIn(c), 303);
});

app.get('/logout', (c) => c.redirect('/', 303));

app.post('/logout', sameSite, async (c) => {
	forgetPrefetched(c);
	const ended = await signOut(c);
	if (ended) endFeeds(`${ended} `);
	return c.redirect('/', 303);
});

async function show(c: Context, page: Page, viewer: Viewer, status = 200) {
	const url = new URL(c.req.url);
	const origin = c.req.header('x-forwarded-proto') === 'https' ? `https://${url.host}` : url.origin;
	const here = url.pathname + url.search;
	// If the member's own view can't be read, the sidebar shows the guests' one, still signed in, so they can sign out.
	const side = await sideState(c, viewer, here, page.channel).catch(() => sideState(c, { ...viewer, ...guest() }, here, page.channel)).catch(() => undefined);
	return c.html(document({
		title: page.title,
		description: page.description,
		canonical: page.canonical && origin + page.canonical,
		main: page.main,
		live: page.live ? { href: `/live${encodeURI(decodeURI(here))}`, version: versionOf(page.main.text) } : undefined,
		side,
		me: meOf(viewer.member?.sessionId),
		index: status < 400 && url.pathname !== '/login',
		assets
	}).text, status as 200);
}

app.get('*', async (c) => {
	someoneReads();
	const viewer = await viewerOf(c);
	return show(c, await pageAt(new URL(c.req.url), viewer), viewer);
});

app.onError(async (e, c) => {
	if (e instanceof Redirect) return c.redirect(e.location, 301);
	if (e instanceof HTTPException) return e.getResponse();
	// The session ended while it was in use: load the page again as a guest.
	if (isSessionInvalidError(e) && c.req.method === 'GET') {
		await forgetSession(c);
		const url = new URL(c.req.url);
		return c.redirect(localPath(url.pathname + url.search), 303);
	}
	const status = isHttpError(e) ? e.status : 500;
	if (status >= 500) console.error(c.req.path, e);
	const page = errorPage(status, isHttpError(e) ? e.message : 'Something went wrong. Try again.');
	// Without a reader account there is no forum to show around it.
	if (!publicForum) return c.html(document({ title: page.title, main: page.main, index: false, assets }).text, status as 503);
	return show(c, page, await viewerOf(c).catch(() => guestView(c)), status);
});
