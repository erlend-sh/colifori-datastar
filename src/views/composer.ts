// The box members write in: a reply in a thread, a message in chat, or a new thread.
import { cls, html, type Html } from '../lib/html.ts';
import { MAX_TEXT, MAX_TITLE } from '../lib/limits.ts';
import { icon } from './icon.ts';

/** The signals a composer uses. One page has at most one. `_reply` and `_replyName` say which post it answers. */
export const COMPOSER = { _text: '', _reply: '', _replyName: '', _error: '', _posting: false, _active: false, _atEnd: false };

/**
 * A plain form, which works without JavaScript. With it the post is sent in the background, and what happened comes
 * back as signals. It is never sent twice: not while the first is on its way, nor again after a lost connection.
 * It sits in an element that live updates leave alone, so what you're writing is safe.
 */
export function composer(o: { action: string; kind: 'reply' | 'chat' | 'thread'; placeholder: string }): Html {
	const thread = o.kind === 'thread';
	const button = o.kind === 'reply'
		// With nothing written yet, the reply button opens the box instead of sending.
		? html`<button class="btn square reply-btn" type="submit" data-attr:disabled="$_posting" data-on:click="if (!$_text.trim()) { evt.preventDefault(); $_active = true; write() }">${icon('replyArrow')}<span data-text="$_posting ? 'posting…' : 'reply'">reply</span></button>`
		: html`<button class="btn primary small" type="submit" data-attr:disabled="$_posting || !$_text.trim()" data-text="$_posting ? 'Posting…' : '${thread ? 'Create thread' : 'Send'}'">${thread ? 'Create thread' : 'Send'}</button>`;
	return html`<form class="${cls('composer', o.kind === 'chat' && 'inline')}" method="POST" action="${o.action}" data-indicator:_posting
		data-on:submit="if (!$_posting && $_text.trim()) { $_error = ''; @post(el.getAttribute('action'), { contentType: 'form', retry: 'never' }).catch(() => { $_error = 'No answer from the forum. Check whether it was posted before you try again.' }) }">
	<p class="replying" data-show="$_reply" style="display: none">↩ Replying to <span data-text="$_replyName"></span> <button type="button" aria-label="Cancel reply" data-on:click="$_reply = ''">✕</button></p>
	<input type="hidden" name="parent" data-attr:value="$_reply">
	${thread && html`<input name="title" required maxlength="${MAX_TITLE}" placeholder="Thread title" aria-label="Thread title" autocomplete="off">`}
	<div class="field">
		<textarea name="text" aria-label="${o.placeholder}" placeholder="${o.placeholder}" rows="${thread ? 5 : o.kind === 'chat' ? 1 : 2}" required maxlength="${MAX_TEXT}"
			data-bind:_text data-on:input="$_active = true" data-on:keydown="sendOnEnter(evt${!thread && ", true"})"></textarea>
		<div class="row"><span class="grow">${!thread && html`<span class="keys">Enter sends, Shift+Enter for a new line.</span>`}</span>${button}</div>
	</div>
	<p class="error" role="alert" data-show="$_error" data-text="$_error" style="display: none"></p>
</form>`;
}

/** A post's Reply button, shown on hover. The post's author chose their name, so it travels as data, not code. */
export const replyButton = (uri: string, name: string) =>
	html`<div class="actions"><button type="button" aria-label="Reply" title="Reply" data-to="${uri}" data-name="${name}"
		data-on:click="$_reply = el.dataset.to; $_replyName = el.dataset.name; $_active = true; write()">${icon('replyArrow', 13)}<span class="al">Reply</span></button></div>`;
