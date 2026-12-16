// A request that carries a key is never sent on through a redirect: fetch would repeat the key header at an
// address the person did not type. Node answers `redirect: 'manual'` with the 3xx itself, so the redirect is
// read here and refused with one plain line. Requests without a key are passed to fetch unchanged.

/** header names that carry a key or token */
const KEY_HEADER = /^(authorization|proxy-authorization|x-api-key|xi-api-key|api-key)$/i;
const REDIRECT = new Set([301, 302, 303, 307, 308]);

/** The secrets a request's headers carry (a bare scheme such as "Bearer " is not one). @param {any} headers @returns {string[]} */
export function keysIn(headers) {
	if (!headers) return [];
	const pairs = Array.isArray(headers) ? headers : typeof headers.entries === 'function' ? [...headers.entries()] : Object.entries(headers);
	const out = [];
	for (const [name, value] of pairs) {
		if (!KEY_HEADER.test(String(name))) continue;
		const secret = String(value ?? '')
			.trim()
			.replace(/^(bearer|basic|token)(\s+|$)/i, '')
			.trim();
		if (secret) out.push(secret);
	}
	return out;
}

/** @param {string} server the origin that answered @param {string} target where it pointed */
export function redirectRefusedMessage(server, target) {
	return 'Redirect refused: ' + server + ' answered with a redirect to ' + target + '; set the base URL to the final address';
}

export class RedirectRefusedError extends Error {
	/** @param {string} server @param {string} target */
	constructor(server, target) {
		super(redirectRefusedMessage(server, target));
		this.name = 'RedirectRefusedError';
		this.server = server;
		this.target = target;
	}
}

/**
 * fetch for a request that may carry a key. With a key in the headers a 3xx is not followed: it throws
 * RedirectRefusedError (the message names the two servers, never the key). Without a key: plain fetch.
 * @param {string | URL} url @param {RequestInit} [init] @param {typeof fetch} [f]
 * @returns {Promise<Response>}
 */
export async function keyedFetch(url, init = {}, f = fetch) {
	const keys = keysIn(init.headers);
	if (!keys.length) return f(url, init);
	const res = await f(url, { ...init, redirect: 'manual' });
	if (!REDIRECT.has(res.status)) return res;
	try {
		await res.body?.cancel();
	} catch {
		// the answer is dropped either way
	}
	let server = 'the server';
	let from = null;
	try {
		from = new URL(String(url));
		server = from.origin;
	} catch {
		// keep the generic name
	}
	let target = 'another address';
	try {
		// origin only: no userinfo, no query. A redirect on the same server names the path, or the line would name one address twice.
		const loc = res.headers.get('location');
		if (loc) {
			const to = new URL(loc, from ?? undefined);
			target = from && to.origin === from.origin ? to.origin + to.pathname : to.origin;
		}
	} catch {
		// no usable Location
	}
	if (keys.some((k) => target.includes(k))) target = 'another address';
	throw new RedirectRefusedError(server, target);
}
