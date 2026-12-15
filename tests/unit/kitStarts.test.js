// roadmap 112 'Starts by rule' — kit.starts (the start rule, teams, a player's own start) and the scene's
// play.starts, as the app reads them: kitStarts() over resolvePlaySettings().starts. The rule itself is
// startRule.test.js; who lands where with two real players is e2e starts-by-rule.
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { resolvePlaySettings, setRuntimeSpawn } from '../../src/lib/playSettings.js';
import { kit, kitStarts, resetKit } from '../../src/lib/kit/runtime.js';
import { setScenePhysics, scenePlay } from '../../src/lib/scenePhysics.js';
import { normalizeStartRef, MAX_START_ROWS } from '../../src/lib/kit/starts.js';
import startsPiece from '../../src/lib/kit/starts.js';
import { specProblems } from '../../src/lib/kit/spec.js';
import { KIT_VERDICTS } from '../../src/lib/playGuestGate.js';

describe('play.starts (the scene)', () => {
	beforeEach(() => {
		resetKit();
		setRuntimeSpawn(null);
	});
	it('a scene that sets none carries no key and reads as ring, two teams, fall at -50 m', () => {
		setScenePhysics({ play: { starts: null } });
		expect('starts' in get(scenePlay)).toBe(false);
		expect(resolvePlaySettings(null).starts).toEqual({ rule: 'ring', teams: 2, fall: -50 });
	});
	it('is normalized at the store boundary', () => {
		setScenePhysics({ play: { starts: { rule: 'team', teams: 99, fall: 12 } } });
		expect(get(scenePlay).starts).toEqual({ rule: 'team', teams: 2, fall: -50 });
		setScenePhysics({ play: { starts: { rule: 'slots', teams: 4, fall: null } } });
		expect(resolvePlaySettings(null).starts).toEqual({ rule: 'slots', teams: 4, fall: null });
		setScenePhysics({ play: { starts: null } });
	});
	it('says where the start in force came from', () => {
		setScenePhysics({ play: { spawn: null } });
		expect(resolvePlaySettings(null).spawnFrom).toBe(null);
		setScenePhysics({ play: { spawn: { position: [1, 0, 1], yaw: 0 } } });
		expect(resolvePlaySettings(null).spawnFrom).toBe('scene');
		setRuntimeSpawn([4, 0, 4], 0, 'levels');
		expect(resolvePlaySettings(null).spawnFrom).toBe('runtime');
		setRuntimeSpawn(null);
		setScenePhysics({ play: { spawn: null } });
	});
});

describe('kit.starts', () => {
	beforeEach(() => resetKit());
	const starts = () => kit.impls.starts;
	it('the spec is well formed and every op has a guest verdict', () => {
		expect(specProblems(startsPiece.spec)).toEqual([]);
		for (const op of Object.keys(startsPiece.ops)) expect(KIT_VERDICTS['starts.' + op]).toBe('deny');
	});
	it('starts empty: the scene decides', () => {
		expect(kitStarts()).toEqual({ rule: null, teams: null, team: {}, start: {} });
		expect(starts().rule()).toBe('');
		expect(starts().team()).toBe(0);
	});
	it('setRule sets the rule and the team count; "scene" hands it back; a bad one is refused', () => {
		starts().setRule('team', 3);
		expect(kitStarts()).toMatchObject({ rule: 'team', teams: 3 });
		starts().setRule('slots');
		expect(kitStarts()).toMatchObject({ rule: 'slots', teams: 3 });
		starts().setRule('scene');
		expect(kitStarts().rule).toBe(null);
		const before = JSON.stringify(kitStarts());
		starts().setRule('everyone-in-a-pile');
		starts().setRule('team', 40);
		expect(JSON.stringify(kitStarts())).toBe(before);
	});
	it('setTeam and setStart keep one row per player, cleared by 0 / empty', () => {
		starts().setTeam(2, 'peer-a');
		starts().setTeam(1, 'peer-b');
		starts().setStart('Red base', 'peer-a');
		starts().setStart({ position: [1, 2, 3], yaw: 0.5 }, 'peer-b');
		expect(kitStarts().team).toEqual({ 'peer-a': 2, 'peer-b': 1 });
		expect(kitStarts().start).toEqual({ 'peer-a': 'Red base', 'peer-b': { position: [1, 2, 3], yaw: 0.5 } });
		starts().setTeam(0, 'peer-a');
		starts().setStart('', 'peer-a');
		expect(kitStarts().team).toEqual({ 'peer-b': 1 });
		expect(Object.keys(kitStarts().start)).toEqual(['peer-b']);
		starts().setTeam(9, 'peer-b');
		expect(kitStarts().team['peer-b']).toBe(1);
	});
	it('the rows are capped', () => {
		for (let i = 0; i < MAX_START_ROWS + 5; i++) starts().setTeam(1, 'p' + i);
		expect(Object.keys(kitStarts().team).length).toBe(MAX_START_ROWS);
	});
	it('normalize drops what it cannot read (a peer document is data, not trusted)', () => {
		const s = startsPiece.normalize({ rule: 'nope', teams: 1, team: { a: 3, b: 'x', c: 99 }, start: { a: 'P', b: { position: [1, 'no', 3] }, c: 7 } });
		expect(s).toEqual({ rule: null, teams: null, team: { a: 3 }, start: { a: 'P' } });
		expect(normalizeStartRef('  ')).toBe(null);
		expect(normalizeStartRef({ position: [1, 2, 3] })).toEqual({ position: [1, 2, 3], yaw: 0 });
	});
	it('a {position} start stays within the world range and its yaw is wrapped (out of range is refused, not cleared)', () => {
		expect(normalizeStartRef({ position: [100000, -100000, 0] })).toEqual({ position: [100000, -100000, 0], yaw: 0 });
		expect(normalizeStartRef({ position: [100000.5, 0, 0] })).toBe(null);
		expect(normalizeStartRef({ position: [0, -1e300, 0] })).toBe(null);
		expect(normalizeStartRef({ position: [0, 0, Infinity] })).toBe(null);
		const yawOf = (/** @type {any} */ v) => /** @type {any} */ (normalizeStartRef(v))?.yaw;
		expect(yawOf({ position: [0, 0, 0], yaw: 3 * Math.PI + 0.25 })).toBeCloseTo(-Math.PI + 0.25, 9);
		expect(yawOf({ position: [0, 0, 0], yaw: -Math.PI })).toBe(Math.PI);
		expect(yawOf({ position: [0, 0, 0], yaw: 1e12 })).toBeGreaterThanOrEqual(-Math.PI);
		expect(Math.abs(yawOf({ position: [0, 0, 0], yaw: -1e12 }))).toBeLessThanOrEqual(Math.PI);
		for (const yaw of [1e16, -1e16, 1.7e308, -1.7e308, Number.MAX_VALUE, -Number.MAX_VALUE]) {
			const y = yawOf({ position: [0, 0, 0], yaw });
			expect(Number.isFinite(y) && y > -Math.PI && y <= Math.PI, 'yaw ' + yaw + ' -> ' + y).toBe(true);
		}
		// through the op: a far start is refused and the player's existing start is kept
		starts().setStart({ position: [1, 2, 3] }, 'peer-far');
		const res = starts().setStart({ position: [1e9, 0, 0] }, 'peer-far');
		expect(kitStarts().start['peer-far']).toEqual({ position: [1, 2, 3], yaw: 0 });
		expect(res === undefined || res?.ok === false || typeof res?.then === 'function').toBe(true);
		// a peer document carrying one is dropped on read
		expect(startsPiece.normalize({ start: { a: { position: [0, 2e5, 0] }, b: { position: [0, 2, 0], yaw: 7 } } }).start).toEqual({ b: { position: [0, 2, 0], yaw: 7 - 2 * Math.PI } });
	});
	it('respawn asks the app host and is false without one; respawned is a local event', () => {
		const extra = starts().extra;
		extra.attach(null);
		expect(starts().respawn()).toBe(false);
		let asked = 0;
		extra.attach({ respawn: () => (asked++, true), team: () => 2 });
		expect(starts().respawn()).toBe(true);
		expect(asked).toBe(1);
		expect(starts().team()).toBe(2);
		/** @type {any[]} */
		const heard = [];
		const off = starts().on('respawned', (/** @type {any} */ p) => heard.push(p));
		extra.noteRespawned('fall');
		expect(heard).toEqual([{ why: 'fall' }]);
		off?.();
		extra.attach(null);
	});
});
