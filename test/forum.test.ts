import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { message, messages, startColibri } from './colibri.ts';

const colibri = await startColibri();
const { app } = await import('../src/app.ts');
after(() => colibri.close());

const get = (path: string, headers = {}) => app.request(path, { headers });
const text = async (path: string) => (await get(path)).text();

test('a thread is readable without JavaScript, and what people write is escaped', async () => {
	messages.push(message('m2', `<img src=x onerror=alert(1)> https://example.com/?a="b"`));
	const page = await text('/t/thr/thread-thr');
	assert.match(page, /First post/);
	assert.match(page, /&lt;img src=x onerror=alert\(1\)&gt; <a href="https:\/\/example\.com\/\?a=&quot;b"/);
	assert.doesNotMatch(page, /<img src=x/);
});

test('an address cannot put code into the page', async () => {
	const page = await text("/?x=',window.pwned=1,'");
	assert.match(page, /window\.pwned/, 'the address is on the page');
	// Attributes that Datastar runs, all but the ones that only hold data.
	for (const [, name, value] of page.matchAll(/ (data-(?:init|on|class|attr|show|text|bind|signals)[^=]*)="([^"]*)"/g))
		assert.doesNotMatch(value, /pwned/, name);
	assert.equal((await get('/?x=%E0%A4%A')).status, 200);
});

test('an old slug redirects to the current address', async () => {
	const res = await get('/t/thr/old?cursor=1');
	assert.equal(res.status, 301);
	assert.equal(res.headers.get('location'), '/t/thr/thread-thr?cursor=1');
});

test('nothing private reaches a page or a stream', async () => {
	assert.doesNotMatch(await text('/'), /Thread (hid|stf)|secret|staff/);
	for (const path of ['/t/hid/thread-hid', '/t/stf/thread-stf', '/c/secret/secret', '/c/secret/secret/chat', '/c/staff/staff'])
		assert.equal((await get(path)).status, 404, path);
	const body = (await get('/live/t/hid/thread-hid')).body!.getReader();
	const first = await body.read();
	assert.equal(new TextDecoder().decode(first.value), ':\n\n');
	const next = await Promise.race([body.read().then(() => 'sent'), new Promise((ok) => setTimeout(ok, 300, 'quiet'))]);
	assert.equal(next, 'quiet');
	await body.cancel();
});

test('an open page is sent again only when it changes', async () => {
	const v = (await text('/t/thr/thread-thr')).match(/&quot;v&quot;:&quot;([^&]+)&quot;/)![1];
	const res = await get(`/live/t/thr/thread-thr?datastar=${encodeURIComponent(JSON.stringify({ v }))}`);
	assert.equal(res.headers.get('content-type'), 'text/event-stream');
	const body = res.body!.getReader();
	let got = '';
	const reading = (async () => {
		for (;;) {
			const { value, done } = await body.read();
			if (done) return;
			got += new TextDecoder().decode(value);
		}
	})();
	await new Promise((ok) => setTimeout(ok, 300));
	assert.equal(got, ':\n\n', 'nothing changed, so nothing is sent');
	messages.push(message('m3', 'line one\nevent: fake'));
	await new Promise((ok) => setTimeout(ok, 400));
	assert.equal(got.match(/^event: datastar-patch-elements$/gm)?.length, 1);
	assert.match(got, /^data: elements event: fake/m, 'a line break in a message cannot start an event of its own');
	await body.cancel();
	await reading;
});

test('the sidebar switch works as a plain form, and as a Datastar request', async () => {
	const post = (headers = {}) => app.request('/sidebar', {
		method: 'POST', body: new URLSearchParams({ all: '1', returnTo: '//evil.example' }), headers: { origin: 'http://localhost', ...headers }
	});
	const plain = await post();
	assert.equal(plain.status, 303);
	assert.equal(plain.headers.get('location'), '/');
	assert.match(plain.headers.get('set-cookie')!, /side-all=1/);
	const swapped = await post({ 'datastar-request': 'true' });
	assert.match(await swapped.text(), /^<aside id="sidebar"/);
	assert.equal((await post({ origin: 'https://evil.example' })).status, 403);
});
