// A request that carries a key is not sent on through a redirect (follow-up of core #906 / #909 for the
// Node agent package). Two local servers: A answers with a redirect to B, B records every request and
// whether a key arrived. With a key: B is never asked. Without a key: fetch follows as before.
// Run: node test/redirect.test.mjs
import { createServer } from 'node:http';
import { keyedFetch, keysIn, redirectRefusedMessage, RedirectRefusedError } from '../src/keyedFetch.js';
import { chatOnce, modelTakesImages } from '../src/llmClient.js';
import { generateMesh } from '../src/meshGen.js';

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

const KEY = 'sk-test-0123456789abcdef';
const KEY_HEADERS = ['authorization', 'proxy-authorization', 'x-api-key', 'xi-api-key', 'api-key'];

/** @param {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, body: string) => void} handler */
const serve = (handler) =>
	new Promise((resolve) => {
		const srv = createServer((req, res) => {
			let body = '';
			req.on('data', (c) => (body += c));
			req.on('end', () => handler(req, res, body));
		});
		srv.listen(0, '127.0.0.1', () => resolve({ srv, url: 'http://127.0.0.1:' + /** @type {any} */ (srv.address()).port }));
	});

// B: the second server. Records each request and whether any key header (or the key in the URL or body) arrived.
/** @type {{method: string, url: string, keyed: boolean}[]} */
const seenB = [];
const GLB = Buffer.from('glTF-bytes');
const B = await serve((req, res, body) => {
	const keyed = KEY_HEADERS.some((h) => req.headers[h]) || String(req.url).includes(KEY) || body.includes(KEY);
	seenB.push({ method: String(req.method), url: String(req.url), keyed });
	if (String(req.url).includes('.glb')) {
		res.writeHead(200, { 'Content-Type': 'model/gltf-binary' });
		return res.end(GLB);
	}
	res.writeHead(200, { 'Content-Type': 'application/json' });
	// job1 / status: a followed job poll ends at once (a regression is a FAIL row, not a ten-minute poll)
	res.end(JSON.stringify({ choices: [{ message: { content: 'from B' } }], data: [{ id: 'stub-1', input_modalities: ['text', 'image'] }], job1: { status: { status_str: 'error' } }, status: 'FAILED' }));
});

// A: the server the person typed. Its routes redirect to B (or to itself), each with a chosen status.
/** @type {{method: string, url: string, keyed: boolean}[]} */
const seenA = [];
const A = await serve((req, res) => {
	const u = new URL(String(req.url), 'http://x');
	seenA.push({ method: String(req.method), url: u.pathname, keyed: KEY_HEADERS.some((h) => req.headers[h]) });
	const json = (/** @type {any} */ o) => {
		res.writeHead(200, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify(o));
	};
	const to = (/** @type {number} */ status, /** @type {string | null} */ loc) => {
		res.writeHead(status, loc === null ? {} : { Location: loc });
		res.end('moved');
	};
	const p = u.pathname;
	const m = /^\/r(30[12378])(\/.*)$/.exec(p);
	if (m) return to(Number(m[1]), B.url + m[2] + '?from=a');
	if (p.startsWith('/same/')) return to(308, p.replace('/same/', '/final/') + '?q=1');
	if (p.startsWith('/noloc/')) return to(302, null);
	if (p.startsWith('/echo/')) return to(302, 'http://' + KEY + '.example.invalid/x');
	if (p.startsWith('/userinfo/')) return to(302, 'http://user:' + KEY + '@127.0.0.1:' + new URL(B.url).port + '/x?k=' + KEY);
	// ComfyUI whose job poll redirects
	if (p === '/comfy-hist/prompt') return json({ prompt_id: 'job1' });
	if (p === '/comfy-hist/history/job1') return to(307, B.url + '/history/job1');
	// Meshy whose task poll redirects
	if (p === '/meshy-poll/openapi/v2/text-to-3d' && req.method === 'POST') return json({ result: 'task1' });
	if (p === '/meshy-poll/openapi/v2/text-to-3d/task1') return to(302, B.url + '/openapi/v2/text-to-3d/task1');
	// Meshy that works, and whose GLB link (no key on it) is a redirect to B: followed, as before
	if (p === '/meshy-ok/openapi/v2/text-to-3d' && req.method === 'POST') return json({ result: 'task2' });
	if (p === '/meshy-ok/openapi/v2/text-to-3d/task2') return json({ status: 'SUCCEEDED', model_urls: { glb: A.url + '/r302/files/model.glb' } });
	if (p === '/ok/chat/completions') return json({ choices: [{ message: { content: 'from A' } }] });
	res.writeHead(404);
	res.end();
});

const reset = () => {
	seenA.length = 0;
	seenB.length = 0;
};
/** @param {() => Promise<any>} fn @returns {Promise<any>} the error, or null */
const caught = async (fn) => {
	try {
		await fn();
		return null;
	} catch (e) {
		return e;
	}
};
const originB = new URL(B.url).origin;
const line = (/** @type {string} */ target) => 'Redirect refused: ' + A.url + ' answered with a redirect to ' + target + '; set the base URL to the final address';
const plain = (/** @type {any} */ e) => e instanceof Error && !e.message.includes(KEY) && !e.message.includes('\n');

// --- keysIn: what counts as a key ---
check('keysIn: a Bearer key', keysIn({ Authorization: 'Bearer ' + KEY }).join() === KEY);
check('keysIn: x-api-key, xi-api-key, api-key, proxy-authorization, any case', keysIn({ 'X-API-Key': 'a1', 'xi-api-key': 'b2', 'Api-Key': 'c3', 'Proxy-Authorization': 'Basic d4' }).join() === 'a1,b2,c3,d4');
check('keysIn: a bare scheme or an empty value is no key', keysIn({ Authorization: 'Bearer ' }).length === 0 && keysIn({ Authorization: '' }).length === 0 && keysIn({ 'x-api-key': '  ' }).length === 0);
check('keysIn: no headers, or only content headers', keysIn(undefined).length === 0 && keysIn({ 'Content-Type': 'application/json' }).length === 0);
check('keysIn: a Headers object and a pair list', keysIn(new Headers({ Authorization: 'Bearer ' + KEY })).join() === KEY && keysIn([['x-api-key', KEY]]).join() === KEY);
check('message: the one plain line', redirectRefusedMessage('http://a.example', 'http://b.example') === 'Redirect refused: http://a.example answered with a redirect to http://b.example; set the base URL to the final address');

// --- keyedFetch: every redirect status, with a key ---
for (const status of [301, 302, 303, 307, 308]) {
	reset();
	const e = await caught(() => keyedFetch(A.url + '/r' + status + '/v1/x', { method: 'POST', headers: { Authorization: 'Bearer ' + KEY }, body: '{}' }));
	check('keyedFetch ' + status + ' with a key: refused, the second server is never asked', e instanceof RedirectRefusedError && e.message === line(originB) && seenA.length === 1 && seenA[0].keyed && seenB.length === 0);
}
reset();
let e = await caught(() => keyedFetch(A.url + '/r302/v1/x', { headers: { 'x-api-key': KEY } }));
check('keyedFetch x-api-key: refused the same way', e instanceof RedirectRefusedError && seenB.length === 0);
reset();
e = await caught(() => keyedFetch(A.url + '/r302/v1/x', { headers: new Headers({ Authorization: 'Bearer ' + KEY }) }));
check('keyedFetch with a Headers object: refused', e instanceof RedirectRefusedError && seenB.length === 0);
reset();
e = await caught(() => keyedFetch(A.url + '/same/v1/x', { headers: { Authorization: 'Bearer ' + KEY } }));
check('keyedFetch same-server redirect with a key: not followed, the line names the path (no query)', e instanceof RedirectRefusedError && e.message === line(A.url + '/final/v1/x') && seenA.length === 1);
reset();
e = await caught(() => keyedFetch(A.url + '/noloc/x', { headers: { Authorization: 'Bearer ' + KEY } }));
check('keyedFetch redirect without Location: refused, "another address"', e instanceof RedirectRefusedError && e.message === line('another address'));
e = await caught(() => keyedFetch(A.url + '/echo/x', { headers: { Authorization: 'Bearer ' + KEY } }));
check('keyedFetch: a Location that repeats the key is not quoted', e instanceof RedirectRefusedError && plain(e) && e.message === line('another address'));
reset();
e = await caught(() => keyedFetch(A.url + '/userinfo/x', { headers: { Authorization: 'Bearer ' + KEY } }));
check('keyedFetch: user info and query of the Location stay out of the line', e instanceof RedirectRefusedError && plain(e) && e.message === line(originB) && seenB.length === 0);
e = await caught(() => keyedFetch(A.url + '/r302/v1/x?token=' + KEY, { headers: { Authorization: 'Bearer ' + KEY } }));
check('keyedFetch: the request URL query stays out of the line', e instanceof RedirectRefusedError && plain(e));

// --- keyedFetch: unchanged without a key, and without a redirect ---
reset();
let r = await keyedFetch(A.url + '/r302/v1/x', { headers: { 'Content-Type': 'application/json' } });
check('keyedFetch without a key: the redirect is followed as before', r.ok && r.redirected && seenB.length === 1 && !seenB[0].keyed);
reset();
r = await keyedFetch(A.url + '/r307/v1/x', { method: 'POST', headers: { Authorization: 'Bearer ' }, body: '{}' });
check('keyedFetch with a bare "Bearer ": no key, followed as before', r.ok && seenB.length === 1 && seenB[0].method === 'POST' && !seenB[0].keyed);
reset();
r = await keyedFetch(A.url + '/ok/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + KEY }, body: '{}' });
check('keyedFetch with a key and no redirect: the answer comes back, the key reached the typed server', r.ok && (await r.json()).choices[0].message.content === 'from A' && seenA[0].keyed);
/** @type {any[]} */
const inits = [];
const spy = /** @type {any} */ (async (/** @type {any} */ u, /** @type {any} */ init) => (inits.push(init), new Response('{}')));
const plainInit = { headers: { Accept: 'x' } };
await keyedFetch('http://unused.invalid/', plainInit, spy);
await keyedFetch('http://unused.invalid/', { headers: { Authorization: 'Bearer ' + KEY } }, spy);
check('keyedFetch: an unkeyed request reaches fetch untouched; a keyed one adds only redirect: manual', inits[0] === plainInit && inits[1].redirect === 'manual' && inits[1].headers.Authorization === 'Bearer ' + KEY);

// --- chatOnce ---
const msgs = [{ role: 'user', content: 'hi' }];
reset();
e = await caught(() => chatOnce({ apiUrl: A.url + '/r307/v1', apiKey: KEY, model: 'stub-1' }, msgs, []));
check('chatOnce with a key: one plain line, no key in it, nothing at the second server', plain(e) && e.message === line(originB) && seenA.length === 1 && seenA[0].keyed && seenB.length === 0);
reset();
e = await caught(() => chatOnce({ apiUrl: A.url + '/r308/v1/', apiKey: KEY, model: 'stub-1' }, msgs, [], () => {}));
check('chatOnce streaming with a key: refused the same way', plain(e) && e.message === line(originB) && seenB.length === 0);
reset();
let out = await chatOnce({ apiUrl: A.url + '/r307/v1', apiKey: '', model: 'stub-1' }, msgs, []);
check('chatOnce without a key: follows the redirect as before', out.content === 'from B' && seenB.length === 1 && seenB[0].method === 'POST' && !seenB[0].keyed);
out = await chatOnce({ apiUrl: A.url + '/ok', apiKey: KEY, model: 'stub-1' }, msgs, []);
check('chatOnce with a key, no redirect: unchanged', out.content === 'from A');

// --- modelTakesImages (the repl's start-up probe) ---
reset();
let v = await modelTakesImages({ apiUrl: A.url + '/r302/v1', apiKey: KEY, model: 'stub-1' });
check('modelTakesImages with a key: the probe is not sent on (unknown), nothing at the second server', v.images === null && seenA.length >= 1 && seenA.every((x) => x.keyed) && seenB.length === 0);
reset();
v = await modelTakesImages({ apiUrl: A.url + '/r302/v1', model: 'stub-1' });
check('modelTakesImages without a key: follows as before', v.images === true && seenB.length === 1 && !seenB[0].keyed);

// --- generateMesh ---
const comfy = (/** @type {string} */ path, /** @type {string} */ apiKey) => ({ kind: 'comfyui', baseUrl: A.url + path, apiKey, workflowJson: '{"1":{"inputs":{"text":"{{prompt}}"}}}' });
reset();
e = await caught(() => generateMesh(comfy('/r307', KEY), 'a chair'));
check('ComfyUI behind a token, /prompt redirects: refused, nothing at the second server', plain(e) && e.message === line(originB) && seenA.length === 1 && seenB.length === 0);
reset();
e = await caught(() => generateMesh(comfy('/r307', ''), 'a chair'));
check('ComfyUI without a token: the redirect is followed as before (no "Redirect refused")', e instanceof Error && !/Redirect refused/.test(e.message) && seenB.length === 1 && seenB[0].method === 'POST' && !seenB[0].keyed);
reset();
e = await caught(() => generateMesh(comfy('/comfy-hist', KEY), 'a chair'));
check('ComfyUI behind a token, the job poll redirects: the job ends with the line (no ten-minute wait)', plain(e) && e.message === line(originB) && seenB.length === 0);
reset();
e = await caught(() => generateMesh({ kind: 'meshy', baseUrl: A.url + '/r302', apiKey: KEY }, 'a chair'));
check('Meshy create redirects: refused, nothing at the second server', plain(e) && e.message === line(originB) && seenA.length === 1 && seenB.length === 0);
reset();
e = await caught(() => generateMesh({ kind: 'meshy', baseUrl: A.url + '/meshy-poll', apiKey: KEY }, 'a chair'));
check('Meshy task poll redirects: refused, nothing at the second server', plain(e) && e.message === line(originB) && seenB.length === 0);
reset();
const mesh = await generateMesh({ kind: 'meshy', baseUrl: A.url + '/meshy-ok', apiKey: KEY }, 'a chair');
check('Meshy GLB link (sent without the key) may redirect: downloaded as before, no key at the second server', Buffer.from(mesh.bytes).equals(GLB) && seenB.length === 1 && !seenB[0].keyed);

A.srv.close();
B.srv.close();
A.srv.closeAllConnections();
B.srv.closeAllConnections();
console.log(fail ? fail + ' FAILED, ' + pass + ' passed' : 'ALL PASS (' + pass + ')');
process.exit(fail ? 1 : 0);
