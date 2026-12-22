// @ts-nocheck — plain fixtures; the code under test is typed
// BUILD IN: the order, the timing and the cap (buildInCore), and that the scene is whole again after every
// render call and on every way a build can end (buildIn, driven through lod.js' real render bracket).
import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { globalScene, isLocked } from '../../src/stores/sceneStore';
import { asCapture } from '../../src/lib/captureHold.js';
import { scanForLod } from '../../src/lib/lod.js';
import { nodeScheduleOf } from '../../src/lib/nodes/index.js';
import { num } from '../../src/lib/nodes/coerce.js';
import { planPieces, openGroups, pieceFill, buildSeconds, buildElapsed } from '../../src/lib/buildInCore.js';
import { tickBuildIn, previewBuildIn, buildInStats } from '../../src/lib/buildIn.js';

const node = (id, x, y, children) => ({ id, box: [x, y, 0, x + 1, y + 1, 1], children });
const ids = (pieces) => pieces.map((p) => p.parts.map((n) => n.id).join('+'));

describe('build in: which pieces, in which order', () => {
	it('ground up goes by the lowest side, whatever order a peer lists them in', () => {
		const list = [node('top', 0, 2), node('low', 0, 0), node('mid', 0, 1)];
		expect(ids(planPieces(list, 'ground up'))).toEqual(['low', 'mid', 'top']);
		expect(ids(planPieces([...list].reverse(), 'ground up'))).toEqual(['low', 'mid', 'top']);
		// one height: outward from the middle, then by id; a hair of float noise changes nothing
		const row = [node('c', 4, 0), node('b', 2, 1e-7), node('a', 0, 0)];
		expect(ids(planPieces(row, 'ground up'))).toEqual(['b', 'a', 'c']);
	});

	it('near to far starts in the middle', () => {
		expect(ids(planPieces([node('far', 0, 0), node('near', 3, 5), node('end', 9, 9)], 'near to far'))[0]).toBe('near');
	});

	it('over the cap the small groups stay one block, and loose pieces share', () => {
		const kids = (p, n) => Array.from({ length: n }, (_, i) => node(p + i, i, 0));
		const big = { id: 'big', box: [0, 0, 0, 50, 50, 50], children: kids('b', 6) };
		const small = { id: 'small', box: [0, 0, 0, 1, 1, 1], children: kids('s', 6) };
		expect(openGroups([small, big], 8).map((n) => n.id).sort()).toEqual(['b0', 'b1', 'b2', 'b3', 'b4', 'b5', 'small']);
		expect(openGroups([small, big], 100)).toHaveLength(12);
		const loose = planPieces(kids('k', 25), 'ground up', 10);
		expect(loose.length).toBeLessThanOrEqual(10);
		expect(loose.flatMap((p) => p.parts)).toHaveLength(25);
	});

	it('every piece starts at 0, ends at 1 and none stands before an earlier one', () => {
		for (const n of [1, 2, 7, 400])
			for (const order of ['ground up', 'all at once']) {
				let last = -1;
				for (let f = 0; f <= 60; f++) {
					const fills = Array.from({ length: n }, (_, i) => pieceFill(i, n, order, (f / 60) * 3, 3));
					const standing = fills.filter((v) => v >= 1).length;
					expect(standing).toBeGreaterThanOrEqual(last);
					last = standing;
					expect(fills.every((v, i) => i === 0 || v <= fills[i - 1])).toBe(true);
					if (f === 0) expect(standing).toBe(0);
				}
				expect(pieceFill(n - 1, n, order, 3, 3)).toBeCloseTo(1);
			}
	});

	it('the output fires exactly when the picture ends, whatever `seconds` holds', () => {
		for (const seconds of [undefined, 4, 0, -3, 999, '2.5', 'junk', NaN])
			expect(nodeScheduleOf('buildin').at({ data: { seconds } }, null, 0, {}, new Set(), { num }), String(seconds)).toBe(buildSeconds({ seconds }));
	});

	it('the clock: outside the window nothing builds; a frame time repeats to the digit', () => {
		expect(buildElapsed(null, 5, 4)).toBe(-1);
		expect(buildElapsed(6, 5, 4)).toBe(-1);
		expect(buildElapsed(1, 5, 4)).toBe(-1);
		expect(buildElapsed(81234.5 - 1.3, 81234.5, 4)).toBe(buildElapsed(50000.123 - 1.3, 50000.123, 4));
	});
});

describe('build in: the scene is never changed', () => {
	let scene, group, camera, boxes, stamp, time, data, uuid, list;
	const tick = (more = {}) =>
		tickBuildIn({ list, nodes: list, time, root: group, player: null, stampOf: (id, triggers) => (triggers ? (triggers.ev?.lastT ?? null) : stamp), read: () => ({ data, uuid }), ...more });
	const masks = () => boxes.map((b) => b.layers.mask);
	/** one render call: what was out of the picture during it */
	const render = () => {
		scene.updateMatrixWorld(true);
		scene.onBeforeRender(null, scene, camera);
		const out = masks().map((m) => m === 0);
		const body = scene.getObjectByName('build-in-blocks');
		const seen = body?.visible ? body.count : 0;
		scene.onAfterRender(null, scene, camera);
		return { out, blocks: seen };
	};
	const whole = () => {
		expect(masks()).toEqual([1, 5, 1]);
		expect(boxes.every((b) => b.visible)).toBe(true);
	};

	beforeEach(() => {
		scene = new THREE.Scene();
		group = new THREE.Group();
		scene.add(group);
		const target = new THREE.Group();
		group.add(target);
		boxes = [0, 1, 2].map((y) => {
			const b = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
			b.position.y = y + 0.5;
			target.add(b);
			return b;
		});
		boxes[1].layers.mask = 5; // "exactly as found" is not "back to the default"
		camera = new THREE.PerspectiveCamera();
		camera.updateMatrixWorld();
		globalScene.set(scene);
		scanForLod();
		isLocked.set(false);
		[stamp, time, data, uuid, list] = [100, 100, { what: 'object', seconds: 3, order: 'ground up' }, target.uuid, [{ id: 'n', type: 'buildin', data: {} }]];
		time = 90; // a Play the test before left running ends here
		tick({ list: [] });
		time = 100;
	});

	it('halfway the lower pieces stand and the rest are blocks, only inside the render call', () => {
		tick();
		expect(render()).toEqual({ out: [true, true, true], blocks: 3 });
		time = 101.5;
		tick();
		whole();
		expect(render()).toEqual({ out: [false, true, true], blocks: 2 });
		whole();
		expect(buildInStats()).toMatchObject({ drawCalls: 1, builds: [{ id: 'n', elapsed: 1.5, pieces: 3, waiting: 2 }] });
		time = 103;
		tick();
		expect(render()).toEqual({ out: [false, false, false], blocks: 0 });
		expect(scene.getObjectByName('build-in-blocks')).toBeUndefined();
	});

	it('a joiner in the middle draws what the others draw; an old stamp draws nothing', () => {
		time = 101.5;
		tick();
		expect(render().out).toEqual([false, true, true]);
		tick({ list: [] });
		time = 500;
		tick();
		expect(render().blocks).toBe(0);
	});

	it('every way out leaves the scene whole and no block behind', () => {
		const ways = {
			'the node goes or is muted': () => tick({ list: [] }),
			'the target goes': () => (group.remove(group.children[0]), tick()),
			'a scene load': () => (group.clear(), tick({ list: [], nodes: [] })),
			'Play stops': () => (isLocked.set(false), tick()),
			'reading the graph fails': () => tick({ read: () => { throw new Error('x'); } })
		};
		const target = group.children[0];
		for (const [name, end] of Object.entries(ways)) {
			group.add(target);
			isLocked.set(true);
			stamp = time += 10;
			tick();
			expect(render().blocks, name + ' (premise)').toBe(3);
			end();
			expect(render(), name).toEqual({ out: [false, false, false], blocks: 0 });
			expect(scene.getObjectByName('build-in-blocks'), name).toBeUndefined();
			whole();
		}
	});

	it('a render that throws is put right before anything else reads the scene', async () => {
		tick();
		scene.onBeforeRender(null, scene, camera);
		expect(masks()).toEqual([0, 0, 0]);
		await Promise.resolve();
		whole();
	});

	it('blocks never outlive a flow that stopped ticking; a saved picture shows the real scene', () => {
		tick();
		expect(asCapture(() => render())).toEqual({ out: [false, false, false], blocks: 0 });
		for (let i = 0; i < 300; i++) render();
		expect(render().blocks).toBe(0);
	});

	it('a deleted piece takes its block along, an added one joins', () => {
		tick();
		boxes[2].removeFromParent();
		tick();
		expect(render().blocks).toBe(2);
		group.children[0].add(boxes[2]);
		time += 1;
		tick();
		expect(buildInStats().builds[0].pieces).toBe(3);
	});

	it('Preview builds without a trigger; the whole scene needs no target', () => {
		stamp = null;
		tick();
		expect(render().blocks).toBe(0);
		data = { ...data, what: 'scene' };
		uuid = null;
		previewBuildIn('n');
		tick();
		expect(render().blocks).toBe(3);
		time += 3;
		tick();
		expect(render().blocks).toBe(0);
	});

	it('a Timeline playhead shows the same frame every time it stands there', () => {
		// what sequencePlayer.previewEvents answers for a playhead at `at` (the real one: e2e build-in)
		let at = null;
		const previewEvents = () => (at === null ? null : { id: 's', name: 'Reveal', events: at >= 1 ? [{ name: 'go', ago: at - 1 }] : [] });
		stamp = null;
		const nodes = [...list, { id: 'ev', type: 'onseqevent', data: { sequence: 'reveal', event: 'Go' } }];
		const frame = (t, clock) => {
			time = clock;
			at = t;
			tick({ nodes, player: { previewEvents } });
			const { out } = render();
			const body = scene.getObjectByName('build-in-blocks');
			return JSON.stringify([out, body ? [...body.geometry.attributes.aInfo.array.slice(0, 12)] : 0, body?.material.uniforms.uTime.value]);
		};
		expect(JSON.parse(frame(0.9, 200))[0]).toEqual([false, false, false]);
		const a = frame(2.5, 300.1234);
		expect(JSON.parse(a)[0]).toEqual([false, true, true]);
		expect(frame(4, 301)).not.toBe(a);
		expect(frame(2.5, 86000.77)).toBe(a);
		at = null;
		tick({ nodes, player: { previewEvents } });
		expect(render().blocks).toBe(0);
	});
});
