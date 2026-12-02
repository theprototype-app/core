// menu-on-demand-190: find the lazy chunks of a SERVED app by what survives a build -- the import graph of the
// bundle the page really loads and a module marker in the chunk body -- never by a source file name (a built app
// renames every file; the old detector read the local .svelte-kit manifest and was blind on a deployed or rebuilt app).
// A dev server serves one module per source file, so there is no chunk: discover() answers { built: false }.
const http = require('http');
const https = require('https');

/** @param {string} url @returns {Promise<{ status: number, body: string }>} */
function get(url) {
	return new Promise((resolve) => {
		const mod = url.startsWith('https:') ? https : http;
		mod
			.get(url, { rejectUnauthorized: false }, (res) => {
				let body = '';
				res.setEncoding('utf8');
				res.on('data', (c) => (body += c));
				res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
			})
			.on('error', () => resolve({ status: 0, body: '' }));
	});
}

const STATIC_RE = /(?:\bfrom|\bimport)\s*["'`]((?:\.{1,2}\/|\/_app\/)[^"'`]+\.js)["'`]/g;
const DYNAMIC_RE = /\bimport\(\s*["'`]((?:\.{1,2}\/|\/_app\/)[^"'`]+\.js)["'`]\s*\)/g;
const HTML_RE = /\/_app\/immutable\/[^"'\s)<>]+?\.js/g;

/** @param {string} base the app origin, e.g. https://host:5173/ */
function makeGraph(base) {
	/** @type {Map<string, Promise<string>>} */
	const bodies = new Map();
	const load = (/** @type {string} */ u) => {
		if (!bodies.has(u)) bodies.set(u, get(u).then((r) => (r.status === 200 ? r.body : '')));
		return /** @type {Promise<string>} */ (bodies.get(u));
	};
	const resolve = (/** @type {string} */ spec, /** @type {string} */ from) => new URL(spec, from).href;
	/** @param {string} body @param {string} from @param {RegExp} re */
	const refs = (body, from, re) => [...body.matchAll(new RegExp(re.source, 'g'))].map((m) => resolve(m[1], from));

	/** the static closure of a page: what its boot downloads before the first frame */
	async function boot(/** @type {string} */ pagePath) {
		const html = (await get(new URL(pagePath, base).href)).body;
		const seen = new Set();
		const queue = [...new Set([...html.matchAll(HTML_RE)].map((m) => resolve(m[0], base)))];
		while (queue.length) {
			const u = /** @type {string} */ (queue.pop());
			if (seen.has(u)) continue;
			seen.add(u);
			for (const r of refs(await load(u), u, STATIC_RE)) queue.push(r);
		}
		return { html, files: seen };
	}

	/** every file reachable through static OR dynamic imports from the boot files */
	async function reachable(/** @type {Set<string>} */ start) {
		const seen = new Set();
		let queue = [...start];
		while (queue.length) {
			const batch = queue.splice(0, 24).filter((u) => !seen.has(u));
			for (const u of batch) seen.add(u);
			const bodies2 = await Promise.all(batch.map(load));
			batch.forEach((u, i) => {
				for (const r of [...refs(bodies2[i], u, STATIC_RE), ...refs(bodies2[i], u, DYNAMIC_RE)]) if (!seen.has(r)) queue.push(r);
			});
		}
		return seen;
	}
	return { boot, reachable, load };
}

/** The markers: strings that survive minification (event / action ids and enum values the code compares against). */
const MENU = (/** @type {string} */ b) => b.includes('vec:pen-finish') && b.includes('vector.pen-finish');
// the core chunk is vectorCore.js + loftCore.js (108 M3): the Loft gtype name and the vector join 'miter' meet only there
const CORE = (/** @type {string} */ b) => b.includes('`Loft`') && b.includes('`sweep`') && /\bmiter:/.test(b) && !MENU(b);

/**
 * @param {string} base the served app origin
 * @returns {Promise<{ built: boolean, menuChunk: string | null, coreChunk: string | null, boot: Record<string, Set<string>>, menuInBoot: Record<string, boolean>, coreInBoot: Record<string, boolean>, menuBody: string }>}
 */
async function discover(base) {
	const g = makeGraph(base);
	const editor = await g.boot('');
	const built = /_app\/immutable\//.test(editor.html) && !/@vite\/client/.test(editor.html);
	const none = { built, menuChunk: null, coreChunk: null, boot: {}, menuInBoot: {}, coreInBoot: {}, menuBody: '' };
	if (!built) return none;
	const play = await g.boot('play');
	const all = await g.reachable(new Set([...editor.files, ...play.files]));
	/** @type {string | null} */
	let menu = null;
	/** @type {string | null} */
	let core = null;
	let menuBody = '';
	for (const u of all) {
		const b = await g.load(u);
		if (!menu && MENU(b)) {
			menu = u;
			menuBody = b;
		} else if (!core && CORE(b) && ![...editor.files].includes(u)) core = u;
	}
	const path = (/** @type {string | null} */ u) => (u ? new URL(u).pathname : null);
	const boots = { editor: editor.files, play: play.files };
	return {
		built,
		menuChunk: path(menu),
		coreChunk: path(core),
		boot: boots,
		menuInBoot: Object.fromEntries(Object.entries(boots).map(([k, f]) => [k, !!menu && f.has(menu)])),
		coreInBoot: Object.fromEntries(Object.entries(boots).map(([k, f]) => [k, !!core && f.has(core)])),
		menuBody
	};
}

discover.get = get;
module.exports = { discover };
