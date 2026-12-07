// Roadmap 107 part 2 K1 (lane 107b-rig) — the work of the `rig` tool (rigTools.js is the boot-light half). Every write
// is rig/constraintEdit.js `setConstraintsFor`, once per owner object, so a call is the Inspector's own edit: one
// `objectParameters` 'constraints' message per object, a `props` undo entry each, and the call's history batch makes
// them ONE undo step (the connector's agentCore opens it; a caller without one gets ours).
//
// WHERE A CONSTRAINT LIVES (the one decision this file makes): a constraint is stored on the object it poses, with
// `bone: ''`, when that object's uuid is the same on every peer — a top-level object or a child part of a built
// object (those sync as JSON). Inside a RIGGED import (an animated GLB / VRM) every peer parses the bytes itself and
// only the root's uuid is shared, so a bone or a part there is stored on the import's ROOT by its name (`bone`), the
// way Inspector ▸ Constraints ▸ "Moves" does. Targets and poles follow the same rule ({uuid, bone?}).
//
// The pure half (`resolveRef`, `placeOf`, `buildConstraint`, `describe`, `statusWords`) takes the group and a
// "rigged root?" predicate, so tests/unit/rigTools.test.js drives it with three only.

import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore';
import { normalizeConstraint, normalizeConstraints, makeConstraint, chainAbove, captureOffset, MAX_CONSTRAINTS, CONSTRAINT_KINDS } from '../rig/constraintCore.js';
import { setConstraintsFor } from '../rig/constraintEdit.js';
import { nodeIn, lastResults, servoStatus } from '../rig/constraintRuntime.js';
import { SERVO_DEFAULTS } from '../rig/servoCore.js';
import { loadConstraintRuntime } from '../rig/constraintHub.js';
import { hasAnimatedImport } from '../animatedImports';
import { beginHistoryBatch, endHistoryBatch, historyBatchOpen } from '../history';
import { lockSkip } from './lockNote.js';
import { RIG_KINDS, RIG_MAX_PER_CALL } from './rigTools.js';
import { planWalk } from '../rig/walkPreset.js';
import { sayTool } from '../agent/toolFamilies.js'; // result-hints-profile

/** tool kind → stored kind */
const TO_STORED = /** @type {Record<string, string>} */ ({ look_at: 'lookat', copy: 'copy', parent: 'copy', limit: 'limit', two_bone_ik: 'ik2', ik_chain: 'ikchain', walk: 'walk', servo: 'servo', stroke: 'stroke', damped_follow: 'follow', spring_chain: 'spring' });
/** spellings a model reaches for, read as the listed kind */
const ALIASES = /** @type {Record<string, string>} */ ({
	lookat: 'look_at',
	'look-at': 'look_at',
	aim: 'look_at',
	copy_transform: 'copy',
	follow: 'parent',
	limit_rotation: 'limit',
	ik2: 'two_bone_ik',
	two_bone: 'two_bone_ik',
	ik: 'two_bone_ik',
	ikchain: 'ik_chain',
	chain: 'ik_chain',
	chain_ik: 'ik_chain',
	walk_on_legs: 'walk',
	gait: 'walk',
	crawl: 'walk',
	legs: 'walk',
	// 65-servo
	servo_joint: 'servo',
	setpoint: 'servo',
	joint_target: 'servo',
	stroke_stop: 'stroke',
	piston_stop: 'stroke',
	stroke_limit: 'stroke',
	// 96 R6
	follow_damped: 'damped_follow',
	damped: 'damped_follow',
	lag: 'damped_follow',
	trail: 'damped_follow',
	spring: 'spring_chain',
	springs: 'spring_chain',
	spring_bones: 'spring_chain',
	jiggle: 'spring_chain',
	dangle: 'spring_chain'
});
/** 65 walk: the tool's feel fields -> the stored ones */
const WALK_FEEL = /** @type {Record<string, string>} */ ({ stride: 'stride', step_height: 'stepHeight', step_time: 'stepTime', follow: 'follow', mode: 'mode' });
/** spring_chain: the tool's words for the stored spring fields */
const SPRING_FIELDS = /** @type {Record<string, string>} */ ({ stiffness: 'stiffness', damping: 'damping', gravity: 'gravity', max_offset: 'maxOffset' });
const AXES = ['x', 'y', 'z'];
const MAX_LIST_OWNERS = 40;
const MAX_PARTS = 60;
const r3 = (/** @type {number} */ v) => Math.round(v * 1000) / 1000 + 0;

/** @typedef {(o: any) => boolean} RiggedTest */
/** @typedef {{owner: any, bone: string, node: any}} Place */

/** the listed kind for a stored constraint @param {any} c */
export function toolKind(c) {
	if (c.kind === 'copy') return c.offset ? 'parent' : 'copy';
	return Object.keys(TO_STORED).find((k) => TO_STORED[k] === c.kind && k !== 'parent') ?? c.kind;
}

/** @param {any} kind @returns {string} '' when unknown */
export function readKind(kind) {
	const k = String(kind ?? '').trim().toLowerCase().replace(/\s+/g, '_');
	if (RIG_KINDS.includes(k)) return k;
	return ALIASES[k] ?? '';
}

/** @param {any} n */
const isHelper = (n) => !!n?.userData?.isHelper || n?.name === 'constraint-helper';

/** the nearest rigged-import root at or above a node (null = a plain tree) @param {any} node @param {any} group @param {RiggedTest} rigged */
function riggedRootOf(node, group, rigged) {
	for (let p = node; p && p !== group; p = p.parent) if (rigged(p)) return p;
	return null;
}

/**
 * An object by uuid or exact name: a uuid anywhere in the tree; a name prefers the top-level objects, then any node
 * (a bone or part named on its own). Two objects with the name = an error that asks for the uuid.
 * @param {any} group @param {any} ref @returns {{node: any} | {error: string}}
 */
export function findObject(group, ref) {
	const want = typeof ref === 'string' ? ref.trim() : '';
	if (!want) return { error: 'name the object: its uuid (' + sayTool('list_scene') + ') or exact name' };
	/** @type {any} */
	let byId = null;
	/** @type {any[]} */
	const named = [];
	group.traverse((/** @type {any} */ n) => {
		if (n === group || isHelper(n)) return;
		if (n.uuid === want) byId = n;
		else if (n.name === want) named.push(n);
	});
	if (byId) return { node: byId };
	if (!named.length) return { error: 'no object "' + want + '": pass its uuid (' + sayTool('list_scene') + ') or exact name' };
	const top = named.filter((n) => n.parent === group);
	const pick = top.length ? top : named;
	if (pick.length > 1) return { error: pick.length + ' objects are named "' + want + '": pass the uuid of the one you mean (' + pick.slice(0, 4).map((n) => n.uuid).join(', ') + ')' };
	return { node: pick[0] };
}

/** named nodes inside an object, bones first (the Inspector's picker) @param {any} o @returns {{bones: string[], parts: string[]}} */
export function partsOf(o) {
	/** @type {string[]} */
	const bones = [];
	/** @type {string[]} */
	const parts = [];
	const seen = new Set();
	o?.traverse?.((/** @type {any} */ n) => {
		if (n === o || !n.name || seen.has(n.name) || isHelper(n)) return;
		seen.add(n.name);
		(n.isBone ? bones : parts).push(n.name);
	});
	return { bones, parts };
}

/**
 * A reference → the node it names: a string (uuid / name) or {object, part}; `part` = a bone or named part inside.
 * @param {any} group @param {any} ref @param {string} [part] @returns {{node: any} | {error: string}}
 */
export function resolveRef(group, ref, part) {
	let obj = ref;
	let p = part;
	if (ref && typeof ref === 'object' && !Array.isArray(ref)) {
		obj = ref.object ?? ref.uuid;
		p = ref.part ?? ref.bone ?? p;
	}
	const found = findObject(group, obj);
	if ('error' in found) return found;
	const name = typeof p === 'string' ? p.trim() : '';
	if (!name) return found;
	const node = nodeIn(found.node, name);
	if (!node) {
		const { bones, parts } = partsOf(found.node);
		const have = [...bones, ...parts];
		return { error: '"' + (found.node.name || found.node.uuid) + '" has no part or bone "' + name + '"' + (have.length ? '. It has: ' + have.slice(0, 30).join(', ') + (have.length > 30 ? ' …' : '') : ' (it has no named parts)') };
	}
	return { node };
}

/**
 * Where a constraint on (or a reference to) `node` is stored: {owner, bone}. A node inside a rigged import → its root
 * + its name (which must find this very node again); anything else → the node itself.
 * @param {any} node @param {any} group @param {RiggedTest} rigged @returns {Place | {error: string}}
 */
export function placeOf(node, group, rigged) {
	const root = riggedRootOf(node, group, rigged);
	if (!root || root === node) return { owner: node, bone: '', node };
	if (!node.name) return { error: 'that part of "' + (root.name || root.uuid) + '" has no name: a part inside an imported rigged model is found by its name' };
	if (nodeIn(root, node.name) !== node) return { error: 'two parts of "' + (root.name || root.uuid) + '" are named "' + node.name + '": the constraint could not tell them apart' };
	return { owner: root, bone: node.name, node };
}

/** @param {any} group @param {any} ref @param {RiggedTest} rigged @returns {{ref: {uuid: string, bone?: string}, node: any} | {error: string}} */
function targetRef(group, ref, rigged) {
	const got = resolveRef(group, ref);
	if ('error' in got) return got;
	const at = placeOf(got.node, group, rigged);
	if ('error' in at) return at;
	return { ref: at.bone ? { uuid: at.owner.uuid, bone: at.bone } : { uuid: at.owner.uuid }, node: got.node };
}

/** the first ancestor below the group scaled unevenly: turning a node inside it shears (three composes scale
 * after rotation) @param {any} node @param {any} group */
function stretchedAbove(node, group) {
	for (let p = node.parent; p && p !== group; p = p.parent) {
		const { x, y, z } = p.scale;
		if (Math.abs(x - y) > 1e-4 * Math.max(Math.abs(x), 1) || Math.abs(x - z) > 1e-4 * Math.max(Math.abs(x), 1)) return p;
	}
	return null;
}

/** a string ref + its separate part field → the {object, part} form @param {any} ref @param {any} part */
const withPart = (ref, part) => (typeof part === 'string' && part.trim() && typeof ref === 'string' ? { object: ref, part } : ref);

/** @param {any} v @param {string} key */
function range(v, key) {
	if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => Number.isFinite(Number(n)))) return { error: key + ': takes [min, max] in degrees, e.g. [0, 60]' };
	const lo = Math.max(-180, Math.min(180, Number(v[0])));
	const hi = Math.max(-180, Math.min(180, Number(v[1])));
	if (hi < lo) return { error: key + ': min ' + lo + ' is above max ' + hi };
	return { lo, hi };
}

/**
 * One `set` entry → the stored constraint (validated against the live scene). `existing` = the constraint an `id`
 * names (a change), else null (a new one, its id minted from `taken`).
 * @param {any} spec @param {Place} at @param {any} group @param {RiggedTest} rigged @param {any} existing @param {Set<string>} taken
 * @returns {{c: any, warnings: string[]} | {error: string}}
 */
export function buildConstraint(spec, at, group, rigged, existing, taken) {
	const kind = existing ? toolKind(existing) : readKind(spec.kind);
	if (!existing && !kind) return { error: 'kind: one of ' + RIG_KINDS.join(', ') };
	if (existing && spec.kind !== undefined && readKind(spec.kind) !== kind && !(kind === 'parent' && readKind(spec.kind) === 'copy'))
		return { error: 'id ' + existing.id + ' is a ' + kind + ': a kind cannot change (remove it and add a new one)' };
	const stored = TO_STORED[kind];
	/** @type {any} */
	const c = existing ? { ...existing } : { ...makeConstraint(stored, taken), bone: at.bone };
	/** @type {string[]} */
	const warnings = [];
	/** @type {any} */
	let targetNode = null;
	if (spec.target !== undefined && spec.target !== null) {
		if (kind === 'limit') return { error: 'limit takes no target: it clamps the part\'s own rotation (x / y / z: [min, max])' };
		if (kind === 'servo') return { error: 'servo takes no target: it turns the part itself (to = degrees, or metres with mode "length")' };
		if (kind === 'spring_chain') return { error: 'spring_chain takes no target: the chain swings from how its own object moves (joints, stiffness, damping, gravity)' };
		const t = targetRef(group, withPart(spec.target, spec.target_part), rigged);
		if ('error' in t) return { error: 'target: ' + t.error };
		if (t.node === at.node) return { error: 'target: a part cannot aim at or follow itself' };
		c.target = t.ref;
		targetNode = t.node;
	} else if (spec.target === null) c.target = null;
	if (kind === 'stroke' && !c.target) return { error: 'stroke needs target (the barrel end) and end (the rod end): the two parts the piston runs between' };
	if (kind !== 'limit' && kind !== 'servo' && kind !== 'spring_chain' && !c.target) return { error: kind + ' needs a target: the object (or {object, part}) it ' + (kind === 'look_at' ? 'aims at' : kind.includes('ik') ? 'reaches for' : 'follows') };
	if (kind === 'look_at') {
		if (spec.aim !== undefined) c.aim = String(spec.aim);
		if (spec.up !== undefined) c.up = String(spec.up);
	}
	if (stored === 'copy') {
		if (spec.position !== undefined) c.position = Array.isArray(spec.position) ? spec.position.map((/** @type {any} */ b) => b === true) : [!!spec.position, !!spec.position, !!spec.position];
		if (spec.rotation !== undefined) c.rotation = spec.rotation === true;
		if (spec.scale !== undefined) c.scale = spec.scale === true;
		else if (!existing && kind === 'parent') c.scale = true; // the Inspector's "Parent" default
	}
	if (kind === 'limit') {
		const given = AXES.filter((a) => spec[a] !== undefined && spec[a] !== null);
		if (!existing && !given.length) return { error: 'limit needs an axis: x, y or z as [min, max] degrees (e.g. z: [0, 60]); an axis left out turns freely' };
		if (given.length || !existing) {
			c.axes = [false, false, false];
			c.min = existing?.min?.slice() ?? [-45, -45, -45];
			c.max = existing?.max?.slice() ?? [45, 45, 45];
			for (const a of given) {
				const r = range(spec[a], a);
				if ('error' in r) return { error: String(r.error) };
				const i = AXES.indexOf(a);
				c.axes[i] = true;
				c.min[i] = r.lo;
				c.max[i] = r.hi;
			}
		}
		if (AXES.some((a) => spec[a] === null)) for (const a of AXES) if (spec[a] === null) c.axes[AXES.indexOf(a)] = false;
	}
	if (kind === 'two_bone_ik') {
		if (spec.pole !== undefined && spec.pole !== null) {
			const p = targetRef(group, withPart(spec.pole, spec.pole_part), rigged);
			if ('error' in p) return { error: 'pole: ' + p.error };
			c.pole = p.ref;
		} else if (spec.pole === null) c.pole = null;
		if (spec.tip_rotation !== undefined) c.tipRotation = spec.tip_rotation === true;
	}
	if (kind === 'ik_chain') {
		if (spec.joints !== undefined) c.count = spec.joints;
		if (spec.iterations !== undefined) c.iterations = spec.iterations;
	}
	// 65-servo
	/** @type {any} */
	let endNode = null;
	if (kind === 'servo') {
		if (spec.mode !== undefined) {
			if (spec.mode !== 'angle' && spec.mode !== 'length') return { error: 'mode: "angle" (turn, degrees) or "length" (slide, metres)' };
			if (!existing || existing.mode !== spec.mode) {
				const d = SERVO_DEFAULTS[/** @type {'angle' | 'length'} */ (spec.mode)];
				Object.assign(c, { mode: spec.mode, min: d.min, max: d.max, speed: d.speed, value: 0, from: 0 });
			}
		}
		if (spec.axis !== undefined) {
			if (!AXES.includes(spec.axis)) return { error: 'axis: x, y or z (the part\'s own axis)' };
			c.axis = spec.axis;
		}
		if (spec.range !== undefined) {
			const r = Array.isArray(spec.range) && spec.range.length === 2 ? spec.range.map(Number) : [];
			if (r.length !== 2 || !r.every(Number.isFinite) || r[1] < r[0]) return { error: 'range: [min, max] with min <= max' };
			[c.min, c.max] = r;
		}
		if (spec.to !== undefined) {
			const v = Number(spec.to);
			if (!Number.isFinite(v)) return { error: 'to: a number (degrees, or metres with mode "length")' };
			if (v < c.min || v > c.max) warnings.push('to ' + v + ' is outside the range [' + c.min + ', ' + c.max + ']: the joint goes to ' + Math.min(c.max, Math.max(c.min, v)));
			c.value = v;
		}
		if (spec.speed !== undefined) {
			const v = Number(spec.speed);
			if (!(v > 0)) return { error: 'speed: more than 0 (degrees a second, or metres a second with mode "length")' };
			c.speed = v;
		}
		if (spec.ease !== undefined) c.ease = String(spec.ease);
	}
	if (kind === 'stroke') {
		if (spec.end !== undefined && spec.end !== null) {
			const e = targetRef(group, withPart(spec.end, spec.end_part), rigged);
			if ('error' in e) return { error: 'end: ' + e.error };
			c.end = e.ref;
			endNode = e.node;
		}
		if (!c.end) return { error: 'stroke needs end: the rod end (the barrel end is target)' };
		if (spec.range !== undefined) {
			const r = Array.isArray(spec.range) && spec.range.length === 2 ? spec.range.map(Number) : [];
			if (r.length !== 2 || !r.every((/** @type {number} */ v) => Number.isFinite(v) && v >= 0) || r[1] < r[0]) return { error: 'range: [shortest, longest] in metres, shortest <= longest' };
			[c.min, c.max] = r;
		} else if (!existing) return { error: 'stroke needs range: [shortest, longest] in metres (rig list gives the piston length now)' };
	}
	if (kind === 'damped_follow') {
		if (spec.position !== undefined) c.position = Array.isArray(spec.position) ? spec.position.map((/** @type {any} */ b) => b === true) : [!!spec.position, !!spec.position, !!spec.position];
		if (spec.rotation !== undefined) c.rotation = spec.rotation === true;
		if (spec.damp !== undefined) {
			const d = Number(spec.damp);
			if (!Number.isFinite(d) || d <= 0 || d > 5) return { error: 'damp: the lag in seconds, more than 0 and at most 5 (0.25 = ears after a head)' };
			c.damp = d;
		}
	}
	if (kind === 'spring_chain') {
		if (spec.joints !== undefined) {
			const j = Number(spec.joints);
			if (!Number.isInteger(j) || j < 0 || j > 15) return { error: 'joints: 0-15 parents above the tip that swing too (0 = the tip alone)' };
			c.count = j;
		}
		for (const [k, f] of Object.entries(SPRING_FIELDS))
			if (spec[k] !== undefined) {
				const v = Number(spec[k]);
				if (!Number.isFinite(v) || v < 0) return { error: k + ': a number of 0 or more' };
				c[f] = v;
			}
	}
	if (spec.weight !== undefined) {
		const w = Number(spec.weight);
		if (!Number.isFinite(w) || w < 0 || w > 1) return { error: 'weight: a number 0-1' };
		c.weight = w;
	}
	if (spec.mute !== undefined) c.mute = spec.mute === true;
	if (typeof spec.name === 'string') c.name = spec.name;
	const out = normalizeConstraint(c);
	if (!out) return { error: 'that constraint could not be stored' };
	// IK: the tip needs its joints above it, below the scene's objects group
	if (stored === 'ik2' || stored === 'ikchain' || stored === 'spring') {
		const need = stored === 'ik2' ? 2 : out.count;
		const joints = need === 0 ? [] : chainAbove(at.node, need, group);
		if (!joints) {
			let have = 0;
			for (let p = at.node.parent; p && p !== group; p = p.parent) have++;
			return { error: kind + ' moves the tip and the ' + need + ' parents above it: "' + (at.node.name || at.node.uuid) + '" has ' + have + '. Nest the parts (' + sayTool('create_pivot') + ' at each joint), or pick a tip lower down' };
		}
		const pivoted = [...joints, at.node].filter((n) => Array.isArray(n.userData?.origin) && n.userData.origin.some((/** @type {number} */ v) => v !== 0));
		if (pivoted.length) warnings.push(pivoted.map((n) => n.name || n.uuid).join(', ') + ' has a ' + sayTool('set_pivot') + ' point: constraints turn a part about its own origin, so make the joint a ' + sayTool('create_pivot') + ' group instead');
		if (targetNode && joints.includes(targetNode)) return { error: 'target: the IK target cannot be one of its own joints' };
	} else if (stored === 'stroke') {
		// the stop moves the joint, so one end must ride it
		const tn = targetNode ?? resolveStored(group, c.target);
		const en = endNode ?? resolveStored(group, c.end);
		const rides = (/** @type {any} */ n) => {
			for (let p = n; p && p !== group; p = p.parent) if (p === at.node) return true;
			return false;
		};
		if (tn && en && !rides(tn) && !rides(en)) warnings.push('neither end rides "' + (at.node.name || at.node.uuid) + '": a stroke stop goes on the joint that moves the piston (the one the rod end is nested in), or it cannot stop anything');
		if (tn && en && tn === en) return { error: 'end: the two ends of the piston must be different parts' };
	} else if (stored === 'lookat' || stored === 'limit' || stored === 'servo') {
		const o = at.node.userData?.origin;
		if (Array.isArray(o) && o.some((v) => v !== 0)) warnings.push((at.node.name || at.node.uuid) + ' has a ' + sayTool('set_pivot') + ' point: constraints turn it about its own origin, so make the joint a ' + sayTool('create_pivot') + ' group instead');
	}
	if (stored !== 'limit' && stored !== 'stroke') {
		const s = stretchedAbove(at.node, group);
		if (s)
			warnings.push(
				'"' + (s.name || s.uuid) + '", which "' + (at.node.name || at.node.uuid) + '" sits inside, is stretched unevenly (scale ' + s.scale.toArray().map(r3).join(', ') + '): a part turned inside it looks skewed. Nest it in a group that is not stretched (create_pivot), or size that object with its own shape rather than scale'
			);
	}
	// parent / damped_follow: keep where the part is now, relative to the target (the Inspector's withOffset)
	if ((kind === 'parent' || kind === 'damped_follow') && targetNode && (!existing || spec.target !== undefined)) {
		group.updateMatrixWorld(true);
		out.offset = captureOffset(at.node, targetNode);
	}
	return { c: /** @type {any} */ (normalizeConstraint(out)), warnings };
}

/** a stored ref → its node (null when it is not in the scene) @param {any} group @param {any} ref */
function resolveStored(group, ref) {
	if (!ref?.uuid) return null;
	const o = group.getObjectByProperty('uuid', ref.uuid);
	return o ? (ref.bone ? nodeIn(o, ref.bone) : o) : null;
}

const unit = (/** @type {any} */ c, /** @type {number} */ v) => (c.mode === 'length' ? r3(v) + ' m' : Math.round(v * 10) / 10 + ' deg');

/**
 * the last frame's result in words @param {any} c @param {{ok: boolean, miss?: number, reason?: string, length?: number, stopped?: boolean} | undefined} r
 * @param {{value: number, goal: number, moving: boolean, held?: number | null} | null} [servo] a servo's state now
 */
export function statusWords(c, r, servo = null) {
	if (c.mute) return 'muted';
	if (!r) return 'not run yet';
	if (c.kind === 'servo' && r.ok && servo && typeof servo.held === 'number') return 'held by the stroke stop at ' + unit(c, servo.held) + ' (sent to ' + unit(c, servo.goal) + ')';
	if (c.kind === 'servo' && r.ok && servo) return servo.moving ? 'moving: at ' + unit(c, servo.value) + ', to ' + unit(c, servo.goal) : 'at ' + unit(c, servo.value);
	if (c.kind === 'stroke') {
		if (r.ok) return (r.stopped ? 'holding at the stop: piston ' : 'piston ') + r3(r.length ?? 0) + ' m';
		if (r.reason === 'rest outside stroke') return 'the rest pose puts the piston at ' + r3(r.length ?? 0) + ' m, outside the range: widen it';
		if (r.reason === 'no target') return 'an end of the piston is not in the scene';
	}
	if (!r.ok) {
		if (r.reason === 'off') return 'weight 0';
		if (r.reason === 'no target') return 'its target is not in the scene';
		if (r.reason === 'chain too short') return 'not enough parents above the tip';
		if (r.reason === 'no such bone') return 'no part named "' + c.bone + '"';
		if (r.reason === 'on target') return 'on target';
		if (r.reason === 'resting') return 'resting: legs at rest (switched off, or far away while many walk)';
		return r.reason ?? 'off';
	}
	if (c.kind === 'walk') return 'walking';
	if (r.miss !== undefined && r.miss > 0.005) return 'out of reach by ' + r.miss.toFixed(2) + ' m';
	return c.kind === 'limit' || c.kind === 'spring' ? 'active' : c.kind === 'follow' ? 'following' : 'on target';
}

/** a stored ref in the tool's words @param {any} group @param {any} ref */
function refWords(group, ref) {
	if (!ref?.uuid) return null;
	const o = group.getObjectByProperty('uuid', ref.uuid);
	return { object: o?.name || ref.uuid, uuid: ref.uuid, ...(ref.bone ? { part: ref.bone } : {}), ...(o ? {} : { missing: true }) };
}

/** one stored constraint in the tool's words @param {any} c @param {any} owner @param {any} group @param {any} [result] */
export function describe(c, owner, group, result) {
	if (!CONSTRAINT_KINDS.includes(c.kind)) return { id: c.id, kind: c.kind, note: 'made by a newer app version: kept, not run here' };
	const kind = toolKind(c);
	/** @type {Record<string, any>} */
	const out = { id: c.id, kind };
	if (c.bone) out.part = c.bone;
	if (c.name) out.name = c.name;
	if (c.target) out.target = refWords(group, c.target);
	if (c.weight !== 1) out.weight = r3(c.weight);
	if (c.mute) out.mute = true;
	if (c.kind === 'lookat') Object.assign(out, { aim: c.aim, up: c.up });
	if (c.kind === 'copy') Object.assign(out, { position: c.position.every(Boolean) ? true : c.position.some(Boolean) ? c.position : false, rotation: c.rotation, scale: c.scale });
	if (c.kind === 'limit') for (let i = 0; i < 3; i++) if (c.axes[i]) out[AXES[i]] = [c.min[i], c.max[i]];
	if (c.kind === 'ik2') {
		if (c.pole) out.pole = refWords(group, c.pole);
		if (c.tipRotation) out.tip_rotation = true;
	}
	if (c.kind === 'ikchain') Object.assign(out, { joints: c.count, iterations: c.iterations });
	if (c.kind === 'walk')
		Object.assign(out, { legs: c.legs.map((/** @type {any} */ l) => l.foot), ...(c.hull ? { hull: c.hull } : {}), stride: r3(c.stride), step_height: r3(c.stepHeight), step_time: r3(c.stepTime), follow: r3(c.follow), mode: c.mode });
	if (c.kind === 'servo') Object.assign(out, { mode: c.mode, axis: c.axis, to: c.value, speed: c.speed, ease: c.ease, range: [c.min, c.max] });
	if (c.kind === 'stroke') Object.assign(out, { end: refWords(group, c.end), range: [c.min, c.max] });
	if (c.kind === 'follow') Object.assign(out, { position: c.position.every(Boolean) ? true : c.position.some(Boolean) ? c.position : false, rotation: c.rotation, damp: c.damp });
	if (c.kind === 'spring') Object.assign(out, { joints: c.count, stiffness: c.stiffness, damping: c.damping, gravity: c.gravity, max_offset: c.maxOffset });
	out.status = statusWords(c, result ?? lastResults.get(owner.uuid + '|' + c.id), c.kind === 'servo' ? servoStatus(owner.uuid, c.id) : null);
	return out;
}

/** @param {any} o */
const isRigged = (o) => !!o?.uuid && hasAnimatedImport(o.uuid);

/** a frame or two for the runtime to solve the new stack (bounded: rAF stops in a hidden tab) */
async function settle() {
	await Promise.race([loadConstraintRuntime(), new Promise((r) => setTimeout(r, 1500))]);
	const frames = new Promise((r) => {
		if (typeof requestAnimationFrame !== 'function') return r(undefined);
		let n = 0;
		const step = () => (++n >= 3 ? r(undefined) : requestAnimationFrame(step));
		requestAnimationFrame(step);
	});
	await Promise.race([frames, new Promise((r) => setTimeout(r, 400))]);
}

/** every constraint owner at or under a node, and (inside a rigged import) the root's entries that name this node */
/** @param {any} node @param {any} group @returns {{owner: any, list: any[]}[]} */
function ownersUnder(node, group) {
	/** @type {{owner: any, list: any[]}[]} */
	const out = [];
	node.traverse((/** @type {any} */ n) => {
		const list = normalizeConstraints(n.userData?.constraints);
		if (list.length) out.push({ owner: n, list });
	});
	const root = riggedRootOf(node, group, isRigged);
	if (root && root !== node) {
		const names = new Set();
		node.traverse((/** @type {any} */ n) => n.name && names.add(n.name));
		const list = normalizeConstraints(root.userData?.constraints).filter((c) => names.has(c.bone));
		if (list.length) out.push({ owner: root, list });
	}
	return out;
}

/** @param {any} group @param {any} owner */
const objectWords = (group, owner) => ({ object: owner.name || owner.uuid, uuid: owner.uuid, ...(owner.parent && owner.parent !== group ? { in: owner.parent.name || owner.parent.uuid } : {}) });

/** @param {any} args @param {any} group */
function list(args, group) {
	if (args.object !== undefined && args.object !== '') {
		const found = resolveRef(group, args.object, args.part);
		if ('error' in found) return found;
		const node = found.node;
		const owners = ownersUnder(node, group);
		const { bones, parts } = partsOf(node);
		return {
			...objectWords(group, node),
			constraints: owners.flatMap(({ owner, list }) => list.map((c) => ({ ...(owner !== node ? { on: owner.name || owner.uuid, onUuid: owner.uuid } : {}), ...describe(c, owner, group) }))),
			...(bones.length ? { bones: bones.slice(0, MAX_PARTS), ...(bones.length > MAX_PARTS ? { moreBones: bones.length - MAX_PARTS } : {}) } : {}),
			...(parts.length ? { parts: parts.slice(0, MAX_PARTS), ...(parts.length > MAX_PARTS ? { moreParts: parts.length - MAX_PARTS } : {}) } : {}),
			max: MAX_CONSTRAINTS
		};
	}
	const owners = ownersUnder(group, group).filter(({ owner }) => owner !== group);
	return {
		objects: owners.slice(0, MAX_LIST_OWNERS).map(({ owner, list }) => ({ ...objectWords(group, owner), constraints: list.map((c) => describe(c, owner, group)) })),
		...(owners.length > MAX_LIST_OWNERS ? { more: owners.length - MAX_LIST_OWNERS, note: 'pass object to read one' } : {}),
		...(owners.length ? {} : { note: 'no object has a constraint yet' })
	};
}

/** write each owner's new list inside ONE history batch @param {Map<string, {owner: any, list: any[]}>} work */
function commit(work) {
	const own = !historyBatchOpen();
	if (own) beginHistoryBatch();
	try {
		for (const { owner, list } of work.values()) setConstraintsFor(owner.uuid, list);
	} finally {
		if (own) endHistoryBatch('Constraints');
	}
}

/** 65 walk: the feel fields of a spec, checked @param {any} spec @returns {{feel: Record<string, any>} | {error: string}} */
function walkFeel(spec) {
	/** @type {Record<string, any>} */
	const feel = {};
	for (const [k, stored] of Object.entries(WALK_FEEL)) {
		if (spec[k] === undefined || spec[k] === null) continue;
		if (k === 'mode') {
			if (spec.mode !== 'distance' && spec.mode !== 'clock') return { error: 'mode: "distance" (a foot steps when carried a stride) or "clock" (the same feet for everyone)' };
			feel.mode = spec.mode;
			continue;
		}
		const n = Number(spec[k]);
		if (!Number.isFinite(n) || n < 0) return { error: k + ': a number of ' + (k === 'step_time' ? 'seconds' : k === 'follow' ? '0-1' : 'metres') };
		feel[stored] = n;
	}
	return { feel };
}

/** @param {any} args @param {any} group */
async function set(args, group) {
	const specs = Array.isArray(args.constraints) ? args.constraints : args.kind || args.id ? [args] : [];
	if (!specs.length) return { error: 'constraints: [{object, part?, kind, target, …}] (or id to change one)' };
	if (specs.length > RIG_MAX_PER_CALL) return { error: 'at most ' + RIG_MAX_PER_CALL + ' constraints per call' };
	/** @type {Map<string, {owner: any, list: any[]}>} */
	const work = new Map();
	/** @type {{owner: any, id: string, node: any}[]} */
	const made = [];
	/** @type {string[]} */
	const errors = [];
	/** @type {string[]} */
	const warnings = [];
	/** @type {string[]} */
	const walkNotes = [];
	specs.forEach((/** @type {any} */ spec, /** @type {number} */ i) => {
		const say = (/** @type {string} */ e) => errors.push((specs.length > 1 ? '#' + (i + 1) + ' ' : '') + e);
		if (!spec || typeof spec !== 'object') return say('each entry is an object {object, kind, target, …}');
		const got = resolveRef(group, spec.object, spec.part);
		if ('error' in got) return say(got.error);
		const at = placeOf(got.node, group, isRigged);
		if ('error' in at) return say(at.error);
		const locked = lockSkip(at.owner.uuid, at.owner);
		if (locked) return say(locked);
		const entry = work.get(at.owner.uuid) ?? { owner: at.owner, list: normalizeConstraints(at.owner.userData?.constraints) };
		work.set(at.owner.uuid, entry);
		let existing = null;
		if (spec.id !== undefined) {
			existing = entry.list.find((c) => c.id === String(spec.id)) ?? null;
			if (!existing) return say('no constraint ' + spec.id + ' on "' + (at.owner.name || at.owner.uuid) + '" (rig list names them)');
			if (!CONSTRAINT_KINDS.includes(existing.kind)) return say('constraint ' + spec.id + ' was made by a newer app version: it is kept as it is');
		} else if (entry.list.length >= MAX_CONSTRAINTS && readKind(spec.kind) !== 'walk') return say('"' + (at.owner.name || at.owner.uuid) + '" has ' + MAX_CONSTRAINTS + ' constraints, the most an object takes: remove one first');
		// 65 walk: the body itself; a new walk (or kind walk again) finds the legs, an id with feel fields only changes the feel
		if ((existing && existing.kind === 'walk') || (!existing && readKind(spec.kind) === 'walk')) {
			if (at.node !== at.owner || at.bone || (typeof spec.part === 'string' && spec.part.trim())) return say('walk goes on the body itself (the object that moves), not on a part');
			if (spec.target !== undefined && spec.target !== null) return say('walk takes no target: the feet find the ground');
			const feel = walkFeel(spec);
			if ('error' in feel) return say(feel.error);
			if (existing && spec.kind === undefined && spec.ik === undefined) {
				entry.list = entry.list.map((c) => (c.id === existing.id ? normalizeConstraint({ ...c, ...feel.feel, ...(spec.weight !== undefined ? { weight: Number(spec.weight) } : {}), ...(spec.mute !== undefined ? { mute: spec.mute === true } : {}) }) : c));
				made.push({ owner: at.owner, id: existing.id, node: at.node });
				return;
			}
			const ik = spec.ik === 'two_bone' ? 'ik2' : spec.ik === 'chain' ? 'ikchain' : 'auto';
			const plan = planWalk(at.owner, entry.list, { ik, feel: feel.feel });
			if ('error' in plan) return say(plan.error);
			entry.list = plan.next;
			walkNotes.push('"' + (at.owner.name || at.owner.uuid) + '" walks on ' + plan.legs.length + ' legs (' + plan.legs.map((l) => l.foot).join(', ') + ')' + (plan.hull ? ', riding on ' + plan.hull : '') + (plan.added ? '; ' + plan.added + ' leg IK added' : ''));
			made.push({ owner: at.owner, id: plan.walkId, node: at.node });
			return;
		}
		const built = buildConstraint(spec, at, group, isRigged, existing, new Set(entry.list.map((c) => c.id)));
		if ('error' in built) return say(built.error);
		warnings.push(...built.warnings);
		if (existing) entry.list = entry.list.map((c) => (c.id === existing.id ? built.c : c));
		else entry.list = [...entry.list, built.c];
		made.push({ owner: at.owner, id: built.c.id, node: at.node });
	});
	if (errors.length) return { error: 'nothing was changed: ' + errors.join('; '), errors };
	commit(work);
	await settle();
	return {
		ok: true,
		set: made.map(({ owner, id, node }) => {
			const c = normalizeConstraints(owner.userData?.constraints).find((x) => x.id === id);
			return { ...objectWords(group, owner), ...(c ? describe(c, owner, group) : { id }), ...(node !== owner ? { stored: 'on the model, by part name' } : {}) };
		}),
		...(warnings.length ? { warnings: [...new Set(warnings)] } : {}),
		...(walkNotes.length ? { walk: walkNotes, walkNote: 'What moves the body (a path, wander, a player, physics) sets its speed and keeps it near the ground; the feet are planted by every computer itself.' } : {}),
		note: 'Every peer solves these each frame; one undo step takes the whole call back.'
	};
}

/** @param {any} args @param {any} group */
function remove(args, group) {
	const found = resolveRef(group, args.object);
	if ('error' in found) return found;
	const node = found.node;
	const ids = Array.isArray(args.ids) ? args.ids.map(String) : typeof args.id === 'string' ? [args.id] : [];
	const part = typeof args.part === 'string' ? args.part.trim() : '';
	if (!ids.length && !part && args.all !== true) return { error: 'say which: ids [..] (rig list names them), part (every constraint moving that part) or all: true' };
	/** @type {any} */
	let partNode = null;
	if (part) {
		const p = resolveRef(group, node.uuid, part);
		if ('error' in p) return p;
		partNode = p.node;
	}
	/** @type {Map<string, {owner: any, list: any[]}>} */
	const work = new Map();
	/** @type {any[]} */
	const removed = [];
	for (const { owner, list } of ownersUnder(node, group)) {
		// ownersUnder already scoped `list` to this object and its parts, so `all` drops every entry in it
		const drop = list.filter((c) => (ids.length ? ids.includes(c.id) : partNode ? nodeIn(owner, c.bone) === partNode : true));
		if (!drop.length) continue;
		const locked = lockSkip(owner.uuid, owner);
		if (locked) return { error: 'nothing was removed: ' + locked };
		work.set(owner.uuid, { owner, list: list.filter((c) => !drop.includes(c)) });
		for (const c of drop) removed.push({ ...objectWords(group, owner), id: c.id, kind: toolKind(c), ...(c.bone ? { part: c.bone } : {}) });
	}
	const missing = ids.filter((/** @type {string} */ id) => !removed.some((r) => r.id === id));
	if (!removed.length) return { error: ids.length ? 'no constraint ' + ids.join(', ') + ' on "' + (node.name || node.uuid) + '" or its parts (rig list names them)' : 'nothing to remove: no constraint ' + (part ? 'moves "' + part + '"' : 'on "' + (node.name || node.uuid) + '" or its parts') };
	commit(work);
	return { ok: true, removed, ...(missing.length ? { notFound: missing } : {}), note: 'One undo step puts them back.' };
}

/** @param {any} args @returns {Promise<Record<string, any>>} */
export async function runRig(args) {
	const group = /** @type {any} */ (get(objectsGroup));
	if (!group) return { error: 'the scene is not ready yet' };
	const action = String(args?.action ?? (args?.constraints ? 'set' : '')).trim();
	if (action === 'list') return list(args, group);
	if (action === 'set') return set(args, group);
	if (action === 'remove') return remove(args, group);
	return { error: 'action: list (read), set (add or change) or remove' };
}
