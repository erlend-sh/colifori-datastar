import assert from 'node:assert/strict';
import { signIns } from './colibri.ts';

// The app reads its settings when it is imported, so a test does that after startColibri().
let loaded: typeof import('../src/app.ts').app;
const app = () => loaded;
export const load = async () => (loaded = (await import('../src/app.ts')).app);
const issuer = () => process.env.PLC_URL!;

/** A browser: keeps cookies between requests, and doesn't follow redirects. */
export function browser() {
	const jar = new Map<string, string>();
	return {
		jar,
		async open(path: string, init: RequestInit = {}) {
			const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
			const res = await app().request(path, { ...init, headers: { ...init.headers, cookie } });
			for (const c of res.headers.getSetCookie()) {
				const [, name, value] = c.match(/^([^=]+)=([^;]*)/)!;
				if (/max-age=0/i.test(c)) jar.delete(name);
				else jar.set(name, value);
			}
			return res;
		},
		post(path: string, form: Record<string, string>, headers = {}) {
			return this.open(path, { method: 'POST', body: new URLSearchParams(form), headers: { origin: 'http://localhost', ...headers } });
		},
		/** Starts signing in, and returns the state the sign-in server would send back. */
		async start(returnTo = '/') {
			const res = await this.post('/login', { handle: signIns.did, returnTo });
			assert.equal(res.status, 303, await res.clone().text());
			const to = new URL(res.headers.get('location')!);
			assert.equal(to.origin + to.pathname, `${issuer()}/authorize`);
			return this.jar.get('sign-in')!;
		},
		async finish(state: string, params: Record<string, string> = { code: 'ok' }) {
			return this.open(`/oauth/callback?${new URLSearchParams({ state, iss: issuer(), ...params })}`);
		},
		async signIn(returnTo?: string) {
			return this.finish(await this.start(returnTo));
		},
		async read(path = '/') {
			return (await this.open(path)).text();
		}
	};
}
