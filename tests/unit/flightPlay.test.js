// @ts-nocheck
// The glide in Play: keys -> flight -> the player's place, the camera and the ways back. No browser, no GPU.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as THREE from 'three';

const input = { codes: new Set(), pad: { lx: 0, ly: 0, rx: 0, ry: 0 }, touch: { x: 0, y: 0 } };
const world = { rt: null, floor: 0, hold: false };
const back = vi.fn(() => false);
vi.mock('../../src/lib/inputRuntime', () => ({ getInput: () => ({ ...input, codes: new Set(input.codes) }) }));
vi.mock('../../src/lib/charController', () => ({ charControl: { subscribe: (fn) => (fn(null), () => {}) }, playerWorldNow: () => world }));
vi.mock('../../src/lib/playSpawn', () => ({ backToStart: (...a) => back(...a), respawnAfterFall: () => false }));

vi.mock('../../src/lib/animatedImports', () => ({ animatedRecordOf: () => null }));

import { flightPlay } from '../../src/lib/flight/flightPlay.js';
import { playViewImpl } from '../../src/lib/playView.js';
import { playViewSettings } from '../../src/lib/playViewSettings.js';
import { resolveTouchControls } from '../../src/lib/touchActions.js';
import { planPlayCamera } from '../../src/lib/ai/sceneSetupCore.js';

const CTRL = { mode: 'fly', glide: { help: false } };
const still = { forward: 0, backward: 0, left: 0, right: 0 };
function rigAt(x, y, z, yaw = 0) {
	const group = new THREE.Group();
	group.position.y = 0.9;
	const cam = new THREE.PerspectiveCamera(70);
	group.add(cam);
	cam.position.set(x, y - 0.9, z);
	cam.rotation.set(0, yaw, 0, 'YXZ');
	group.updateMatrixWorld(true);
	return cam;
}
const place = (c) => c.getWorldPosition(new THREE.Vector3());
const fly = (rig, move, seconds) => {
	for (let i = 0; i < seconds * 60; i++) flightPlay.frame(rig, CTRL, { ...still, ...move }, 1 / 60);
};

beforeEach(() => {
	flightPlay.reset();
	playViewImpl.reset();
	input.codes.clear();
	input.touch = { x: 0, y: 0 };
	Object.assign(world, { rt: null, floor: 0, hold: false });
	back.mockReset();
	back.mockReturnValue(false);
});

describe('flightPlay', () => {
	it('glides the way the player looked, sinking a little', () => {
		const rig = rigAt(0, 200, 0);
		fly(rig, {}, 2);
		const p = place(rig);
		expect(p.z).toBeLessThan(-40);
		expect(p.y).toBeLessThan(200);
		expect(p.y).toBeGreaterThan(190);
		expect(Math.abs(p.x)).toBeLessThan(0.01);
	});
	it('right turns right, up climbs and costs speed, Shift dives and gains it', () => {
		const right = rigAt(0, 300, 0);
		fly(right, { right: 1 }, 1.5);
		expect(place(right).x).toBeGreaterThan(5);
		flightPlay.reset();
		const up = rigAt(0, 300, 0);
		fly(up, { forward: 1 }, 1.5);
		expect(place(up).y).toBeGreaterThan(305);
		const slow = flightPlay.now().speed;
		flightPlay.reset();
		input.codes.add('ShiftLeft');
		const down = rigAt(0, 300, 0);
		fly(down, {}, 1.5);
		expect(flightPlay.now().speed).toBeGreaterThan(slow + 10);
	});
	it('the touch stick is the same as the keys', () => {
		input.touch = { x: 1, y: 0 };
		const rig = rigAt(0, 300, 0);
		fly(rig, {}, 1.5);
		expect(place(rig).x).toBeGreaterThan(5);
	});
	it('a trick key held down is one trick', () => {
		input.codes.add('KeyE');
		const rig = rigAt(0, 300, 0);
		fly(rig, {}, 3);
		expect(flightPlay.now().events.filter((e) => e === 'trick:roll')).toHaveLength(1);
	});
	it('holds still while Play is stopped or the world is not there yet', () => {
		world.hold = true;
		const rig = rigAt(3, 50, 4);
		fly(rig, { forward: 1 }, 1);
		expect(place(rig).toArray()).toEqual([3, 50, 4]);
	});
	it('a crash goes back to the start and flies on from there, facing its way', () => {
		const rig = rigAt(0, 12, 0);
		back.mockImplementation(() => {
			rig.position.set(100, 99.1, 0);
			rig.rotation.set(0, Math.PI / 2, 0, 'YXZ');
			rig.updateMatrixWorld(true);
			return true;
		});
		// a wall 20 m ahead (the ground alone never crashes)
		const wall = { castRayAndGetNormal: () => null, castShape: (from, _q, dir, _ball, _a, far) => { const t = dir.z < 0 ? (from.z + 20) / -dir.z : Infinity; return from.x < 50 && t <= far ? { time_of_impact: t, normal1: { x: 0, y: 0, z: 1 } } : null; } };
		world.rt = { world: wall, RAPIER: { Ball: class {}, Ray: class {} } };
		for (let i = 0; i < 240 && !back.mock.calls.length; i++) flightPlay.frame(rig, CTRL, still, 1 / 60);
		expect(back).toHaveBeenCalledWith('crash');
		input.codes.clear();
		fly(rig, {}, 0.5);
		const p = place(rig);
		expect(p.x).toBeLessThan(95); // yaw 90 degrees looks along -x
		expect(p.y).toBeGreaterThan(95);
	});
	it('put somewhere else by a gate or a portal, it flies on from there', () => {
		const rig = rigAt(0, 300, 0);
		fly(rig, {}, 1);
		rig.position.set(500, 299, 0);
		rig.rotation.set(0, Math.PI, 0, 'YXZ');
		rig.updateMatrixWorld(true);
		fly(rig, {}, 0.5);
		expect(place(rig).z).toBeGreaterThan(5);
		expect(place(rig).x).toBeCloseTo(500, 1);
	});
	it('the camera stands behind the bird, one frame late with the body, and gives the lens back', () => {
		const rig = rigAt(0, 300, 0);
		const v = playViewSettings({ camera: 'third', distance: 5.5, height: 1.6 });
		rig.aspect = 1.6; // a wide screen: a square one stands further back (flightReach)
		let behind = 0;
		for (let i = 0; i < 90; i++) {
			flightPlay.frame(rig, CTRL, { ...still, right: 1 }, 1 / 60);
			const bird = playViewImpl.body.position;
			const undo = playViewImpl.apply(rig, v, flightPlay);
			if (i > 1) behind = place(rig).distanceTo(new THREE.Vector3(...bird));
			undo();
		}
		expect(behind).toBeGreaterThan(3);
		expect(behind).toBeLessThan(8);
		expect(rig.fov).toBe(70);
	});
});

describe('the ways in', () => {
	it('a phone gets the stick and three buttons, no look drag', () => {
		const t = resolveTouchControls({ fly: true, glide: true, canFly: false });
		expect(t).toMatchObject({ preset: 'glide', stick: true, look: false });
		expect(t.actions.map((a) => a.id)).toEqual(['beat', 'dive', 'trick']);
	});
	it('game_setup: mode glide, its numbers in range, a wrong style said back', () => {
		expect(planPlayCamera({ mode: 'glide', cruise: 30, style: 'hunter' }).controller).toMatchObject({ mode: 'glide', camera: 'third', cruise: 30, style: 'hunter', distance: 5.5, height: 1.6 });
		expect(planPlayCamera({ mode: 'eagle', cruise: 500 })).toMatchObject({ controller: { cruise: 60 }, warnings: [expect.stringMatching(/cruise 500/)] });
		expect(planPlayCamera({ mode: 'glide', style: 'plane' }).error).toMatch(/glider, hunter, acrobat/);
		expect(planPlayCamera({ mode: 'glide', help: false }).controller.help).toBe(false);
	});
});
