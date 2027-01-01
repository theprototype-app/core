// 49 J4 — the 3D labels read their font data from THIS deployment, not a CDN. Installed once by
// side-effect import from App.svelte, before any <Text> mounts: troika ignores the setting once
// it has requested its first font.
//
// troika-three-text (threlte's <Text>) resolves glyphs through unicode-font-resolver, whose data
// it fetched from cdn.jsdelivr.net at run time — labels broke offline or behind a blocker, and a
// failed fetch was an uncaught page error (48 G1). The copy under static/ is written by
// scripts/fetch-troika-fonts.cjs (latin/European scripts + the VR panels' symbols); a letter
// outside it comes from the resolver's own CDN, as every letter used to, and a font that does not
// load costs its letters (they draw as boxes), never the label: see labelFontResolver.
//
// Resolved against document.baseURI, so an exported game (relative paths, any folder) finds the
// copy its zip carries.
// @ts-ignore - troika-three-text ships no type declarations (threlte's <Text> dependency)
import { configureTextBuilder, fontResolverWorkerModule } from 'troika-three-text';

/** the data's folder, relative to the app's base */
export const UNICODE_FONTS_PATH = 'fonts/unicode-font-resolver';
/** where the letters we do not ship come from (the resolver's own default) */
export const LABEL_CDN = 'https://cdn.jsdelivr.net/gh/lojjic/unicode-font-resolver@v1.0.1/packages/data';

/** the absolute URL troika is pointed at ('' outside a browser) */
export function unicodeFontsUrl() {
	if (typeof document === 'undefined') return '';
	return new URL(UNICODE_FONTS_PATH, document.baseURI).href.replace(/\/$/, '');
}

/**
 * troika's "which font draws which letter" step, replaced. Its own asked OUR address for fonts we do not ship (the
 * index fell back to the CDN, the font's address did not) and never called back when a font failed, so such a label
 * stayed invisible for ever, and so did every later one with that font.
 *
 * It runs in troika's worker from its SOURCE TEXT: nothing outside this function exists there.
 * @param {any} _resolver troika's own, unused @param {(bytes: ArrayBuffer) => any} parse @param {() => any} makeClient
 */
function labelFontResolver(_resolver, parse, makeClient) {
	const CDN = 'https://cdn.jsdelivr.net/gh/lojjic/unicode-font-resolver@v1.0.1/packages/data';
	// the files under static/fonts/unicode-font-resolver/font-files (troikaFonts.test.js compares)
	const SHIPPED = /^((latin|cyrillic|greek)(-ext)?|vietnamese|symbols-2)\/sans-serif\.normal\.400\.woff$|^latin\/sans-serif\.normal\.700\.woff$/;
	const NORMAL = '/sans-serif.normal.400.woff';
	// a failure is remembered this long, so typing offline does not ask again at every key
	const RETRY = 30000;
	/** @type {Map<string, Promise<any>>} url -> its parsed font, null when it does not load */
	const fonts = new Map();
	let client = makeClient();
	let renewing = false;

	/** @param {Promise<any>} work @param {number} ms @returns {Promise<any>} fails when it takes longer */
	const within = (work, ms) => {
		/** @type {any} */
		let timer;
		return Promise.race([work, new Promise((_, fail) => (timer = setTimeout(() => fail(new Error('no answer')), ms)))]).finally(() => clearTimeout(timer));
	};

	/** @param {string} url @returns {Promise<any>} */
	const load = (url) => {
		let font = fonts.get(url);
		if (!font) {
			const bytes = fetch(url).then((r) => {
				if (!r.ok) throw new Error(r.status + ' ' + r.statusText);
				return r.arrayBuffer();
			});
			// our own files get longer: a slow line is no reason to give up on them
			font = within(bytes, url.startsWith(CDN) ? 20000 : 60000)
				.then((bytes) => Object.assign(parse(bytes), { src: url }))
				.catch((err) => {
					console.warn('3D label font not loaded: ' + url, err);
					setTimeout(() => fonts.delete(url), RETRY);
					return null;
				});
			fonts.set(url, font);
		}
		return font;
	};

	/** the font behind a resolver address, from where it really is @param {string} url @param {string} own */
	const loadNoto = async (url, own) => {
		const file = url.split('/font-files/')[1];
		const ours = own + '/font-files/';
		const theirs = CDN + '/font-files/' + file;
		if (SHIPPED.test(file)) return (await load(ours + file)) || load(theirs);
		const normal = file.split('/')[0] + NORMAL;
		return (await load(theirs)) || (SHIPPED.test(normal) ? load(ours + normal) : null);
	};

	/** the font address of each UTF-16 unit, '' = none @param {string} text @param {any} options @returns {Promise<string[]>} */
	const addresses = async (text, options) => {
		const spread = (/** @type {any} */ got) => Array.from(got.chars, (/** @type {number} */ n) => got.fontUrls[n]);
		const all = await within(client.getFontsForString(text, options), 20000).catch(() => null);
		if (all) return spread(all);
		// part of the index did not load: letter by letter, so only the letters in that part lose their font
		const out = await Promise.all(
			Array.from(text, async (letter) => {
				const one = await within(client.getFontsForString(letter, options), 2000).catch(() => null);
				return one ? spread(one) : Array(letter.length).fill('');
			})
		);
		// the client keeps a failed request for good: start a new one later
		if (!renewing) {
			renewing = true;
			setTimeout(() => {
				client = makeClient();
				renewing = false;
			}, RETRY);
		}
		return out.flat();
	};

	/** @param {string} text @param {any} options @returns {Promise<{ chars: Uint8Array, fonts: any[] }>} */
	const resolve = async (text, { lang, fonts: asked, style, weight, unicodeFontsURL }) => {
		const own = (unicodeFontsURL || CDN).replace(/\/$/, '');
		/** @type {any[]} the font of each UTF-16 unit */
		const picked = Array(text.length).fill(null);
		// the label's own font first (troika's order: the last one listed wins)
		const listed = (Array.isArray(asked) ? asked : asked ? [asked] : []).slice().reverse();
		const mine = (await Promise.all(listed.map((/** @type {any} */ f) => load(f.src || f)))).filter(Boolean);
		let rest = '';
		/** @type {number[]} */
		const restAt = [];
		for (let i = 0; i < text.length; ) {
			const code = /** @type {number} */ (text.codePointAt(i));
			const size = code > 0xffff ? 2 : 1;
			const before = picked[i - 1];
			const space = i > 0 && /\s/.test(text[i]);
			const font = before && (space || before.supportsCodePoint(code)) ? before : space ? null : mine.find((f) => f.supportsCodePoint(code));
			// a gap between two such stretches is a line break, as in troika: a stretch never borrows its neighbour's font
			if (!font && restAt.length && restAt[restAt.length - 1] !== i - 1) {
				rest += '\n';
				restAt.push(-1);
			}
			for (let k = i; k < i + size; k++) {
				if (font) picked[k] = font;
				else {
					rest += text[k];
					restAt.push(k);
				}
			}
			i += size;
		}
		if (rest) {
			const urls = await addresses(rest, {
				lang: lang || undefined,
				style: style === 'italic' ? 'italic' : 'normal',
				// 1 is troika's word for "none asked" (threlte preloads every label's font that way)
				weight: weight > 1 ? weight : weight === 'bold' ? 700 : 400,
				dataUrl: own
			});
			/** @type {Map<string, any>} */
			const got = new Map();
			await Promise.all([...new Set(urls)].map(async (url) => got.set(url, url ? await loadNoto(url, own) : null)));
			restAt.forEach((at, n) => at >= 0 && (picked[at] = got.get(urls[n])));
			// letters left without a font draw as boxes in the latin one, or in any font this label has
			if (picked.includes(null)) {
				const box = (await loadNoto(own + '/font-files/latin' + NORMAL, own)) || picked.find(Boolean);
				// no font at all: the label ends empty, like an empty text
				if (!box) return { chars: new Uint8Array(0), fonts: [] };
				picked.forEach((font, i) => font || (picked[i] = box));
			}
		}
		const used = [...new Set(picked)];
		return { chars: Uint8Array.from(picked, (font) => used.indexOf(font)), fonts: used };
	};

	return (/** @type {string} */ text, /** @type {(got: any) => void} */ done, /** @type {any} */ options = {}) => {
		resolve(text, options)
			.catch((err) => {
				console.error('3D label fonts', err);
				return { chars: new Uint8Array(0), fonts: [] };
			})
			.then(done);
	};
}

// Before the first label: troika sends its worker this text once. (A browser without blob workers runs troika's own
// step on the main thread instead; none we support does.)
fontResolverWorkerModule.workerModuleData.init = labelFontResolver.toString();

if (typeof document !== 'undefined') configureTextBuilder({ unicodeFontsURL: unicodeFontsUrl() });
