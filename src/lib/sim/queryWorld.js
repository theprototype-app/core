// mac-play-walls-guest — THE PLAYER'S QUERY WORLD: walls for a peer that does not step the simulation.
//
// A level's walls are colliders of the world the STEPPING peer (the physics initiator) holds, and before this
// every other peer had no world at all: a guest who pressed Play in a shared game walked on the flat ground
// plane through every wall, gate and step (measured: tests/e2e/play-walls-guest, the host in Play, the guest
// walking at a 1.5 m wall ends 4 m behind it). Every peer in Play that does not step keeps one of these for its
// own player instead:
//   - the level's FIXED colliders, built locally from the scene (every peer has the scene already) with the
//     same collider spec the stepping world uses (colliderSpec -> colliderDescsFor);
//   - every body another peer SIMULATES (and every flow-animated platform) as a KINEMATIC COPY that follows the
//     object's replicated pose each frame;
//   - the ground slab(s), and the scatter's rocks.
// It is STEPPED FOR QUERIES ONLY: no gravity, no dynamic body, no event queue, nothing written back, nothing
// sent. The simulation's owner is unchanged and nothing new goes on the wire. The walker's capsule, the
// built-in flier and a pack door's moving leaf are created into it exactly as into a stepping world.
//
// This file is the BUILDER, a leaf (THREE + two leaves): physics.js owns the lifecycle and hands it rows
// (an object, its collider spec, its groups, whether it moves) — the scene walk and the params live there.

import * as THREE from 'three';
import { colliderDescsFor } from '../colliderDescs';

/**
 * @typedef {{uuid: string, object: any, key: string, spec: any, groups: number, moving: boolean}} QueryRow
 *   `spec` may be a function: it is called only when the row has to be (re)built (a collider spec walks meshes)
 * @typedef {{key: string, body: any, moving: boolean, object: any, buildPos: THREE.Vector3, buildQuatInv: THREE.Quaternion, colliders: number}} QueryEntry
 * @typedef {{RAPIER: any, world: any, rows: Map<string, QueryEntry>, ground: {key: string | null, colliders: any[]},
 *   extra: Map<string, {key: any, body: any, count: number}>, steps: number, builds: number, stepMs: number, syncMs: number}} QueryWorld
 */

/** @param {any} RAPIER @returns {QueryWorld} */
export function createQueryWorld(RAPIER) {
	return {
		RAPIER,
		world: new RAPIER.World({ x: 0, y: 0, z: 0 }),
		rows: new Map(),
		ground: { key: null, colliders: [] },
		extra: new Map(),
		steps: 0,
		builds: 0,
		stepMs: 0,
		syncMs: 0
	};
}

/** @param {QueryWorld} qw @param {QueryEntry} entry */
function dropEntry(qw, entry) {
	if (!entry.body) return;
	try {
		qw.world.removeRigidBody(entry.body);
	} catch {}
}

/**
 * One object's body: fixed at the world origin with world-space colliders (the player-sensor convention: the
 * objects group sits at the origin), or a kinematic body that starts at the origin and is moved by the object's
 * change of pose since the build (followMoving).
 * @param {QueryWorld} qw @param {QueryRow} row @returns {QueryEntry | null}
 */
function buildEntry(qw, row) {
	const { RAPIER, world } = qw;
	const { object } = row;
	const spec = typeof row.spec === 'function' ? row.spec() : row.spec;
	const descs = spec
		? colliderDescsFor(RAPIER, spec, {
				origin: object.position.clone(),
				center: spec.center.clone(),
				relQuat: spec.quat.clone()
			})
		: [];
	// nothing to collide with (a light, an empty): remembered under its key, so it is not measured again
	if (!descs.length)
		return {
			key: row.key,
			body: null,
			moving: false,
			object,
			buildPos: new THREE.Vector3(),
			buildQuatInv: new THREE.Quaternion(),
			colliders: 0
		};
	const body = world.createRigidBody(
		row.moving ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.fixed()
	);
	let colliders = 0;
	for (const desc of descs) {
		desc.setCollisionGroups(row.groups);
		world.createCollider(desc, body);
		colliders++;
	}
	qw.builds++;
	return {
		key: row.key,
		body,
		moving: row.moving,
		object,
		buildPos: object.position.clone(),
		buildQuatInv: object.quaternion.clone().invert(),
		colliders
	};
}

/**
 * Make the world hold exactly these rows: a new or changed row (its key moved) is built, a row gone from the
 * list is removed, an unchanged one is left alone.
 * @param {QueryWorld} qw @param {QueryRow[]} rows
 */
export function syncRows(qw, rows) {
	/** @type {Set<string>} */
	const live = new Set();
	for (const row of rows) {
		live.add(row.uuid);
		const had = qw.rows.get(row.uuid);
		if (had && had.key === row.key && had.object === row.object) continue;
		if (had) dropEntry(qw, had);
		qw.rows.delete(row.uuid);
		try {
			const made = buildEntry(qw, row);
			if (made) qw.rows.set(row.uuid, made);
		} catch (error) {
			console.log('query world collider failed', error);
		}
	}
	for (const [uuid, entry] of [...qw.rows]) {
		if (live.has(uuid)) continue;
		dropEntry(qw, entry);
		qw.rows.delete(uuid);
	}
}

const _q = new THREE.Quaternion();
const _t = new THREE.Vector3();
/**
 * The kinematic copies follow their objects (a body another peer simulates arrives as replicated moves, a
 * flow-animated platform is posed by this peer's own flow tick). The body carries the object's change of pose
 * since its colliders were built: rotation q = now * build^-1, translation = now - q * build.
 * @param {QueryWorld} qw @returns {number} the bodies moved
 */
export function followMoving(qw) {
	let moved = 0;
	for (const entry of qw.rows.values()) {
		if (!entry.moving || !entry.body) continue;
		const o = entry.object;
		_q.copy(o.quaternion).multiply(entry.buildQuatInv);
		_t.copy(entry.buildPos).applyQuaternion(_q);
		_t.subVectors(o.position, _t);
		const at = entry.body.translation();
		const r = entry.body.rotation();
		if (
			Math.abs(at.x - _t.x) + Math.abs(at.y - _t.y) + Math.abs(at.z - _t.z) < 1e-6 &&
			Math.abs(r.x - _q.x) + Math.abs(r.y - _q.y) + Math.abs(r.z - _q.z) + Math.abs(r.w - _q.w) <
				1e-7
		)
			continue;
		try {
			entry.body.setNextKinematicTranslation(_t);
			entry.body.setNextKinematicRotation(_q);
			// the walker queries between steps: teleport too, so this frame's sweep sees the body where it is drawn
			entry.body.setTranslation(_t, true);
			entry.body.setRotation(_q, true);
			moved++;
		} catch {}
	}
	return moved;
}

/**
 * The ground: one fixed cuboid per slab (the stepping world's buildGround shape), rebuilt when its key moves.
 * @param {QueryWorld} qw @param {string} key @param {{cx: number, cz: number, hx: number, hz: number, top: number}[]} slabs @param {number} thick
 */
export function setGround(qw, key, slabs, thick) {
	if (qw.ground.key === key) return;
	for (const c of qw.ground.colliders) {
		try {
			qw.world.removeCollider(c, false);
		} catch {}
	}
	qw.ground = { key, colliders: [] };
	for (const slab of slabs) {
		const desc = qw.RAPIER.ColliderDesc.cuboid(slab.hx, thick / 2, slab.hz).setTranslation(
			slab.cx,
			slab.top - thick / 2,
			slab.cz
		);
		qw.ground.colliders.push(qw.world.createCollider(desc));
	}
}

/**
 * A set of extra fixed colliders keyed by owner (the scatter's rocks: one body per scattered terrain, its descs
 * already in world space). `descs` null removes it.
 * @param {QueryWorld} qw @param {string} id @param {any} key @param {any[] | null} descs @param {number} groups
 */
export function setExtra(qw, id, key, descs, groups) {
	const had = qw.extra.get(id);
	if (had && had.key === key && descs) return;
	if (had) {
		try {
			qw.world.removeRigidBody(had.body);
		} catch {}
		qw.extra.delete(id);
	}
	if (!descs || !descs.length) return;
	const body = qw.world.createRigidBody(qw.RAPIER.RigidBodyDesc.fixed());
	for (const desc of descs) {
		desc.setCollisionGroups(groups);
		qw.world.createCollider(desc, body);
	}
	qw.extra.set(id, { key, body, count: descs.length });
}

/** forget every extra set not named here @param {QueryWorld} qw @param {Set<string>} live */
export function pruneExtra(qw, live) {
	for (const id of [...qw.extra.keys()]) if (!live.has(id)) setExtra(qw, id, null, null, 0);
}

/**
 * One step FOR QUERIES: a world's colliders reach its scene queries on a step, so a new or rebuilt collider is
 * not seen by the walker's sweep until this runs. No gravity and no dynamic body, so it solves nothing.
 * @param {QueryWorld} qw @param {number} dt
 */
export function stepQueryWorld(qw, dt) {
	const t0 = performance.now();
	qw.world.timestep = Math.max(1 / 240, Math.min(dt, 0.1));
	qw.world.step();
	qw.steps++;
	const ms = performance.now() - t0;
	qw.stepMs = qw.stepMs ? qw.stepMs * 0.9 + ms * 0.1 : ms;
}

/** @param {QueryWorld} qw */
export function freeQueryWorld(qw) {
	try {
		qw.world.free();
	} catch {}
	qw.rows.clear();
	qw.extra.clear();
	qw.ground = { key: null, colliders: [] };
}

/** what the debug view and the cost measurement read @param {QueryWorld | null} qw */
export function queryWorldStats(qw) {
	if (!qw) return null;
	let fixed = 0;
	let moving = 0;
	let colliders = qw.ground.colliders.length;
	for (const e of qw.rows.values()) {
		if (!e.body) continue;
		if (e.moving) moving++;
		else fixed++;
		colliders += e.colliders;
	}
	for (const e of qw.extra.values()) colliders += e.count;
	return {
		fixed,
		moving,
		colliders,
		bodies: qw.world.bodies?.len?.() ?? null,
		worldColliders: qw.world.colliders?.len?.() ?? null,
		steps: qw.steps,
		builds: qw.builds,
		stepMs: Math.round(qw.stepMs * 1000) / 1000,
		syncMs: Math.round(qw.syncMs * 1000) / 1000
	};
}
