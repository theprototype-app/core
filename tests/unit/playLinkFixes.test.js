// @ts-nocheck — plain fixtures
// fix-play-link: the pure rules behind the play-link fixes found on real devices (device lab
// 2026-11-05): the player page's modules ask (Q1 + "Load anyway" remembered per module + version),
// a joining eye stepping clear of another player's avatar, a centred HUD menu shrinking to fit a
// folded phone, and the sky picker's Max label saying what Max loads.
import { describe, it, expect, beforeEach } from 'vitest';
import { planPlayerAsk, rememberLoadAnyway, answeredAnyway, askKey, ANYWAY_KEY } from '../../src/lib/play/moduleAsk.js';
import { startFor, arrivingSlot, SPAWN_CLEARANCE } from '../../src/lib/startRule.js';
import { hudCenterFit } from '../../src/lib/play/hudSafeArea.js';
import { skyMaxLabel, skyFileTier } from '../../src/lib/hdri/hdriCore.js';
import { safeStorage } from '../../src/lib/safeStorage';

describe('player page modules ask', () => {
	beforeEach(() => safeStorage.removeItem(ANYWAY_KEY));

	it('installs an official module without asking and asks about nothing else', () => {
		const plan = planPlayerAsk({ fetchable: [{ id: 'collectible', version: '1.0.0' }], disabled: [], official: ['collectible', 'waves'] });
		expect(plan.autoInstall.map((e) => e.id)).toEqual(['collectible']);
		expect(plan.skipAsk).toBe(true);
	});

	it('asks about a module the official repo does not list, and a switched-off one', () => {
		const plan = planPlayerAsk({
			fetchable: [{ id: 'collectible', version: '1.0.0' }, { id: 'someones-mod', version: '0.3.0' }],
			disabled: [{ id: 'waves', version: '2.2.0' }],
			official: new Set(['collectible', 'waves'])
		});
		expect(plan.autoInstall.map((e) => e.id)).toEqual(['collectible']);
		expect(plan.ask.fetchable.map((e) => e.id)).toEqual(['someones-mod']);
		// switched off is the player's own choice: never auto-enabled, even when official
		expect(plan.ask.disabled.map((e) => e.id)).toEqual(['waves']);
		expect(plan.skipAsk).toBe(false);
	});

	it('remembers Load anyway per module AND version', () => {
		rememberLoadAnyway([{ id: 'someones-mod', version: '0.3.0' }]);
		expect(answeredAnyway([{ id: 'someones-mod', version: '0.3.0' }])).toHaveLength(1);
		// a newer version is a different answer to give
		expect(answeredAnyway([{ id: 'someones-mod', version: '0.4.0' }])).toHaveLength(0);
		const plan = planPlayerAsk({ fetchable: [{ id: 'someones-mod', version: '0.3.0' }], disabled: [], official: [] });
		expect(plan.skipAsk).toBe(true);
		const newer = planPlayerAsk({ fetchable: [{ id: 'someones-mod', version: '0.4.0' }], disabled: [], official: [] });
		expect(newer.skipAsk).toBe(false);
	});

	it('survives garbage in storage and keys an unversioned entry', () => {
		safeStorage.setItem(ANYWAY_KEY, '{not json');
		expect(answeredAnyway([{ id: 'a', version: '1' }])).toEqual([]);
		expect(askKey({ id: 'a' })).toBe('a@');
		safeStorage.setItem(ANYWAY_KEY, '"a string"');
		expect(answeredAnyway([{ id: 'a', version: '1' }])).toEqual([]);
	});

	it('with the gallery unreachable (no official ids) everything is asked, as before', () => {
		const plan = planPlayerAsk({ fetchable: [{ id: 'collectible', version: '1.0.0' }], disabled: [], official: [] });
		expect(plan.autoInstall).toEqual([]);
		expect(plan.ask.fetchable).toHaveLength(1);
	});
});

// roadmap 112: these rows were on playSpawn.clearOfAvatars / arrivalSlot (the older copy of the slot rule, now
// removed). They prove the same promises on the one rule, startFor, the way spawnPick.stepClear calls it: the
// eye's own spot is the only start, arriving = the players this page cannot see yet. What changed with the copy
// gone: distance is horizontal (an avatar root may be a head or feet), and a crowd falls back to the start itself.
describe('a joining eye steps clear of other avatars (the one start rule)', () => {
	const dist = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
	/** @param {number[]} at @param {number[][]} avatars @param {number} [yaw] @param {string} [me] @param {string[]} [unseen] */
	const step = (at, avatars, yaw = 0, me = 'me', unseen = []) =>
		startFor({ rule: 'ring', primary: { position: at, yaw }, me, roster: unseen, arriving: (id) => unseen.includes(id), avatars });

	it('keeps a spot that is already clear', () => {
		expect(step([0, 0, 0], [[5, 1.7, 0]]).index).toBe(0);
		expect(step([0, 0, 0], []).index).toBe(0);
	});

	it('moves a player inside an avatar to a clear spot behind the facing, same height', () => {
		const head = [0, 1.7, 0];
		const spot = step([0.1, 0, 0], [head]).spot.position;
		expect(dist(spot, head)).toBeGreaterThanOrEqual(SPAWN_CLEARANCE);
		expect(spot[1]).toBe(0);
		// yaw 0 faces -Z, so behind is +Z: the other player is in front, in view
		expect(spot[2]).toBeGreaterThan(0.5);
	});

	it('respects the facing and walks the ring when behind is taken', () => {
		const a = [0, 1.7, 0];
		const behind = [0, 1.7, 1.4];
		const spot = step([0, 0, 0], [a, behind]).spot.position;
		for (const o of [a, behind]) expect(dist(spot, o)).toBeGreaterThanOrEqual(SPAWN_CLEARANCE);
		// facing -X (yaw +90 deg): behind is +X
		expect(step([0, 0, 0], [a], Math.PI / 2).spot.position[0]).toBeGreaterThan(0.5);
	});

	it('gives up gracefully in a crowd (keeps the start rather than jumping far)', () => {
		const crowd = [];
		for (let x = -7; x <= 7; x += 0.5) for (let z = -7; z <= 7; z += 0.5) crowd.push([x, 1.7, z]);
		expect(step([0, 0, 0], crowd).index).toBe(0);
	});

	// 98-int F4 (device-lab, Towers: the HONOR by play link + a 2nd browser both at (0, 2.9, 3), 0 m apart)
	it('two players arriving together (neither sees the other yet) land apart, each with the same view of who is who', () => {
		const at = [0, 1.2, 3];
		const host = [0, 1.7, -9.5]; // 12.5 m away: visible, not in the way
		expect(arrivingSlot('63581aa', ['zz-phone'], () => true)).toEqual({ rank: 0, of: 2 });
		expect(arrivingSlot('zz-phone', ['63581aa'], () => true)).toEqual({ rank: 1, of: 2 });
		const pa = step(at, [host], 0, '63581aa', ['zz-phone']).spot.position;
		const pb = step(at, [host], 0, 'zz-phone', ['63581aa']).spot.position;
		// the counterfactual: with nobody arriving beside them both take the bare start
		expect(step(at, [host], 0, '63581aa').index).toBe(0);
		expect(step(at, [host], 0, 'zz-phone').index).toBe(0);
		expect(dist(pa, pb)).toBeGreaterThanOrEqual(SPAWN_CLEARANCE);
		expect(pa[1]).toBe(1.2);
		expect(pb[1]).toBe(1.2);
	});

	it('any number arriving together get pairwise distinct, clear spots — also with the host on the start', () => {
		for (const host of [null, [0, 1.7, 0]]) {
			const ids = ['p1', 'p2', 'p3', 'p4', 'p5'];
			const spots = ids.map((me) => step([0, 0, 0], host ? [host] : [], 0, me, ids.filter((x) => x !== me)).spot.position);
			for (let i = 0; i < spots.length; i++) {
				if (host) expect(dist(spots[i], host)).toBeGreaterThanOrEqual(SPAWN_CLEARANCE);
				for (let j = i + 1; j < spots.length; j++) expect(dist(spots[i], spots[j])).toBeGreaterThanOrEqual(SPAWN_CLEARANCE);
			}
		}
	});

	it('a lone joiner (everyone else visible) ranks alone: the start, or the first clear ring spot', () => {
		expect(step([0, 0, 0], [[5, 1.7, 0]]).slot).toEqual({ rank: 0, of: 1 });
		expect(step([0, 0, 0], [[0, 1.7, 0]]).index).toBe(1);
	});
});
