# colifori-datastar

A trial rewrite of [colifori](https://github.com/erlend-sh/colifori) with [Datastar](https://data-star.dev) in place of SvelteKit. It shows the same [Colibri](https://colibri.social/docs/developers/) community with the same design: index, channels, chat, threads and profiles. Anyone can read, and members can sign in to read as themselves, reply, chat and start threads.

Live at https://colifori-datastar-production.up.railway.app, next to the [SvelteKit demo](https://atmo-board-production.up.railway.app).

## How it works

Colibri is the backend, as in colifori. A small Node server reads it through the reader account and sends finished HTML; there is no JSON API, no client-side router and no build step.

- **Pages** are functions from an address to a `<main>` element (`src/pages.ts`), written with an escaping `html` template tag (`src/lib/html.ts`).
- **Live updates** come over one stream per open page (`src/lib/live.ts`). The server renders the page again every 2 seconds and sends `<main>` only when it changed; Datastar morphs it in, so scroll position and hover state survive. Everyone on the same page shares one render, and Colibri sees the same number of reads as before. Datastar closes the stream while the tab is hidden and reconnects when it's back.
- **Signing in** (`src/lib/auth.ts`) is atproto OAuth with [`@atcute/oauth-node-client`](https://www.npmjs.com/package/@atcute/oauth-node-client). Tokens stay on the server, in `DATA_DIR`; the browser holds one signed cookie. Members read Colibri through their own PDS, so they see their private channels and unread marks, and each has live streams of their own.
- **Posting** (`src/views/composer.ts`, `write` in `src/app.ts`) is a plain HTML form that Datastar sends in the background. The answer is a few signals: clear the box, or say what went wrong. The post itself arrives over the live stream, like anyone else's. The box is marked `data-ignore-morph`, so a live update never touches what you're writing.
- **State in the browser** is a handful of Datastar signals: the phone drawer, the copied link, the post last hovered, and what you're writing.
- **The timeline rail** measures the screen, so it is a custom element (`static/rail.js`) that Datastar feeds through attributes.
- **Links** are real page loads, prefetched on hover by browsers with speculation rules.

Copied from colifori with small changes: the Colibri reads (`src/lib/{forum,reader,xrpc}.ts`), the view types and helpers, and the CSS, whose Svelte scoping became native `@scope` blocks.

## Run it

Node 22.18 or later, and pnpm 10.

```sh
pnpm install
cp .env.example .env   # fill in the reader account
pnpm dev
```

Open it at http://127.0.0.1:3000 rather than `localhost` to sign in, which needs no setup on your own computer. A hosted forum needs `PUBLIC_URL`, the two secrets that `pnpm keys` prints, and `DATA_DIR` on a volume that survives deploys. Without them it is read-only.

`pnpm check` type-checks, and `pnpm test` runs the tests against a small stand-in for Colibri. The `Dockerfile` is what Railway runs.

## Compared with the SvelteKit version

Measured on the two Railway sites on 2026-12-30, before sign-in and posting were added here, in Chromium, for the index and a 51-post thread. The SvelteKit site also carries sign-in, posting, the wiki and events, so part of its extra weight is features this one doesn't have.

| | Datastar | SvelteKit |
|---|---|---|
| JavaScript, compressed | 21 KB | 58–63 KB |
| HTML, compressed | 10–12 KB | 18–40 KB |
| Requests on first load | 7 | 29 |
| Quiet page left open for 30 s | nothing beyond the open stream | 15 requests, 190–500 KB |
| Runtime packages | 2 (7 with sign-in and posting) | 15 |
| Build step | none | Vite |
| Source for these pages, including CSS | about 2,200 lines | about 2,600 lines |

What it costs:

- Each visible tab holds a connection open. A host that sleeps idle services stays awake while someone has a page open, though the 2-second poll had the same effect.
- Expressions in HTML attributes aren't type-checked, and a mistake in one shows up only in the browser.
- Anything that measures the page or follows scrolling is still hand-written JavaScript.
- Moving between pages is a full page load rather than a client-side swap.

## Not here

Notifications, following and muting, attachments, search, the wiki, events, articles and links.
