import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { startColibri, signIns } from './colibri.ts';

const colibri = await startColibri();
const { app } = await import('../src/app.ts');
after(() => colibri.close());

const ANA = signIns.did;
const issuer = process.env.PLC_URL!;

/** A browser: keeps cookies between requests, and doesn't follow redirects. */
function browser() {
	const jar = new Map<string, string>();
	return {
		jar,
		async open(path: string, init: RequestInit = {}) {
			const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
			const res = await app.request(path, { ...init, headers: { ...init.headers, cookie } });
			for (const c of res.headers.getSetCookie()) {
				const [, name, value] = c.match(/^([^=]+)=([^;]*)/)!;
				if (/max-age=0/i.test(c)) jar.delete(name);
				else jar.set(name, value);
			}
			return res;
		},
		post(path: string, form: Record<string, string>, headers = {}) {
			return this.open(path, { method: 'POST', body: new URLSearchParams(form), headers: { origin: 'http://localhost', ...headers } });
		},
		/** Starts signing in, and returns the state the sign-in server would send back. */
		async start(returnTo = '/') {
			const res = await this.post('/login', { handle: signIns.did, returnTo });
			assert.equal(res.status, 303, await res.clone().text());
			const to = new URL(res.headers.get('location')!);
			assert.equal(to.origin + to.pathname, `${issuer}/authorize`);
			return this.jar.get('sign-in')!;
		},
		async finish(state: string, params: Record<string, string> = { code: 'ok' }) {
			return this.open(`/oauth/callback?${new URLSearchParams({ state, iss: issuer, ...params })}`);
		},
		async signIn(returnTo?: string) {
			return this.finish(await this.start(returnTo));
		},
		async read(path = '/') {
			return (await this.open(path)).text();
		}
	};
}

beforeEach(() => { signIns.did = ANA; signIns.joined = true; signIns.ended = false; });

test('a member signs in, reads as themselves, and signs out', async () => {
	const b = browser();
	const back = await b.signIn('/c/open/open');
	assert.equal(back.headers.get('location'), '/c/open/open');
	const cookie = back.headers.getSetCookie().find((c) => c.startsWith('session='))!;
	assert.match(cookie, /HttpOnly/i);
	assert.match(cookie, /SameSite=Lax/i);
	assert.doesNotMatch(cookie, /token/);

	const page = await b.read();
	assert.match(page, /Sign out/);
	assert.match(page, /Thread hid/, 'members see their private channels');
	assert.match(page, /title="Unread"/);
	assert.match(await b.read('/?sort=unread'), /Thread hid/);
	assert.doesNotMatch(await b.read('/?sort=unread'), /Thread thr/);

	const guest = await browser().read();
	assert.match(guest, /Sign in/);
	assert.doesNotMatch(guest, /Thread hid/, "a member's view never reaches a guest");

	const old = new Map(b.jar);
	assert.equal((await b.post('/logout', {})).status, 303);
	assert.equal(signIns.revoked.length, 1, 'the tokens are revoked at the sign-in server');
	assert.doesNotMatch(await b.read(), /Thread hid|Sign out/);
	for (const [k, v] of old) b.jar.set(k, v);
	assert.doesNotMatch(await b.read(), /Thread hid|Sign out/, 'a copied cookie is worth nothing after signing out');
});

test('live pages are per member, and end on signing out', async () => {
	const b = browser();
	await b.signIn();
	const member = (await b.open('/live/')).body!.getReader();
	const guest = (await browser().open('/live/')).body!.getReader();
	const all = async (r: typeof member, ms: number) => {
		let text = '';
		const stop = setTimeout(() => r.cancel(), ms);
		for (;;) {
			const { value, done } = await r.read();
			if (done) break;
			text += new TextDecoder().decode(value);
		}
		clearTimeout(stop);
		return text;
	};
	const reading = all(member, 3000), reading2 = all(guest, 400);
	await new Promise((ok) => setTimeout(ok, 300));
	const started = Date.now();
	await b.post('/logout', {});
	const got = await reading;
	assert.match(got, /Thread hid/);
	assert.match(got, /location\.reload/, 'an open tab loads again');
	assert.ok(Date.now() - started < 1000, 'the stream ended with the session');
	assert.doesNotMatch(await reading2, /Thread hid/);
});

test('a page drawn for someone else loads again', async () => {
	const b = browser();
	const live = async () => (await b.open(`/live/?datastar=${encodeURIComponent('{"me":""}')}`)).body!.getReader();
	const first = async (r: Awaited<ReturnType<typeof live>>) => {
		const { value } = await r.read();
		await r.cancel();
		return new TextDecoder().decode(value);
	};
	assert.doesNotMatch(await first(await live()), /reload/);
	await b.signIn();
	assert.match(await first(await live()), /reload/);
});

test('an answer is only taken by the browser that asked', async () => {
	const victim = browser(), attacker = browser();
	const state = await attacker.start();
	assert.match((await victim.finish(state)).headers.get('location')!, /error=failed/);
	await victim.start();
	assert.match((await victim.finish(state)).headers.get('location')!, /error=failed/);
	assert.equal(victim.jar.has('session'), false);
});

test('a wrong, repeated or refused answer signs nobody in', async () => {
	const b = browser();
	let state = await b.start();
	assert.match((await b.finish(state, { code: 'ok', iss: 'https://evil.example' })).headers.get('location')!, /error=failed/);
	state = await b.start();
	assert.equal((await b.finish(state, { error: 'access_denied' })).headers.get('location'), '/login?error=denied');
	assert.match(await b.read('/login?error=denied'), /Sign-in was cancelled/);
	state = await b.start();
	signIns.did = 'did:plc:someoneelsesomeoneelsexx';
	assert.match((await b.finish(state)).headers.get('location')!, /error=failed/, 'the account must be the one named');
	signIns.did = ANA;
	assert.equal(b.jar.has('session'), false);
	state = await b.start();
	await b.finish(state);
	const again = browser();
	again.jar.set('sign-in', state);
	assert.match((await again.finish(state)).headers.get('location')!, /error=failed/, 'an answer works once');
});

test('a forged or altered cookie is a guest', async () => {
	const b = browser();
	await b.signIn();
	const real = b.jar.get('session')!;
	b.jar.set('session', real.split('.')[0]);
	assert.doesNotMatch(await b.read(), /Sign out/);
	b.jar.set('session', `x${real}`);
	assert.doesNotMatch(await b.read(), /Sign out/);
	b.jar.set('session', real);
	assert.match(await b.read(), /Sign out/);
});

test('forms from other sites are refused, and nobody is sent off-site', async () => {
	const b = browser();
	const evil = { origin: 'https://evil.example' };
	assert.equal((await b.post('/login', { handle: ANA }, evil)).status, 403);
	assert.equal((await b.post('/logout', {}, evil)).status, 403);
	assert.equal((await b.signIn('https://evil.example/')).headers.get('location'), '/');
	assert.equal((await b.signIn('//evil.example/')).headers.get('location'), '/');
});

test('a bad handle gets an answer, not an error', async () => {
	const res = await browser().post('/login', { handle: 'nope"><b>' });
	assert.equal(res.status, 400);
	const page = await res.text();
	assert.match(page, /Enter your full handle/);
	assert.match(page, /value="nope&quot;&gt;&lt;b&gt;"/);
});

test('a session that ended elsewhere becomes a guest', async () => {
	const b = browser();
	await b.signIn();
	assert.match(await b.read(), /Sign out/);
	signIns.tokens.clear();
	signIns.ended = true;
	// The first page may still come from the cache; once Colibri refuses, the cookie goes.
	for (let i = 0; i < 6 && b.jar.has('session'); i++) {
		await new Promise((ok) => setTimeout(ok, 700));
		await b.read(`/?view=categories&try=${i}`);
	}
	assert.equal(b.jar.has('session'), false);
	assert.match(await b.read(), /Sign in/);
});

test("someone who hasn't joined the community reads what guests read", async () => {
	signIns.joined = false;
	signIns.did = 'did:plc:bobbobbobbobbobbobbobbob';
	const b = browser();
	await b.signIn();
	const page = await b.read();
	assert.match(page, /Sign out/);
	assert.match(page, /haven't joined this community/);
	assert.match(page, /Thread thr/);
	assert.doesNotMatch(page, /Thread hid/);
});

test('sign-in only reaches public servers', async () => {
	const { isPublic, publicFetch } = await import('../src/lib/public-fetch.ts');
	for (const a of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.1.1', '100.64.0.1', '::1', 'fd12::1', 'fe80::1', '::ffff:10.0.0.1', '2002:7f00:1::'])
		assert.equal(isPublic(a), false, a);
	for (const a of ['1.1.1.1', '2606:4700::1111']) assert.equal(isPublic(a), true, a);
	for (const url of ['http://example.com/', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/']) await assert.rejects(publicFetch(url), url);
});
