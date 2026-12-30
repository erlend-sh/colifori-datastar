// The server's settings. The names and defaults are colifori's, so the same .env runs both.
const env = process.env;

/** `node src/server.ts` on your own computer: sign-in uses atproto's loopback client and needs no setup. */
export const DEV = env.NODE_ENV !== 'production';
export const PORT = Number(env.PORT || 3000);

/** The Colibri community this forum shows, and its managing AppView. */
export const COLIBRI_COMMUNITY = env.COLIBRI_COMMUNITY || 'did:plc:b547othf6o3olfn2gbz4vjgd';
export const COLIBRI_APPVIEW = env.COLIBRI_APPVIEW || 'did:web:api.colibri.social';

/** The reader account: a community member whose view is shown to everyone. */
export const READER_IDENTIFIER = env.READER_IDENTIFIER || undefined;
export const READER_APP_PASSWORD = env.READER_APP_PASSWORD || undefined;
/** Skips DID resolution when set. */
export const READER_PDS = env.READER_PDS || undefined;

/** The text channels guests may read, by key, comma-separated. A second lock on top of the reader account's
 *  role: a channel shows only if it is listed here and the reader can see it. "*" allows every channel the
 *  reader can see; "off" hides everything. Defaults to Atmosphere Dev's 25 text channels, all of them public. */
export const PUBLIC_CHANNELS = env.PUBLIC_CHANNELS || '3n526t5phnd2p,3n4zz2ta3hc2p,3n4zxxssouc2p,3n4zzkx5hb32p,3n527ri6al52p,3n5bksdztoe2h,3n4zyyujijc2p,3n526ttwqf32p,3n54ikobmye2p,3n4zt4jcw462p,3n5gercrdtj2b,3n527r7vvln2p,3n526tlu22t2p,3n52qecxbpb2p,3n526u4extt2p,3n4zt6q5mbx2p,3n4ztacu2ax2p,3n526rojwxd2p,3n526sedded2p,3n526vq7h532p,3n526sqelid2p,3n526rhk5t32p,3n526velis32p,3n526uo7pjd2p,3n54fbbfrmr2p';

/** The sidebar's My channels: channel keys, comma-separated, at most five. */
export const MY_CHANNELS = (env.MY_CHANNELS || '3n4zt4jcw462p,3n527ri6al52p,3n52qecxbpb2p,3n526rhk5t32p,3n54ikobmye2p')
	.split(',').map((k) => k.trim()).filter(Boolean).slice(0, 5);

/** How long a public read is reused, and how often an open page is checked for changes, in milliseconds. */
export const READ_CACHE_MS = Number(env.READ_CACHE_MS || 2000);

/** Signing in. In production all three are needed, or the forum is read-only: its public https URL, the secret
 *  that signs session cookies, and the OAuth client's private key (a JSON-encoded JWK). `pnpm keys` makes the last two. */
export const PUBLIC_URL = env.PUBLIC_URL?.replace(/\/+$/, '') || undefined;
export const SESSION_SECRET = env.SESSION_SECRET || undefined;
export const OAUTH_PRIVATE_KEY = env.OAUTH_PRIVATE_KEY || undefined;
/** Where signed-in sessions are kept. A persistent volume in production. */
export const DATA_DIR = env.DATA_DIR || 'data';
/** The directory of did:plc identities. */
export const PLC_URL = env.PLC_URL || 'https://plc.directory';
