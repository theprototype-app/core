// Ropes that carry a load, and what nodes say to cloth and ropes: what physics.js and the flow tick ask for (in the lazy
// chunk). A load-bearing rope is derived from userData.rope on the peer that steps the simulation; no second record.

import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, sceneRevision } from '../../stores/sceneStore';

/** what a node says while it runs, over the stored settings, never into them
 * @type {Map<string, {go?: boolean, wind?: number, length?: number}>} */
export const driven = new Map();

/** @type {typeof driven} what the nodes said so far this tick */
let said = new Map();
/** Hold Cloth / Rope Length, once per node and object a tick; two on one object: the later says over the earlier
 * @param {string} uuid @param {{go?: boolean, wind?: number, length?: number}} how */
export function driveSoft(uuid, how) {
	/** @type {any} */
	const next = { ...said.get(uuid) };
	if (typeof how.go === 'boolean') next.go = how.go;
	if (Number.isFinite(how.wind)) next.wind = Math.min(5, Math.max(0, /** @type {number} */ (how.wind)));
	if (Number.isFinite(how.length)) next.length = Math.min(200, Math.max(0.05, /** @type {number} */ (how.length)));
	said.set(uuid, next);
}
/** the shared clock of the last flow tick, seconds: cloth moves by it, so everyone's wind agrees */
export const clock = { now: 0 };

/** the end of the flow tick: what no node says any more is the stored setting again @param {number} [time] the shared clock of this tick */
export function settleSoftNodes(time = clock.now) {
	clock.now = time;
	driven.clear();
	for (const [k, v] of said) driven.set(k, v);
	said.clear();
}

/**
 * How far a rope's ends are apart, against its length (1 = taut). From the poses everyone has, so logic agrees.
 * @param {any} group @param {any} object @returns {{pull: number, span: number, length: number} | null}
 */
export function ropePull(group, object) {
	const r = object?.userData?.rope;
	const length = r && (driven.get(object.uuid)?.length ?? r.length);
	if (!r || !(length > 0)) return null;
	const at = [r.a, r.b].map((e) => {
		const holder = e?.uuid ? group?.getObjectByProperty('uuid', e.uuid) : object;
		return holder ? holder.localToWorld(object.position.clone().fromArray(place(e?.at) ? e.at : [0, 0, 0])) : null;
	});
	if (!r.b || !at[0] || !at[1]) return { pull: 0, span: 0, length };
	const span = at[0].distanceTo(at[1]);
	return { pull: Math.min(1, span / length), span, length };
}

/** On Tear node -> how much of its cloth has come apart in this run, 0..1 (tearNodes.js writes it) @type {Map<string, number>} */
export const tornShare = new Map();

/** @param {any} v @returns {v is number[]} */
const place = (v) => Array.isArray(v) && v.length === 3 && v.every((k) => Number.isFinite(k) && Math.abs(k) <= 1e4);

/** the top-level object an end belongs to (only those have bodies) @param {any} object @param {any} group */
function rootOf(object, group) {
	while (object && object.parent !== group) object = object.parent;
	return object ?? null;
}

/** ropes that carry something, in one scene */
const MAX_LOADS = 128;

/**
 * @param {any} group the scene objects @returns {{id: string, key: string, length: number,
 *   ends: {root: string | null, holder: any, at: number[]}[]}[]} root null = fixed to the world where it is
 */
export function ropeLoads(group) {
	/** @type {any[]} */
	const out = [];
	/** @type {Map<string, any> | null} */
	let byUuid = null;
	const named = (/** @type {string} */ uuid) => {
		if (!byUuid) {
			byUuid = new Map();
			group.traverse((/** @type {any} */ o) => void byUuid?.set(o.uuid, o));
		}
		return byUuid.get(uuid) ?? null;
	};
	group?.traverse((/** @type {any} */ o) => {
		const r = o.userData?.rope;
		if (!r || r.load !== true || !place(r.b?.at) || out.length >= MAX_LOADS) return;
		const length = driven.get(o.uuid)?.length ?? r.length;
		if (typeof length !== 'number' || !(length > 0 && length <= 200)) return;
		const ends = [r.a, r.b].map((e) => {
			const holder = e?.uuid ? named(e.uuid) : o;
			return holder && { root: e?.uuid ? (rootOf(holder, group)?.uuid ?? null) : null, holder, at: place(e?.at) ? e.at : [0, 0, 0] };
		});
		// an end that is gone, or a rope from a thing to itself, holds nothing
		if (!ends[0] || !ends[1] || (ends[0].root === ends[1].root)) return;
		out.push({ id: o.uuid, key: JSON.stringify([ends.map((e) => [e.root, e.at]), Math.round(length * 200)]), length, ends });
	});
	return out;
}

/** the joints that hold them, in the world they were made for (never stored or sent)
 * @type {Map<string, {key: string, joint: any}>} */
const joints = new Map();
/** @type {any} */
let jointWorld = null;
/** what an end fixed to the world hangs from @type {any} */
let anchor = null;
let seen = -1;
const _q = new THREE.Quaternion();
/**
 * Before each step of the simulation, on the peer that steps it: a rope tied, untied, let out or wound in.
 * @param {any} world @param {any} RAPIER @param {number} steps @param {(uuid: string) => any} bodyOf @param {(joint: any) => void} dropJoint
 */
export function syncRopeLoads(world, RAPIER, steps, bodyOf, dropJoint) {
	const rev = get(sceneRevision);
	const fresh = jointWorld !== world;
	if (!fresh && rev === seen && !(driven.size && steps % 4 === 0)) return;
	seen = rev;
	if (fresh) {
		joints.clear();
		anchor = null;
		jointWorld = world;
	}
	const loads = ropeLoads(get(objectsGroup));
	const live = new Set(loads.map((l) => l.id));
	for (const [id, r] of joints)
		if (!live.has(id)) {
			dropJoint(r.joint);
			joints.delete(id);
		}
	for (const l of loads) {
		const had = joints.get(l.id);
		if (had?.key === l.key) continue;
		if (had) dropJoint(had.joint);
		joints.delete(l.id);
		const ends = l.ends.map((e) => {
			const body = e.root ? bodyOf(e.root) : (anchor ??= world.createRigidBody(RAPIER.RigidBodyDesc.fixed()));
			if (!body) return null;
			e.holder.updateWorldMatrix(true, false);
			const at = e.holder.localToWorld(new THREE.Vector3().fromArray(e.at));
			const [t, r] = [body.translation(), body.rotation()];
			at.sub(t).applyQuaternion(_q.set(r.x, r.y, r.z, r.w).invert());
			return { body, at };
		});
		if (!ends[0] || !ends[1]) continue;
		joints.set(l.id, { key: l.key, joint: world.createImpulseJoint(RAPIER.JointData.rope(l.length, ends[0].at, ends[1].at), ends[0].body, ends[1].body, true) });
	}
}

// ---- things that break (breaking/: a chunk of its own, loaded the first time a scene has one) ------------------------

/** On Break node -> how much of its thing is out in this run (0..1), and where it was hit @type {Map<string, {share: number, at: number[]}>} */
export const brokenShare = new Map();
/** a broken thing -> the colliders of what still stands (physics.js asks; null = none) and a number that changes with
 * them @type {Map<string, {rev: number, spec: (object: any) => any}>} */
export const standing = new Map();
/** @type {typeof import('../breaking/index.js') | null} */
let breaks = null;
/** @type {Promise<typeof import('../breaking/index.js')> | null} */
let fetching = null;
export function loadBreaking() {
	fetching ??= import('../breaking/index.js').then(
		(m) => (breaks = m),
		(err) => {
			fetching = null;
			throw err;
		}
	);
	return fetching;
}
export const breakNow = () => breaks;
/** @type {any} */
let looked = null;
/** once a frame @param {any} root @param {any} camera @param {number} now ms @param {number} rev the scene's revision */
export function tickBreaking(root, camera, now, rev) {
	if (breaks) return breaks.tickBreaks(root, camera, now);
	if (!root || fetching || looked === rev) return;
	looked = rev;
	if (root.children.some((/** @type {any} */ o) => o.userData.breakable)) loadBreaking().catch((err) => console.warn('[breakable] could not load', err));
}
