import { describe, it, expect, vi } from 'vitest';
import { FABRICS } from '../../src/lib/softbody/clothCore.js';
import * as THREE from 'three';
import { clothLook, uvMetres, pullPlan, pullOf, writePull } from '../../src/lib/softbody/clothLook.js';
import { sheet } from '../../src/lib/softbody/clothCore.js';
import { tornPlan, roundCrumples, THREAD_VERTS } from '../../src/lib/softbody/tearDraw.js';

const compile = (/** @type {any} */ m) => {
	const L = THREE.ShaderLib.physical;
	const shader = { uniforms: /** @type {any} */ ({}), vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
	m.onBeforeCompile(shader, null);
	return shader;
};

describe('how cloth looks up close', () => {
	it('follows its object’s material live and leaves that one alone', () => {
		const source = new THREE.MeshStandardMaterial({ color: '#ff0000' });
		const plain = Object.keys(source).join();
		const m = clothLook('cotton', false).of(source);
		expect(m).not.toBe(source);
		source.color.set('#00ff00');
		source.roughness = 0.31;
		source.needsUpdate = true;
		expect([m.color.getHexString(), m.roughness, m.version]).toEqual(['00ff00', 0.31, source.version]);
		expect(m.id).not.toBe(source.id);
		expect(Object.keys(source).join()).toBe(plain);
		m.addEventListener('dispose', () => {});
		expect(source.hasEventListener('dispose', () => {})).toBe(false);
		expect(/** @type {any} */ (source)._listeners).toBeUndefined();
	});
	it('every place the shader is changed is still there in three', () => {
		const m = clothLook('canvas', false).of(new THREE.MeshStandardMaterial());
		const s = compile(m);
		for (const word of ['tpCloth = vec3', 'attribute float tpFray']) expect(s.vertexShader).toContain(word);
		for (const word of ['discard', 'float tpCrease', 'normal = normalize(bent)', '#define RE_Direct tpClothDirect']) expect(s.fragmentShader).toContain(word);
		expect(s.uniforms.tpClothA.value.x).toBeGreaterThan(0);
		expect(THREE.ShaderChunk.lights_physical_pars_fragment).toMatch(/#define RE_Direct\s+RE_Direct_Physical/);
	});
	it('keeps what the object’s own hook does to the shader, and is another program', () => {
		const source = new THREE.MeshStandardMaterial();
		source.onBeforeCompile = (s) => (s.fragmentShader += '// mine');
		source.customProgramCacheKey = () => 'mine';
		const m = clothLook('cotton', false).of(source);
		expect(compile(m).fragmentShader).toContain('// mine');
		expect(m.customProgramCacheKey()).toContain('mine');
		expect(m.customProgramCacheKey()).not.toBe('mine');
		expect(clothLook('cotton', true).of(source).customProgramCacheKey()).not.toBe(m.customProgramCacheKey());
	});
	it('rain and deep relief mark a material, and the cloth keeps the mark', () => {
		/** @type {any} */
		const source = new THREE.MeshStandardMaterial();
		source.defines.TP_RELIEF = '';
		const look = clothLook('cotton', false);
		expect(look.of(source).defines).toHaveProperty('TP_RELIEF'); // marked before it moved
		source.defines = { ...source.defines, TP_WET: '' };
		source.needsUpdate = true;
		expect(look.of(source).defines).toHaveProperty('TP_WET'); // and after
		look.of(source).defines = { ...look.of(source).defines, TP_WET_MIRROR: '' }; // the scan marks what is drawn, too
		expect(look.of(source).defines).toHaveProperty('TP_WET_MIRROR');
		expect(source.defines).not.toHaveProperty('TP_WET_MIRROR');
		source.defines = { ...source.defines, TP_RELIEF_MORE: '' };
		delete source.defines.TP_WET;
		source.needsUpdate = true;
		expect(look.of(source).defines).toHaveProperty('TP_RELIEF_MORE');
		expect(look.of(source).defines).not.toHaveProperty('TP_WET');
	});
	it("a change to the object's material still reaches the sheet after rain marked the sheet's own", () => {
		const source = new THREE.MeshStandardMaterial();
		const m = clothLook('cotton', false).of(source);
		m.defines = { ...m.defines, TP_WET: '' }; // what wetRuntime.js does to every drawn material
		m.needsUpdate = true;
		expect(source.version).toBe(0);
		const before = m.version;
		expect(before).toBeGreaterThan(0);
		source.map = new THREE.Texture();
		source.needsUpdate = true;
		expect(m.map).toBe(source.map);
		expect(m.version).toBeGreaterThan(before);
	});

	it('the lighter the cloth, the more light comes through, whatever the fabric', () => {
		for (const fabric of ['silk', 'cotton', 'canvas', 'leather', 'rubber']) {
			const at = (/** @type {number | undefined} */ weight) => {
				const look = clothLook(fabric, false);
				look.measure([1, 1], 0.02, 0.5, weight);
				return compile(look.of(new THREE.MeshStandardMaterial())).uniforms.tpClothA.value.w;
			};
			const own = FABRICS[/** @type {keyof typeof FABRICS} */ (fabric)].weight;
			expect(at(own)).toBeCloseTo(at(undefined), 6);
			expect(at(0.02)).toBeGreaterThan(at(own));
			expect(at(own + 1)).toBeLessThan(at(own) * 0.1);
			expect(at(0)).toBeLessThanOrEqual(0.8);
		}
	});
	it('materials without light keep their own look; a list keeps its order', () => {
		const a = new THREE.MeshStandardMaterial();
		const b = new THREE.MeshBasicMaterial();
		const look = clothLook('silk', false);
		const list = [a, b];
		const got = look.of(list);
		expect(got[0]).not.toBe(a);
		expect(got[1]).toBe(b);
		expect(look.of(list)).toBe(got);
	});
	it('lets its programs go without disposing the object’s material', () => {
		const source = new THREE.MeshStandardMaterial();
		const look = clothLook('cotton', false);
		const [mine, theirs] = [vi.fn(), vi.fn()];
		source.addEventListener('dispose', theirs);
		look.of(source).addEventListener('dispose', mine);
		look.dispose();
		expect(mine).toHaveBeenCalledTimes(1);
		expect(theirs).not.toHaveBeenCalled();
	});
	it('knows how many metres the uvs cover', () => {
		const s = sheet(2, 1.4, 9, 7);
		const [u, v] = uvMetres(s.positions, s.index, (c) => [s.uvs[s.index[c] * 2], s.uvs[s.index[c] * 2 + 1]]);
		expect(u).toBeCloseTo(2, 4);
		expect(v).toBeCloseTo(1.4, 4);
	});
	it('a sharp crumple is drawn round, a gentle fold stays', () => {
		const s = sheet(1, 1, 5, 5);
		const at = (/** @type {number} */ z) => { const p = Float32Array.from(s.positions); p[12 * 3 + 2] = z; return roundCrumples(p, s.index, [])[12 * 3 + 2]; };
		expect(at(0.03)).toBeCloseTo(0.03, 6);
		expect(at(0.3)).toBeLessThan(0.15);
	});
	it('the weave comes apart only on a torn edge', () => {
		const triangles = new Uint32Array([0, 1, 2, 2, 1, 3]);
		const particles = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]);
		const plan = tornPlan({ triangles, torn: new Uint32Array([0]), particles }, () => [0, 0], { fray: 1, threads: 20, smooth: true });
		const rim = [...plan.spot].filter((_, i) => i % 3 === 0).flatMap((a, v) => (plan.loose[v] > 0 ? [[a, plan.spot[v * 3 + 1]]] : []));
		expect(rim.map((r) => r.join()).sort()).toEqual(['0,0', '0,1', '1,1']);
		expect(plan.loose.length).toBe(plan.verts);
		expect((plan.verts - plan.count) % THREAD_VERTS).toBe(0);
	});
	it('knows which way each bit is pulled, whatever way the sheet hangs', () => {
		const s = sheet(2, 1.4, 9, 7);
		const uvAt = (/** @type {number} */ c) => [s.uvs[s.index[c] * 2], s.uvs[s.index[c] * 2 + 1]];
		const plan = pullPlan(s.index, 63, uvAt, uvMetres(s.positions, s.index, uvAt));
		/** @param {(x: number, y: number) => number[]} f */
		const mid = (f) => { const p = new Float32Array(63 * 3); for (let i = 0; i < 63; i++) p.set(f(s.positions[i * 3], s.positions[i * 3 + 1]), i * 3); return [...pullOf(plan, p).slice(31 * 3, 31 * 3 + 3)]; };
		expect(mid((x, y) => [x, y, 0])).toEqual([0, 0, 0]); // it only lies there
		expect(mid((x, y) => [x * 1.4, y * 1.4, 0]).every((v) => Math.abs(v) < 1e-5)).toBe(true); // bigger, not pulled one way
		const along = mid((x, y) => [0, y, x * 1.2]);
		expect(along[0]).toBeGreaterThan(0.5);
		expect(Math.abs(along[1]) + Math.abs(along[2])).toBeLessThan(1e-3);
		const down = mid((x, y) => [x, y * 1.2, 0]);
		expect(down[2]).toBeGreaterThan(0.5);
		expect(Math.abs(down[0]) + Math.abs(down[1])).toBeLessThan(1e-3);
		const slant = mid((x, y) => [x + (x + y) * 0.1, y + (x + y) * 0.1, 0]);
		expect(slant[0]).toBeCloseTo(slant[2], 4);
		expect(Math.abs(slant[1])).toBeCloseTo(slant[0], 4);
	});
	it('threads hang all along a tear, and far more of them where the shader frays the edge', () => {
		const s = sheet(2, 1.4, 25, 17);
		const torn = Uint32Array.from({ length: s.index.length }, (_, i) => i).filter((c) => c % 3 === 0);
		const plan = tornPlan({ triangles: s.index, torn, particles: s.positions }, () => [0, 0], { fray: 1, threads: 4000, smooth: true });
		expect(plan.frayed.length).toBe(plan.count);
		/** @type {Map<number, number>} */
		const at = new Map();
		plan.frayed.forEach((f, v) => plan.spot[v * 3] === plan.spot[v * 3 + 1] && at.set(plan.spot[v * 3], f));
		const share = (/** @type {number[]} */ of) => of.filter((v) => (at.get(v) ?? 0) > 0.6).length / of.length;
		const roots = [...plan.thread].filter((_, i) => i % 3 === 0);
		const edges = [...torn].map((c) => s.index[c]);
		expect(roots.length).toBeGreaterThan(30);
		expect(share(roots)).toBeLessThan(0.98);
		expect(share(roots)).toBeGreaterThan(share(edges) * 1.4);
	});
	it('every drawn vertex gets a pull that is a number: threads, both sides, the fine grid', () => {
		const s = sheet(2, 1.4, 25, 17);
		const got = Float32Array.from({ length: 25 * 17 * 3 }, () => 0.5);
		const plan = tornPlan({ triangles: s.index, torn: Uint32Array.from([0, 30, 60, 90, 300, 303, 306, 600, 603]), particles: s.positions }, () => [0, 0], { fray: 1, threads: 400, smooth: true });
		expect(plan.verts).toBeGreaterThan(plan.count); // it has threads
		const torn = new Float32Array(plan.verts * 2 * 4);
		writePull({ count: plan.verts, back: true, spot: plan.spot }, got, torn);
		expect(torn.every(Number.isFinite)).toBe(true);
		expect([torn[0], torn[plan.verts * 4], torn[plan.count * 4]]).toEqual([0.5, 0.5, 0]);
		const fine = new Float32Array(49 * 33 * 4);
		writePull({ count: 49 * 33, grid: { nu: 25, nv: 17 } }, got, fine);
		expect(fine.every((x, i) => x === (i % 4 === 3 ? 0 : 0.5))).toBe(true);
	});
});
