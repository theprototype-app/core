// @ts-nocheck
// NODE-01 (Animation family): each motion effect's apply lives in its definition (`tick`), and the
// animation-player nodes hand their pairs over through `tickPairs`. These rows pin the moved bodies and
// keep the runtime free of the family's type compares.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import animation from '../../src/lib/nodes/families/animation.js';
import { nodeTickOf, coreRegistryErrors } from '../../src/lib/nodes/index.js';

const def = (type) => animation.nodes.find((n) => n.type === type);
const MOVED = ['hoveranimate', 'toggleanim', 'shake', 'spin', 'turntable', 'rotor', 'flowfloat', 'bounce', 'orbit', 'oscillate', 'moveto', 'rotateto', 'scaleto', 'pathpatrol', 'followpath', 'wander', 'ambientanimal', 'orientvelocity', 'bodywave', 'windsway', 'windzone', 'mistbank', 'lightbeam', 'holdcloth', 'ropelength', 'waterflow', 'wetness', 'wetzone', 'reliefdepth', 'jointtarget'];
const vec = () => ({
	x: 0, y: 0, z: 0,
	set(x, y, z) { Object.assign(this, { x, y, z }); return this; },
	fromArray(a) { return this.set(a[0], a[1], a[2]); }
});
const obj = () => ({ uuid: 'o1', userData: {}, position: vec(), rotation: vec(), scale: vec() });

describe('Animation family: the motion apply lives in the definition', () => {
	it('every moved type has a tick and the registry stays clean', () => {
		for (const t of MOVED) expect(typeof nodeTickOf(t), t).toBe('function');
		expect(coreRegistryErrors()).toEqual([]);
	});

	it("applyAnimation no longer compares the moved types", () => {
		const all = readFileSync(new URL('../../src/lib/flowRuntime.js', import.meta.url), 'utf8');
		const at = all.indexOf('function applyAnimation(');
		const src = all.slice(at, all.indexOf('\n}\n', at));
		expect(src).toMatch(/nodeTickOf\(anim\.type\)/);
		for (const t of MOVED) expect(src.includes(`anim.type === '${t}'`), t).toBe(false);
		expect(src).not.toMatch(/TWEEN_TYPES\.has\(anim\.type\)/);
	});

	it('shake, bounce and orbit add to the pose (the old case bodies)', () => {
		const o = obj();
		def('bounce').tick({ id: 'n' }, { object: o, base: null, data: { amplitude: 2, speed: 1 }, time: Math.PI / 2 }, {});
		expect(o.position.y).toBeCloseTo(2);
		const s = obj();
		def('shake').tick({ id: 'n' }, { object: s, base: null, data: { intensity: 1, speed: 1 }, time: 1 }, {});
		expect(s.position.x).toBeCloseTo(Math.sin(7.1) * 0.3);
		expect(s.position.z).toBeCloseTo(Math.sin(6.3 + 2.7) * 0.3);
		const r = obj();
		const rt = { originOffsetOf: () => null };
		def('orbit').tick({ id: 'n' }, { object: r, base: null, data: { radius: 2, speed: 1 }, time: 0 }, rt);
		expect([r.position.x, r.position.z]).toEqual([2, 0]);
	});

	it('spin and orbit turn about the origin when the object carries one', () => {
		const pivot = { x: 5, y: 0, z: 7 };
		const rt = {
			originOffsetOf: (o) => o.userData.origin ?? null,
			originPivotOf: () => pivot,
			spinAngle: (time, speed) => time * speed,
			spinPositionAbout: vi.fn(() => [1, 2, 3])
		};
		const base = { pos: [0, 0, 0] };
		const plain = obj();
		def('spin').tick({ id: 'n' }, { object: plain, base, data: { axis: 'x', speed: 2 }, time: 0.5 }, rt);
		expect(plain.rotation.x).toBe(1);
		expect(rt.spinPositionAbout).not.toHaveBeenCalled();
		const hinged = obj();
		hinged.userData.origin = [1, 0, 0];
		def('spin').tick({ id: 'n' }, { object: hinged, base, data: { speed: 1 }, time: 0.25 }, rt);
		expect(hinged.rotation.y).toBe(0.25);
		expect(rt.spinPositionAbout).toHaveBeenCalledWith([0, 0, 0], pivot, 'y', 0.25);
		expect([hinged.position.x, hinged.position.y, hinged.position.z]).toEqual([1, 2, 3]);
		const o = obj();
		o.userData.origin = [1, 0, 0];
		o.position.y = 4;
		def('orbit').tick({ id: 'n' }, { object: o, base, data: { radius: 1, speed: 1 }, time: 0 }, rt);
		expect([o.position.x, o.position.y, o.position.z]).toEqual([6, 4, 7]);
	});

	it('the tweens share one tick, the sway nodes mark their key live, the turntable reads as a rotor', () => {
		expect(def('moveto').tick).toBe(def('rotateto').tick);
		expect(def('scaleto').tick).toBe(def('moveto').tick);
		const calls = [];
		const rt = {
			sceneObjects: 'root',
			tweenStamps: () => 's',
			tweenPosition: (key) => (calls.push(['pos', key]), { pos: 0.5 }),
			noteTweenRead: (key) => calls.push(['read', key]),
			applyTween: (type, o, b, d, pos, x) => calls.push(['apply', type, pos, x.root]),
			softNow: () => ({ driveSoft: (uuid, how) => calls.push(['soft', uuid, how]) }),
			noteLiveSway: (key) => calls.push(['sway', key]),
			windNow: () => ({ applyWaterFlow: () => calls.push(['water']), noteWindZone: (key) => calls.push(['zone', key]) }),
			turntableAsRotor: (d) => ({ rotor: d }),
			rotorTick: (o, b, d, t, key) => calls.push(['rotor', d, key])
		};
		def('scaleto').tick({ id: 'n', type: 'scaleto' }, { object: obj(), base: {}, data: {}, time: 1, ctx: null }, rt);
		def('waterflow').tick({ id: 'w' }, { object: obj(), base: {}, data: {}, time: 1 }, rt);
		def('turntable').tick({ id: 't' }, { object: obj(), base: {}, data: { seconds: 4 }, time: 1 }, rt);
		expect(calls).toEqual([
			['pos', 'n|o1'],
			['read', 'n|o1'],
			['apply', 'scaleto', 0.5, 'root'],
			['sway', 'w|o1'],
			['water'],
			['rotor', { rotor: { seconds: 4 } }, 't|o1']
		]);
	});

	it('path patrol holds still while its waypoints are being placed, and walks a Path from the round start', () => {
		const walk = vi.fn();
		const onPath = vi.fn();
		const rt = {
			capturingPathNode: 'n',
			applyPathPatrol: walk,
			applyPatrolOnPath: onPath,
			pathPreviewHeld: () => false,
			get: () => false,
			isLocked: null,
			pauseOffset: 10,
			synced: true,
			triggerStampFor: () => null,
			roundCutoff: () => 1000,
			toSyncedStamp: (ms) => ms / 1000,
			sceneObjects: 'root'
		};
		def('pathpatrol').tick({ id: 'n' }, { object: obj(), base: {}, data: {}, time: 1, ctx: null }, rt);
		expect(walk).not.toHaveBeenCalled();
		rt.capturingPathNode = null;
		def('pathpatrol').tick({ id: 'n' }, { object: obj(), base: {}, data: {}, time: 1, ctx: null }, rt);
		expect(walk).toHaveBeenCalledTimes(1);
		def('pathpatrol').tick({ id: 'n' }, { object: obj(), base: {}, data: { path: 'p1' }, time: 1, ctx: null }, rt);
		expect(onPath.mock.calls[0][3]).toMatchObject({ root: 'root', key: 'n|o1', nodeId: 'n', start: 1 - 10 });
	});

	it('the animation players hand their pairs over after sound and particles, on the node id, with their old guards', () => {
		const players = ['playanim', 'setexpression', 'blendspeed', 'setanimparam', 'attachsocket'];
		for (const t of players) expect([t, def(t).tickPairs.keyed, def(t).tickPairs.order, def(t).tickPairs.stamp]).toEqual([t, false, 1, false]);
		const edges = [{ target: 'b', targetHandle: 'speed' }, { target: 'p', targetHandle: 'trigger' }];
		expect(def('blendspeed').tickPairs.extra({ id: 'b' }, { edges })).toEqual({ wired: true });
		expect(def('blendspeed').tickPairs.extra({ id: 'p' }, { edges })).toEqual({ wired: false });
		expect(def('setanimparam').tickPairs.extra({ id: 'p' }, { edges })).toEqual({ triggered: true });
		const calls = [];
		const rt = {
			setExpressionEdge: new Map(),
			animParamEdge: new Map(),
			attachEdge: new Map([['x', true]]),
			blendTrackers: new Map(),
			sceneObjects: 'root',
			logicNow: () => 7,
			pushAmbientClips: (pairs) => calls.push(['clips', pairs.length]),
			primeOnAnimState: () => calls.push(['prime']),
			updatePlayAnim: (pairs, ctx) => calls.push(['play', pairs.length, ctx]),
			updateSetExpression: () => calls.push(['expr']),
			updateBlendSpeed: (pairs, ctx, now, root) => calls.push(['blend', pairs.length, ctx, now, root]),
			updateAnimParams: () => calls.push(['param']),
			updateAttachSockets: (pairs) => calls.push(['attach', pairs.length])
		};
		for (const t of players) def(t).tickPairs.run([], 1, rt, 'ctx');
		// nothing live and no edge memory: only Play Animation, the clips, the priming and the attach (its memory holds one)
		expect(calls).toEqual([['play', 0, 'ctx'], ['clips', 0], ['prime'], ['attach', 0]]);
		calls.length = 0;
		def('blendspeed').tickPairs.run([{}], 1, rt, 'ctx');
		expect(calls).toEqual([['clips', 1], ['blend', 1, 'ctx', 7, 'root']]);
	});
});
