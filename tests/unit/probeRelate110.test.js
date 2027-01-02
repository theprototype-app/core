// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 110 (110-data-eyes), scout rows 5 and 12: probe {relate} and probe {measure}, driven through probeScene
// (the tool's pure half) on a real THREE scene. The two scout setups are here as they were run: request 4 (five
// lamps along a wall turned 30 degrees) and request 3 (a flat shape that stood tilted 117 degrees).
import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { probeScene } from '../../src/lib/ai/probeTools.js';
import { namedPoint, objectFacts, RELATE_MAX } from '../../src/lib/ai/relateCore.js';

let group;
const GROUND = { ground: { enabled: true, height: 0 } };

function box(name, size, position, rotationY = 0) {
	const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), new THREE.MeshBasicMaterial());
	mesh.name = name;
	mesh.position.fromArray(position);
	mesh.rotation.y = rotationY;
	group.add(mesh);
	return mesh;
}

const relate = (list, env = GROUND) => probeScene(group, { relate: list }, env);
const measure = (list) => probeScene(group, { measure: list }, GROUND);

beforeEach(() => {
	group = new THREE.Group();
});

describe('scout request 4: five lamps along a wall turned 30 degrees', () => {
	const TURN = Math.PI / 6;
	const along = new THREE.Vector3(Math.cos(TURN), 0, -Math.sin(TURN));
	const normal = new THREE.Vector3(Math.sin(TURN), 0, Math.cos(TURN));
	/** five lamps `out` metres off the wall's middle plane, 1.2 m apart */
	function lamps(out, turned = TURN) {
		return [-2.4, -1.2, 0, 1.2, 2.4].map((s, i) => {
			const p = along.clone().multiplyScalar(s).addScaledVector(normal, out);
			return box('Lamp ' + (i + 1), [0.3, 1.5, 0.3], [p.x, 0.75, p.z], turned);
		});
	}

	it('one call says: in front of the wall, a straight row, evenly spaced, parallel to it', () => {
		const wall = box('Wall', [6, 2.5, 0.2], [0, 1.25, 0], TURN);
		const row = lamps(0.1 + 0.15 + 0.02);
		const r = relate([...row.map((l) => l.uuid), wall.uuid]);
		expect(r.count).toBe(5);
		expect(r.summary).toMatchObject({ straight: true, even: true, spacing: [1.2, 1.2, 1.2, 1.2], angleToB: 0, sameGap: true, gapToB: [0.02, 0.02], relation: 'in front of' });
		expect(r.summary.say).toBe('5 things, each in front of Wall: a straight row, evenly spaced 1.2 m apart, parallel to it, all 0.02 m from it');
		expect(r.items[0]).toMatchObject({ name: 'Lamp 1', relation: ['in front of'], side: ['+z'], inB: { along: -2.4, across: 0.27, up: -0.5 }, gapInB: { across: 0.02 } });
		expect(r.items).toHaveLength(5);
	});

	it("the scout's first try (a row on world X, behind the wall) reads as wrong without a picture", () => {
		const wall = box('Wall', [6, 2.5, 0.2], [0, 1.25, 0], TURN);
		const row = [-2.4, -1.2, 0, 1.2, 2.4].map((x, i) => box('Lamp ' + (i + 1), [0.3, 1.5, 0.3], [x, 0.75, -2.5]));
		const r = relate([...row.map((l) => l.uuid), wall.uuid]);
		expect(r.summary.straight).toBe(true);
		expect(r.summary.angleToB).toBe(30);
		expect(r.summary.sameGap).toBe(false);
		expect(r.items.every((i) => i.relation.includes('behind'))).toBe(true);
		expect(r.summary.say).toContain('30 deg to it');
	});

	it('a single pair: against the wall when it touches, with the side and the place along it', () => {
		const wall = box('Wall', [6, 2.5, 0.2], [0, 1.25, 0], TURN);
		const [, lamp] = lamps(0.1 + 0.15);
		const r = relate([lamp.uuid, wall.uuid]);
		expect(r.relation).toEqual(['in front of', 'against']);
		expect(r.clearance).toBe(0);
		expect(r.inB).toEqual({ along: -1.2, across: 0.25, up: -0.5, axes: { along: 'x', across: 'z', up: '+y' } });
		expect(r.say).toBe('Lamp 2 is in front of Wall, against it; 1.2 m along it from its centre (side +z)');
		// the world boxes of a turned wall and a lamp beside it overlap; the answer is not fooled
		expect(r.gap[0]).toBeLessThan(0);
		expect('overlap' in r).toBe(false);
	});

	it('round lamps (cylinders, not turned with the wall) are their radius from it, not their box corner', () => {
		const wall = box('Wall', [6, 2.5, 0.2], [0, 1.25, 0], TURN);
		const row = [-2.4, -1.2, 0, 1.2, 2.4].map((s, i) => {
			const p = along.clone().multiplyScalar(s).addScaledVector(normal, 0.1 + 0.15 + 0.02);
			const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 1.5, 16), new THREE.MeshBasicMaterial());
			lamp.name = 'Lamp ' + (i + 1);
			lamp.userData.geometryParams = { gtype: 'Cylinder', params: {} };
			lamp.position.set(p.x, 0.75, p.z);
			group.add(lamp);
			return lamp;
		});
		const r = relate([...row.map((l) => l.uuid), wall.uuid]);
		expect(r.summary).toMatchObject({ straight: true, even: true, sameGap: true, gapToB: [0.02, 0.02], relation: 'in front of' });
		expect(relate([row[0].uuid, wall.uuid])).toMatchObject({ relation: ['in front of'], clearance: 0.02 });
		// the same lamp as a plain box (no primitive record) reads by its box: its corner is in the wall
		delete row[0].userData.geometryParams;
		expect(relate([row[0].uuid, wall.uuid]).relation).toEqual(['overlapping']);
	});

	it('an uneven or bent row says so, with the numbers', () => {
		box('Wall', [6, 2.5, 0.2], [0, 1.25, 0]);
		const a = box('A', [0.2, 1, 0.2], [-2, 0.5, 1]);
		const b = box('B', [0.2, 1, 0.2], [0.5, 0.5, 1.3]);
		const c = box('C', [0.2, 1, 0.2], [2, 0.5, 1]);
		const r = relate([a.uuid, b.uuid, c.uuid, 'Wall']);
		expect(r.summary).toMatchObject({ straight: false, off: 0.3, even: false, spacing: [2.5, 1.5] });
		expect(r.summary.say).toContain('not a straight row (off by 0.3 m), unevenly spaced');
	});
});

describe('scout request 3: flat on the ground', () => {
	it('a shape laid flat is on the ground, lying flat, its +z up', () => {
		const shape = box('Outline', [4, 3, 0.02], [0, 0.01, 0]);
		shape.rotation.set(-Math.PI / 2, 0, 0);
		const r = relate([shape.uuid, 'ground']);
		expect(r.relation).toEqual(['on']);
		expect(r.a).toMatchObject({ up: '+z', tiltDeg: 0, lies: 'flat', size: [4, 3, 0.02] });
		expect(r.say).toBe('Outline is on the ground, lying flat (its +z is up)');
	});

	it('the same shape with -90 read as radians is tilted and through the ground: said in one call', () => {
		const shape = box('Outline', [4, 3, 0.02], [0, 0, 0]);
		shape.rotation.set(-90, 0, 0); // what the scout sent: degrees into a radian field
		const r = relate([shape.uuid, 'ground']);
		expect(r.relation).toEqual(['sunk into']);
		expect(r.a.lies).toBe('tilted');
		expect(r.a.tiltDeg).toBeGreaterThan(20);
		expect(r.gap[1]).toBeLessThan(-0.3);
		expect(r.say).toMatch(/^Outline is sunk into the ground by \d\.\d+ m, tilted \d+(\.\d)? deg/);
	});

	it('floating above the ground, and a scene with no ground plane', () => {
		const a = box('Crate', [1, 1, 1], [0, 0.8, 0]);
		expect(relate([a.uuid, 'ground'])).toMatchObject({ relation: ['above'], gap: [null, 0.3, null], clearance: 0.3 });
		expect(relate([a.uuid, 'ground'], { ground: { enabled: false } }).error).toContain('no ground plane');
	});
});

describe('the words', () => {
	it('on, above, under', () => {
		const table = box('Table', [2, 0.1, 1], [0, 0.75, 0]);
		const cup = box('Cup', [0.1, 0.1, 0.1], [0.5, 0.85, 0]);
		expect(relate([cup.uuid, table.uuid]).relation).toEqual(['on']);
		expect(relate([cup.uuid, table.uuid]).say).toMatch(/^Cup is on Table;/);
		cup.position.y = 1.15;
		expect(relate([cup.uuid, table.uuid])).toMatchObject({ relation: ['above'], clearance: 0.3 });
		expect(relate([cup.uuid, table.uuid]).say).toMatch(/^Cup is above Table by 0\.3 m/);
		cup.position.y = 0.3;
		expect(relate([cup.uuid, table.uuid]).relation).toEqual(['under']);
	});

	it('overlapping says how deep; sunk into a floor OBJECT is named', () => {
		const wall = box('Wall', [4, 2, 0.2], [0, 1, 0]);
		const crate = box('Crate', [1, 1, 1], [0, 0.5, 0.5]);
		const r = relate([crate.uuid, wall.uuid]);
		expect(r.relation).toEqual(['overlapping']);
		expect(r.overlap.depth).toBe(0.1);
		expect(r.say).toMatch(/^Crate is overlapping Wall by 0\.1 m/);
		const floor = box('Floor', [10, 0.2, 10], [0, 3, 0]);
		const chair = box('Chair', [0.5, 1, 0.5], [1, 3.55, 1]);
		const s = relate([chair.uuid, floor.uuid]);
		expect(s.relation).toEqual(['overlapping', 'sunk into']);
		expect(s.say).toContain('sunk into it by 0.05 m');
	});

	it('inside and around; right is b own +x (your right as you face its front); apart has a distance', () => {
		const room = box('Room', [4, 3, 4], [0, 1.5, 0]);
		const ball = box('Ball', [0.5, 0.5, 0.5], [1, 1, 1]);
		expect(relate([ball.uuid, room.uuid]).relation).toEqual(['inside']);
		expect(relate([room.uuid, ball.uuid]).relation).toEqual(['around']);
		const post = box('Post', [0.2, 2, 0.2], [5, 1, 0]);
		const r = relate([post.uuid, room.uuid]);
		expect(r.relation).toEqual(['right of']);
		expect(r.side).toEqual(['+x']);
		expect(r.clearance).toBe(2.9);
		expect(r.say).toMatch(/^Post is right of Room by 2\.9 m/);
		post.position.x = -5;
		expect(relate([post.uuid, room.uuid]).relation).toEqual(['left of']);
	});

	it('a point and a named point are things too', () => {
		const wall = box('Wall', [4, 2, 0.2], [0, 1, 0]);
		expect(relate([[0, 1, 2], wall.uuid])).toMatchObject({ relation: ['in front of'], clearance: 1.9 });
		expect(relate([wall.uuid + ':top', 'ground'])).toMatchObject({ relation: ['above'], gap: [null, 2, null] });
	});

	it('refuses with what to send', () => {
		const a = box('A', [1, 1, 1], [0, 0.5, 0]);
		expect(relate([a.uuid]).error).toContain('relate: [a, b]');
		expect(relate([a.uuid, 'nobody']).error).toBe('relate[1]: "nobody": no object has that uuid or name (list_scene lists them)');
		expect(relate(['ground', a.uuid]).error).toContain('"ground" is for relate: [thing, "ground"]');
		expect(relate(Array(RELATE_MAX + 1).fill(a.uuid)).error).toContain('at most ' + RELATE_MAX);
		expect(relate([a.uuid + ':roof', a.uuid]).error).toContain('a named point is center');
	});
});

describe('named points', () => {
	it('top, bottom, front, back, left, right and corners of a box', () => {
		const a = box('A', [1, 2, 3], [0, 1, 0]);
		const f = objectFacts(a, group);
		const at = (w) => namedPoint(f, w).toArray().map((v) => Math.round(v * 1000) / 1000);
		expect(at('top')).toEqual([0, 2, 0]);
		expect(at('bottom')).toEqual([0, 0, 0]);
		expect(at('front')).toEqual([0, 1, 1.5]);
		expect(at('back')).toEqual([0, 1, -1.5]);
		expect(at('left')).toEqual([-0.5, 1, 0]);
		expect(at('right')).toEqual([0.5, 1, 0]);
		expect(at('top-front-left')).toEqual([-0.5, 2, 1.5]);
		expect(at('center')).toEqual([0, 1, 0]);
		expect(namedPoint(f, 'top-bottom').error).toContain('opposite sides');
	});

	it('turn with the object, and top stays the side that is up', () => {
		const a = box('A', [1, 2, 3], [0, 1, 0], Math.PI / 2);
		const f = objectFacts(a, group);
		expect(namedPoint(f, 'front').toArray().map((v) => Math.round(v * 1000) / 1000)).toEqual([1.5, 1, 0]);
		a.rotation.set(Math.PI, 0, 0); // upside down: its own -y is the top now
		const g = objectFacts(a, group);
		expect(namedPoint(g, 'top').y).toBeCloseTo(2);
	});

	it('origin is the object position (a pivot at the base), a group is the box around its parts', () => {
		const g = new THREE.Group();
		g.name = 'Chair';
		g.position.set(5, 0, 0);
		group.add(g);
		for (const x of [-0.2, 0.2]) {
			const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1, 0.1));
			leg.position.set(x, 0.5, 0);
			g.add(leg);
		}
		const r = measure(['Chair']);
		expect(r.points.origin).toEqual([5, 0, 0]);
		expect(r.points.top).toEqual([5, 1, 0]);
		expect([r.width, r.height, r.depth]).toEqual([0.5, 1, 0.1]);
	});
});

describe('measure', () => {
	it('two points: distance, the difference on each axis, how steep and which way', () => {
		const r = measure([[0, 0, 0], [3, 4, 0]]);
		expect(r).toMatchObject({ distance: 5, delta: [3, 4, 0], level: 3, pitchDeg: 53.1, yawDeg: 90 });
		expect(r.say).toBe('[0, 0, 0] to [3, 4, 0]: 5 m (x 3, y 4, z 0)');
	});

	it('scout request 2: "10 cm taller" is one measurement, bottom to top', () => {
		const chair = box('Chair', [0.5, 1, 0.5], [0, 0.5, 0]);
		expect(measure([chair.uuid + ':bottom', chair.uuid + ':top']).distance).toBe(1);
		chair.geometry = new THREE.BoxGeometry(0.5, 1.1, 0.5);
		chair.position.y = 0.55;
		const r = measure([chair.uuid + ':bottom', chair.uuid + ':top']);
		expect(r.distance).toBe(1.1);
		expect(r.b).toEqual({ point: [0, 1.1, 0], uuid: chair.uuid, name: 'Chair', at: 'top' });
	});

	it('two objects: centre to centre, the gap between their boxes, the turn between the ways they face', () => {
		const a = box('A', [1, 1, 1], [0, 0.5, 0]);
		const b = box('B', [1, 1, 1], [3, 0.5, 0], Math.PI / 2);
		const r = measure([a.uuid, b.uuid]);
		expect(r).toMatchObject({ distance: 3, gap: [2, -1, -1], clearance: 2, turnDeg: 90 });
		expect(r.say).toBe('A to B: 3 m (x 3, y 0, z 0), 2 m between their boxes');
	});

	it('three things: the angle at the middle one', () => {
		const r = measure([[1, 0, 0], [0, 0, 0], [0, 0, 2]]);
		expect(r.angleDeg).toBe(90);
		expect(r.say).toContain('angle at [0, 0, 0]: 90 deg');
	});

	it('one object alone: its size in the world and its own, and its named points', () => {
		const a = box('Beam', [4, 0.2, 0.3], [0, 2, 0], Math.PI / 2);
		const r = measure([a.uuid]);
		expect([r.width, r.height, r.depth]).toEqual([0.3, 0.2, 4]);
		expect(r.size).toEqual([4, 0.2, 0.3]);
		expect(r.lies).toBe('flat');
		expect(Object.keys(r.points)).toEqual(['center', 'top', 'bottom', 'front', 'back', 'left', 'right', 'origin']);
		expect(r.say).toBe('Beam: 0.3 wide (x), 0.2 high (y), 4 deep (z) m; own size 4 x 0.2 x 0.3 m, flat');
	});

	it('refuses with what to send', () => {
		expect(measure([]).error).toContain('measure: [a, b]');
		expect(measure([[0, 0, 0]]).error).toContain('one thing alone must be an object');
		expect(measure(['x', [0, 0, 0]]).error).toBe('measure[0]: "x": no object has that uuid or name (list_scene lists them)');
		expect(measure([[0, 0, 0], 'ground']).error).toContain('"ground" is for relate');
	});
});

describe('probe as it was', () => {
	it('at / points / ray are untouched, and the help names the new questions', () => {
		box('Floor', [4, 0.2, 4], [0, 0.1, 0]);
		expect(probeScene(group, { at: [0, 0] }, GROUND)).toMatchObject({ y: 0.2, name: 'Floor', surface: 'mesh' });
		expect(probeScene(group, {}, GROUND).error).toBe('give at: [x, z], points: [[x, z], …], ray: {from, dir}, relate: [a, b] or measure: [a, b]');
	});
});
