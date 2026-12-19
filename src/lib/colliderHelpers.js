// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { writable, get } from 'svelte/store';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { globalScene, objectsGroup } from '../stores/sceneStore';
import { colliderSpecOf } from './colliderSpec';
import { wireframeActive } from './viewMode';
import { scenePhysicsGround } from './scenePhysics';
import { safeStorage } from './safeStorage';
import { helpersHidden } from './helperLayer';

// CL-A A7: collider visualization (the lightHelpers pattern). Per tracked
// object a wireframe built FROM colliderSpecOf — the SAME spec physics
// consumes, so what you see is what rapier gets. Proxies live at the SCENE
// ROOT (never in objectsGroup) so they stay out of GLTF saves and peer sync;
// they follow the object per frame from Scene's useTask.

/** global toggle (scene ▸ View), LOCAL pref, default OFF */
export const showColliders = writable(
	typeof localStorage !== 'undefined' && safeStorage.getItem('showColliders') === 'true'
);
/** per-object opt-in (Inspector ▸ Physics "Show collider") — session-local,
 * NOT persisted or replicated. @type {import('svelte/store').Writable<Set<string>>} */
export const colliderVizObjects = writable(new Set());

/** @type {Map<string, {object: any, group: any, key: string, localCenter: any}>} */
const entries = new Map();
/** @type {any} */ let proxyRoot = null;
/** B4: the scene ground plane's own proxy — the ground IS a collider, so this is
 * where it is shown. Deliberately NOT drawn by moving Grid.svelte: grid settings
 * are LOCAL prefs while the ground is SHARED scene state, and coupling them
 * would make one peer's grid pref look like scene data. @type {any} */
let groundProxy = null;
let started = false;

const COLLIDER_COLOR = 0x22c55e; // green
const SENSOR_COLOR = 0xf59e0b; // amber

/** @param {number} color */
function lineMaterial(color) {
	return new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 });
}

/** the line geometry of one primitive collider (mirrors physics.shapeDesc) @param {string} kind @param {any} he */
function primitiveLines(kind, he) {
	if (kind === 'sphere')
		return new THREE.WireframeGeometry(new THREE.SphereGeometry(Math.max(he.x, he.y, he.z), 12, 8));
	if (kind === 'capsule') {
		const radius = Math.max(he.x, he.z, 0.02);
		const half = Math.max(he.y - radius, 0.01);
		return new THREE.WireframeGeometry(new THREE.CapsuleGeometry(radius, half * 2, 4, 8));
	}
	const r = Math.max(he.x, he.z, 0.02);
	if (kind === 'cylinder') return new THREE.EdgesGeometry(new THREE.CylinderGeometry(r, r, he.y * 2, 16));
	if (kind === 'cone') return new THREE.EdgesGeometry(new THREE.ConeGeometry(r, he.y * 2, 16));
	return new THREE.EdgesGeometry(new THREE.BoxGeometry(he.x * 2, he.y * 2, he.z * 2));
}

/**
 * Wireframe group for one object's collider spec. Geometry mirrors
 * physics.shapeDesc: sphere = max extent, capsule/cylinder along local Y,
 * hull/custom = one convex piece each.
 * @param {any} spec @param {boolean} sensor @returns {any}
 */
function buildWireframe(spec, sensor) {
	const group = new THREE.Group();
	group.name = 'collider-proxy';
	const material = lineMaterial(sensor ? SENSOR_COLOR : COLLIDER_COLOR);
	const he = spec.halfExtents;
	/** @type {any[]} */
	const geometries = [];
	if (spec.pieces) {
		for (const piece of spec.pieces) {
			if (piece.prim) {
				// a per-part collider's primitive, at its own place and turn in the piece frame
				const part = primitiveLines(piece.prim.kind, piece.prim.he);
				part.applyMatrix4(
					new THREE.Matrix4().compose(
						new THREE.Vector3().fromArray(piece.prim.pos),
						new THREE.Quaternion().fromArray(piece.prim.quat),
						new THREE.Vector3(1, 1, 1)
					)
				);
				geometries.push(part);
				continue;
			}
			if (piece.indices) {
				// 36 X2: the exact mesh IS the collider — draw its feature edges (a
				// 20° crease threshold keeps a tessellated bowl readable)
				const mesh = new THREE.BufferGeometry();
				mesh.setAttribute('position', new THREE.BufferAttribute(piece.verts, 3));
				mesh.setIndex(new THREE.BufferAttribute(piece.indices, 1));
				geometries.push(new THREE.EdgesGeometry(mesh, 20));
				mesh.dispose();
				continue;
			}
			const points = [];
			for (let i = 0; i < piece.verts.length; i += 3)
				points.push(new THREE.Vector3(piece.verts[i], piece.verts[i + 1], piece.verts[i + 2]));
			try {
				geometries.push(new THREE.EdgesGeometry(new ConvexGeometry(points)));
			} catch {
				// degenerate piece (coplanar verts): skip its wireframe
			}
		}
	} else geometries.push(primitiveLines(spec.kind, he));
	geometries.forEach((geometry) => {
		const lines = new THREE.LineSegments(geometry, material);
		lines.raycast = () => {}; // decorative — never a pick target (the D8 rule)
		group.add(lines);
	});
	return group;
}

/** change-detection key: rebuild the wireframe only when the SHAPE changed.
 * Pieces carry a content CHECKSUM (mirrors physics' shapeKeyOf) — a
 * count-preserving edit (the Move gizmo / vertex drag in the collider session)
 * must still rebuild, or the viz silently diverges from what rapier gets.
 * @param {any} object @param {any} spec @param {boolean} sensor */
function keyOf(object, spec, sensor) {
	const r = (/** @type {number} */ v) => Math.round(v * 1000);
	return [
		spec.kind,
		r(spec.halfExtents.x),
		r(spec.halfExtents.y),
		r(spec.halfExtents.z),
		spec.pieces
			? spec.pieces
					.map(
						(/** @type {any} */ p) =>
							p.verts.length + ':' + p.verts.reduce((/** @type {number} */ a, /** @type {number} */ b) => a + b, 0).toFixed(2)
					)
					.join(',')
			: '',
		Array.isArray(object.userData?.physics?.colliderVerts)
			? object.userData.physics.colliderVerts.length
			: 0,
		sensor ? 's' : ''
	].join('|');
}

/** the uuids we should be showing right now */
function trackedUuids() {
	const group = get(objectsGroup);
	if (!group) return new Set();
	const set = new Set(get(colliderVizObjects));
	if (get(showColliders)) {
		group.children.forEach((/** @type {any} */ object) => {
			// everything that would participate with a real shape: userData.physics
			// (fun primitives get it at creation) — scenery without it still gets a
			// box at sim time, but drawing EVERY object is noise, not signal
			if (object.userData?.physics) set.add(object.uuid);
		});
	}
	return set;
}

/** @param {string} uuid @param {any} entry */
function disposeEntry(uuid, entry) {
	proxyRoot?.remove(entry.group);
	entry.group.children.forEach((/** @type {any} */ lines) => {
		lines.geometry.dispose();
		lines.material.dispose();
	});
	entries.delete(uuid);
}

/** B4: a translucent quad + outline at the ground height, rebuilt on change. */
function syncGround() {
	if (!proxyRoot) return;
	const cfg = get(scenePhysicsGround);
	const wanted = get(showColliders) && cfg.enabled;
	if (groundProxy && (!wanted || groundProxy.userData.groundHeight !== cfg.height)) {
		proxyRoot.remove(groundProxy);
		groundProxy.children.forEach((/** @type {any} */ child) => {
			child.geometry.dispose();
			child.material.dispose();
		});
		groundProxy = null;
	}
	if (!wanted || groundProxy) return;
	const group = new THREE.Group();
	group.name = 'collider-ground';
	// 40 m of it, not the collider's real 1000 m: this is an affordance for
	// "the floor is here", and a kilometre-wide translucent sheet is a fog bank
	const size = 40;
	const plane = new THREE.Mesh(
		new THREE.PlaneGeometry(size, size),
		new THREE.MeshBasicMaterial({
			color: COLLIDER_COLOR,
			transparent: true,
			opacity: 0.08,
			side: THREE.DoubleSide,
			// depthWrite stays TRUE (the documented postprocessing trap): the AO and
			// outline passes read the depth buffer, so a non-depth-writing surface gets
			// the shading of whatever is behind it painted across its face. The low
			// opacity is what keeps it out of the way instead.
			depthWrite: true
		})
	);
	plane.rotation.x = -Math.PI / 2;
	const outline = new THREE.LineSegments(
		new THREE.EdgesGeometry(new THREE.PlaneGeometry(size, size)),
		lineMaterial(COLLIDER_COLOR)
	);
	outline.rotation.x = -Math.PI / 2;
	group.add(plane, outline);
	group.position.y = cfg.height ?? 0;
	group.userData.groundHeight = cfg.height;
	proxyRoot.add(group);
	groundProxy = group;
}

function sync() {
	const scene = get(globalScene);
	const group = get(objectsGroup);
	if (!scene || !group) return;
	if (!proxyRoot) {
		proxyRoot = new THREE.Group();
		proxyRoot.name = 'collider-proxies';
		scene.add(proxyRoot);
	}
	const tracked = trackedUuids();
	tracked.forEach((uuid) => {
		const object = group.getObjectByProperty('uuid', uuid);
		if (!object) return;
		const p = object.userData?.physics;
		// 36 X2: a dynamic body's exact pick is shown as the hull it will get
		const spec = colliderSpecOf(object, p?.collider, { dynamic: p?.mode === 'dynamic', nested: object.parent !== group });
		if (!spec) return;
		const sensor = !!p?.sensor;
		const key = keyOf(object, spec, sensor);
		const existing = entries.get(uuid);
		if (existing && existing.key === key) return;
		if (existing) disposeEntry(uuid, existing);
		const proxy = buildWireframe(spec, sensor);
		proxyRoot.add(proxy);
		entries.set(uuid, {
			object,
			group: proxy,
			key,
			// primitives: the AABB center in OBJECT-local coords (world center
			// re-derived per frame via localToWorld); pieces sit at the origin
			localCenter: spec.pieces ? new THREE.Vector3() : object.worldToLocal(spec.center.clone())
		});
	});
	[...entries.entries()].forEach(([uuid, entry]) => {
		if (!tracked.has(uuid) || !group.getObjectByProperty('uuid', uuid)) disposeEntry(uuid, entry);
	});
	syncGround();
}

const followPos = new THREE.Vector3();
const followQuat = new THREE.Quaternion();

/** Per-frame from Scene's useTask: proxies follow their object (mid-sim the
 * object pose already mirrors the body — no body access needed). Hidden
 * entirely in wireframe view mode (they'd render as junk). */
export function updateColliderHelpers() {
	if (!proxyRoot) return;
	// 30b P1: collider/trigger wireframes are editor scaffolding — gone in Interact and Play
	proxyRoot.visible = (entries.size > 0 || !!groundProxy) && !wireframeActive() && !helpersHidden();
	if (!proxyRoot.visible) return;
	entries.forEach((entry) => {
		entry.object.updateMatrixWorld();
		entry.object.localToWorld(followPos.copy(entry.localCenter));
		entry.object.getWorldQuaternion(followQuat);
		entry.group.position.copy(followPos);
		entry.group.quaternion.copy(followQuat);
	});
}

/** Inspector ▸ Physics per-object toggle. @param {string} uuid @param {boolean} on */
export function setColliderViz(uuid, on) {
	colliderVizObjects.update((set) => {
		const next = new Set(set);
		if (on) next.add(uuid);
		else next.delete(uuid);
		return next;
	});
}

/** @type {any} */ let syncTimer = null;

export function startColliderHelpers() {
	if (started || typeof window === 'undefined') return;
	started = true;
	objectsGroup.subscribe(() => {
		clearTimeout(syncTimer);
		syncTimer = setTimeout(sync, 100);
	});
	showColliders.subscribe((value) => {
		try {
			safeStorage.setItem('showColliders', String(value));
		} catch {}
		sync();
	});
	colliderVizObjects.subscribe(() => sync());
	// B4: the ground proxy follows the shared config, not an object
	scenePhysicsGround.subscribe(() => syncGround());
}

/** test/debug view of the live proxies */
export function colliderHelpersDebug() {
	return [...entries.entries()].map(([uuid, entry]) => ({
		uuid,
		key: entry.key,
		pieces: entry.group.children.length,
		visible: !!proxyRoot?.visible
	}));
}

/** B4: test/debug view of the ground affordance */
export function groundHelperDebug() {
	return groundProxy ? { y: groundProxy.position.y, visible: !!proxyRoot?.visible } : null;
}
