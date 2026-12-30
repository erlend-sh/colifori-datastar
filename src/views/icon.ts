import { html, raw } from '../lib/html.ts';

// Line icons on a 16px grid: [default size, svg body].
const ICONS = {
  home: [16, '<path d="M2.5 7.2 8 2.5l5.5 4.7M4 6v7.5h3V10h2v3.5h3V6" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'],
  hash: [16, '<path d="M6.3 2 4.7 14M11.3 2 9.7 14M2.6 5.6h11.6M1.8 10.4h11.6" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/>'],
  lock: [16, '<rect x="3" y="7" width="10" height="7" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" stroke-width="1.5"/>'],
  search: [14, '<circle cx="7" cy="7" r="4.8" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="m10.6 10.6 3.4 3.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>'],
  menu: [16, '<path d="M2.5 4h11M2.5 8h11M2.5 12h11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'],
  thread: [16, '<path d="M2.5 3.5h11M4.5 3.5v8.2a1.3 1.3 0 0 0 1.3 1.3H7.5M4.5 8.3h3M10 8.3h3.5M10 13h3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>'],
  chat: [16, '<path d="M2.5 3.5h11v7.2H7l-3.2 2.6v-2.6H2.5z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M5 6.3h6M5 8.4h3.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>'],
  replyArrow: [15, '<path d="M6.5 3.5 2.5 7.5l4 4M2.8 7.5h6.7a4 4 0 0 1 4 4V13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>'],
  info: [16, '<circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 7.2v4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="4.9" r=".9" fill="currentColor"/>'],
} as const;
export type IconName = keyof typeof ICONS;

export const icon = (name: IconName, size: number = ICONS[name][0]) =>
	html`<svg width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true">${raw(ICONS[name][1])}</svg>`;
