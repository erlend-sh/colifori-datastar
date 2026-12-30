// What Datastar's attributes call by name: the few things that need a little more than an expression.

/** Remembers which sidebar categories are folded, in the cookie the server draws the sidebar from
 *  ("-key" folded, "+key" open). True when it changed; a <details> also fires `toggle` when it first appears. */
function saveFold(el) {
	if (el.open === (el.dataset.was === '1')) return false;
	el.dataset.was = el.open ? '1' : '0';
	const old = document.cookie.match(/(?:^|; )side-fold=([^;]*)/)?.[1] ?? '';
	const keys = decodeURIComponent(old).split(',').filter((k) => k && k.slice(1) !== el.dataset.key);
	keys.push((el.open ? '+' : '-') + el.dataset.key);
	document.cookie = `side-fold=${encodeURIComponent(keys.join(','))}; path=/; max-age=31536000; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
	return true;
}

/** Opens a chat at its newest message, and follows new ones while the reader is already near the end. */
function followChat(el) {
	const end = () => window.scrollTo({ top: document.documentElement.scrollHeight });
	if (!location.hash) end();
	let height = document.documentElement.scrollHeight;
	new ResizeObserver(() => {
		const near = window.innerHeight + window.scrollY > height - 200;
		height = document.documentElement.scrollHeight;
		if (near) end();
	}).observe(el);
}

// Pages are real page loads, so the channel list would jump back to its top on each: keep its place.
addEventListener('pagehide', () => {
	const list = document.getElementById('channels');
	if (list) sessionStorage.setItem('channels-top', list.scrollTop);
});
addEventListener('DOMContentLoaded', () => {
	const list = document.getElementById('channels');
	if (list) list.scrollTop = Number(sessionStorage.getItem('channels-top') ?? 0);
});
