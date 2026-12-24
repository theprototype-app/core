// @ts-nocheck: plain fixtures
// Long hair: where it grows, the guides' motion (length kept, off the head, wind, wet), and the strands' shader on three's own.
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { POINTS, scatterRoots, pickGuides, nearestThree, fieldOf, fieldAt, hairline, combAt, guidesOf, combGuides, stepGuides } from '../../src/lib/hair/strandsCore.js';
import { strandFragment, strandVertex } from '../../src/lib/hair/hairShader.js';
import { growHair, lockLeaders } from '../../src/lib/hair/hairStrands.js';
import { hairOf, hairStyleOf, hairPresetOf, HAIR_STYLES } from '../../src/lib/hair/hairCore.js';
import { runFilmClock } from '../../src/lib/filmClock.js';
import { needWind, setSceneWind } from '../../src/lib/wind/windField.js';

const ball = () => {
	const g = new THREE.SphereGeometry(0.5, 32, 24);
	return { position: g.attributes.position.array, normal: g.attributes.normal.array, uv: g.attributes.uv.array, index: g.index.array };
};
const all = () => true;
const MOVE = { hold: 0.2, gravity: 1, damping: 2, wind: [0, 0, 0], gap: 0.02 };

function head(count = 24, length = 1) {
	const roots = scatterRoots(ball(), 2000, 7, (x, y) => y > 0);
	const ids = pickGuides(roots, count);
	const field = fieldOf(scatterRoots(ball(), 700, 3, all), [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
	const g = guidesOf(ids.length);
	const to = new Float32Array(ids.length * 16);
	const place = (x) => {
		for (let i = 0; i < ids.length; i++) to.set(new THREE.Matrix4().makeTranslation(x, 2, 0).elements, i * 16);
	};
	const back = () => {
		const out = new Float32Array(to.length);
		for (let i = 0; i < ids.length; i++) out.set(new THREE.Matrix4().fromArray(to, i * 16).invert().elements, i * 16);
		return out;
	};
	place(0);
	combGuides(g, roots, ids, to, back(), field, { length, hold: 0.2, down: [0, -1, 0], gap: 0.02, height: 1, comb: (x, y, z) => combAt('down', x, z) }, length / (POINTS - 1));
	const run = (n, p = {}) => {
		const b = back();
		for (let i = 0; i < n; i++) stepGuides(g, to, b, field, { ...MOVE, ...p }, 1 / 90);
	};
	const tips = () => Array.from({ length: g.count }, (_, i) => [...g.points.subarray(((i + 1) * POINTS - 1) * 3, (i + 1) * POINTS * 3)]);
	return { g, run, tips, place, count: ids.length };
}
const mean = (list, k) => list.reduce((s, p) => s + p[k], 0) / list.length;

describe('a head scaled unevenly', () => {
	it('firm hair stands straight on every side of it', () => {
		const roots = scatterRoots(ball(), 2000, 7, (x, y) => y > 0);
		const ids = pickGuides(roots, 40);
		const field = fieldOf(scatterRoots(ball(), 700, 3, all), [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
		const g = guidesOf(ids.length);
		const m = new THREE.Matrix4().makeScale(0.8, 1, 0.9);
		const [to, back] = [m, m.clone().invert()].map((e) => Float32Array.from({ length: ids.length * 16 }, (_, i) => e.elements[i % 16]));
		combGuides(g, roots, ids, to, back, field, { length: 0.4, hold: 1, down: [0, -1, 0], gap: 0.02, height: 1, comb: (x, y, z) => combAt('back', x, z) }, (0.4 * Math.cbrt(0.72)) / (POINTS - 1));
		for (let i = 0; i < 200; i++) stepGuides(g, to, back, field, { ...MOVE, hold: 1 }, 1 / 90);
		// how far the hair goes, against how long it is: 1 is a straight line
		const straight = ids.map((_, i) => {
			const at = (k) => new THREE.Vector3().fromArray(g.points, (i * POINTS + k) * 3);
			let long = 0;
			for (let k = 1; k < POINTS; k++) long += at(k).distanceTo(at(k - 1));
			return at(0).distanceTo(at(POINTS - 1)) / long;
		});
		expect(Math.min(...straight)).toBeGreaterThan(0.97);
	});
});

describe('where hair grows', () => {
	it('only where it may, evenly, the same each time', () => {
		const a = scatterRoots(ball(), 500, 7, (x, y) => y > 0.1);
		expect(a.count).toBe(500);
		for (let i = 0; i < a.count; i++) expect(a.at[i * 3 + 1]).toBeGreaterThan(0.1);
		expect(scatterRoots(ball(), 500, 7, (x, y) => y > 0.1).at).toEqual(a.at);
		const left = [...Array(100).keys()].filter((i) => a.at[i * 3] < 0).length;
		expect(left).toBeGreaterThan(30); // the first part of the list is spread too
		expect(left).toBeLessThan(70);
	});
	it('nothing to grow on is nothing, not a crash', () => {
		expect(scatterRoots({ position: [], normal: [], uv: null, index: null }, 10, 1, all).count).toBe(0);
		expect(scatterRoots(ball(), 10, 1, () => false).count).toBe(0);
		expect(pickGuides({ count: 0 }, 5)).toEqual([]);
	});
	it('a face stays free when the hair is combed back', () => {
		expect((0.4 <= hairline(0.6, 'back', 1))).toBe(false);
		expect((0.4 <= hairline(0.6, 'back', -1))).toBe(true);
		expect((0.4 <= hairline(0.6, 'down', 1))).toBe(true);
	});
	it('a parting ends at the crown: the back stays closed', () => {
		expect(combAt('parted', 0.01, 0.1)[0] - combAt('parted', -0.01, 0.1)[0]).toBeGreaterThan(2);
		expect(combAt('parted', 0.01, -0.35)[0] - combAt('parted', -0.01, -0.35)[0]).toBeLessThan(0.1);
	});
	it('three guides share a strand, the nearest first', () => {
		const out = [];
		nearestThree([0, 0, 0, 1, 0, 0, 5, 0, 0, 9, 0, 0], 4, 0.9, 0, 0, out);
		expect(out.slice(0, 3)).toEqual([1, 0, 2]);
		expect(out[3] + out[4] + out[5]).toBeCloseTo(1);
		nearestThree([0, 0, 0], 1, 0.9, 0, 0, out);
		expect(out[3]).toBeCloseTo(1);
		expect(out.every(Number.isFinite)).toBe(true);
	});
});

describe('the guides', () => {
	it('the field knows inside from outside', () => {
		const f = fieldOf(scatterRoots(ball(), 700, 3, all), [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
		const out = [];
		expect(fieldAt(f, 0, 0, 0, out)[0]).toBeLessThan(-0.4);
		expect(fieldAt(f, 0.55, 0, 0, out)[0]).toBeCloseTo(0.05, 1);
		expect(out[1]).toBeGreaterThan(0.95);
		expect(fieldAt(f, 9, 0, 0, out)[0]).toBeGreaterThan(1);
	});
	it('hangs, keeps its length and stays out of the head', () => {
		const h = head();
		h.run(300);
		const P = h.g.points;
		let long = 0;
		for (let i = 0; i < h.count; i++)
			for (let k = 1; k < POINTS; k++) {
				const q = (i * POINTS + k) * 3;
				long = Math.max(long, Math.hypot(P[q] - P[q - 3], P[q + 1] - P[q - 2], P[q + 2] - P[q - 1]) / h.g.step);
				expect(Math.hypot(P[q], P[q + 1] - 2, P[q + 2])).toBeGreaterThan(0.45);
			}
		expect(long).toBeLessThan(1.25);
		expect(mean(h.tips(), 1)).toBeLessThan(2 - 0.3);
	});
	it('swings like a real hanging hair: in its own time, and never higher than it was let go', () => {
		// one hair of 25 cm hung straight, 25 degrees to the side, with no air to brake it
		const g = guidesOf(1);
		const long = 0.25;
		g.step = long / (POINTS - 1);
		const at = (k) => [Math.sin(0.44) * g.step * k, -Math.cos(0.44) * g.step * k, 0];
		for (let k = 0; k < POINTS; k++) for (const list of [g.points, g.before, g.rest]) list.set(at(k), k * 3);
		const one = Float32Array.from(new THREE.Matrix4().elements);
		const far = fieldOf(scatterRoots(ball(), 50, 3, all), [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
		far.data.fill(9); // nothing to lie on
		const h = 1 / 90;
		const energy = () => {
			let sum = 0;
			for (let k = 1; k < POINTS; k++) {
				const q = k * 3;
				const v = Math.hypot(...[0, 1, 2].map((c) => g.points[q + c] - g.before[q + c])) / h;
				sum += 0.5 * v * v + 9.81 * ((g.points[q + 1] + g.before[q + 1]) / 2 + g.step * k);
			}
			return sum;
		};
		const start = energy();
		let most = 0;
		let turned = 0;
		let last = g.points[(POINTS - 1) * 3];
		for (let i = 1; i <= 270; i++) {
			// the link at the root follows the comb: turn the comb with it, so that nothing but its weight moves it
			g.rest.set(g.points.subarray(3, 6), 3);
			stepGuides(g, one, one, far, { ...MOVE, hold: 0, damping: 0 }, h);
			most = Math.max(most, energy());
			const x = g.points[(POINTS - 1) * 3];
			if (!turned && x > last && x < 0) turned = (i - 1) * h;
			last = x;
		}
		expect(most / start).toBeLessThan(1.05);
		// half a swing of a hanging chain: pi / (1.2 sqrt(g / length)) = 0.42 s
		expect(turned).toBeGreaterThan(0.36);
		expect(turned).toBeLessThan(0.48);
	});
	it('lags behind a moving head, then comes to rest with it', () => {
		const h = head();
		h.run(200);
		const from = mean(h.tips(), 0);
		h.place(0.4);
		h.run(4);
		expect(mean(h.tips(), 0) - from).toBeLessThan(0.3);
		h.run(400);
		expect(mean(h.tips(), 0) - from).toBeCloseTo(0.4, 1);
	});
	it('a cut leaves each guide its own length, and the simulation keeps it', () => {
		const h = head();
		h.g.cut.fill(1);
		h.g.cut[0] = 0.5;
		h.run(120);
		const long = (i) => {
			let sum = 0;
			for (let k = 1; k < POINTS; k++) {
				const o = (i * POINTS + k) * 3;
				sum += Math.hypot(h.g.points[o] - h.g.points[o - 3], h.g.points[o + 1] - h.g.points[o - 2], h.g.points[o + 2] - h.g.points[o - 1]);
			}
			return sum;
		};
		expect(long(0) / long(1)).toBeCloseTo(0.5, 1);
	});
	it('blows with the wind', () => {
		const h = head();
		h.run(200);
		const from = mean(h.tips(), 0);
		h.run(200, { wind: [6, 0, 0] });
		expect(mean(h.tips(), 0) - from).toBeGreaterThan(0.05);
	});
	it('stays finite whatever it is told', () => {
		const h = head();
		h.run(200, { wind: [4000, -4000, 4000], hold: 1, damping: 100 });
		expect(h.g.points.every(Number.isFinite)).toBe(true);
	});
});

describe('the strands', () => {
	it('the shader goes into three\'s physical and depth shaders', () => {
		const v = strandVertex(THREE.ShaderLib.physical.vertexShader, true);
		for (const s of ['hsStrand();\nvec3 objectNormal = hsN;', 'vec3 transformed = hsP;', 'vHsK = hsK;', 'worldPosition.xyz += normalize(hsN)']) expect(v).toContain(s);
		const d = strandVertex(THREE.ShaderLib.depth.vertexShader, false);
		expect(d.match(/hsStrand\(\);/g).length).toBe(1);
		expect(d).toContain('vec3 transformed = hsP;');
		const f = strandFragment(THREE.ShaderLib.physical.fragmentShader);
		expect(f).toContain('#define TP_HAIR_STRANDS');
		expect(f).toContain('#define RE_Direct RE_Direct_Hair');
		expect(f).not.toContain('vHrFlow'); // the look's own varyings
	});
	it('a head grows them; density and the level say how many', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), new THREE.MeshStandardMaterial({ color: '#803010' }));
		const pc = growHair(m, m, hairOf({ length: 1, density: 1 }), 'pc', 1);
		const quest = growHair(m, m, hairOf({ length: 1, density: 1 }), 'quest', 1);
		expect(pc.debug().strands).toBe(42000);
		expect(quest.debug().strands).toBe(3500);
		expect(pc.mesh.material.color.getHexString()).toBe('803010');
		expect(pc.mesh.userData.local).toBe(true);
		pc.dispose();
		quest.dispose();
		expect(growHair(new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3)), m.material), m, hairOf({ length: 1 }), 'pc', 1)).toBe(null);
	});
	it('a hairline and a parting get short fine hairs of their own, in the same draw', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.MeshStandardMaterial({ color: '#c99a78' }));
		const parted = growHair(m, m, hairOf({ length: 1, density: 1, comb: 'parted' }), 'pc', 1);
		const down = growHair(m, m, hairOf({ length: 1, density: 1, comb: 'down' }), 'pc', 1);
		const [p, d] = [parted?.debug(), down?.debug()];
		expect(p.fine).toBeGreaterThan(300);
		expect(p.fine).toBeLessThan(p.strands * 0.08);
		// the parting has its own: more of them than a head with a hairline alone
		expect(p.fine).toBeGreaterThan(d.fine * 0.5);
		const g = parted?.mesh.geometry;
		expect(g.instanceCount).toBe(p.strands + p.fine);
		const blend = g.attributes.aBlend.array;
		const way = g.attributes.aLock.array;
		for (let i = p.strands; i < p.strands + p.fine; i++) {
			expect(blend[i * 3 + 2]).toBe(-1); // what the shader knows them by
			const long = Math.hypot(way[i * 3], way[i * 3 + 1], way[i * 3 + 2]);
			expect(long).toBeGreaterThan(0.03);
			expect(long).toBeLessThan(0.19); // a few per cent of a head 2 high
		}
		for (let i = 0; i < p.strands; i++) expect(blend[i * 3 + 2]).toBeGreaterThanOrEqual(0);
		// some stand on bare skin and some in under the hair: only the first give up colour to the skin
		const fineAt = [...blend.subarray(p.strands * 3, (p.strands + p.fine) * 3)];
		const start = fineAt.filter((_, i) => i % 3 === 0);
		const end = start.map((v, i) => v + fineAt[i * 3 + 1]);
		expect(start.filter((v) => v < 0.005).length).toBeGreaterThan(p.fine * 0.15);
		expect(start.filter((v) => v > 0.03).length).toBeGreaterThan(p.fine * 0.15);
		expect(end.filter((v, i) => v > start[i]).length).toBeGreaterThan(p.fine * 0.4); // combed back, in under the hair
		for (const v of fineAt) expect(Number.isFinite(v)).toBe(true);
		// the head's own colour is what a hair too fine to see fades to
		parted?.write(hairOf({ length: 1, comb: 'parted', color: '#201008' }));
		expect(parted?.mesh.strandUniforms.hsSkin.value.getHexString()).toBe('c99a78');
	});
	it('a parting is a strip of skin that thins out, not a cut line', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.MeshStandardMaterial());
		const hair = growHair(m, m, hairOf({ length: 1, density: 1, comb: 'parted', cover: 0.55 }), 'pc', 1);
		const g = hair?.mesh.geometry;
		const n = hair?.debug().strands;
		const [root, guide] = [g.attributes.aRoot.array, g.attributes.aGuide.array];
		// roots on top of the head in front of the crown, by how far from the middle
		const bins = [0, 0, 0, 0];
		const tex = hair?.mesh.strandUniforms.hsTex.value;
		hair?.mesh.onBeforeRender({ getRenderTarget: () => null, getDrawingBufferSize: (/** @type {any} */ v) => v.set(800, 600) }, null, new THREE.PerspectiveCamera());
		const W = tex.image.width;
		for (let i = 0; i < n; i++) {
			const o = Math.round(guide[i * 3]) * W * 4;
			const [x, y, z] = [0, 1, 2].map((k) => tex.image.data[o + k] + root[i * 3 + k]);
			if (y < 0.8 || z < 0) continue;
			const b = Math.floor(Math.abs(x) / 0.011);
			if (b < 4) bins[b]++;
		}
		expect(bins[0]).toBeLessThan(bins[1] * 0.8);
		expect(bins[0]).toBeGreaterThan(0); // no ruled empty line either
		expect(bins[0]).toBeLessThan(bins[3] * 0.6);
	});
	it('soaked, neighbours join into locks of many sizes, and nobody joins one that joins another', () => {
		const roots = scatterRoots(ball(), 2000, 7, (x, y) => y > 0);
		const ids = pickGuides(roots, 200);
		const at = ids.flatMap((i) => [...roots.at.subarray(i * 3, i * 3 + 3)]);
		const joined = lockLeaders(at, ids.length);
		const sizes = new Map();
		joined.forEach((lead) => {
			expect(joined[lead]).toBe(lead);
			sizes.set(lead, (sizes.get(lead) ?? 0) + 1);
		});
		const many = [...sizes.values()];
		expect(sizes.size).toBeLessThan(ids.length * 0.8);
		expect(Math.min(...many)).toBe(1);
		expect(Math.max(...many)).toBeGreaterThan(3);
		expect([...lockLeaders([0, 0, 0], 1)]).toEqual([0]);
	});

	it('a head made bigger has longer hair', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), new THREE.MeshStandardMaterial());
		const hair = growHair(m, m, hairOf({ length: 1 }), 'quest', 1);
		const clock = vi.spyOn(performance, 'now');
		const show = (time) => {
			clock.mockReturnValue(time);
			m.updateMatrixWorld(true);
			hair.mesh.onBeforeRender({ getRenderTarget: () => ({ height: 600 }) }, null, new THREE.PerspectiveCamera());
		};
		const far = () => new THREE.Vector3().fromArray(hair.debug().tip).length();
		for (let i = 1; i < 60; i++) show(i * 30);
		const small = far();
		m.scale.setScalar(2);
		for (let i = 60; i < 200; i++) show(i * 30);
		clock.mockRestore();
		expect(far()).toBeGreaterThan(small * 1.7);
		hair.dispose();
	});
	it('moves in the wind as much as its row says, and at 0 not at all', async () => {
		await needWind();
		setSceneWind({ direction: 90, strength: 10, gust: 0 });
		const clock = vi.spyOn(performance, 'now');
		const day = vi.spyOn(Date, 'now'); // the gust runs on the session clock
		const tip = (sway) => {
			const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), new THREE.MeshStandardMaterial());
			const hair = growHair(m, m, hairOf({ length: 1.5, ...(sway === undefined ? {} : { sway }) }), 'quest', 1);
			for (let i = 1; i < 120; i++) {
				clock.mockReturnValue(i * 30);
				day.mockReturnValue(1e12 + i * 30);
				m.updateMatrixWorld(true);
				hair.mesh.onBeforeRender({ getRenderTarget: () => ({ height: 600 }) }, null, new THREE.PerspectiveCamera());
			}
			const at = hair.debug().tip;
			hair.dispose();
			return new THREE.Vector3().fromArray(at);
		};
		const [off, half, unset] = [tip(0), tip(0.5), tip()];
		setSceneWind(null);
		const calm = tip(0.5);
		clock.mockRestore();
		day.mockRestore();
		expect(off.distanceTo(calm)).toBeLessThan(1e-6);
		expect(half.distanceTo(calm)).toBeGreaterThan(0.05);
		expect(unset.distanceTo(half)).toBeLessThan(1e-6); // hair saved before the row blows as it did
	});
	it('in a film it moves by the film\'s time, however long a picture took and however often it was drawn', () => {
		const FPS = 30;
		// the head goes to and fro; `late` = it gets there only for the second drawing of a picture
		const film = (/** @type {(i: number) => number} */ took, draws = 2, late = false) => {
			let wall = 1000;
			const clock = vi.spyOn(performance, 'now').mockImplementation(() => wall);
			const m = new THREE.Mesh(new THREE.SphereGeometry(0.12, 24, 16), new THREE.MeshStandardMaterial());
			const hair = growHair(m, m, hairOf({ length: 1.5, sway: 0 }), 'quest', 1);
			const camera = new THREE.PerspectiveCamera();
			const draw = () => hair.mesh.onBeforeRender({ getRenderTarget: () => ({ height: 600 }) }, null, camera);
			const tip = () => hair.debug().tip[0];
			let second = -1;
			draw();
			runFilmClock(() => second);
			for (let i = 1; i <= 15; i++) {
				second = i / 15 - 1;
				wall += 40;
				draw();
			}
			const out = [];
			for (let i = 0; i < 60; i++) {
				second = i / FPS;
				for (let d = 0; d < draws; d++) {
					wall += took(i * draws + d);
					if (!late || d) m.position.x = 0.1 * Math.sin((i / FPS) * 2 * Math.PI);
					draw();
				}
				out.push(tip());
			}
			runFilmClock(null);
			clock.mockRestore();
			hair.dispose?.();
			return out;
		};
		const even = film(() => 1000 / FPS, 1);
		expect(Math.max(...even) - Math.min(...even)).toBeGreaterThan(0.05);
		expect(film((i) => 5 + ((i * 7919) % 180), 3)).toEqual(even);
		expect(film((i) => 5 + ((i * 7919) % 180), 2, true)).toEqual(even);
		// no jerk: the change of speed from one picture to the next stays that of the swing
		const jerk = even.slice(2).map((x, i) => Math.abs(x - 2 * even[i + 1] + even[i]));
		expect(Math.max(...jerk)).toBeLessThan(0.02);
	});
	it('the wind row leaves the style and the look what they are', () => {
		const h = { ...hairOf({ ...HAIR_STYLES[3].hair }), sway: 0 };
		expect(hairStyleOf(h)).toBe('long');
		expect(hairPresetOf(h)).toBe('natural');
		expect(hairOf({ sway: 7 }).sway).toBe(1);
	});
	it('styles are known again, and a look is still itself with strands on', () => {
		for (const s of HAIR_STYLES) expect(hairStyleOf({ ...s.hair })).toBe(s.value);
		expect(hairPresetOf({ length: 1, comb: 'back' })).toBe('natural');
		expect(hairOf({ length: 1e9, comb: 'x', cover: -1 })).toMatchObject({ length: 4, comb: 'down', cover: 0.05 });
	});
});
