// Live pages. An open page holds one stream to this server, and gets its <main> again whenever that changes;
// Datastar morphs the new HTML into the page. A page that ten people have open is one feed: it is rendered
// once every READ_CACHE_MS, from the shared read cache, and stops when the last of them leaves.
import { createHash } from 'node:crypto';
import { constants, createBrotliCompress, createGzip } from 'node:zlib';
import { PassThrough, Readable } from 'node:stream';
import { READ_CACHE_MS } from './env.ts';

export const versionOf = (text: string) => createHash('sha256').update(text).digest('base64url').slice(0, 12);

/** One Datastar event. Each line of a value needs its own `data:` line. */
export const event = (type: string, name: string, value: string) =>
	`event: ${type}\n${value.split(/\r\n|\r|\n/).map((l) => `data: ${name} ${l}`).join('\n')}\n\n`;

/** The page's new content, and its version, which the browser sends back when it reconnects. */
const patch = (html: string, version: string) =>
	event('datastar-patch-elements', 'elements', html) + event('datastar-patch-signals', 'signals', JSON.stringify({ v: version }));

/** Loads the whole page again, for when someone signed in or out in another tab. */
const RELOAD = event('datastar-patch-elements', 'selector', 'body')
	.replace(/\n\n$/, '\ndata: mode append\ndata: elements <script>location.reload()</script>\n\n');

export const reload = () => new Response(RELOAD, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } });

export interface Reader {
	/** The version this reader has on screen. */
	version: string;
	/** Takes an event, unless the connection is still busy with the last one. */
	send(text: string): boolean;
	close(): void;
}

export class Feed {
	readers = new Set<Reader>();
	#render: () => Promise<string>;
	#timer: ReturnType<typeof setInterval> | undefined;
	#busy = false;
	#every: number;

	constructor(render: () => Promise<string>, every: number) {
		this.#render = render;
		this.#every = every;
	}

	join(reader: Reader) {
		this.readers.add(reader);
		this.#timer ??= setInterval(() => this.tick(), this.#every);
		void this.tick();
	}

	leave(reader: Reader) {
		this.readers.delete(reader);
		if (this.readers.size) return;
		clearInterval(this.#timer);
		this.#timer = undefined;
	}

	/** Renders once, and sends the result to every reader who has something else on screen. */
	async tick() {
		if (this.#busy) return;
		this.#busy = true;
		try {
			const html = await this.#render();
			const version = versionOf(html);
			let text: string | undefined;
			for (const r of this.readers) {
				if (r.version === version) continue;
				if (r.send((text ??= patch(html, version)))) r.version = version;
			}
		} catch {
			// Colibri didn't answer, or the page is gone: the reader keeps what they have, and the next tick tries again.
		} finally {
			this.#busy = false;
		}
	}
}

const feeds = new Map<string, Feed>();

/** Ends the streams whose key starts like this, and has their pages load again. */
export function endFeeds(prefix: string) {
	for (const [key, feed] of feeds) if (key.startsWith(prefix)) for (const r of [...feed.readers]) r.close();
}

/** Checks a page and those below it for changes now, for everyone who has them open. */
export function nudge(path: string) {
	for (const [key, feed] of feeds) if (key.slice(key.indexOf(' ') + 1).startsWith(path)) void feed.tick();
}

/** Opens a stream of a page. `key` names the feed: the same key must always render the same page. */
export function stream(key: string, version: string, accept: string, render: () => Promise<string>): Response {
	let feed = feeds.get(key);
	if (!feed) feeds.set(key, (feed = new Feed(render, READ_CACHE_MS)));

	// One compressor for the whole stream, so a page sent again costs about as much as what changed in it.
	const encoding = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : undefined;
	const out = encoding === 'br' ? createBrotliCompress({ params: { [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_LGWIN]: 20 } })
		: encoding === 'gzip' ? createGzip() : new PassThrough();
	const write = (text: string) => {
		out.write(text);
		if (!(out instanceof PassThrough)) out.flush();
	};

	const reader: Reader = {
		version,
		send(text) {
			if (out.destroyed || out.writableNeedDrain) return false;
			write(text);
			return true;
		},
		close() {
			write(RELOAD);
			out.end();
		}
	};
	// A comment now opens the response, and one now and then keeps proxies from closing a quiet stream.
	write(':\n\n');
	const beat = setInterval(() => { if (!out.writableNeedDrain) write(':\n\n'); }, 25_000);
	out.on('error', () => {});
	out.on('close', () => {
		clearInterval(beat);
		feed.leave(reader);
		if (!feed.readers.size && feeds.get(key) === feed) feeds.delete(key);
	});
	feed.join(reader);

	return new Response(Readable.toWeb(out) as ReadableStream, {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-store',
			'x-accel-buffering': 'no',
			...(encoding && { 'content-encoding': encoding })
		}
	});
}
