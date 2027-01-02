// @ts-nocheck: plain fixtures
// The hair map: colours by place on the scalp and by step from root to tip, as one short string in the hair record.
import { describe, it, expect } from 'vitest';
import { PLACES, STEPS, emptyMap, readMap, writeMap, placeAt, wayTo, colourAt, startStroke, colourRegion, REGIONS, LAYERS, WIDTHS } from '../../src/lib/hair/hairMap.js';
import { hairOf, hairPresetOf, hairStyleOf, HAIR_DEFAULTS, MAP_MOST } from '../../src/lib/hair/hairCore.js';

const RED = '#e6397c', GOLD = '#f4c542', BLUE = '#2f6fe0';
const close = (a, b, by = 12) => a.forEach((v, i) => expect(Math.abs(v - b[i]), `${a} against ${b}`).toBeLessThanOrEqual(by));
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

describe('a place on the scalp', () => {
	it('comes back from its own way out, all over the head', () => {
		for (const d of [[0, 1, 0], [0.6, 0.8, 0], [0, 0.2, 0.98], [-0.7, -0.3, 0.65], [0, 0, -1]]) {
			const l = Math.hypot(...d), [u, v] = placeAt(...d), w = wayTo(u, v);
			w.forEach((x, i) => expect(x).toBeCloseTo(d[i] / l, 5));
		}
	});
	it('has the other side of the head at the mirrored place', () => {
		const [u, v] = placeAt(0.5, 0.6, 0.3), [u2, v2] = placeAt(-0.5, 0.6, 0.3);
		expect(u2).toBeCloseTo(1 - u, 6);
		expect(v2).toBeCloseTo(v, 6);
	});
	it('is a number for the very middle and for the point straight down', () => {
		for (const d of [[0, 0, 0], [0, -1, 0], [NaN, 0, 0]]) placeAt(...d).forEach((x) => expect(Number.isFinite(x) && x >= 0 && x <= 1).toBe(true));
	});
});

describe('the string', () => {
	it('brings the colours back, near enough, and where the hair starts', () => {
		const m = emptyMap(0.4);
		startStroke(m, { colour: RED, size: 0.5, strength: 1 }).dab([0.5, 0.7, 0.2], 0.5);
		const back = readMap(writeMap(m));
		expect(back.at).toBeCloseTo(0.4, 2);
		const c = colourAt(back, [0.5, 0.7, 0.2], 0.5);
		close(c.slice(0, 3), rgb(RED));
		expect(c[3]).toBeGreaterThan(240);
		expect(colourAt(back, [-0.5, 0.7, 0.2], 0.5)[3]).toBe(0);
	});
	it('is the same string for the same map, also after a round trip', () => {
		const m = emptyMap();
		startStroke(m, { colour: GOLD, size: 0.6, strength: 0.7, mirror: true }).dab([0.3, 0.8, 0.4], 0.8);
		const s = writeMap(m);
		expect(writeMap(readMap(s))).toBe(s);
	});
	it('keeps a colour as it was picked, one step off at most on a head full of scribble', () => {
		const m = emptyMap();
		colourRegion(m, 'front', { colour: '#e9dcc0' });
		expect(colourAt(readMap(writeMap(m)), [0, 0.3, 1], 0.5)).toEqual([0xe9, 0xdc, 0xc0, 255]);
		colourRegion(m, 'all', { colours: ['#3a2417', '#c49a55', '#e9dcc0'], strength: 0.9 });
		for (let i = 0; i < 40; i++) startStroke(m, { colour: ['#19b5b0', '#e6397c', '#f4c542'][i % 3], size: 0.25 }).dab([Math.sin(i * 7), Math.cos(i * 3), Math.sin(i * 5)], (i % 9) / 8);
		const text = writeMap(m), back = readMap(text);
		expect(text.length).toBeGreaterThan(12000);
		for (let p = 0; p < m.rgba.length; p += 4) if (back.rgba[p + 3]) for (let k = 0; k < 3; k++) expect(Math.abs(back.rgba[p + k] - m.rgba[p + k])).toBeLessThanOrEqual(1);
	});
	it('is null for a map with nothing on it', () => expect(writeMap(emptyMap())).toBe(null));
	it('never outgrows its room, even for a head of noise', () => {
		const m = emptyMap();
		let seed = 7;
		for (let i = 0; i < m.rgba.length; i++) m.rgba[i] = (seed = (seed * 1664525 + 1013904223) >>> 0) >>> 24;
		const s = writeMap(m);
		expect(s.length).toBeLessThanOrEqual(MAP_MOST);
		expect(readMap(s)).not.toBe(null);
	});
	it('refuses what is no map, and a small one that says it is huge', async () => {
		const { deflateSync } = await import('fflate');
		const bomb = 'h1.' + Buffer.from(deflateSync(new Uint8Array(20_000_000))).toString('base64');
		for (const s of [null, '', 'h1.', 'h1.####', 'h2.AAAA', 'h1.' + 'A'.repeat(400), bomb]) expect(readMap(s)).toBe(null);
	});
});

describe('a stroke', () => {
	it('goes no deeper than its strength, however often it passes', () => {
		const m = emptyMap(), s = startStroke(m, { colour: RED, size: 0.5, strength: 0.5 });
		for (let i = 0; i < 20; i++) s.dab([0, 1, 0], 0.5);
		const a = colourAt(m, [0, 1, 0], 0.5)[3];
		expect(a).toBeGreaterThan(110);
		expect(a).toBeLessThan(135);
	});
	it('colours only here, and the whole hair when asked', () => {
		const here = emptyMap(), whole = emptyMap();
		startStroke(here, { colour: RED, size: 0.5 }).dab([0, 1, 0], 0.9);
		startStroke(whole, { colour: RED, size: 0.5, strength: 1, where: 'whole' }).dab([0, 1, 0], 0.9);
		expect(colourAt(here, [0, 1, 0], 0.1)[3]).toBe(0);
		expect(colourAt(whole, [0, 1, 0], 0.1)[3]).toBeGreaterThan(200);
	});
	it('blends two and three colours from the roots to the tips', () => {
		const m = emptyMap();
		startStroke(m, { colours: [RED, GOLD, BLUE], size: 0.5, where: 'whole' }).dab([0, 1, 0], 0.5);
		close(colourAt(m, [0, 1, 0], 0).slice(0, 3), rgb(RED));
		close(colourAt(m, [0, 1, 0], 1).slice(0, 3), rgb(BLUE));
		close(colourAt(m, [0, 1, 0], 0.5).slice(0, 3), rgb(GOLD), 45);
	});
	it('paints both sides with the mirror on', () => {
		const m = emptyMap();
		startStroke(m, { colour: RED, size: 0.3, mirror: true }).dab([0.7, 0.5, 0.1], 0.5);
		expect(colourAt(m, [-0.7, 0.5, 0.1], 0.5)).toEqual(colourAt(m, [0.7, 0.5, 0.1], 0.5));
	});
	it('takes colour off again, to nothing', () => {
		const m = emptyMap();
		startStroke(m, { colour: RED, size: 0.5, where: 'whole' }).dab([0, 1, 0], 0.5);
		startStroke(m, { erase: true, size: 1.5, where: 'whole', strength: 1 }).dab([0, 1, 0], 0.5);
		expect(writeMap(m)).toBe(null);
	});
	it('puts everything back when it is given up', () => {
		const m = emptyMap();
		colourRegion(m, 'tips', { colour: GOLD });
		const before = writeMap(m), s = startStroke(m, { colour: RED, size: 1 });
		s.dab([0, 1, 0], 0.9);
		expect(writeMap(m)).not.toBe(before);
		s.cancel();
		expect(writeMap(m)).toBe(before);
	});
});

describe('a region by name', () => {
	const at = (region, way, t) => {
		const m = emptyMap();
		colourRegion(m, region, { colour: RED });
		return colourAt(m, way, t)[3];
	};
	it('is where its name says', () => {
		const up = [0, 1, 0.05], low = [0.6, 0.05, -0.6];
		expect([at('all', up, 0), at('all', low, 1)].every((a) => a > 200)).toBe(true);
		expect(at('roots', up, 0)).toBeGreaterThan(200);
		expect(at('roots', up, 1)).toBe(0);
		expect(at('tips', up, 1)).toBeGreaterThan(200);
		expect(at('tips', up, 0)).toBe(0);
		expect(at('inside', [0.4, -0.35, -0.6], 0.5)).toBeGreaterThan(200);
		expect(at('inside', up, 0.5)).toBe(0);
		expect(at('front', [0.2, 0.6, 0.7], 0.5)).toBeGreaterThan(200);
		expect(at('front', [0, 0.6, -0.7], 0.5)).toBe(0);
		// the figure's own left: it looks along +z, so its left hand is at +x
		expect(at('left', [0.7, 0.5, 0], 0.5)).toBeGreaterThan(200);
		expect(at('left', [-0.7, 0.5, 0], 0.5)).toBe(0);
		expect(at('right', [-0.7, 0.5, 0], 0.5)).toBeGreaterThan(200);
	});
	it('inside has no level edge across the back: it comes in slowly, down the head and along each hair', () => {
		const back = (y, t) => at('inside', [0.05, y, -Math.sqrt(1 - y * y)], t);
		const down = [0.5, 0.35, 0.2, 0.05, -0.1, -0.25, -0.4].map((y) => back(y, 1));
		expect(Math.max(...down.slice(1).map((a, i) => a - down[i]))).toBeLessThan(110);
		expect(back(0.05, 0)).toBeLessThan(0.6 * back(0.05, 0.6));
	});
	it('a blend is further on where the hair starts low: a nape is not all root colour', () => {
		const m = emptyMap();
		colourRegion(m, 'all', { colours: ['#000000', '#808080', '#ffffff'] });
		expect(colourAt(m, [0, 1, 0.05], 0)[0]).toBeLessThan(8);
		expect(colourAt(m, [0.1, -0.4, -0.9], 0)[0]).toBeGreaterThan(110);
		expect(colourAt(m, [0.1, -0.4, -0.9], 1)[0]).toBe(255);
	});
	it('says no to a name it does not know', () => {
		expect(colourRegion(emptyMap(), 'toes', { colour: RED })).toBe(false);
		expect(REGIONS).toContain('tips');
	});
	it('face takes the locks beside the face, less over the top, and its highlights stay off the soft edge', () => {
		const m = emptyMap();
		colourRegion(m, 'face', { colour: RED });
		colourRegion(m, 'all', { colour: RED, layer: 'lights', strength: 0.6 }, 'face');
		const much = (/** @type {number} */ z, y = 0.2, layer = 'hand', t = 0.5) => colourAt(m, [Math.sqrt(1 - z * z - y * y), y, z], t, layer)[3];
		expect(much(0.42)).toBe(255);
		expect(much(0)).toBeGreaterThan(30);
		expect(much(0)).toBeLessThan(130);
		expect(much(-0.3)).toBe(0);
		expect(much(0.25, 0.85, 'hand', 0)).toBeLessThan(110); // (the crown keeps most of its own colour)
		// it lets go of the crown bit by bit down the hair: all at one height it was a dark block over the light lock
		const down = [0, 0.15, 0.3, 0.45, 0.6, 0.75].map((t) => much(0.25, 0.85, 'hand', t));
		down.slice(1).forEach((v, i) => (expect(v).toBeGreaterThanOrEqual(down[i]), expect(v - down[i]).toBeLessThan(60)));
		expect(much(0.25, 0.85, 'hand', 0.6)).toBeGreaterThan(180); // (what hangs down from it does not)
		expect(much(0.42, 0.2, 'lights')).toBeGreaterThan(140);
		expect(much(0.05, 0.2, 'lights')).toBe(0);
		// the lock that grows at the forehead and lies back over the crown is not light from its root: it was a bright loop there
		expect(much(0.5, 0.85, 'lights', 0)).toBe(0);
		expect(much(0.5, 0.85, 'hand', 0)).toBeLessThan(60);
		expect(much(0.5, 0.85, 'lights', 0.6)).toBeGreaterThan(100);
		expect(much(0.6, 0.2, 'lights', 0)).toBeGreaterThan(140); // (beside the face it is)
	});
	it('highlights all over leave out what hangs low at the back, and most of what is right beside the face', () => {
		const m = emptyMap();
		colourRegion(m, 'all', { colour: RED, layer: 'lights', strength: 0.5 });
		const much = (/** @type {number[]} */ way) => colourAt(m, way, 0.5, 'lights')[3];
		expect(much([0.8, 0.6, 0])).toBeGreaterThan(110);
		expect(much([0, 0.6, -0.8])).toBeGreaterThan(110);
		expect(much([0, -0.6, -0.8])).toBe(0);
		expect(much([0.6, 0.1, 0.79])).toBeLessThan(60);
		expect(much([0.6, 0.1, 0.79])).toBeGreaterThan(20);
		// a named part gets what was asked for
		const back = emptyMap();
		colourRegion(back, 'all', { colour: RED, layer: 'lights', strength: 0.5 }, 'inside');
		expect(colourAt(back, [0, -0.6, -0.8], 0.5, 'lights')[3]).toBeGreaterThan(60);
	});
	it('stays well inside its room, all of them together', () => {
		const m = emptyMap();
		REGIONS.forEach((r, i) => colourRegion(m, r, { colour: [RED, GOLD, BLUE][i % 3], strength: 0.6 }));
		expect(writeMap(m).length).toBeLessThan(0.6 * MAP_MOST);
	});
});

describe('in the hair record', () => {
	const map = () => {
		const m = emptyMap();
		colourRegion(m, 'tips', { colour: RED });
		return writeMap(m);
	};
	it('is kept as it came, and an old record has none', () => {
		const s = map();
		expect(hairOf({ map: s }).map).toBe(s);
		expect(hairOf({}).map).toBe(null);
		expect(HAIR_DEFAULTS.map).toBe(null);
	});
	it('is dropped when it is no such string or too long', () => {
		for (const bad of [5, {}, ['h1.AAAA'], '<svg>', 'h1.AA AA', 'h1.' + 'A'.repeat(MAP_MOST)]) expect(hairOf({ map: bad }).map).toBe(null);
	});
	it('makes it no other look and no other cut', () => {
		expect(hairPresetOf({ ...HAIR_DEFAULTS, map: map() })).toBe('natural');
		expect(hairStyleOf({ ...HAIR_DEFAULTS, map: map() })).toBe('none');
	});
	it('has room for every place and step', () => expect(PLACES * PLACES * STEPS * 4 * LAYERS.length).toBe(emptyMap().rgba.length));
});

/** what is left of a shader for a material with these of the three defines @param {string} text @param {string[]} has */
function leftOf(text, has) {
	/** one a nesting: null = not ours, else is this side of it read @type {(boolean | null)[]} */
	const open = [];
	return text.split('\n').filter((line) => {
		const [, word, name] = line.match(/^\s*#(ifdef|ifndef|if|else|endif)\b\s*(\w*)/) ?? [];
		const ours = /^HS_(HAND|LAYERS|LAID)$/.test(name ?? '');
		if (word === 'endif') return open.pop() === null && !open.includes(false);
		if (word === 'else' && open.at(-1) !== null) return void open.push(!open.pop());
		if (word && word !== 'else') open.push(ours ? has.includes(name) === (word === 'ifdef') : null);
		return !(word && word !== 'else' && ours) && !open.includes(false);
	}).join('\n');
}

describe('hair without colours', () => {
	it('carries none of their work: it is only in programs with the define', async () => {
		const THREE = await import('three');
		const { strandVertex, strandFragment, phoneVertex } = await import('../../src/lib/hair/hairShader.js');
		const { wetCurlsVertex, wetCurlsFragment } = await import('../../src/lib/hair/wetCurls.js');
		const { vertexShader: v, fragmentShader: f } = THREE.ShaderLib.physical;
		for (const text of [strandVertex(v, true), strandVertex(v, true, undefined, false, true), strandFragment(f, { counted: true }), phoneVertex(v), phoneVertex(v, { wet: true }), wetCurlsVertex(v), wetCurlsFragment(f)]) {
			expect(text).toContain('#ifdef HS_HAND');
			expect(leftOf(text, [])).not.toMatch(/vHsHand|hsMap\b|hsMapOf/);
		}
	});
});

describe('hair with colours in the first layer alone', () => {
	const ofLayers = /\bhm(All|Side|Top|Low)\b|\b(eye1|now1|toward1|past1|inside1|low1)\b/;
	it('carries nothing of the other layers, and its place does not hang on its colour', async () => {
		const THREE = await import('three');
		const { strandVertex, phoneVertex, hairFragment } = await import('../../src/lib/hair/hairShader.js');
		const { wetCurlsVertex } = await import('../../src/lib/hair/wetCurls.js');
		const { vertexShader: v, fragmentShader: f } = THREE.ShaderLib.physical;
		const code = (text, has) => leftOf(text, has).replace(/\/\/.*$/gm, '');
		for (const text of [strandVertex(v, true), strandVertex(v, true, undefined, false, true), phoneVertex(v), phoneVertex(v, { wet: true }), wetCurlsVertex(v), hairFragment(f, true), hairFragment(f, false)]) {
			const [one, all] = [code(text, ['HS_HAND']), code(text, ['HS_HAND', 'HS_LAYERS'])];
			expect(one).toMatch(/hmLit\(hmRead\(h[rs]Map, way,/);
			expect(one).not.toMatch(ofLayers);
			expect(all).toMatch(/hmAll\(h[rs]Map, way,/);
			expect(all).not.toMatch(/hmLit\(hmRead\(h[rs]Map, way,/);
			if (!text.includes('hrPaint(')) expect(all).toMatch(/if \(hmTop > 0\.0 .*gl_Position/);
		}
	});
	it('is told from its record, and from what is being painted', async () => {
		const { handLevel, handDefines } = await import('../../src/lib/hair/hairMapShader.js');
		const m = emptyMap();
		colourRegion(m, 'tips', { colour: RED });
		const one = writeMap(m);
		colourRegion(m, 'all', { colour: GOLD, strength: 0.4, layer: 'lights' });
		const more = writeMap(m);
		expect([null, one, more].map((t) => handLevel(t))).toEqual([0, 1, 2]);
		expect([0, 1, 2, 4].map((x) => handLevel(null, x))).toEqual([0, 1, 2, 2]);
		expect(handLevel(one, 3)).toBe(2); // its first highlight is being painted
		expect([0, 1, 2].map((l) => Object.keys(handDefines({ STANDARD: '' }, l)))).toEqual([['STANDARD'], ['STANDARD', 'HS_HAND'], ['STANDARD', 'HS_HAND', 'HS_LAYERS']]);
	});
});

describe('the scalp under strands, on a head with highlights', () => {
	it('reads them worked out beforehand: two reads of a small picture, and nothing of the layers is in its program', async () => {
		const THREE = await import('three');
		const { hairFragment } = await import('../../src/lib/hair/hairShader.js');
		for (const low of [true, false]) {
			const text = leftOf(hairFragment(THREE.ShaderLib.physical.fragmentShader, low), ['HS_HAND', 'HS_LAID']).replace(/\/\/.*$/gm, '');
			expect(text.match(/texture2D\(hrLaid,/g)?.length).toBe(2);
			expect(text).not.toMatch(/\bhm(All|Side|Top|Low)\b|\bhrMap\b|\bstreak\b|\btress\b/);
		}
	});
	it('asks for that program with a define of its own, and for the other one without strands', async () => {
		const { handDefines } = await import('../../src/lib/hair/hairMapShader.js');
		const under = handDefines({ STANDARD: '' }, 2, true);
		expect(Object.keys(under)).toEqual(['STANDARD', 'HS_HAND', 'HS_LAID']);
		expect(Object.keys(handDefines(under, 2))).toEqual(['STANDARD', 'HS_HAND', 'HS_LAYERS']);
		expect(Object.keys(handDefines({}, 1, true))).toEqual(['HS_HAND']);
	});
});

describe('highlights, one strand and the colour inside', () => {
	const UP2 = [0, 1, 0], LOW = [0, -0.4, -1];
	it('keeps a head with one layer as it was written before, and brings all three back', () => {
		const m = emptyMap();
		colourRegion(m, 'tips', { colour: RED });
		expect(writeMap(m).startsWith('h1.')).toBe(true);
		colourRegion(m, 'all', { colour: GOLD, strength: 0.4, layer: 'lights' });
		colourRegion(m, 'all', { colour: BLUE, layer: 'inner' });
		m.wide = 2;
		const text = writeMap(m), back = readMap(text);
		expect(text.startsWith('h2.')).toBe(true);
		expect(back.wide).toBe(2);
		close(colourAt(back, UP2, 1, 'hand').slice(0, 3), rgb(RED));
		close(colourAt(back, UP2, 0.5, 'lights'), [...rgb(GOLD), 102]);
		close(colourAt(back, UP2, 0.5, 'inner').slice(0, 3), rgb(BLUE));
		expect(hairOf({ style: 'long', map: text }).map).toBe(text);
	});
	it('leaves the other layers alone, and Take off clears them all', () => {
		const m = emptyMap();
		startStroke(m, { colour: GOLD, layer: 'lights', where: 'whole', size: 0.5, strength: 0.5 }).dab(UP2, 0.5);
		expect(colourAt(m, UP2, 0.5, 'hand')[3]).toBe(0);
		startStroke(m, { colour: RED, where: 'whole', size: 0.5, strength: 1 }).dab(UP2, 0.5);
		startStroke(m, { erase: true, where: 'whole', size: 0.8, strength: 1 }).dab(UP2, 0.5);
		for (const l of LAYERS) expect(colourAt(m, UP2, 0.5, l)[3]).toBe(0);
	});
	it('a second stroke of highlights makes no more of them than the brush says', () => {
		const m = emptyMap();
		for (let i = 0; i < 4; i++) startStroke(m, { colour: GOLD, layer: 'lights', where: 'whole', size: 0.5, strength: 0.4 }).dab(UP2, 0.5);
		close([colourAt(m, UP2, 0.5, 'lights')[3]], [102], 2);
	});
	it('one strand is narrow', () => {
		const m = emptyMap();
		startStroke(m, { colour: BLUE, layer: 'lights', where: 'whole', size: 0.115, soft: 0.35, strength: 1 }).dab(LOW, 0.5);
		expect(colourAt(m, LOW, 0.5, 'lights')[3]).toBeGreaterThan(120);
		let places = 0;
		const from = PLACES * PLACES * STEPS * 4;
		for (let i = 0; i < PLACES * PLACES; i++) if (m.rgba[from + i * 4 + 3] > 60) places++;
		expect(places).toBeGreaterThan(0);
		expect(places).toBeLessThanOrEqual(6);
	});
	it('balayage has more of them toward the tips', () => {
		const m = emptyMap();
		colourRegion(m, 'lengths', { colour: GOLD, layer: 'lights', strength: 0.8 });
		const much = [0, 0.4, 1].map((t) => colourAt(m, UP2, t, 'lights')[3]);
		expect(much[0]).toBeLessThan(much[1]);
		expect(much[1]).toBeLessThan(much[2]);
	});
	it('a later change keeps the first colour further down', () => {
		const [early, late] = [0.3, 0.75].map((turn) => (colourRegion.length, ((m) => (colourRegion(m, 'all', { colours: ['#000000', '#ffffff'], turn }), colourAt(m, UP2, 0.5)[0]))(emptyMap())));
		expect(early).toBeGreaterThan(late + 60);
	});
	it('refuses layers and widths it does not know', async () => {
		const { deflateSync, inflateSync } = await import('fflate');
		const m = emptyMap();
		colourRegion(m, 'all', { colour: BLUE, layer: 'inner' });
		const raw = inflateSync(Buffer.from(writeMap(m).slice(3), 'base64'));
		const wrong = (k, v) => ((raw[k] = v), 'h2.' + Buffer.from(deflateSync(raw)).toString('base64'));
		expect(readMap(wrong(5, WIDTHS.length))).toBe(null);
		raw[5] = 1;
		expect(readMap(wrong(4, 20))).toBe(null);
		expect(readMap(wrong(4, 0))).toBe(null);
	});
});

describe('a stroke over hair that lies under the rest', () => {
	it('takes only the colour inside away there', () => {
		const m = emptyMap(), way = [0, 0, -1];
		colourRegion(m, 'all', { colour: RED });
		colourRegion(m, 'all', { colour: BLUE, layer: 'inner' });
		startStroke(m, { erase: true, where: 'whole', size: 0.6, strength: 1 }).dab(way, 0.5, true);
		expect(colourAt(m, way, 0.5, 'hand')[3]).toBeGreaterThan(200);
		expect(colourAt(m, way, 0.5, 'inner')[3]).toBe(0);
	});
});
