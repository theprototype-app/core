// Roadmap 110 (110-data-eyes), scout top-15 rows 5 and 12 — TWO THINGS RELATED and MEASURE, as data. The half of
// `probe` that answers what a picture was taken for in the scout's runs: is it flat on the ground, is it in front of
// the wall or behind it, how far apart, are these in a straight and even row. Pure: three only; probeTools.js hands
// it the group (objectsGroup) and the ground. Everything is in the frame create_objects builds in, in metres.
//
//   probe {relate: [a, b]}            how a stands to b: distance, the gap on each axis, the words (on, above, under,
//                                     in front of, behind, left of, right of, against, overlapping, inside, apart)
//                                     and by how much, a in b's own frame (along, across, up)
//   probe {relate: [a1, a2, …, b]}    each of the first against the LAST, and the row they make (straight, even)
//   probe {measure: [a, b]}           distance, the difference on each axis, the angles of the line a -> b
//   probe {measure: [a, b, c]}        … and the angle at b
//   probe {measure: [a]}              one object's own size and its named points
//
// A thing is a uuid (or a name), a point [x, y, z], a NAMED POINT of an object ("uuid:top", "uuid:front-left",
// "uuid:bottom-back-right", "uuid:center", "uuid:origin"), or "ground" (relate's b only). An object stands for its
// BOX: its own box (turned with it) for the words and the gaps in b's frame, its world box for `gap`. A group is the
// box around everything in it. Front is the object's own +Z (the app's rule), right its +X (your right as you face
// its front, edit_mesh's rule), top its own axis nearest to up: `side` names the own axis in the answer, so a model that faces another way can still be read.

import * as THREE from 'three';
import { noObject } from './objectRef.js';

/** two things closer than this touch (metres) */
export const TOUCH = 0.005;
/** a row is straight / even within this (metres) */
export const ROW_TOLERANCE = 0.01;
/** things in one relate call */
export const RELATE_MAX = 16;

const r3 = (/** @type {number} */ v) => Math.round(v * 1000) / 1000 + 0;
const r1 = (/** @type {number} */ v) => Math.round(v * 10) / 10 + 0;
const vec = (/** @type {THREE.Vector3} */ v) => v.toArray().map(r3);
const AXES = ['x', 'y', 'z'];
const WORDS = ['center', 'centre', 'origin', 'top', 'bottom', 'front', 'back', 'left', 'right'];

/** @param {any} v @returns {v is number[]} */
const isVec = (v) => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x));

/**
 * @typedef {object} Facts one object as a box
 * @property {any} object
 * @property {THREE.Vector3} center the middle of its own box
 * @property {THREE.Vector3[]} axes its own x, y, z as unit vectors
 * @property {number[]} half half its own size on each of them (metres)
 * @property {THREE.Box3} box its world box
 * @property {THREE.Vector3} origin where its position is
 * @property {number} up the own axis nearest to the vertical (0, 1, 2) @property {number} upSign
 * @property {number} front @property {number} frontSign @property {number} side @property {number} leftSign
 * @property {number | null} [round] a round primitive is not its box from the side: the own axis a cylinder / cone /
 *   capsule (1), a torus / circle / ring (2) is round about, 3 for a sphere, null for anything else
 */

/** the own axis each round primitive is round about (3 = every way) */
const ROUND = /** @type {Record<string, number>} */ ({ Cylinder: 1, Cone: 1, Capsule: 1, Torus: 2, Circle: 2, Ring: 2, Sphere: 3 });

/**
 * @param {any} object @param {any} group
 * @returns {Facts}
 */
export function objectFacts(object, group) {
	object.updateWorldMatrix(true, true);
	const toBuild = new THREE.Matrix4().copy(group.matrixWorld).invert();
	const own = new THREE.Matrix4().multiplyMatrices(toBuild, object.matrixWorld);
	const fromWorld = new THREE.Matrix4().copy(object.matrixWorld).invert();
	// its own box: a mesh is its geometry; a group or an empty is every mesh under it, in the object's own frame
	const local = new THREE.Box3();
	const add = (/** @type {any} */ mesh) => {
		const g = mesh.geometry;
		if (!g?.attributes?.position?.count) return;
		const b = new THREE.Box3().setFromBufferAttribute(g.attributes.position);
		if (b.isEmpty()) return;
		local.union(mesh === object ? b : b.applyMatrix4(new THREE.Matrix4().multiplyMatrices(fromWorld, mesh.matrixWorld)));
	};
	if (object.isMesh) add(object);
	else object.traverse((/** @type {any} */ o) => o.isMesh && add(o));
	if (local.isEmpty()) local.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3());
	const axes = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
	own.extractBasis(axes[0], axes[1], axes[2]);
	const size = local.getSize(new THREE.Vector3());
	const half = axes.map((a, i) => (size.getComponent(i) * a.length()) / 2);
	for (const a of axes) a.lengthSq() > 1e-18 ? a.normalize() : a.set(0, 0, 0);
	const center = local.getCenter(new THREE.Vector3()).applyMatrix4(own);
	const box = new THREE.Box3();
	for (const p of corners({ center, axes, half })) box.expandByPoint(p);
	// top = the own axis nearest to up; front = own +Z (own +X when Z is the one pointing up); right = up x front:
	// "your right as you face its front", edit_mesh's rule (meshSelectCore DIRECTION_WORDS): own +X for an upright object
	let up = 1;
	for (let i = 0; i < 3; i++) if (Math.abs(axes[i].y) > Math.abs(axes[up].y) + 1e-9) up = i;
	const upSign = axes[up].y < 0 ? -1 : 1;
	const front = up === 2 ? 0 : 2;
	const side = 3 - up - front;
	const rightVec = new THREE.Vector3().crossVectors(axes[up].clone().multiplyScalar(upSign), axes[front]);
	const leftSign = rightVec.dot(axes[side]) < 0 ? 1 : -1;
	// still the primitive it was made as (an edited mesh is its box)
	const gtype = object.userData?.geometryParams?.gtype;
	const edited = object.userData?.faceEdited || object.userData?.vertexEdited || object.geometry?.userData?.__topo;
	const round = object.isMesh && !edited && typeof gtype === 'string' && gtype in ROUND ? ROUND[gtype] : null;
	return { object, center, axes, half, box, origin: new THREE.Vector3().setFromMatrixPosition(own), up, upSign, front, frontSign: 1, side, leftSign, round };
}

/** the eight corners of a box @param {{center: THREE.Vector3, axes: THREE.Vector3[], half: number[]}} f */
function corners(f) {
	const out = [];
	for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) out.push(f.center.clone().addScaledVector(f.axes[0], sx * f.half[0]).addScaledVector(f.axes[1], sy * f.half[1]).addScaledVector(f.axes[2], sz * f.half[2]));
	return out;
}

/** "+y" / "-z": an own axis with its sign @param {number} axis @param {number} sign */
const axisName = (axis, sign) => (sign < 0 ? '-' : '+') + AXES[axis];

/**
 * A named point of an object: "top", "front-left", "bottom-back-right", "center", "origin".
 * @param {Facts} f @param {string} words @returns {THREE.Vector3 | {error: string}}
 */
export function namedPoint(f, words) {
	const list = String(words).toLowerCase().split(/[-\s]+/).filter(Boolean);
	const help = 'a named point is ' + WORDS.filter((w) => w !== 'centre').join(', ') + ', or two or three joined: "top-front", "bottom-back-left"';
	if (!list.length || list.some((w) => !WORDS.includes(w))) return { error: '"' + words + '": ' + help };
	if (list.includes('origin')) return list.length === 1 ? f.origin.clone() : { error: '"' + words + '": origin stands alone' };
	const p = f.center.clone();
	/** one side per axis @type {Record<number, string>} */
	const used = {};
	for (const w of list) {
		if (w === 'center' || w === 'centre') continue;
		const [axis, sign] = w === 'top' ? [f.up, f.upSign] : w === 'bottom' ? [f.up, -f.upSign] : w === 'front' ? [f.front, f.frontSign] : w === 'back' ? [f.front, -f.frontSign] : w === 'left' ? [f.side, f.leftSign] : [f.side, -f.leftSign];
		if (used[axis] && used[axis] !== w) return { error: '"' + words + '": ' + used[axis] + ' and ' + w + ' are opposite sides' };
		if (!used[axis]) p.addScaledVector(f.axes[axis], sign * f.half[axis]);
		used[axis] = w;
	}
	return p;
}

/** @param {any} group @param {string} ref */
function findObject(group, ref) {
	return group.getObjectByProperty('uuid', ref) ?? (ref ? group.getObjectByName(ref) : undefined);
}

/**
 * One thing of a relate / measure list.
 * @param {any} group @param {any} ref @param {{ground?: number | null, allowGround?: boolean}} env
 * @returns {{point: THREE.Vector3, label: string, of?: Facts, at?: string} | {facts: Facts, label: string} | {ground: number, label: string} | {error: string}}
 */
export function resolveThing(group, ref, env) {
	if (isVec(ref)) return { point: new THREE.Vector3().fromArray(ref), label: '[' + ref.map(r3).join(', ') + ']' };
	if (typeof ref !== 'string' || !ref) return { error: 'each thing is an object uuid, a point [x, y, z] or a named point "uuid:top"' };
	if (ref === 'ground') {
		if (!env.allowGround) return { error: '"ground" is for relate: [thing, "ground"]' };
		if (env.ground === null || env.ground === undefined) return { error: '"ground": this scene has no ground plane; relate to the floor object instead' };
		return { ground: env.ground, label: 'the ground' };
	}
	const whole = findObject(group, ref);
	const cut = whole ? -1 : ref.lastIndexOf(':');
	const object = whole ?? (cut > 0 ? findObject(group, ref.slice(0, cut)) : undefined);
	if (!object || object === group) return { error: '"' + ref + '": ' + noObject(group, ref, { bare: true }) };
	const facts = objectFacts(object, group);
	const name = object.name || object.type;
	if (whole) return { facts, label: name };
	const at = ref.slice(cut + 1);
	const point = namedPoint(facts, at);
	return 'error' in point ? point : { point, label: name + ':' + at.toLowerCase(), of: facts, at: at.toLowerCase() };
}

/**
 * Half the width of a thing seen along a unit direction: its box, or for a round primitive its true outline (a
 * cylinder beside a turned wall is its radius away, not its box's corner).
 * @param {Facts} f @param {THREE.Vector3} dir
 */
function radius(f, dir) {
	const c = [0, 1, 2].map((i) => f.half[i] * f.axes[i].dot(dir));
	if (f.round === 3) return Math.hypot(c[0], c[1], c[2]);
	if (f.round === 1 || f.round === 2 || f.round === 0) {
		const [a, b] = [0, 1, 2].filter((i) => i !== f.round);
		return Math.abs(c[f.round]) + Math.hypot(c[a], c[b]);
	}
	return Math.abs(c[0]) + Math.abs(c[1]) + Math.abs(c[2]);
}

/**
 * How far two turned boxes are apart (above 0), or how deep one is in the other (below 0): the separating axis test.
 * @param {Facts} a @param {Facts} b @returns {{sep: number, axis: THREE.Vector3}}
 */
function separation(a, b) {
	const d = a.center.clone().sub(b.center);
	/** @type {THREE.Vector3[]} */
	const tests = [...a.axes, ...b.axes];
	for (const u of a.axes) for (const v of b.axes) tests.push(new THREE.Vector3().crossVectors(u, v));
	let sep = -Infinity;
	let axis = new THREE.Vector3(0, 1, 0);
	for (const t of tests) {
		if (t.lengthSq() < 1e-10) continue;
		const n = t.clone().normalize();
		const s = Math.abs(d.dot(n)) - radius(a, n) - radius(b, n);
		if (s > sep) {
			sep = s;
			axis = n;
		}
	}
	return { sep: Number.isFinite(sep) ? sep : d.length(), axis };
}

/** the facts every answer gives about one object @param {Facts} f */
function describe(f) {
	const tilt = (Math.acos(Math.min(1, Math.abs(f.axes[f.up].y))) * 180) / Math.PI;
	const thin = f.half.every((h, i) => i === f.up || f.half[f.up] < h - 1e-6);
	return {
		uuid: f.object.uuid,
		name: f.object.name || f.object.type,
		center: vec(f.center),
		size: f.half.map((h) => r3(h * 2)),
		bounds: { min: vec(f.box.min), max: vec(f.box.max) },
		up: axisName(f.up, f.upSign),
		tiltDeg: r1(tilt),
		lies: tilt >= 1 ? 'tilted' : thin ? 'flat' : 'upright'
	};
}

/**
 * a against the ground plane.
 * @param {Facts} a @param {number} ground
 */
function relateGround(a, ground) {
	const gap = r3(a.box.min.y - ground);
	const me = describe(a);
	const relation = Math.abs(gap) <= TOUCH ? ['on'] : gap > 0 ? ['above'] : a.box.max.y <= ground + TOUCH ? ['under'] : ['sunk into'];
	const by = Math.abs(gap) <= TOUCH ? 0 : Math.abs(gap);
	return {
		a: me,
		b: { ground: r3(ground) },
		relation,
		gap: [null, gap, null],
		clearance: Math.max(0, gap),
		say: me.name + ' is ' + relation[0] + ' the ground' + (by ? ' by ' + by + ' m' : '') + ', ' + (me.lies === 'tilted' ? 'tilted ' + me.tiltDeg + ' deg' : 'lying ' + me.lies) + ' (its ' + me.up + ' is up)'
	};
}

/**
 * a against b, both objects.
 * @param {Facts} a @param {Facts} b
 */
function relatePair(a, b) {
	const d = a.center.clone().sub(b.center);
	const { sep, axis } = separation(a, b);
	// the gap between the two world boxes on each axis (below 0: they overlap on it by that much)
	const gap = [0, 1, 2].map((i) => r3(Math.max(a.box.min.getComponent(i) - b.box.max.getComponent(i), b.box.min.getComponent(i) - a.box.max.getComponent(i))));
	// a in b's own frame: along = b's longer level side, across = the other, up = its top
	const level = [0, 1, 2].filter((i) => i !== b.up);
	const along = b.half[level[0]] >= b.half[level[1]] ? level[0] : level[1];
	const across = level[0] + level[1] - along;
	const coord = (/** @type {number} */ i) => d.dot(b.axes[i]);
	const beyond = (/** @type {number} */ i) => Math.abs(coord(i)) - b.half[i] - radius(a, b.axes[i]);
	const inB = { along: r3(coord(along)), across: r3(coord(across)), up: r3(coord(b.up) * b.upSign), axes: { along: AXES[along], across: AXES[across], up: axisName(b.up, b.upSign) } };
	const gapInB = { along: r3(beyond(along)), across: r3(beyond(across)), up: r3(beyond(b.up)) };

	/** @type {string[]} */
	const relation = [];
	/** @type {string[]} */
	const sides = [];
	const inside = (/** @type {Facts} */ x, /** @type {Facts} */ y) => corners(x).every((p) => y.axes.every((ax, i) => Math.abs(p.clone().sub(y.center).dot(ax)) <= y.half[i] + TOUCH));
	const touching = Math.abs(sep) <= TOUCH;
	const overlapping = sep < -TOUCH;
	if (overlapping && inside(a, b)) relation.push('inside');
	else if (overlapping && inside(b, a)) relation.push('around');
	else if (overlapping) relation.push('overlapping');
	// level words, in b's own frame: a is wholly past one of b's faces
	const past = level.filter((i) => beyond(i) >= -TOUCH);
	for (const i of past) {
		const positive = coord(i) > 0;
		sides.push(axisName(i, positive ? 1 : -1));
		if (i === b.front) relation.push(positive === b.frontSign > 0 ? 'in front of' : 'behind');
		else relation.push(positive === b.leftSign > 0 ? 'left of' : 'right of');
	}
	const main0 = relation[0];
	// up and down are the world's: one over the other when their footprints overlap
	const over = gap[0] < -TOUCH && gap[2] < -TOUCH && !past.length;
	const rise = a.box.min.y - b.box.max.y;
	const drop = b.box.min.y - a.box.max.y;
	if (!overlapping && over) {
		if (Math.abs(rise) <= TOUCH) relation.push('on');
		else if (rise > 0) relation.push('above');
		else if (Math.abs(drop) <= TOUCH) relation.push('under', 'against');
		else if (drop > 0) relation.push('under');
	}
	if (overlapping && over && a.box.max.y > b.box.max.y + TOUCH && a.box.min.y < b.box.max.y - TOUCH && main0 === 'overlapping') relation.push('sunk into');
	if (touching && !relation.includes('on') && !relation.includes('against')) relation.push('against');
	if (!relation.length) relation.push('apart');

	const A = describe(a);
	const B = describe(b);
	// the sentence: the words, then the one amount that goes with them
	const sunk = relation.includes('sunk into');
	const main = relation.filter((w) => w !== 'against' && w !== 'sunk into');
	const amount = relation.includes('above')
		? rise
		: relation.includes('under') && drop > TOUCH
			? drop
			: overlapping
				? main[0] === 'overlapping' ? -sep : 0
				: touching || relation.includes('on')
					? 0
					: past.length === 1 ? beyond(past[0]) : sep;
	const say =
		A.name + ' is ' + (main.length ? main.join(' and ').replace(/^apart$/, 'apart from') : 'against') + ' ' + B.name +
		(amount > 0 ? ' by ' + r3(amount) + ' m' : '') +
		(main.length && relation.includes('against') ? ', against it' : '') +
		(sunk ? ', sunk into it by ' + r3(b.box.max.y - a.box.min.y) + ' m' : '') +
		'; ' + Math.abs(inB.along) + ' m along it from its centre' + (sides.length ? ' (side ' + sides.join(', ') + ')' : '');
	return {
		a: A,
		b: B,
		relation,
		distance: r3(d.length()),
		gap,
		clearance: overlapping || touching ? 0 : r3(sep),
		...(overlapping ? { overlap: { depth: r3(-sep), axis: vec(axis) } } : {}),
		...(sides.length ? { side: sides } : {}),
		inB,
		gapInB,
		say
	};
}

/**
 * The row several things make: straight, evenly spaced.
 * @param {{label: string, p: THREE.Vector3}[]} things in the order given
 */
function rowOf(things) {
	const first = things[0].p;
	const dir = things[things.length - 1].p.clone().sub(first);
	const length = dir.length();
	if (length < 1e-6) return { straight: false, even: false, length: 0, note: 'the first and the last are at one place' };
	dir.normalize();
	const order = things.map((t) => ({ ...t, s: t.p.clone().sub(first).dot(dir), off: t.p.clone().sub(first).addScaledVector(dir, -t.p.clone().sub(first).dot(dir)).length() })).sort((x, y) => x.s - y.s);
	const spacing = order.slice(1).map((t, i) => r3(t.s - order[i].s));
	const off = Math.max(...order.map((t) => t.off));
	const even = spacing.length < 2 || Math.max(...spacing) - Math.min(...spacing) <= ROW_TOLERANCE;
	return { straight: off <= ROW_TOLERANCE, off: r3(off), even, spacing, length: r3(length), direction: vec(dir), order: order.map((t) => t.label) };
}

/**
 * probe {relate}.
 * @param {any} group @param {any} list @param {{ground?: number | null}} env
 */
export function relateScene(group, list, env = {}) {
	if (!Array.isArray(list) || list.length < 2) return { error: 'relate: [a, b] (two things), or [a1, a2, …, b] for several against the last; a thing is a uuid, a point [x, y, z], "uuid:top", and b may be "ground"' };
	if (list.length > RELATE_MAX) return { error: 'relate: at most ' + RELATE_MAX + ' things per call (got ' + list.length + ')' };
	group.updateWorldMatrix(true, true);
	/** @type {any[]} */
	const things = [];
	for (let i = 0; i < list.length; i++) {
		const t = resolveThing(group, list[i], { ground: env.ground, allowGround: i === list.length - 1 });
		if ('error' in t) return { error: 'relate[' + i + ']: ' + t.error };
		things.push(t);
	}
	const b = things[things.length - 1];
	/** a point stands as a box of no size @param {any} t @returns {Facts} */
	const asFacts = (t) => t.facts ?? { object: { uuid: null, name: t.label, type: 'point' }, center: t.point, axes: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)], half: [0, 0, 0], box: new THREE.Box3(t.point.clone(), t.point.clone()), origin: t.point, up: 1, upSign: 1, front: 2, frontSign: 1, side: 0, leftSign: -1 };
	const pair = (/** @type {any} */ a) => ('ground' in b ? relateGround(asFacts(a), b.ground) : relatePair(asFacts(a), asFacts(b)));
	if (things.length === 2) return pair(things[0]);
	const firsts = things.slice(0, -1);
	const rows = firsts.map(pair);
	const row = rowOf(firsts.map((t) => ({ label: t.label, p: (t.facts?.center ?? t.point).clone() })));
	/** @type {any} */
	const summary = { ...row };
	if (!('ground' in b) && row.direction) {
		const dir = firsts[firsts.length - 1].facts?.center ?? firsts[firsts.length - 1].point;
		const from = firsts[0].facts?.center ?? firsts[0].point;
		// the row against b: the angle to b's long side, and whether every one keeps the same gap to it
		const fb = asFacts(b);
		const level = [0, 1, 2].filter((i) => i !== fb.up);
		const along = fb.half[level[0]] >= fb.half[level[1]] ? level[0] : level[1];
		const cos = Math.min(1, Math.abs(dir.clone().sub(from).normalize().dot(fb.axes[along])));
		summary.angleToB = r1((Math.acos(cos) * 180) / Math.PI);
		const gaps = rows.map((r) => /** @type {any} */ (r).gapInB.across);
		summary.sameGap = Math.max(...gaps) - Math.min(...gaps) <= ROW_TOLERANCE;
		summary.gapToB = [r3(Math.min(...gaps)), r3(Math.max(...gaps))];
	}
	const kinds = [...new Set(rows.map((r) => r.relation.join(' and ')))];
	summary.relation = kinds.length === 1 ? kinds[0] : 'mixed';
	const say =
		firsts.length + ' things, each ' + (kinds.length === 1 ? kinds[0] : 'differently placed to') + ' ' + b.label + ': ' +
		(row.length ? (row.straight ? 'a straight row' : 'not a straight row (off by ' + row.off + ' m)') + ', ' + (row.even ? 'evenly spaced' + (row.spacing?.length ? ' ' + row.spacing[0] + ' m apart' : '') : 'unevenly spaced') : 'all at one place') +
		(summary.angleToB !== undefined ? ', ' + (summary.angleToB < 0.5 ? 'parallel to it' : summary.angleToB + ' deg to it') + (summary.sameGap ? ', all ' + summary.gapToB[0] + ' m from it' : '') : '');
	return {
		count: rows.length,
		summary: { say, ...summary },
		items: rows.map((r) => {
			const x = /** @type {any} */ (r);
			return { uuid: x.a.uuid, name: x.a.name, relation: x.relation, ...(x.side ? { side: x.side } : {}), ...(x.inB ? { inB: { along: x.inB.along, across: x.inB.across, up: x.inB.up }, gapInB: x.gapInB } : { gap: x.gap[1] }), ...(x.a.lies ? { lies: x.a.lies } : {}) };
		}),
		more: 0
	};
}

/**
 * probe {measure}.
 * @param {any} group @param {any} list
 */
export function measureScene(group, list) {
	if (!Array.isArray(list) || list.length < 1 || list.length > 3 || isVec(list)) return { error: 'measure: [a, b] = the distance (a third thing = the angle at b; one object alone = its size and named points); a thing is a uuid, a point [x, y, z] or "uuid:top"' };
	group.updateWorldMatrix(true, true);
	/** @type {any[]} */
	const things = [];
	for (let i = 0; i < list.length; i++) {
		const t = resolveThing(group, list[i], {});
		if ('error' in t) return { error: 'measure[' + i + ']: ' + t.error };
		things.push(t);
	}
	if (things.length === 1) {
		const t = things[0];
		if (!t.facts) return { error: 'measure: one thing alone must be an object (its size and named points); give two for a distance' };
		const f = /** @type {Facts} */ (t.facts);
		const me = describe(f);
		/** @type {Record<string, number[]>} */
		const points = {};
		for (const w of ['center', 'top', 'bottom', 'front', 'back', 'left', 'right', 'origin']) points[w] = vec(/** @type {THREE.Vector3} */ (namedPoint(f, w)));
		const world = f.box.getSize(new THREE.Vector3());
		return { ...me, width: r3(world.x), height: r3(world.y), depth: r3(world.z), points, say: me.name + ': ' + r3(world.x) + ' wide (x), ' + r3(world.y) + ' high (y), ' + r3(world.z) + ' deep (z) m; own size ' + me.size.join(' x ') + ' m, ' + (me.lies === 'tilted' ? 'tilted ' + me.tiltDeg + ' deg' : me.lies) };
	}
	const at = (/** @type {any} */ t) => (t.facts ? t.facts.center : t.point);
	const tell = (/** @type {any} */ t) => ({ point: vec(at(t)), ...(t.facts ? { uuid: t.facts.object.uuid, name: t.label, at: 'center' } : t.of ? { uuid: t.of.object.uuid, name: t.of.object.name || t.of.object.type, at: t.at } : {}) });
	const [a, b, c] = things;
	const d = at(b).clone().sub(at(a));
	const distance = d.length();
	const level = Math.hypot(d.x, d.z);
	/** @type {any} */
	const out = {
		a: tell(a),
		b: tell(b),
		distance: r3(distance),
		delta: vec(d),
		level: r3(level),
		// the line a -> b: how steep (0 = level, 90 = straight up) and which way on the ground (0 = +z, 90 = +x)
		...(distance > 1e-9 ? { pitchDeg: r1((Math.atan2(d.y, level) * 180) / Math.PI), ...(level > 1e-9 ? { yawDeg: r1((Math.atan2(d.x, d.z) * 180) / Math.PI) } : {}) } : {})
	};
	// two whole objects: the gap between their boxes too, and the angle between the ways they face
	if (a.facts && b.facts) {
		const rel = relatePair(a.facts, b.facts);
		out.gap = rel.gap;
		out.clearance = rel.clearance;
		const fa = a.facts.axes[a.facts.front].clone().setY(0);
		const fb = b.facts.axes[b.facts.front].clone().setY(0);
		if (fa.lengthSq() > 1e-9 && fb.lengthSq() > 1e-9) out.turnDeg = r1((fa.angleTo(fb) * 180) / Math.PI);
	}
	out.say = a.label + ' to ' + b.label + ': ' + out.distance + ' m (x ' + out.delta[0] + ', y ' + out.delta[1] + ', z ' + out.delta[2] + ')' + (out.clearance !== undefined ? ', ' + (out.clearance ? out.clearance + ' m between their boxes' : 'their boxes touch or overlap') : '');
	if (c) {
		const u = at(a).clone().sub(at(b));
		const v = at(c).clone().sub(at(b));
		out.c = tell(c);
		if (u.lengthSq() < 1e-12 || v.lengthSq() < 1e-12) out.note = 'no angle: two of the three are at one place';
		else {
			out.angleDeg = r1((u.angleTo(v) * 180) / Math.PI);
			out.say += '; angle at ' + b.label + ': ' + out.angleDeg + ' deg';
		}
	}
	return out;
}
