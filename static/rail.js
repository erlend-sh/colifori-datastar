// <post-rail>: the rail in the grey strip right of a thread or a chat. A grey map of the posts on the page, one
// segment per run of posts by one person (the posts that read as one, see src/lib/grouping.ts), sized by a crude
// guess at its length. Runs with a post fully on screen are lit; the run of the post last hovered or clicked is
// marked, and that post numbered. Dates and the position appear on hover.
//
// It measures the screen, which only the browser can, so it is a custom element rather than HTML from the server.
// Datastar feeds it through attributes: `data` is the posts as JSON, morphed in by the live stream, and `focused`
// is the id of the post last hovered. It answers with two events: `pick`, the post to mark in the page, and
// `focus-post`, when a segment is clicked. Its own markup is in a shadow root, out of the morph's reach.

/**
 * Lays out the timeline's segments, one per run of posts, each `weights[i]` steps of 12px tall before scaling.
 * A short thread keeps a short track (segments grow at most `grow` times), a long one squeezes to fit `max`.
 * Past 40 segments the track splits into even columns side by side, up to four, so it never grows taller
 * than `max`.
 */
function railLayout(weights, max, grow = 1.5) {
	const UNIT = 12, STEP = 10, PER = 40, COLS = 4;
	const n = weights.length;
	if (!n) return { segs: [], trackH: 0, cols: 1 };
	const per = Math.ceil(n / Math.min(COLS, Math.ceil(n / PER)));
	const cols = [];
	for (let i = 0; i < n; i += per) cols.push(weights.slice(i, i + per).map((w, j) => ({ w, i: i + j })));
	// Each column's gap and smallest height, shrunk only if a full column wouldn't fit otherwise,
	// and the scale that fits it, with segments at the minimum held there.
	const fit = cols.map((c) => {
		const k = c.length;
		let gap = 3, minH = 2;
		if (k * minH + (k - 1) * gap > max) gap = 1;
		if (k * minH + (k - 1) * gap > max) minH = Math.max(0.5, (max - (k - 1) * gap) / k);
		const room = max - (k - 1) * gap;
		let s = room / (c.reduce((a, x) => a + x.w, 0) * UNIT);
		for (let pass = 0; pass < 4; pass++) {
			const small = c.filter((x) => x.w * UNIT * s < minH).length;
			const rest = c.reduce((a, x) => a + (x.w * UNIT * s < minH ? 0 : x.w), 0);
			if (!small || !rest) break;
			s = Math.max(0, room - small * minH) / (rest * UNIT);
		}
		return { gap, minH, s };
	});
	const scale = Math.min(grow, ...fit.map((f) => f.s));
	const segs = [];
	let trackH = 0;
	cols.forEach((c, ci) => {
		let top = 0;
		const { gap, minH } = fit[ci];
		for (const x of c) {
			const h = Math.max(minH, x.w * UNIT * scale);
			segs.push({ i: x.i, left: ci * STEP, top, h });
			top += h + gap;
		}
		trackH = Math.max(trackH, top - gap);
	});
	return { segs, trackH, cols: cols.length };
}

const CSS = `
	* { box-sizing: border-box; }
	a { color: inherit; text-decoration: none; }
	/* In the grey strip (inside Side), under its search, towards the strip's left. */
	.rail { padding: 18px 0 0 4px; font-size: 13px; color: var(--muted); }
	.col { width: max-content; display: flex; flex-direction: column; align-items: flex-start; }
	/* Dates beside the top and bottom of the track, shown on hover; none of the labels show under five posts. */
	.when { position: absolute; left: calc(16px + (var(--cols, 1) - 1) * 10px); white-space: nowrap; line-height: 1.3; opacity: 0; transition: opacity .15s; }
	.when.from { top: -3px; }
	.when.to { bottom: -3px; }
	.few .when, .few .pos { display: none; }
	.rail.scrolling .when, .rail.scrolling .pos { opacity: .45; }
	.rail:hover .when, .rail:focus-within .when { opacity: 1; }
	a.when:hover { color: var(--text); }
	/* The track's centre and the avatars below it sit on the search icon's centre, 17px into the strip's content. */
	.track { position: relative; width: 6px; margin: 10px 0 10px 10px; }
	.seg { position: absolute; left: 0; width: 6px; border-radius: 3px; background: color-mix(in srgb, var(--muted) 28%, transparent); transition: background-color .15s; }
	.seg:hover { background: color-mix(in srgb, var(--muted) 60%, transparent); }
	.seg.on { background: var(--muted); }
	.seg.focus { margin-left: -1px; width: 8px; background: var(--text-2); }
	.pos { position: absolute; left: calc(16px + (var(--cols, 1) - 1) * 10px); color: var(--text); font-weight: 600; line-height: 1.3; text-align: left; font-variant-numeric: tabular-nums; white-space: nowrap; opacity: 0; transition: opacity .15s; pointer-events: none; }
	.pos small { display: block; font-weight: 400; font-size: 12px; line-height: 1.2; color: var(--muted); }
	.rail:hover .pos, .rail:focus-within .pos { opacity: 1; }
`;

const el = (tag, props = {}, style = {}) => {
	const e = Object.assign(document.createElement(tag), props);
	Object.assign(e.style, style);
	return e;
};

customElements.define('post-rail', class extends HTMLElement {
	static observedAttributes = ['data', 'focused'];
	#posts = [];
	#runOf = [];
	#lit = [];
	#picked;
	#stop;

	constructor() {
		super();
		this.attachShadow({ mode: 'open' }).innerHTML = `<style>${CSS}</style><aside class="rail" aria-label="Timeline"><div class="col"><div class="track"></div></div></aside>`;
		this.rail = this.shadowRoot.querySelector('.rail');
		this.track = this.shadowRoot.querySelector('.track');
	}

	connectedCallback() {
		this.#stop = new AbortController();
		const on = { passive: true, signal: this.#stop.signal };
		let still;
		addEventListener('scroll', () => {
			this.#look();
			// While the page scrolls, the times and position show dimmed, and fade once it stops.
			this.rail.classList.add('scrolling');
			clearTimeout(still);
			still = setTimeout(() => this.rail.classList.remove('scrolling'), 900);
		}, on);
		addEventListener('resize', () => this.#draw(), on);
		// The context below it can change height by itself.
		const sizes = new ResizeObserver(() => this.#draw());
		if (this.nextElementSibling) sizes.observe(this.nextElementSibling);
		on.signal.addEventListener('abort', () => sizes.disconnect());
		this.#draw();
	}

	disconnectedCallback() {
		this.#stop?.abort();
	}

	attributeChangedCallback(name) {
		if (!this.isConnected) return;
		if (name === 'data') return this.#draw();
		// Also set once when Datastar starts, which may be after the first pick: say it again.
		this.#picked = undefined;
		this.#mark();
	}

	/** Lays the segments out again. */
	#draw() {
		const { posts, total, from, to } = JSON.parse(this.getAttribute('data'));
		this.#posts = posts;
		this.total = total;
		let run = -1;
		this.#runOf = posts.map((p, i) => (i === 0 || !p.joined ? ++run : run));
		const runs = [];
		posts.forEach((p, i) => {
			if (this.#runOf[i] === runs.length) runs.push({ id: p.id, first: i, len: 0 });
			runs.at(-1).len += p.len;
		});
		// The track fits about 3/5 down the screen, and leaves room for what sits below it in the strip.
		const side = this.closest('.side');
		const below = (this.nextElementSibling?.offsetHeight ?? 0) + parseFloat(getComputedStyle(side).paddingBottom) + 40 + 38;
		const max = Math.max(120, Math.min(Math.round(innerHeight * 0.6 - 95), side.clientHeight - below));
		const { segs, trackH, cols } = railLayout(runs.map((r) => Math.min(6, Math.max(1, Math.ceil(r.len / 100)))), max);

		this.rail.classList.toggle('few', posts.length < 5);
		this.track.style.height = `${trackH}px`;
		this.track.style.setProperty('--cols', cols);
		const label = (end, cls) => end && el(end.href ? 'a' : 'span', { className: `when ${cls}`, textContent: end.label, title: end.title ?? '', ...(end.href && { href: end.href }) });
		this.from = label(from, 'from');
		this.to = label(to, 'to');
		this.segs = segs.map((s) => {
			const { id, first } = runs[s.i];
			const a = el('a', { className: 'seg', href: `#${id}`, ariaLabel: `Post ${first + 1}` }, { top: `${s.top}px`, left: `${s.left}px`, height: `${s.h}px` });
			a.addEventListener('click', () => this.#say('focus-post', id));
			return a;
		});
		this.pos = el('span', { className: 'pos' });
		this.track.replaceChildren(...[this.from, this.to, ...this.segs, posts.length && this.pos].filter(Boolean));
		this.#picked = undefined;
		this.#look();
	}

	/** Finds the posts on screen: whole ones below the sticky header, or one so tall that it covers the middle. */
	#look() {
		const top = document.querySelector('.top')?.getBoundingClientRect().bottom ?? 0;
		const mid = (top + innerHeight) / 2;
		const rects = this.#posts.map((p) => document.getElementById(p.id)?.getBoundingClientRect());
		const where = (test) => rects.flatMap((r, i) => (r && test(r) ? [i] : []));
		this.#lit = where((r) => r.top >= top - 1 && r.bottom <= innerHeight + 1);
		if (!this.#lit.length) this.#lit = where((r) => r.top <= mid && r.bottom >= mid);
		const runs = new Set(this.#lit.map((i) => this.#runOf[i]));
		this.segs.forEach((s, i) => s.classList.toggle('on', runs.has(i)));
		this.#mark();
	}

	/** Marks the picked post: the one last hovered or clicked, or before that the first on screen. */
	#mark() {
		const focused = this.getAttribute('focused');
		const at = focused ? this.#posts.findIndex((p) => p.id === focused) : -1;
		const i = at >= 0 ? at : (this.#lit[0] ?? 0);
		if (i === this.#picked || !this.#posts.length) return;
		this.#picked = i;
		const run = this.#runOf[i];
		this.segs.forEach((s, j) => s.classList.toggle('focus', j === run));
		this.pos.replaceChildren(`${i + 1} / ${this.total}`, el('small', { textContent: 'posts' }));
		// The position label follows its segment but never covers the dates at the track's ends.
		const seg = this.segs[run];
		let top = seg.offsetTop + seg.offsetHeight / 2 - 9;
		if (this.to) top = Math.min(top, this.track.offsetHeight + 3 - this.to.offsetHeight - this.pos.offsetHeight - 2);
		if (this.from) top = Math.max(top, -3 + this.from.offsetHeight + 2);
		this.pos.style.top = `${top}px`;
		this.#say('pick', this.#posts[i].id);
	}

	#say(type, detail) {
		this.dispatchEvent(new CustomEvent(type, { detail }));
	}
});
