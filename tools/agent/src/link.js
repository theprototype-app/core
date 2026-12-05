// Session links (roadmap 55 A3). An agent is handed what a person is handed: a link like
// `https://theprototype.app/#F0FD3&agent&invite=…` — or just the id `F0FD3`. This module turns
// either into the three things a bridge needs: the page to open (browser engine), the
// signaling server and the TURN endpoint (wire engine). Pure: no network, no peerjs.
//
// Hash grammar (the app's, see core src/lib/peerServer.js parseInviteHash + 55-invite):
//   #<peerId>[&agent][&invite=<token>][&<key>[=<value>]…][~srv=<host[:port][/path]|public>]
//
// THE TOKEN IS A SECRET. An invite token in a link auto-approves (and on cloud builds grants
// edit), so nothing here logs it: `redactLink` is what goes to stderr and into `status`.
import { readFileSync, statSync } from 'node:fs';

/** Where theprototype.app's own sessions signal (test flight 2, T3): never the public cloud. */
export const PRODUCTION = Object.freeze({
	origin: 'https://theprototype.app',
	signaling: Object.freeze({ host: 'peerjs.theprototype.app', port: 443, path: '/peerjs', secure: true }),
	stun: Object.freeze(['stun:peerjs.theprototype.app:3478']),
	// PocketBase mints short-lived coturn credentials (cloud pb/pb_hooks/turn.pb.js, roadmap 36 B15)
	turnApi: 'https://pb.theprototype.app/api/tp/turn'
});

/** Hostnames that ARE theprototype.app's deployment (production, Pages previews, deployment ids). */
export function isProductionHost(hostname) {
	const h = String(hostname || '').toLowerCase();
	return (
		h === 'theprototype.app' ||
		h.endsWith('.theprototype.app') ||
		h === 'theprototype.pages.dev' ||
		h.endsWith('.theprototype.pages.dev')
	);
}

const PEER_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/;

/**
 * Parse a session link or a bare peer id.
 * @param {string} input
 * @param {{ defaultOrigin?: string }} [opts]
 * @returns {{ origin: string, path: string, peerId: string, invite: string | null, agent: boolean,
 *   srv: string | null, extra: string[] }}
 */
export function parseLink(input, opts = {}) {
	let raw = String(input ?? '').trim();
	if (!raw) throw new Error('no session link or peer id given');
	const defaultOrigin = (opts.defaultOrigin || PRODUCTION.origin).replace(/\/+$/, '');

	let origin = defaultOrigin;
	let path = '/';
	let hash = '';
	if (raw.startsWith('#')) {
		hash = raw.slice(1);
	} else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) || /^[^\s#/]+\.[^\s#/]+(:\d+)?(\/|#|$)/.test(raw)) {
		// a URL, with or without its scheme (`theprototype.app/#F0FD3` is what people paste)
		if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = 'https://' + raw;
		let u;
		try {
			u = new URL(raw);
		} catch {
			throw new Error('not a session link: ' + redactLink(String(input)));
		}
		if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('a session link is http(s): ' + u.protocol);
		origin = u.origin;
		path = u.pathname || '/';
		hash = u.hash.replace(/^#/, '');
	} else {
		hash = raw; // a bare id, possibly with the hash tail (`F0FD3&invite=…`)
	}

	// `~srv=` is the app's own server tail; everything else after the id is `&`-separated
	let srv = null;
	const tilde = hash.indexOf('~');
	let tail = '';
	if (tilde >= 0) {
		tail = hash.slice(tilde + 1);
		hash = hash.slice(0, tilde);
	}
	const [idPart, ...segments] = hash.split('&');
	for (const seg of tail.split(/[~&]/)) {
		if (seg.startsWith('srv=')) srv = seg.slice(4);
		else if (seg) segments.push(seg);
	}
	const peerId = decodeSafe(idPart).trim();
	if (!peerId) throw new Error('the link names no session: expected https://theprototype.app/#<id>');
	if (!PEER_ID.test(peerId)) throw new Error('not a session id: "' + peerId.slice(0, 40) + '"');

	let invite = null;
	let agent = false;
	/** @type {string[]} */
	const extra = [];
	for (const seg of segments) {
		if (!seg) continue;
		const eq = seg.indexOf('=');
		const key = (eq >= 0 ? seg.slice(0, eq) : seg).toLowerCase();
		if (key === 'invite' && eq >= 0) invite = seg.slice(eq + 1) || null;
		else if (key === 'agent') agent = true;
		else extra.push(seg);
	}
	// the app dials ids lower-cased (peerHandler `open`): so does the agent
	return { origin, path, peerId: peerId.toLowerCase(), invite, agent, srv, extra };
}

/** @param {string} s */
function decodeSafe(s) {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
}

/**
 * The page the browser engine opens: the link's own page with `&agent` (installs the app's
 * `window.tpAgent`, 55 A2) and the invite carried through. `compat` drops both — an app older
 * than 1.48 would read `id&agent` as the peer id and dial nobody.
 * @param {ReturnType<typeof parseLink>} link @param {{ compat?: boolean }} [opts]
 */
export function pageUrl(link, opts = {}) {
	let hash = link.peerId;
	if (!opts.compat) {
		hash += '&agent';
		if (link.invite) hash += '&invite=' + link.invite;
		for (const e of link.extra) hash += '&' + e;
	}
	if (link.srv) hash += '~srv=' + link.srv;
	return link.origin + (link.path || '/') + '#' + hash;
}

/** A link safe to print: the invite token becomes `…`. @param {string | ReturnType<typeof parseLink>} link */
export function redactLink(link) {
	if (typeof link === 'string') return redactText(link);
	return redactLink(pageUrl(link)).replace('&agent', link.agent ? '&agent' : '');
}

/** Decode a `~srv=` value the way the app does (peerServer.js decodeInviteServer). @param {string} srv */
export function decodeSrv(srv) {
	if (!srv) return null;
	if (srv === 'public') return { public: true };
	const raw = decodeSafe(srv);
	const m = /^([^:/]+)(?::(\d+))?(\/.*)?$/.exec(raw);
	if (!m) return null;
	return { host: m[1], port: Number(m[2]) || 443, path: m[3] || '/peerjs', secure: true };
}

/**
 * Signaling + ICE for the wire engine, from the link (T3/T4). Order: an explicit
 * `--peer-server` (the caller passes it as `override`) > the link's `~srv=` > the
 * deployment the link is on. A link on a host we do not know still gets production
 * signaling — that is what a default build of the app uses — flagged `guessed`.
 * `server: null` means the public PeerJS cloud, and only ever when asked for.
 * @param {ReturnType<typeof parseLink>} link
 * @param {{ override?: any, turnUrl?: string | false }} [opts]
 * @returns {{ server: any, stun: string[], turnApi: string | null, source: string, guessed: boolean }}
 */
export function endpointsFor(link, opts = {}) {
	const turnFlag = opts.turnUrl;
	const turn = (/** @type {string | null} */ dflt) => (turnFlag === false ? null : turnFlag || dflt);
	if (opts.override !== undefined) {
		if (opts.override === 'public' || opts.override?.public) return { server: null, stun: [], turnApi: turn(null), source: 'flag:public', guessed: false };
		return { server: opts.override, stun: [], turnApi: turn(null), source: 'flag', guessed: false };
	}
	const srv = link.srv ? decodeSrv(link.srv) : null;
	if (srv?.public) return { server: null, stun: [], turnApi: turn(null), source: 'link:public', guessed: false };
	if (srv) {
		const prod = isProductionHost(srv.host) || srv.host === PRODUCTION.signaling.host;
		return { server: srv, stun: prod ? [...PRODUCTION.stun] : [], turnApi: turn(prod ? PRODUCTION.turnApi : null), source: 'link:srv', guessed: false };
	}
	let host = '';
	try {
		host = new URL(link.origin).hostname;
	} catch {}
	const known = isProductionHost(host);
	return {
		server: { ...PRODUCTION.signaling },
		stun: [...PRODUCTION.stun],
		turnApi: turn(PRODUCTION.turnApi),
		source: known ? 'origin' : 'default',
		guessed: !known
	};
}

/** A hostname that IS this machine (no name lookup). @param {string} hostname */
export function isLoopbackHost(hostname) {
	return /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|::1)$/i.test(String(hostname || ''));
}

/** Loopback origins (a local dev server's own certificate is accepted there). An explicit port alone says
 * nothing: `theprototype.app:5456` (the e2e dev server via /etc/hosts) is decided by localServer in
 * browserEngine.js, which looks the name up. @param {string} origin */
export function isLocalOrigin(origin) {
	try {
		return isLoopbackHost(new URL(origin).hostname);
	} catch {
		return false;
	}
}

/**
 * The bridge opens theprototype.app's own deployments and this machine; any other server only when the
 * person running it names that origin with `--allow-origin`. Off this machine the link must be https.
 * Throws a readable error (the link's token never in it).
 * @param {{origin: string}} link a parsed link @param {string[]} [allowOrigins]
 */
export function checkOrigin(link, allowOrigins = []) {
	let u;
	try {
		u = new URL(link.origin);
	} catch {
		throw new Error('not a session link');
	}
	const loop = isLoopbackHost(u.hostname);
	if (u.protocol !== 'https:' && !loop) throw new Error('a session link that is not on this machine must be https: ' + u.origin);
	if (loop || isProductionHost(u.hostname)) return;
	const allowed = allowOrigins.map((o) => {
		try {
			return new URL(String(o)).origin.toLowerCase();
		} catch {
			return '';
		}
	});
	if (allowed.includes(u.origin.toLowerCase())) return;
	throw new Error('this bridge opens theprototype.app and this machine only; ' + u.origin + ' is neither. Start it with --allow-origin ' + u.origin + ' if you trust that server.');
}

/** Any text that may hold a link → the same text with every invite token replaced. @param {any} s */
export function redactText(s) {
	return String(s ?? '').replace(/(invite(?:=|%3D))[^&~\s"'<>]*/gi, '$1…');
}

/**
 * The link from a file: refused when anyone but its owner may read it (POSIX), first non-empty line used.
 * @param {string} path @param {{readFile?: (p: string) => string, mode?: (p: string) => number, platform?: string}} [io]
 */
export function readLinkFile(path, io = {}) {
	const mode = io.mode ?? ((/** @type {string} */ p) => statSync(p).mode);
	let m;
	try {
		m = mode(path);
	} catch (e) {
		throw new Error('--link-file: cannot read ' + path + ' (' + String(/** @type {any} */ (e).code || /** @type {any} */ (e).message) + ')');
	}
	if ((io.platform ?? process.platform) !== 'win32' && (m & 0o077) !== 0)
		throw new Error('--link-file: ' + path + ' can be read by other users; make it private first: chmod 600 ' + path);
	const text = (io.readFile ?? ((/** @type {string} */ p) => readFileSync(p, 'utf8')))(path);
	const line = text.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
	if (!line) throw new Error('--link-file: ' + path + ' is empty');
	return line;
}
