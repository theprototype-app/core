// @ts-nocheck
// fix-late-joiners row 3: play-link joiners spawn apart (spawn points first, a deterministic ring, a probe).
import { describe, it, expect } from 'vitest';
import { spawnCandidates, arrivingSlot, pickSpawn, SPAWN_CLEARANCE } from '../../src/lib/startRule.js';

const spawn = { position: [2, 0, -3], yaw: 0.5 };
const ids = (n) => Array.from({ length: n }, (_, i) => 'peer-' + String.fromCharCode(97 + ((i * 7) % 26)) + i);

describe('spawnCandidates', () => {
	it('lists the spawn, then the marked spawn points by id, then a 40-spot ring; heights and facing kept', () => {
		const marks = [
			{ id: 'zz', position: [10, 1, 10], yaw: 1 },
			{ id: 'aa', position: [-10, 0, 5], yaw: 2 },
			{ id: 'dup', position: [2, 0, -3], yaw: 0 }
		];
		const c = spawnCandidates(spawn, marks);
		expect(c[0].position).toEqual([2, 0, -3]);
		expect(c[1].position).toEqual([-10, 0, 5]);
		expect(c[2].position).toEqual([10, 1, 10]);
		expect(c.filter((s) => s.ring).length).toBe(36);
		for (const s of c.filter((s) => s.ring)) {
			expect(s.position[1]).toBe(0);
			expect(s.yaw).toBe(0.5);
		}
		// the first ring spot is straight behind the facing
		const first = c.find((s) => s.ring);
		expect(first.position[0]).toBeCloseTo(2 + Math.sin(0.5) * 1.4);
		expect(first.position[2]).toBeCloseTo(-3 + Math.cos(0.5) * 1.4);
	});
	it('no spawn and no marks: nothing; marks alone: the first mark is the centre', () => {
		expect(spawnCandidates(null, [])).toEqual([]);
		const c = spawnCandidates(null, [{ id: 'b', position: [5, 0, 5], yaw: 0 }]);
		expect(c[0].position).toEqual([5, 0, 5]);
		expect(c.length).toBe(37);
	});
});

describe('two to sixteen players opening a play link at once', () => {
	for (const n of [2, 3, 8, 16]) {
		it(`${n} arriving players compute ${n} different spots, every pair at least the clearance apart`, () => {
			const roster = ids(n);
			const cands = spawnCandidates(spawn);
			// nobody has seen anybody: every peer sees the others as arriving
			const spots = roster.map((me) => pickSpawn(cands, arrivingSlot(me, roster, () => true), []).spot.position);
			for (let i = 0; i < n; i++)
				for (let j = i + 1; j < n; j++) expect(Math.hypot(spots[i][0] - spots[j][0], spots[i][2] - spots[j][2])).toBeGreaterThanOrEqual(SPAWN_CLEARANCE - 1e-9);
			// deterministic: the same answer computed twice
			expect(roster.map((me) => pickSpawn(cands, arrivingSlot(me, [...roster].reverse(), () => true), []).index)).toEqual(
				roster.map((me) => pickSpawn(cands, arrivingSlot(me, roster, () => true), []).index)
			);
		});
	}
	it('an editing host counted on both sides still gives two joiners different spots', () => {
		const roster = ['host', 'x-joiner', 'y-joiner'];
		const cands = spawnCandidates(spawn);
		const a = pickSpawn(cands, arrivingSlot('x-joiner', roster, () => true), [[50, 0, 50]]).spot.position;
		const b = pickSpawn(cands, arrivingSlot('y-joiner', roster, () => true), [[50, 0, 50]]).spot.position;
		expect(Math.hypot(a[0] - b[0], a[2] - b[2])).toBeGreaterThanOrEqual(SPAWN_CLEARANCE);
	});
});

describe('one player at a time', () => {
	it('a lone player gets the spawn itself', () => {
		const r = pickSpawn(spawnCandidates(spawn), arrivingSlot('me', ['me', 'p2'], () => false), []);
		expect(r.index).toBe(0);
		expect(r.spot.position).toEqual([2, 0, -3]);
	});
	it('a late joiner finds the spawn taken by a visible avatar and walks on to the nearest free spot', () => {
		const r = pickSpawn(spawnCandidates(spawn), arrivingSlot('me', ['me', 'p2'], () => false), [[2, 1.7, -3]]);
		expect(r.index).toBe(1);
	});
	it('the probe refuses a spot inside geometry and may lift a spot onto the floor it found', () => {
		const cands = spawnCandidates(spawn);
		const probe = (s) => (s.ring ? { ...s, position: [s.position[0], 0.25, s.position[2]] } : null); // the spawn itself is blocked
		const r = pickSpawn(cands, { rank: 0, of: 1 }, [], probe);
		expect(r.index).toBe(1);
		expect(r.spot.position[1]).toBe(0.25);
		const none = pickSpawn(cands, { rank: 0, of: 1 }, [], () => null);
		expect(none.index).toBe(0); // everything refused: the spawn, never nothing
	});
});

// roadmap 112 'Starts by rule': marks, settings and the four rules through the one entry
import { startFor, normalizeStartMark, startMarkValue, normalizeStarts, orderPoints, autoTeam, FALL_DEPTH } from '../../src/lib/startRule.js';

describe('roadmap 112: start marks and settings', () => {
	it('a mark is true (older scenes) or {team, order}; anything else is not a start point', () => {
		expect(normalizeStartMark(true)).toEqual({ team: 0, order: null });
		expect(normalizeStartMark({ team: 2, order: 3 })).toEqual({ team: 2, order: 3 });
		expect(normalizeStartMark({ team: 99, order: 'x' })).toEqual({ team: 0, order: null });
		for (const v of [false, null, undefined, 1, 'yes', []]) expect(normalizeStartMark(v)).toBe(null);
		expect(startMarkValue({})).toBe(true);
		expect(startMarkValue({ team: 1 })).toEqual({ team: 1 });
		expect(startMarkValue({ order: 0 })).toEqual({ order: 0 });
		expect(startMarkValue(false)).toBe(undefined);
	});
	it('no settings = the ring rule, two teams, the fall depth of the VR walker', () => {
		expect(normalizeStarts(undefined)).toEqual({ rule: 'ring', teams: 2, fall: FALL_DEPTH });
		expect(normalizeStarts({ rule: 'team', teams: 4, fall: -8 })).toEqual({ rule: 'team', teams: 4, fall: -8 });
		expect(normalizeStarts({ rule: 'nope', teams: 1, fall: 5 })).toEqual({ rule: 'ring', teams: 2, fall: FALL_DEPTH });
		expect(normalizeStarts({ fall: null }).fall).toBe(null);
	});
	it('points play in order, then by uuid', () => {
		const ids = orderPoints([{ id: 'c' }, { id: 'a', order: 2 }, { id: 'b', order: 1 }, { id: 'aa' }]).map((p) => p.id);
		expect(ids).toEqual(['b', 'a', 'aa', 'c']);
	});
});

describe('roadmap 112: startFor', () => {
	const primary = { position: [0, 0, 0], yaw: 0 };
	const pts = [
		{ id: 'p1', position: [10, 0, 0], yaw: 0, team: 1, order: 1 },
		{ id: 'p2', position: [20, 0, 0], yaw: 0, team: 2, order: 2 },
		{ id: 'p3', position: [30, 0, 0], yaw: 0, team: 1, order: 3 },
		{ id: 'p4', position: [40, 0, 0], yaw: 0, team: 2, order: 4 }
	];
	const plain = pts.map((p) => ({ id: p.id, position: p.position, yaw: 0 }));
	const dist = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
	it('ring (and no rule) is the older pick exactly: the same candidates, the arriving slot', () => {
		const roster = ['a', 'b', 'c'];
		for (const me of roster) {
			const old = pickSpawn(spawnCandidates(primary, plain), arrivingSlot(me, roster, () => true), []);
			const now = startFor({ primary, points: plain, me, roster, arriving: () => true });
			expect(now.rule).toBe('ring');
			expect(now.spot).toEqual(old.spot);
			expect(now.index).toBe(old.index);
			expect(startFor({ rule: 'ring', primary, points: plain, me, roster }).spot).toEqual(old.spot);
		}
		expect(startFor({ primary, me: 'a' }).spot.position).toEqual([0, 0, 0]);
		expect(startFor({ primary: null }).spot).toBe(null);
	});
	it('slots: two players get two starts, in order; a fifth goes round onto the first point\'s ring', () => {
		const roster = ['a', 'b', 'c', 'd', 'e'];
		const at = roster.map((me) => startFor({ rule: 'slots', primary, points: pts, me, roster }).spot.position);
		expect(at.slice(0, 4)).toEqual(pts.map((p) => p.position));
		expect(dist(at[4], pts[0].position)).toBeGreaterThanOrEqual(SPAWN_CLEARANCE);
		expect(dist(at[4], pts[0].position)).toBeLessThan(2);
		// in play or not, seen or not: the answer never depends on who arrived first (a late joiner keeps its own)
		expect(startFor({ rule: 'slots', primary, points: pts, me: 'b', roster, arriving: () => false, avatars: [[10, 1.7, 0]] }).spot.position).toEqual([20, 0, 0]);
		// no start points: the scene's own start, then its ring
		expect(startFor({ rule: 'slots', primary, me: 'a', roster: ['b'] }).spot.position).toEqual([0, 0, 0]);
		expect(startFor({ rule: 'slots', primary: null, me: 'a' }).spot).toBe(null);
	});
	it('team: each team starts on its own points, the unassigned are dealt evenly, a chosen team wins', () => {
		const roster = ['a', 'b', 'c', 'd'];
		const got = roster.map((me) => startFor({ rule: 'team', teams: 2, primary, points: pts, me, roster }));
		expect(got.map((g) => g.team)).toEqual([1, 2, 1, 2]);
		expect(got.map((g) => g.spot.position[0])).toEqual([10, 20, 30, 40]);
		expect(autoTeam('c', roster, 2)).toBe(1);
		// b chose team 1: b now shares team 1's points with a and c (ranked a, b, c), d is alone on team 2
		const teamOf = (id) => (id === 'b' ? 1 : 0);
		const b = startFor({ rule: 'team', teams: 2, primary, points: pts, me: 'b', roster, team: 1, teamOf });
		const c = startFor({ rule: 'team', teams: 2, primary, points: pts, me: 'c', roster, teamOf });
		const d = startFor({ rule: 'team', teams: 2, primary, points: pts, me: 'd', roster, teamOf });
		expect([b.team, b.spot.position[0]]).toEqual([1, 30]);
		expect(c.team).toBe(1);
		expect(dist(c.spot.position, pts[0].position)).toBeLessThan(2);
		expect(dist(c.spot.position, pts[0].position)).toBeGreaterThanOrEqual(SPAWN_CLEARANCE);
		expect([d.team, d.spot.position[0]]).toEqual([2, 20]);
		// a team without points of its own uses the unmarked ones, else the scene's start
		expect(startFor({ rule: 'team', teams: 3, primary, points: [...pts, { id: 'p5', position: [50, 0, 0], yaw: 0 }], me: 'a', roster, team: 3 }).spot.position).toEqual([50, 0, 0]);
		expect(startFor({ rule: 'team', teams: 3, primary, points: pts, me: 'a', roster, team: 3 }).spot.position).toEqual([0, 0, 0]);
	});
	it('random: one of the start points, the same answer for the same player and seed, never two players in one spot', () => {
		const roster = ['a', 'b', 'c', 'd', 'e', 'f'];
		const seen = new Set();
		for (let seed = 0; seed < 40; seed++) {
			const spots = roster.map((me) => startFor({ rule: 'random', seed, primary, points: pts, me, roster }).spot.position);
			expect(startFor({ rule: 'random', seed, primary, points: pts, me: 'a', roster }).spot.position).toEqual(spots[0]);
			for (let i = 0; i < spots.length; i++) {
				expect(Math.min(...pts.map((p) => dist(p.position, spots[i])))).toBeLessThan(5);
				for (let j = i + 1; j < spots.length; j++) expect(dist(spots[i], spots[j])).toBeGreaterThanOrEqual(SPAWN_CLEARANCE);
			}
			seen.add(spots[0][0]);
		}
		expect(seen.size).toBeGreaterThan(1);
	});
	it('the probe is built on the first start and may refuse a ring spot', () => {
		let origin = null;
		const probe = (o) => ((origin = o), (s) => (s.ring ? null : s));
		const r = startFor({ rule: 'slots', primary, points: pts.slice(0, 1), me: 'b', roster: ['a'], probe });
		expect(origin.position).toEqual([10, 0, 0]);
		expect(r.spot.position).toEqual([10, 0, 0]); // every ring spot refused: the first candidate, never nothing
	});
});
