// @ts-nocheck - troika-three-text ships no types
// 3D labels never wait for ever on a letter our shipped fonts lack (src/lib/troikaFonts.js).
//
// troika runs its typesetter from strings in a worker; this rebuilds that worker's modules from the SAME strings (so
// it is the code a label runs), with a fake network: our address serves static/, the CDN is up, down, or silent.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { typesetterWorkerModule } from 'troika-three-text';
import { LABEL_CDN } from '../../src/lib/troikaFonts.js';

const DATA = join(process.cwd(), 'static/fonts/unicode-font-resolver');
const OWN = 'https://app.test/fonts/unicode-font-resolver';
const shipped = readdirSync(join(DATA, 'font-files')).filter((n) => !n.includes('.'));

/** a codepoint-index entry: one bit a letter, six to a character @param {number[]} codes */
function bits(codes) {
	const six = new Array(43).fill(0);
	for (const c of codes) six[Math.floor((c & 255) / 6)] |= 1 << (c & 255) % 6;
	return six.map((n) => String.fromCharCode(n + 48)).join('');
}
const json = (value) => Buffer.from(JSON.stringify([1, value]));
const latin = readFileSync(join(DATA, 'font-files/latin/sans-serif.normal.400.woff'));
const FAR = { 'jp-57': [0x258f, 0x65e5], 'kr-1': [0xd55c], emoji: [0x1f984] };
/** what the CDN holds beyond our copy: a slice per script, drawn with the latin file's bytes @param {string} rel */
function cdnFile(rel) {
	if (existsSync(join(DATA, rel))) return readFileSync(join(DATA, rel));
	const [kind, id] = rel.split(/[/.]/);
	if (kind === 'font-meta' && FAR[id])
		return json({ id, ranges: FAR[id].map((c) => 'U+' + c.toString(16)).join(','), typeforms: { 'sans-serif': { normal: [400] } } });
	if (kind === 'font-files') return latin;
	const block = parseInt(rel.split('/').pop(), 16);
	const here = Object.entries(FAR).filter(([, codes]) => codes.some((c) => (c & ~255) === block));
	return here.length ? json({ '.': Object.fromEntries(here.map(([f, codes]) => [f, bits(codes.filter((c) => (c & ~255) === block))])) }) : null;
}

/** the label worker, with its own caches @param {'up' | 'down' | 'silent'} cdn @param {boolean} [own] */
function labelWorker(cdn, own = true) {
	const net = { cdn, own, asked: [] };
	const reply = async (url) => {
		net.asked.push(url);
		const ours = url.startsWith(OWN + '/');
		if (!ours && net.cdn === 'silent') return new Promise(() => {});
		if (ours ? !net.own : net.cdn === 'down') throw new TypeError('Failed to fetch');
		const rel = url.slice((ours ? OWN : LABEL_CDN).length + 1);
		const body = ours ? existsSync(join(DATA, rel)) && readFileSync(join(DATA, rel)) : cdnFile(rel);
		return body ? new Response(new Uint8Array(body)) : new Response('', { status: 404, statusText: 'Not Found' });
	};
	class XHR {
		open(_m, url) { this.url = url; }
		send() {
			reply(this.url).then(
				async (r) => { this.status = r.status; this.statusText = r.statusText; this.response = await r.arrayBuffer(); this.onload(); },
				(e) => this.onerror(e)
			);
		}
	}
	const quiet = { ...console, error() {}, warn() {}, debug() {} };
	const made = new Map();
	const build = (mod) => {
		if (!mod?.isWorkerModule) return mod;
		if (!made.has(mod.id)) {
			const deps = (mod.dependencies || []).map(build);
			made.set(mod.id, new Function('self', 'fetch', 'XMLHttpRequest', 'console', `return (\n${mod.init}\n)`)(globalThis, reply, XHR, quiet)(...deps));
		}
		return made.get(mod.id);
	};
	const setter = build(typesetterWorkerModule.workerModuleData);
	/** glyph count, or HANGS */
	const draw = (text, more = {}) =>
		new Promise((done) => {
			const late = realTimeout(() => done('HANGS'), 1500);
			setter.typeset({ text, font: [], fontWeight: 'normal', unicodeFontsURL: OWN, ...more }, (r) => {
				clearTimeout(late);
				done(r.glyphIds.length);
			});
		});
	return { net, draw };
}
const realTimeout = setTimeout;
afterEach(() => vi.useRealTimers());

const LABELS = [['Hi', 2], ['Hi▏', 3], ['Hi│', 3], ['Hi▏', 3], ['日 a', 2], ['日 b', 2], ['한 a', 2], ['한 b', 2], ['🦄 a', 2], ['🦄 b', 2], ['Привет', 6]];

describe('a 3D label always gets drawn', () => {
	for (const cdn of ['up', 'down'])
		it(`the CDN is ${cdn}: every label draws, in the card's order`, async () => {
			const { draw } = labelWorker(cdn);
			const got = [];
			for (const [text] of LABELS) got.push([text, await draw(text)]);
			expect(got).toEqual(LABELS);
		});

	it('a font we do not ship is asked at the CDN, never at our address', async () => {
		const { net, draw } = labelWorker('up');
		for (const [text] of LABELS) await draw(text);
		const fonts = net.asked.filter((u) => u.includes('/font-files/'));
		expect(fonts).toContain(LABEL_CDN + '/font-files/jp-57/sans-serif.normal.400.woff');
		for (const u of fonts) expect(u.startsWith(OWN)).toBe(shipped.some((id) => u.includes(`/font-files/${id}/`)));
		expect(new Set(fonts).size).toBe(fonts.length);
	});

	it('bold in a script whose bold we do not ship: the CDN, and with it down our normal weight', async () => {
		const up = labelWorker('up');
		expect(await up.draw('Привет', { fontWeight: 'bold' })).toBe(6);
		expect(up.net.asked).toContain(LABEL_CDN + '/font-files/cyrillic/sans-serif.normal.700.woff');
		const down = labelWorker('down');
		expect(await down.draw('Привет', { fontWeight: 'bold' })).toBe(6);
		expect(down.net.asked).toContain(OWN + '/font-files/cyrillic/sans-serif.normal.400.woff');
	});

	it('no weight asked (how threlte preloads each label) is our normal weight, not a thin one from afar', async () => {
		const { net, draw } = labelWorker('up');
		expect(await draw('Hi', { fontWeight: undefined })).toBe(2);
		expect(net.asked.filter((u) => u.includes('/font-files/'))).toEqual([OWN + '/font-files/latin/sans-serif.normal.400.woff']);
	});

	it("a label's own font that fails to load is drawn in ours", async () => {
		const { draw } = labelWorker('up');
		expect(await draw('Hi', { font: [{ src: OWN + '/nope.woff' }] })).toBe(2);
	});

	it('nothing loads at all: the label finishes empty', async () => {
		expect(await labelWorker('down', false).draw('Hi')).toBe(0);
	});

	it('a CDN that never answers holds a label for seconds, not for ever; back up, the letter comes', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout'] });
		const { net, draw } = labelWorker('silent');
		const label = draw('Hi 日');
		await vi.advanceTimersByTimeAsync(45000);
		expect(await label).toBe(3);
		// and the same when the index came but the font itself does not
		const late = labelWorker('up');
		await late.draw('日');
		late.net.cdn = 'silent';
		const sign = late.draw('한');
		await vi.advanceTimersByTimeAsync(45000);
		expect(await sign).toBe(1);
		net.cdn = 'up';
		await vi.advanceTimersByTimeAsync(60000);
		net.asked.length = 0;
		expect(await draw('日')).toBe(1);
		expect(net.asked).toContain(LABEL_CDN + '/font-files/jp-57/sans-serif.normal.400.woff');
	});
});

describe('the loader knows what we ship', () => {
	it('its SHIPPED list is exactly the font files in static/, its CDN the one the copy came from', () => {
		const source = readFileSync('src/lib/troikaFonts.js', 'utf8');
		const list = new RegExp(source.match(/const SHIPPED = \/(.+)\/;/)[1]);
		const files = shipped.flatMap((id) => readdirSync(join(DATA, 'font-files', id)).map((f) => `${id}/${f}`));
		expect(files.filter((f) => !list.test(f))).toEqual([]);
		// every id and weight the pattern could name is there
		const could = ['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext', 'greek', 'greek-ext', 'vietnamese', 'symbols-2', 'math', 'jp-57'].flatMap((id) => [400, 700].map((w) => `${id}/sans-serif.normal.${w}.woff`));
		expect(could.filter((f) => list.test(f)).sort()).toEqual(files.sort());
		expect(source.split(`'${LABEL_CDN}'`).length).toBe(3);
		expect(readFileSync('scripts/fetch-troika-fonts.cjs', 'utf8')).toContain(`'${LABEL_CDN}'`);
	});
});

describe('the signs the VR panels write', () => {
	it('are all in a font we ship', async () => {
		const files = ['src/components/play', 'src/lib/vr'].flatMap((d) =>
			readdirSync(d).filter((f) => /\.(svelte|js)$/.test(f) && (d.endsWith('vr') || f.startsWith('VR'))).map((f) => join(d, f))
		);
		expect(files.length).toBeGreaterThan(30);
		const missing = [];
		const { net, draw } = labelWorker('up');
		for (const file of files) {
			const code = readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, '$1');
			for (const sign of new Set(code.match(/[^\x00-\x7f]/gu))) {
				net.asked.length = 0;
				await draw(sign);
				const far = net.asked.find((u) => u.startsWith(LABEL_CDN) && u.includes('/font-files/')) || net.asked.find((u) => /font-files\/(?!latin|cyr|greek|viet|symbols-2)/.test(u));
				if (far) missing.push(`${file} ${sign} ${far.split('/font-files/')[1]}`);
			}
		}
		expect(missing).toEqual([]);
	});
});
