// @ts-nocheck: plain fixtures
// Long hair and the body under it: what counts as a neck or a shoulder, that hair stays outside it, and that every frame moves the hair.
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as THREE from 'three';
import { growHair } from '../../src/lib/hair/hairStrands.js';
import { bodyIn, conesOf, hairBody } from '../../src/lib/hair/hairBody.js';
import { guidesOf, stepGuides, soakedMost, POINTS } from '../../src/lib/hair/strandsCore.js';
import { hairOf, HAIR_STYLES } from '../../src/lib/hair/hairCore.js';

let wet = 0;
vi.mock('../../src/lib/weather/wetGate.js', async (real) => ({ ...(await real()), soaked: (_, p) => ({ ...p, gravity: p.gravity + 0.6 * wet }) }));
let blow = 0, gust = 0; // wind from the right, m/s^2 of push; gust = how much harder it blows in turn, 0..1
let beat = 0;
vi.mock('../../src/lib/wind/windField.js', async (real) => ({ ...(await real()), hasWind: () => blow > 0, windRt: { windPush: (_at, _follow, phase = 0) => [-blow * (1 + gust * Math.sin(beat + phase)), 0, 0] } }));
const lit = () => new THREE.MeshStandardMaterial();
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
camera.position.set(0, 1.6, 4);
camera.updateMatrixWorld(true);
const renderer = { getRenderTarget: () => null, getDrawingBufferSize: (v) => v.set(1000, 1000) };
afterEach(() => {
	wet = blow = gust = 0;
	vi.restoreAllMocks();
});

/** a head of 25 cm at 1.6 m, with whatever else @param {any[]} others */
function scene(others, style = 'long', record = {}) {
	const root = new THREE.Scene();
	const all = new THREE.Group(); // the app holds every object in one group in its scene
	root.add(all);
	const head = new THREE.Mesh(new THREE.SphereGeometry(0.125, 32, 24), lit());
	head.position.y = 1.6;
	all.add(head, ...others);
	root.updateMatrixWorld(true);
	const h = growHair(head, head, hairOf({ ...HAIR_STYLES.find((s) => s.value === style).hair, ...record }), 'pc', 1);
	h.around(all);
	let clock = 1000;
	vi.spyOn(performance, 'now').mockImplementation(() => clock);
	const frames = (n, ms = 1000 / 60, each = () => {}) => {
		for (let i = 0; i < n; i++) {
			each(i);
			root.updateMatrixWorld(true);
			clock += ms;
			h.mesh.onBeforeRender(renderer, root, camera);
		}
	};
	const tex = h.mesh.strandUniforms.hsTex.value.image;
	const points = () => Array.from({ length: tex.height * (tex.width - 3) }, (_, i) => new THREE.Vector3().fromArray(tex.data, (Math.floor(i / (tex.width - 3)) * tex.width + (i % (tex.width - 3))) * 4));
	return { root, all, head, h, frames, points };
}
const shoulder = (y = 1.33) => {
	const m = new THREE.Mesh(new THREE.SphereGeometry(0.16, 32, 24), lit());
	m.position.y = y;
	return m;
};
/** the deepest any hair is in a ball of 16 cm */
const depth = (points, m) => Math.max(...points.map((p) => 0.16 - p.distanceTo(m.position)));

describe('hair and the body under it', () => {
	it('lies on it, not in it, also while it moves', () => {
		const m = shoulder();
		const s = scene([m]);
		s.frames(60);
		expect(s.h.debug().body.solids).toBe(1);
		expect(depth(s.points(), m)).toBeLessThan(0.006);
		let worst = 0;
		s.frames(60, 1000 / 60, (i) => {
			s.head.rotation.y = Math.sin(i / 8) * 1.2;
			m.position.x = 0.05 * Math.sin(i / 10);
			if (i > 1) worst = Math.max(worst, depth(s.points(), { position: new THREE.Vector3(0.05 * Math.sin((i - 1) / 10), m.position.y, 0) }));
		});
		expect(worst).toBeLessThan(0.012);
	});
	it('knows which guides fall in front of a shoulder and which behind it: they share no hair', () => {
		const sidesIn = (/** @type {any} */ s) => {
			s.frames(60);
			const { data, width, height } = s.h.mesh.strandUniforms.hsTex.value.image;
			return Array.from({ length: height }, (_, g) => ({ side: data[(g * width + width - 2) * 4 + 3], z: data[(g * width + width - 4) * 4 + 2] }));
		};
		const on = sidesIn(scene([shoulder()]));
		expect(on.every((g) => Math.abs(g.side) <= 1)).toBe(true);
		const front = on.filter((g) => g.side > 0.5), behind = on.filter((g) => g.side < -0.5);
		expect(front.length).toBeGreaterThan(3);
		expect(behind.length).toBeGreaterThan(3);
		expect(front.every((g) => g.z > 0)).toBe(true);
		expect(behind.every((g) => g.z < 0)).toBe(true);
		expect(sidesIn(scene([])).every((g) => g.side === 0)).toBe(true); // hangs free: nothing to part at
	});
	it('leaves out what is worn in the hair, what is far and what is hidden', () => {
		const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 0.1, 24), lit());
		hat.position.y = 1.7;
		const far = shoulder(0.2);
		const hidden = shoulder();
		hidden.visible = false;
		const s = scene([hat, far, hidden]);
		s.frames(3);
		expect(s.h.debug().body).toEqual({ solids: 0, cones: 0, waiting: 0 });
	});
	it('a skinned body becomes cones between its bones, without the head', () => {
		const g = new THREE.CylinderGeometry(0.1, 0.1, 1, 16, 10);
		const n = g.attributes.position.count;
		const [index, weight] = [new Uint16Array(n * 4), new Float32Array(n * 4)];
		for (let i = 0; i < n; i++) [index[i * 4], weight[i * 4]] = [g.attributes.position.getY(i) > 0.01 ? 1 : 0, 1];
		g.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
		g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
		const [low, high] = [new THREE.Bone(), new THREE.Bone()];
		low.position.y = -0.5;
		high.position.y = 0.5;
		low.add(high);
		const mesh = new THREE.SkinnedMesh(g, lit());
		mesh.add(low);
		mesh.updateMatrixWorld(true);
		mesh.bind(new THREE.Skeleton([low, high]));
		const cones0 = conesOf(mesh, new Set());
		const [first, second] = [low, high].map((b) => cones0.find((c) => c.bone === b));
		expect(first.b.y).toBeCloseTo(0.5);
		expect(first.ra).toBeCloseTo(0.1, 1);
		expect(second.b.y).toBeGreaterThan(0.3);
		expect(conesOf(mesh, new Set([high]))).toHaveLength(1);
		const body = hairBody(null, new Set([high]));
		body.look(mesh, [0, 0.5, 0], 0.25, new THREE.Vector3(0, -1, 0), 0.6);
		body.place(true, []);
		low.position.x = 0.2;
		mesh.updateMatrixWorld(true);
		body.place(true, []);
		const { cones } = body.step(0.5, 1);
		expect(cones[0].a[0]).toBeCloseTo(0.2);
		expect(cones[0].wasA[0]).toBeCloseTo(0.1);
		// a head put on a figure of its own lies on that figure, not on one beside it
		const loose = hairBody(new THREE.Mesh(new THREE.SphereGeometry(0.125), lit()), new Set());
		const lies = (/** @type {number} */ x, /** @type {any} */ collide = 'body', things = []) => (loose.look(mesh, [x, 0.8, 0], 0.25, new THREE.Vector3(0, -1, 0), 0.6, collide, things), loose.place(true, []), (loose.step(0.5, 1).cones ?? []).length);
		expect(lies(0.2)).toBeGreaterThan(0);
		expect(lies(0.55)).toBe(0);
		expect(lies(0.55, 'chosen', [mesh.uuid])).toBeGreaterThan(0);
		expect(lies(0.2, 'off')).toBe(0);
	});
});

describe('what hair collides with', () => {
	const mesh = (geometry, x, y, z = 0) => {
		const m = new THREE.Mesh(geometry, lit());
		m.position.set(x, y, z);
		return m;
	};
	const neck = () => mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.13, 24), 0, 1.45);
	const shoulders = () => { const m = mesh(new THREE.CapsuleGeometry(0.11, 0.2, 8, 24), 0, 1.29); m.rotation.z = Math.PI / 2; return m; };
	const chair = () => mesh(new THREE.BoxGeometry(0.45, 0.6, 0.04), 0, 1.2, -0.2);
	const hand = () => mesh(new THREE.BoxGeometry(0.09, 0.18, 0.04), 0.19, 1.5, 0.05);
	const table = () => mesh(new THREE.BoxGeometry(1.4, 0.04, 0.7), 0, 1.1, 0.5);
	/** who of them it lies on @param {any[]} others @param {any} [record] @param {(s: any) => void} [then] */
	const lies = (others, record = {}, then) => {
		const s = scene(others);
		s.h.write(hairOf({ ...HAIR_STYLES.find((x) => x.value === 'long').hair, ...record }));
		s.h.around(s.all);
		then?.(s);
		s.frames(20);
		return s.h.debug().body;
	};
	it('the neck and the shoulders under the head, also as meshes of their own', () => expect(lies([neck(), shoulders()]).solids).toBe(2));
	it('not a hand, a chair back or a table, and not a second person', () => {
		const other = [mesh(new THREE.SphereGeometry(0.125, 24, 16), 0.42, 1.6), mesh(new THREE.CapsuleGeometry(0.16, 0.5, 8, 24), 0.42, 1.2)];
		expect(lies([hand(), chair(), table(), ...other]).solids).toBe(0);
		expect(lies([neck(), shoulders(), hand(), chair(), table(), ...other]).solids).toBe(2);
	});
	it('arms that are in one group with the body', () => {
		const figure = new THREE.Group();
		figure.add(shoulders(), mesh(new THREE.CapsuleGeometry(0.045, 0.25, 8, 16), 0.2, 1.2), mesh(new THREE.CapsuleGeometry(0.045, 0.25, 8, 16), -0.2, 1.2));
		expect(lies([neck(), figure]).solids).toBe(4);
	});
	for (const [x, y] of [[0.7, 0], [-0.6, 0], [0, 1.4], [0.5, -1.4]])
		it(`a head that nods or turns loses none of it, and gets no more: ${x} ${y}`, () => {
			expect(lies([neck(), shoulders(), chair(), hand()], {}, (s) => { s.head.rotation.set(x, y, 0, 'YXZ'); s.root.updateMatrixWorld(true); s.h.around(s.all); }).solids).toBe(2);
		});
	it('a table that touches the body is none of it', () => {
		const top = mesh(new THREE.BoxGeometry(0.9, 0.04, 0.5), 0, 1.25, 0.33);
		expect(lies([neck(), shoulders(), top]).solids).toBe(2);
	});
	it('asks a few of the nearest, however many there are, and measures a skin once', () => {
		const many = Array.from({ length: 1500 }, (_, i) => mesh(new THREE.BoxGeometry(0.02, 0.02, 0.02), 0.03 * Math.sin(i), 1.42 - 0.0001 * i, 0.03 * Math.cos(i)));
		let asked = 0;
		const list = many.map((m) => (m.geometry.computeBoundingSphere(), m.updateMatrixWorld(true), new Proxy(m, { get: (o, k) => (k === 'matrixWorld' && asked++, o[k]) })));
		bodyIn(list, { middle: new THREE.Vector3(0, 1.6, 0), down: new THREE.Vector3(0, -1, 0), tall: 0.25 });
		expect(asked).toBeLessThan(48 * 48 * 40);
	});
	it('a crowd that moves through never makes the body grow without end', () => {
		const many = Array.from({ length: 480 }, (_, i) => mesh(new THREE.BoxGeometry(0.02, 0.02, 0.02), 0.03 * Math.sin(i), 1.44, 0.03 * Math.cos(i)));
		for (const o of many) (o.geometry.computeBoundingSphere(), o.updateMatrixWorld(true));
		let was = new Set();
		for (let n = 0; n < 10; n++) was = bodyIn([...many.slice(n * 48), ...many.slice(0, n * 48)], { middle: new THREE.Vector3(0, 1.6, 0), down: new THREE.Vector3(0, -1, 0), tall: 0.25, was });
		expect(was.size).toBeGreaterThan(20);
		expect(was.size).toBeLessThanOrEqual(48);
	});
	it('many chosen things leave the body its places', () => {
		const g = new THREE.Group();
		for (let i = 0; i < 12; i++) g.add(mesh(new THREE.SphereGeometry(0.25, 24, 16), 0.3 * Math.sin(i / 2), 1.6, 0.3 * Math.cos(i / 2)));
		const parts = [neck(), shoulders()];
		const near = hairBody(null, new Set());
		const root = new THREE.Group();
		root.add(...parts, g);
		root.updateMatrixWorld(true);
		near.look(root, [0, 1.6, 0], 0.25, new THREE.Vector3(0, -1, 0), 0.5, 'chosen', [g.uuid]);
		near.place(true, []);
		const on = (/** @type {any} */ (near.step(0.5, 1)).solids ?? []).map((/** @type {any} */ x) => x.mesh);
		for (const p of parts) expect(on).toContain(p);
		expect(on.length).toBe(8);
	});
	it('off: nothing but its own head', () => expect(lies([neck(), shoulders(), chair()], { collide: 'off' }).solids).toBe(0));
	it('chosen: the body and what was chosen, a group with all in it, and what is gone is no matter', () => {
		const c = chair(), g = new THREE.Group();
		g.add(hand());
		expect(lies([neck(), shoulders(), c, table()], { collide: 'chosen', things: [c.uuid, 'gone'] }).solids).toBe(3);
		expect(lies([neck(), shoulders(), c, g], { collide: 'chosen', things: [g.uuid] }).solids).toBe(3);
		expect(lies([neck(), shoulders(), c], { collide: 'body', things: [c.uuid] }).solids).toBe(2);
	});
	it('a record from outside: only known words, a few real ids', () => {
		expect(hairOf({}).collide).toBe('body');
		expect(hairOf({ collide: 'everything', things: 'x' })).toMatchObject({ collide: 'body', things: [] });
		expect(hairOf({ things: [1, null, '<b>', 'a'.repeat(65), 'a', 'a', 'b', 'c', 'd', 'e'] }).things).toEqual(['a', 'b', 'c', 'd']);
	});
});

describe('tidy .. soaked', () => {
	it('the drawing is told how soaked it is only as far as it is wet, half way by default', () => {
		for (const [soaked, water, want] of /** @type {const} */ ([[undefined, 1, 0.5], [undefined, 0, 0], [0, 1, 0], [1, 0, 0], [1, 1, 1], [0.6, 0.5, 0.3]])) {
			const s = scene([], 'long', { soaked });
			wet = water;
			s.frames(3);
			expect(s.h.mesh.strandUniforms.hsSoaked.value).toBeCloseTo(want, 5);
			vi.restoreAllMocks();
		}
	});
	it('a bob gathers slower from the middle of the slider on, or its nape is bare; other cuts go all the way', () => {
		for (const [cut, soaked, want] of /** @type {const} */ ([['bob', 0.3, 0.3], ['bob', 0.5, 0.5], ['bob', 1, 0.6], ['long', 1, 1], ['curly', 1, 1]])) expect(soakedMost(soaked, cut)).toBeCloseTo(want, 5);
		wet = 1;
		const s = scene([], 'bob', { soaked: 1 });
		s.frames(3);
		expect(s.h.mesh.strandUniforms.hsSoaked.value).toBeCloseTo(0.6, 5);
		expect(s.h.mesh.strandUniforms.hsSplit.value).toBeCloseTo(0.6, 5);
	});
	it('soaked long hair hangs in heavy clumps: from the middle of the slider on, not tidy, not dry, no other cut', () => {
		for (const [cut, soaked, water, want] of /** @type {const} */ ([['long', undefined, 1, 1], ['long', 1, 1, 1], ['long', 0, 1, 0], ['long', 1, 0, 0], ['bob', 1, 1, 0], ['curly', 1, 1, 0]])) {
			const s = scene([], cut, { soaked });
			wet = water;
			s.frames(3);
			const u = s.h.mesh.strandUniforms;
			expect(u.hsClump.value, cut + soaked + water).toBeCloseTo(want, 5);
			if (cut === 'long') expect(u.hsSplit.value).toBeCloseTo(want, 5);
			vi.restoreAllMocks();
		}
	});
	it('the more water long hair holds, the less a wind lifts it; dry, the slider changes nothing', () => {
		const out = (/** @type {number} */ soaked, /** @type {number} */ water) => {
			const s = scene([], 'long', { soaked });
			[wet, blow] = [water, 8];
			s.frames(150);
			const tip = s.h.mesh.strandUniforms ? [...s.h.debug().tip] : [];
			vi.restoreAllMocks();
			return tip;
		};
		const [tidy, half, full] = [0, 0.5, 1].map((x) => out(x, 1)[1]); // how high the end of a lock hangs
		expect(half).toBeLessThan(tidy);
		expect(full).toBeLessThan(half);
		expect(out(1, 0)).toEqual(out(0, 0));
	});
	it('a record from outside: a number between 0 and 1, or half way', () => {
		for (const [raw, want] of /** @type {const} */ ([[2, 1], [-1, 0], [NaN, 0.5], ['x', 0.5], [{}, 0.5], [0.4, 0.4]])) expect(hairOf({ soaked: raw }).soaked).toBe(want);
	});
});

describe('wind from the side', () => {
	it('a lull without any wind leaves hair that lies as combed where it is', () => {
		const g = guidesOf(4);
		g.step = 0.05;
		for (let i = 0; i < 4; i++) for (let k = 0; k < POINTS; k++) g.rest.set([0.1 * i + 0.13, -0.05 * k, 0.11], (i * POINTS + k) * 3);
		(g.points.set(g.rest), g.before.set(g.rest), g.near.fill(-1));
		const still = new Float32Array(64);
		for (let i = 0; i < 4; i++) still.set(new THREE.Matrix4().elements, i * 16);
		const field = /** @type {any} */ ({ min: [-9, -9, -9], cell: [1, 1, 1], data: new Float32Array(8).fill(9), size: 2 });
		stepGuides(g, still, still, field, /** @type {any} */ ({ hold: 0.25, gravity: 1, damping: 2, wind: [5, 0, 0], gap: 0.001, sway: 1.8, windward: 0, head: [0, 0, 0, 0.12], fastest: 6, home: 1.2, surge: 0 }), 1 / 60);
		expect(g.points.every(Number.isFinite)).toBe(true);
	});
	it('calm, it presses the hair on that side to the head and carries no lock of it over the top; the other side blows out', () => {
		const s = scene([], 'bob', { sway: 0 });
		s.frames(60);
		const W = s.h.mesh.strandUniforms.hsTex.value.image.width - 3;
		const tips = () => s.points().filter((_, i) => i % W === W - 1).map((p) => p.x - s.head.position.x);
		const still = tips();
		const right = still.map((x, i) => [x, i]).filter(([x]) => x > 0.06).map(([, i]) => i);
		const left = still.map((x, i) => [x, i]).filter(([x]) => x < -0.06).map(([, i]) => i);
		expect(Math.min(right.length, left.length)).toBeGreaterThan(20);
		blow = 14;
		let over = 0, out = 0;
		for (let n = 0; n < 40; n++) {
			s.frames(10);
			const now = tips();
			over = Math.max(over, right.filter((i) => now[i] < -0.02).length);
			out = Math.max(out, left.reduce((a, i) => a + still[i] - now[i], 0) / left.length);
		}
		expect(out).toBeGreaterThan(0.03);
		expect(over).toBeLessThan(right.length * 0.1);
	});
	it('from a clear face to locks that wrap over the head', () => {
		const over = [0, 0.5, 1].map((over) => {
			const s = scene([], 'bob', { over });
			blow = 0;
			s.frames(60);
			const W = s.h.mesh.strandUniforms.hsTex.value.image.width - 3;
			const tips = () => s.points().filter((_, i) => i % W === W - 1).map((p) => p.x);
			const right = tips().map((x, i) => [x, i]).filter(([x]) => x > 0.04).map(([, i]) => i);
			blow = 14;
			let sum = 0;
			for (let n = 0; n < 30; n++) {
				s.frames(6);
				const now = tips();
				if (n > 9) sum += right.filter((i) => now[i] < -0.01).length / right.length / 20;
			}
			vi.restoreAllMocks();
			return sum;
		});
		expect(over[0]).toBeLessThan(0.1);
		expect(over[1]).toBeGreaterThan(over[0] + 0.1);
		expect(over[2]).toBeGreaterThan(over[1] + 0.15);
	});
	it('as it comes long hair and curls swing with the gusts, a bob only falls back in their lulls, a crop only leans', async () => {
		const { windOf } = await import('../../src/lib/hair/strandsCore.js');
		expect(windOf(0.5, 0.5, 'long')).toEqual({ surge: 1.6, bend: 1.8, windward: 0.8, peak: 1.5, late: 0.25, apart: 0.25, light: 0.45, flutter: 0 });
		expect(windOf(0.5, 0.5, 'curly')).toEqual({ surge: 1.6, bend: 1.8, windward: 0.8, peak: 9, late: 0, apart: 0, light: 0.5, flutter: 0 });
		for (const cut of ['crop', 'spiky', 'swept']) expect(windOf(0.5, 0.5, cut)).toMatchObject({ surge: 0, bend: 1.2, windward: 0, late: 0, apart: 0 });
	});
	it('a gust runs down long hair, from the root to the tip', () => {
		for (const [style, late] of /** @type {const} */ ([['long', 0.02]])) {
			const s = scene([], style);
			s.frames(60);
			const W = s.h.mesh.strandUniforms.hsTex.value.image.width - 3;
			/** @type {[number[][], number[][]]} middles and tips */
			const seen = [[], []];
			[blow, gust] = [14, 0.4];
			for (let n = 0; n < 60 * 6; n++) {
				beat = (n / 60) * 5.3;
				s.frames(1);
				const x = s.points().map((p) => p.x);
				if (n >= 143) [W >> 1, W - 1].forEach((k, l) => seen[l].push(x.filter((_, i) => i % W === k)));
			}
			// where in the gust's round each of them is, s
			const when = (/** @type {number[]} */ list) => {
				const m = list.reduce((a, b) => a + b, 0) / list.length;
				let [c, d] = [0, 0];
				list.forEach((v, n) => ([c, d] = [c + (v - m) * Math.cos((n / 60) * 5.3), d + (v - m) * Math.sin((n / 60) * 5.3)]));
				return Math.atan2(d, c);
			};
			const turn = (/** @type {number} */ a) => Math.atan2(Math.sin(a), Math.cos(a)) / 5.3;
			const all = when(seen[1].map((r) => r.reduce((a, b) => a + b, 0)));
			const lag = turn(all - when(seen[0].map((r) => r.reduce((a, b) => a + b, 0))));
			expect(lag, style).toBeGreaterThan(late);
			vi.restoreAllMocks();
			[blow, gust] = [0, 0];
		}
	});
	it('a bob in the wind is never held in one pose: it falls back in the lulls and its ends shiver, but goes no further out', async () => {
		const { windOf } = await import('../../src/lib/hair/strandsCore.js');
		expect(windOf(0.5, 0.5, 'bob')).toMatchObject({ bend: 1.2, windward: 0, peak: 1 });
		expect(windOf(1, 0.5, 'bob')).toMatchObject({ surge: 1.6, bend: 1.8, windward: 0.8, late: 0, apart: 0, flutter: 0 });
		expect(windOf(0.5, 0.5, 'crop')).toMatchObject({ surge: 0, flutter: 0 });
		const g = guidesOf(4);
		g.step = 0.02;
		for (let i = 0; i < 4; i++) for (let k = 0; k < POINTS; k++) g.rest.set([0.1 * i, -0.02 * k, 0], (i * POINTS + k) * 3);
		const still = new Float32Array(64);
		for (let i = 0; i < 4; i++) still.set(new THREE.Matrix4().elements, i * 16);
		const field = /** @type {any} */ ({ min: [-9, -9, -9], cell: [1, 1, 1], data: new Float32Array(8).fill(9), size: 2 });
		const run = (/** @type {any} */ more, /** @type {number} */ wind) => {
			(g.points.set(g.rest), g.before.set(g.rest), g.near.fill(-1), g.gust.fill(0), (g.gusts = undefined), (g.h = 0));
			const seen = [];
			for (let n = 0; n < 540; n++) {
				const time = n / 90;
				stepGuides(g, still, still, field, /** @type {any} */ ({ hold: 0.25, gravity: 1, damping: 2, wind: [wind, 0, 0], gap: 0.001, sway: 1.2, head: [0, 0, 0, 0.12], fastest: 6, home: 1.2, time, surge: 1 + 0.4 * Math.sin(time * 5.3), ...more }), 1 / 90);
				if (n > 180) seen.push(Array.from({ length: 4 }, (_, i) => Array.from(g.points.slice((i * POINTS + POINTS - 1) * 3, (i * POINTS + POINTS) * 3))));
			}
			return seen;
		};
		const { late, apart, peak, flutter } = windOf(0.5, 0.5, 'bob');
		const [held, free] = [run({ surge: 1 }, 6), run({ late, apart, peak, flutter }, 6)];
		const out = (/** @type {number[][][]} */ s) => s.map((x) => x.reduce((a, p, i) => a + p[0] - 0.1 * i, 0) / 4);
		const range = (/** @type {number[]} */ x) => Math.max(...x) - Math.min(...x);
		expect(Math.min(...out(free))).toBeLessThan(Math.min(...out(held)) * 0.6);
		expect(Math.max(...out(free))).toBeLessThan(Math.max(...out(held)) * 1.02);
		expect(range(free.map((x) => x[0][2]))).toBeGreaterThan(range(held.map((x) => x[0][2])) * 2);
		// and without wind it is the same hair, to the last bit
		expect(run({ late, apart, peak, flutter }, 0)).toEqual(run({ surge: 1 }, 0));
	});
	it('wild, it swings the whole bob out with every gust and lets it fall back', () => {
		const s = scene([], 'bob', { sway: 1, over: 0 });
		s.frames(60);
		const W = s.h.mesh.strandUniforms.hsTex.value.image.width - 3;
		const mean = () => { const t = s.points().filter((_, i) => i % W === W - 1); return t.reduce((a, p) => a + p.x, 0) / t.length; };
		const swing = (/** @type {number} */ g) => {
			[blow, gust] = [14, g];
			const seen = [];
			for (let n = 0; n < 300; n++) { beat = (n / 60) * 5.3; s.frames(1); if (n > 120) seen.push(mean()); }
			return seen.slice(1).reduce((a, x, i) => a + Math.abs(x - seen[i]), 0) / (seen.length / 60);
		};
		const [calm, gusty] = [swing(0), swing(0.3)];
		expect(gusty).toBeGreaterThan(0.08); // m/s; 0.17 in 2.7.1
		expect(gusty).toBeGreaterThan(calm * 1.6);
	});
});

describe('the comb', () => {
	it('keeps the fringe of a crop up on a head of 2 m', () => {
		const s = scene([], 'short');
		s.head.scale.set(6.4, 8, 7.2);
		s.frames(560);
		const W = s.h.mesh.strandUniforms.hsTex.value.image.width - 3;
		const all = s.points();
		const falls = Array.from({ length: all.length / W }, (_, i) => [all[i * W], all[i * W + W - 1]]).filter(([root]) => root.z - s.head.position.z > 0.4).map(([root, tip]) => root.y - tip.y);
		// in steps twice as long it once fell four times as far and lay open at the parting
		expect(falls.reduce((a, b) => a + b, 0) / falls.length / 8).toBeLessThan(0.008);
	});
});

describe('a head put somewhere else', () => {
	for (const w of [0, 1])
		it(`keeps its hair as it hangs, also when a setting changes in that same frame, wet ${w}`, () => {
			const m = shoulder();
			const s = scene([m]);
			wet = w;
			s.frames(240);
			const hangs = s.points().map((p) => p.sub(s.head.position));
			for (const o of [s.head, m]) o.position.z -= 5;
			s.root.updateMatrixWorld(true);
			s.h.around(s.all); // the look for body parts that every change of a setting brings
			s.frames(1, 100); // a slow frame, several steps
			const now = s.points().map((p) => p.sub(s.head.position));
			expect(Math.max(...now.map((p, i) => p.distanceTo(hangs[i])))).toBeLessThan(0.01);
		});
});

describe('steps and frames', () => {
	for (const fps of [30, 60, 90, 144])
		it(`at ${fps} frames a second the roots are where the head is, in every frame`, () => {
			const s = scene([]);
			s.frames(20, 1000 / fps);
			let worst = 0;
			const start = s.points()[0].clone().sub(s.head.position);
			s.frames(30, 1000 / fps, (i) => {
				if (i) worst = Math.max(worst, s.points()[0].clone().sub(s.head.position).distanceTo(start));
				s.head.position.x += 1 / fps;
			});
			expect(worst).toBeLessThan(0.0005);
		});
	it('a head turned hard and stopped: its hair stays together and comes to rest', () => {
		const s = scene([]);
		s.frames(60);
		const tex = s.h.mesh.strandUniforms.hsTex.value.image;
		const tips = () => Array.from({ length: tex.height }, (_, i) => new THREE.Vector3().fromArray(tex.data, (i * tex.width + tex.width - 4) * 4));
		const apart = (list) => list.reduce((sum, p, i) => sum + Math.min(...list.filter((_, j) => j !== i).map((q) => p.distanceTo(q))), 0) / list.length;
		const before = apart(tips());
		let most = 0;
		s.frames(50, 1000 / 60, (i) => {
			s.head.rotation.y = 1.4 * Math.min(1, i / 20);
			if (i % 5 === 0) most = Math.max(most, apart(tips()));
		});
		expect(most / before).toBeLessThan(1.5);
		s.frames(180);
		const now = s.points();
		s.frames(1);
		expect(Math.max(...s.points().map((p, i) => p.distanceTo(now[i]))) * 60).toBeLessThan(0.08);
	});
	// a row each: all six in one took longer than a test may on a slow machine
	for (const style of ['spiky', 'short'])
		for (const water of [0, 0.3, 1])
			it(`short hair is not pulled into kinks or balls by the hair beside it: ${style}, wet ${water}`, () => {
				// it stands, then it rains
				wet = 0;
				const s = scene([], style);
				s.frames(30);
				s.frames(210, 1000 / 60, () => (wet = Math.min(water, wet + 1 / 60)));
				const { data, width, height } = s.h.mesh.strandUniforms.hsTex.value.image;
				const straight = Array.from({ length: height }, (_, i) => {
					const way = Array.from({ length: width - 3 }, (_, k) => new THREE.Vector3().fromArray(data, (i * width + k) * 4));
					return way.at(-1).distanceTo(way[0]) / way.slice(1).reduce((sum, p, k) => sum + p.distanceTo(way[k]), 0);
				});
				expect(Math.min(...straight), `${style}, wet ${water}`).toBeGreaterThan(0.6);
			});
	it('comes to rest, and rests the same whatever the frames were like', () => {
		for (const style of ['long', 'bob', 'curly', 'short', 'spiky']) {
			const rests = [() => 1000 / 60, (/** @type {number} */ i) => 8 + ((i * 37) % 41)].map((ms) => {
				const s = scene([], style);
				for (let t = 0, i = 0; t < 5000; t += ms(i++)) s.frames(1, ms(i));
				const now = s.points();
				s.frames(1);
				expect(Math.max(...s.points().map((p, i) => p.distanceTo(now[i]))), `${style} trembles`).toBeLessThan(0.0005);
				return now;
			});
			expect(Math.max(...rests[0].map((p, i) => p.distanceTo(rests[1][i]))), style).toBeLessThan(0.0005);
		}
	}, 20000);
});
