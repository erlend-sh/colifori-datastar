// HTML templates. html`…` escapes every value put into it, except HTML made by html`` or raw() itself.
// That makes a value safe as text and in a plain attribute, but not inside a Datastar expression (data-on:…,
// data-init and so on), which runs as code: put it in an attribute of its own and read it with el.dataset.
// Lists are joined, and null, undefined and booleans print nothing, so `cond && html`…`` works.

export class Html {
	readonly text: string;
	constructor(text: string) {
		this.text = text;
	}
	toString() {
		return this.text;
	}
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITIES[c]);

function print(v: unknown): string {
	if (v === null || v === undefined || typeof v === 'boolean') return '';
	if (v instanceof Html) return v.text;
	if (Array.isArray(v)) return v.map(print).join('');
	return escape(String(v));
}

export const html = (strings: TemplateStringsArray, ...values: unknown[]) =>
	new Html(strings.reduce((out, s, i) => out + print(values[i - 1]) + s));

/** HTML that is already safe to print. Never pass it anything a person wrote. */
export const raw = (text: string) => new Html(text);

/** A class list from names, leaving out the falsy ones. */
export const cls = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ');

/** Plain text with its links made clickable. */
export const linked = (text: string) =>
	text.split(/(https?:\/\/[^\s<>()]+[^\s<>().,!?;:'"])/g)
		.map((part, i) => (i % 2 ? html`<a href="${part}" rel="nofollow ugc noopener">${part}</a>` : part));
