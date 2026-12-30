// Keeps the busiest pages in the shared read cache, so a visitor never waits on a cold read from Colibri:
// once when the server starts, then every few minutes while anyone is reading. Without readers it goes quiet, so
// a host that puts idle services to sleep (Railway) can do so.
import { publicForum } from './lib/forum.ts';
import { channelHref, threadHref } from './lib/space.ts';
import { pageAt } from './pages.ts';
import { guest } from './viewer.ts';

const EVERY_MS = 5 * 60_000;

async function warm() {
	if (!publicForum) return;
	const started = Date.now();
	try {
		const [sections, latest] = await Promise.all([publicForum.getSections(), publicForum.listThreads({})]);
		const paths = [
			'/',
			...sections.flatMap((s) => s.channels).flatMap((c) => [channelHref(c), channelHref(c, true)]),
			// The threads on the front page are the ones most likely to be opened next.
			...latest.threads.slice(0, 10).map((t) => threadHref(t))
		];
		// A few at a time, so a warm round is never a burst on Colibri.
		for (let i = 0; i < paths.length; i += 4)
			await Promise.all(paths.slice(i, i + 4).map((p) => pageAt(new URL(p, 'http://localhost'), guest()).catch(() => {})));
		console.info(`cache warmed: ${paths.length} pages in ${Date.now() - started} ms`);
	} catch (e) {
		console.warn('cache warm failed', e instanceof Error ? e.message : e);
	}
}

let read = false;
/** Called for every page someone opens. */
export const someoneReads = () => { read = true; };

export function startWarming() {
	void warm();
	setInterval(() => {
		if (read) void warm();
		read = false;
	}, EVERY_MS).unref();
}
