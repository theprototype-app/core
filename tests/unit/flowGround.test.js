// @ts-nocheck: plain fixtures; the code under test is typed
// A plain river lies on the ground: lifted where the ground covers it, left alone everywhere else.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { tickRiverGround, riverGroundDebug } from '../../src/lib/sim/flowGround.js';
import { stampFlowPath, applyFlowPathTo, flowPathGeometry, riverLift } from '../../src/lib/sim/flowPathObject.js';
import { applyFlowFloat } from '../../src/lib/sim/motionNodes.js';

let clock = 0;
/** the scene looks until nothing is left to do */
function settle(root) {
	root.updateMatrixWorld(true);
	const rivers = [];
	root.traverse((o) => o.userData.flowPath && rivers.push(o));
	for (let i = 0; i < 400; i++) tickRiverGround(root, rivers, (clock += 1100));
}
function river(points, extra = {}) {
	const r = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
	stampFlowPath(r);
	applyFlowPathTo(r, { points, width: 2, speed: 2, ...extra });
	return r;
}
/** uneven land: height(x, z) */
function land(height, size = 40, cells = 80) {
	const g = new THREE.PlaneGeometry(size, size, cells, cells).rotateX(-Math.PI / 2);
	const p = g.getAttribute('position');
	for (let i = 0; i < p.count; i++) p.setY(i, height(p.getX(i), p.getZ(i)));
	return new THREE.Mesh(g, new THREE.MeshStandardMaterial());
}
const box = (at, size) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial());
	m.position.set(...at);
	return m;
};
/** the lowest the river's middle lies over `height`, over all rows */
function clear(r, height) {
	const p = r.geometry.getAttribute('position'), uv = r.geometry.getAttribute('uv'), v = new THREE.Vector3();
	let least = Infinity;
	for (let i = 0; i < p.count; i++) {
		if (Math.abs(uv.getX(i) - 0.5) > 0.3 && uv.getX(i) !== 0.5) continue;
		v.fromBufferAttribute(p, i).applyMatrix4(r.matrixWorld);
		least = Math.min(least, v.y - height(v.x, v.z));
	}
	return least;
}
const scene = (...objects) => {
	const root = new THREE.Group();
	root.add(...objects);
	return root;
};
const plain = (r) => {
	const a = [...r.geometry.getAttribute('position').array], b = [...flowPathGeometry(r.userData.flowPath).getAttribute('position').array];
	return a.length === b.length && a.every((x, i) => x === b[i]);
};

describe('a plain river and the ground', () => {
	it('is laid on uneven land that covers it, on a slope too, and keeps its record', () => {
		const h = (x, z) => -x * 0.2 + 0.35 * Math.sin(x * 0.5) + 0.05 * Math.sin(z);
		const r = river([[-15, 3, 0], [0, 0, 0], [15, -3, 0]]);
		const record = JSON.stringify(r.userData.flowPath);
		const root = scene(land(h), r);
		root.updateMatrixWorld(true);
		expect(-3 * (3.1 / 15) - h(3.1, 0)).toBeLessThan(-0.3); // under the ground before
		settle(root);
		expect(clear(r, h)).toBeGreaterThan(-0.02);
		expect(JSON.stringify(r.userData.flowPath)).toBe(record);
	});
	it('comes back to its path when the ground goes away, and nothing adds up', () => {
		const h = (x) => 0.3 * Math.cos(x * 0.2);
		const ground = land(h), r = river([[-12, 0, 0], [12, 0, 0]]), root = scene(ground, r);
		settle(root);
		const first = [...r.geometry.getAttribute('position').array];
		ground.position.x += 1e-7; // looked at again
		settle(root);
		const again = [...r.geometry.getAttribute('position').array];
		expect(Math.max(...again.map((x, i) => Math.abs(x - first[i])))).toBeLessThan(1e-4);
		root.remove(ground);
		settle(root);
		expect(plain(r)).toBe(true);
		expect(riverLift.has(r)).toBe(false);
	});
	it('a river that is above the ground, in its bed, under a bridge or in the air keeps its very geometry', () => {
		const cases = {
			above: [land(() => -0.05)],
			bed: [land((x, z) => (Math.abs(z) < 0.75 ? -0.5 : 0.6))], // its edges are in the banks
			bridge: [box([0, -0.5, 0], [40, 0.8, 40]), box([0, 1.5, 0], [6, 0.4, 12])],
			tunnel: [box([0, -0.5, 0], [40, 0.8, 40]), box([0, 2, 0], [20, 2, 40])],
			air: []
		};
		for (const [name, objects] of Object.entries(cases)) {
			const r = river([[-15, 0, 0], [15, 0, 0]]), root = scene(...objects, r), g = r.geometry;
			settle(root);
			expect([name, r.geometry === g]).toEqual([name, true]);
		}
	});
	it('a rock in the stream, a tree crown and a hill it runs into are no ground to climb', () => {
		const rock = new THREE.Mesh(new THREE.SphereGeometry(2.5, 24, 16), new THREE.MeshStandardMaterial());
		const crown = new THREE.Mesh(new THREE.SphereGeometry(6, 24, 16), new THREE.MeshStandardMaterial({ transparent: true }));
		const hill = box([14, 0, 0], [8, 6, 30]);
		for (const thing of [rock, crown, hill]) {
			const r = river([[-15, 0, 0], [15, 0, 0]]), root = scene(box([0, -1, 0], [40, 1.8, 40]), thing, r), g = r.geometry;
			settle(root);
			expect(r.geometry === g).toBe(true);
		}
	});
	it('a fall stays in front of the rock', () => {
		const h = (x) => (x < 0 ? 6 : x < 1.5 ? 6 - x * 4 : 0);
		const r = river([[-12, 6.05, 0], [0, 6.05, 0], [1, 0.05, 0], [12, 0.05, 0]]), root = scene(land(h), r), g = r.geometry;
		settle(root);
		expect(r.geometry === g).toBe(true);
	});
	it('works for a turned, scaled, mirrored river and ground', () => {
		const h = (x, z) => 0.4 * Math.cos(x * 0.2) * Math.cos(z * 0.1);
		const ground = land(h), r = river([[-5, 0, 0], [5, 0, 0]]);
		ground.scale.x = -1; // the land is even in x
		r.rotation.y = 0.7;
		r.scale.setScalar(2);
		const root = scene(ground, r);
		settle(root);
		expect(clear(r, h)).toBeGreaterThan(-0.02);
	});
	it('what floats on it is carried by it', () => {
		const h = () => 0.4, r = river([[-10, 0, 0], [10, 0, 0]]), leaf = new THREE.Object3D(), root = scene(land(h, 60), r, leaf);
		settle(root);
		const ride = (y) => {
			applyFlowFloat(leaf, { pos: [-5, y, 0], rot: [0, 0, 0], scale: [1, 1, 1] }, { path: r.uuid, bob: 0 }, 1, { root, key: 'leaf' + y });
			return leaf.position.y;
		};
		expect(ride(0)).toBeGreaterThan(0.4); // placed on the path, under the ground
		expect(ride(0.6)).toBeCloseTo(0.6, 5); // placed on the water one sees
	});
	it('at its end in another river it comes down to its own level', () => {
		const h = (x) => (x > 9.5 ? -1 : 0.3), big = river([[12, 0, -18], [12, 0, 18]], { width: 5 }), r = river([[-12, 0.02, 0], [11, 0.02, 0]]), root = scene(land(h), big, r);
		settle(root);
		const p = r.geometry.getAttribute('position');
		expect(p.getY(4)).toBeGreaterThan(0.3); // the middle: nine corners a row
		expect(p.getY(p.count - 1)).toBeCloseTo(0.02, 2);
	});
	it('a river that comes, goes or lies beside it: the same shape whatever came first', () => {
		const h = (x) => (x > 9.5 ? -1 : 0.3), near = (o) => {
			const p = o.geometry.getAttribute('position'); // the height 1.5 m before the land ends, where it comes down to another river
			for (let i = 0; i < p.count; i++) if (p.getX(i) > 8) return p.getY(i);
			return NaN;
		};
		const big = river([[12, 0, -18], [12, 0, 18]], { width: 5 }), r = river([[-12, 0.02, 0], [11, 0.02, 0]]), root = scene(land(h), r);
		settle(root);
		const alone = near(r);
		expect(alone).toBeGreaterThan(0.25);
		root.add(big);
		settle(root);
		expect(near(r)).toBeLessThan(alone - 0.05); // it flows into the new one
		big.removeFromParent();
		settle(root);
		expect(near(r)).toBeCloseTo(alone, 5);
	});
	it('a copy beside a river lies as high as the river, and the two come to rest', () => {
		const one = river([[-10, 0, 0], [10, 0, 0]]), two = river([[-10, 0, 0], [10, 0, 0]]), root = scene(land(() => 0.3, 60), one, two);
		two.position.set(0.5, 0, 0.5);
		settle(root);
		const y = (o) => Array.from(o.geometry.getAttribute('position').array).filter((_, i) => i % 3 === 1).map((v) => +v.toFixed(4));
		expect(Math.min(...y(one))).toBeGreaterThan(0.25);
		expect(y(two)).toEqual(y(one));
		const was = [one.geometry, two.geometry], n = riverGroundDebug().searches;
		settle(root);
		expect([one.geometry, two.geometry].map((g, i) => g === was[i])).toEqual([true, true]);
		expect(riverGroundDebug().searches).toBe(n);
	});

	// ---- a river with its OWN surface (its mesh was edited, or made elsewhere) ----
	const hump = (x) => 0.3 * Math.cos(x * 0.2);
	const places = (o) => [...o.geometry.getAttribute('position').array];
	const apart = (a, b) => (a.length === b.length ? Math.max(...a.map((x, i) => Math.abs(x - b[i]))) : Infinity);
	/** a save and a load: the JSON the app's sends and session files hold */
	const reload = (o) => new THREE.ObjectLoader().parse(JSON.parse(JSON.stringify(o.toJSON())));
	/** watches whether a geometry is thrown away */
	const watch = (g) => {
		const w = { gone: false };
		g.addEventListener('dispose', () => (w.gone = true));
		return w;
	};

	it('a river with its own surface keeps it over land that covers it, for good, and through save and load', () => {
		const own = {
			moved: (g) => g.getAttribute('position').setX(7, g.getAttribute('position').getX(7) + 0.05),
			smooth: (g) => g.copy(new THREE.PlaneGeometry(24, 2, 300, 4).rotateX(-Math.PI / 2)),
			painted: (g) => g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 3).fill(0.5), 3)),
			texture: (g) => g.getAttribute('uv').setX(3, 0.25)
		};
		for (const [name, edit] of Object.entries(own)) {
			const r = river([[-12, 0, 0], [12, 0, 0]]), ground = land(hump), root = scene(ground, r);
			edit(r.geometry);
			const g = r.geometry, was = places(r), w = watch(g);
			settle(root);
			expect([name, r.geometry === g, w.gone, riverLift.has(r)]).toEqual([name, true, false, false]);
			ground.position.y += 0.05; // the land there changed: it looks again, and still leaves it
			settle(root);
			expect([name, r.geometry === g, w.gone]).toEqual([name, true, false]);
			const back = reload(r), g2 = back.geometry;
			settle(scene(land(hump), back));
			expect([name, back.geometry === g2, apart(places(back), was)]).toEqual([name, true, 0]);
		}
	});
	it('a plain river that was lifted comes back to the very same shape, save after save, and to its line without the ground', () => {
		let r = river([[-12, 0, 0], [12, 0, 0]]);
		settle(scene(land(hump), r));
		const first = places(r);
		expect(plain(r)).toBe(false);
		for (let i = 0; i < 2; i++) {
			r = reload(r);
			settle(scene(land(hump), r));
			expect(apart(places(r), first)).toBeLessThan(1e-4);
			expect(riverLift.has(r)).toBe(true); // what floats on it is carried after a load too
		}
		r = reload(r);
		settle(scene(r));
		expect(plain(r)).toBe(true);
		expect(riverLift.has(r)).toBe(false);
	});
	it('a lifted river that is edited by hand keeps the edit, also after a load and when the ground goes', () => {
		const r = river([[-12, 0, 0], [12, 0, 0]]), ground = land(hump), root = scene(ground, r);
		settle(root);
		const g = r.geometry, p = g.getAttribute('position'), w = watch(g);
		p.setY(400, p.getY(400) + 0.05); // up here and down there: the sum stays
		p.setY(500, p.getY(500) - 0.05);
		p.needsUpdate = true;
		const was = places(r);
		root.remove(ground);
		settle(root);
		expect([r.geometry === g, w.gone]).toEqual([true, false]);
		const back = reload(r);
		settle(scene(land(hump), back));
		expect(apart(places(back), was)).toBe(0);
	});
	it('a river whose faces were cut or turned while its corners stayed keeps them: plain, lifted, and after a load', () => {
		const faces = (o) => (o.geometry.index ? [...o.geometry.index.array] : null);
		const edits = {
			cut: (g) => g.setIndex([...g.index.array].filter((_, i) => i < 30 || i >= 42)), // four faces out of the middle
			turned: (g) => {
				const ix = [...g.index.array];
				[ix[31], ix[32]] = [ix[32], ix[31]];
				g.setIndex(ix);
			},
			loose: (g) => g.setIndex(null)
		};
		for (const lifted of [false, true])
			for (const [name, edit] of Object.entries(edits)) {
				const r = river([[-12, 0, 0], [12, 0, 0]]), ground = land(hump), root = scene(ground, r);
				if (lifted) settle(root);
				expect(plain(r)).toBe(!lifted);
				const g = r.geometry, w = watch(g);
				edit(g);
				const was = faces(r), at = places(r);
				ground.position.y += 0.05;
				settle(root);
				expect([name, lifted, r.geometry === g, w.gone]).toEqual([name, lifted, true, false]);
				const back = reload(r), g2 = back.geometry;
				settle(scene(land(hump), back));
				expect([name, lifted, back.geometry === g2, apart(places(back), at)]).toEqual([name, lifted, true, 0]);
				expect(faces(back)).toEqual(was);
				root.remove(ground);
				settle(root);
				expect([name, lifted, r.geometry === g, w.gone]).toEqual([name, lifted, true, false]);
			}
	});
});
