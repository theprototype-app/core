// @ts-nocheck — plain fixtures; the code under test is typed
// The natural look on real three objects, without a renderer: which layers exist, that they move with the
// clock and that nothing is left behind.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { fxCoverKind } from '../../src/lib/cinematic/cinematicCore.js';
import { createFlowWater, skyFor } from '../../src/lib/sim/flowWaterLook.js';
import { TILE_TIME } from '../../src/lib/sim/flowWaterCore.js';
import { flowPathGeometry } from '../../src/lib/sim/flowPathObject.js';

const river = { look: 'natural', smooth: true, width: 20, speed: 3, points: [[0, 100, 0], [100, 98, 10], [104, 20, 0], [200, 18, 0]] };
const puffs = (w) => (w.group.children.find((c) => c.name.includes('spray'))?.geometry.getAttribute('position').count ?? 0) / 4;
const names = (w) => w.group.children.map((c) => c.name.split(' ')[1]);

describe('spray', () => {
	it('keeps the warm colour of an evening: never cut off to pure white', () => {
		const w = createFlowWater(river), scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(), sun = new THREE.DirectionalLight('#ffb469', 5);
		sun.position.set(-0.4, 0.4, -0.8);
		scene.environment = new THREE.Texture();
		scene.environmentIntensity = 0.5;
		scene.add(sun, new THREE.HemisphereLight('#7fa6ee', '#8a7458', 1.15), w.group);
		scene.updateMatrixWorld(true);
		w.tick(500, cam);
		const c = w.group.children.at(-1).geometry.getAttribute('color');
		// every corner of every puff: some are darker than others, none is brighter than the light allows, none loses the colour
		const all = Array.from({ length: c.count }, (_, i) => [c.getX(i), c.getZ(i)]), most = Math.max(...all.map(([x]) => x));
		expect(most).toBeLessThan(1.4005);
		expect(most).toBeGreaterThan(1.3);
		expect(Math.min(...all.map(([x]) => x))).toBeGreaterThan(0.8);
		for (const [x, z] of all) expect(z).toBeLessThan(x * 0.9);
	});
	it('falling water is whiter than the light on it: a warm sun does not make it beige, and in white light nothing changes', () => {
		const white = (light) => {
			const w = createFlowWater(river), scene = new THREE.Scene(), sun = new THREE.DirectionalLight(light, 4);
			sun.position.set(-0.4, 0.4, -0.8);
			sun.updateMatrixWorld();
			scene.add(sun, w.group);
			w.tick(500, new THREE.PerspectiveCamera());
			return w.group.children.find((m) => /falls/.test(m.name)).material.color;
		};
		const warm = white('#ffb469'), plain = white('#ffffff');
		expect(warm.b / warm.r).toBeGreaterThan(1.2);
		expect(plain.b / plain.r).toBeGreaterThan(0.95);
		expect(plain.b / plain.r).toBeLessThan(1.1);
	});
	it('faces the camera, also when the river is turned, and the Cinematic view knows it', () => {
		const w = createFlowWater(river), cam = new THREE.PerspectiveCamera();
		w.group.matrixAutoUpdate = true;
		w.group.rotation.y = 0.9;
		cam.position.set(50, 40, 90);
		cam.lookAt(104, 20, 0);
		w.group.updateMatrixWorld(true);
		cam.updateMatrixWorld(true);
		w.tick(500, cam);
		const mesh = w.group.children.at(-1), p = mesh.geometry.getAttribute('position');
		const at = (i) => new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
		const n = at(1).sub(at(0)).cross(at(3).sub(at(0))).normalize();
		expect(n.dot(cam.getWorldDirection(new THREE.Vector3()))).toBeCloseTo(-1, 4);
		expect(fxCoverKind(mesh, mesh.material)).toBe('spray');
	});
});

describe('createFlowWater', () => {
	it('the falling sheet writes no depth (its see-through rim hid the fall behind it), the river does; together they are the whole water', () => {
		const w = createFlowWater(river), [body, sheet] = w.group.children;
		expect([body.material.depthWrite, sheet.material.depthWrite]).toEqual([true, false]);
		const height = (m) => { const p = m.geometry.getAttribute('position'), i = m.geometry.index.array; return [...i].map((k) => p.getY(k)); };
		expect(Math.min(...height(body))).toBeLessThan(21);
		expect(Math.max(...height(sheet)) - Math.min(...height(sheet))).toBeGreaterThan(60);
	});
	it('river with a fall: water, foam, strands, veil, spray; a flat river has no strands and no spray', () => {
		const w = createFlowWater(river);
		expect(names(w)).toEqual(['body', 'sheet', 'foam', 'banks', 'froth', 'falls', 'veil', 'boil', 'wet', 'stones', 'spray']);
		expect(puffs(w)).toBeGreaterThan(15);
		expect(new Set(names(createFlowWater({ look: 'natural' })))).toEqual(new Set(['body', 'foam']));
		w.dispose();
	});
	it('no see-through sheet is drawn twice: backs and fronts in turn were more than half of the cost', () => {
		const w = createFlowWater(river);
		let sheets = 0;
		w.group.traverse((o) => {
			const m = o.material;
			if (!m?.transparent || m.side !== THREE.DoubleSide) return;
			sheets++;
			expect(m.forceSinglePass, o.name).toBe(true);
		});
		expect(sheets).toBeGreaterThan(8);
		w.dispose();
	});
	it('the stones are seen from outside: their faces look away from their middle', () => {
		const m = createFlowWater(river).group.children.find((c) => c.name.includes('stones')), p = m.geometry.getAttribute('position'), n = m.geometry.getAttribute('normal');
		const size = 252, mid = new THREE.Vector3(), v = new THREE.Vector3(), w = new THREE.Vector3(); // points of the first stone
		for (let i = 0; i < size; i++) mid.add(v.fromBufferAttribute(p, i));
		mid.divideScalar(size);
		let out = 0;
		for (let i = 0; i < size; i++) if (v.fromBufferAttribute(p, i).sub(mid).dot(w.fromBufferAttribute(n, i)) > 0) out++;
		expect(out / size).toBeGreaterThan(0.95);
	});
	it('a phone draws fewer puffs and no veil, spray 0 none', () => {
		expect(names(createFlowWater(river, { light: true }))).toEqual(['body', 'sheet', 'foam', 'falls', 'wet', 'stones', 'spray']);
		const count = (r, o) => puffs(createFlowWater(r, o));
		expect(count(river, { light: true })).toBeLessThan(count(river));
		expect(count({ ...river, spray: 0 })).toBe(0);
	});
	it('the pictures move DOWN the river, and two devices at the same moment agree', () => {
		const a = createFlowWater(river), b = createFlowWater(river);
		a.tick(1000.25);
		b.tick(1000.25);
		const map = (w) => w.group.children.find((c) => c.name.includes('foam')).material.map;
		expect(map(a).offset.y).toBe(map(b).offset.y);
		const cloud = (w) => [...w.group.children.at(-1).geometry.getAttribute('position').array];
		expect(cloud(a)).toEqual(cloud(b));
		// the place on the river where the picture's row 0 is, now and a moment later
		const g = a.group.children.find((c) => c.name.includes('foam')).geometry, uv = g.getAttribute('uv'), pos = g.getAttribute('position');
		const xOf = (row) => {
			for (let i = 0; i + 7 < uv.count; i += 7) if (uv.getY(i) >= row && uv.getY(i + 7) < row) return pos.getX(i + 3);
		};
		const before = xOf(-1.5 - map(a).offset.y);
		a.tick(1000.65);
		expect(xOf(-1.5 - map(a).offset.y)).toBeGreaterThan(before);
	});
	it('water shows a sky in the colours of the scene, and leaves a scene with a sky image alone', () => {
		const scene = new THREE.Scene(), w = createFlowWater(river), body = w.group.children[0].material;
		scene.background = new THREE.Color('#e9cfa6');
		scene.add(new THREE.HemisphereLight('#8fb0d8', '#4a4638', 0.9), w.group);
		w.tick(10);
		const map = body.envMap;
		expect(map.mapping).toBe(THREE.EquirectangularReflectionMapping);
		const px = (row) => THREE.DataUtils.fromHalfFloat(map.image.data[row * 32 * 4]) / THREE.DataUtils.fromHalfFloat(map.image.data[row * 32 * 4 + 2]);
		expect(px(17)).toBeGreaterThan(px(31)); // warm at the horizon, blue above
		w.tick(12);
		expect(body.envMap).toBe(map); // made once
		scene.environment = new THREE.Texture();
		w.tick(14);
		expect(body.envMap).toBe(null);
		expect(skyFor(new THREE.Scene())).toBe(null);
		w.dispose();
	});
	it('a box of the scene that stands in the river gets foam round it, once; one on the bank does not', () => {
		const run = (x) => {
			const scene = new THREE.Scene(), w = createFlowWater({ look: 'natural', width: 12, foam: 0.6, points: [[0, 0, 0], [0, -0.5, -80]] });
			const box = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3));
			box.position.set(x, 0.4, -40);
			box.updateMatrixWorld(true);
			scene.add(box, w.group);
			for (let i = 0; i < 90; i++) w.tick(i / 60);
			return w.group.children.filter((c) => c.name === 'Flow collars (visual)');
		};
		const [ring] = run(1);
		ring.geometry.computeBoundingBox();
		const mid = ring.geometry.boundingBox.getCenter(new THREE.Vector3());
		expect(Math.abs(mid.x - 1)).toBeLessThan(1);
		expect(Math.abs(mid.z + 40)).toBeLessThan(2.5);
		expect(run(20).length).toBe(0);
	});
	it('no loop: the water runs straight down the river, and when a picture comes round another part of it passes', () => {
		const w = createFlowWater(river), foam = w.group.children.find((c) => c.name === 'Flow foam (visual)'), map = foam.material.map;
		const at = (t) => (w.tick(t), [map.offset.x, map.offset.y]);
		const [u0, v0] = at(0), rounds = [];
		for (let k = 1; k * TILE_TIME.foam < 15; k++) {
			const [u, v] = at(k * TILE_TIME.foam);
			expect(Math.abs(Math.round(v - v0) - (v - v0))).toBeLessThan(1e-6); // a whole round along ...
			rounds.push(Math.abs(u - u0 - Math.round(u - u0)));
		}
		expect(Math.min(...rounds)).toBeGreaterThan(0.02); // ... never the same place across
		w.dispose();
	});
	it('lies on the ground of the scene where its path goes under it', () => {
		const scene = new THREE.Scene(), w = createFlowWater({ look: 'natural', width: 12, foam: 0.6, points: [[0, 0, 0], [0, -1, -80]] });
		const hill = new THREE.Mesh(new THREE.PlaneGeometry(60, 24).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial());
		hill.position.set(0, 0.6, -40);
		hill.updateMatrixWorld(true);
		scene.add(hill, w.group);
		const lowest = () => {
			const p = w.group.children.find((c) => c.name === 'Flow body (visual)').geometry.getAttribute('position');
			let y = Infinity;
			for (let i = 0; i < p.count; i++) if (Math.abs(p.getZ(i) + 40) < 8 && Math.abs(p.getX(i)) < 4) y = Math.min(y, p.getY(i));
			return y;
		};
		expect(lowest()).toBeLessThan(0);
		for (let i = 0; i < 90; i++) w.tick(i / 60);
		expect(lowest()).toBeGreaterThan(0.6);
		w.dispose();
	});
	it('a stream comes in ON the river, also when that one was lifted onto its ground and is made later', () => {
		const scene = new THREE.Scene(), add = (flow) => {
			const o = new THREE.Mesh(new THREE.BufferGeometry()), w = createFlowWater(flow);
			o.userData.flowPath = flow;
			scene.add(o, w.group);
			return w;
		};
		const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 200).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial());
		ground.position.set(0, 1.5, -80); // 1.5 m over the path of the river
		scene.add(ground);
		const stream = add({ look: 'natural', smooth: true, width: 6, foam: 0.6, points: [[60, 4, -60], [35, 3, -70], [16, 1.7, -78]] });
		const main = add({ look: 'natural', width: 20, foam: 0.6, points: [[0, 0, 0], [0, -0.5, -160]] });
		scene.updateMatrixWorld(true);
		for (let i = 0; i < 400 && !(stream.group.userData.settled && main.group.userData.settled); i++) for (const w of [stream, main]) w.tick(i / 60);
		expect(stream.group.userData.settled && main.group.userData.settled).toBe(true);
		const p = stream.group.children.find((c) => c.name === 'Flow foam (visual)').geometry.getAttribute('position');
		let low = Infinity;
		for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i)) < 7) low = Math.min(low, p.getY(i));
		expect(low).toBeGreaterThan(1.5); // aimed at the path it was at 0, under the river
		expect(low).toBeLessThan(3);
		for (const w of [stream, main]) w.dispose();
	});
	it('dispose leaves no material, texture or geometry behind', () => {
		const w = createFlowWater(river);
		let gone = 0;
		const all = new Set();
		w.group.traverse((o) => [o.geometry, o.material, o.isMesh && o.material.map].forEach((x) => x && !(o.name.includes('spray') && x === o.material.map) && all.add(x)));
		for (const x of all) x.addEventListener('dispose', () => gone++);
		w.dispose();
		expect(gone).toBe(all.size);
		expect(w.group.parent).toBe(null);
	});
	it('the saved ribbon of a wide river stays small, a small stream keeps its rows', () => {
		const wide = flowPathGeometry({ ...river, width: 30, points: [[0, 0, 0], [1500, -50, 100], [2000, -60, 900]] });
		expect(wide.getAttribute('position').count).toBeLessThan(1700);
		expect(flowPathGeometry({}).getAttribute('position').count).toBeGreaterThan(24);
	});
});
