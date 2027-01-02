// 102 M7 — the ONE write path for an object's `userData.constraints` (the setFluidFor shape):
// normalize, one `props` undo entry per edit (one per scrub through a gesture), the existing
// `objectparams` message (parameter 'constraints'), a rescan, a poke. Every peer evaluates
// the stack itself from this record and the synced targets; no pose travels.

import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../../stores/sceneStore';
import { peers } from '../../stores/appStore';
import { recordEntry } from '../history';
import { normalizeConstraints, normalizeConstraint, makeConstraint, captureOffset, CONSTRAINT_KINDS } from './constraintCore.js';
import { nodeIn } from './constraintRuntime.js';
import { markConstraintsDirty } from './constraintHub.js'; // the hub loads + forwards to the runtime
import { planWalk } from './walkPreset.js'; // 65 walk (pure: rides this module's chunk)
import { sessionNow } from '../sessionClock';
import { stampServoEdit } from './servoCore.js';

/** @typedef {import('./constraintCore.js').Constraint} Constraint */

/** @param {string} uuid */
function objectOf(uuid) {
	return /** @type {any} */ (get(objectsGroup))?.getObjectByProperty?.('uuid', uuid) ?? null;
}

/** The object's list (normalized copy). @param {string} uuid @returns {Constraint[]} */
export function constraintsOf(uuid) {
	return normalizeConstraints(objectOf(uuid)?.userData?.constraints);
}

/** uuid -> the list before an open gesture (one undo entry per scrub) */
/** @type {Map<string, Constraint[]>} */
const gestures = new Map();
/** @type {Map<string, number>} */
const lastSend = new Map();

/** @param {string} uuid @param {Constraint[]} list */
function send(uuid, list) {
	/** @type {any} */
	const peer = get(peers);
	peer?.send?.({ type: 'objectparams', parameter: 'constraints', uuid, constraints: list.length ? list : null });
	lastSend.set(uuid, performance.now());
}

/**
 * Replace an object's whole list. `record: false` skips the undo entry (the applier, a scrub).
 * 65-servo: a LOCAL edit that changes a servo's goal stamps the move (it starts now, from where the
 * servo stands), so the one record every peer receives carries the whole move; `stamp: false` (the
 * receive side) stores the list as it came.
 * @param {string} uuid @param {any[]} list @param {{record?: boolean, replicate?: boolean, stamp?: boolean}} [opts]
 * @returns {Constraint[] | null} the stored list, null when the object is missing
 */
export function setConstraintsFor(uuid, list, opts = {}) {
	const object = objectOf(uuid);
	if (!object) return null;
	const before = normalizeConstraints(object.userData.constraints);
	let next = normalizeConstraints(list);
	if (opts.stamp !== false && next.some((c) => c.kind === 'servo')) {
		const now = sessionNow();
		next = next.map((c) => (c.kind === 'servo' ? /** @type {Constraint} */ (normalizeConstraint(stampServoEdit(uuid + '|' + c.id, before.find((b) => b.id === c.id && b.kind === 'servo') ?? null, c, now)) ?? c) : c));
	}
	if (next.length) object.userData.constraints = next;
	else delete object.userData.constraints;
	markConstraintsDirty();
	const inGesture = gestures.has(uuid);
	if (opts.record !== false && !inGesture) recordEntry({ kind: 'props', uuid, before: { constraints: before.length ? before : null }, after: { constraints: next.length ? next : null } });
	if (opts.replicate !== false) {
		// a scrub sends at most every 100 ms; the gesture's end sends the final list
		if (!inGesture || performance.now() - (lastSend.get(uuid) ?? 0) >= 100) send(uuid, next);
	}
	pokeScene();
	return next;
}

/**
 * Every place in one constraint that names a bone of the model `uuid`. @param {Constraint} c @param {string} uuid
 * @param {boolean} own the constraint is the model's own @returns {{at: string, o: any, k: string}[]}
 */
function boneNames(c, uuid, own) {
	const out = [];
	if (own) {
		out.push({ at: 'bone', o: c, k: 'bone' });
		if (c.kind === 'walk') {
			out.push({ at: 'hull', o: c, k: 'hull' });
			c.legs.forEach((/** @type {any} */ leg, /** @type {number} */ i) => out.push({ at: 'leg' + i, o: leg, k: 'foot' }));
		}
	}
	for (const at of ['target', 'pole', 'end']) if (c[at]?.uuid === uuid) out.push({ at, o: c[at], k: 'bone' });
	return out;
}

/**
 * A bone of a model was renamed or deleted: the constraints follow. No undo entry and no message for the model's own list:
 * the rig edit that calls this holds both (its file carries the list); another object's list is sent as any edit of it.
 *   {rename: [from, to]}  every constraint, here and on other objects, that names it; `only` = just these places
 *   {drop: bone}          the model's constraints that move it go. One that aims at it stays, and works again after an undo
 *   {add: [{i, c}]}       they come back in their places
 * @param {string} uuid the model @param {any} step @returns {any} the step that takes it back
 */
export function followBone(uuid, step) {
	const mine = constraintsOf(uuid);
	const store = (/** @type {string} */ id, /** @type {Constraint[]} */ list) => setConstraintsFor(id, list, { record: false, replicate: id !== uuid, stamp: false });
	if (step.drop) {
		const add = mine.map((c, i) => ({ i, c })).filter(({ c }) => c.bone === step.drop);
		if (add.length) store(uuid, mine.filter((c) => c.bone !== step.drop));
		return { add };
	}
	if (step.add) {
		const list = [...mine];
		for (const { i, c } of step.add) if (!list.some((x) => x.id === c.id)) list.splice(i, 0, c);
		if (step.add.length) store(uuid, list);
		return null;
	}
	const [from, to] = step.rename;
	/** @type {string[]} */
	const only = [];
	/** @type {any[]} */
	const owners = [];
	/** @type {any} */ (get(objectsGroup))?.traverse((/** @type {any} */ o) => o.userData?.constraints && owners.push(o));
	for (const o of owners) {
		const list = structuredClone(constraintsOf(o.uuid));
		let changed = false;
		for (const c of list)
			for (const name of boneNames(c, uuid, o.uuid === uuid)) {
				const key = o.uuid + '|' + c.id + '|' + name.at;
				if (name.o[name.k] !== from || (step.only && !step.only.includes(key))) continue;
				name.o[name.k] = to;
				only.push(key);
				changed = true;
			}
		if (changed) store(o.uuid, list);
	}
	return { rename: [to, from], only };
}

/** Open a scrub (a weight slider drag): edits inside it are ONE undo entry. @param {string} uuid */
export function beginConstraintGesture(uuid) {
	if (!gestures.has(uuid)) gestures.set(uuid, constraintsOf(uuid));
}

/** Close a scrub: one undo entry, one final message. @param {string} uuid */
export function endConstraintGesture(uuid) {
	const before = gestures.get(uuid);
	if (!before) return;
	gestures.delete(uuid);
	const after = constraintsOf(uuid);
	if (JSON.stringify(before) === JSON.stringify(after)) return;
	recordEntry({ kind: 'props', uuid, before: { constraints: before.length ? before : null }, after: { constraints: after.length ? after : null } });
	send(uuid, after);
}

/**
 * Add one constraint (at the end of the stack). A copy constraint made in "parent" mode captures
 * its offset now, so the object stays where it is and then follows.
 * @param {string} uuid @param {string} kind @param {Partial<Constraint> & {parent?: boolean}} [fields]
 * @returns {Constraint | null}
 */
export function addConstraint(uuid, kind, fields = {}) {
	if (!CONSTRAINT_KINDS.includes(kind)) return null;
	const list = constraintsOf(uuid);
	if (list.length >= 16) return null;
	const base = /** @type {any} */ (makeConstraint(kind, new Set(list.map((c) => c.id))));
	const { parent, ...rest } = /** @type {any} */ (fields);
	let c = normalizeConstraint({ ...base, ...rest, id: base.id, kind });
	if (!c) return null;
	if ((kind === 'copy' || kind === 'follow') && parent && c.target) c = withOffset(uuid, c) ?? c;
	const stored = setConstraintsFor(uuid, [...list, c]);
	return stored?.find((x) => x.id === c.id) ?? null;
}

/** @param {string} uuid @param {Constraint} c @returns {Constraint | null} */
function withOffset(uuid, c) {
	const object = objectOf(uuid);
	const group = /** @type {any} */ (get(objectsGroup));
	if (!object || !c.target) return null;
	const owner = nodeIn(object, c.bone);
	const t = group?.getObjectByProperty?.('uuid', c.target.uuid);
	const tn = t ? nodeIn(t, c.target.bone ?? '') : null;
	if (!owner || !tn) return null;
	group.updateMatrixWorld(true);
	return normalizeConstraint({ ...c, offset: captureOffset(owner, tn, c.world === true) });
}

/** Patch one entry. @param {string} uuid @param {string} id @param {Record<string, any>} patch */
export function updateConstraint(uuid, id, patch) {
	const list = constraintsOf(uuid);
	const i = list.findIndex((c) => c.id === id);
	if (i < 0) return null;
	const next = [...list];
	next[i] = /** @type {Constraint} */ (normalizeConstraint({ ...list[i], ...patch, id, kind: list[i].kind }) ?? list[i]);
	return setConstraintsFor(uuid, next);
}

/** "Parent" with the offset taken now (or cleared: a plain copy). @param {string} uuid @param {string} id @param {boolean} on */
export function setParentOffset(uuid, id, on) {
	const c = constraintsOf(uuid).find((x) => x.id === id);
	if (!c || (c.kind !== 'copy' && c.kind !== 'follow')) return null; // 96 R6: a damped follow keeps an offset too
	if (!on) return updateConstraint(uuid, id, { offset: null });
	const withO = withOffset(uuid, { ...c, offset: null });
	return withO ? updateConstraint(uuid, id, { offset: withO.offset }) : null;
}

/** @param {string} uuid @param {string} id */
export function removeConstraint(uuid, id) {
	return setConstraintsFor(
		uuid,
		constraintsOf(uuid).filter((c) => c.id !== id)
	);
}

/** Move an entry up (-1) or down (+1) the stack (the evaluation order). @param {string} uuid @param {string} id @param {number} dir */
export function moveConstraint(uuid, id, dir) {
	const list = constraintsOf(uuid);
	const i = list.findIndex((c) => c.id === id);
	const j = i + Math.sign(dir);
	if (i < 0 || j < 0 || j >= list.length) return null;
	const next = [...list];
	[next[i], next[j]] = [next[j], next[i]];
	return setConstraintsFor(uuid, next);
}

/** The receive side (objectparams 'constraints'): normalized, never recorded, never re-sent. @param {string} uuid @param {any} list */
export function applyRemoteConstraints(uuid, list) {
	return setConstraintsFor(uuid, Array.isArray(list) ? list : [], { record: false, replicate: false, stamp: false });
}

/**
 * 65 "Make it walk" on a body: find its legs in the rest pose (walkPreset.planWalk) and write the walk first in its
 * stack plus one IK per leg, as one edit (one undo step, one message).
 * @param {string} uuid @param {{ik?: 'auto' | 'ik2' | 'ikchain', reset?: boolean, feel?: Record<string, any>}} [opts]
 * @returns {{ok: true, walk: any, legs: import('./walkPreset.js').FoundLeg[], hull: string, added: number} | {error: string}}
 */
export function makeItWalk(uuid, opts = {}) {
	const body = objectOf(uuid);
	if (!body) return { error: 'no such object' };
	const plan = planWalk(body, normalizeConstraints(body.userData?.constraints), opts);
	if ('error' in plan) return plan;
	const stored = setConstraintsFor(uuid, plan.next);
	if (!stored) return { error: 'no such object' };
	return { ok: true, walk: stored.find((c) => c.id === plan.walkId), legs: plan.legs, hull: plan.hull, added: plan.added };
}
