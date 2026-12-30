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
import { stream, versionOf } from './lib/live.ts';
import { document, sidebar, type SidebarState } from './views/shell.ts';
import { someoneReads } from './warm.ts';
import { errorPage, pageAt, type Page } from './pages.ts';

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

app.get('/live/*', (c) => {
	const url = new URL(c.req.url);
	const path = url.pathname.slice('/live'.length);
	// Only what a page reads makes a new feed.
	const query = new URLSearchParams(['cursor', 'view'].flatMap((k) => url.searchParams.has(k) ? [[k, url.searchParams.get(k)!]] : []));
	const page = new URL(`${path}?${query}`, url.origin);
	return stream(page.pathname + page.search, seen(url), c.req.header('accept-encoding') ?? '', async () => (await pageAt(page, false)).main.text);
});

/** The version of the page the browser has, from the signals Datastar sends along. */
function seen(url: URL): string {
	try { return String(JSON.parse(url.searchParams.get('datastar') ?? '{}').v ?? ''); } catch { return ''; }
}

app.use(compress(), etag());

for (const [name, file] of files) app.get(`/${name}`, (c) => c.body(file.body, 200, {
	'content-type': file.type,
	'cache-control': c.req.query('v') === file.version ? 'public, max-age=31536000, immutable' : 'no-cache'
}));

async function sideState(c: Context, path: string, channel?: string): Promise<SidebarState | undefined> {
	if (!publicForum) return;
	const [community, sections] = await Promise.all([publicForum.getCommunity(), publicForum.getSections()]);
	return { community, sections, all: getCookie(c, SIDE_ALL) === '1', fold: parseFold(getCookie(c, FOLD)), host: new URL(c.req.url).host, path, channel };
}

app.get('/sidebar', async (c) => {
	if (!c.req.header('datastar-request')) return c.redirect('/', 303);
	const side = await sideState(c, localPath(c.req.query('returnTo')), c.req.query('channel'));
	return side ? c.html(sidebar(side).text) : c.body(null, 204);
});

// The "show all channels" switch flips a cookie. Without JavaScript the browser goes back to the page it came
// from; Datastar gets just the sidebar.
app.post('/sidebar', csrf(), async (c) => {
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
	const side = c.req.header('datastar-request') && await sideState(c, back, String(form.channel ?? ''));
	return side ? c.html(sidebar({ ...side, all, fold: parseFold(fold) }).text) : c.redirect(back, 303);
});

async function show(c: Context, page: Page, status = 200) {
	const url = new URL(c.req.url);
	const origin = c.req.header('x-forwarded-proto') === 'https' ? `https://${url.host}` : url.origin;
	const here = url.pathname + url.search;
	const side = await sideState(c, here, page.channel).catch(() => undefined);
	return c.html(document({
		title: page.title,
		description: page.description,
		canonical: page.canonical && origin + page.canonical,
		main: page.main,
		live: page.live ? { href: `/live${encodeURI(decodeURI(here))}`, version: versionOf(page.main.text) } : undefined,
		side,
		index: status < 400,
		assets
	}).text, status as 200);
}

app.get('*', async (c) => {
	someoneReads();
	return show(c, await pageAt(new URL(c.req.url)));
});

app.notFound((c) => show(c, errorPage(404, ''), 404) as Promise<Response>);

app.onError((e, c) => {
	if (e instanceof Redirect) return c.redirect(e.location, 301);
	if (e instanceof HTTPException) return e.getResponse();
	const status = isHttpError(e) ? e.status : 500;
	if (status >= 500) console.error(c.req.path, e);
	return show(c, errorPage(status, isHttpError(e) ? e.message : 'Something went wrong. Try again.'), status) as Promise<Response>;
});
