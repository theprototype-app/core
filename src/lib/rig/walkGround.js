// 65 WALK — THE GROUND UNDER A FOOT, in three tiers (the walker's own order: charController's capsule, the raster, the
// plane):
//   1. rapier: while a simulation runs here, a ray in the physics world (`castRayAndGetNormal`), skipping sensors and
//      every walker's own colliders (physics.js `colliderOwnerOf`); what it hit is the object a planted foot rides;
//   2. the scene's meshes: a three ray, but only against the meshes whose world box covers the foot's column, found
//      through a grid on the ground plane (2 m cells), so a probe costs the same with 10 meshes or 1,000. A mesh that
//      moves (a platform) is re-boxed when its matrix changes, checked once a frame;
//   3. the ground plane's height (Scene settings > Physics > Ground), else 0.
// Walkers themselves are never ground (one bug's legs under another's feet would make both stumble).
// Nothing here sends, nothing here writes the scene.

import { get } from 'svelte/store';
import * as THREE from 'three';
import { scenePhysicsGround } from '../scenePhysics';

const CELL = 2;
/** a mesh covering more cells than this is tested for every probe (a floor, a terrain) */
const BIG_CELLS = 64;

/** @typedef {{mesh: THREE.Mesh, box: THREE.Box3, m: Float32Array, cells: string[], big: boolean}} GroundEntry */

/** @type {GroundEntry[]} */
let entries = [];
/** @type {Map<string, GroundEntry[]>} */
let grid = new Map();
/** @type {GroundEntry[]} */
let big = [];
/** the walkers' root uuids (never ground) */
let walkers = new Set();
/** top-level objects by uuid (what a rapier hit rides) */
/** @type {Map<string, THREE.Object3D>} */
let byUuid = new Map();
let frame = 0;
let checkedFrame = -1;
const ray = new THREE.Raycaster();
const DOWN = new THREE.Vector3(0, -1, 0);
const _n = new THREE.Vector3();
const _m3 = new THREE.Matrix3();
/** @type {THREE.Mesh[]} */
const candidates = [];

/** cost rows: rays cast, meshes ray-tested, rapier casts */
export const groundStats = { rays: 0, tested: 0, rapier: 0, entries: 0, big: 0 };

/** the index is rebuilt on the walk runtime's rescan; until then the old one answers (at most a second old) */
export function markGroundDirty() {}

/** @param {number} v */
const cellOf = (v) => Math.floor(v / CELL);

/** @param {GroundEntry} e */
function unindex(e) {
	for (const k of e.cells) {
		const list = grid.get(k);
		if (!list) continue;
		const i = list.indexOf(e);
		if (i >= 0) list.splice(i, 1);
		if (!list.length) grid.delete(k);
	}
	e.cells = [];
	if (e.big) {
		const i = big.indexOf(e);
		if (i >= 0) big.splice(i, 1);
		e.big = false;
	}
}

/** box a mesh in the world and put it in its cells @param {GroundEntry} e */
function index(e) {
	const g = e.mesh.geometry;
	if (!g) return;
	if (!g.boundingBox) g.computeBoundingBox();
	e.box.copy(/** @type {THREE.Box3} */ (g.boundingBox)).applyMatrix4(e.mesh.matrixWorld);
	e.m.set(e.mesh.matrixWorld.elements);
	if (e.box.isEmpty()) return;
	const x0 = cellOf(e.box.min.x), x1 = cellOf(e.box.max.x), z0 = cellOf(e.box.min.z), z1 = cellOf(e.box.max.z);
	if ((x1 - x0 + 1) * (z1 - z0 + 1) > BIG_CELLS) {
		e.big = true;
		big.push(e);
		return;
	}
	for (let x = x0; x <= x1; x++)
		for (let z = z0; z <= z1; z++) {
			const k = x + ',' + z;
			e.cells.push(k);
			const list = grid.get(k);
			if (list) list.push(e);
			else grid.set(k, [e]);
		}
}

/** @param {any} n */
const isHelper = (n) => !!n?.userData?.isHelper || n?.name === 'constraint-helper';

/**
 * Rebuild the index (the walk runtime's rescan, once a second or after a change).
 * @param {any} group @param {Set<THREE.Object3D>} roots the walkers
 */
export function rebuildGround(group, roots) {
	entries = [];
	grid = new Map();
	big = [];
	walkers = new Set([...roots].map((r) => r.uuid));
	byUuid = new Map();
	for (const o of group?.children ?? []) byUuid.set(o.uuid, o);
	group?.updateMatrixWorld?.(true);
	group?.traverse?.((/** @type {any} */ o) => {
		if (!o.isMesh || !o.visible || isHelper(o) || o.isSkinnedMesh || o.isInstancedMesh) return;
		for (let p = o; p && p !== group; p = p.parent) if (roots.has(p) || isHelper(p) || p.visible === false) return;
		/** @type {GroundEntry} */
		const e = { mesh: o, box: new THREE.Box3(), m: new Float32Array(16), cells: [], big: false };
		index(e);
		entries.push(e);
	});
	groundStats.entries = entries.length;
	groundStats.big = big.length;
	checkedFrame = frame;
}

/** once a frame: re-box the meshes that moved */
export function beginGroundFrame() {
	frame++;
}

function refreshMoved() {
	if (checkedFrame === frame) return;
	checkedFrame = frame;
	for (const e of entries) {
		const w = e.mesh.matrixWorld.elements;
		let same = true;
		for (let i = 0; i < 16; i++)
			if (w[i] !== e.m[i]) {
				same = false;
				break;
			}
		if (same) continue;
		unindex(e);
		index(e);
	}
}

/** @type {any} */
let physicsRef = null;
let physicsPrimed = false;
/** the live rapier world (primed lazily: a walk with no simulation never loads physics) */
function physicsNow() {
	if (!physicsPrimed) {
		physicsPrimed = true;
		import('../physics')
			.then((m) => (physicsRef = m))
			.catch(() => {});
	}
	try {
		const rt = physicsRef?.physicsRuntime?.() ?? null;
		return rt && rt.steps > 0 ? rt : null;
	} catch {
		return null;
	}
}

/** @typedef {{y: number, on: THREE.Object3D | null, normal: THREE.Vector3, tier: 'rapier' | 'mesh' | 'plane'}} GroundHit */

/** @param {THREE.Vector3} from @param {number} depth @returns {GroundHit | null} */
function rapierProbe(from, depth) {
	const rt = physicsNow();
	if (!rt) return null;
	const { world, RAPIER } = rt;
	groundStats.rapier++;
	const r = new RAPIER.Ray({ x: from.x, y: from.y, z: from.z }, { x: 0, y: -1, z: 0 });
	const pred = (/** @type {any} */ c) => {
		const o = physicsRef.colliderOwnerOf?.(c.handle);
		return !o || (!o.sensor && !walkers.has(o.uuid));
	};
	const hit = world.castRayAndGetNormal(r, depth, true, RAPIER.QueryFilterFlags?.EXCLUDE_SENSORS, undefined, undefined, undefined, pred);
	if (!hit) return null;
	const owner = physicsRef.colliderOwnerOf?.(hit.collider.handle);
	return { y: from.y - hit.timeOfImpact, on: owner ? byUuid.get(owner.uuid) ?? null : null, normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z), tier: 'rapier' };
}

/** @param {THREE.Vector3} from @param {number} depth @returns {GroundHit | null} */
function meshProbe(from, depth) {
	refreshMoved();
	candidates.length = 0;
	const bottom = from.y - depth;
	const take = (/** @type {GroundEntry} */ e) => {
		const b = e.box;
		if (from.x < b.min.x || from.x > b.max.x || from.z < b.min.z || from.z > b.max.z || b.min.y > from.y || b.max.y < bottom) return;
		if (!e.mesh.parent || !e.mesh.visible) return;
		candidates.push(e.mesh);
	};
	const list = grid.get(cellOf(from.x) + ',' + cellOf(from.z));
	if (list) for (const e of list) take(e);
	for (const e of big) take(e);
	if (!candidates.length) return null;
	groundStats.tested += candidates.length;
	ray.set(from, DOWN);
	ray.far = depth;
	/** @type {any} */ (ray).firstHitOnly = candidates.length === 1;
	const hits = ray.intersectObjects(candidates, false);
	const h = hits[0];
	if (!h) return null;
	const normal = h.face ? _n.copy(h.face.normal).applyMatrix3(_m3.getNormalMatrix(h.object.matrixWorld)).normalize().clone() : new THREE.Vector3(0, 1, 0);
	if (normal.y < 0) normal.negate(); // a back face (an open mesh seen from inside)
	// a planted foot rides the mesh it stands on (its matrix moves with every parent)
	return { y: h.point.y, on: h.object, normal, tier: 'mesh' };
}

/**
 * The ground under a world point: the highest surface below `from` within `depth`.
 * @param {THREE.Vector3} from @param {number} depth @param {{physicsRunning?: boolean}} [opts]
 * @returns {GroundHit}
 */
export function probeGround(from, depth, opts = {}) {
	groundStats.rays++;
	const hit = (opts.physicsRunning ? rapierProbe(from, depth) : null) ?? meshProbe(from, depth);
	if (hit) return hit;
	const gp = /** @type {any} */ (get(scenePhysicsGround));
	return { y: gp?.enabled ? Number(gp.height ?? 0) || 0 : 0, on: null, normal: new THREE.Vector3(0, 1, 0), tier: 'plane' };
}

/** debug / tests: the index */
export function groundIndexState() {
	return { entries: entries.length, cells: grid.size, big: big.length, walkers: walkers.size };
}

export function resetGroundForTest() {
	entries = [];
	grid = new Map();
	big = [];
	walkers = new Set();
	byUuid = new Map();
	groundStats.rays = groundStats.tested = groundStats.rapier = 0;
}
