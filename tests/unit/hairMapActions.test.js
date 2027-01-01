// @ts-nocheck: plain fixtures
// Colouring hair by hand: what is sent, what one undo step is, and what the hair on the screen reads.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
const steps = [], sent = [];
vi.mock('$lib/geometries.svelte', () => ({}));
vi.mock('../../src/lib/history', () => ({ recordEntry: (e) => steps.push(structuredClone(e)) }));
import { objectsGroup } from '../../src/stores/sceneStore';
import { peers } from '../../src/stores/appStore';
import { hairOf } from '../../src/lib/hair/hairCore.js';
import { setObjectHair } from '../../src/lib/hair/hairActions.js';
import { colourHair, strokeHair, partsOf, TELL_MS } from '../../src/lib/hair/hairMapActions.js';
import { readMap, colourAt, startStroke } from '../../src/lib/hair/hairMap.js';
import { lay, mapLook } from '../../src/lib/hair/hairMapLook.js';
import { scanHair } from '../../src/lib/hair/hairRuntime.js';

const RED = '#e6397c', UP = [0, 1, 0];
let head, clock;
beforeEach(() => {
	vi.useFakeTimers();
	clock = vi.spyOn(performance, 'now').mockImplementation(() => Date.now());
	head = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshStandardMaterial());
	const group = new THREE.Group();
	group.add(head);
	objectsGroup.set(group);
	peers.set({ send: (m) => sent.push(structuredClone(m)) });
	setObjectHair(head.uuid, { style: 'long', color: '#4a2c17' });
	steps.length = sent.length = 0;
});
afterEach(() => (clock.mockRestore(), vi.useRealTimers(), peers.set(null), objectsGroup.set(null)));
const map = () => head.userData.hair.map;

describe('a stroke', () => {
	it('is seen by the others while it is drawn, and is one undo step, also when the hand rests', () => {
		const s = strokeHair(head.uuid, { colour: RED, size: 0.6 });
		for (let i = 0; i < 30; i++) {
			s.dab(UP, 0.5);
			vi.advanceTimersByTime(i === 15 ? 3000 : 50);
		}
		expect(sent.length).toBeGreaterThan(1);
		expect(sent.length).toBeLessThanOrEqual(Math.ceil((30 * 50 + 3000) / TELL_MS) + 1);
		expect(sent.every((m) => m.type === 'objectparams' && m.parameter === 'hair')).toBe(true);
		expect(steps.length).toBe(0);
		s.done();
		expect(steps.length).toBe(1);
		expect(steps[0].before.hair.map).toBe(null);
		expect(steps[0].after.hair.map).toBe(map());
		expect(colourAt(readMap(sent.at(-1).hair.map), UP, 0.5)[3]).toBeGreaterThan(150);
		vi.advanceTimersByTime(5000);
		expect(steps.length).toBe(1);
	});
	it('is on the screen as the whole map would be, each layer, touch by touch', () => {
		colourHair(head.uuid, [{ region: 'tips', colour: RED }, { region: 'inside', layer: 'inner', colour: '#2f6fe0' }]);
		for (const brush of [{ layer: 'lights', colour: '#f0dcae', strength: 0.4 }, { erase: true, strength: 0.5 }, { colour: '#19b5b0' }]) {
			const s = strokeHair(head.uuid, { size: 0.6, ...brush }), twin = { ...readMap(map()) }, same = startStroke(twin, { size: 0.6, ...brush });
			for (const y of [1, 0.6, 0.2]) (s.dab([0.4, y, 0.5], 0.5), same.dab([0.4, y, 0.5], 0.5));
			const shown = mapLook(head, null).texture.image.data, want = twin.rgba.map((x, i) => (i % 4 === 3 ? x : Math.round((x * twin.rgba[i - (i % 4) + 3]) / 255)));
			expect(Buffer.compare(Buffer.from(shown), Buffer.from(want))).toBe(0);
			s.done();
		}
	});
	it('that is given up leaves no step, and the others have the old colours again', () => {
		const s = strokeHair(head.uuid, { colour: RED, size: 0.6 });
		s.dab(UP, 0.5);
		vi.advanceTimersByTime(TELL_MS + 1);
		s.dab(UP, 0.6);
		expect(sent.length).toBe(1);
		s.cancel();
		expect(map()).toBe(null);
		expect(sent.at(-1).hair.map).toBe(null);
		expect(steps.length).toBe(0);
	});
	it('shows at once on this screen, before anything is written', () => {
		const s = strokeHair(head.uuid, { colour: RED, size: 0.6 });
		s.dab(UP, 0.5);
		expect(map()).toBe(null);
		const look = mapLook(head, null);
		expect(look.texture.image.data.some((x) => x > 0)).toBe(true);
		s.cancel();
		expect(mapLook(head, null)).toBe(null);
	});
	it('needs hair', () => {
		setObjectHair(head.uuid, null);
		expect(strokeHair(head.uuid, { colour: RED })).toBe(null);
		expect(colourHair(head.uuid, [{ region: 'tips', colour: RED }])).toBe(false);
	});
});

describe('all layers as the skin under strands shows them', () => {
	const MID = (24 * 48 + 24) * 4, NAPE = (4 * 48 + 24) * 4, VEIL = 48 * 48 * 4; // the crown, low on the back; the second square
	const laidOf = (parts, width) => {
		colourHair(head.uuid, null);
		colourHair(head.uuid, parts, { width });
		const data = mapLook(head, map()).laid?.image.data;
		return data && ((at) => [...data.subarray(at, at + 4)]);
	};
	it('is not there for a head coloured in one layer', () => expect(laidOf([{ region: 'all', colour: RED }])).toBeFalsy());
	it('is the first layer where there is nothing over it, to the byte', () => {
		for (const width of ['medium', 'wide']) {
			const at = laidOf([{ region: 'all', colour: RED, strength: 1 }, { region: 'tips', colour: '#00ff00', layer: 'strand' }], width);
			const from = mapLook(head, map()).texture.image.data;
			expect(at(MID)).toEqual([...from.subarray(MID, MID + 4)]);
			expect(at(MID)[3]).toBeGreaterThan(240);
		}
	});
	it('shows the colour inside low on the head, and everywhere in the hair that hangs over the skin', () => {
		const at = laidOf([{ region: 'all', colour: RED, strength: 1, layer: 'inner' }]);
		expect(at(MID)[3]).toBe(0);
		expect(at(MID + VEIL)[3]).toBeGreaterThan(200);
		expect(at(NAPE)[3]).toBeGreaterThan(200);
	});
	it('is the same after many dabs as worked out at once', () => {
		for (const width of ['fine', 'wide']) {
			laidOf([{ region: 'all', colour: RED, strength: 0.7 }, { region: 'lengths', colour: '#ffe0a0', strength: 0.8, layer: 'lights' }], width);
			const s = strokeHair(head.uuid, { colour: '#20ff60', size: 0.5, where: 'whole', layer: 'inner' });
			for (let i = 0; i < 8; i++) s.dab([Math.sin(i), 0.2, Math.cos(i)], 0.3);
			const look = mapLook(head, null), dabs = look.laid.image.data.slice(), once = new Uint8Array(dabs.length);
			lay(look.texture.image.data, once, look.more - 1, [true, true, true, true]);
			expect(dabs).toEqual(once);
			s.cancel();
		}
	});
	it.each(['fine', 'wide'])('three strokes on three layers, then given up, undone, or coloured by a guest: picture and skin are those of a head drawn afresh (%s)', (width) => {
		colourHair(head.uuid, [{ region: 'all', colour: RED, strength: 0.7 }, { region: 'lengths', colour: '#ffe0a0', strength: 0.8, layer: 'lights' }], { width });
		const bytes = (o, text) => ((e) => [e.texture, e.laid].map((t) => Buffer.from(t.image.data)))(mapLook(o, text));
		const afresh = () => bytes(new THREE.Object3D(), map());
		const equal = (a, b) => expect(a.map((x, i) => Buffer.compare(x, b[i]))).toEqual([0, 0]);
		const first = map(), plain = bytes(head, first);
		const begin = (layer, colour, turn) => {
			const s = strokeHair(head.uuid, { colour, size: 0.5, where: 'whole', layer });
			for (let i = 0; i < 6; i++) {
				s.dab([Math.sin(i + turn), 0.3, Math.cos(i + turn)], 0.3);
				const look = mapLook(head, null), once = new Uint8Array(look.laid.image.data.length);
				lay(look.texture.image.data, once, look.more - 1, [true, true, true, true]);
				expect(Buffer.compare(Buffer.from(look.laid.image.data), Buffer.from(once))).toBe(0); // also while it is drawn
			}
			return s;
		};
		begin('inner', '#20ff60', 0).done();
		equal(bytes(head, map()), afresh());
		begin('lights', '#2f6fe0', 1).done();
		equal(bytes(head, map()), afresh());
		const two = bytes(head, map());
		const third = begin('strand', '#19b5b0', 2);
		expect(Buffer.compare(bytes(head, null)[1], two[1])).not.toBe(0);
		third.cancel();
		equal(bytes(head, map()), two);
		equal(bytes(head, map()), afresh());
		// another head in between, then a stroke here while a guest colours it: the stroke is shown, and what the record says once it is over
		const other = new THREE.Object3D();
		mapLook(other, first);
		const fourth = begin('inner', '#ffffff', 3);
		head.userData.hair = { ...head.userData.hair, map: first };
		fourth.cancel();
		equal(bytes(head, map()), afresh());
		equal(bytes(other, first), plain);
		// undo: the record's map of before
		equal(bytes(head, first), plain);
	});
	it('takes highlights where most tresses are, darker at the roots, and none where few are', () => {
		for (const width of ['fine', 'medium']) {
			const many = laidOf([{ region: 'all', colour: '#ffffff', strength: 0.9, layer: 'lights' }], width);
			expect(many(MID)[0]).toBeLessThan(many(MID + VEIL)[0] - 40);
			expect(many(MID + VEIL)[3]).toBeGreaterThan(250);
			expect(laidOf([{ region: 'all', colour: '#ffffff', strength: 0.2, layer: 'lights' }], width)(MID + VEIL)[3]).toBe(0);
		}
	});
});

describe('the record', () => {
	it('keeps its colours when the cut, the look or a number changes', () => {
		colourHair(head.uuid, [{ region: 'tips', colour: RED }]);
		const was = map();
		expect(was).toMatch(/^h1\./);
		for (const patch of [{ style: 'bob' }, { style: 'none' }, { preset: 'silky' }, { length: 2 }]) {
			setObjectHair(head.uuid, patch);
			expect(map()).toBe(was);
		}
	});
	it('gives them to the scalp and takes them away again', async () => {
		vi.useRealTimers();
		clock.mockRestore();
		colourHair(head.uuid, [{ region: 'all', colour: RED }]);
		const root = head.parent, u = () => {
			const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
			head.material.onBeforeCompile(shader, null);
			return shader.uniforms;
		};
		scanHair(root);
		await vi.waitFor(() => (scanHair(root), expect(u().hrMapAt.value.x).toBe(1)));
		expect(u().hrMap.value.image.data[3 + 4 * (24 * 48 + 24)]).toBe(255);
		colourHair(head.uuid, null);
		scanHair(root);
		expect(u().hrMapAt.value.x).toBe(0);
	});
});

describe('colours in words', () => {
	it('are parts, colours from root to tip and how much', () => {
		expect(partsOf('tips #E6397C; inside #2f6fe0 60%; all #3a2417 #c49a55')).toEqual({
			parts: [{ region: 'tips', colours: [RED], strength: 1 }, { region: 'inside', colours: ['#2f6fe0'], strength: 0.6 }, { region: 'all', colours: ['#3a2417', '#c49a55'], strength: 1 }]
		});
		expect(partsOf('none')).toEqual({ parts: null });
	});
	it('say what is wrong with them', () => {
		expect(partsOf('toes #ffffff').error).toContain('roots');
		for (const bad of ['tips', 'tips red', 'tips #fff', 'all #111111 #222222 #333333 #444444', 'tips #ffffff 60% 70%']) expect(partsOf(bad).error).toBeTruthy();
	});
});

describe('highlights, one strand and under, in words', () => {
	it('puts each on its own layer', () => {
		const { parts, error } = partsOf('highlights front #f0dcae 40%; balayage #c49a55; under #19b5b0; strand left front #2f6fe0; all #000000 #ffffff change 70%');
		expect(error).toBe(undefined);
		expect(parts.map((p) => [p.layer ?? 'hand', p.region, p.also ?? '', p.strength])).toEqual([['lights', 'all', 'front', 0.4], ['lights', 'lengths', '', 0.75], ['inner', 'all', '', 1], ['hand', 'strand', '', 1], ['hand', 'all', '', 1]]);
		expect(parts[4].turn).toBe(0.7);
		expect(colourHair(head.uuid, parts)).toBe(true);
		const m = readMap(map());
		expect(colourAt(m, [0, 0.2, -1], 0.5, 'lights')[3]).toBeGreaterThan(0);
		const at = colourAt(m, parts[3].way, 0.5, 'strand');
		expect(at[2]).toBeGreaterThan(at[0]);
		expect(steps.length).toBe(1);
		expect(sent.length).toBe(1);
	});
	it('says what is wrong', () => {
		for (const wrong of ['strand #2f6fe0', 'highlights elbow #2f6fe0', 'all #000000 #ffffff change', 'lengths #2f6fe0']) expect(partsOf(wrong).error, wrong).toBeTruthy();
	});
	it('the width is the head\'s: one undo step, one message', async () => {
		const { highlightWidth } = await import('../../src/lib/hair/hairMapActions.js');
		colourHair(head.uuid, partsOf('highlights #f0dcae').parts);
		steps.length = sent.length = 0;
		expect(highlightWidth(head.uuid, 'wide')).toBe(true);
		expect(readMap(map()).wide).toBe(2);
		expect([steps.length, sent.length]).toEqual([1, 1]);
		expect(highlightWidth(head.uuid, 'huge')).toBe(false);
	});
});
