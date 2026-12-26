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
import { readMap, colourAt } from '../../src/lib/hair/hairMap.js';
import { mapLook } from '../../src/lib/hair/hairMapLook.js';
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
