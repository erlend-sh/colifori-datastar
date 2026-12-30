// Signing in contacts servers the visitor names: their handle's, their PDS and its sign-in server. This fetch
// refuses addresses that aren't on the public internet, checked when it connects, so nobody can use the sign-in
// form to reach something private next to this server.
import { lookup } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';

const closed = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
	['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) closed.addSubnet(net, bits, 'ipv4');
// Of IPv6 only 2000::/3 is public; of that, 2002::/16 and 64:ff9b::/96 wrap IPv4 addresses.
const open6 = new BlockList();
open6.addSubnet('2000::', 3, 'ipv6');
closed.addSubnet('2002::', 16, 'ipv6');

export function isPublic(address: string): boolean {
	const family = isIP(address);
	if (family === 4) return !closed.check(address, 'ipv4');
	return family === 6 && open6.check(address, 'ipv6') && !closed.check(address, 'ipv6');
}

const publicLookup: LookupFunction = (hostname, options, callback) => {
	lookup(hostname, { ...options, all: true }, (e, found) => {
		if (e) return callback(e, '', 0);
		if (!found.length || !found.every((a) => isPublic(a.address))) return callback(new Error(`${hostname} isn't a public address`), '', 0);
		if (options.all) (callback as unknown as (e: null, all: typeof found) => void)(null, found);
		else callback(null, found[0].address, found[0].family);
	});
};

const dispatcher = new Agent({ connect: { lookup: publicLookup, timeout: 10_000 } });

export const publicFetch = (async (input: string | URL | Request, init?: RequestInit) => {
	const url = new URL(input instanceof Request ? input.url : input);
	// An address written as a number never goes through the lookup above.
	const host = url.hostname.replace(/^\[|\]$/g, '');
	if (url.protocol !== 'https:' || (isIP(host) && !isPublic(host))) throw new Error(`${url.origin} isn't a public https address`);
	const request = input instanceof Request ? { method: input.method, headers: input.headers, body: input.body, duplex: 'half', signal: input.signal, redirect: input.redirect } : {};
	return undiciFetch(url, { ...request, ...init, dispatcher } as Parameters<typeof undiciFetch>[1]);
}) as unknown as typeof fetch;
