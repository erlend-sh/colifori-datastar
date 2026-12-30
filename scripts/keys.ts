// Prints the two secrets a hosted forum needs for sign-in, as .env lines.
import { randomBytes } from 'node:crypto';
import { generateClientAssertionKey } from '@atcute/oauth-node-client';

console.log(`SESSION_SECRET=${randomBytes(32).toString('hex')}`);
console.log(`OAUTH_PRIVATE_KEY='${JSON.stringify(await generateClientAssertionKey('main', 'ES256'))}'`);
