// @ts-nocheck: plain fixtures
// Long hair: where it grows, the guides' motion (length kept, off the head, wind, wet), and the strands' shader on three's own.
import * as MAPS from '../../src/lib/hair/hairMapShader.js';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseAst } from 'rolldown/parseAst';
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { hangsBeside, fineOrder, fineWatch, POINTS, randomOf, scatterRoots, pickGuides, nearestThree, fieldOf, skullOf, curledAt, asCurled, windOf, fieldAt, hairline, combAt, partingAt, fadeAt, cropFalls, laid, turnIn, locksOf, hairOfLock, cutOf, CUTS, crownAt, guidesOf, findNear, NEAR, combGuides, stepGuides, holdWhenWet, SOAKED_UNTIL, seenSoaked, seenClumped, SOAKED } from '../../src/lib/hair/strandsCore.js';
import { strandFragment, strandVertex, phoneFragment, phoneVertex } from '../../src/lib/hair/hairShader.js';
import { wetCurlsVertex, wetCurlsFragment, growWetCurls } from '../../src/lib/hair/wetCurls.js';
import { another, strandKey, snapped, bringAlong, clumpLeaders, growHair, lockLeaders, WAVY, wetRow, KEPT, rowsKept } from '../../src/lib/hair/hairStrands.js';
import { colourRegion, emptyMap, writeMap } from '../../src/lib/hair/hairMap.js';
import { PACK, fringeOf } from '../../src/lib/hair/hairFringe.js';
import { countAt } from '../../src/lib/hair/hairCount.js';
import { hairOf, hairStyleOf, hairPresetOf, HAIR_STYLES } from '../../src/lib/hair/hairCore.js';
import { runFilmClock } from '../../src/lib/filmClock.js';
import { fine as finePicture } from '../../src/lib/render/view.js';
import { motionPref } from '../../src/lib/motion.js';
import { needWind, setSceneWind } from '../../src/lib/wind/windField.js';

const water = vi.hoisted(() => ({ all: false })); // true: soaked through, as by rain
vi.mock('../../src/lib/weather/wetGate.js', async (real) => {
	const m = await real();
	return { ...m, soaked: (o, dry) => (water.all ? { ...m.soaked(o, dry), gravity: 0.6 } : m.soaked(o, dry)) };
});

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

describe('soft hairs over hair that is marked for the corner shadows', () => {
	it("they leave the mark in alpha as it is, a crop's and a bob's soft hairline; without marks they blend as ever", () => {
		const draw = (cut, marks) => {
			const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 24), new THREE.MeshStandardMaterial());
			const grown = growHair(m, m, hairOf({ ...HAIR_STYLES.find((s) => s.value === cut)?.hair }), 'pc', 1);
			const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
			camera.position.z = 3;
			camera.updateMatrixWorld(true);
			finePicture.marks = marks;
			grown.mesh.onBeforeRender({ getRenderTarget: () => ({ height: 1000, samples: 4 }) }, new THREE.Scene(), camera);
			finePicture.marks = false;
			const { material } = grown.mesh.children.find((o) => o.name === 'hair-fringe');
			return [material.blending, material.blendSrcAlpha, material.blendDstAlpha, material.blendSrc, material.blendDst];
		};
		const usual = [THREE.NormalBlending, null, null, THREE.SrcAlphaFactor, THREE.OneMinusSrcAlphaFactor];
		expect(draw('short', true)).toEqual([THREE.CustomBlending, THREE.ZeroFactor, THREE.OneFactor, THREE.SrcAlphaFactor, THREE.OneMinusSrcAlphaFactor]);
		expect(draw('short', false)).toEqual(usual);
		expect(draw('bob', true)).toEqual(draw('short', true));
		expect(draw('bob', false)).toEqual(usual);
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
	it('a crop turns from combed back to fallen forward evenly with the water: no hair jumps or grows', () => {
		const line = (dir) => Float32Array.from({ length: POINTS * 3 }, (_, i) => Math.floor(i / 3) * 0.02 * dir[i % 3]);
		const [back, forward] = [[0, 0.3, -Math.sqrt(1 - 0.09)], [0, -0.1, Math.sqrt(1 - 0.01)]];
		const g = { count: 1, rest: line(back), lay: line(forward), room: new Float32Array(POINTS), roots: new Float32Array(3), near: new Int32Array(0) };
		const whole = Math.acos(back[1] * forward[1] + back[2] * forward[2]);
		let was = null;
		for (let step = 0; step <= 20; step++) {
			const { rest } = laid(g, step / 20, true);
			const link = [3, 4, 5].map((c) => (rest[c] - rest[c - 3]) / 0.02);
			expect(Math.hypot(...link)).toBeCloseTo(1, 4);
			if (was) expect(Math.acos(Math.min(1, link[0] * was[0] + link[1] * was[1] + link[2] * was[2]))).toBeCloseTo(whole / 20, 3);
			was = link;
		}
	});
	it('soaked, a crop falls forward over the forehead and back over the nape', () => {
		for (const luck of [0, 0.5, 1]) {
			expect(cropFalls(0, 0.35, luck)[2]).toBeGreaterThan(0.4);
			expect(cropFalls(0, -0.45, luck)[2]).toBeLessThan(-0.4);
			expect(cropFalls(0.45, -0.2, luck)[0]).toBeGreaterThan(0.4);
		}
		expect(cropFalls(0, -0.2, 0.5).every(Number.isFinite)).toBe(true);
	});
	it('at the temples straight hair falls, it does not run back over the hair beside it', () => {
		const way = (temple) => combAt('parted', 0.42, 0.25, temple);
		const across = ([x, y, z]) => Math.abs(z) / Math.hypot(x, y, z);
		expect(across(way(1))).toBeLessThan(across(way(0)) * 0.5);
		expect(way(1)[1]).toBeLessThan(-0.5);
		expect(combAt('parted', 0.05, 0.4, 1)).toEqual(combAt('parted', 0.05, 0.4)); // the forehead stays as it was
	});
	it('a parting ends at the crown: the back stays closed', () => {
		expect(combAt('parted', 0.01, 0.1)[0] - combAt('parted', -0.01, 0.1)[0]).toBeGreaterThan(2);
		expect(combAt('parted', 0.01, -0.35)[0] - combAt('parted', -0.01, -0.35)[0]).toBeLessThan(0.1);
	});
	it('a lock is longest in its middle, and more of its rim goes its own way', () => {
		const random = randomOf(3);
		for (const cut of Object.values(CUTS)) {
			const at = (out) => Array.from({ length: 4000 }, () => hairOfLock(cut, out, random(), random(), random()));
			const mean = (list, k) => list.reduce((s, x) => s + x[k], 0) / list.length;
			const [mid, rim] = [at(0), at(1)];
			expect(mean(mid, 0)).toBeLessThan(mean(rim, 0)); // falls short by
			expect(rim.filter((x) => x[1] <= 0.5).length).toBeGreaterThan(mid.filter((x) => x[1] <= 0.5).length);
			for (const [less, follows] of [...mid, ...rim]) {
				expect(less).toBeGreaterThanOrEqual(0);
				expect(less).toBeLessThanOrEqual(1);
				expect(follows).toBeGreaterThanOrEqual(0);
				expect(follows).toBeLessThanOrEqual(1);
			}
		}
		expect(HAIR_STYLES.filter((s) => s.hair.length).map((s) => cutOf(hairOf(s.hair)))).toEqual(['crop', 'bob', 'long', 'curly', 'spiky']);
	});
	it('soaked spikes fall, and hair a comb holds back stays about where it was', () => {
		expect(holdWhenWet(1, 0)).toBe(1);
		expect(holdWhenWet(1, 1)).toBeLessThan(0.2);
		for (const hold of [0.12, 0.35, 0.6, 0.9]) expect(holdWhenWet(hold, 1)).toBeCloseTo(hold * (1 - 0.7 * (1 - 0.75 * hold ** 4)), 9);
		// a fallen spike is drawn as a lock, not as something that stands: the same in both views
		expect(strandVertex(THREE.ShaderLib.physical.vertexShader, true)).toContain('firm = spike - fallen');
	});
	it('the count of hairs in the way can be drawn from before its first count: WebGPU refuses a picture with a flat stand-in for it', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshStandardMaterial());
		const hair = growHair(m, m, hairOf({ ...HAIR_STYLES.find((s) => s.value === 'bob')?.hair }), 'phone', 1);
		const grid = hair.mesh.strandUniforms.hsCount.value;
		expect(grid.isData3DTexture).toBe(true);
		expect(grid.version).toBeGreaterThan(0);
	});
	it('a soaked lock stays broad where it lies on the skull and draws together where it hangs free', () => {
		const v = strandVertex(THREE.ShaderLib.physical.vertexShader, true);
		const [, apart, ...n] = v.match(/float snug = hsWet \* \(1\.0 - ([\d.]+) \* \(hsSoaked - hsSplit \+ hsClump\)\) \* smoothstep\(([\d.]+), ([\d.]+), reach \/ hsTall\) \* \(1\.0 - smoothstep\(([\d.]+) \+ ([\d.]+) \* aGuide\.w, ([\d.]+) \+ ([\d.]+) \* aGuide\.w,/).map(Number);
		const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
		/** @param {number} long of the hair @param {number} crown @param {number} down along it, all in head heights */
		const snug = (long, crown, down) => step(n[0], n[1], long) * (1 - step(n[2] + n[3] * crown, n[4] + n[5] * crown, down));
		expect(snug(1.1, 1, 0.6)).toBe(1); // a bob from the crown, at the back of the head
		expect(snug(2, 1, 1.4)).toBe(0); // long hair below the neck
		expect(snug(1.1, 0, 0.6)).toBe(0); // from the nape it hangs free by then
		expect(snug(0.36, 1, 0.2)).toBe(0); // a crop and a fallen spike keep their locks
		// a soaked bob starts to turn into its clumps further up, but only the turn may use that: drawn together there, hair stood out to a corner at one side
		expect(v.replace(/^.*float held = .*$/gm, '').match(/\bheld\b/g)?.length).toBe(2);
		expect(v.split('\n').filter((l) => /\bheld\b/.test(l) && !/float held =/.test(l)).every((l) => l.includes('float join ='))).toBe(true);
		expect(apart).toBeGreaterThan(0.3); // soaked through, locks stand apart on the skull too,
		expect(apart).toBeLessThan(0.8); // but not so far that it shows bare
	});
	it('a hair and its shadow both know every number they are drawn with', () => {
		for (const lit of [true, false]) {
			const v = strandVertex(THREE.ShaderLib[lit ? 'physical' : 'depth'].vertexShader, lit).replace(/\/\/.*$/gm, '');
			const own = lit ? v.replace(/#ifndef HS_ROUND[^#]*#endif/, '') : v;
			for (const [name, times] of [['hsRound', 1], ['hsSplit', 1], ['hsSoaked', 1]]) {
				expect(own.match(new RegExp(`uniform \\w+ ${name};`, 'g')), `${name} ${lit ? 'coat' : 'shadow'}`).toHaveLength(times);
				expect(own.search(new RegExp(`uniform \\w+ ${name};`))).toBeLessThan(own.replace(new RegExp(`uniform \\w+ ${name};`), (x) => ' '.repeat(x.length)).indexOf(name));
			}
		}
	});
	it('tidy wet hair is drawn as before there was a slider: soaked is only ever a factor or a share that is nothing at 0', () => {
		const v = strandVertex(THREE.ShaderLib.physical.vertexShader, true);
		const lines = v.split('\n').filter((l) => /hsSoaked|hsSplit/.test(l) && !l.startsWith('uniform')).map((l) => l.replace(/\/\/.*$/, ''));
		expect(lines.length).toBeGreaterThan(4);
		// a factor (1 - a * it), a larger number (b + a * it), the larger of two, or the share of a mix: each is what it was when it is 0
		const nothing = [/\(hsSoaked - hsSplit \+ hsClump\)/g, /[\d.]+ [+-] [\d.]+ \* (hsSoaked|hsSplit|(?=\)))/g, /max\((fallen|aGuide\.w|edge), ([\d.]+ \* )?(hsSoaked|hsSplit)\)/g, /max\(hsGather, hsSplit \* \(1\.0 - held\)\)|mix\(snug, held, hsSplit\)/g, /, [\d.]+ \* hsSplit\);/g, /\* [\d.]+ \* hsSplit \* smoothstep/g, /if \(hsSplit > 0\.0\)/g, /1\.0 - hsSplit\b/g, /hsTurnTo\(mine, theirs\) \* hsSplit,/g, /0\.9 \* hsSplit \* hsTurnTo/g];
		for (const l of lines) expect(nothing.reduce((t, x) => t.replace(x, ''), l)).not.toMatch(/hsSoaked|hsSplit/);
		// and the turn round the head touches neither place nor way of a hair unless it is soaked
		for (const l of v.split('\n').filter((l) => /^\s*(p|T)\.xz =/.test(l) || /\) p\.xz = hsRound/.test(l))) expect(/if \(hsSplit > 0\.0\) p\.xz/.test(l) || /if \(hsSplit > 0\.0\) \{\s*$/.test(v.slice(0, v.indexOf(l)))).toBe(true);
		expect(v).toMatch(/if \(hsSplit > 0\.0\) p\.xz = hsRound/);
	});
	it('soaked, the under-layer gathers on the crown and stays on the nape', () => {
		expect([0, 0.1, 0.2].map(crownAt)).toEqual([1, 1, 1]);
		expect([0.35, 0.5, 1].map(crownAt)).toEqual([0, 0, 0]);
		expect(crownAt(0.275)).toBeCloseTo(0.5);
		// and each hair carries the answer for its own root, on a head of any height
		const m = new THREE.Mesh(new THREE.SphereGeometry(3, 48, 32), new THREE.MeshStandardMaterial());
		const hair = growHair(m, m, hairOf({ ...HAIR_STYLES.find((s) => s.value === 'bob')?.hair }), 'pc', 1);
		hair?.mesh.onBeforeRender({ getRenderTarget: () => null, getDrawingBufferSize: (/** @type {any} */ v) => v.set(800, 600) }, null, new THREE.PerspectiveCamera());
		const { aRoot, aGuide } = hair.mesh.geometry.attributes;
		const tex = hair.mesh.strandUniforms.hsTex.value.image;
		const seen = { crown: 0, low: 0 }, answer = { crown: 1, low: 0 }; // the worst of each: asking for all 30 000 one by one took seconds
		for (let i = 0, n = hair.debug().strands; i < n; i++) {
			const y = tex.data[Math.round(aGuide.array[i * 4]) * tex.width * 4 + 1] + aRoot.array[i * 4 + 1];
			const below = (3 - y) / 6;
			if (below < 0.19) (seen.crown++, (answer.crown = Math.min(answer.crown, aGuide.array[i * 4 + 3])));
			if (below > 0.36) (seen.low++, (answer.low = Math.max(answer.low, aGuide.array[i * 4 + 3])));
		}
		expect(answer.crown).toBeGreaterThan(0.95);
		expect(answer.low).toBeLessThan(0.05);
		expect(Math.min(seen.crown, seen.low)).toBeGreaterThan(1000);
	});
	it('a hair finds the same lock as by asking every one', () => {
		const random = randomOf(5);
		const at = Float32Array.from({ length: 900 * 3 }, (_, i) => (random() - 0.5) * (i % 3 ? 1 : 0.4));
		for (const count of [1, 9, 300]) {
			const lockOf = locksOf(at, count);
			for (let i = 0; i < 900; i++) {
				const [x, y, z] = at.subarray(i * 3, i * 3 + 3);
				let best = [Infinity, 0];
				for (let j = 0; j < count; j++) {
					const d = ((at[j * 3] - x) ** 2 + (at[j * 3 + 1] - y) ** 2 + (at[j * 3 + 2] - z) ** 2) * (0.4 + 1.8 * ((j * 0.7548776662) % 1));
					if (d < best[0]) best = [d, j];
				}
				expect(lockOf(x, y, z)).toBe(best[1]);
			}
		}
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
	describe('hair holds hair', () => {
		/** straight guides hung from a bar, 2 cm apart, nothing to lie on */
		const row = (n, long = 0.3) => {
			const g = guidesOf(n);
			g.step = long / (POINTS - 1);
			for (let i = 0; i < n; i++) for (let k = 0; k < POINTS; k++) for (const list of [g.points, g.before, g.rest]) list.set([i * 0.02, -g.step * k, 0], (i * POINTS + k) * 3);
			findNear(g, Float32Array.from({ length: n * 3 }, (_, c) => (c % 3 ? 0 : (c / 3) * 0.02)));
			for (let e = 0; e < n * NEAR; e++) if (g.near[e] >= 0) g.room.fill(g.apart[e], e * POINTS, (e + 1) * POINTS);
			const one = Float32Array.from({ length: n * 16 }, (_, c) => (c % 16 % 5 ? 0 : 1));
			const far = fieldOf(scatterRoots(ball(), 50, 3, all), [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
			far.data.fill(9);
			const tip = (i, c = 0) => g.points[(i * POINTS + POINTS - 1) * 3 + c];
			return { g, tip, run: (steps, p = {}) => { for (let i = 0; i < steps; i++) stepGuides(g, p.to ?? one, p.to ?? one, far, { ...MOVE, hold: 0, join: 0.1, time: i / 90, ...p }, 1 / 90); } };
		};
		const pull = (r, i, x) => { for (let k = 2; k < POINTS; k++) for (const list of [r.g.points, r.g.before]) list[(i * POINTS + k) * 3] += (x * k) / POINTS; };
		it('a lock pulled off its neighbour takes it along', () => {
			const by = [0, 0.3].map((bond) => { const r = row(2); pull(r, 1, 0.05); r.run(12, { bond }); return r.tip(0); });
			expect(by[1]).toBeGreaterThan(by[0] + 0.002);
		});
		it('curls keep the room they were combed with', () => {
			const gap = [0, 1].map((bulk) => { const r = row(2); pull(r, 1, -0.015); r.run(12, { bulk }); return r.tip(1) - r.tip(0); });
			expect(gap[1]).toBeGreaterThan(gap[0] + 0.002);
		});
		it('what hangs under other hair stays out of the wind, and no two locks go in step', () => {
			const r = row(6);
			r.g.near.fill(-1);
			r.g.outer.set([0, 1, 1, 1, 1, 1]);
			const start = Array.from({ length: 6 }, (_, i) => r.tip(i, 2));
			const seen = Array.from({ length: 6 }, () => []);
			for (let i = 0; i < 300; i++) { r.run(1, { wind: [0, 0, 5], head: [0, 5, 0, 0.1], time: i / 90 }); seen.forEach((list, k) => list.push(r.tip(k, 2) - start[k])); }
			const late = seen.map((list) => list.slice(100));
			const mean = late.map((list) => list.reduce((x, y) => x + y) / list.length);
			expect(mean[0]).toBeLessThan(0.7 * Math.min(...mean.slice(1)));
			const highest = late.slice(1).map((list) => list.indexOf(Math.max(...list)));
			expect(new Set(highest).size).toBeGreaterThan(3);
		});
		it('blown away, it comes back to where it was combed, however limp', () => {
			// combed a little to the side: its weight alone would leave it straight down
			const off = [0, 3].map((home) => { const r = row(1); for (let k = 0; k < POINTS; k++) r.g.rest[k * 3] = 0.008 * k; r.run(400, { home }); return 0.008 * (POINTS - 1) - r.tip(0); });
			expect(off[1]).toBeLessThan(off[0] * 0.8);
		});
		it('the wind bends a lock so far and no further, and it still moves there', () => {
			const blow = (sway, wind) => {
				const r = row(1);
				const seen = [];
				for (let i = 0; i < 500; i++) { r.run(1, { sway, wind: [0, 0, wind], head: [0, 5, 0, 0.1], time: i / 90 }); if (i > 200) seen.push(r.tip(0, 2)); }
				return [Math.max(...seen), Math.max(...seen) - Math.min(...seen)];
			};
			const [free] = blow(undefined, 15);
			const [held, moves] = blow(0.3, 15);
			expect(held).toBeLessThan(free * 0.75);
			expect(moves).toBeGreaterThan(0.01); // no helmet
			expect(blow(0.3, 30)[0]).toBeLessThan(0.3 * 0.75); // twice the wind, not twice as far
		});
		it('a gust reaches the outer locks first, and lets go of each in its own time', () => {
			const r = row(2);
			r.g.outer.set([0, 1]);
			r.run(9, { wind: [0, 0, 5] });
			expect(r.g.gust[1]).toBeGreaterThan(r.g.gust[0] * 1.5);
			r.run(200, { wind: [0, 0, 5] });
			r.run(9, { wind: [0, 0, 0] });
			expect(r.g.gust[0]).toBeGreaterThan(r.g.gust[1]);
			expect(r.g.gust[0]).toBeGreaterThan(1);
		});
		it('a head that stops does not hold its hair back: only a turning one takes it along', () => {
			const at = (x) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
			const swing = [0, 0.1].map((along) => {
				const r = row(1);
				for (let i = 0; i < 60; i++) r.run(1, { along, to: at((i + 1) * 0.01), was: at(i * 0.01) });
				let far = 0;
				for (let i = 0; i < 60; i++) { r.run(1, { along, to: at(0.6), was: at(0.6) }); far = Math.max(far, r.tip(0)); }
				return far;
			});
			expect(swing[1]).toBeCloseTo(swing[0], 4);
			expect(swing[0]).toBeGreaterThan(0.62);
		});
		it('hair that sticks to the head goes round with it and does not stand out like a skirt', () => {
			const out = [{}, { along: 0.1 }, { snug: 6 }].map((p) => {
				const r = row(1);
				for (let k = 0; k < POINTS; k++) for (const list of [r.g.rest, r.g.points, r.g.before]) list[k * 3] = 0.1;
				const turned = (a) => [Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, 0, 0, 1];
				let most = 0;
				for (let i = 0; i < 50; i++) {
					r.run(1, { ...p, to: turned((i + 1) * 0.08), was: turned(i * 0.08), head: [0, 0, 0, 0.1] });
					most = Math.max(most, Math.hypot(r.tip(0), r.tip(0, 2)));
				}
				return most;
			});
			expect(out[0]).toBeGreaterThan(0.15);
			expect(out[1]).toBeLessThan(out[0] * 0.85);
			expect(out[2]).toBeLessThan(out[0]);
		});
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
	it('long hair counts the hairs in the way, once: its own mass is not in the shadow it looks up', () => {
		const v = strandVertex(THREE.ShaderLib.physical.vertexShader, true);
		for (const l of ['sunShadowMatrix[ 0 ]', 'directionalShadowMatrix[ i ] )', 'pointShadowMatrix[ i ][ 3 ]']) expect(v.match(new RegExp('hsPast\\( hsP.*' + l.replace(/[[\]()]/g, '\\$&')))).toBeTruthy();
		const f = strandFragment(THREE.ShaderLib.physical.fragmentShader, { counted: true });
		expect(f).toContain('#define TP_HAIR_COUNT');
		expect(f).toContain('hsGrey > 0.5');
		expect(f).toContain('hsPigment(material.diffuseColor');
		// a shadow pass counts nothing
		expect(strandVertex(THREE.ShaderLib.depth.vertexShader, false)).not.toContain('hsCount');
		// and fur, which shares the light, has no grid to read
		expect(strandFragment(THREE.ShaderLib.physical.fragmentShader)).not.toContain('#define TP_HAIR_COUNT');
		expect(strandVertex(THREE.ShaderLib.physical.vertexShader, true, 'void hsStrand() {}')).not.toContain('hsCount');
	});
	it('a dry crop over its fade is drawn nearer the skull, never into it, and its roots stay', async () => {
		const { tuckIn, POINTS } = await import('../../src/lib/hair/strandsCore.js');
		// a flat head: how far outside is how high
		const n = 12, data = new Float32Array(n ** 3), cell = [1 / (n - 1), 1 / (n - 1), 1 / (n - 1)];
		for (let k = 0, o = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++, o++) data[o] = j * cell[1];
		const points = new Float32Array(POINTS * 3);
		for (let k = 0; k < POINTS; k++) points.set([0.5, 0.05 + 0.06 * k, 0.5], k * 3);
		const add = tuckIn(points, { min: [0, 0, 0], cell, data, size: n }, 0.1, () => 1);
		expect([...add.slice(0, 3)].map(Math.abs)).toEqual([0, 0, 0]);
		for (let k = 3; k < POINTS; k++) if (points[k * 3 + 1] > 0.1 && points[k * 3 + 1] < 0.9) expect(points[k * 3 + 1] + add[k * 3 + 1]).toBeCloseTo(0.1, 4);
		expect(tuckIn(points, { min: [0, 0, 0], cell, data, size: n }, 0.1, () => 0).every((v) => Math.abs(v) === 0)).toBe(true);
	});
	it('a soaked crop\'s short back runs straight down the skull, as long as it was and close to it; other guides stay', async () => {
		const { lieDown, POINTS } = await import('../../src/lib/hair/strandsCore.js');
		// a wall: how far outside is how far along z
		const n = 12, data = new Float32Array(n ** 3), cell = [1 / (n - 1), 1 / (n - 1), 1 / (n - 1)];
		for (let k = 0, o = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++, o++) data[o] = k * cell[2] - 0.3;
		const points = new Float32Array(POINTS * 6), step = 0.4 / POINTS;
		for (let g = 0; g < 2; g++) for (let k = 0; k < POINTS; k++) points.set([0.5 + 0.6 * step * k, 0.8, 0.3 + 0.8 * step * k], (g * POINTS + k) * 3);
		const out = lieDown(points, { min: [0, 0, 0], cell, data, size: n }, 0.01, [0, -1, 0], (g) => g);
		expect([...out.subarray(0, POINTS * 3)]).toEqual([...points.subarray(0, POINTS * 3)]);
		const mine = out.subarray(POINTS * 3), last = (POINTS - 1) * 3;
		expect([...mine.subarray(0, 3)]).toEqual([...points.subarray(0, 3)]);
		expect(mine[last]).toBeCloseTo(0.5, 4);
		expect(mine[last + 1]).toBeCloseTo(0.8 - step * (POINTS - 1), 3);
		expect(mine[last + 2]).toBeCloseTo(0.31, 3);
	});
	it('only a crop has the program that lays its dry back down', () => {
		const vs = THREE.ShaderLib.physical.vertexShader;
		expect(strandVertex(vs, true, undefined, false, false, true)).toContain('#define HS_SLEEK');
		const other = strandVertex(vs, true);
		expect(other).not.toContain('#define HS_SLEEK');
		// every use of it stands in what another cut leaves out
		const text = other.replace(/\/\/.*$/gm, '').replace(/#ifdef HS_SLEEK[\s\S]*?#endif/g, '');
		let left = '';
		for (let i = 0; i < text.length; i++) {
			if (!text.startsWith('HS_S(', i)) { left += text[i]; continue; }
			let deep = 1;
			for (i += 5; deep > 0; i++) deep += text[i] === '(' ? 1 : text[i] === ')' ? -1 : 0;
			i--;
		}
		expect(left).not.toMatch(/\bsleek\b|\brun\b/);
	});
	it('a phone has a program for dry hair alone: no water in it, and both of its halves hand on the same values', () => {
		const v = strandVertex(THREE.ShaderLib.physical.vertexShader, true, undefined, false, true);
		const f = strandFragment(THREE.ShaderLib.physical.fragmentShader, { counted: true, dry: true });
		expect(f).not.toMatch(/uniform float (hsWet|hsSoaked|hsSplit)/);
		expect(f.startsWith('#define HS_DRY')).toBe(true);
		const handed = (/** @type {string} */ s) => [...new Set(s.match(/varying \w+ vHs[ABPK]\w*/g))].sort();
		expect(handed(v)).toEqual(['varying vec4 vHsA', 'varying vec4 vHsB', 'varying vec4 vHsK', 'varying vec4 vHsP']);
		expect(handed(f)).toEqual(handed(v));
		expect(v).toContain('vHsP = vec4(aRand.xyz, hsLong);');
		// the other one is as it was
		expect(strandFragment(THREE.ShaderLib.physical.fragmentShader, { counted: true })).not.toContain('#define HS_DRY');
		expect(strandVertex(THREE.ShaderLib.physical.vertexShader, true)).toContain('uniform float hsWet;');
	});
	it('a phone\'s crop takes another list of hairs after a picture, never in it: three has uploaded this one\'s already, and would draw a bald head from then on', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 48, 32), new THREE.MeshStandardMaterial());
		const scene = new THREE.Scene().add(m);
		scene.updateMatrixWorld(true);
		const g = growHair(m, m, hairOf(HAIR_STYLES.find((s) => s.value === 'short').hair), 'phone', 1);
		scene.add(g.mesh);
		const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
		cam.position.set(0, 0, 4);
		cam.updateMatrixWorld(true);
		const { geometry } = g.mesh, uploaded = { ...geometry.attributes }, renderer = { getRenderTarget: () => null, getDrawingBufferSize: (v) => v.set(1500, 1500) };
		g.mesh.onBeforeRender(renderer, scene, cam);
		expect({ ...geometry.attributes }).toEqual(uploaded);
		for (const name in uploaded) expect(geometry.attributes[name]).toBe(uploaded[name]);
		expect(geometry.instanceCount).toBeLessThanOrEqual(uploaded.aPlace.count);
		g.mesh.onAfterRender();
		expect(geometry.attributes.aPlace.count).toBeLessThan(uploaded.aPlace.count);
		g.mesh.onBeforeRender(renderer, scene, cam);
		expect(geometry.instanceCount).toBeLessThanOrEqual(geometry.attributes.aPlace.count);
		g.dispose();
	});
	it('of three heads the two biggest in the picture have their light in every picture, the third in every second', () => {
		const scene = new THREE.Scene();
		const sun = new THREE.DirectionalLight('#ffffff', 2);
		sun.position.set(5, 0, 0);
		scene.add(sun);
		const heads = [0, -3, -6].map((z) => {
			const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 48, 32), new THREE.MeshStandardMaterial());
			m.position.z = z;
			scene.add(m);
			return m;
		});
		scene.updateMatrixWorld(true);
		const grown = heads.map((m) => growHair(m, m, hairOf({ length: 0.4 }), 'phone', 3));
		for (const g of grown) scene.add(g.mesh);
		const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
		cam.position.set(0, 0, 4);
		cam.updateMatrixWorld(true);
		let at = 1e6;
		const clock = vi.spyOn(performance, 'now').mockImplementation(() => at);
		const draw = () => { at += 1000 / 60; for (const g of grown) g.mesh.onBeforeRender({ getRenderTarget: () => null, getDrawingBufferSize: (/** @type {any} */ v) => v.set(500, 500) }, scene, cam); };
		for (let i = 0; i < 40; i++) draw();
		const moved = [0, 0, 0];
		for (let f = 1; f <= 12; f++) {
			const before = grown.map((g) => g.mesh.strandUniforms.hsLight.value[0].z);
			for (const m of heads) { m.rotation.y = 0.1 * f; m.updateMatrixWorld(true); }
			draw();
			grown.forEach((g, i) => { if (g.mesh.strandUniforms.hsLight.value[0].z !== before[i]) moved[i]++; });
		}
		clock.mockRestore();
		for (const g of grown) g.dispose();
		expect(moved).toEqual([12, 12, 6]);
	});
	it('knows which side of the head is open once it is drawn', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 48, 32), new THREE.MeshStandardMaterial());
		m.position.set(3, 6, 0);
		m.updateMatrixWorld(true);
		const g = growHair(m, m, hairOf({ length: 0.4 }), 'phone', 1);
		const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
		cam.position.set(3, 6, 4);
		cam.updateMatrixWorld(true);
		g.mesh.onBeforeRender({ getRenderTarget: () => null, getDrawingBufferSize: (v) => v.set(500, 500) }, null, cam);
		const { grid } = g.counts();
		expect(grid.ready).toBe(true);
		expect(countAt(grid, [0, 0.52, 0], [0, 1, 0])).toBeLessThan(6);
		expect(countAt(grid, [0, 0.52, 0], [0, -1, 0])).toBeGreaterThan(8);
		// a place in the world lands on its own cell
		const at = new THREE.Vector3(3, 6.5, 0).applyMatrix4(g.mesh.strandUniforms.hsCountAt.value);
		expect(at.y * grid.size).toBeCloseTo((0.5 - grid.min[1]) / grid.cell[1], 3);
		g.dispose();
	});
	it('a head that turns has the light where it stands now, in every frame, and at rest nothing is counted anew', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 48, 32), new THREE.MeshStandardMaterial());
		const scene = new THREE.Scene().add(m);
		const sun = new THREE.DirectionalLight('#ffffff', 2);
		sun.position.set(5, 0, 0);
		scene.add(sun);
		scene.updateMatrixWorld(true);
		const g = growHair(m, m, hairOf({ length: 0.4 }), 'phone', 1);
		scene.add(g.mesh);
		const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
		cam.position.set(0, 0, 4);
		cam.updateMatrixWorld(true);
		let at = 1e6;
		const clock = vi.spyOn(performance, 'now').mockImplementation(() => at);
		const u = g.mesh.strandUniforms;
		const draw = () => { at += 1000 / 60; g.mesh.onBeforeRender({ getRenderTarget: () => null, getDrawingBufferSize: (v) => v.set(500, 500) }, scene, cam); };
		for (let i = 0; i < 40; i++) draw();
		expect(u.hsLight.value[0].x).toBeCloseTo(1, 3);
		for (let f = 1; f <= 12; f++) {
			m.rotation.y = 0.1 * f;
			m.updateMatrixWorld(true);
			draw();
			const to = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), -0.1 * f);
			expect(to.dot(u.hsLight.value[0])).toBeGreaterThan(0.999);
			// and the numbers are that light's: open toward it, in the dark behind the head
			const { grid } = g.counts();
			const read = (/** @type {number} */ way) => {
				const [i, j, k] = [to.x, to.y, to.z].map((v, a) => Math.floor((v * 0.52 * way - grid.shown.min[a]) / grid.shown.cell[a]));
				return THREE.DataUtils.fromHalfFloat(grid.data[(i + (j + k * grid.size) * grid.size) * 4 + 3]);
			};
			expect(read(1)).toBeLessThan(8);
			expect(read(-1)).toBeGreaterThan(8);
		}
		clock.mockRestore();
		g.dispose();
	});
	it('a strong PC goes from one count to the next on its card: a count is handed over once, at rest none is made', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 48, 32), new THREE.MeshStandardMaterial());
		const scene = new THREE.Scene().add(m);
		const sun = new THREE.DirectionalLight('#ffffff', 2);
		sun.position.set(5, 0, 0);
		scene.add(sun);
		scene.updateMatrixWorld(true);
		const g = growHair(m, m, hairOf({ length: 0.8, density: 0.1 }), 'pc', 1);
		scene.add(g.mesh);
		const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
		cam.position.set(0, 0, 4);
		cam.updateMatrixWorld(true);
		let at = 5e6;
		const clock = vi.spyOn(performance, 'now').mockImplementation(() => at);
		const u = g.mesh.strandUniforms;
		const [now, was] = [u.hsCount.value, u.hsCountB.value];
		const draw = () => { at += 1000 / 60; g.mesh.onBeforeRender({ getRenderTarget: () => null, getDrawingBufferSize: (v) => v.set(500, 500) }, scene, cam); };
		for (let i = 0; i < 400; i++) draw();
		const light = u.hsLit.value;
		expect([0, 1]).toContain(u.hsGoes.value); // at rest: one count alone
		const all = () => now.version + was.version;
		const rest = [all(), light.version];
		for (let i = 0; i < 60; i++) draw();
		expect([all(), light.version]).toEqual(rest); // and nothing is counted
		let last = u.hsGoes.value;
		for (let i = 0; i < 120; i++) {
			m.position.x = 0.3 * Math.sin(i / 6);
			m.updateMatrixWorld(true);
			draw();
			expect(Math.abs(u.hsGoes.value - last)).toBeLessThan(0.25); // it glides, also where a count comes in
			last = u.hsGoes.value;
		}
		expect(all() - rest[0]).toBeLessThan(25); // of 120 pictures
		expect(all() - rest[0]).toBeGreaterThan(5);
		// a head that turns, stops and turns back: its lights are summed for where it stands, in every picture
		for (let i = 0; i < 60; i++) draw();
		const cells = light.image.width;
		const read = (/** @type {THREE.Vector3} */ to, /** @type {number} */ way) => {
			const p = to.clone().multiplyScalar(0.5 * way).applyMatrix4(m.matrixWorld).applyMatrix4(u.hsLitAt.value).toArray().map((v) => Math.min(cells - 1, Math.max(0, Math.floor(v * cells))));
			return THREE.DataUtils.fromHalfFloat(light.image.data[(p[0] + (p[1] + p[2] * cells) * cells) * 2]);
		};
		for (let i = 0; i < 60; i++) {
			m.rotation.y = i < 25 ? 0.06 * i : i < 40 ? 1.44 : 1.44 - 0.06 * (i - 39);
			m.updateMatrixWorld(true);
			const before = light.version;
			draw();
			if (i > 0 && i < 25) expect(light.version).toBe(before + 1);
			const to = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), -m.rotation.y);
			expect(to.dot(u.hsLight.value[0])).toBeGreaterThan(0.9999);
			expect(read(to, 1)).toBeLessThan(8);
			expect(read(to, -1)).toBeGreaterThan(8);
		}
		// it snaps round: counted at once
		const versions = all();
		m.rotation.y = 3.5;
		m.updateMatrixWorld(true);
		draw();
		expect(all()).toBe(versions + 1);
		expect([0, 1]).toContain(u.hsGoes.value);
		clock.mockRestore();
		g.dispose();
	});
	it('of many heads one hands over its count in a picture, though each reads the clock a little later', () => {
		const scene = new THREE.Scene();
		const heads = [0, 1, 2].map((x) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 24), new THREE.MeshStandardMaterial()); m.position.x = 2 * x; scene.add(m); m.updateMatrixWorld(true); const g = growHair(m, m, hairOf({ length: 0.8, density: 0.1 }), 'pc', 3); scene.add(g.mesh); return { m, g }; });
		const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 50);
		cam.position.set(2, 0, 6);
		cam.updateMatrixWorld(true);
		let [at, frame] = [7e6, 0];
		const clock = vi.spyOn(performance, 'now').mockImplementation(() => (at += 0.05));
		const versions = () => heads.map(({ g }) => g.mesh.strandUniforms.hsCount.value.version + g.mesh.strandUniforms.hsCountB.value.version);
		const many = [0, 0, 0];
		for (let i = 0; i < 200; i++) {
			at += 16;
			frame++;
			const before = versions();
			for (const { m, g } of heads) {
				m.position.z = 0.3 * Math.sin(i / 6);
				m.updateMatrixWorld(true);
				g.mesh.onBeforeRender({ info: { render: { frame } }, getRenderTarget: () => null, getDrawingBufferSize: (v) => v.set(500, 500) }, scene, cam);
			}
			const more = versions().map((v, k) => v - before[k]);
			if (i > 2) expect(more.filter((v) => v > 0).length).toBeLessThanOrEqual(1);
			more.forEach((v, k) => (many[k] += v));
		}
		expect(Math.min(...many)).toBeGreaterThan(10); // and none has to wait for ever
		clock.mockRestore();
		heads.forEach(({ g }) => g.dispose());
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
		expect(p.fine).toBeGreaterThan(p.strands * 0.08); // a computer draws them thin and soft: about twice a phone's, and the wedge between hairline and parting has its own
		expect(p.fine).toBeLessThan(p.strands * 0.17);
		const few = growHair(m, m, hairOf({ length: 1, density: 1, comb: 'parted' }), 'phone', 1)?.debug();
		expect(few.fine).toBeGreaterThan(0);
		expect(few.fine).toBeLessThan(few.strands * 0.08); // a phone keeps its share
		// the parting has its own: more of them than a head with a hairline alone
		expect(p.fine).toBeGreaterThan(d.fine * 0.5);
		const g = parted?.mesh.geometry;
		expect(g.instanceCount).toBe(p.strands + p.fine);
		const blend = g.attributes.aBlend.array;
		const way = g.attributes.aLock.array;
		for (let i = p.strands; i < p.strands + p.fine; i++) {
			expect([-1, -2]).toContain(blend[i * 3 + 2]); // what the shader knows them by; -2: only in a computer's normal view
			const long = Math.hypot(way[i * 4], way[i * 4 + 1], way[i * 4 + 2]);
			expect(long).toBeGreaterThan(0.03);
			expect(long).toBeLessThan(0.46); // a few per cent of a head 2 high, up to two and a half times that in the wedge between hairline and parting
		}
		const more = Array.from({ length: p.fine }, (_, i) => blend[(p.strands + i) * 3 + 2]).filter((z) => z === -2).length;
		expect(more / p.fine).toBeGreaterThan(0.4); // the Cinematic view draws about as many as before
		expect(more / p.fine).toBeLessThan(0.8);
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
	it('a bob ends on one line, long hair in a shallow U, and a slider keeps it', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.MeshStandardMaterial());
		const eye = { getRenderTarget: () => null, getDrawingBufferSize: (/** @type {any} */ v) => v.set(800, 600) };
		const ends = (/** @type {any} */ hair) => {
			// until it hangs still
			let clock = performance.now();
			const now = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 33));
			for (let i = 0; i < 150; i++) hair.mesh.onBeforeRender(eye, null, new THREE.PerspectiveCamera());
			now.mockRestore();
			const tex = hair.mesh.strandUniforms.hsTex.value.image;
			const last = Math.round(hair.mesh.strandUniforms.hsView.value.y);
			const tip = Array.from({ length: tex.height }, (_, i) => tex.data[(i * tex.width + last) * 4 + 1]).sort((a, b) => a - b);
			return [tip[Math.floor(tip.length * 0.9)] - tip[Math.floor(tip.length * 0.1)], tip[tip.length >> 1] - tip[0]];
		};
		const style = (/** @type {string} */ s) => hairOf({ ...HAIR_STYLES.find((x) => x.value === s)?.hair });
		const bob = growHair(m, m, style('bob'), 'pc', 1);
		const [spread, lowest] = ends(bob);
		expect(spread).toBeLessThan(0.12); // of a head 2 high
		expect(lowest).toBeLessThan(0.2); // and no lock hangs far below the line
		const long = growHair(m, m, style('long'), 'pc', 1);
		const [bow] = ends(long);
		expect(bow).toBeGreaterThan(0.02);
		expect(bow).toBeLessThan(0.3);
		bob?.write({ ...style('bob'), length: 1.2 });
		expect(ends(bob)[0]).toBeLessThan(0.4);
	});
	it('the soft edge is the same hairs once more: their ends, the loose ones, the fine ones', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.MeshStandardMaterial({ color: '#c99a78' }));
		for (const [tier, curl] of [['pc', 0], ['pc', 0.7]]) {
			const h = growHair(m, m, hairOf({ length: 1, density: 0.3, curl, comb: 'parted', color: '#402010' }), tier, 1);
			const coat = h.mesh.geometry;
			const soft = h.mesh.children[0];
			const d = h.debug();
			// curls end in the open all over, a blunt cut only at its hem
			expect(d.fringe).toBeGreaterThan(d.fine + d.strands * (curl ? 1 : 0.3));
			expect(d.fringe).toBeLessThan(d.fine + d.strands * (curl ? 1.6 : 1));
			expect(h.mesh.strandUniforms.hsSoft.value).toBe(curl ? 2 : 1); // 2 = the coat leaves the last of its tips to it
			const last = h.mesh.strandUniforms.hsView.value.y;
			const { list: thin, copies, roots, rows, step } = fringeOf(coat.attributes, d.strands, d.fine, last, curl > 0.15, undefined, curl ? 0 : 1);
			let before = 0;
			/** @type {Map<number, number[]>} */
			const whole = new Map();
			const fines = new Set();
			expect(d.fringe).toBe((thin.length + copies.length + roots.length) / 3);
			const draws = h.mesh.children.filter((x) => x.name === 'hair-fringe').map((x) => x.geometry);
			expect(draws.length).toBe(copies.length ? 3 : 1);
			expect(roots.length > 0).toBe(!curl); // a dry hairline's own
			for (const [at, list] of [thin, copies].entries()) for (let i = 0; i < list.length / 3; i++) {
				const g = draws[at];
				if (!i) before = 0;
				const [hair, first, slot] = list.slice(i * 3, i * 3 + 3);
				// the coat's numbers, untouched
				for (const name of ['aRoot', 'aLock', 'aBlend', 'aRand']) {
					const [a, b] = [g.attributes[name], coat.attributes[name]];
					for (let k = 0; k < a.itemSize; k++) if (a.getComponent(i, k) !== b.getComponent(hair, k)) throw new Error(name + i);
				}
				const [x, y, z] = [0, 1, 2].map((k) => g.attributes.aGuide.getComponent(i, k));
				const c = [0, 1, 2].map((k) => coat.attributes.aGuide.getComponent(hair, k));
				if (x !== c[0] || y % PACK !== c[1] || z % PACK !== c[2] || Math.floor(y / PACK) !== first || Math.floor(z / PACK) !== slot) throw new Error('packed ' + i);
				if (first + rows * step > last + step) throw new Error('past the end');
				if (slot === 2) whole.set(hair, [...(whole.get(hair) ?? []), first]);
				if ((slot === 2) !== (at === 1)) throw new Error('a draw of their own ' + i); // dry they are not sent
				if (hair >= d.strands) fines.add(hair);
				else {
					if (hair < before) throw new Error('order'); // both leave together with distance
					before = hair;
				}
			}
			expect(fines.size).toBe(d.fine);
			// soaked, the coat leaves out a hairline's hairs: each of them is here from root to tip, or it would be bald (curls keep theirs)
			const [rand, blend] = [coat.attributes.aRand, coat.attributes.aBlend];
			let rim = 0;
			for (let i = 0; i < d.strands; i++) {
				const mine = whole.get(i);
				const is = !curl && rand.getX(i) <= 0.94 && blend.getZ(i) < 0.98;
				rim += is ? 1 : 0;
				if (!!mine !== is || (mine && (!mine.includes(0) || !mine.some((f) => f > 0 && f <= rows * step)))) throw new Error('hairline ' + i);
			}
			expect(rim > 50).toBe(!curl);
			expect(soft.material.transparent && !soft.material.depthWrite).toBe(true);
			expect(soft.castShadow).toBe(false);
			expect(soft.material.color.getHexString()).toBe('402010');
			h.write(hairOf({ length: 1, density: 0.3, curl, comb: 'parted', color: '#a0b0c0' }));
			expect(soft.material.color.getHexString()).toBe('a0b0c0');
			h.dispose();
		}
	});
	it('the phone program tells every name once, also as a build ships it, without comments', () => {
		const file = readFileSync(new URL('../../src/lib/hair/hairShader.js', import.meta.url), 'utf8');
		const bare = createRequire(import.meta.url)('../../scripts/glsl-comments.cjs').stripShaderComments(file, '/app/src/lib/hair/hairShader.js', (/** @type {string} */ text) => parseAst(text));
		expect(bare.removed).toBeGreaterThan(1000);
		const code = bare.code.replace(/^import .*$/gm, '').replace(/^export (const|function)/gm, '$1');
		const built = new Function('ShaderChunk', ...Object.keys(MAPS), code + '\nreturn { phoneVertex, phoneFragment };')(THREE.ShaderChunk, ...Object.values(MAPS));
		for (const from of [{ phoneVertex, phoneFragment }, built])
			for (const wet of [false, true])
				for (const text of [from.phoneVertex(THREE.ShaderLib.physical.vertexShader, { wet, sleek: true }), from.phoneFragment(THREE.ShaderLib.physical.fragmentShader, { wet })]) {
					const names = [...text.replace(/\/\/.*$/gm, '').matchAll(/^(?:uniform|(?:centroid )?varying|vec[234]|float|bool)\s+(?:highp )?(?:\w+ )?(hs\w+|vHs\w+|vP[a-g]|hr\w+)(?:\[\d\])?\s*[;=]/gm)].map((m) => m[1]);
					expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
				}
	});
	it('the soft edge is drawn with the coat in the standard view, never in the Cinematic one', () => {
		vi.useFakeTimers({ toFake: ['performance'] });
		const m = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshStandardMaterial());
		const h = growHair(m, m, hairOf({ length: 1, density: 0.2 }), 'pc', 1);
		const soft = h.mesh.children[0].geometry;
		const cam = new THREE.PerspectiveCamera();
		cam.position.set(0, 0, 4);
		cam.updateMatrixWorld(true);
		const look = (more) => h.mesh.onBeforeRender({ getRenderTarget: () => null, getDrawingBufferSize: (v) => v.set(1920, 1080), ...more }, null, cam);
		const tips = () => h.mesh.strandUniforms.hsTips.value + 0; // (+ 0: no -0) not 0: the coat leaves hairs out: only while the soft pass draws them
		expect(soft.instanceCount).toBe(0);
		look({});
		expect(soft.instanceCount).toBeGreaterThan(0);
		expect(tips()).toBe(-1); // (under 0: a dry hairline too)
		const very = h.mesh.children[1].geometry; // the hairs that stand in for soaked ones: a draw of its own
		const [all, most] = [very, soft].map((x) => x.attributes.aRoot.count);
		const own = soft.instanceCount;
		const alike = () => expect(Math.abs(very.instanceCount / all - soft.instanceCount / most)).toBeLessThan(0.002);
		expect(very.instanceCount).toBe(0); // dry they are not sent
		const roots = h.mesh.children[2].geometry; // a dry hairline's
		expect(roots.instanceCount).toBeGreaterThan(0);
		water.all = true;
		vi.advanceTimersByTime(100);
		look({});
		expect(h.debug().wet).toBe(1);
		expect(soft.instanceCount).toBe(own);
		expect(very.instanceCount).toBeGreaterThan(0);
		expect(roots.instanceCount).toBe(0); // never both: the hairline would be drawn twice
		alike();
		const near = very.instanceCount;
		cam.position.set(0, 0, 12); // farther off both lists get shorter: sent whole, three soaked heads cost 1.8 ms more
		cam.updateMatrixWorld(true);
		look({});
		alike();
		expect(very.instanceCount).toBeLessThan(near);
		cam.position.set(0, 0, 4);
		cam.updateMatrixWorld(true);
		water.all = false;
		vi.advanceTimersByTime(100);
		look({});
		expect(very.instanceCount).toBe(0);
		look({ isWebGPURenderer: true });
		expect(soft.instanceCount).toBe(0);
		expect(tips()).toBe(0);
		look({});
		h.mesh.onBeforeShadow(null, null, null, cam);
		expect(tips()).toBe(0);
		h.mesh.onAfterShadow();
		expect(tips()).toBe(-1); // (under 0: a dry hairline too)
		expect(h.mesh.geometry.instanceCount).toBeGreaterThan(0);
		cam.position.set(0, 0, 90); // too far to see it: the coat draws everything itself again
		cam.updateMatrixWorld(true);
		look({});
		expect(soft.instanceCount).toBe(0);
		expect(h.mesh.strandUniforms.hsSoft.value).toBe(0);
		expect(tips()).toBe(0);
		expect(h.mesh.geometry.instanceCount).toBeGreaterThan(0);
		cam.position.set(0, 0, -40); // behind the camera
		cam.updateMatrixWorld(true);
		look({});
		expect(soft.instanceCount).toBe(0);
		h.dispose();
		vi.useRealTimers();
	});
	it('a headset and a phone have no soft edge, and their coat then draws every hair and whole tips itself', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshStandardMaterial());
		for (const [tier, soft] of [['quest', 0], ['phone', 0], ['pc', 1]]) {
			const h = growHair(m, m, hairOf({ length: 1, density: 0.5 }), tier, 1);
			expect(h.mesh.children.length).toBe(soft && 3); // thin hairs, the ones for soaked hair, a dry hairline's
			expect(h.mesh.strandUniforms.hsSoft.value).toBe(soft);
			expect(h.debug().fringe > 0).toBe(!!soft);
			h.write(hairOf({ length: 1, density: 0.5, color: '#102030' }));
			h.dispose();
		}
	});
	it('only the soft edge is see-through', () => {
		const [vs, fs] = [THREE.ShaderLib.physical.vertexShader, THREE.ShaderLib.physical.fragmentShader];
		expect(strandVertex(vs, true)).not.toContain('#define HS_FRINGE');
		expect(strandFragment(fs)).not.toContain('#define HS_FRINGE');
		expect(strandVertex(vs, true, undefined, true)).toContain('vHsC = hsC;');
		expect(strandFragment(fs, { fringe: true }).startsWith('#define HS_FRINGE')).toBe(true);
	});
	it('a crop fades at the sides and the nape, and a bob turns in at its end', () => {
		expect(fadeAt(0.1, -0.4, 0.6, 0.5)).toBe(1); // on top nothing is cut
		expect(fadeAt(0.5, -0.4, 0.6, 0.5)).toBeLessThan(0.4);
		expect(fadeAt(0.35, 0.4, 0.6, 0.5)).toBeGreaterThan(0.8); // over the forehead it stays long
		expect(fadeAt(0.1, 0, 1, 1)).toBeGreaterThan(fadeAt(0.1, 0, 1, 0)); // no two spikes are equally long
		expect(turnIn(0)[0]).toBeCloseTo(0);
		expect(turnIn(0.5)[0]).toBeGreaterThan(0.02);
		expect(turnIn(1)[0]).toBeLessThan(-0.1);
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
			const o = Math.round(guide[i * 4]) * W * 4;
			const [x, y, z] = [0, 1, 2].map((k) => tex.image.data[o + k] + root[i * 4 + k]);
			if (y < 0.8 || z < 0) continue;
			const b = Math.floor(Math.abs(x - 2 * partingAt(z / 2)[0]) / 0.011); // the head is 2 high
			if (b < 4) bins[b]++;
		}
		expect(bins[0]).toBeLessThan(bins[1] * 0.8);
		expect(bins[0]).toBeGreaterThan(0); // no ruled empty line either
		expect(bins[0]).toBeLessThan(bins[3] * 0.6);
	});
	it('soaked through, all that hangs under one piece of the round is one clump, whatever height it comes from', () => {
		// 240 ends round the back and the sides, a face without hair in front (+z)
		const angle = Array.from({ length: 240 }, (_, i) => 0.9 + ((i * 0.6180339887) % 1) * (2 * Math.PI - 1.8));
		const ends = angle.flatMap((a, i) => [Math.sin(a) * (0.3 + 0.01 * (i % 7)), Math.cos(a) * (0.3 + 0.01 * (i % 7))]);
		const lead = clumpLeaders(ends, 240);
		const clumps = new Map();
		lead.forEach((l, i) => (expect(lead[l]).toBe(l), clumps.set(l, [...(clumps.get(l) ?? []), angle[i]])));
		expect(clumps.size).toBeGreaterThan(5);
		expect(clumps.size).toBeLessThan(16);
		const spans = [...clumps.values()].map((l) => [Math.min(...l), Math.max(...l)]).sort((a, b) => a[0] - b[0]);
		for (let i = 1; i < spans.length; i++) expect(spans[i][0]).toBeGreaterThan(spans[i - 1][1]); // side by side, none inside another
		const wide = spans.map(([a, b]) => b - a);
		expect(Math.max(...wide)).toBeGreaterThan(1.4 * Math.min(...wide)); // uneven
		expect([...clumpLeaders([0, 1], 1)]).toEqual([0]);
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
	it('moves in the wind as much as its row says, and at 0 it is calm, never stiff', async () => {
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
		expect(off.distanceTo(calm)).toBeGreaterThan(0.05);
		expect(half.distanceTo(calm)).toBeGreaterThan(off.distanceTo(calm) * 1.05);
		expect(unset.distanceTo(half)).toBeLessThan(1e-6); // hair saved before the row blows as it did
	});
	it('a phone and a headset draw wet hair with the program that knows water, and dry hair with the one that does not', () => {
		const clock = vi.spyOn(performance, 'now');
		for (const tier of /** @type {const} */ (['phone', 'quest', 'pc'])) {
			const m = new THREE.Mesh(new THREE.SphereGeometry(0.12, 24, 16), new THREE.MeshStandardMaterial());
			const hair = growHair(m, m, hairOf({ length: 0.4 }), tier, 1);
			let at = 0;
			const program = () => {
				clock.mockReturnValue((at += 30));
				hair.mesh.onBeforeRender({ getRenderTarget: () => ({ height: 600 }) }, m, new THREE.PerspectiveCamera());
				return hair.mesh.material.customProgramCacheKey();
			};
			const dry = program();
			water.all = true;
			const wet = program();
			water.all = false;
			expect(dry.endsWith('dry')).toBe(tier !== 'pc');
			expect(wet.endsWith('dry')).toBe(false);
			expect(program()).toBe(dry);
			hair.dispose();
		}
		clock.mockRestore();
	});
	it('for who asks for less motion, no wind stirs it, whatever its row says', async () => {
		await needWind();
		setSceneWind({ direction: 90, strength: 10, gust: 1 });
		const clock = vi.spyOn(performance, 'now');
		const day = vi.spyOn(Date, 'now');
		const swing = (/** @type {number} */ sway) => {
			const m = new THREE.Mesh(new THREE.SphereGeometry(0.12, 24, 16), new THREE.MeshStandardMaterial());
			const hair = growHair(m, m, hairOf({ length: 1, sway }), 'phone', 1);
			const tips = [];
			for (let i = 1; i < 300; i++) {
				clock.mockReturnValue(i * 30);
				day.mockReturnValue(1e12 + i * 30);
				hair.mesh.onBeforeRender({ getRenderTarget: () => ({ height: 600 }) }, m, new THREE.PerspectiveCamera());
				if (i > 200) tips.push(new THREE.Vector3().fromArray(hair.debug().tip));
			}
			hair.dispose();
			return Math.max(...tips.map((x) => x.distanceTo(tips[0])));
		};
		const blown = swing(1);
		motionPref.set('reduce');
		const still = [swing(0), swing(0.5), swing(1)];
		motionPref.set('system');
		setSceneWind(null);
		clock.mockRestore();
		day.mockRestore();
		expect(blown).toBeGreaterThan(0.005);
		for (const x of still) expect(x).toBeLessThan(blown / 50);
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
	it('two films of one head are the same, whatever it did before each', () => {
		const clock = vi.spyOn(performance, 'now');
		let wall = 1000;
		clock.mockImplementation(() => wall);
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.12, 24, 16), new THREE.MeshStandardMaterial());
		const hair = growHair(m, m, hairOf({ length: 2, density: 0.5, hold: 0.12, cover: 0.55, comb: 'parted' }), 'phone', 1);
		const camera = new THREE.PerspectiveCamera();
		const draw = () => hair.mesh.onBeforeRender({ getRenderTarget: () => ({ height: 600 }) }, null, camera);
		const film = (/** @type {number} */ before, /** @type {number} */ took) => {
			for (let i = 0; i < before; i++) {
				wall += took;
				m.position.x = 0.1 * Math.sin(i / 3);
				draw();
			}
			wall += took * 1.7;
			m.position.x = 0;
			let second = -1;
			runFilmClock(() => second);
			for (let i = 0; i <= 15; i++) {
				second = i / 15 - 1;
				wall += took;
				draw();
			}
			const tips = [];
			for (let i = 1; i <= 45; i++) {
				second = i / 30;
				wall += took;
				m.position.x = 0.3 * second;
				draw();
				tips.push(new THREE.Vector3().fromArray(hair.debug().tip));
			}
			runFilmClock(null);
			return tips;
		};
		const [one, two] = [film(40, 17), film(23, 41)];
		clock.mockRestore();
		hair.dispose();
		expect(Math.max(...one.map((x, i) => x.distanceTo(two[i])))).toBeLessThan(1e-6);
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

it('no coat of hair asks for alpha to coverage: it cost half a millisecond', async () => {
	const { readFileSync } = await import('node:fs');
	for (const f of ['hair/hairStrands.js', 'hair/hairShader.js', 'cinematic/hairCover.js', 'cinematic/hairLines.js']) expect(readFileSync(`src/lib/${f}`, 'utf8')).not.toMatch(/alphaToCoverage/i);
});

describe('a phone draws a hair with corners only where it bends', () => {
	it('from root to tip without a gap, and with all of them where the cut has others', () => {
		for (const [cut, R, many] of [['crop', 12, 6], ['cropDry', 12, 6], ['bob', 12, 9], ['long', 23, 19], ['curly', 45, 25]]) {
			const index = rowsKept(cut, R, 0.22);
			expect(index.length).toBe((many - 1) * 6);
			expect([index[0], index[1], index.at(-1)]).toEqual([0, 1, R * 2 - 1]);
			for (let i = 6; i < index.length; i += 6) expect(index[i]).toBe(index[i - 4]);
			expect(rowsKept(cut, R + 11, 0.22)).toBeUndefined();
		}
		expect(rowsKept('long', 23, 0.45)).toBeUndefined();
		expect(rowsKept('spiky', 12, 0)).toBeUndefined();
	});
});

describe("a phone's soaked crop sends fewer hairs", () => {
	it('never leaves out one the shader would draw', () => {
		const n = 6000;
		const luck = randomOf(5);
		const four = () => Float32Array.from({ length: n * 4 }, () => luck());
		const [root, guide, rand] = [four(), four(), four()];
		const blend = Float32Array.from({ length: n * 3 }, (_, i) => (i % 3 === 2 ? (i % 2 ? -1 : luck() * 1.2) : 0));
		for (let i = 0; i < n; i += 3) root[i * 4 + 3] = 0;
		const seen = seenSoaked(n, root, guide, blend, rand);
		expect(seen.length).toBeLessThan(0.75 * n);
		expect(seen).toEqual([...seen].sort((a, b) => a - b));
		const sent = new Set(seen);
		// dry, only the nape's short ones: they are painted on the skin
		const dry = new Set(seenSoaked(n, root, guide, blend, rand, false));
		for (let i = 0; i < n; i++) expect(dry.has(i), String(i)).toBe(!(blend[i * 3 + 2] < -0.5 && root[i * 4 + 3] > 0));
		const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
		for (let i = 0; i < n; i++) {
			if (sent.has(i)) continue;
			const low = root[i * 4 + 3];
			for (const wet of [SOAKED_UNTIL, SOAKED, 1])
				for (const behind of [0, 0.5, 1]) {
					// hairShader.js hsStrand: HS_FEW `none`, and the hairs of a crop that lie under others
					const gone = blend[i * 3 + 2] < -0.5 ? low > 0 || smooth(0.3, 0.7, wet) > 0.02 + 0.9 * rand[i * 4 + 2] : (rand[i * 4] * 13.7 + rand[i * 4 + 2] * 5.3) % 1 < 0.55 * wet * (1 - behind * Math.max(smooth(0.05, 0.35, low), 0.6 * Math.sin(3.14159 * guide[i * 4 + 3])));
					expect(gone, String(i)).toBe(true);
				}
		}
	});
});

describe("a phone's soaked bob, long cut and curls send fewer hairs", () => {
	it('never leaves out one the shader would draw', () => {
		const n = 6000, luck = randomOf(7), four = () => Float32Array.from({ length: n * 4 }, () => luck());
		const [lock, rand] = [four(), four()], blend = Float32Array.from({ length: n * 3 }, (_, i) => (i % 30 === 2 ? -1 : luck()));
		for (let i = 0; i < n; i += 9) lock.fill(0, i * 4, i * 4 + 3);
		const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
		// (the last: curls soaked through have a shorter list of their own)
		for (const [curled, curls, from] of [[true, 0], [false, 0], [true, 0.4], [true, 1], [true, 1.12, 0.97], [true, 1, 0.97], [true, 0.4, 0.97]]) {
			const seen = seenClumped(n, lock, blend, rand, curled, curls, from), sent = new Set(seen);
			if (from) expect(seen.length).toBeLessThan(seenClumped(n, lock, blend, rand, curled, curls).length);
			expect(seen.length).toBeLessThan(0.67 * n);
			expect(seen).toEqual([...seen].sort((a, b) => a - b));
			for (let i = 0; i < n; i++) {
				if (sent.has(i)) continue;
				expect(blend[i * 3 + 2] < -0.5 || i % 9 === 0, String(i)).toBe(false);
				for (const wet of from ? [0.98, 1] : [SOAKED, 0.95, 1]) {
					// hairShader.js FEWER
					const much = smooth(0.4, 1, wet) * (curled ? (rand[i * 4 + 3] < 0.3 ? (blend[i * 3 + 2] > 0.85 ? 0.45 : 0.84) * curls : 0.78 + 0.06 * curls) : rand[i * 4 + 3] < 0.3 ? 0.45 : 0.79), mine = (rand[i * 4] * 13.7 + rand[i * 4 + 2] * 5.3 + rand[i * 4 + 1] * 3.1) % 1;
					expect((mine - much * 1.15) / 0.1 + 1 + 0.5 * much, String(i)).toBeLessThanOrEqual(0);
				}
			}
		}
	});
	it('a phone has 6 corners to a wave; soaked long hair goes back to its 14 rows, and every one of them has a corner to go there', () => {
		const longest = (rows, crowd) => Math.max(...rows.slice(1).map((k, i) => ((k / rows.at(-1)) ** crowd < 0.35 ? 0 : (k / rows.at(-1)) ** crowd - (rows[i] / rows.at(-1)) ** crowd))); // (nearer the root it hardly waves)
		// how often the longest piece of a hair goes into a wave (the mean one: over 6 times)
		const waves = { long: 2 * (1.2 + 2.6 * 0.22) * WAVY.long.waves, curly: 1.35 * (1.2 + 2.6 * 0.75) * WAVY.curly.waves };
		for (const [rows, crowd, n] of [[KEPT.long, 1.15, waves.long], [KEPT.curly, 1.25, waves.curly]]) {
			expect((rows.length - 1) / n).toBeGreaterThan(6);
			expect(1 / longest(rows, crowd) / n).toBeGreaterThan(4);
		}
		expect(KEPT.longWet).toEqual([0, 2, 3, 4, 5, 6, 7, 8, 9, 11, 13, 16, 19, 22]);
		expect([...new Set(KEPT.long.map(wetRow))]).toEqual(KEPT.longWet);
		expect(rowsKept('long', 23, 0.22, true)).toHaveLength(13 * 6);
		expect(rowsKept('long', 23, 0.22)).toHaveLength(18 * 6);
	});

	it("a phone's wet curls: the dry ones can go hair by hair, and the ones of 2.8.0 have their own program", () => {
		const { vertexShader: V, fragmentShader: F } = THREE.ShaderLib.physical;
		expect(phoneVertex(V, { wet: true, same: true })).toContain('stay *= 1.0 - clamp(hsMore.y');
		expect(phoneVertex(V, { wet: true })).not.toContain('hsMore.y * 6.0');
		// told once, and where this program reads it: without that no damp curl was drawn
		expect(phoneVertex(V, { wet: true, same: true }).match(/uniform vec2 hsMore/g)).toHaveLength(1);
		expect(phoneVertex(V, { wet: true, same: true })).toContain('#ifndef HS_MORE\nuniform vec2 hsMore');
		expect(phoneVertex(V, { wet: true, few: true })).toContain('#ifdef HS_MORE\nuniform vec2 hsMore');
		expect(wetCurlsVertex(V)).toContain('stay *= clamp(hsHere * 6.0');
		for (const inc of ['<common>', '<begin_vertex>', '<beginnormal_vertex>', '<project_vertex>', '<worldpos_vertex>']) expect(V, inc).toContain('#include ' + inc);
		expect(wetCurlsFragment(F)).toContain('RE_Direct');
	});

	it("a phone's wet curls have fewer points on a small head, and the same shape", () => {
		const guides = 4, at = Float32Array.from({ length: guides * 3 }, (_, i) => [0.4, 0.3, 0][i % 3] * (i < 6 ? 1 : -1));
		const own = Object.fromEntries(['hrA', 'hrB', 'hrTint', 'hsSkin', 'hsWet', 'hsDamp', 'hsTall', 'hsSkull', 'hsSkullAt', 'hsSkullTurn', 'hsUneven', 'hsCurls', 'hsSkullWide'].map((k) => [k, { value: 0 }]));
		const names = { aRoot: 3, aOut: 3, aLock: 3, aGuide: 3, aBlend: 3, aRand: 4, uv: 2 };
		const c = growWetCurls({ surface: ball(), wanted: 200, grows: all, inside: () => 1, aside: (l, n) => Float32Array.from(l).slice(0, n * 3), guideAt: at, guideApart: at, fine: Object.fromEntries(Object.entries(names).map(([k, n]) => [k, new Float32Array(n)])), fineCount: 1, own, material: new THREE.MeshStandardMaterial(), leads: [3, 2, 1, 0] });
		const points = Float32Array.from({ length: guides * POINTS * 3 }, (_, i) => Math.sin(i * 0.7)), to = Float32Array.from({ length: guides * 16 }, (_, i) => i);
		const { data, width } = c.u.hsTex.value.image, cell = (k, g) => [...data.slice((g * width + k) * 4, (g * width + k) * 4 + 4)];
		const state = () => { const last = c.u.hsView.value.y; return { last, drawn: Math.min(c.mesh.geometry.index.count, c.mesh.geometry.drawRange.count) / 6, root: cell(0, 1).slice(0, 3), tip: cell(last, 1).slice(0, 3), turn: [1, 2, 3].map((k) => cell(last + k, 1).slice(0, 3)), lead: cell(last + 1, 1)[3] }; };
		c.hang(points, to);
		c.send(1, 900);
		const near = state();
		expect([near.last, near.drawn, near.lead]).toEqual([44, 44, 2]);
		c.send(1, 290); // between the two it stays what it was
		expect(state().last).toBe(44);
		c.send(0.3, 200);
		expect(state()).toEqual({ ...near, last: 33, drawn: 33 });
		c.send(1, 290);
		expect(state().last).toBe(33);
		c.send(1, 330);
		expect(state()).toEqual(near);
		c.u.hsForm.value.w = 6; // more turns, more points; never over 67
		c.send(1, 900);
		expect(state()).toEqual({ ...near, last: 52, drawn: 52 });
		c.u.hsForm.value.w = 12;
		c.send(1, 900);
		expect(state()).toEqual({ ...near, last: 66, drawn: 66 });
	});

	it('every program of a phone knows the place of a hair and which of its corners this is: a fine head sends some hairs in pieces', () => {
		for (const o of [{ wet: true }, { wet: false }, { wet: true, sleek: true }, { wet: false, few: true }, { wet: true, same: true }]) {
			const text = phoneVertex(THREE.ShaderLib.physical.vertexShader, o);
			expect(text).toContain('#define HS_APART');
			expect(text.match(/attribute float aCorner;/g)).toHaveLength(1);
			expect(text.match(/#ifdef HS_APART\nattribute float aCorner;[^\n]*\n#define HS_PLACE/g)).toHaveLength(1);
		}
		expect(strandVertex(THREE.ShaderLib.physical.vertexShader, true)).not.toContain('#define HS_APART');
	});
});

describe('a head set round in one step', () => {
	const at = (deg, x = 0, size = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, 1.6, 0), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (deg * Math.PI) / 180), new THREE.Vector3(0.8, 1, 0.9).multiplyScalar(size)).elements;
	it('a snap turn is told from the fastest real turning', () => {
		for (const deg of [0, 5, 20, 39]) expect(snapped(at(10), at(10 + deg)), `${deg}`).toBe(false);
		for (const deg of [41, 45, 90, 180, 300]) expect(snapped(at(10), at(10 + deg)), `${deg}`).toBe(true);
		expect(snapped(at(10), at(10, 3)), 'only moved').toBe(false);
	});
	it('the hair comes along: it lies on the head as it lay before, each guide with its own bone', () => {
		const from = new Float32Array([...at(0), ...at(20)]);
		const to = new Float32Array([...at(180, 2), ...at(65)]);
		const points = Float32Array.from({ length: 2 * POINTS * 3 }, (_, i) => Math.sin(i * 1.7) * 0.4 + (i % 3 === 1 ? 1.6 : 0));
		const local = (list, m) => Array.from({ length: 2 * POINTS }, (_, k) => new THREE.Vector3().fromArray(list, k * 3).applyMatrix4(new THREE.Matrix4().fromArray(m, Math.floor(k / POINTS) * 16).invert()));
		const before = local(points, from);
		bringAlong(points, from, to);
		local(points, to).forEach((v, k) => expect(v.distanceTo(before[k]), `${k}`).toBeLessThan(1e-5));
	});
});

describe('the curl slider', () => {
	const style = (name, more = {}) => hairOf({ ...HAIR_STYLES.find((s) => s.value === name).hair, color: '#402010', ...more });
	const head = () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 24), new THREE.MeshStandardMaterial());
		m.updateMatrixWorld(true);
		return m;
	};
	it('goes from the straight cut to curls without a jump, and every style is all the one or all the other', () => {
		expect(['bob', 'long', 'curly', 'short', 'spiky'].map((s) => curledAt(style(s)))).toEqual([0, 0, 1, 0, 0]);
		for (const name of ['bob', 'long'])
			for (const of of [(c) => CUTS[c].wave, (c) => CUTS[c].taper, (c) => CUTS[c].short]) {
				const all = Array.from({ length: 101 }, (_, i) => asCurled(style(name, { curl: i / 100 }), of));
				const whole = Math.abs(all[100] - all[0]);
				for (let i = 1; i <= 100; i++) expect(Math.abs(all[i] - all[i - 1])).toBeLessThanOrEqual(whole * 0.031 + 1e-9);
			}
	});
	it('dragged past the middle it is no other cut; a style that is picked is', () => {
		expect(another(style('long', { curl: 0.49 }), style('long', { curl: 0.51 }))).toBe(false);
		expect(another(style('bob', { curl: 0.49 }), style('bob', { curl: 0.51 }))).toBe(false);
		expect(another(style('long'), style('curly'))).toBe(true);
		expect(another(style('bob'), style('curly'))).toBe(true);
		expect(another(style('curly'), style('short'))).toBe(true);
	});
	it('a bob as it comes does not mind the head, so it stays the picture it was; more curl and long hair do', () => {
		const minds = (h) => growHair(...[head()].flatMap((m) => [m, m]), h, 'phone', 1).mesh.strandUniforms.hsSkullWide.value.w;
		expect(['bob', 'long', 'curly'].map((s) => minds(style(s, { density: 0.1 })))).toEqual([0, 1, 1]);
		expect(minds(style('bob', { density: 0.1, curl: 0.1 }))).toBeCloseTo(0.5, 6);
		expect(minds(style('bob', { density: 0.1, curl: 0.15 }))).toBe(1);
	});
	it.each(['pc', 'phone'])('colour changes no hair and no lock: a coloured head moves as the plain one (%s)', (tier) => {
		const m = emptyMap();
		colourRegion(m, 'all', { colour: '#bd8a60', layer: 'lights', strength: 0.3 });
		const map = writeMap(m), [plain, coloured] = [style('long', { density: 0.2 }), style('long', { density: 0.2, map })];
		expect(coloured.map).toBe(map);
		expect(strandKey(coloured, tier, 1)).toBe(strandKey(plain, tier, 1));
		const lists = (h) => ['aRoot', 'aLock', 'aGuide', 'aBlend', 'aRand'].map((k) => h.mesh.geometry.attributes[k].array.slice());
		const [a, b] = [plain, coloured].map((h) => lists(growHair(...[head()].flatMap((o) => [o, o]), h, tier, 1)));
		expect(b).toEqual(a);
	});
	it('two locks curl unlike each other only from a curl of 0.75 on', () => {
		const uneven = (curl) => growHair(...[head()].flatMap((m) => [m, m]), style('curly', { density: 0.1, curl }), 'phone', 1).mesh.strandUniforms.hsUneven.value;
		expect([0.3, 0.75].map(uneven)).toEqual([0, 0]);
		expect(uneven(0.9)).toBeGreaterThan(0.2);
		expect(uneven(1)).toBeCloseTo(0.5, 6);
	});
	it.each(['pc', 'phone'])('hairs change their lock one by one, and it ends where hair grown there starts (%s)', (tier) => {
		const [from, to] = [style('long', { density: 0.2, curl: 0.3 }), style('long', { density: 0.2, curl: 0.45 })];
		expect(strandKey(from, tier, 1)).toBe(strandKey(to, tier, 1));
		const [dragged, fresh] = [growHair(...[head()].flatMap((m) => [m, m]), from, tier, 1), growHair(...[head()].flatMap((m) => [m, m]), to, tier, 1)];
		const lists = (h) => ['aRoot', 'aLock', 'aGuide', 'aBlend', 'aRand'].map((k) => h.mesh.geometry.attributes[k].array.slice());
		const before = lists(dragged), wide = dragged.mesh.strandUniforms.hsLockWide.value;
		dragged.write(to);
		const [after, want] = [lists(dragged), lists(fresh)];
		// (hair by hair, as they grew: a phone sends them in an order that goes by the cut it began with)
		const grown = (/** @type {Float32Array[]} */ l) => {
			const many = l[4].length / 4, by = Array.from({ length: many }, (_, i) => i).sort((p, q) => l[4][p * 4] - l[4][q * 4] || l[4][p * 4 + 2] - l[4][q * 4 + 2]);
			return l.map((x) => by.map((i) => [...x.subarray((i * x.length) / many, ((i + 1) * x.length) / many)]));
		};
		expect(grown(after)).toEqual(grown(want));
		expect(dragged.mesh.strandUniforms.hsLockWide.value).toBeCloseTo(fresh.mesh.strandUniforms.hsLockWide.value, 9);
		expect(dragged.mesh.strandUniforms.hsLockWide.value).toBeLessThan(wide);
		let went = 0;
		const n = before[4].length / 4;
		for (let i = 0; i < n; i++) went += +(before[4][i * 4 + 1] !== after[4][i * 4 + 1]);
		expect(went / n).toBeGreaterThan(0.1);
		expect(went / n).toBeLessThan(0.5);
	});
	it.each(['bob', 'long'])('a computer hangs the widest locks of dry straight hair in two halves of one way (%s)', (cut) => {
		const at = growHair(...[head()].flatMap((m) => [m, m]), style(cut, { density: 0.2, curl: 0 }), 'pc', 1).mesh.geometry.attributes;
		/** @type {Map<number, { middles: Set<number>, n: number }>} */
		const locks = new Map();
		const [L, B] = [at.aLock, at.aBlend].map((a) => a.array);
		for (let i = 0; i < at.aRand.count; i++) {
			if (B[i * 3 + 2] < 0) continue;
			const luck = at.aRand.array[i * 4 + 1], l = locks.get(luck) ?? { middles: new Set(), n: 0 };
			// (a hair in the middle has no way to go)
			if (Math.hypot(L[i * 4], L[i * 4 + 1], L[i * 4 + 2]) < 1e-6) l.middles.add(i);
			l.n++, locks.set(luck, l);
		}
		const all = [...locks.values()], two = all.filter((l) => l.middles.size === 2).length / all.length, n = all.reduce((sum, l) => sum + l.n, 0);
		expect(all.every((l) => l.middles.size <= 2)).toBe(true);
		expect(two).toBeGreaterThan(0.4);
		expect(two).toBeLessThan(0.55);
		expect(n / all.length).toBeGreaterThan(130); // as many whole locks as ever, each with one luck: one wave
	});

});

describe('the head as the shaders know it', () => {
	it('is the same field: the way out and how far off the skin', () => {
		const f = fieldOf(scatterRoots(ball(), 700, 3, all), [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]), map = skullOf(f), n = f.size;
		const at = (i, j, k) => [0, 1, 2, 3].map((c) => THREE.DataUtils.fromHalfFloat(map[(i + n * (j + n * k)) * 4 + c]));
		for (const [i, j, k] of [[0, 12, 12], [12, 23, 11], [4, 5, 18], [20, 12, 3]]) {
			const p = [i, j, k].map((v, c) => f.min[c] + v * f.cell[c]), [x, y, z, d] = at(i, j, k), r = Math.hypot(...p);
			expect(d).toBeCloseTo(r - 0.5, 1);
			expect(Math.hypot(x, y, z)).toBeCloseTo(1, 2);
			expect((x * p[0] + y * p[1] + z * p[2]) / r).toBeGreaterThan(0.9);
		}
	});
	it('every program of hair keeps its waves out of it', () => {
		const basic = THREE.ShaderLib.physical.vertexShader;
		for (const text of [strandVertex(basic, true), strandVertex(THREE.ShaderLib.depth.vertexShader, false), phoneVertex(basic), phoneVertex(basic, { wet: true, few: true }), wetCurlsVertex(basic)]) {
			expect(text.match(/uniform highp sampler3D hsSkull;/g)).toHaveLength(1);
			expect(text).toContain('hsOver(skin, swing,');
		}
	});
});

describe('a head of curls that stops', () => {
	it('draws its free curls up and lets them settle; at rest the slider changes nothing', () => {
		let now = 5000;
		const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
		const grown = (spring) => {
			const m = new THREE.Mesh(new THREE.SphereGeometry(0.12, 32, 24), new THREE.MeshStandardMaterial());
			m.updateMatrixWorld(true);
			const h = growHair(m, m, hairOf({ ...HAIR_STYLES.find((s) => s.value === 'curly').hair, density: 0.05, spring }), 'phone', 1);
			const cam = new THREE.PerspectiveCamera();
			cam.position.z = 1;
			cam.updateMatrixWorld(true);
			const tex = h.mesh.strandUniforms.hsTex.value.image;
			return (pictures, speed) => {
				for (let i = 0; i < pictures; i++) {
					now += 16;
					m.position.x += speed * 0.016;
					m.updateMatrixWorld(true);
					h.mesh.onBeforeRender({ getRenderTarget: () => null, getDrawingBufferSize: (v) => v.set(400, 400) }, null, cam);
				}
				// the last number of a row is no place: how far that guide's curls are drawn out
				const row = tex.width * 4, out = Array.from(tex.data, (v, i) => (i % row === row - 1 ? 0 : i % 4 === 0 ? v - m.position.x : v));
				return Object.assign(out, { drawn: Array.from({ length: tex.height }, (_, i) => tex.data[(i + 1) * row - 1]) });
			};
		};
		const run = (spring) => {
			now = 5000;
			const go = grown(spring), rest = go(120, 0);
			go(40, 0.8);
			return { rest, stopped: go(6, 0), later: go(150, 0) };
		};
		const far = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
		const [none, much] = [run(0), run(1)];
		expect(none.rest.every(Number.isFinite)).toBe(true);
		expect(far(none.rest, much.rest)).toBe(0);
		expect(far(none.stopped, much.stopped)).toBeGreaterThan(0.001);
		expect(far(none.stopped, much.stopped)).toBeLessThan(0.06);
		expect(far(none.later, much.later)).toBeLessThan(0.0005);
		// and the shader is told: pulled up as it stops, no two alike, nothing at rest
		expect([none.rest, none.stopped, much.rest].every((x) => x.drawn.every((v) => v === 0))).toBe(true);
		expect(Math.min(...much.stopped.drawn)).toBeLessThan(-0.03);
		expect(new Set(much.stopped.drawn.filter(Boolean).map((v) => v.toFixed(4))).size).toBeGreaterThan(3);
		expect(Math.max(...much.later.drawn.map(Math.abs))).toBeLessThan(0.002);
		clock.mockRestore();
	});
});

describe('a phone draws only its closest head fine, and only while it has the time', () => {
	it('has every hair once, the sure ones first, of long and short hairs alike', () => {
		const { first, long } = fineOrder(100, 75, 120, 0.5);
		expect([...first].sort((a, b) => a - b)).toEqual(Array.from({ length: 120 }, (_, i) => i));
		expect(long).toBe(38);
		expect(first.slice(0, 38)).toEqual(Array.from({ length: 38 }, (_, i) => i));
		expect(first.slice(38, 48).every((i) => i >= 100)).toBe(true);
		expect(first.slice(-25).every((i) => i >= 75 && i < 100)).toBe(true);
	});
	/** @param {any} w @param {number} from s @param {number} to s @param {number} ms @param {number} [pixels] */
	const live = (w, from, to, ms, pixels = 1) => {
		let [changes, was, on] = [0, null, false];
		for (let t = from * 1000; t < to * 1000; t += ms) {
			w.frame(ms, t);
			on = w.decide(t, pixels);
			if (was !== null && on !== was) changes++;
			was = on;
		}
		return { on, changes };
	};
	it('waits 3 to 4 s for calm frames, then goes fine once', () => {
		const w = fineWatch();
		expect(live(w, 0, 3, 16.7).on).toBe(false);
		expect(live(w, 3, 60, 16.7)).toEqual({ on: true, changes: 1 });
	});
	it('never on a phone that is slow already', () => expect(live(fineWatch(), 0, 120, 25)).toEqual({ on: false, changes: 0 }));
	it('goes back when frames come late, and does not flicker', () => {
		const w = fineWatch();
		let changes = 0;
		// fine costs this phone too much: 25 ms with it, 16.7 without
		for (let t = 0, on = false; t < 600000; t += on ? 25 : 16.7) {
			w.frame(on ? 25 : 16.7, t);
			const now = w.decide(t, 1);
			if (now !== on) changes++;
			on = now;
		}
		expect(changes).toBeLessThanOrEqual(10);
		expect(changes).toBeGreaterThanOrEqual(2);
	});
	it('goes back when the app lowers the resolution, and waits longer while that moves', () => {
		const w = fineWatch();
		expect(live(w, 0, 30, 16.7, 0.72).on).toBe(true);
		expect(live(w, 30, 33, 16.7, 0.61).on).toBe(false);
		const rising = fineWatch();
		live(rising, 0, 3, 16.7, 0.4);
		for (let i = 0; i < 6; i++) expect(live(rising, i * 10, i * 10 + 10, 16.7, 0.5 + i * 0.1).on).toBe(false);
	});
	it('is fine within 4.5 s, and tries again only after 30 s', () => {
		const w = fineWatch();
		expect(live(w, 0, 4.5, 16.7).on).toBe(true);
		expect(live(w, 4.5, 8, 25).on).toBe(false);
		expect(live(w, 8, 33, 16.7).on).toBe(false);
		expect(live(w, 33, 50, 16.7).on).toBe(true);
	});
});

describe("a phone's fine head sends the hairs that make its outline in pieces", () => {
	const style = (name) => hairOf({ ...HAIR_STYLES.find((s) => s.value === name).hair, color: '#402010' });
	it.each([['bob', 3, 1.3, 0.34], ['short', 2, 2, 1]])('%s: every hair once or in all its pieces, and they reach the tip', (name, many, cost, most) => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 24), new THREE.MeshStandardMaterial());
		m.updateMatrixWorld(true);
		const grown = growHair(m, m, style(name), 'phone', 1), { which, all, whole } = grown.piecesForTest();
		const u = grown.mesh.strandUniforms, seen = new Map();
		for (const x of which) seen.set(Math.floor(x), (seen.get(Math.floor(x)) ?? 0) + 1);
		const split = [...seen.values()].filter((x) => x > 1);
		expect(split.every((x) => x === many)).toBe(true);
		expect(split.length / all).toBeGreaterThan(0.1);
		expect(which.length / whole, 'the budget').toBeLessThanOrEqual(cost);
		expect(split.length / all).toBeLessThan(most);
		expect([...which]).toEqual([...which].sort((a, b) => a - b));
		expect(many * u.hsPiece.value.x * u.hsPiece.value.y).toBeGreaterThanOrEqual(u.hsView.value.y);
	});
	it.each([['long', 0.2, 1.1], ['curly', 0.3, 1.15]])('%s: many corners each, so what lies under is left out and pays for a few in pieces', (name, spare, cost) => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 24), new THREE.MeshStandardMaterial());
		m.updateMatrixWorld(true);
		const { which, whole } = growHair(m, m, style(name), 'phone', 1).piecesForTest(), seen = new Map();
		for (const x of which) seen.set(Math.floor(x), (seen.get(Math.floor(x)) ?? 0) + (x % 1 ? 1 : 2));
		expect([...seen.values()].every((x) => x === 2)).toBe(true);
		expect([...which]).toEqual([...which].sort((a, b) => a - b));
		expect(which.length - seen.size).toBeGreaterThan(0.03 * seen.size);
		expect(seen.size / whole).toBeCloseTo(1 - spare, 1);
		expect(which.length / whole, 'the budget').toBeLessThanOrEqual((1 - spare) * cost + 0.01);
	});
	it.each([['bob', 1040, 1], ['long', 300, 1], ['curly', 1010, 0.75]])('%s from near, before it is fine: every hair is there but some of a curly head\'s lowest, those in pieces reach the tip, and few are added', (name, most, least) => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 24), new THREE.MeshStandardMaterial());
		m.updateMatrixWorld(true);
		const grown = growHair(m, m, style(name), 'phone', 1), { which, whole } = grown.nearForTest(), u = grown.mesh.strandUniforms, seen = new Map();
		for (const x of which) seen.set(Math.floor(x), [...(seen.get(Math.floor(x)) ?? []), (x % 1) * 8]);
		if (least === 1) expect(seen.size).toBe(whole);
		else {
			expect(seen.size).toBeLessThan(whole);
			expect(seen.size / whole).toBeGreaterThan(least);
		}
		expect([...which]).toEqual([...which].sort((a, b) => a - b));
		// (as hairShader.js reads them: eighths 1 to 3 are pieces as a fine head's, 4 to 7 the four of a hair that bends at every place)
		for (const its of seen.values()) {
			if (its.length === 1) expect(its[0]).toBe(0);
			else expect(its.length * u.hsPiece.value.x * (its[0] === 4 ? 1 : u.hsPiece.value.y)).toBeGreaterThanOrEqual(u.hsView.value.y);
			its.forEach((x, i) => expect(x).toBe(its.length === 1 ? 0 : its[0] + i));
		}
		expect(which.length - seen.size, 'the budget').toBeGreaterThan(most * 0.9);
		expect(which.length - seen.size, 'the budget').toBeLessThanOrEqual(most);
	});
});

describe('the hair beside a face, whose shade lies on the skin (hangsBeside)', () => {
	it('finds the places half way down that hang furthest in front, on either side, eight at most', () => {
		// twelve guides a side, straight down, further and further back; one more behind the head
		const at = [], per = 5, tall = 2;
		for (const side of [-1, 1]) for (let g = 0; g < 12; g++) for (let k = 0; k < per; k++) at.push(side * Math.sin(0.5 + g * 0.08), 3 - (k * tall) / 4, Math.cos(0.5 + g * 0.08));
		for (let k = 0; k < per; k++) at.push(0.1, 3 - (k * tall) / 4, -1);
		const [one, other] = hangsBeside(at, per, { x: 0, y: 3, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: -1 / tall, z: 0 });
		const first = (from) => Array.from({ length: 8 }, (_, g) => ((from + g) * per + 2) * 3);
		expect([one, other].sort((a, b) => a[0] - b[0])).toEqual([first(0), first(12)]);
	});
	it('says nothing where no hair reaches that far down', () => expect(hangsBeside([0.5, 3, 0.5, 0.5, 2.9, 0.5], 2, { x: 0, y: 3, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: -0.5, z: 0 })).toEqual([[], []]));
});

describe('the soft hairs of a dry hairline', () => {
	// four hairs: at the hairline, there but one of the wide lowest ones, there but loose, inside the hair
	const a = { aRand: { array: [0.5, 0, 0, 0.5, 0.5, 0, 0, 0.1, 0.97, 0, 0, 0.5, 0.5, 0, 0, 0.5] }, aBlend: { array: [0, 0, 0.4, 0, 0, 0.4, 0, 0, 0.4, 0, 0, 1] } };
	it('are where the hairs come up, without the wide lowest further in and the loose ones', () => {
		expect(fringeOf(a, 4, 0, 24, false, false, 1).roots).toEqual([0, 0, 2, 1, 0, 2]); // (at the very edge none is wide and low: left out, they were rows of dots)
		const inner = { ...a, aBlend: { array: Float32Array.from(a.aBlend.array, (x, i) => (i === 5 ? 0.7 : x)) } };
		expect(fringeOf(inner, 4, 0, 24, false, false, 1).roots).toEqual([0, 0, 2]);
	});
	it('a crop, spikes and curls have none', () => {
		expect(fringeOf(a, 4, 0, 24, false, false, 2).roots).toEqual([]);
		expect(fringeOf(a, 4, 0, 24, true, true, 0).roots).toEqual([]);
	});
});
