import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { messages, signIns, startColibri, writes } from './colibri.ts';
import { browser, load } from './browser.ts';

const colibri = await startColibri();
await load();
after(() => colibri.close());

const ANA = signIns.did;
const DATASTAR = { 'datastar-request': 'true' };
const member = async () => {
	const b = browser();
	await b.signIn();
	return b;
};
const said = (text: string) => messages.some((m) => m.text === text);

beforeEach(() => { signIns.joined = true; signIns.did = ANA; signIns.ended = false; Object.assign(writes, { log: [], polyfill: true, refuse: 0 }); });

test('a reply is posted through the polyfill, and shows at once', async () => {
	const b = await member();
	await b.read('/t/thr/thread-thr');
	const res = await b.post('/t/thr/posts', { text: ' Hello <b>there</b> ', parent: 'at://x/m1' }, DATASTAR);
	assert.deepEqual(await res.json(), { _text: '', _reply: '', _error: '', _active: false });
	const { method, proxied, body } = writes.log[0];
	assert.equal(method, 'social.colibri.beta.polyfill.applyWrites');
	assert.ok(proxied);
	const { value, rkey } = body.writes[0];
	assert.match(rkey, /^[2-7a-z]{13}$/);
	assert.match(body.space, /thread\/thr$/);
	assert.equal(value.text, 'Hello <b>there</b>');
	assert.equal(value.parentUri, 'at://x/m1');
	assert.match(await b.read('/t/thr/thread-thr'), /Hello &lt;b&gt;there/);
});

test("without the polyfill it goes to the member's own server", async () => {
	writes.polyfill = false;
	const b = await member();
	await b.post('/c/open/messages', { text: 'To my own server' }, DATASTAR);
	const { method, proxied, body } = writes.log[0];
	assert.equal(method, 'com.atproto.space.createRecord');
	assert.equal(proxied, false);
	assert.equal(body.repo, signIns.did);
	assert.equal('parentUri' in body.record, false);
});

test('a new thread gets its first post, and opens', async () => {
	const b = await member();
	const res = await b.post('/c/open/threads', { title: 'Brand new', text: 'Its first post' }, DATASTAR);
	assert.match(await res.text(), /^location\.assign\("\/t\/new\d+\/brand-new"\)$/);
	assert.deepEqual(writes.log.map((w) => w.method.split('.').at(-1)), ['create', 'applyWrites']);
	assert.ok(said('Its first post'));
	assert.match(await b.read('/c/open/open'), /Brand new/);

	const count = writes.log.length;
	for (const title of ['', 'x'.repeat(129)]) {
		const no = await b.post('/c/open/threads', { title, text: 'x' }, DATASTAR);
		assert.match((await no.json())._error, /title/);
	}
	assert.equal(writes.log.length, count);
});

test('the form works without JavaScript', async () => {
	const b = await member();
	const res = await b.post('/t/thr/posts', { text: 'Plain form', parent: '' });
	assert.equal(res.status, 303);
	assert.equal(res.headers.get('location'), '/t/thr/thread-thr');
	assert.ok(said('Plain form'));
	assert.equal((await b.post('/t/thr/posts', { text: '  ' })).status, 400);
});

test('refusals say why, and nothing is posted', async () => {
	const why = async (b: ReturnType<typeof browser>, form: Record<string, string>, path = '/t/thr/posts') =>
		(await (await b.post(path, form, DATASTAR)).json())._error;
	const b = await member();
	assert.match(await why(browser(), { text: 'guest' }), /Sign in/);
	assert.match(await why(b, { text: 'x'.repeat(2049) }), /under 2048/);
	assert.match(await why(b, { text: 'x' }, '/t/nope/posts'), /isn't here/);
	assert.match(await why(b, { text: 'x' }, '/t/lck/posts'), /locked/);
	assert.equal((await b.post('/t/thr/posts', { text: 'x' }, { origin: 'https://evil.example' })).status, 403);
	assert.equal(writes.log.length, 0);
	writes.refuse = 403;
	assert.match(await why(b, { text: 'x' }), /permission/);
	writes.refuse = 0;
	signIns.tokens.clear();
	signIns.ended = true;
	assert.match(await why(b, { text: 'x' }), /sign-in has ended/);
	assert.equal(writes.log.length, 0);
});

test('the box is there only for those who can post', async () => {
	const b = await member();
	assert.match(await b.read('/t/thr/thread-thr'), /class="composer"/);
	assert.match(await b.read('/c/open/open/chat'), /class="composer inline"/);
	assert.match(await b.read('/c/open/open'), /New thread/);
	assert.match(await b.read('/t/lck/thread-lck'), /This thread is locked/);
	for (const path of ['/t/lck/thread-lck', '/c/other/other', '/c/other/other/chat']) assert.doesNotMatch(await b.read(path), /class="composer/, path);
	const guest = browser();
	for (const path of ['/t/thr/thread-thr', '/c/open/open', '/c/open/open/chat']) {
		const page = await guest.read(path);
		assert.doesNotMatch(page, /class="composer/, path);
		assert.match(page, /login\?returnTo=%2F[ct]%2F/, path);
	}
	signIns.joined = false;
	signIns.did = 'did:plc:bobbobbobbobbobbobbobbob';
	const bob = await member();
	assert.doesNotMatch(await bob.read('/t/thr/thread-thr'), /class="composer/);
	assert.match((await (await bob.post('/t/thr/posts', { text: 'x' }, DATASTAR)).json())._error, /Join/);
});
