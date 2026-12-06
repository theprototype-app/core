// Session links → page URL / signaling / TURN (roadmap 55 A3, test flight 2 T3/T4).
// Pure: no network. Run: node test/link.test.mjs
import { parseLink, pageUrl, redactLink, endpointsFor, isLocalOrigin, PRODUCTION, checkOrigin, redactText, readLinkFile } from '../src/link.js';
import { localServer, sandboxRefused } from '../src/browserEngine.js';

let pass = 0;
let fail = 0;
const check = (name, cond) => {
	if (cond) {
		pass++;
		console.log('PASS ' + name);
	} else {
		fail++;
		console.log('FAIL ' + name);
	}
};
const throws = (fn) => {
	try {
		fn();
		return false;
	} catch {
		return true;
	}
};

// --- the shapes a person pastes ---
const full = parseLink('https://theprototype.app/#F0FD3');
check('full link: origin', full.origin === 'https://theprototype.app');
check('full link: peer id lower-cased like the app dials it', full.peerId === 'f0fd3');
check('full link: no invite, no agent flag', full.invite === null && full.agent === false);

const noSlash = parseLink('https://theprototype.app#F0FD3');
check('link without a slash before the hash', noSlash.peerId === 'f0fd3' && noSlash.origin === 'https://theprototype.app');

const noScheme = parseLink('theprototype.app/#F0FD3');
check('link without a scheme gets https', noScheme.origin === 'https://theprototype.app' && noScheme.peerId === 'f0fd3');

const bare = parseLink('F0FD3');
check('bare id = production', bare.origin === PRODUCTION.origin && bare.peerId === 'f0fd3');
check('#id = production', parseLink('#F0FD3').peerId === 'f0fd3');
check('surrounding whitespace ignored', parseLink('  F0FD3\n').peerId === 'f0fd3');

const inv = parseLink('https://theprototype.app/#F0FD3&agent&invite=tok_SECRET123');
check('invite token parsed', inv.invite === 'tok_SECRET123');
check('agent flag parsed', inv.agent === true);
check('peer id stops at the first &', inv.peerId === 'f0fd3');

const srv = parseLink('https://theprototype.app/#F0FD3~srv=peer.example.org%3A9000%2Fsig');
check('~srv tail parsed', srv.srv === 'peer.example.org%3A9000%2Fsig' && srv.peerId === 'f0fd3');
const both = parseLink('https://theprototype.app/#F0FD3&invite=abc~srv=public');
check('invite + ~srv together', both.invite === 'abc' && both.srv === 'public');

const local = parseLink('https://theprototype.app:5456/#abc12');
check('dev-server link keeps its port', local.origin === 'https://theprototype.app:5456');
check('preview deployment link', parseLink('https://preview-1-45.theprototype.pages.dev/#X1Y2Z').origin === 'https://preview-1-45.theprototype.pages.dev');
const extra = parseLink('https://theprototype.app/#F0FD3&agent&safe');
check('unknown hash keys are kept', extra.extra.length === 1 && extra.extra[0] === 'safe');

// --- refusals ---
check('empty input refused', throws(() => parseLink('')));
check('link with no id refused', throws(() => parseLink('https://theprototype.app/')));
check('nonsense id refused', throws(() => parseLink('https://theprototype.app/#<script>')));
check('non-http scheme refused', throws(() => parseLink('ftp://theprototype.app/#F0FD3')));

// --- the page the browser engine opens ---
check('page url carries &agent', pageUrl(full) === 'https://theprototype.app/#f0fd3&agent');
check('page url carries the invite', pageUrl(inv) === 'https://theprototype.app/#f0fd3&agent&invite=tok_SECRET123');
check('page url keeps ~srv last', pageUrl(both) === 'https://theprototype.app/#f0fd3&agent&invite=abc~srv=public');
check('compat page url is the bare id (an old app reads id&agent as the id)', pageUrl(inv, { compat: true }) === 'https://theprototype.app/#f0fd3');
check('compat page url keeps ~srv', pageUrl(both, { compat: true }) === 'https://theprototype.app/#f0fd3~srv=public');
check('extra keys travel', pageUrl(extra) === 'https://theprototype.app/#f0fd3&agent&safe');

// --- the token never prints ---
const red = redactLink(inv);
check('redacted link hides the token', !red.includes('SECRET') && red.includes('invite=…'));
check('redacted string link hides the token', !redactLink('https://x.app/#a1&invite=SECRET&agent').includes('SECRET'));
check('a refusal message does not echo a token', (() => {
	try {
		parseLink('ftp://x/#ab&invite=SECRET');
	} catch (e) {
		return !String(e.message).includes('SECRET');
	}
	return false;
})());

// --- signaling + ICE from the link (T3/T4) ---
const ep = endpointsFor(full);
check('production link → peerjs.theprototype.app', ep.server && ep.server.host === 'peerjs.theprototype.app' && ep.server.path === '/peerjs');
check('production link → STUN on the box', ep.stun[0] === 'stun:peerjs.theprototype.app:3478');
check('production link → TURN from PocketBase', ep.turnApi === 'https://pb.theprototype.app/api/tp/turn');
check('production link is not a guess', ep.guessed === false && ep.source === 'origin');
check('bare id never lands on the public cloud', endpointsFor(bare).server !== null);
check('preview deployment → production signaling', endpointsFor(parseLink('https://abc.theprototype.pages.dev/#X1Y2Z')).server.host === 'peerjs.theprototype.app');
const unknown = endpointsFor(parseLink('https://my-fork.example/#ab12'));
check('unknown origin → production signaling, flagged as a guess', unknown.server.host === 'peerjs.theprototype.app' && unknown.guessed === true);
check('~srv=public → the public cloud (asked for)', endpointsFor(both).server === null && endpointsFor(both).source === 'link:public');
const custom = endpointsFor(srv);
check('~srv=host:port/path decoded', custom.server.host === 'peer.example.org' && custom.server.port === 9000 && custom.server.path === '/sig');
check('a foreign ~srv gets no production TURN', custom.turnApi === null);
check('--peer-server wins over the link', endpointsFor(full, { override: { host: 'h', port: 1, path: '/p' } }).server.host === 'h');
check('--peer-server public', endpointsFor(full, { override: 'public' }).server === null);
check('--no-turn', endpointsFor(full, { turnUrl: false }).turnApi === null);
check('--turn-url', endpointsFor(full, { turnUrl: 'https://t.example/turn' }).turnApi === 'https://t.example/turn');

// --- local dev cert detection ---
// A5: a port alone no longer makes a server "local" (the certificate check stays on)
check('A5 a name with a port is not local by itself', !isLocalOrigin('https://theprototype.app:5456') && !isLocalOrigin('https://example.org:8443'));
check('127.0.0.1 / [::1] are local', isLocalOrigin('https://127.0.0.1:5173') && isLocalOrigin('https://[::1]:5173'));
const to = (/** @type {string} */ ip) => async () => [{ address: ip }];
check('A5 the e2e dev server (theprototype.app:<port> → 127.0.0.1 in /etc/hosts) is local', await localServer('https://theprototype.app:5456', to('127.0.0.1')));
check('A5 theprototype.app:<port> on a real address keeps the certificate check', !(await localServer('https://theprototype.app:5456', to('203.0.113.7'))));
check('A5 another name that resolves to 127.0.0.1 keeps the check', !(await localServer('https://example.org:8443', to('127.0.0.1'))));
check('A5 production (no port) keeps the check, without a lookup', !(await localServer('https://theprototype.app', async () => { throw new Error('looked up'); })));
check('A5 a failed lookup keeps the check', !(await localServer('https://theprototype.app:5456', async () => { throw new Error('ENOTFOUND'); })));
check('localhost is local', isLocalOrigin('https://localhost'));
check('production is not local', !isLocalOrigin('https://theprototype.app'));

// --- A2: which servers the bridge opens ---
const okOrigin = (/** @type {string} */ l, /** @type {string[]} */ allow = []) => !throws(() => checkOrigin(parseLink(l), allow));
check('A2 production, previews and this machine open', okOrigin('https://theprototype.app/#a1') && okOrigin('https://x1.theprototype.pages.dev/#a1') && okOrigin('https://theprototype.app:5456/#a1') && okOrigin('http://localhost:5173/#a1') && okOrigin('http://127.0.0.1:8080/#a1'));
check('A2 any other https origin is refused (it opened before)', !okOrigin('https://example.org/#a1') && !okOrigin('https://theprototype.app.example.org/#a1'));
check('A2 --allow-origin lets that one origin in, no other', okOrigin('https://example.org/#a1', ['https://example.org']) && !okOrigin('https://example.net/#a1', ['https://example.org']));
check('A2 http off this machine is refused, even allowed or production', !okOrigin('http://example.org/#a1', ['http://example.org']) && !okOrigin('http://theprototype.app/#a1'));
let originErr = '';
try {
	checkOrigin(parseLink('https://example.org/#a1&invite=SECRET'));
} catch (e) {
	originErr = String(/** @type {any} */ (e).message);
}
check('A2 the refusal names --allow-origin and never the token', /--allow-origin https:\/\/example\.org/.test(originErr) && !originErr.includes('SECRET'));

// --- A3: the token never in error text; the link from a file only its owner reads ---
check('A3 redactText hides every token in free text', redactText('page.goto: net::ERR_X at https://theprototype.app/#a1&agent&invite=SECRET1 and #b2&invite=SECRET2~srv=x').match(/SECRET/g) === null);
check('A3 redactText hides an encoded token', !redactText('url=https%3A%2F%2Fx%23a1%26invite%3DSECRET').includes('SECRET'));
const file = (/** @type {number} */ mode, /** @type {string} */ text) => ({ mode: () => mode, readFile: () => text, platform: 'linux' });
check('A3 --link-file 0600 → its first line', readLinkFile('/l', file(0o100600, '\n  https://theprototype.app/#a1&invite=T  \n')) === 'https://theprototype.app/#a1&invite=T');
check('A3 --link-file readable by others → refused with the chmod', throws(() => readLinkFile('/l', file(0o100644, 'x'))) && /chmod 600/.test((() => { try { readLinkFile('/l', file(0o100640, 'x')); } catch (e) { return String(/** @type {any} */ (e).message); } return ''; })()));
check('A3 --link-file empty → refused', throws(() => readLinkFile('/l', file(0o100600, '\n\n'))));
check('A2 sandbox refusals are recognised, other launch errors are not', sandboxRefused(new Error('No usable sandbox! Update your kernel')) && !sandboxRefused(new Error('Executable doesn\'t exist')));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
