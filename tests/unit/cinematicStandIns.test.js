// A stand-in in the Cinematic view never covers more than the real thing (water-works: a blue box over the whole mill).
import { describe, it, expect, afterEach } from 'vitest';
import * as THREE from 'three';
import { standInLook, fluidLevel, SEE_THROUGH, notShownText } from '../../src/lib/cinematic/cinematicCore.js';
import { createSwapper } from '../../src/lib/cinematic/cinematicView.js';
import { objectsGroup } from '../../src/stores/sceneStore';

const W = { MeshStandardNodeMaterial: class extends THREE.MeshStandardMaterial {} };
const T = { float: (/** @type {number} */ v) => ({ v }) };
const glsl = (/** @type {any} */ o = {}) => new THREE.ShaderMaterial({ vertexShader: 'void main(){}', fragmentShader: 'void main(){}', ...o });
const mesh = (/** @type {any} */ m) => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), m);

/** what fluidRender.js puts beside the content: the box its composite draws in, particles at these heights */
function fluid(/** @type {boolean} */ open, /** @type {number[]} */ heights, size = [2, 4, 2]) {
	const group = new THREE.Group();
	group.name = 'Fluid (visual)';
	const box = mesh(glsl({ transparent: true, depthWrite: false, side: THREE.BackSide }));
	const geometry = new THREE.BufferGeometry();
	geometry.setDrawRange(0, heights.length);
	box.userData.visual = { open, size, geometry, positions: new Float32Array(heights.flatMap((y) => [0, y, 0])) };
	group.add(box);
	return { group, box, visual: box.userData.visual };
}
function view(/** @type {any[]} */ beside, /** @type {any[]} */ own = []) {
	const scene = new THREE.Scene();
	const content = new THREE.Group();
	objectsGroup.set(/** @type {any} */ (content));
	scene.add(content, ...beside);
	if (own.length) content.add(...own);
	const swapper = createSwapper(W, scene, null, T);
	swapper.scan();
	return swapper;
}
afterEach(() => objectsGroup.set(/** @type {any} */ (null)));

describe('stand-ins cover no more than the real thing', () => {
	it('an emitter has no tank: no box, still named', () => {
		const { group, box } = fluid(true, [0, 1]);
		const s = view([group]);
		expect(box.material.visible).toBe(false);
		expect(notShownText(s.kinds)).toContain('Fluid tanks');
		s.undo();
		expect(box.material.visible).toBe(true);
	});
	it('a tank is filled up to its level, follows it, and is handed back whole', () => {
		const { group, box, visual } = fluid(false, [-2, -1.5, -1, -0.5, 0]); // the lower half of a tank 4 high
		const real = box.material;
		const s = view([group]);
		expect(box.material.visible).toBe(true);
		expect(box.material.side).toBe(THREE.FrontSide);
		expect(box.scale.y).toBeCloseTo(0.5);
		expect(box.position.y).toBeCloseTo(-1);
		visual.positions.fill(-1.5);
		s.tick();
		expect(box.scale.y).toBeCloseTo(0.25);
		visual.geometry.setDrawRange(0, 0);
		s.tick();
		expect(box.material.visible).toBe(false);
		s.undo();
		expect([box.scale.y, box.position.y, box.material]).toEqual([1, 0, real]);
	});
	it('a see-through overlay the app draws itself is left out, still named', () => {
		const overlay = mesh(glsl({ transparent: true }));
		const s = view([overlay]);
		expect(overlay.material.visible).toBe(false);
		expect(notShownText(s.kinds)).toContain('Custom materials');
		s.undo();
	});
	it("a person's own object never vanishes: see-through if it was, solid if it was", () => {
		const clear = mesh(glsl({ transparent: true }));
		const solid = mesh(glsl());
		const s = view([], [clear, solid]);
		expect([clear.material.visible, clear.material.transparent, clear.material.opacity, clear.material.depthWrite]).toEqual([true, true, SEE_THROUGH, false]);
		expect([solid.material.visible, solid.material.transparent, solid.material.opacity]).toEqual([true, false, 1]);
		s.undo();
	});
	it("a see-through shader graph is drawn faint on the object's own material, and handed back", () => {
		const graph = (/** @type {boolean} */ transparent) => {
			const m = new THREE.MeshStandardMaterial({ transparent, opacity: 0.9 });
			m.onBeforeCompile = () => {};
			m.userData.shaderUniforms = {};
			return m;
		};
		const tracks = mesh(graph(true));
		const sand = mesh(graph(false));
		const was = tracks.material;
		const s = view([], [tracks, sand]);
		expect(tracks.material).toBe(was);
		expect(was.opacityNode.v).toBeCloseTo(SEE_THROUGH * 0.9);
		expect(was.opacity).toBe(0.9); // what a save and a joiner read
		expect(sand.material.opacityNode).toBeUndefined();
		s.undo();
		expect('opacityNode' in was).toBe(false);
	});
	it('water keeps its surface, the full-screen tint under water does not become a sheet', () => {
		expect(standInLook({ name: 'water-surface' }, { transparent: true }, 'water', false)).toEqual({ draw: true, opacity: 0.7 });
		expect(standInLook({ name: 'water-underwater' }, { transparent: true }, 'water', false).draw).toBe(false);
	});
	it('the level: empty, full, and a few drops in the air', () => {
		expect(fluidLevel([], 0, 4)).toBe(0);
		expect(fluidLevel([0, 5, 0], 1, 4)).toBe(4);
		const settled = Array.from({ length: 1000 }, (_, i) => [0, -2 + i / 1000, 0]).flat();
		const level = fluidLevel(settled, 1000, 4);
		expect(level).toBeCloseTo(1, 1);
		for (let i = 0; i < 20; i++) settled[i * 50 * 3 + 1] = 1.9;
		expect(fluidLevel(settled, 1000, 4)).toBeLessThan(1.25);
	});
});
